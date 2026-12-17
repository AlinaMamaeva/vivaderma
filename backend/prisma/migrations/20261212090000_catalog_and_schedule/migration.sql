-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AdminResource" ADD VALUE 'TREATMENT';
ALTER TYPE "AdminResource" ADD VALUE 'TREATMENT_CATEGORY';
ALTER TYPE "AdminResource" ADD VALUE 'CLINIC_SCHEDULE';

-- AlterTable
ALTER TABLE "treatments" ADD COLUMN     "aftercare" TEXT,
ADD COLUMN     "audit_id" UUID NOT NULL DEFAULT gen_random_uuid(),
ADD COLUMN     "category_id" UUID,
ADD COLUMN     "details" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "display_order" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "image_key" VARCHAR(64),
ADD COLUMN     "preparation" TEXT,
ADD COLUMN     "summary" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "treatment_categories" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "acne_program" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "treatment_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinic_schedules" (
    "id" UUID NOT NULL,
    "time_zone" TEXT NOT NULL,
    "weekly" JSONB NOT NULL,
    "exceptions" JSONB NOT NULL,
    "slot_minutes" INTEGER NOT NULL,
    "min_advance_minutes" INTEGER NOT NULL,
    "max_booking_days" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "clinic_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "treatment_categories_name_key" ON "treatment_categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "treatments_audit_id_key" ON "treatments"("audit_id");

-- CreateIndex
CREATE UNIQUE INDEX "treatments_image_key_key" ON "treatments"("image_key");

-- AddForeignKey
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "treatment_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "appointments" ADD COLUMN "treatment_name" VARCHAR(120),
  ADD COLUMN "treatment_price_cents" INTEGER, ADD COLUMN "treatment_duration" INTEGER;

-- Existing bookings predate snapshots. Preserve the actual booked duration and the current catalog name and price.
UPDATE "appointments" a SET "treatment_name" = t.name, "treatment_price_cents" = t.price_cents,
  "treatment_duration" = CEIL(EXTRACT(EPOCH FROM (a.ends_at - a.starts_at)) / 60)::integer
FROM "treatments" t WHERE t.id = a.treatment_id;
ALTER TABLE "appointments" ALTER COLUMN "treatment_name" SET NOT NULL,
  ALTER COLUMN "treatment_duration" SET NOT NULL;

INSERT INTO treatment_categories (id, name, acne_program) VALUES
  ('10000000-0000-4000-8000-000000000001', 'Facials', false),
  ('10000000-0000-4000-8000-000000000002', 'Acne Program', true);
UPDATE treatments SET category_id = '10000000-0000-4000-8000-000000000001', display_order = 0, summary = 'A focused facial for clogged pores, blackheads, and visible congestion.', details = 'I start with a brief skin assessment, then cleanse and prep your skin for careful manual extractions where appropriate. I finish with a calming mask, moisturizer, and sun protection, and share simple aftercare guidance.' WHERE id = 'pore-clearing';
UPDATE treatments SET category_id = '10000000-0000-4000-8000-000000000001', display_order = 10, summary = 'A personalized facial for skin that feels dry or sensitive or looks dull.', details = 'We start by discussing your current routine and how your skin has been feeling. I select each step based on what your skin needs that day, including gentle exfoliation when appropriate and a mask suited to your skin. I finish with moisturizer and sun protection and share home care recommendations.' WHERE id = 'customized';
UPDATE treatments SET category_id = '10000000-0000-4000-8000-000000000002', display_order = 20, summary = 'An in-person consultation and customized facial with manual extractions when appropriate.', details = 'We’ll review your breakout history, current skincare routine, and products you’ve tried. I’ll assess your skin and tailor the facial to your needs. Your visit includes gentle cleansing, manual extractions where appropriate, and a calming mask. We’ll finish with personalized home care and aftercare recommendations.' WHERE id = 'in-person-acne';
UPDATE treatments SET category_id = '10000000-0000-4000-8000-000000000002', display_order = 30, summary = 'A one-on-one video consultation to review your breakouts and get personalized skincare guidance.', details = 'We’ll discuss your skin history and look at the products you currently use. I’ll help you decide what to keep, where to simplify, and how to build a practical home care routine for acne-prone skin. You’ll leave with clear next steps.' WHERE id = 'virtual-acne';
