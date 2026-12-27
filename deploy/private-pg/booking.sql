-- Apply after the base grants, with the portal fenced. No role or identity changes.
BEGIN;
GRANT INSERT(id,full_name,email,password_hash,email_verified_at,created_at,updated_at),
  UPDATE(full_name,email_verified_at) ON users TO vd_runtime;
GRANT SELECT,INSERT(id,user_id,created_at,updated_at),UPDATE(phone,updated_at) ON patient_profiles TO vd_runtime;
-- FOR SHARE on the catalogue needs UPDATE on at least one column.
GRANT SELECT,UPDATE(display_order) ON treatments TO vd_runtime;
GRANT SELECT ON treatment_categories TO vd_runtime;
GRANT SELECT,UPDATE ON clinic_schedules TO vd_runtime;
GRANT SELECT,INSERT,UPDATE(status,starts_at,ends_at,appointment_date) ON appointments TO vd_runtime;
GRANT SELECT,INSERT ON admin_status_changes TO vd_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON account_email_intake,account_actions TO vd_runtime;
GRANT SELECT,INSERT,UPDATE ON account_email_jobs TO vd_runtime;
GRANT SELECT(day,scope,requests),INSERT(day,scope,requests),UPDATE(requests) ON writing_usage TO vd_runtime;
COMMIT;
