ALTER TYPE "AccountActionKind" ADD VALUE 'REGISTER';
ALTER TYPE "AccountActionKind" ADD VALUE 'ACCOUNT_ACCESS';

CREATE TYPE "AccountIntakeKind" AS ENUM ('REGISTER', 'RESET');

CREATE TABLE "account_email_intake" (
    "kind" "AccountIntakeKind" NOT NULL,
    "email_digest" CHAR(64) NOT NULL,
    "shard" INTEGER NOT NULL CHECK ("shard" >= 0 AND "shard" < 64),
    "email" VARCHAR(254) NOT NULL,
    "language" VARCHAR(2) NOT NULL DEFAULT 'en',
    "requested_at" TIMESTAMPTZ(3) NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0 AND "attempts" <= 5),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "processed_at" TIMESTAMPTZ(3),
    CONSTRAINT "account_email_intake_pkey" PRIMARY KEY ("kind", "email_digest")
);
CREATE INDEX "account_email_intake_kind_shard_idx" ON "account_email_intake" ("kind", "shard");
CREATE INDEX "account_email_intake_processed_at_due_at_idx" ON "account_email_intake" ("processed_at", "due_at");
CREATE INDEX "account_email_intake_expires_at_idx" ON "account_email_intake" ("expires_at");
CREATE INDEX "account_actions_kind_email_created_at_idx" ON "account_actions" ("kind", "email", "created_at");
CREATE INDEX "account_actions_kind_expires_at_idx" ON "account_actions" ("kind", "expires_at");
