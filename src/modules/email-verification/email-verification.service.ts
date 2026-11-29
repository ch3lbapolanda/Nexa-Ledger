import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';

import {
  Prisma,
  UserStatus,
} from '../../generated/prisma/client.js';

import { PrismaService } from '../../database/prisma.service.js';
import { EmailVerificationAdapter } from './email-verification.adapter.js';

const TOKEN_TTL_MINUTES = 30;
const RESEND_COOLDOWN_SECONDS = 60;

@Injectable()
export class EmailVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adapter: EmailVerificationAdapter,
  ) {}

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  
  async send(
    email: string,
    verificationUrl: string,
  ): Promise<string | undefined> {
    return this.adapter.sendVerificationEmail(
      email,
      verificationUrl,
    );
  }


  async issue(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<string> {
    // Serialize token issuance for the same user.
    await tx.$queryRaw`
      SELECT id
      FROM users
      WHERE id = ${userId}::uuid
      FOR UPDATE
    `;

    const latestToken =
      await tx.emailVerificationToken.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      });

    if (latestToken) {
      const elapsed =
        Date.now() - latestToken.createdAt.getTime();

      if (
        elapsed <
        RESEND_COOLDOWN_SECONDS * 1000
      ) {
        throw new HttpException(
  'Please wait before requesting another verification link',
  HttpStatus.TOO_MANY_REQUESTS,
);
      }
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);

    await tx.emailVerificationToken.updateMany({
      where: {
        userId,
        usedAt: null,
      },
      data: {
        usedAt: new Date(),
      },
    });

    await tx.emailVerificationToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt: new Date(
          Date.now() + TOKEN_TTL_MINUTES * 60 * 1000,
        ),
      },
    });

    return this.adapter.createVerificationUrl(rawToken);
  }

  async verify(token: string): Promise<void> {
    const tokenHash = this.hashToken(token);

    await this.prisma.$transaction(async (tx) => {
      const records = await tx.$queryRaw<
        Array<{
          id: string;
          userId: string;
          expiresAt: Date;
          usedAt: Date | null;
        }>
      >`
        SELECT
          id,
          "userId",
          "expiresAt",
          "usedAt"
        FROM email_verification_tokens
        WHERE "tokenHash" = ${tokenHash}
        FOR UPDATE
      `;

      const record = records[0];

      if (
        !record ||
        record.usedAt !== null ||
        record.expiresAt.getTime() <= Date.now()
      ) {
        throw new BadRequestException(
          'Verification link is invalid or expired',
        );
      }

      const consumed =
        await tx.emailVerificationToken.updateMany({
          where: {
            id: record.id,
            usedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: {
            usedAt: new Date(),
          },
        });

      if (consumed.count !== 1) {
        throw new ConflictException(
          'Verification link has already been used',
        );
      }

      const activated = await tx.user.updateMany({
        where: {
          id: record.userId,
          status: UserStatus.PENDING_VERIFICATION,
        },
        data: {
          status: UserStatus.ACTIVE,
        },
      });

      if (activated.count !== 1) {
        throw new ConflictException(
          'Account cannot be activated',
        );
      }
    });
  }

  
  async resend(email: string) {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        status: true,
      },
    });

    // Generic response prevents account enumeration.
    if (
      !user ||
      user.status !== UserStatus.PENDING_VERIFICATION
    ) {
      return {
        message:
          'If the account requires verification, a new link will be issued when eligible.',
      };
    }

    // Token is stored and committed before email delivery.
    const verificationUrl = await this.prisma.$transaction(
      (tx) => this.issue(tx, user.id),
    );

    const previewUrl = await this.send(
      user.email,
      verificationUrl,
    );

    return {
      message: 'If the account requires verification, a new link will be sent when eligible.',
      ...(previewUrl ? { verificationUrl: previewUrl } : {}),
    };
  }

}