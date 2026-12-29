-- Only after the additive migration, during approved activation.
BEGIN;
GRANT SELECT, INSERT, UPDATE ON assistant_limits, assistant_days TO vd_runtime;
COMMIT;
