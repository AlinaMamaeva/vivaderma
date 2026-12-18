BEGIN;
LOCK TABLE auth_sessions IN ACCESS EXCLUSIVE MODE;
-- CreateEnum
CREATE TYPE "StaffRole" AS ENUM ('OWNER', 'CLINICIAN', 'RECEPTIONIST', 'SHOP_MANAGER');

-- AlterTable
ALTER TABLE "auth_sessions" ADD COLUMN     "activityAt" TIMESTAMPTZ(3),
ADD COLUMN     "mfaAt" TIMESTAMPTZ(3),
ADD COLUMN     "staffVersion" INTEGER,
ADD COLUMN     "verifiedFor" TEXT,
ADD COLUMN     "verifiedUntil" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "StaffAccess" (
    "userId" UUID NOT NULL,
    "role" "StaffRole" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "secret" TEXT,
    "lastStep" INTEGER NOT NULL DEFAULT -1,
    "recovery" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "grantHash" TEXT,
    "grantUntil" TIMESTAMPTZ(3),
    "pendingSecret" TEXT,
    "challengeHash" TEXT,
    "challengeUntil" TIMESTAMPTZ(3),
    "challengeVersion" INTEGER,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),

    CONSTRAINT "StaffAccess_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AccessEvent" (
    "id" UUID NOT NULL,
    "actor" UUID,
    "action" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "target" UUID,
    "outcome" TEXT NOT NULL,
    "correlation" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StaffAccess_challengeHash_key" ON "StaffAccess"("challengeHash");

-- CreateIndex
CREATE INDEX "AccessEvent_actor_at_idx" ON "AccessEvent"("actor", "at");

-- CreateIndex
CREATE INDEX "AccessEvent_target_at_idx" ON "AccessEvent"("target", "at");

-- AddForeignKey
ALTER TABLE "StaffAccess" ADD CONSTRAINT "StaffAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DELETE FROM auth_sessions USING users WHERE auth_sessions.user_id = users.id AND users.role = 'ADMIN';

-- Do not let a pre-MFA server mint privileged sessions after cutover.
CREATE FUNCTION require_staff_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND role = 'ADMIN') AND
     (NEW."mfaAt" IS NULL OR NEW."activityAt" IS NULL OR NOT EXISTS (
       SELECT 1 FROM "StaffAccess" a JOIN users u ON u.id = a."userId"
       WHERE a."userId" = NEW.user_id AND a.active AND a.secret IS NOT NULL
         AND u.session_version = NEW."staffVersion"
     )) THEN
    RAISE EXCEPTION 'Staff verification required' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER staff_session_insert BEFORE INSERT OR UPDATE OF user_id ON auth_sessions
  FOR EACH ROW EXECUTE FUNCTION require_staff_session();

ALTER TABLE "StaffAccess" ADD CONSTRAINT staff_flow_integrity CHECK (
  ("grantHash" IS NULL) = ("grantUntil" IS NULL)
  AND ("challengeHash" IS NULL) = ("challengeUntil" IS NULL)
  AND ("challengeHash" IS NULL) = ("challengeVersion" IS NULL)
  AND ("pendingSecret" IS NULL OR ("challengeHash" IS NOT NULL AND secret IS NULL))
  AND ("grantHash" IS NULL OR (secret IS NULL AND "challengeHash" IS NULL))
  AND failures BETWEEN 0 AND 4 AND "lastStep" >= -1
);
COMMIT;
