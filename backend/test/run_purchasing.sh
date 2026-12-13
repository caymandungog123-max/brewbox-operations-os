#!/bin/sh
# Fresh local database: stub of the live schema + the purchasing migration (twice) + the checks.
set -e
P="psql -h /tmp -p 55432 -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
M="$D/../migrations/20261212_purchasing.sql"
$P -d postgres -c "drop database if exists tbp" -c "create database tbp" >/dev/null 2>&1
$P -d tbp -f "$D/stub_purchasing.sql" >/dev/null
$P -d tbp -f "$M" >/dev/null 2>&1
$P -d tbp -f "$M" >/dev/null 2>&1   # must be safe to run twice
$P -d tbp -At -f "$D/purchasing_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
