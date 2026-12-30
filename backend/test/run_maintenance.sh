#!/bin/sh
# Scheduled maintenance (Dec 30 2026): stub + the migration (twice) + checks. PGHOST/PGPORT pick the local Postgres (default /tmp:55432).
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd); M="$D/../migrations/20261230b_maintenance_schedule.sql"
$P -d postgres -c "drop database if exists tbbmt" -c "create database tbbmt" >/dev/null 2>&1
$P -d tbbmt -f "$D/stub_maintenance.sql" >/dev/null
$P -d tbbmt -c "set client_min_messages = warning" -f "$M" >/dev/null
$P -d tbbmt -c "set client_min_messages = warning" -f "$M" >/dev/null   # must be safe to run twice
$P -d tbbmt -f "$D/maintenance_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL" | sed 's/^psql:[^N]*NOTICE:  /  /'
