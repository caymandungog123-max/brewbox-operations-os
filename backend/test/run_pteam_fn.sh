#!/bin/sh
# admin-api purchasing team actions (pteam_*) under Node 22 with an in-memory stand-in for supabase-js. No packages, no database.
D=$(cd "$(dirname "$0")" && pwd)
cd "$D" && node --experimental-strip-types --no-warnings --import ./pteam_fn_reg.mjs pteam_fn_test.mjs "$D/../functions/admin-api/index.ts"
