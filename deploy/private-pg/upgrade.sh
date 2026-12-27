#!/bin/bash
# Approved maintenance only. No bootstrap, grants or reset.
set -euo pipefail
test "$(id -un)" = postgres
test "${1:-}" = fenced-backup-restored
cd /opt/operator
query() { psql -XAt -v ON_ERROR_STOP=1 -d vd_staff -c "$1"; }
check() {
  local expected=$1 count=0 file name
  test "$(query 'SELECT count(*) FROM _prisma_migrations WHERE rolled_back_at IS NULL')" = "$expected"
  for file in backend/prisma/migrations/*/migration.sql; do
    name=$(basename "$(dirname "$file")")
    [[ "$name" =~ ^[a-z0-9_]+$ ]]
    if [[ "$expected" = 23 && "$name" = 20261223000000_appointment_notice ]]; then continue; fi
    test "$(sha256sum "$file" | cut -d' ' -f1)" = "$(query "SELECT checksum FROM _prisma_migrations WHERE migration_name='$name' AND finished_at IS NOT NULL AND rolled_back_at IS NULL")"
    count=$((count+1))
  done
  test "$count" = "$expected"
}
test "$(query "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend'")" = 0
test "$(find backend/prisma/migrations -name migration.sql | wc -l)" = 24
check 23
export CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1
node node_modules/prisma/build/index.js migrate deploy --config prisma.config.mjs
node node_modules/prisma/build/index.js migrate status --config prisma.config.mjs
check 24
