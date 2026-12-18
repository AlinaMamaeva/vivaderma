-- CreateEnum
CREATE TYPE "SmsCategory" AS ENUM ('APPOINTMENTS', 'ACCOUNT', 'ORDERS');

-- CreateEnum
CREATE TYPE "SmsEvent" AS ENUM ('APPOINTMENT_REQUESTED', 'APPOINTMENT_CONFIRMED', 'APPOINTMENT_CANCELLED', 'APPOINTMENT_RESCHEDULED', 'APPOINTMENT_REMINDER', 'PATIENT_MESSAGE', 'VISIT_PUBLISHED', 'SKINCARE_PLAN_PUBLISHED', 'ORDER_PAID', 'ORDER_SHIPPED', 'ORDER_PICKUP', 'ACCOUNT_NOTICE');

-- CreateEnum
CREATE TYPE "SmsStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUBMITTED', 'DELIVERED', 'FAILED', 'UNDELIVERED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AdminResource" ADD VALUE 'SMS_NOTIFICATION';
ALTER TYPE "AdminResource" ADD VALUE 'SMS_SETTINGS';

-- CreateTable
CREATE TABLE "sms_preferences" (
    "user_id" UUID NOT NULL,
    "phone" VARCHAR(16) NOT NULL,
    "verified_phone" VARCHAR(16),
    "verified_at" TIMESTAMPTZ(3),
    "verified_mode" TEXT,
    "consent_at" TIMESTAMPTZ(3),
    "categories" "SmsCategory"[],
    "language" VARCHAR(2) NOT NULL DEFAULT 'en',
    "challenge_at" TIMESTAMPTZ(3),
    "verification_attempts" INTEGER NOT NULL DEFAULT 0,
    "verification_approved_at" TIMESTAMPTZ(3),

    CONSTRAINT "sms_preferences_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "sms_consent_events" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "action" VARCHAR(24) NOT NULL,
    "source" VARCHAR(24) NOT NULL,
    "categories" "SmsCategory"[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sms_consent_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_suppressions" (
    "phone" VARCHAR(16) NOT NULL,
    "opted_out" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sms_suppressions_pkey" PRIMARY KEY ("phone")
);

-- CreateTable
CREATE TABLE "sms_inbound_events" (
    "sid" VARCHAR(34) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sms_inbound_events_pkey" PRIMARY KEY ("sid")
);

-- CreateTable
CREATE TABLE "sms_settings" (
    "id" TEXT NOT NULL DEFAULT 'clinic',
    "reminders" BOOLEAN NOT NULL DEFAULT false,
    "reminder_hours" INTEGER NOT NULL DEFAULT 24,
    "quiet_start" INTEGER NOT NULL DEFAULT 21,
    "quiet_end" INTEGER NOT NULL DEFAULT 8,
    "enabledEvents" "SmsEvent"[] DEFAULT ARRAY[]::"SmsEvent"[],
    "shortTemplates" "SmsEvent"[] DEFAULT ARRAY[]::"SmsEvent"[],

    CONSTRAINT "sms_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_jobs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "event" "SmsEvent" NOT NULL,
    "event_key" VARCHAR(160) NOT NULL,
    "resource_id" UUID NOT NULL,
    "phone_suffix" CHAR(4) NOT NULL,
    "mode" VARCHAR(8) NOT NULL,
    "consent_at" TIMESTAMPTZ(3) NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "SmsStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "claimed_at" TIMESTAMPTZ(3),
    "submitted_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "failure" VARCHAR(32),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sms_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_attempts" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "sid" VARCHAR(34),
    "status" "SmsStatus" NOT NULL DEFAULT 'PROCESSING',
    "failure" VARCHAR(32),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sms_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_verification_throttles" (
    "phone" VARCHAR(16) NOT NULL,
    "window_from" TIMESTAMPTZ(3) NOT NULL,
    "requests" INTEGER NOT NULL,

    CONSTRAINT "sms_verification_throttles_pkey" PRIMARY KEY ("phone")
);

-- CreateIndex
CREATE UNIQUE INDEX "sms_preferences_verified_phone_key" ON "sms_preferences"("verified_phone");

-- CreateIndex
CREATE INDEX "sms_preferences_phone_idx" ON "sms_preferences"("phone");

-- CreateIndex
CREATE INDEX "sms_consent_events_user_id_created_at_idx" ON "sms_consent_events"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sms_jobs_event_key_key" ON "sms_jobs"("event_key");

-- CreateIndex
CREATE INDEX "sms_jobs_status_due_at_idx" ON "sms_jobs"("status", "due_at");

-- CreateIndex
CREATE INDEX "sms_jobs_resource_id_event_idx" ON "sms_jobs"("resource_id", "event");

-- CreateIndex
CREATE INDEX "sms_jobs_user_id_status_idx" ON "sms_jobs"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sms_attempts_sid_key" ON "sms_attempts"("sid");

-- CreateIndex
CREATE UNIQUE INDEX "sms_attempts_job_id_number_key" ON "sms_attempts"("job_id", "number");

-- AddForeignKey
ALTER TABLE "sms_preferences" ADD CONSTRAINT "sms_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_consent_events" ADD CONSTRAINT "sms_consent_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_jobs" ADD CONSTRAINT "sms_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_attempts" ADD CONSTRAINT "sms_attempts_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "sms_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

