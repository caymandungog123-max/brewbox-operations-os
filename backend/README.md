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
- `test/run_delete_account.sh` — "Delete my account" (`public.member_delete_account`, migration `20270101_delete_my_account.sql`): refuses while the wallet has a balance or an order, top-up, wallet request or catering event is open; keeps orders and wallet records as "Deleted customer"; logs to `customer_deletions`. Back office DELETE MEMBER uses the same steps through `public.staff_delete_customer` (Owner only, migration `20270101b_staff_delete_customer.sql`; direct row delete switched off). Page test: `node backend/test/delete_account_jsdom.js .`
- `deno run -A test/devserver.ts` + `node test/browser_flow.js` — the pages in Chrome with a virtual fingerprint authenticator

## Activity log (migration `20261220_activity_log.sql`)
`activity_log`: every change a team member makes (added / edited with before-after / deleted with the full record / signed in), written by
database triggers (`private.audit_row` on the staff-facing tables, `private.audit_signin` on `auth.sessions`). Owner-only read (RLS); no write
grants; guard triggers block update/delete/truncate for everyone. Secret columns are stored as "(hidden)". Server functions acting for staff
(`admin-api`, `crm`, `campaigns`, `rider-api`) send `x-tbb-actor` so their changes are credited to that person; the header is only trusted
from the service role. Customer and system changes are not logged. Back office: Activity log tab (`website/assets/activity.js`).
Tests: `test/run_activity.sh` (22 checks).

## Reports, order slips and voids (migration `20261221_reports_receipts_void.sql`)
`orders.voided_at / voided_by / voided_by_name / void_reason`: a void marks the record and takes it out of sales; it never refunds money.
Trigger `a0_void_guard` lets only the Owner or staff with the new `void` area void or un-void, needs a reason, stamps who and when, and locks a
voided order for everyone else (server functions and payment callbacks still pass). Voids show in the Activity log through the existing trigger.
`receipt_settings` (one row): business name, address, TIN, VAT status, slip title and note, footer, paper width, logo; Owner edits, order staff read.
Back office: Reports & printing tab (`website/assets/reports.js`), printing in `website/assets/btprint.js` (Bluetooth LE ESC/POS in Chrome/Edge,
RawBT app on Android, or the print dialog). Admin-api: `void` added to the allowed team areas.
Tests: `test/run_void.sh` (10 checks), `node test/reports_jsdom.js ..` (17 checks).

## TBB Wallet (migrations `20261215_tbb_wallet.sql` + `20261221_wallet_phase1.sql`, not yet live)
Closed-loop store credit loaded through HitPay, spent on app orders. Rules, limits and the going-live steps are in `WALLET.md`. Tests: `test/run_wallet.sh` (54 checks).

## Delivery fee by the customer's live GPS pin (migration `20261228_zone_by_gps.sql`)
`barangay_areas`: the official PSA barangay boundaries (PSGC 3Q 2026, high resolution, from github.com/faeldon/philippines-json-maps, MIT)
of every barangay of Jasaan and Villanueva; read-only. `delivery_zones.areas`: the PSGC codes each rate covers (Villanueva = the whole town).
`store_settings.zone_by_gps` (default ON) and `zone_pin_max_m` (default 150). With the switch ON, place-order ignores the tapped barangay:
it needs the phone's GPS reading (`gps`: ±200 m or better, under 15 minutes old), the pin within `zone_pin_max_m` of it, and charges the rate
whose barangay holds the pin (`place-order/zones.ts`, same logic as `website/assets/zonegeo.js`). A rate with no map area counts only inside its
own point + radius. A pin in a barangay with no rate, or outside both towns, can't order delivery.
Tests: `test/run_zone_gps.sh` (SQL 7 checks, place-order 34 checks, checkout in jsdom 15 checks).

## Scheduled maintenance (migration `20261230b_maintenance_schedule.sql`)
`maintenance_windows`: each maintenance is a window (`starts_at`–`ends_at`) with a customer-facing `title`, `details` (what is being updated,
one item per line), `pause_orders` (false = notice only) and `progress` notes (`[{at, text}]`). "Finish now" sets `finished_at`; "Cancel"
sets `status = 'cancelled'` (no deletes). Checks: end after start, 3 days at most, no two at the same time, finished ones keep their times.
`private.maintenance_sync()` turns `store_settings.maintenance` on while a window that pauses orders runs and off when it ends (the existing
trigger then closes ordering and, when it ends, puts `ordering_open` back to what it was before). It runs on every change, every minute
(pg_cron `tbb-maintenance-sync`) and from place-order (`public.maintenance_now()`, service role only) so no order slips in at the start.
A manual switch with no window behind it is left alone. Customers read scheduled windows up to 14 days after they end (RLS); the Owner and
staff with the Store settings area manage them. Back office: the 🛠 pill in the top bar. Customers: card on home + menu
(`website/assets/maint.js`), full list on `status.html`. All times Philippine time.
Tests: `test/run_maintenance.sh` (30 checks), `node test/maint_ui_test.mjs` (24 checks).
