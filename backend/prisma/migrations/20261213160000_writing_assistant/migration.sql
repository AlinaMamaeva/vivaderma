ALTER TYPE "AdminResource" ADD VALUE 'WRITING_SETTINGS';

CREATE TABLE "writing_settings" (
  "id" TEXT PRIMARY KEY DEFAULT 'clinic',
  "daily_limit" INTEGER NOT NULL CHECK ("daily_limit" BETWEEN 1 AND 1000)
);

CREATE TABLE "writing_usage" (
  "day" DATE NOT NULL,
  "scope" VARCHAR(12) NOT NULL,
  "requests" INTEGER NOT NULL DEFAULT 0,
  "input_tokens" INTEGER NOT NULL DEFAULT 0,
  "output_tokens" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "last_error" VARCHAR(32),
  PRIMARY KEY ("day", "scope")
);
