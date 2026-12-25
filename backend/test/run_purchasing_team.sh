#!/bin/sh
# Fresh local database: stub + purchasing migration + purchasing team migration (twice), then the old purchasing checks
# (nothing changes for anyone until the Owner sets something) and the team / delegation checks.
set -e
P="psql -h /tmp -p ${PGPORT:-55432} -U postgres -v ON_ERROR_STOP=1 -q"
D=$(cd "$(dirname "$0")" && pwd)
$P -d postgres -c "drop database if exists tbpt" -c "create database tbpt" >/dev/null 2>&1
$P -d tbpt -f "$D/stub_purchasing.sql" >/dev/null
$P -d tbpt -f "$D/../migrations/20261212_purchasing.sql" >/dev/null 2>&1
for i in 1 2; do $P -d tbpt -c "set client_min_messages = warning" -f "$D/../migrations/20261224_purchasing_team.sql" >/dev/null; done
echo "old purchasing checks, after the team migration:"
$P -d tbpt -At -f "$D/purchasing_test.sql" 2>&1 | grep -E "ERROR|FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
echo "purchasing team checks:"
$P -d tbpt -At -f "$D/purchasing_team_test.sql" 2>&1 | grep -E "NOTICE|ERROR|FAIL|PASSED" | sed 's/^psql:[^N]*NOTICE:  /  /'
