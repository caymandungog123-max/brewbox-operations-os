#!/bin/sh
# Fresh local DB (stub + catering migration), then the catering edge-function tests with a fake HitPay.
# Needs deno and a local Postgres (PGPORT, default 55432, socket in /tmp).
set -e
D=$(cd "$(dirname "$0")" && pwd); PORT=${PGPORT:-55432}; P="psql -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "drop database if exists tbbcatfn" -c "create database tbbcatfn" >/dev/null 2>&1
$P -d tbbcatfn -f "$D/stub_catering.sql" >/dev/null 2>&1 && $P -d tbbcatfn -c "set client_min_messages = warning" -f "$D/../migrations/20261219_catering_billing.sql" >/dev/null
PGURL="postgres://postgres@localhost:$PORT/tbbcatfn" ${DENO:-deno} run --allow-net --allow-env --allow-read --allow-sys --allow-write=/tmp "$D/catering_fn_test.ts"
