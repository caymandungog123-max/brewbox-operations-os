# The Brew Box — ordering backend (Supabase)

Project ref `ebvwhzchflwdrkgwshsl` (Singapore). The website in `/website` uses only the
**publishable** key (see `website/assets/config.js`). Secret keys never live in this repo.

| Function | Purpose |
|---|---|
| `place-order` | Checks the cart against database prices, saves the order, opens Maya Checkout for online payment |
| `order-status` | Customer order tracking (needs the order's private token); re-checks payment with Maya |
| `maya-webhook` | Receives Maya payment events; always re-verifies with Maya before marking an order paid |
| `admin-api` | Back office only: save/test Maya keys, register webhooks |
| `hitpay-webhook` | Receives HitPay `payment_request.completed` events; checks the `Hitpay-Signature` with the webhook salt, then re-checks the payment with HitPay before marking an order paid. Deploy with JWT verification off, like the other webhooks |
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

## Phase 2: HitPay, cash change, points off the bill (migration `20261213_phase2_hitpay_cash_points.sql`, not yet live)
- **HitPay** (wish list item 17): `payment_settings.hitpay_env / hitpay_api_key / hitpay_salt` (server only), `store_settings.accept_hitpay`
  (the guard only lets it on with Production keys and a salt), `orders.gateway = 'hitpay'` + `hitpay_request_id`. Checkout shows one
  "Pay online: GCash, QR Ph or card" button; HitPay's page lets the customer choose. Paid only after HitPay confirms with our API key.
  Each copy of `shared.ts` in a function folder is the same file as `functions/shared.ts`; copy it again after editing.
- **Cash change** (item 8): `orders.cash_tendered` (null = exact amount). The rider app shows "bring ₱X change".
- **Delivery area** (item 4): `place-order` now enforces `store_settings.delivery_max_km` when the customer shares their location.
- **Points off the bill** (item 14): `loyalty_settings.redeem_online` (off by default), `redeem_points` / `redeem_value` (same columns as the
  Privilege Club migration). Points leave through `points_ledger` when the order is placed and come back once if it's cancelled or refunded.
- Saved cards (item 10) are not built: HitPay's saved-card billing covers Singapore and Malaysia, not the Philippines.

Tests (no live project touched): `PGPORT=55432 test/run_phase2.sh` (6 database checks) and `deno test -A test/hitpay_test.ts` (7 HitPay checks with a fake HitPay).
