#!/bin/sh
# Fresh local database: stub + the activity log migration (twice) + checks. PGHOST/PGPORT pick the local Postgres.
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
M="$D/../migrations/20261220_activity_log.sql"
$P -d postgres -c "drop database if exists tbbact" -c "create database tbbact" >/dev/null 2>&1
$P -d tbbact -f "$D/stub_activity.sql" >/dev/null
$P -d tbbact -c "set client_min_messages = warning" -f "$M" >/dev/null
$P -d tbbact -c "set client_min_messages = warning" -f "$M" >/dev/null   # must be safe to run twice
$P -d tbbact -At -f "$D/activity_test.sql" 2>&1 | grep -E "NOTICE|ERROR|WARNING|FAIL" | sed 's/^psql:[^N]*NOTICE:  /  /'
