#!/bin/sh
# Fresh local DB (stub of live tables) + the delete-account migration (twice: must be safe to re-run) + the checks.
set -e
P="psql -h /tmp -p 55432 -U postgres -v ON_ERROR_STOP=1 -q"
D=$(dirname "$0")
$P -d postgres -c "drop database if exists tbbdel" -c "create database tbbdel" >/dev/null
$P -d tbbdel -f "$D/stub_delete_account.sql" >/dev/null
$P -d tbbdel -f "$D/../migrations/20270101_delete_my_account.sql" >/dev/null
$P -d tbbdel -f "$D/../migrations/20270101_delete_my_account.sql" >/dev/null
$P -d tbbdel -f "$D/../migrations/20270101b_staff_delete_customer.sql" >/dev/null 2>&1
$P -d tbbdel -f "$D/../migrations/20270101b_staff_delete_customer.sql" >/dev/null 2>&1
$P -d tbbdel -At -f "$D/delete_account_test.sql" 2>&1 | sed 's/^psql:[^N]*NOTICE:  /  /'
$P -d tbbdel -At -f "$D/staff_delete_test.sql" 2>&1 | sed 's/^psql:[^N]*NOTICE:  /  /'
# the member edge function's delete path, on a second fresh copy
if command -v ${DENO:-deno} >/dev/null 2>&1; then
  $P -d postgres -c "drop database if exists tbbdel_fn" -c "create database tbbdel_fn" >/dev/null
  $P -d tbbdel_fn -f "$D/stub_delete_account.sql" >/dev/null
  $P -d tbbdel_fn -f "$D/../migrations/20270101_delete_my_account.sql" >/dev/null 2>&1
  $P -d tbbdel_fn -f "$D/../migrations/20270101b_staff_delete_customer.sql" >/dev/null 2>&1
  ${DENO:-deno} run --allow-net --allow-env --allow-read --allow-sys --allow-write=/tmp "$D/delete_fn_test.ts"
fi
