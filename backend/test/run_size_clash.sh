#!/bin/sh
# Fresh local database: small stub + the size-clash migration (twice) + checks. Local Postgres on /tmp, port 55432.
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd); M="$D/../migrations/20261229b_catering_size_clash.sql"
$P -d postgres -c "drop database if exists tbbsz" -c "create database tbbsz" >/dev/null 2>&1
$P -d tbbsz -f "$D/stub_size_clash.sql" >/dev/null
$P -d tbbsz -f "$M" >/dev/null && $P -d tbbsz -f "$M" >/dev/null
$P -d tbbsz -At -f "$D/size_clash_test.sql" 2>&1 | grep -E "ERROR|FAIL|PASSED"
