#!/bin/sh
# Fresh local DB, then the member edge-function tests (needs deno and a local Postgres on /tmp:55432).
set -e
D=$(dirname "$0"); P="psql -h /tmp -p 55432 -U postgres -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "drop database if exists tbb" -c "create database tbb" >/dev/null
$P -d tbb -f "$D/stub.sql" >/dev/null && $P -d tbb -f "$D/../migrations/20261207_customer_app.sql" >/dev/null 2>&1
${DENO:-deno} run --allow-net --allow-env --allow-read --allow-sys --allow-write=/tmp "$D/member_test.ts"
