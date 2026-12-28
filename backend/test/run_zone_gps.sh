#!/bin/sh
# Fresh local DB: stub + delivery pin/zones migrations + live rates + the zone-by-GPS migration (twice), then the SQL checks and
# the place-order checks under Node (needs the npm packages postgres and esbuild, and a local Postgres on PGPORT, default 55432).
set -e
D=$(cd "$(dirname "$0")" && pwd); PORT=${PGPORT:-55432}; P="psql -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "drop database if exists tbbzone" -c "create database tbbzone" >/dev/null 2>&1
$P -d tbbzone -f "$D/stub_zone_gps.sql" >/dev/null
for m in 20261214_delivery_pin_fare.sql 20261214_delivery_zones.sql; do $P -d tbbzone -c "set client_min_messages = warning" -f "$D/../migrations/$m" >/dev/null; done
# live rates (28 Dec 2026)
$P -d tbbzone -c "update delivery_zones set lat = 8.65365604718287, lng = 124.747844004937, samples = 3 where name = 'Lower Jasaan';
  update delivery_zones set lat = 8.6444909506441, lng = 124.760475123562, samples = 3 where name = 'Kimaya';
  update delivery_zones set lat = 8.6737, lng = 124.7394 where name = 'Jampason'; update delivery_zones set lat = 8.6881, lng = 124.7412 where name = 'San Antonio';
  update delivery_zones set lat = 8.60954404499575, lng = 124.761634314884, samples = 1 where name = 'Aplaya';
  insert into delivery_zones (name, fee, lat, lng, sort) values ('SOLANA', 65, 8.62649724061477, 124.764333722819, 500), ('Bobontugan', 45, null, null, 500), ('LUZ BANSON', 60, 8.63488945143525, 124.766742143549, 500);" >/dev/null
for i in 1 2; do $P -d tbbzone -c "set client_min_messages = warning" -f "$D/../migrations/20261228_zone_by_gps.sql" >/dev/null; done
$P -d tbbzone -f "$D/zone_gps_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL" | sed 's/^psql:[^N]*NOTICE:  /  /'
PGURL="postgres://postgres@localhost:$PORT/tbbzone" node "$D/zone_gps_fn_test.mjs" | tail -3
JSDOM=${JSDOM:-jsdom} node "$D/zone_gps_jsdom.js"
