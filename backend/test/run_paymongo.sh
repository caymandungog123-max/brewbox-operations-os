#!/bin/sh
# PayMongo (Dec 30 2026): the wallet test database + live-shaped extras, then the PayMongo migration (twice) + checks;
# and the catering edit on a real catering database. PGHOST/PGPORT pick the local Postgres.
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
M="$D/../migrations/20261230_paymongo.sql"
$P -d postgres -c "drop database if exists tbbpm" -c "create database tbbpm" >/dev/null 2>&1
$P -d tbbpm -f "$D/stub_wallet.sql" >/dev/null
for f in 20261215_tbb_wallet 20261221_wallet_phase1 20261221b_wallet_maya; do $P -d tbbpm -c "set client_min_messages = warning" -f "$D/../migrations/$f.sql" >/dev/null; done
$P -d tbbpm -f "$D/stub_paymongo.sql" >/dev/null
$P -d tbbpm -c "set client_min_messages = warning" -f "$M" >/dev/null
$P -d tbbpm -c "set client_min_messages = warning" -f "$M" >/dev/null   # must be safe to run twice
$P -d tbbpm -At -f "$D/paymongo_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
# catering: the real catering function from its migration, then only the PayMongo edit (wallet_patch + the catering block)
$P -d postgres -c "drop database if exists tbbpmcat" -c "create database tbbpmcat" >/dev/null 2>&1
$P -d tbbpmcat -f "$D/stub_catering.sql" >/dev/null
$P -d tbbpmcat -c "set client_min_messages = warning" -f "$D/../migrations/20261219_catering_billing.sql" >/dev/null
$P -d tbbpmcat -c "alter table public.store_settings add column if not exists accept_paymongo boolean not null default false" >/dev/null
sed -n '/^-- the same small-text-edit helper/,/^revoke all on function private.wallet_patch/p;/^-- catering bills/,$p' "$M" > /tmp/pm_catering_part.sql
$P -d tbbpmcat -c "set client_min_messages = warning" -f /tmp/pm_catering_part.sql >/dev/null
$P -d tbbpmcat -c "set client_min_messages = warning" -f /tmp/pm_catering_part.sql >/dev/null
$P -d tbbpmcat -At -c "select case when position('accept_hitpay or accept_paymongo' in pg_get_functiondef('public.catering_api(jsonb)'::regprocedure)) > 0 then 'PASSED catering pay opens with HitPay or PayMongo' else 'FAIL catering edit' end"
$P -d tbbpmcat -At -f "$D/catering_test.sql" 2>&1 | grep -E "FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
