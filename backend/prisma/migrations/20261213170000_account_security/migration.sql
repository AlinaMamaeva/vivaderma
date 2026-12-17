-- CreateEnum
CREATE TYPE "AccountActionKind" AS ENUM ('VERIFY', 'RESET', 'INVITE', 'PASSWORD_CHANGED');

-- CreateEnum
CREATE TYPE "AccountActionState" AS ENUM ('PENDING', 'ACCEPTED', 'EXPIRED', 'REVOKED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AdminResource" ADD VALUE 'PATIENT_INVITATION';
ALTER TYPE "AdminResource" ADD VALUE 'PATIENT_ACCOUNT_LINK';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "email_verified_at" TIMESTAMPTZ(3),
ADD COLUMN     "session_version" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "patient_profiles" ADD COLUMN "retired_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "account_actions" (
    "id" UUID NOT NULL,
    "kind" "AccountActionKind" NOT NULL,
    "state" "AccountActionState" NOT NULL DEFAULT 'PENDING',
    "user_id" UUID,
    "patient_id" UUID,
    "email" VARCHAR(254) NOT NULL,
    "language" VARCHAR(2) NOT NULL DEFAULT 'en',
    "digest" CHAR(64),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "accepted_at" TIMESTAMPTZ(3),
    "linked_at" TIMESTAMPTZ(3),
    "code_digest" CHAR(64),
    "code_expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_email_jobs" (
    "action_id" UUID NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "due_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_id" UUID,

    CONSTRAINT "account_email_jobs_pkey" PRIMARY KEY ("action_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "account_actions_digest_key" ON "account_actions"("digest");

-- CreateIndex
CREATE INDEX "account_actions_kind_user_id_created_at_idx" ON "account_actions"("kind", "user_id", "created_at");

-- CreateIndex
CREATE INDEX "account_actions_patient_id_created_at_idx" ON "account_actions"("patient_id", "created_at");

-- CreateIndex
CREATE INDEX "account_email_jobs_status_due_at_idx" ON "account_email_jobs"("status", "due_at");

-- AddForeignKey
ALTER TABLE "account_actions" ADD CONSTRAINT "account_actions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_actions" ADD CONSTRAINT "account_actions_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_email_jobs" ADD CONSTRAINT "account_email_jobs_action_id_fkey" FOREIGN KEY ("action_id") REFERENCES "account_actions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The open slot includes accepted invitations awaiting in-person approval.
CREATE UNIQUE INDEX "account_actions_one_open_invitation"
ON "account_actions" ("patient_id")
WHERE "kind" = 'INVITE' AND "state" IN ('PENDING', 'ACCEPTED') AND "linked_at" IS NULL;
