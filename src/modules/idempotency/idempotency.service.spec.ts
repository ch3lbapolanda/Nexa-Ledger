
import {
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IdempotencyService } from './idempotency.service.js';

describe('IdempotencyService', () => {
  let service: IdempotencyService;

  const tx = {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
  } as unknown as Prisma.TransactionClient;

  const validInput = {
    scope: 'TRANSFER:wallet-123',
    key: 'request-key-001',
    requestHash: 'a'.repeat(64),
  };

  beforeEach(() => {
    service = new IdempotencyService();
    vi.clearAllMocks();
  });

  describe('claim', () => {
    it('should claim a new idempotency key', async () => {
      vi.mocked(tx.$queryRaw).mockResolvedValueOnce([
        { id: 'record-uuid-001' },
      ]);

      const result = await service.claim(tx, validInput);

      expect(result).toEqual({
        kind: 'NEW',
        recordId: 'record-uuid-001',
      });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('should replay a completed request with the same hash', async () => {
      vi.mocked(tx.$queryRaw)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'record-uuid-001',
            requestHash: validInput.requestHash,
            status: 'COMPLETED',
            resourceType: 'TRANSFER',
            resourceId: 'transfer-uuid-001',
          },
        ]);

      const result = await service.claim(tx, validInput);

      expect(result).toEqual({
        kind: 'REPLAY',
        resourceType: 'TRANSFER',
        resourceId: 'transfer-uuid-001',
      });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    });

    it('should reject the same key with a different request hash', async () => {
      vi.mocked(tx.$queryRaw)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'record-uuid-001',
            requestHash: 'b'.repeat(64),
            status: 'COMPLETED',
            resourceType: 'TRANSFER',
            resourceId: 'transfer-uuid-001',
          },
        ]);

      await expect(
        service.claim(tx, validInput),
      ).rejects.toThrow(ConflictException);
    });

    it('should reject a request that is still processing', async () => {
      vi.mocked(tx.$queryRaw)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'record-uuid-001',
            requestHash: validInput.requestHash,
            status: 'PROCESSING',
            resourceType: null,
            resourceId: null,
          },
        ]);

      await expect(
        service.claim(tx, validInput),
      ).rejects.toThrow(ConflictException);
    });

    it('should reject a completed record without resource reference', async () => {
      vi.mocked(tx.$queryRaw)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'record-uuid-001',
            requestHash: validInput.requestHash,
            status: 'COMPLETED',
            resourceType: null,
            resourceId: null,
          },
        ]);

      await expect(
        service.claim(tx, validInput),
      ).rejects.toThrow(ConflictException);
    });

    it('should reject when the existing record cannot be resolved', async () => {
      vi.mocked(tx.$queryRaw)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      await expect(
        service.claim(tx, validInput),
      ).rejects.toThrow(ConflictException);
    });

    it('should reject an empty scope', async () => {
      await expect(
        service.claim(tx, { ...validInput, scope: '  ' }),
      ).rejects.toThrow(BadRequestException);

      expect(tx.$queryRaw).not.toHaveBeenCalled();
    });

    it('should reject a scope longer than 160 characters', async () => {
      await expect(
        service.claim(tx, { ...validInput, scope: 's'.repeat(161) }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject an empty key', async () => {
      await expect(
        service.claim(tx, { ...validInput, key: '  ' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject a key longer than 100 characters', async () => {
      await expect(
        service.claim(tx, { ...validInput, key: 'k'.repeat(101) }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject an invalid request hash', async () => {
      await expect(
        service.claim(tx, { ...validInput, requestHash: 'invalid-hash' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('complete', () => {
    it('should complete a PROCESSING record', async () => {
      vi.mocked(tx.$executeRaw).mockResolvedValueOnce(1);

      await expect(
        service.complete(
          tx,
          'record-uuid-001',
          'TRANSFER',
          'transfer-uuid-001',
        ),
      ).resolves.toBeUndefined();

      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('should reject when the record cannot be completed', async () => {
      vi.mocked(tx.$executeRaw).mockResolvedValueOnce(0);

      await expect(
        service.complete(
          tx,
          'record-uuid-001',
          'TRANSFER',
          'transfer-uuid-001',
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('should reject an empty resource type', async () => {
      await expect(
        service.complete(tx, 'record-uuid-001', '  ', 'transfer-uuid-001'),
      ).rejects.toThrow(BadRequestException);

      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });

    it('should reject a resource type longer than 50 characters', async () => {
      await expect(
        service.complete(
          tx,
          'record-uuid-001',
          'R'.repeat(51),
          'transfer-uuid-001',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject an empty resource ID', async () => {
      await expect(
        service.complete(tx, 'record-uuid-001', 'TRANSFER', '  '),
      ).rejects.toThrow(BadRequestException);

      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
  });
});
