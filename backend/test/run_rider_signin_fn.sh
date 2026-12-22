#!/bin/sh
# Fresh local DB (stub + rider pay + easy sign-in migrations), then the easy rider sign-in checks under Node.
# Needs node with the npm packages postgres and esbuild, and a local Postgres (PGPORT, default 55432, socket in /tmp).
set -e
D=$(cd "$(dirname "$0")" && pwd); PORT=${PGPORT:-55432}; P="psql -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "drop database if exists tbbridersign" -c "create database tbbridersign" >/dev/null 2>&1
$P -d tbbridersign -f "$D/stub_rider_pay_fn.sql" >/dev/null
for m in 20261222c_rider_pay.sql 20261222d_rider_easy_signin.sql 20261222d_rider_easy_signin.sql; do $P -d tbbridersign -c "set client_min_messages = warning" -f "$D/../migrations/$m" >/dev/null; done
PGURL="postgres://postgres@localhost:$PORT/tbbridersign" node "$D/rider_signin_fn_test.mjs"
