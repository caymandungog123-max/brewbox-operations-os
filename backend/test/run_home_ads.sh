#!/bin/sh
# Home banner ads (Jan 2 2027): stub + the migration (twice) + checks. PGHOST/PGPORT pick the local Postgres (default /tmp:55432).
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd); M="$D/../migrations/20270102_home_ads.sql"
$P -d postgres -c "drop database if exists tbbads" -c "create database tbbads" >/dev/null 2>&1
$P -d tbbads -f "$D/stub_home_ads.sql" >/dev/null
$P -d tbbads -c "set client_min_messages = warning" -f "$M" >/dev/null
$P -d tbbads -c "set client_min_messages = warning" -f "$M" >/dev/null   # must be safe to run twice
$P -d tbbads -f "$D/home_ads_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL" | sed 's/^psql:[^N]*NOTICE:  /  /'
