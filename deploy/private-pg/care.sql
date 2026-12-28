-- Apply while fenced, after the Phase 1 booking grants.
BEGIN;
GRANT INSERT(full_name,email,phone), UPDATE(full_name,email,user_id,retired_at) ON patient_profiles TO vd_runtime;
GRANT SELECT,INSERT,UPDATE ON visit_records,care_plans,routine_completions,messaging_verifications TO vd_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON private_clinical_notes,routine_feedback TO vd_runtime;
GRANT SELECT,INSERT,DELETE ON care_plan_steps TO vd_runtime;
GRANT SELECT,INSERT,UPDATE(status,published_at) ON patient_photos TO vd_runtime;
GRANT SELECT,INSERT,UPDATE(reviewed_at,timeline_photo_id) ON patient_photo_submissions TO vd_runtime;
GRANT SELECT,INSERT,UPDATE(updated_at) ON patient_conversations TO vd_runtime;
GRANT SELECT,INSERT ON patient_messages,message_read_receipts TO vd_runtime;
GRANT USAGE ON SEQUENCE patient_messages_ordinal_seq TO vd_runtime;
GRANT SELECT,INSERT,UPDATE(read_at) ON in_app_notifications TO vd_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON in_app_notification_jobs TO vd_runtime;
COMMIT;
