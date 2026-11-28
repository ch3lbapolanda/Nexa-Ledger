import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client.js';

type IdempotencyTransaction = Prisma.TransactionClient;

export interface ClaimIdempotencyInput {
  scope: string;
  key: string;
  requestHash: string;
}

export type ClaimIdempotencyResult =
  | {
      kind: 'NEW';
      recordId: string;
    }
  | {
      kind: 'REPLAY';
      resourceType: string;
      resourceId: string;
    };

@Injectable()
export class IdempotencyService {
  async claim(
    tx: IdempotencyTransaction,
    input: ClaimIdempotencyInput,
  ): Promise<ClaimIdempotencyResult> {
    this.validateInput(input);

    const inserted = await tx.$queryRaw<
      Array<{ id: string }>
    >`
      INSERT INTO idempotency_records (
        id,
        scope,
        key,
        "requestHash",
        status,
        "createdAt",
        "updatedAt"
      )
      VALUES (
        gen_random_uuid(),
        ${input.scope},
        ${input.key},
        ${input.requestHash},
        'PROCESSING'::"IdempotencyStatus",
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (scope, key) DO NOTHING
      RETURNING id
    `;

    if (inserted.length === 1) {
      return {
        kind: 'NEW',
        recordId: inserted[0].id,
      };
    }

    const existing = await tx.$queryRaw<
      Array<{
        id: string;
        requestHash: string;
        status: string;
        resourceType: string | null;
        resourceId: string | null;
      }>
    >`
      SELECT
        id,
        "requestHash",
        status::text AS status,
        "resourceType",
        "resourceId"
      FROM idempotency_records
      WHERE scope = ${input.scope}
        AND key = ${input.key}
      FOR UPDATE
    `;

    const record = existing[0];

    if (!record) {
      throw new ConflictException(
        'Unable to resolve idempotency request',
      );
    }

    if (record.requestHash.trim() !== input.requestHash) {
      throw new ConflictException(
        'Idempotency key already used with different request data',
      );
    }

    if (record.status !== 'COMPLETED') {
      throw new ConflictException(
        'Request with this idempotency key is still processing',
      );
    }

    if (!record.resourceType || !record.resourceId) {
      throw new ConflictException(
        'Completed idempotency record has no resource reference',
      );
    }

    return {
      kind: 'REPLAY',
      resourceType: record.resourceType,
      resourceId: record.resourceId,
    };
  }

  async complete(
    tx: IdempotencyTransaction,
    recordId: string,
    resourceType: string,
    resourceId: string,
  ): Promise<void> {
    if (!resourceType.trim() || resourceType.length > 50) {
      throw new BadRequestException(
        'Resource type must contain 1-50 characters',
      );
    }

    if (!resourceId.trim()) {
      throw new BadRequestException(
        'Resource ID is required',
      );
    }

    const updated = await tx.$executeRaw`
      UPDATE idempotency_records
      SET
        status = 'COMPLETED'::"IdempotencyStatus",
        "resourceType" = ${resourceType},
        "resourceId" = ${resourceId}::uuid,
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE id = ${recordId}::uuid
        AND status = 'PROCESSING'::"IdempotencyStatus"
    `;

    if (updated !== 1) {
      throw new ConflictException(
        'Idempotency record could not be completed',
      );
    }
  }

  private validateInput(input: ClaimIdempotencyInput): void {
    if (!input.scope?.trim() || input.scope.length > 160) {
      throw new BadRequestException(
        'Idempotency scope must contain 1-160 characters',
      );
    }

    if (!input.key?.trim() || input.key.length > 100) {
      throw new BadRequestException(
        'Idempotency key must contain 1-100 characters',
      );
    }

    if (!/^[a-f0-9]{64}$/i.test(input.requestHash)) {
      throw new BadRequestException(
        'Invalid idempotency request hash',
      );
    }
  }
}