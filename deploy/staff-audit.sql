-- Execute on the runtime connection only. All columns should be true.
-- TLS presence is distinct from certificate/hostname verification.
WITH r AS (SELECT * FROM pg_roles WHERE rolname=current_user)
SELECT
  EXISTS (SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl) AS tls,
  NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AS limited,
  NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid) AS no_memberships,
  NOT has_schema_privilege('public','CREATE') AND NOT has_database_privilege(current_database(),'CREATE') AS no_ddl,
  NOT EXISTS (SELECT FROM pg_class c WHERE c.relnamespace='public'::regnamespace
    AND c.relkind IN ('r','p','v','m','f') AND c.relname NOT IN ('users','StaffAccess','auth_sessions','rate_limit_buckets','AccessEvent','account_actions')
    AND (has_any_column_privilege(c.oid,'SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(c.oid,'DELETE,TRUNCATE,TRIGGER'))) AS no_other_table_access,
  NOT has_column_privilege('users','role','UPDATE') AND NOT has_table_privilege('users','INSERT,DELETE,TRUNCATE')
    AND NOT has_column_privilege('"StaffAccess"','role','UPDATE')
    AND NOT has_column_privilege('"StaffAccess"','active','UPDATE')
    AND NOT has_table_privilege('"StaffAccess"','INSERT,DELETE,TRUNCATE') AS no_role_management,
  has_table_privilege('"AccessEvent"','INSERT') AND NOT has_table_privilege('"AccessEvent"','DELETE,TRUNCATE')
    AND NOT has_any_column_privilege('"AccessEvent"','UPDATE') AS append_audit,
  has_table_privilege('auth_sessions','DELETE') AND has_table_privilege('rate_limit_buckets','UPDATE') AS session_controls,
  NOT EXISTS (SELECT FROM users WHERE role NOT IN ('ADMIN','PATIENT')) AND
    NOT has_any_column_privilege('users','INSERT') AND
    NOT EXISTS (SELECT FROM "StaffAccess" s JOIN users u ON u.id=s."userId" WHERE u.role <> 'ADMIN') AS valid_account_roles
FROM r;
