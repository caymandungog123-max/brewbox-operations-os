#!/bin/sh
# Fresh local DB (stub of live tables) + the email-code migration (twice: must be safe to re-run) + the checks.
set -e
P="psql -h /tmp -p 55432 -U postgres -v ON_ERROR_STOP=1 -q"
D=$(dirname "$0")
$P -d postgres -c "drop database if exists tbbmail" -c "create database tbbmail" >/dev/null
$P -d tbbmail -f "$D/stub_email_code.sql" >/dev/null
$P -d tbbmail -f "$D/../migrations/20261226_email_code_before_order.sql" >/dev/null
$P -d tbbmail -f "$D/../migrations/20261226_email_code_before_order.sql" >/dev/null
$P -d tbbmail -At -f "$D/email_code_test.sql" 2>&1 | sed 's/^psql:[^N]*NOTICE:  /  /'
