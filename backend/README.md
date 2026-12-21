# The Brew Box — ordering backend (Supabase)

Project ref `ebvwhzchflwdrkgwshsl` (Singapore). The website in `/website` uses only the
**publishable** key (see `website/assets/config.js`). Secret keys never live in this repo.

| Function | Purpose |
|---|---|
| `place-order` | Checks the cart against database prices, saves the order, opens Maya Checkout for online payment |
| `order-status` | Customer order tracking (needs the order's private token); re-checks payment with Maya |
| `maya-webhook` | Receives Maya payment events; always re-verifies with Maya before marking an order paid |
| `admin-api` | Back office only: save/test Maya keys, register webhooks |
| `crm` | CRM: sends queued texts (Semaphore) and records their cost, staff replies, data emails, customers' in-app calls to the store. See `CRM.md` |
| `member` | Brew Box Club accounts: join, TBB card, family (up to 3), fingerprint/face sign-in (passkeys), counter sign-in codes, Help & Support requests. Logic in `member/api.ts` + `public.member_api` (service role only) |

Tables: `products`, `orders`, `store_settings`, `admins`, `payment_settings` (server-only), `webhook_events` (server-only) — all with row-level security.
Back office: `/admin.html` (email + password; access limited to the `admins` table).

## Customer app (migration `20261207_customer_app.sql`, not yet live)
TBB card number + Owner-set level (Silver/Gold/Platinum, logged in `tier_log`, benefits are text in `loyalty_settings.tiers`),
family members (`customer_family`, max `loyalty_settings.max_family`), passkeys (`member_passkeys`, `member_challenges`),
counter sign-in codes (`signin_codes`, `admin_signin_code()`), `support_requests`. Visitors (anon) have no rights on customer tables.

Tests (local Postgres 16 on /tmp:55432, Deno, no live project touched):
- `test/run_sql.sh` — schema, rules and permissions (40 checks)
- `test/run_member.sh` — the member function incl. real passkey crypto (23 checks)
- `deno run -A test/devserver.ts` + `node test/browser_flow.js` — the pages in Chrome with a virtual fingerprint authenticator

## Activity log (migration `20261220_activity_log.sql`)
`activity_log`: every change a team member makes (added / edited with before-after / deleted with the full record / signed in), written by
database triggers (`private.audit_row` on the staff-facing tables, `private.audit_signin` on `auth.sessions`). Owner-only read (RLS); no write
grants; guard triggers block update/delete/truncate for everyone. Secret columns are stored as "(hidden)". Server functions acting for staff
(`admin-api`, `crm`, `campaigns`, `rider-api`) send `x-tbb-actor` so their changes are credited to that person; the header is only trusted
from the service role. Customer and system changes are not logged. Back office: Activity log tab (`website/assets/activity.js`).
Tests: `test/run_activity.sh` (22 checks).

## TBB Wallet (migrations `20261215_tbb_wallet.sql` + `20261221_wallet_phase1.sql`, not yet live)
Closed-loop store credit loaded through HitPay, spent on app orders. Rules, limits and the going-live steps are in `WALLET.md`. Tests: `test/run_wallet.sh` (54 checks).
