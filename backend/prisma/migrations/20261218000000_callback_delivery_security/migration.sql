-- No pre-migration row has evidence of consent to this delivery policy.
-- Keep original attempts, acceptance times and request history intact.
BEGIN;
CREATE TYPE "CallbackDeliveryState" AS ENUM
  ('QUARANTINED', 'PENDING', 'SENDING', 'ACCEPTED', 'AMBIGUOUS', 'FAILED', 'DISCARDED');

ALTER TABLE "callback_notifications"
  ADD COLUMN "delivery_state" "CallbackDeliveryState" NOT NULL DEFAULT 'QUARANTINED',
  ADD COLUMN "policy_hash" CHAR(64),
  ADD COLUMN "delivery_key" UUID;

UPDATE "callback_notifications" SET "delivery_state" = 'ACCEPTED'
WHERE "accepted_at" IS NOT NULL;

ALTER TABLE "callback_notifications" ADD CONSTRAINT "callback_delivery_binding"
  CHECK ("delivery_state" NOT IN ('PENDING', 'SENDING') OR
    ("policy_hash" IS NOT NULL AND "policy_hash" ~ '^[0-9a-f]{64}$'
      AND "delivery_key" IS NOT NULL AND "accepted_at" IS NULL
      AND (("delivery_state" = 'PENDING' AND "attempts" BETWEEN 0 AND 5)
        OR ("delivery_state" = 'SENDING' AND "attempts" BETWEEN 1 AND 6))));

CREATE UNIQUE INDEX "callback_notifications_delivery_key_key" ON "callback_notifications" ("delivery_key");
CREATE INDEX "callback_delivery_due" ON "callback_notifications" ("delivery_state", "channel", "next_attempt_at");
COMMIT;
