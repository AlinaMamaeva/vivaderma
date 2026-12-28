#!/bin/bash
# Disposable loopback only. Run with env -i PATH="$PATH" HOME="$HOME".
set -euo pipefail
export CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1
umask 077
test ! -e backend/.env && test ! -e .env || exit 1
test -z "${DATABASE_URL:-}"
work=$(mktemp -d /private/tmp/vd-patient.XXXXXXXX)
name="vd-patient-$(openssl rand -hex 8)"
export POSTGRES_PASSWORD=$(openssl rand -hex 32)
docker run --pull=never --name "$name" --log-driver none --tmpfs /var/lib/postgresql/data -p 127.0.0.1::5432 -e POSTGRES_PASSWORD -e POSTGRES_DB=vd_staff -d postgres:17 >/dev/null
trap 'docker rm -f "$name" >/dev/null; rm -rf "$work"' EXIT
d(){ docker exec -i "$name" "$@"; }
q(){ d psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d vd_staff "$@"; }
for i in {1..50}; do if d pg_isready -h 127.0.0.1 -U postgres -d vd_staff >/dev/null; then break; fi; sleep .3; done
address=$(docker port "$name" 5432/tcp)
[[ "$address" =~ ^127\.0\.0\.1:[0-9]+$ && "$address" != 127.0.0.1:5432 ]]
export DATABASE_URL="postgresql://postgres:$POSTGRES_PASSWORD@$address/vd_staff"
cp -R backend/prisma "$work/prisma"

echo 'export default {schema:"prisma/schema.prisma",migrations:{path:"prisma/migrations"},datasource:{url:process.env.DATABASE_URL}}' > "$work/config.mjs"
migrate(){ node_modules/.bin/prisma migrate deploy --config "$work/config.mjs" >/dev/null; }
if [[ ${1:-} = appointment-email || ${1:-} = care ]]; then
  migrate
  q -c 'CREATE ROLE vd_runtime LOGIN CONNECTION LIMIT 12'
else
mv "$work/prisma/migrations/20261223000000_appointment_notice" "$work/"
migrate
test "$(q -c 'select count(*) from _prisma_migrations')" = 23
q <<'SQL'
CREATE ROLE vd_runtime LOGIN CONNECTION LIMIT 12;
INSERT INTO users(id,full_name,email,password_hash,role,updated_at) VALUES ('00000000-0000-4000-8000-000000000001','Synthetic','owner@example.test','disabled','ADMIN',now());
INSERT INTO "StaffAccess" ("userId",role,secret,recovery) SELECT id,'OWNER','synthetic',ARRAY['synthetic'] FROM users;
SQL
state(){ q -c 'SELECT md5(row_to_json(s)::text) FROM "StaffAccess" s'; }
before=$(state)
if q -c 'BEGIN; ALTER TABLE users ADD COLUMN rollback_probe boolean; SELECT 1/0; COMMIT' 2>/dev/null; then exit 1; fi
test "$(q -c "select count(*) from information_schema.columns where column_name='rollback_probe'")" = 0
mv "$work/20261223000000_appointment_notice" "$work/prisma/migrations/"
migrate
for file in backend/prisma/migrations/*/migration.sql; do
  test "$(shasum -a 256 "$file"|cut -d' ' -f1)" = "$(q -c "select checksum from _prisma_migrations where migration_name='$(basename "$(dirname "$file")")' and finished_at is not null")"
done
test "$(state)" = "$before"
fi
q -c "insert into clinic_schedules values ('10000000-0000-4000-8000-000000000010','America/New_York','$(node -p 'JSON.stringify(Array(7).fill([{start:"10:00",end:"16:00"}]))')','[]',30,60,14,now())"
q < deploy/private-pg/grants.sql
q < deploy/private-pg/booking.sql
pw=$(openssl rand -hex 32)
echo "ALTER ROLE vd_runtime PASSWORD '$pw';" | q
d bash -ec 'cd "$PGDATA"; openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj /CN=localhost -addext subjectAltName=IP:127.0.0.1 -keyout server.key -out server.crt 2>/dev/null; chown postgres server.key; chmod 600 server.key; echo ssl=on >>postgresql.conf; cat server.crt' > "$work/root.crt"
q -c 'select pg_reload_conf()' >/dev/null
sleep 1
export NODE_EXTRA_CA_CERTS="$work/root.crt" DATABASE_URL="postgresql://vd_runtime:$pw@$address/vd_staff?sslmode=verify-full"
unset POSTGRES_PASSWORD
if [[ ${1:-} = care ]]; then
  q < deploy/private-pg/care.sql
  q <<'SQL'
INSERT INTO users(id,full_name,email,password_hash,role,updated_at) VALUES ('00000000-0000-4000-8000-000000000001','Synthetic','owner@example.test','disabled','ADMIN',now());
INSERT INTO "StaffAccess" ("userId",role,secret,recovery) SELECT id,'OWNER','synthetic',ARRAY['synthetic'] FROM users;
SQL
  node backend/test/portal-rehearsal.mjs care
  q < deploy/private-pg/care-off.sql
  node backend/test/portal-rehearsal.mjs care-off
  exit
fi
if [[ ${1:-} = appointment-email ]]; then
  node backend/test/portal-rehearsal.mjs appointment-email
  exit
fi
node backend/test/portal-rehearsal.mjs
d bash -ec 'set -o pipefail; cd "$PGDATA"; openssl req -x509 -nodes -newkey rsa:3072 -days 1 -subj /CN=fixture -keyout backup.key -out backup.crt 2>/dev/null
pg_dump -U postgres --no-owner --no-acl -Fc vd_staff | openssl cms -encrypt -binary -outform DER -aes-256-gcm -recip backup.crt -keyopt rsa_padding_mode:oaep -keyopt rsa_oaep_md:sha256 > sealed
createdb -U postgres recovered
openssl cms -decrypt -binary -inform DER -in sealed -inkey backup.key -recip backup.crt | pg_restore -U postgres -d recovered --exit-on-error
head -c -16 sealed > damaged
if openssl cms -decrypt -binary -inform DER -in damaged -inkey backup.key -recip backup.crt >/dev/null 2>&1; then exit 1; fi'
for table in users '"StaffAccess"' appointments patient_profiles account_actions; do
  sql="select md5(jsonb_agg(to_jsonb(t) order by to_jsonb(t))::text) from $table t"
  test "$(q -c "$sql")" = "$(d psql -XAt -U postgres -d recovered -c "$sql")"
done
q < deploy/private-pg/emergency.sql
node backend/test/portal-rehearsal.mjs emergency
q -c 'select pg_database_size(current_database()),(select count(*) from appointments),(select count(*) from users)'
