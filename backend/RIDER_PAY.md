# TBB Rider app: own address, pay, cash-outs and messages

## What riders get
- **Own app.** The rider pages live at `https://rider-tbb.onrender.com` (a second Render static site from this repo, `website/` folder).
  On the customer address Android counts every page as part of The Brew Box Coffee app, so `rider.html` and `rider-apply.html`
  opened there move to the rider address (`assets/rider-install.js`). The install bar offers Chrome's install box, **OPEN IN CHROME**
  from Messenger/Facebook on Android, or the Safari steps on iPhone. Alerts were already built (web push, VAPID key in `payment_settings`).
  iPhone: push works only after **Add to Home Screen** (iOS 16.4+). Riders with mobile data and Wi-Fi off get nothing until they are back online.
- **My delivery pay** card: ready to collect, waiting (with release time), each delivery's pay, cash-outs (GCash receipts, signatures),
  and a signature box for cash the store sent to their app to sign.
- **From the store** card: announcements, memos (button "I've read this memo") and updates, to all riders or one rider.

## How pay works (`migrations/20261222c_rider_pay.sql`)
- When a delivery order gets `delivered_at`, `rider_earnings` gets one row: rider's % of `orders.delivery_fee` (default 100%).
  Container fees don't count. Fee changes follow until paid out; a cancelled, voided or refunded order takes unpaid pay back.
- `release_at` = delivery day in Manila + `store_settings.rider_payout_days` (default 1) at `rider_payout_time` (default 13:00).
  The owner can change the rule (new deliveries) and move one rider's waiting pay.
- `public.rider_payout_make()` (service role only) takes every released, unpaid earning (or all unpaid with "pay early") in one step,
  so the same peso can't be paid twice. Cash = signed on the store screen (paid) or sent to the rider's app to sign (waiting for signature,
  cancellable until signed). GCash = reference no. + receipt photo required. **Nothing sends money**; it only records what the owner paid.
- Signatures and receipts are in the private `rider-pay` bucket, shown through 10-minute signed links.

## Functions
- `rider-pay` (new, owner only): overview, rider, settings_save, move, payout, payout_cancel, msg_send, msg_list, msg_delete.
- `rider-api`: pay, pay_sign, inbox, inbox_read, inbox_ack.
- `rider-api`, `rider-login`, `rider-apply`, `rider-admin`, `rider-pay` allow the `rider-tbb.onrender.com` origin.

## Tests
- `test/run_rider_pay.sh` (SQL, 23 checks), `test/run_rider_pay_fn.sh` (functions under Node with a Postgres-backed fake client, 42 checks),
  `test/rider_pay_ui_jsdom.js` (screens, 25 checks).

## Go live (owner's yes)
1. Create the Render static site `rider-tbb` (same repo, publish `website`, auto-deploy from main).
2. Apply the migration `20261222c_rider_pay.sql`.
3. Merge, then deploy `rider-pay` (new, verify_jwt off like the others), `rider-api`, `rider-login`, `rider-apply`, `rider-admin`.
4. Riders open the new link once, sign in again (sign-in is per address), install, and turn on alerts.

# Easy rider sign-in (Dec 22 2026)
- **Approve or reset a rider** (Team or Rider applications): the back office shows a one-time **setup link** and an easy temporary password (word + 4 digits, e.g. `mangga4821`), and **COPY WELCOME MESSAGE** gives a ready Messenger text. Setup links last 3 days, work once, and making a new one cancels the old one.
- **First sign-in from the link, 2 taps:** step 1 privacy notice (RA 10173) with I AGREE (saved with date and notice version in `admins.privacy_consent_at/_version`), step 2 USE THIS PASSWORD (or ANOTHER ONE, or type their own: 8+ characters, not a common one, not their mobile number).
- **Every sign-in after:** mobile number + password (`rider-login` `password_login`), the number is remembered on the phone. 6 wrong tries per number or 20 per connection in 15 minutes pause sign-in.
- **Forgot password:** "Forgot password or first time here? Get a text code" signs them in by SMS, then asks for a new password.
- **Existing riders** see only the privacy step, once. Change `PRIVACY_VERSION` in `rider-api` when the notice text changes, so riders agree again.
- **Nobody can see a rider's password**, not even the owner: Supabase keeps only a scrambled copy. If a rider is confused, the owner taps RESET PASSWORD, which makes a new easy temporary password (shown once) and a new setup link to send.
- Tests: `test/run_rider_signin_fn.sh` (functions + DB), `node test/rider_signin_ui_jsdom.js .` (screens).

## Go live (owner's yes)
1. Apply the migration `20261222d_rider_easy_signin.sql` **first**: the new `rider-api` reads its columns.
2. Merge, then deploy `rider-api`, `rider-login`, `rider-admin` and `rider-apply` (same `riderkit.ts`).

# Applying again (Dec 22 2026)
- A rider the owner **deleted** in Team can apply again from the apply link. Their old approved application stays as history, marked `withdrawn`.
- Still stopped: an application waiting for review ("You already applied"), an active rider ("sign in"), a **switched-off** rider ("call the store to turn it back on"), and anyone on the **block list** until the owner taps UNBLOCK in Rider applications.
- Test: `test/run_rider_reapply_fn.sh`. Go live: deploy `rider-apply` only (no database change).
