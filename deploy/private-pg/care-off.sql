-- Fence the service first. Preserve all records and the separate photo mount.
BEGIN;
REVOKE INSERT(full_name,email,phone), UPDATE(full_name,email,user_id,retired_at) ON patient_profiles FROM vd_runtime;
REVOKE USAGE ON SEQUENCE patient_messages_ordinal_seq FROM vd_runtime;
REVOKE ALL ON visit_records,
  care_plans,
  routine_completions,
  messaging_verifications,
  private_clinical_notes,
  routine_feedback,
  care_plan_steps,
  patient_photos,
  patient_photo_submissions,
  patient_conversations,
  patient_messages,
  message_read_receipts,
  in_app_notifications,
  in_app_notification_jobs FROM vd_runtime;
COMMIT;
