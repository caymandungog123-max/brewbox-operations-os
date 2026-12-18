#!/bin/sh
# Fresh local database: stub of the live schema + the CRM migration (twice) + checks. No text is sent: net.http_post is a stand-in.
# Needs a local Postgres; PGHOST/PGPORT pick it (default /tmp, 55432).
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
M="$D/../migrations/20261218_crm.sql"
$P -d postgres -c "drop database if exists tbbcrm" -c "create database tbbcrm" >/dev/null 2>&1
$P -d tbbcrm -f "$D/stub_crm.sql" >/dev/null 2>&1
$P -d tbbcrm -c "set client_min_messages = warning" -f "$M" >/dev/null
$P -d tbbcrm -c "set client_min_messages = warning" -f "$M" >/dev/null   # must be safe to run twice
$P -d tbbcrm -At -f "$D/crm_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL|PASSED|CONTEXT" | sed 's/^psql:[^N]*NOTICE:  /  /'
