#!/bin/sh
# Fresh local database: activity log stub + migration, then the reports/receipts/void migration (twice) + checks.
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
$P -d postgres -c "drop database if exists tbbvoid" -c "create database tbbvoid" >/dev/null 2>&1
$P -d tbbvoid -f "$D/stub_activity.sql" >/dev/null
$P -d tbbvoid -f "$D/stub_void.sql" >/dev/null
$P -d tbbvoid -c "set client_min_messages = warning" -f "$D/../migrations/20261220_activity_log.sql" >/dev/null
$P -d tbbvoid -c "set client_min_messages = warning" -f "$D/../migrations/20261221_reports_receipts_void.sql" >/dev/null
$P -d tbbvoid -c "set client_min_messages = warning" -f "$D/../migrations/20261221_reports_receipts_void.sql" >/dev/null   # safe to run twice
psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -q -d tbbvoid -At -f "$D/void_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL" | sed 's/^psql:[^N]*NOTICE:  /  /'
