#!/bin/sh
# Phase 2 migration on a fresh local database (no live project touched). Needs Postgres 16 on /tmp:${PGPORT:-55432}.
set -e
P="psql -h /tmp -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(dirname "$0")
$P -d postgres -c "drop database if exists tbb_p2" -c "create database tbb_p2" >/dev/null 2>&1
$P -d tbb_p2 -f "$D/stub_phase2.sql" >/dev/null
$P -d tbb_p2 -f "$D/../migrations/20261213_phase2_hitpay_cash_points.sql" >/dev/null 2>&1
$P -d tbb_p2 -f "$D/../migrations/20261213_phase2_hitpay_cash_points.sql" >/dev/null 2>&1   # must be safe to run twice
$P -d tbb_p2 -f "$D/phase2_test.sql" 2>&1 | grep -E "PASSED|FAIL|ERROR" | sed 's/^psql:[^N]*NOTICE:  /  /'
