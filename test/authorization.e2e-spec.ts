
import {
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter.js';
import { PasswordHasherService } from '../src/modules/identity/password-hasher.service.js';

const USER_A_ID = '7fe023a4-c564-48b4-9ab7-ce41dc1648aa';
const USER_B_ID = '8fe023a4-c564-48b4-9ab7-ce41dc1648bb';

const WALLET_A_ID = '9fe023a4-c564-48b4-9ab7-ce41dc1648aa';
const WALLET_B_ID = '9fe023a4-c564-48b4-9ab7-ce41dc1648bb';

const USER_A_EMAIL = 'customer-a@nexaledger.test';
const USER_B_EMAIL = 'customer-b@nexaledger.test';

const users = [
  {
    id: USER_A_ID,
    email: USER_A_EMAIL,
    fullName: 'Customer A',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    credentials: [{ passwordHash: 'mock-hash' }],
  },
  {
    id: USER_B_ID,
    email: USER_B_EMAIL,
    fullName: 'Customer B',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    credentials: [{ passwordHash: 'mock-hash' }],
  },
];

const wallets = [
  {
    id: WALLET_A_ID,
    userId: USER_A_ID,
    currency: 'IDR',
    status: 'ACTIVE',
    account: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      code: 'WALLET-A',
      type: 'LIABILITY',
      normalBalance: 'CREDIT',
      balance: 150000n,
      status: 'ACTIVE',
    },
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  },
  {
    id: WALLET_B_ID,
    userId: USER_B_ID,
    currency: 'IDR',
    status: 'ACTIVE',
    account: {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      code: 'WALLET-B',
      type: 'LIABILITY',
      normalBalance: 'CREDIT',
      balance: 900000n,
      status: 'ACTIVE',
    },
    createdAt: new Date('2026-01-02T00:00:00.000Z'),
  },
];

const transactions = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    reference: 'TXN-CUSTOMER-A',
    type: 'TRANSFER',
    amount: 25000n,
    currency: 'IDR',
    description: 'Customer A transaction',
    status: 'COMPLETED',
    createdAt: new Date('2026-01-03T00:00:00.000Z'),
    transfer: {
      senderWalletId: WALLET_A_ID,
      receiverWalletId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    },
    reversalOf: null,
    reversedBy: null,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    reference: 'TXN-CUSTOMER-B',
    type: 'TRANSFER',
    amount: 50000n,
    currency: 'IDR',
    description: 'Customer B transaction',
    status: 'COMPLETED',
    createdAt: new Date('2026-01-04T00:00:00.000Z'),
    transfer: {
      senderWalletId: WALLET_B_ID,
      receiverWalletId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    },
    reversalOf: null,
    reversedBy: null,
  },
];

