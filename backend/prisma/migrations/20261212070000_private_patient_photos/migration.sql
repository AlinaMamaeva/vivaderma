-- CreateEnum
CREATE TYPE "PatientPhotoType" AS ENUM ('BEFORE', 'AFTER', 'PROGRESS');

-- CreateEnum
CREATE TYPE "PatientPhotoAngle" AS ENUM ('FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'OTHER');

-- CreateEnum
CREATE TYPE "PatientPhotoStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- AlterEnum
ALTER TYPE "AdminResource" ADD VALUE 'PATIENT_PHOTO';

-- CreateTable
CREATE TABLE "patient_photos" (
    "id" UUID NOT NULL,
    "patient_profile_id" UUID NOT NULL,
    "visit_record_id" UUID,
    "admin_id" UUID NOT NULL,
    "storage_key" VARCHAR(64) NOT NULL,
    "photo_date" DATE NOT NULL,
    "type" "PatientPhotoType" NOT NULL,
    "angle" "PatientPhotoAngle" NOT NULL,
    "description" TEXT,
    "status" "PatientPhotoStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "patient_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "patient_photos_storage_key_key" ON "patient_photos"("storage_key");

-- CreateIndex
CREATE INDEX "patient_photos_patient_profile_id_status_photo_date_idx" ON "patient_photos"("patient_profile_id", "status", "photo_date");

-- AddForeignKey
ALTER TABLE "patient_photos" ADD CONSTRAINT "patient_photos_patient_profile_id_fkey" FOREIGN KEY ("patient_profile_id") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_photos" ADD CONSTRAINT "patient_photos_visit_record_id_fkey" FOREIGN KEY ("visit_record_id") REFERENCES "visit_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_photos" ADD CONSTRAINT "patient_photos_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "patient_photos" ADD CONSTRAINT "patient_photo_publication_timestamp"
CHECK (("status" = 'PUBLISHED') = ("published_at" IS NOT NULL));
