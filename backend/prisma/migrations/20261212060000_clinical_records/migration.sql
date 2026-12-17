-- CreateEnum
CREATE TYPE "VisitStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "CarePlanStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "RoutineType" AS ENUM ('MORNING', 'EVENING');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AdminResource" ADD VALUE 'VISIT_RECORD';
ALTER TYPE "AdminResource" ADD VALUE 'CARE_PLAN';

-- CreateTable
CREATE TABLE "visit_records" (
    "id" UUID NOT NULL,
    "patient_profile_id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "appointment_id" UUID,
    "supersedes_id" UUID,
    "visit_date" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "skin_assessment" TEXT NOT NULL,
    "treatment" TEXT NOT NULL,
    "progress" TEXT NOT NULL,
    "recommendations" TEXT NOT NULL,
    "follow_up_date" DATE,
    "status" "VisitStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "visit_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "private_clinical_notes" (
    "visit_record_id" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "private_clinical_notes_pkey" PRIMARY KEY ("visit_record_id")
);

-- CreateTable
CREATE TABLE "care_plans" (
    "id" UUID NOT NULL,
    "patient_profile_id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "visit_record_id" UUID,
    "title" VARCHAR(120) NOT NULL,
    "instructions" TEXT NOT NULL,
    "precautions" TEXT NOT NULL,
    "status" "CarePlanStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "care_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "care_plan_steps" (
    "id" UUID NOT NULL,
    "care_plan_id" UUID NOT NULL,
    "routine" "RoutineType" NOT NULL,
    "position" INTEGER NOT NULL,
    "product" VARCHAR(120) NOT NULL,
    "instructions" TEXT NOT NULL,
    "amount" VARCHAR(80),
    "frequency" VARCHAR(120) NOT NULL,

    CONSTRAINT "care_plan_steps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "visit_records_supersedes_id_key" ON "visit_records"("supersedes_id");

-- CreateIndex
CREATE INDEX "visit_records_patient_profile_id_visit_date_idx" ON "visit_records"("patient_profile_id", "visit_date");

-- CreateIndex
CREATE INDEX "care_plans_patient_profile_id_published_at_idx" ON "care_plans"("patient_profile_id", "published_at");

-- CreateIndex
CREATE UNIQUE INDEX "care_plan_steps_care_plan_id_routine_position_key" ON "care_plan_steps"("care_plan_id", "routine", "position");

-- AddForeignKey
ALTER TABLE "visit_records" ADD CONSTRAINT "visit_records_patient_profile_id_fkey" FOREIGN KEY ("patient_profile_id") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_records" ADD CONSTRAINT "visit_records_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_records" ADD CONSTRAINT "visit_records_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_records" ADD CONSTRAINT "visit_records_supersedes_id_fkey" FOREIGN KEY ("supersedes_id") REFERENCES "visit_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "private_clinical_notes" ADD CONSTRAINT "private_clinical_notes_visit_record_id_fkey" FOREIGN KEY ("visit_record_id") REFERENCES "visit_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "care_plans" ADD CONSTRAINT "care_plans_patient_profile_id_fkey" FOREIGN KEY ("patient_profile_id") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "care_plans" ADD CONSTRAINT "care_plans_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "care_plans" ADD CONSTRAINT "care_plans_visit_record_id_fkey" FOREIGN KEY ("visit_record_id") REFERENCES "visit_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "care_plan_steps" ADD CONSTRAINT "care_plan_steps_care_plan_id_fkey" FOREIGN KEY ("care_plan_id") REFERENCES "care_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE UNIQUE INDEX "care_plans_one_active_per_patient"
ON "care_plans" ("patient_profile_id") WHERE "status" = 'ACTIVE';

ALTER TABLE "visit_records" ADD CONSTRAINT "visit_publication_timestamp"
CHECK (("status" = 'PUBLISHED') = ("published_at" IS NOT NULL));

ALTER TABLE "care_plans" ADD CONSTRAINT "plan_publication_timestamp"
CHECK (("status" <> 'DRAFT') = ("published_at" IS NOT NULL));
