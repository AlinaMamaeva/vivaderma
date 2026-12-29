BEGIN;
REVOKE SELECT, INSERT, UPDATE ON assistant_limits, assistant_days FROM vd_runtime;
COMMIT;
