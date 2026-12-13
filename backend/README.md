# The Brew Box — ordering backend (Supabase)

Project ref `ebvwhzchflwdrkgwshsl` (Singapore). The website in `/website` uses only the
**publishable** key (see `website/assets/config.js`). Secret keys never live in this repo.

| Function | Purpose |
|---|---|
| `place-order` | Checks the cart against database prices, saves the order, opens Maya Checkout for online payment |
| `order-status` | Customer order tracking (needs the order's private token); re-checks payment with Maya |
| `maya-webhook` | Receives Maya payment events; always re-verifies with Maya before marking an order paid |
| `admin-api` | Back office only: save/test Maya keys, register webhooks |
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

## Commissary purchasing (migration `20261212_purchasing.sql`, not yet live)
A purchaser account for the commissary, in the Supabase hub. Page: `/purchasing.html` (same staff sign-in as the back office).
- **Who:** new `purchaser` role (permission `purchasing`: requests, suppliers, items). New permission `purchase_approve` for the Operations Manager. The Owner can do everything.
- **Suppliers** (`suppliers`, `supplier_items`): contact, address, map location, photo, items carried and the last price paid. Short deliveries and quality problems are logged in `supplier_issues`.
- **Items** (`purchase_items`): raw, finished, packaging or supply, with unit, photo, quality standard, accepted brands and a shared `code` for the ERP.
- **Budgets** (`purchase_budgets`, `purchase_categories`): monthly per category, set by the Owner. Waiting, approved, ordered and received requests count against them.
- **Requests** (`purchase_requests`, `purchase_request_lines`, `purchase_events`): draft → sent → Operations Manager approves → the Owner also approves anything above `purchase_settings.owner_approval_over` (₱10,000) or over the month's budget → ordered → received with a quality check per line. Nobody approves their own request. Requests change only through the `purchase_request_*` functions.
- **Photos:** private storage bucket `purchasing`, read by buying staff only.

Tests: `test/run_purchasing.sh` (43 checks, local Postgres only).
