-- CreateEnum
CREATE TYPE "AppointmentStatus" AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED');

-- CreateTable
CREATE TABLE "treatments" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "duration" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "price_cents" INTEGER,

    CONSTRAINT "treatments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointments" (
    "id" UUID NOT NULL,
    "treatment_id" TEXT NOT NULL,
    "appointment_date" DATE NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "client_name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "status" "AppointmentStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "appointments_starts_at_idx" ON "appointments"("starts_at");

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_treatment_id_fkey" FOREIGN KEY ("treatment_id") REFERENCES "treatments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "treatments"
  ADD CONSTRAINT "treatments_valid_duration" CHECK ("duration" BETWEEN 1 AND 720),
  ADD CONSTRAINT "treatments_valid_price" CHECK ("price_cents" >= 0);

ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_positive_interval" CHECK ("ends_at" > "starts_at"),
  ADD CONSTRAINT "appointments_no_overlap"
  EXCLUDE USING gist (tstzrange("starts_at", "ends_at", '[)') WITH &&)
  WHERE ("status" <> 'CANCELLED');

INSERT INTO "treatments" ("id", "name", "duration", "price_cents") VALUES
  ('pore-clearing', 'Pore-Clearing Facial', 60, NULL),
  ('customized', 'Customized Facial', 60, 18000),
  ('in-person-acne', 'In-Person Acne Consultation & Facial', 75, 20000),
  ('virtual-acne', 'Virtual Acne Consultation', 30, 5000);
