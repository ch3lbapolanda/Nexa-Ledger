
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

import { PrismaService } from '../../database/prisma.service.js';
import { IdempotencyService } from './idempotency.service.js';

describe('IdempotencyService integration', () => {
  let prisma: PrismaService;
  let service: IdempotencyService;

  const scopes: string[] = [];
  const TEST_DATABASE_NAME = 'nexa_ledger_test';

  function createInput() {
    const scope = `IDEMPOTENCY_TEST:${randomUUID()}`;
    scopes.push(scope);

    return {
      scope,
      key: randomUUID(),
      requestHash: 'a'.repeat(64),
    };
  }

  beforeAll(async () => {
    const databaseUrl = process.env['TEST_DATABASE_URL'];

    if (!databaseUrl) {
      throw new Error('TEST_DATABASE_URL is required');
    }

    const parsedUrl = new URL(databaseUrl);

    if (
      parsedUrl.pathname.replace(/^\//, '') !==
      TEST_DATABASE_NAME
    ) {
      throw new Error(
        `Integration tests must use ${TEST_DATABASE_NAME}`,
      );
    }

    const connectionString = databaseUrl.split('?')[0];

    const config = {
      getOrThrow: () => connectionString,
    } as unknown as ConfigService;

    prisma = new PrismaService(config);
    await prisma.$connect();

    service = new IdempotencyService();
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  afterEach(async () => {
    if (scopes.length === 0) {
      return;
    }

    await prisma.idempotencyRecord.deleteMany({
      where: {
        scope: {
          in: [...scopes],
        },
      },
    });

    scopes.length = 0;
  });

  it('should claim a new idempotency key in PostgreSQL', async () => {
    const input = createInput();

    const result = await prisma.$transaction((tx) =>
      service.claim(tx, input),
    );

    expect(result.kind).toBe('NEW');

    if (result.kind !== 'NEW') {
      throw new Error('Expected NEW result');
    }

    const record = await prisma.idempotencyRecord.findUnique({
      where: {
        id: result.recordId,
      },
    });

    expect(record).not.toBeNull();
    expect(record?.scope).toBe(input.scope);
    expect(record?.key).toBe(input.key);
    expect(record?.requestHash).toBe(input.requestHash);
    expect(record?.status).toBe('PROCESSING');
  });

  it('should complete a record and replay the same request', async () => {
    const input = createInput();
    const resourceId = randomUUID();

    const first = await prisma.$transaction(async (tx) => {
      const claim = await service.claim(tx, input);

      if (claim.kind !== 'NEW') {
        throw new Error('Expected NEW result');
      }

      await service.complete(
        tx,
        claim.recordId,
        'TRANSFER',
        resourceId,
      );

      return claim;
    });

    expect(first.kind).toBe('NEW');

    const replay = await prisma.$transaction((tx) =>
      service.claim(tx, input),
    );

    expect(replay).toEqual({
      kind: 'REPLAY',
      resourceType: 'TRANSFER',
      resourceId,
    });

    const record = await prisma.idempotencyRecord.findUnique({
      where: {
        id: first.recordId,
      },
    });

    expect(record?.status).toBe('COMPLETED');
    expect(record?.resourceType).toBe('TRANSFER');
    expect(record?.resourceId).toBe(resourceId);
  });

  it('should reject the same key with a different request hash', async () => {
    const input = createInput();

    await prisma.$transaction(async (tx) => {
      const claim = await service.claim(tx, input);

      if (claim.kind !== 'NEW') {
        throw new Error('Expected NEW result');
      }

      await service.complete(
        tx,
        claim.recordId,
        'TRANSFER',
        randomUUID(),
      );
    });

    await expect(
      prisma.$transaction((tx) =>
        service.claim(tx, {
          ...input,
          requestHash: 'b'.repeat(64),
        }),
      ),
    ).rejects.toThrow(
      'Idempotency key already used with different request data',
    );
  });

  it('should reject a committed PROCESSING record', async () => {
    const input = createInput();

    await prisma.$transaction((tx) =>
      service.claim(tx, input),
    );

    await expect(
      prisma.$transaction((tx) =>
        service.claim(tx, input),
      ),
    ).rejects.toThrow(
      'Request with this idempotency key is still processing',
    );
  });

  it('should complete a record only once', async () => {
    const input = createInput();
    const resourceId = randomUUID();

    const claim = await prisma.$transaction((tx) =>
      service.claim(tx, input),
    );

    if (claim.kind !== 'NEW') {
      throw new Error('Expected NEW result');
    }

    await prisma.$transaction((tx) =>
      service.complete(
        tx,
        claim.recordId,
        'TRANSFER',
        resourceId,
      ),
    );

    await expect(
      prisma.$transaction((tx) =>
        service.complete(
          tx,
          claim.recordId,
          'TRANSFER',
          resourceId,
        ),
      ),
    ).rejects.toThrow(
      'Idempotency record could not be completed',
    );
  });

  it('should rollback a claim when the transaction fails', async () => {
    const input = createInput();

    await expect(
      prisma.$transaction(async (tx) => {
        await service.claim(tx, input);
        throw new Error('Forced transaction rollback');
      }),
    ).rejects.toThrow('Forced transaction rollback');

    const record = await prisma.idempotencyRecord.findUnique({
      where: {
        scope_key: {
          scope: input.scope,
          key: input.key,
        },
      },
    });

    expect(record).toBeNull();
  });

  it('should allow only one NEW claim for concurrent identical requests', async () => {
    const input = createInput();
    const resourceId = randomUUID();

    const results = await Promise.all(
      Array.from({ length: 2 }, () =>
        prisma.$transaction(async (tx) => {
          const claim = await service.claim(tx, input);

          if (claim.kind === 'NEW') {
            await service.complete(
              tx,
              claim.recordId,
              'TRANSFER',
              resourceId,
            );
          }

          return claim;
        }),
      ),
    );

    expect(
      results.filter((result) => result.kind === 'NEW'),
    ).toHaveLength(1);

    expect(
      results.filter((result) => result.kind === 'REPLAY'),
    ).toHaveLength(1);

    const records = await prisma.idempotencyRecord.findMany({
      where: {
        scope: input.scope,
        key: input.key,
      },
    });

    expect(records).toHaveLength(1);
    expect(records[0].status).toBe('COMPLETED');
    expect(records[0].resourceId).toBe(resourceId);
  });
});
