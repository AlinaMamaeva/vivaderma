-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "RequestKind" AS ENUM ('appointment', 'callback');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('email', 'sms');

-- CreateTable
CREATE TABLE "customer_requests" (
    "id" UUID NOT NULL,
    "kind" "RequestKind" NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "callback_notifications" (
    "request_id" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TIMESTAMP(3),

    CONSTRAINT "callback_notifications_pkey" PRIMARY KEY ("request_id","channel")
);

-- CreateIndex
CREATE INDEX "callback_notifications_channel_accepted_at_next_attempt_at_idx" ON "callback_notifications"("channel", "accepted_at", "next_attempt_at");

-- AddForeignKey
ALTER TABLE "callback_notifications" ADD CONSTRAINT "callback_notifications_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "customer_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

