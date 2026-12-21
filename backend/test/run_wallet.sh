#!/bin/sh
# Fresh local database: stub + the Dec 15 wallet + the Phase 1 and Maya wallet migrations (each twice) + checks. PGHOST/PGPORT pick the local Postgres.
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
$P -d postgres -c "drop database if exists tbbwal" -c "create database tbbwal" >/dev/null 2>&1
$P -d tbbwal -f "$D/stub_wallet.sql" >/dev/null
$P -d tbbwal -c "set client_min_messages = warning" -f "$D/../migrations/20261215_tbb_wallet.sql" >/dev/null
$P -d tbbwal -c "set client_min_messages = warning" -f "$D/../migrations/20261221_wallet_phase1.sql" >/dev/null
$P -d tbbwal -c "set client_min_messages = warning" -f "$D/../migrations/20261221_wallet_phase1.sql" >/dev/null   # must be safe to run twice
$P -d tbbwal -c "set client_min_messages = warning" -f "$D/../migrations/20261221b_wallet_maya.sql" >/dev/null
$P -d tbbwal -c "set client_min_messages = warning" -f "$D/../migrations/20261221b_wallet_maya.sql" >/dev/null   # safe to run twice too
$P -d tbbwal -At -f "$D/wallet_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
