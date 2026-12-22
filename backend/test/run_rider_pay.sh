#!/bin/sh
# Fresh local database: activity log stub + migration, rider pay stub, then the rider pay migration (twice) + checks.
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
$P -d postgres -c "drop database if exists tbbriderpay" -c "create database tbbriderpay" >/dev/null 2>&1
$P -d tbbriderpay -f "$D/stub_activity.sql" >/dev/null
$P -d tbbriderpay -c "set client_min_messages = warning" -f "$D/../migrations/20261220_activity_log.sql" >/dev/null
$P -d tbbriderpay -f "$D/stub_rider_pay.sql" >/dev/null
$P -d tbbriderpay -c "set client_min_messages = warning" -f "$D/../migrations/20261222c_rider_pay.sql" >/dev/null
$P -d tbbriderpay -c "set client_min_messages = warning" -f "$D/../migrations/20261222c_rider_pay.sql" >/dev/null   # safe to run twice
psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -q -d tbbriderpay -At -f "$D/rider_pay_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL" | sed 's/^psql:[^N]*NOTICE:  /  /'
