-- Fenced portal only. Preserve data, staff permissions and audit records.
BEGIN;
REVOKE ALL ON patient_profiles,treatments,treatment_categories,clinic_schedules,appointments,
  admin_status_changes,account_email_intake,account_email_jobs,writing_usage,account_actions FROM vd_runtime;
REVOKE INSERT(id,full_name,email,password_hash,email_verified_at,created_at,updated_at),
  UPDATE(full_name,email_verified_at) ON users FROM vd_runtime;
GRANT SELECT,UPDATE(state) ON account_actions TO vd_runtime;
COMMIT;
