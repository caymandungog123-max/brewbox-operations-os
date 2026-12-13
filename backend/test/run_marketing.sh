#!/bin/sh
# Fresh local database: stub of the live schema + the Phase 4 marketing/rider migration (twice) + the checks.
set -e
P="psql -h /tmp -p 55432 -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
M="$D/../migrations/20261214_marketing_riders.sql"
$P -d postgres -c "drop database if exists tbm" -c "create database tbm" >/dev/null 2>&1
$P -d tbm -f "$D/stub.sql" >/dev/null
$P -d tbm -f "$D/../migrations/20261207_customer_app.sql" >/dev/null 2>&1
$P -d tbm -f "$D/stub_marketing.sql" >/dev/null 2>&1
$P -d tbm -f "$M" >/dev/null 2>&1
$P -d tbm -f "$M" >/dev/null 2>&1  # must be safe to run twice
psql -h /tmp -p 55432 -U postgres -q -d tbm -At -f "$D/marketing_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
