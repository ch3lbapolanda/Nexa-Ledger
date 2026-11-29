import {
  ConflictException,
  Injectable,
} from '@nestjs/common';

import {
  AuthProvider,
  Prisma,
} from '../../generated/prisma/client.js';

import { PrismaService } from '../../database/prisma.service.js';
import { PasswordHasherService } from './password-hasher.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { EmailVerificationService } from '../email-verification/email-verification.service.js';

@Injectable()
export class IdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasherService,
    private readonly emailVerification: EmailVerificationService,
  ) {}

  async register(dto: RegisterDto) {
    const email = dto.email;
    const passwordHash = await this.passwordHasher.hash(
      dto.password,
    );

    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email,
            fullName: dto.fullName,
            credentials: {
              create: {
                provider: AuthProvider.LOCAL,
                providerUserId: email,
                passwordHash,
              },
            },
          },
          select: {
            id: true,
            email: true,
            fullName: true,
            role: true,
            status: true,
            createdAt: true,
          },
        });

        const verificationUrl =
          await this.emailVerification.issue(tx, user.id);

        return {
          ...user,
          verificationUrl,
        };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'An account with this email already exists',
        );
      }

      throw error;
    }
  }
}
