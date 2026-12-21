#!/bin/bash
set -euo pipefail
test "$(id -un)" = postgres
test "$1" = fresh-staff-only
cd /opt/operator
test "$(psql -XAt -d postgres -c "select count(*) from pg_database where datname='vd_staff'")" = 0
psql -X -v ON_ERROR_STOP=1 -d postgres -f operator.sql
export CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1
node node_modules/prisma/build/index.js migrate deploy --config prisma.config.mjs
node node_modules/prisma/build/index.js migrate status --config prisma.config.mjs
test "$(psql -XAt -d vd_staff -c 'select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null')" = 23
for file in backend/prisma/migrations/*/migration.sql; do
  name=$(basename "$(dirname "$file")")
  [[ "$name" =~ ^[a-z0-9_]+$ ]]
  test "$(sha256sum "$file" | cut -d' ' -f1)" = "$(psql -XAt -d vd_staff -c "select checksum from _prisma_migrations where migration_name='$name'")"
done
psql -X -v ON_ERROR_STOP=1 -d vd_staff -f grants.sql
