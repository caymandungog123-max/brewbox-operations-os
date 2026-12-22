#!/bin/sh
# Fresh local DB (stub + rider pay migration), then the rider-pay and rider-api function checks under Node.
# Needs node with the npm packages postgres and esbuild (NODE_PATH or a node_modules folder), and a local Postgres (PGPORT, default 55432, socket in /tmp).
set -e
D=$(cd "$(dirname "$0")" && pwd); PORT=${PGPORT:-55432}; P="psql -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "drop database if exists tbbriderfn" -c "create database tbbriderfn" >/dev/null 2>&1
$P -d tbbriderfn -f "$D/stub_rider_pay_fn.sql" >/dev/null
$P -d tbbriderfn -c "set client_min_messages = warning" -f "$D/../migrations/20261222c_rider_pay.sql" >/dev/null
$P -d tbbriderfn -c "set client_min_messages = warning" -f "$D/../migrations/20261222d_rider_easy_signin.sql" >/dev/null
PGURL="postgres://postgres@localhost:$PORT/tbbriderfn" node "$D/rider_pay_fn_test.mjs"
