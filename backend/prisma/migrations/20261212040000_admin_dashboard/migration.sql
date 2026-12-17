-- CreateEnum
CREATE TYPE "CallbackStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "AdminResource" AS ENUM ('APPOINTMENT', 'CONTACT_MESSAGE', 'CALLBACK_REQUEST');

-- AlterTable
ALTER TABLE "customer_requests" ADD COLUMN     "callback_status" "CallbackStatus";

-- CreateTable
CREATE TABLE "admin_status_changes" (
    "id" UUID NOT NULL,
    "resource" "AdminResource" NOT NULL,
    "record_id" UUID NOT NULL,
    "previous_status" VARCHAR(32) NOT NULL,
    "next_status" VARCHAR(32) NOT NULL,
    "admin_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_status_changes_resource_record_id_created_at_idx" ON "admin_status_changes"("resource", "record_id", "created_at");

-- AddForeignKey
ALTER TABLE "admin_status_changes" ADD CONSTRAINT "admin_status_changes_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


UPDATE "customer_requests" SET "callback_status" = 'PENDING' WHERE "kind" = 'callback';

ALTER TABLE "customer_requests" ADD CONSTRAINT "customer_requests_callback_status_matches_kind"
  CHECK (("kind" = 'callback') = ("callback_status" IS NOT NULL));
