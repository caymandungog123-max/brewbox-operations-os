#!/bin/sh
# Fresh local database: stub of the live schema + the migration + the checks.
set -e
P="psql -h /tmp -p 55432 -U postgres -v ON_ERROR_STOP=1 -q"
D=$(dirname "$0")
$P -d postgres -c "drop database if exists tbb" -c "create database tbb" >/dev/null
$P -d tbb -f "$D/stub.sql" >/dev/null
$P -d tbb -f "$D/../migrations/20261207_customer_app.sql" >/dev/null 2>&1
$P -d tbb -f "$D/../migrations/20261207_customer_app.sql" >/dev/null 2>&1   # must be safe to run twice
$P -d tbb -At -f "$D/sql_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
