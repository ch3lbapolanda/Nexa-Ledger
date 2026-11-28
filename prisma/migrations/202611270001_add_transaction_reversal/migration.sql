BEGIN;

CREATE TYPE "IdempotencyStatus" AS ENUM (
  'PROCESSING',
  'COMPLETED'
);

CREATE TABLE idempotency_records (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  scope VARCHAR(160) NOT NULL,
  key VARCHAR(100) NOT NULL,
  "requestHash" CHAR(64) NOT NULL,
  status "IdempotencyStatus" NOT NULL DEFAULT 'PROCESSING',
  "resourceType" VARCHAR(50),
  "resourceId" UUID,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT idempotency_records_pkey
    PRIMARY KEY (id),

  CONSTRAINT idempotency_records_scope_key
    UNIQUE (scope, key),

  CONSTRAINT idempotency_records_completed_resource_check
    CHECK (
      status <> 'COMPLETED'
      OR (
        "resourceType" IS NOT NULL
        AND "resourceId" IS NOT NULL
      )
    )
);

CREATE INDEX idempotency_records_resource_idx
  ON idempotency_records ("resourceType", "resourceId");

CREATE INDEX idempotency_records_createdAt_idx
  ON idempotency_records ("createdAt");

-- Migrate existing successful transfers.
INSERT INTO idempotency_records (
  id,
  scope,
  key,
  "requestHash",
  status,
  "resourceType",
  "resourceId",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid(),
  'TRANSFER:' || "senderWalletId"::text,
  "idempotencyKey",
  "requestHash",
  'COMPLETED'::"IdempotencyStatus",
  'TRANSFER',
  id,
  "createdAt",
  CURRENT_TIMESTAMP
FROM transfers;

COMMIT;