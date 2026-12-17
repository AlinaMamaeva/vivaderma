-- AlterEnum
ALTER TYPE "AdminResource" ADD VALUE 'PATIENT_PROFILE';

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "patient_profile_id" UUID;

-- AlterTable
ALTER TABLE "admin_status_changes" ADD COLUMN     "changed_fields" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "patient_profiles" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "full_name" VARCHAR(120),
    "email" VARCHAR(254),
    "phone" VARCHAR(32),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "patient_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "patient_profiles_user_id_key" ON "patient_profiles"("user_id");

-- CreateIndex
CREATE INDEX "appointments_patient_profile_id_starts_at_idx" ON "appointments"("patient_profile_id", "starts_at");

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_patient_profile_id_fkey" FOREIGN KEY ("patient_profile_id") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Backfill accounts only. There is deliberately no email-based matching or appointment backfill.
INSERT INTO "patient_profiles" ("id", "user_id", "created_at", "updated_at")
SELECT gen_random_uuid(), "id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "users" WHERE "role" = 'PATIENT';

ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_profiles_identity_source"
CHECK (("user_id" IS NULL AND "full_name" IS NOT NULL AND "email" IS NOT NULL)
    OR ("user_id" IS NOT NULL AND "full_name" IS NULL AND "email" IS NULL));
