#!/bin/sh
# Fresh local DB (stub + rider applications), then the re-apply checks under Node.
# Needs node with the npm packages postgres and esbuild, and a local Postgres (PGPORT, default 55432, socket in /tmp).
set -e
D=$(cd "$(dirname "$0")" && pwd); PORT=${PGPORT:-55432}; P="psql -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "drop database if exists tbbreapply" -c "create database tbbreapply" >/dev/null 2>&1
$P -d tbbreapply -f "$D/stub_rider_pay_fn.sql" >/dev/null
for m in 20261222_rider_applications.sql 20261222_rider_email_verify.sql; do $P -d tbbreapply -c "set client_min_messages = warning" -f "$D/../migrations/$m" >/dev/null; done
# live no longer requires a verified mobile/email (the owner reviews every rider), so drop that check like live
$P -d tbbreapply -c "do \$\$ declare c text; begin for c in select conname from pg_constraint where conrelid = 'public.rider_applications'::regclass and pg_get_constraintdef(oid) like '%phone_verified_at%' loop execute 'alter table public.rider_applications drop constraint ' || quote_ident(c); end loop; end \$\$" >/dev/null
PGURL="postgres://postgres@localhost:$PORT/tbbreapply" node "$D/rider_reapply_fn_test.mjs"
