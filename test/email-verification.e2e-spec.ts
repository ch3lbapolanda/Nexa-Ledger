
import {
  INestApplication,
  ServiceUnavailableException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createHash } from 'node:crypto';

import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { PasswordHasherService } from '../src/modules/identity/password-hasher.service.js';
import { EmailVerificationAdapter } from '../src/modules/email-verification/email-verification.adapter.js';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter.js';

const userId = '11111111-1111-4111-8111-111111111111';
const userEmail = 'budi@example.com';

const rawToken = 'a'.repeat(64);

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

let app: INestApplication;

let currentUser: any;
let latestToken: any;
let storedToken: any;
let transactionCommitted: boolean;

const txMock = {
  $queryRaw: vi.fn(),

  user: {
    create: vi.fn(),
    updateMany: vi.fn(),
  },

  emailVerificationToken: {
    findFirst: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
  },
};

const prismaMock = {
  $transaction: vi.fn(),

  user: {
    create: vi.fn(),
    findUnique: vi.fn(),
    updateMany: vi.fn(),
  },

  emailVerificationToken: {
    findFirst: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
  },
};

const passwordHasherMock = {
  hash: vi.fn(),
  verify: vi.fn(),
};

const emailAdapterMock = {
  createVerificationUrl: vi.fn(),
  sendVerificationEmail: vi.fn(),
};

