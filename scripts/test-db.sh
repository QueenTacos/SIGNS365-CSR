#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
./scripts/local-db-reset.sh
su postgres -c "psql -q -v ON_ERROR_STOP=1 -d ${DB:-csrdesk_test} -f supabase/tests/db_tests.sql"
