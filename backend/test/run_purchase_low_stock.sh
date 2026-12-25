#!/bin/sh
# Fresh local database: stub of the live schema + purchasing + the low stock migration (twice) + the checks.
set -e
P="psql ${PGARGS:--h /tmp -p 55432 -U postgres} -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
$P -d postgres -c "drop database if exists tbl" -c "create database tbl" >/dev/null 2>&1
for f in "$D/stub_purchasing.sql" "$D/../migrations/20261212_purchasing.sql" "$D/../migrations/20261224_purchase_low_stock.sql" "$D/../migrations/20261224_purchase_low_stock.sql"; do PGOPTIONS="-c client_min_messages=warning" $P -d tbl -f "$f" >/dev/null; done
$P -d tbl -At -f "$D/${1:-purchase_low_stock_test.sql}" 2>&1 | grep -E "NOTICE|ERROR|FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
