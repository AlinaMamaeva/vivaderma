-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('PATIENT_MESSAGE', 'VISIT_PUBLISHED', 'SKINCARE_PLAN_PUBLISHED', 'PRIVATE_PHOTO_PUBLISHED', 'APPOINTMENT_CONFIRMED', 'APPOINTMENT_CANCELLED', 'APPOINTMENT_UPDATED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AdminResource" ADD VALUE 'PATIENT_MESSAGE';
ALTER TYPE "AdminResource" ADD VALUE 'PATIENT_CONVERSATION';
ALTER TYPE "AdminResource" ADD VALUE 'MESSAGING_VERIFICATION';

-- CreateTable
CREATE TABLE "messaging_verifications" (
    "patient_profile_id" UUID NOT NULL,
    "linked_user_id" UUID NOT NULL,
    "code_digest" CHAR(64),
    "expires_at" TIMESTAMPTZ(3),
    "verified_at" TIMESTAMPTZ(3),

    CONSTRAINT "messaging_verifications_pkey" PRIMARY KEY ("patient_profile_id")
);

-- CreateTable
CREATE TABLE "patient_conversations" (
    "id" UUID NOT NULL,
    "patient_profile_id" UUID NOT NULL,
    "patient_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "patient_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_messages" (
    "id" UUID NOT NULL,
    "ordinal" BIGSERIAL NOT NULL,
    "conversation_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "sender_role" "UserRole" NOT NULL,
    "request_id" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_read_receipts" (
    "message_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "read_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_read_receipts_pkey" PRIMARY KEY ("message_id","user_id")
);

-- CreateTable
CREATE TABLE "in_app_notifications" (
    "id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "event_key" VARCHAR(120) NOT NULL,
    "resource_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(3),

    CONSTRAINT "in_app_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "in_app_notification_jobs" (
    "id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "event_key" VARCHAR(120) NOT NULL,
    "resource_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(3),

    CONSTRAINT "in_app_notification_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "patient_conversations_patient_profile_id_key" ON "patient_conversations"("patient_profile_id");

-- CreateIndex
CREATE INDEX "patient_conversations_updated_at_id_idx" ON "patient_conversations"("updated_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_messages_ordinal_key" ON "patient_messages"("ordinal");

-- CreateIndex
CREATE INDEX "patient_messages_conversation_id_ordinal_idx" ON "patient_messages"("conversation_id", "ordinal");

-- CreateIndex
CREATE INDEX "patient_messages_conversation_id_sender_role_ordinal_idx" ON "patient_messages"("conversation_id", "sender_role", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "patient_messages_conversation_id_sender_id_request_id_key" ON "patient_messages"("conversation_id", "sender_id", "request_id");

-- CreateIndex
CREATE INDEX "message_read_receipts_user_id_message_id_idx" ON "message_read_receipts"("user_id", "message_id");

-- CreateIndex
CREATE INDEX "in_app_notifications_recipient_id_created_at_id_idx" ON "in_app_notifications"("recipient_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "in_app_notifications_recipient_id_read_at_idx" ON "in_app_notifications"("recipient_id", "read_at");

-- CreateIndex
CREATE UNIQUE INDEX "in_app_notifications_recipient_id_event_key_key" ON "in_app_notifications"("recipient_id", "event_key");

-- CreateIndex
CREATE INDEX "in_app_notification_jobs_created_at_id_idx" ON "in_app_notification_jobs"("created_at", "id");

-- CreateIndex
CREATE INDEX "in_app_notification_jobs_recipient_id_created_at_idx" ON "in_app_notification_jobs"("recipient_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "in_app_notification_jobs_recipient_id_event_key_key" ON "in_app_notification_jobs"("recipient_id", "event_key");

-- AddForeignKey
ALTER TABLE "messaging_verifications" ADD CONSTRAINT "messaging_verifications_patient_profile_id_fkey" FOREIGN KEY ("patient_profile_id") REFERENCES "patient_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_conversations" ADD CONSTRAINT "patient_conversations_patient_profile_id_fkey" FOREIGN KEY ("patient_profile_id") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_messages" ADD CONSTRAINT "patient_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "patient_conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_messages" ADD CONSTRAINT "patient_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_read_receipts" ADD CONSTRAINT "message_read_receipts_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "patient_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_read_receipts" ADD CONSTRAINT "message_read_receipts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "in_app_notifications" ADD CONSTRAINT "in_app_notifications_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "in_app_notification_jobs" ADD CONSTRAINT "in_app_notification_jobs_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "patient_messages" ADD CONSTRAINT "patient_message_length" CHECK (char_length(content) BETWEEN 1 AND 4000);
ALTER TABLE "messaging_verifications" ADD CONSTRAINT "messaging_verification_state" CHECK (
  (verified_at IS NOT NULL AND code_digest IS NULL AND expires_at IS NULL)
  OR (verified_at IS NULL AND code_digest IS NOT NULL AND expires_at IS NOT NULL)
);
