#!/bin/sh
# Fresh local database: stub of the live schema + the points switch migration (twice) + checks.
# Needs a local Postgres; PGHOST/PGPORT pick it (default /tmp, 55432).
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
M="$D/../migrations/20261217_points_earn_switch.sql"
$P -d postgres -c "drop database if exists tbbpts" -c "create database tbbpts" >/dev/null 2>&1
$P -d tbbpts -f "$D/stub_points_switch.sql" >/dev/null
$P -d tbbpts -c "set client_min_messages = warning" -f "$M" >/dev/null
$P -d tbbpts -c "set client_min_messages = warning" -f "$M" >/dev/null   # must be safe to run twice
$P -d tbbpts -At -f "$D/points_switch_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
