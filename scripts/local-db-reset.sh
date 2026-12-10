#!/usr/bin/env bash
# Rebuild the local test database from migrations (plain Postgres + auth shim).
set -euo pipefail
DB=${DB:-csrdesk_test}
cd "$(dirname "$0")/.."
su postgres -c "psql -q -c 'drop database if exists $DB' -c 'create database $DB'" >/dev/null
run() { su postgres -c "psql -q -v ON_ERROR_STOP=1 -d $DB -f '$1'"; }
run supabase/tests/local_shim.sql
for f in supabase/migrations/*.sql; do
  case "$f" in *storage*|*cron*) continue;; esac   # Supabase-only
  grep -v 'pg_net' "$f" > /tmp/csr_mig.sql; chmod 644 /tmp/csr_mig.sql   # pg_net is Supabase-only
  run /tmp/csr_mig.sql
done
su postgres -c "psql -q -d $DB -c 'grant all on all tables in schema public to service_role'"
echo "local db ready"
