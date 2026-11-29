CREATE TABLE "email_verification_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_verification_tokens_pkey"
        PRIMARY KEY ("id"),

    CONSTRAINT "email_verification_tokens_userId_fkey"
        FOREIGN KEY ("userId")
        REFERENCES "users"("id")
        ON DELETE CASCADE
        ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "email_verification_tokens_tokenHash_key"
ON "email_verification_tokens"("tokenHash");

CREATE INDEX "email_verification_tokens_userId_createdAt_idx"
ON "email_verification_tokens"("userId", "createdAt");

CREATE INDEX "email_verification_tokens_expiresAt_idx"
ON "email_verification_tokens"("expiresAt");