#!/bin/sh
# Fresh local database: stub of the live schema + the catering billing migration (twice) + checks.
# Needs a local Postgres; PGHOST/PGPORT pick it (default /tmp, 55432).
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
M="$D/../migrations/20261219_catering_billing.sql"
$P -d postgres -c "drop database if exists tbbcat" -c "create database tbbcat" >/dev/null 2>&1
$P -d tbbcat -f "$D/stub_catering.sql" >/dev/null
$P -d tbbcat -c "set client_min_messages = warning" -f "$M" >/dev/null
$P -d tbbcat -c "set client_min_messages = warning" -f "$M" >/dev/null   # must be safe to run twice
$P -d tbbcat -At -f "$D/catering_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
