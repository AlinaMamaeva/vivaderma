-- Execute on the runtime connection only. All columns should be true.
-- TLS presence is distinct from certificate/hostname verification.
WITH r AS (SELECT * FROM pg_roles WHERE rolname=current_user)
SELECT
  EXISTS (SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl) AS tls,
  NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AS limited,
  NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid) AS no_memberships,
  NOT has_schema_privilege('public','CREATE') AND NOT has_database_privilege(current_database(),'CREATE') AS no_ddl,
  NOT EXISTS (SELECT FROM pg_class c WHERE c.relnamespace='public'::regnamespace
    AND c.relkind IN ('r','p','v','m','f') AND c.relname NOT IN ('users','StaffAccess','auth_sessions','rate_limit_buckets','AccessEvent','account_actions',
      'patient_profiles','treatments','treatment_categories','clinic_schedules','appointments','admin_status_changes',
      'account_email_intake','account_email_jobs','writing_usage' /*store-admin-tables*/ /*assistant-tables*/,
      'visit_records',
      'care_plans',
      'routine_completions',
      'messaging_verifications',
      'private_clinical_notes',
      'routine_feedback',
      'care_plan_steps',
      'patient_photos',
      'patient_photo_submissions',
      'patient_conversations',
      'patient_messages',
      'message_read_receipts',
      'in_app_notifications',
      'in_app_notification_jobs')
    AND (has_any_column_privilege(c.oid,'SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(c.oid,'DELETE,TRUNCATE,TRIGGER'))) AS no_other_table_access,
  NOT has_column_privilege('users','role','UPDATE') AND NOT has_table_privilege('users','INSERT,DELETE,TRUNCATE')
    AND NOT has_column_privilege('"StaffAccess"','role','UPDATE')
    AND NOT has_column_privilege('"StaffAccess"','active','UPDATE')
    AND NOT has_table_privilege('"StaffAccess"','INSERT,DELETE,TRUNCATE') AS no_role_management,
  has_table_privilege('"AccessEvent"','INSERT') AND NOT has_table_privilege('"AccessEvent"','DELETE,TRUNCATE')
    AND NOT has_any_column_privilege('"AccessEvent"','UPDATE') AS append_audit,
  has_table_privilege('auth_sessions','DELETE') AND has_table_privilege('rate_limit_buckets','UPDATE') AS session_controls,
  NOT EXISTS (SELECT FROM users WHERE role NOT IN ('ADMIN','PATIENT')) AND
    has_column_privilege('users','email','INSERT') AND NOT has_column_privilege('users','role','INSERT') AND
    (SELECT column_default = '''PATIENT''::"UserRole"' FROM information_schema.columns
      WHERE table_schema='public' AND table_name='users' AND column_name='role') AND
    EXISTS (SELECT FROM pg_enum WHERE enumtypid='"AccountActionKind"'::regtype AND enumlabel='APPOINTMENT_NOTICE') AND
    EXISTS (SELECT FROM clinic_schedules WHERE id='10000000-0000-4000-8000-000000000010' AND time_zone='America/New_York') AND
    EXISTS (SELECT FROM treatments WHERE is_active AND duration>0) AND
    NOT EXISTS (SELECT FROM unnest(ARRAY['visit_records',
      'care_plans',
      'routine_completions',
      'messaging_verifications',
      'private_clinical_notes',
      'routine_feedback',
      'care_plan_steps',
      'patient_photos',
      'patient_photo_submissions',
      'patient_conversations',
      'patient_messages',
      'message_read_receipts',
      'in_app_notifications',
      'in_app_notification_jobs']) t
      WHERE NOT has_table_privilege(t,'SELECT') OR NOT has_table_privilege(t,'INSERT')
      OR has_table_privilege(t,'TRUNCATE,TRIGGER,REFERENCES')
      OR (t NOT IN ('private_clinical_notes','routine_feedback','care_plan_steps','in_app_notification_jobs')
          AND has_table_privilege(t,'DELETE'))) AND
    has_sequence_privilege('patient_messages_ordinal_seq','USAGE') AND
    NOT has_any_column_privilege('patient_messages','UPDATE') AND
    NOT has_column_privilege('patient_photos','storage_key','UPDATE') AND
    NOT has_column_privilege('patient_photo_submissions','storage_key','UPDATE') AND
    has_table_privilege('appointments','INSERT') AND has_table_privilege('account_email_jobs','UPDATE') AND
    NOT has_table_privilege('admin_status_changes','DELETE,TRUNCATE') AND
    NOT has_any_column_privilege('admin_status_changes','UPDATE') AND
    NOT EXISTS (SELECT FROM "StaffAccess" s JOIN users u ON u.id=s."userId" WHERE u.role <> 'ADMIN') AS valid_account_roles
FROM r;
