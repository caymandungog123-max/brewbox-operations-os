#!/bin/sh
# Fresh local database: stub of the live schema + customer app + Privilege Club migration (twice) + checks.
set -e
P="psql -h /tmp -p 55432 -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
M="$D/../migrations/20261212_privilege_club.sql"
$P -d postgres -c "drop database if exists tbb" -c "create database tbb" >/dev/null 2>&1
$P -d tbb -f "$D/stub.sql" >/dev/null
$P -d tbb -f "$D/../migrations/20261207_customer_app.sql" >/dev/null 2>&1
$P -d tbb -f "$D/stub_privilege.sql" >/dev/null
$P -d tbb -f "$M" >/dev/null 2>&1
$P -d tbb -f "$M" >/dev/null 2>&1   # must be safe to run twice
$P -d tbb -At -v mig="$M" -f "$D/privilege_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
# The customer-app checks must still pass on top of the new migration, with the club on.
$P -d postgres -c "drop database if exists tbb" -c "create database tbb" >/dev/null 2>&1
$P -d tbb -f "$D/stub.sql" >/dev/null
$P -d tbb -f "$D/../migrations/20261207_customer_app.sql" >/dev/null 2>&1
$P -d tbb -f "$D/stub_privilege.sql" >/dev/null
$P -d tbb -f "$M" >/dev/null 2>&1
$P -d tbb -c "update public.loyalty_settings set pc_enabled = true"
echo "customer-app checks with the club on: $($P -d tbb -At -f "$D/sql_test.sql" 2>&1 | grep -c 'ok  ') of 40 ok"
