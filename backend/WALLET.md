# TBB Wallet (Phase 1)

Closed-loop store credit: ₱1 loaded = ₱1 to spend, only at The Brew Box. No cash-out, no sending to another customer.
Migrations: `20261215_tbb_wallet.sql` (first version, never applied live) then `20261221_wallet_phase1.sql` (Cayman's Phase 1 picks, Dec 21 2026).

| Rule | Where |
|---|---|
| Starts OFF; only the Owner turns top-ups on (`wallet_settings.enabled`). Spending an existing balance always works | `wallet_settings`, admin-api `wallet_settings` |
| Top-ups ₱300 / ₱500 / ₱1,000 / ₱2,000 / ₱5,000 through **Maya Checkout** (QR Ph: GCash, Maya, any bank app; cards). The Brew Box pays the fee. HitPay stays off (Dec 21); older HitPay top-ups still settle the old way | `wallet_api` `topup_new`, member `wallet_topup` |
| Verified mobile or email needed to load | `topup_new` |
| Limits: balance ≤ ₱10,000; ≤ ₱5,000 loaded a Manila day; ≤ ₱2,000 in an account's first 24 hours; 6 tries an hour | `topup_new` |
| Credited only after Maya itself confirms it (the `maya-webhook` and the customer's return both re-ask Maya's payment-rrns with the secret key; `mayatopup.ts`), for exactly the amount asked. Any other amount is **held** for the Owner (add what HitPay received, or reject) | `topup_paid`, admin-api `wallet_review` |
| Loaded pesos never expire (Gift Check Act). The Dec 15 10-month expiry job is removed | Phase 1 migration step 5 |
| Orders over ₱500 need the 4-digit wallet PIN (bcrypt hash in `wallet_pins`, unreadable by staff; 5 wrong tries = 30-minute lock; easy PINs refused). Forgotten PIN: Owner resets it in the back office | `pin_set`, `pin_verify`, place-order |
| Cancelled wallet orders go back to the wallet ("Returned to wallet"). The system never sends money to GCash, a bank or a card | `private.wallet_refund_on_cancel` |
| Ledger lines can never be edited or deleted (only removed with the customer's own account deletion) | `wallet_ledger_no_change` |
| Customers can ask about their balance; the Owner answers personally and sends any money out himself | `wallet_requests`, admin-api `wallet_answer` |
| Owner adjustments need a written reason the customer sees; logged in the Activity log | admin-api `wallet_adjust` |
| Points: loading earns none; wallet orders follow the "Earn points on app orders" switch like any paid order | points switch trigger |
| Back office: TBB Wallet tab (Owner; staff with Customers & points can look): owed total, loads/spends, held top-ups, requests, flags, read-only HitPay check, customer lookup, settings | `website/assets/wallet-admin.js` |

Tests: `test/run_wallet.sh` (54 checks, local Postgres 16, nothing live touched).

Going live (needs Cayman's yes): apply both migrations, deploy `member`, `place-order`, `hitpay-webhook`, `admin-api`, publish the website,
then the Owner turns top-ups ON. HitPay must be on production keys with online payment switched on.

## Maya top-ups (migration `20261221b_wallet_maya.sql`, Dec 21)
- `wallet_topups.gateway` (`maya` / `hitpay`), `maya_checkout_id`, `maya_payment_id`. The migration edits small pieces of `wallet_api` / `wallet_admin` in place (`private.wallet_patch`) and stops if any old text is missing.
- `member` `wallet_topup` opens Maya Checkout only with **live** Maya keys (`payment_settings.env = production`); sandbox would add real store credit, so it is refused.
- `maya-webhook`: a `TOP-YYMMDD-XXXXX` reference settles the top-up; any other reference is an order as before.
- Back office: "Check with Maya" (read-only), "Add it now" for a missed webhook, held top-ups name Maya.
- Tests: `test/run_wallet.sh` (64 checks), `deno run --allow-all test/mayatopup_test.ts` (10 checks, fake Maya).
- Going live (Cayman's yes): apply the migration, deploy `member`, `maya-webhook`, `admin-api`, publish. Then his: live Maya keys in Payments, wallet switch ON, first real ₱300 top-up.
