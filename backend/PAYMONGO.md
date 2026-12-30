# PayMongo (Dec 30 2026)

One PayMongo hosted checkout for **app orders**, **TBB Wallet top-ups** and **catering bills**. HitPay and Maya are untouched.

## How it works
- Customer picks **Pay online** → `place-order` (or `member` for top-ups, `catering` for bills) opens a PayMongo Checkout Session
  (`POST /v1/checkout_sessions`, one line for exactly the amount, `reference_number` = our ref) and sends the customer there.
- PayMongo calls `paymongo-webhook` on `checkout_session.payment.paid`. The `Paymongo-Signature` (t, te, li) must match the saved
  webhook secret (live key → `li`, test key → `te`). Then we **ask PayMongo again** with the secret key (`GET /v1/checkout_sessions/{id}`)
  and only count a payment on that session, for that reference, covering the full amount. The customer's return to the order page
  does the same check (`order-status` → `syncOrder`), so a missed webhook never loses a payment.
- A retry or a switch to pay-at-the-counter first **expires** the old session; if PayMongo shows it was paid meanwhile, the order
  is marked paid instead and no new page opens.
- Wallet top-ups: live key only, and only when **Accept online payment with PayMongo** is on (a test payment would create real store
  credit). The database adds only the exact amount; anything else is held for the Owner.
- Catering: uses PayMongo whenever a PayMongo key is saved (session id kept in `catering_payments.hitpay_request_id`); a test key makes
  TEST payments that never count. Customers can pay online only while HitPay or PayMongo is on.
- **Never refunds.** No code calls a refund or payout endpoint. Refunds are the owner's, in the PayMongo dashboard.

## Ways to pay
Ticked in Back office → Payments → PayMongo. Default **QR Ph** only: on for every PayMongo account, lowest fee, and GCash / Maya / any bank
app can scan it. GCash, Maya, cards, GrabPay, ShopeePay, online banking, BillEase need PayMongo to activate them first
(TEST WITH PAYMONGO lists what is active).

## Go live (each step needs the owner's yes)
1. Run `migrations/20261230_paymongo.sql` on Supabase (safe to run twice; moves no money).
2. Deploy edge functions: `paymongo-webhook` (new, **verify_jwt off**), `place-order`, `order-status`, `member`, `catering`, `admin-api`,
   and `hitpay-webhook`, `maya-webhook`, `xendit-webhook` (their shared code now knows PayMongo). Each folder must include its
   `paymongo.ts` (and `pmtopup.ts` / `catpay.ts` where present).
3. Merge the PR (Render deploys the website and back office).
4. Owner: paste the **test** secret key (sk_test_…) → SAVE → SET UP WEBHOOK → TEST → try `menu.html?test=1`.
5. Owner: paste the **live** key (sk_live_…) → SAVE → SET UP WEBHOOK (live has its own) → turn on **Accept online payment with PayMongo**
   → one small real order.

## Tests
- `test/run_paymongo.sh` — migration (twice) on a local Postgres + wallet / settings / catering checks.
- `node --experimental-strip-types --import ./backend/test/paymongo_reg.mjs backend/test/paymongo_fn_test.mjs` — server code against a fake PayMongo.