describe('Email Verification (e2e)', () => {
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(PasswordHasherService)
      .useValue(passwordHasherMock)
      .overrideProvider(EmailVerificationAdapter)
      .useValue(emailAdapterMock)
      .compile();

    app = moduleRef.createNestApplication();

    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
      }),
    );

    app.useGlobalFilters(new HttpExceptionFilter());

    await app.init();
  });

  beforeEach(() => {
    currentUser = {
      id: userId,
      email: userEmail,
      fullName: 'Budi',
      role: 'CUSTOMER',
      status: 'PENDING_VERIFICATION',
      createdAt: new Date(),
    };

    latestToken = null;
    storedToken = null;
    transactionCommitted = false;

    vi.clearAllMocks();

    prismaMock.$transaction.mockImplementation(
      async (callback: any) => {
        transactionCommitted = false;

        const result = await callback(txMock);

        transactionCommitted = true;

        return result;
      },
    );

    txMock.user.create.mockImplementation(
      async ({ data }: any) => {
        currentUser = {
          id: userId,
          email: data.email,
          fullName: data.fullName,
          role: 'CUSTOMER',
          status: 'PENDING_VERIFICATION',
          createdAt: new Date(),
        };

        return currentUser;
      },
    );

    prismaMock.user.findUnique.mockImplementation(
      async ({ where }: any) => {
        if (
          !currentUser ||
          currentUser.email !== where.email
        ) {
          return null;
        }

        return {
          id: currentUser.id,
          email: currentUser.email,
          status: currentUser.status,
        };
      },
    );

    txMock.$queryRaw.mockImplementation(
      async (strings: TemplateStringsArray, ...values: any[]) => {
        const query = strings.join(' ');

        // Verification token lookup.
        if (
          query.includes('email_verification_tokens')
        ) {
          const requestedHash = values[0];

          if (
            storedToken &&
            storedToken.tokenHash === requestedHash
          ) {
            return [storedToken];
          }

          return [];
        }

        // User row lock during token issuance.
        return [];
      },
    );

    txMock.emailVerificationToken.findFirst.mockImplementation(
      async () => latestToken,
    );

    txMock.emailVerificationToken.create.mockImplementation(
      async ({ data }: any) => {
        storedToken = {
          id: '22222222-2222-4222-8222-222222222222',
          userId: data.userId,
          tokenHash: data.tokenHash,
          expiresAt: data.expiresAt,
          usedAt: null,
          createdAt: new Date(),
        };

        latestToken = storedToken;

        return storedToken;
      },
    );

    txMock.emailVerificationToken.updateMany.mockImplementation(
      async ({ where, data }: any) => {
        if (
          storedToken &&
          (
            !where.id ||
            storedToken.id === where.id
          )
        ) {
          if (where.userId && storedToken.userId !== where.userId) {
            return { count: 0 };
          }

          if (
            where.usedAt === null &&
            storedToken.usedAt !== null
          ) {
            return { count: 0 };
          }

          storedToken = {
            ...storedToken,
            ...data,
          };

          latestToken = storedToken;

          return { count: 1 };
        }

        return { count: 0 };
      },
    );

    txMock.user.updateMany.mockImplementation(
      async ({ where, data }: any) => {
        if (
          currentUser &&
          currentUser.id === where.id &&
          currentUser.status === where.status
        ) {
          currentUser = {
            ...currentUser,
            ...data,
          };

          return { count: 1 };
        }

        return { count: 0 };
      },
    );

    passwordHasherMock.hash.mockResolvedValue(
      'hashed-password',
    );

    passwordHasherMock.verify.mockResolvedValue(true);

    emailAdapterMock.createVerificationUrl.mockImplementation(
      (token: string) =>
        `https://nexa.example.com/email-verification/confirm#token=${token}`,
    );

    emailAdapterMock.sendVerificationEmail.mockImplementation(
      async (_email: string, verificationUrl: string) => {
        if (!transactionCommitted) {
          throw new Error(
            'Email must be sent after transaction commit',
          );
        }

        return verificationUrl;
      },
    );
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /identity/register', () => {
    it('should register user and deliver verification email after commit', async () => {
      const response = await request(app.getHttpServer())
        .post('/identity/register')
        .send({
          email: userEmail,
          fullName: 'Budi',
          password: 'StrongPassword123!',
        })
        .expect(201);

      expect(transactionCommitted).toBe(true);

      expect(txMock.user.create).toHaveBeenCalled();

      expect(
        txMock.emailVerificationToken.create,
      ).toHaveBeenCalled();

      expect(
        emailAdapterMock.sendVerificationEmail,
      ).toHaveBeenCalledWith(
        userEmail,
        expect.stringContaining('token='),
      );

      expect(response.body.data.email).toBe(userEmail);

      expect(response.body.data.status).toBe(
        'PENDING_VERIFICATION',
      );

      expect(
        response.body.data.verificationUrl,
      ).toContain('token=');
    });

    it('should keep account and token when email delivery fails', async () => {
      emailAdapterMock.sendVerificationEmail.mockRejectedValueOnce(
        new ServiceUnavailableException(
          'Unable to send verification email. Please try again later.',
        ),
      );

      await request(app.getHttpServer())
        .post('/identity/register')
        .send({
          email: userEmail,
          fullName: 'Budi',
          password: 'StrongPassword123!',
        })
        .expect(503);

      expect(transactionCommitted).toBe(true);

      expect(txMock.user.create).toHaveBeenCalled();

      expect(
        txMock.emailVerificationToken.create,
      ).toHaveBeenCalled();

      expect(currentUser).not.toBeNull();

      expect(storedToken).not.toBeNull();
    });

    it('should reject invalid registration payload', async () => {
      await request(app.getHttpServer())
        .post('/identity/register')
        .send({
          email: 'invalid-email',
          fullName: 'B',
          password: '123',
        })
        .expect(400);

      expect(txMock.user.create).not.toHaveBeenCalled();
    });
  });

  describe('POST /email-verification/verify', () => {
    it('should activate account using a valid token', async () => {
      storedToken = {
        id: '22222222-2222-4222-8222-222222222222',
        userId,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        usedAt: null,
      };

      const response = await request(app.getHttpServer())
        .post('/email-verification/verify')
        .send({ token: rawToken })
        .expect(200);

      expect(response.body.message).toBe(
        'Email verified successfully',
      );

      expect(currentUser.status).toBe('ACTIVE');

      expect(storedToken.usedAt).not.toBeNull();

      expect(
        txMock.user.updateMany,
      ).toHaveBeenCalled();
    });

    it('should reject an invalid token', async () => {
      await request(app.getHttpServer())
        .post('/email-verification/verify')
        .send({
          token: 'b'.repeat(64),
        })
        .expect(400);
    });

    it('should reject an expired token', async () => {
      storedToken = {
        id: '22222222-2222-4222-8222-222222222222',
        userId,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() - 60 * 1000),
        usedAt: null,
      };

      await request(app.getHttpServer())
        .post('/email-verification/verify')
        .send({ token: rawToken })
        .expect(400);

      expect(currentUser.status).toBe(
        'PENDING_VERIFICATION',
      );
    });

    it('should reject an already used token', async () => {
      storedToken = {
        id: '22222222-2222-4222-8222-222222222222',
        userId,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        usedAt: new Date(),
      };

      await request(app.getHttpServer())
        .post('/email-verification/verify')
        .send({ token: rawToken })
        .expect(400);

      expect(currentUser.status).toBe(
        'PENDING_VERIFICATION',
      );
    });
  });

  describe('POST /email-verification/resend', () => {
    it('should generate and deliver a new verification link', async () => {
      const response = await request(app.getHttpServer())
        .post('/email-verification/resend')
        .send({ email: userEmail })
        .expect(200);

      expect(transactionCommitted).toBe(true);

      expect(
        txMock.emailVerificationToken.create,
      ).toHaveBeenCalled();

      expect(
        emailAdapterMock.sendVerificationEmail,
      ).toHaveBeenCalledWith(
        userEmail,
        expect.stringContaining('token='),
      );

      expect(response.body.verificationUrl).toContain(
        'token=',
      );
    });

    it('should return generic response for unknown email', async () => {
      currentUser = null;

      const response = await request(app.getHttpServer())
        .post('/email-verification/resend')
        .send({ email: 'unknown@example.com' })
        .expect(200);

      expect(response.body.message).toContain(
        'If the account requires verification',
      );

      expect(
        emailAdapterMock.sendVerificationEmail,
      ).not.toHaveBeenCalled();
    });

    it('should reject resend during cooldown', async () => {
      latestToken = {
        id: '22222222-2222-4222-8222-222222222222',
        userId,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        usedAt: null,
        createdAt: new Date(),
      };

      await request(app.getHttpServer())
        .post('/email-verification/resend')
        .send({ email: userEmail })
        .expect(429);

      expect(
        emailAdapterMock.sendVerificationEmail,
      ).not.toHaveBeenCalled();
    });
  });
});