describe('Resource Authorization (e2e)', () => {
  let app: INestApplication<App>;

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
    wallet: {
      findUnique: vi.fn(),
    },
    transaction: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
  };

  const passwordHasherMock = {
    verify: vi.fn(),
    hash: vi.fn(),
  };

  beforeEach(async () => {
    prismaMock.user.findUnique.mockImplementation(
      async (args: any) => {
        if (args.where?.email) {
          return (
            users.find(
              (user) => user.email === args.where.email,
            ) ?? null
          );
        }

        if (args.where?.id) {
          const user = users.find(
            (item) => item.id === args.where.id,
          );

          if (!user) {
            return null;
          }

          return {
            id: user.id,
            email: user.email,
            role: user.role,
            status: user.status,
          };
        }

        return null;
      },
    );

    prismaMock.wallet.findUnique.mockImplementation(
      async (args: any) => {
        return (
          wallets.find(
            (wallet) =>
              wallet.userId === args.where?.userId,
          ) ?? null
        );
      },
    );

    prismaMock.transaction.findMany.mockImplementation(
      async (args: any) => {
        const walletId =
          args.where?.OR?.[0]?.transfer?.is?.senderWalletId;

        return transactions.filter(
          (transaction) =>
            transaction.transfer.senderWalletId === walletId ||
            transaction.transfer.receiverWalletId === walletId,
        );
      },
    );

    prismaMock.transaction.count.mockImplementation(
      async (args: any) => {
        const walletId =
          args.where?.OR?.[0]?.transfer?.is?.senderWalletId;

        return transactions.filter(
          (transaction) =>
            transaction.transfer.senderWalletId === walletId ||
            transaction.transfer.receiverWalletId === walletId,
        ).length;
      },
    );

    passwordHasherMock.verify.mockResolvedValue(true);

    const moduleFixture: TestingModule =
      await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(PrismaService)
        .useValue(prismaMock)
        .overrideProvider(PasswordHasherService)
        .useValue(passwordHasherMock)
        .compile();

    app = moduleFixture.createNestApplication();

    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        forbidUnknownValues: true,
      }),
    );

    app.useGlobalFilters(new HttpExceptionFilter());

    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.clearAllMocks();
  });

  async function login(email: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({
        email,
        password: 'CorrectPassword123!',
      })
      .expect(201);

    return response.body.data.accessToken;
  }

  describe('GET /wallet/me', () => {
    it('should return only the authenticated customer wallet', async () => {
      const token = await login(USER_A_EMAIL);

      const response = await request(app.getHttpServer())
        .get('/wallet/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.data.id).toBe(WALLET_A_ID);
      expect(response.body.data.userId).toBeUndefined();

      expect(prismaMock.wallet.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: USER_A_ID,
          },
        }),
      );
    });

    it('should not allow userId query manipulation', async () => {
      const token = await login(USER_A_EMAIL);

      const response = await request(app.getHttpServer())
        .get(`/wallet/me?userId=${USER_B_ID}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.data.id).toBe(WALLET_A_ID);

      expect(prismaMock.wallet.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: USER_A_ID,
          },
        }),
      );

      expect(prismaMock.wallet.findUnique).not.toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: USER_B_ID,
          },
        }),
      );
    });

    it('should return Customer B wallet only to Customer B', async () => {
      const token = await login(USER_B_EMAIL);

      const response = await request(app.getHttpServer())
        .get('/wallet/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.data.id).toBe(WALLET_B_ID);
    });
  });

  describe('GET /wallet/me/balance', () => {
    it('should return only the authenticated customer balance', async () => {
      const token = await login(USER_A_EMAIL);

      const response = await request(app.getHttpServer())
        .get('/wallet/me/balance')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.data).toMatchObject({
        balance: '150000',
        currency: 'IDR',
        walletStatus: 'ACTIVE',
        accountStatus: 'ACTIVE',
      });

      expect(prismaMock.wallet.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: USER_A_ID,
          },
        }),
      );
    });

    it('should not expose another customer balance through query manipulation', async () => {
      const token = await login(USER_A_EMAIL);

      const response = await request(app.getHttpServer())
        .get(`/wallet/me/balance?userId=${USER_B_ID}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.data.balance).toBe('150000');
      expect(response.body.data.balance).not.toBe('900000');
    });
  });

  describe('GET /transactions', () => {
    it('should return only Customer A transactions', async () => {
      const token = await login(USER_A_EMAIL);

      const response = await request(app.getHttpServer())
        .get('/transactions')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(
        response.body.data.map(
          (transaction: any) => transaction.reference,
        ),
      ).toEqual(['TXN-CUSTOMER-A']);

      const query =
        prismaMock.transaction.findMany.mock.calls[0][0];

      expect(query.where.OR).toEqual([
        {
          transfer: {
            is: {
              senderWalletId: WALLET_A_ID,
            },
          },
        },
        {
          transfer: {
            is: {
              receiverWalletId: WALLET_A_ID,
            },
          },
        },
        {
          journalEntry: {
            is: {
              lines: {
                some: {
                  account: {
                    is: {
                      walletId: WALLET_A_ID,
                    },
                  },
                },
              },
            },
          },
        },
      ]);
    });

    it('should return only Customer B transactions', async () => {
      const token = await login(USER_B_EMAIL);

      const response = await request(app.getHttpServer())
        .get('/transactions')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(
        response.body.data.map(
          (transaction: any) => transaction.reference,
        ),
      ).toEqual(['TXN-CUSTOMER-B']);

      const query =
        prismaMock.transaction.findMany.mock.calls[0][0];

      expect(query.where.OR[0].transfer.is.senderWalletId)
        .toBe(WALLET_B_ID);
    });

    
it('should reject userId query manipulation', async () => {
  const token = await login(USER_A_EMAIL);

  await request(app.getHttpServer())
    .get(`/transactions?userId=${USER_B_ID}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(400);

  expect(
    prismaMock.transaction.findMany,
  ).not.toHaveBeenCalled();

  expect(
    prismaMock.transaction.count,
  ).not.toHaveBeenCalled();
});

  });

  describe('Unauthenticated access', () => {
    it('should reject wallet access without token', async () => {
      await request(app.getHttpServer())
        .get('/wallet/me')
        .expect(401);
    });

    it('should reject transaction access without token', async () => {
      await request(app.getHttpServer())
        .get('/transactions')
        .expect(401);
    });
  });
});
