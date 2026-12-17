ALTER TYPE "NotificationType" ADD VALUE 'PATIENT_PHOTO_SUBMITTED';

ALTER TYPE "AdminResource" ADD VALUE 'PATIENT_PHOTO_SUBMISSION';

CREATE TABLE "patient_photo_submissions" (
    "id" UUID NOT NULL,
    "patient_profile_id" UUID NOT NULL,
    "submitted_by_id" UUID NOT NULL,
    "storage_key" VARCHAR(64) NOT NULL,
    "image_hash" CHAR(64) NOT NULL,
    "angle" "PatientPhotoAngle" NOT NULL,
    "comments" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_at" TIMESTAMPTZ(3),
    "timeline_photo_id" UUID,

    CONSTRAINT "patient_photo_submissions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "patient_photo_submissions_patient_profile_id_fkey" FOREIGN KEY ("patient_profile_id") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "patient_photo_submissions_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "patient_photo_submissions_timeline_photo_id_fkey" FOREIGN KEY ("timeline_photo_id") REFERENCES "patient_photos"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "patient_photo_submissions_storage_key_key" ON "patient_photo_submissions"("storage_key");
CREATE UNIQUE INDEX "patient_photo_submissions_timeline_photo_id_key" ON "patient_photo_submissions"("timeline_photo_id");
CREATE UNIQUE INDEX "photo_submissions_patient_submitter_hash_key" ON "patient_photo_submissions"("patient_profile_id", "submitted_by_id", "image_hash");
CREATE INDEX "patient_photo_submissions_patient_profile_id_created_at_idx" ON "patient_photo_submissions"("patient_profile_id", "created_at");
