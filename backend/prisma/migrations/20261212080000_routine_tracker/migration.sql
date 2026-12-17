-- AlterTable
ALTER TABLE "care_plan_steps" ADD COLUMN     "repeat_every_days" INTEGER,
ADD COLUMN     "weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- CreateTable
CREATE TABLE "routine_completions" (
    "patient_profile_id" UUID NOT NULL,
    "care_plan_id" UUID NOT NULL,
    "care_plan_step_id" UUID NOT NULL,
    "routine_date" DATE NOT NULL,
    "completed" BOOLEAN NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "routine_completions_pkey" PRIMARY KEY ("patient_profile_id","care_plan_step_id","routine_date")
);

-- CreateTable
CREATE TABLE "routine_feedback" (
    "patient_profile_id" UUID NOT NULL,
    "care_plan_id" UUID NOT NULL,
    "routine_date" DATE NOT NULL,
    "text" VARCHAR(1000) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "routine_feedback_pkey" PRIMARY KEY ("patient_profile_id","care_plan_id","routine_date")
);

-- CreateIndex
CREATE INDEX "routine_completions_patient_profile_id_routine_date_idx" ON "routine_completions"("patient_profile_id", "routine_date");

-- CreateIndex
CREATE INDEX "routine_feedback_patient_profile_id_routine_date_idx" ON "routine_feedback"("patient_profile_id", "routine_date");

-- AddForeignKey
ALTER TABLE "routine_completions" ADD CONSTRAINT "routine_completions_patient_profile_id_fkey" FOREIGN KEY ("patient_profile_id") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routine_completions" ADD CONSTRAINT "routine_completions_care_plan_id_fkey" FOREIGN KEY ("care_plan_id") REFERENCES "care_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routine_completions" ADD CONSTRAINT "routine_completions_care_plan_step_id_fkey" FOREIGN KEY ("care_plan_step_id") REFERENCES "care_plan_steps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routine_feedback" ADD CONSTRAINT "routine_feedback_patient_profile_id_fkey" FOREIGN KEY ("patient_profile_id") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routine_feedback" ADD CONSTRAINT "routine_feedback_care_plan_id_fkey" FOREIGN KEY ("care_plan_id") REFERENCES "care_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Only an unambiguous legacy daily instruction implies a schedule.
UPDATE "care_plan_steps" SET "weekdays" = ARRAY[0, 1, 2, 3, 4, 5, 6]
WHERE lower(btrim("frequency")) IN ('daily', 'every day', 'once daily', 'once a day');

ALTER TABLE "care_plan_steps" ADD CONSTRAINT "care_plan_step_schedule"
CHECK ("weekdays" IS NOT NULL AND "weekdays" <@ ARRAY[0, 1, 2, 3, 4, 5, 6] AND
  ("repeat_every_days" IS NULL OR ("repeat_every_days" BETWEEN 2 AND 30 AND cardinality("weekdays") = 0)));

ALTER TABLE "routine_completions" ADD CONSTRAINT "routine_completion_timestamp"
CHECK ("completed" = ("completed_at" IS NOT NULL));
