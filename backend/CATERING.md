# Catering: prices, chat and billing (Dec 19 2026)

Migration `migrations/20261219_catering_billing.sql` (safe to run twice). Tests: `test/run_catering.sh` (database rules),
`test/run_catering_fn.sh` (member function + HitPay webhook helper with a fake HitPay).

**Back office → Catering**
- *Catering prices* (Store permission): packages priced **per guest** or **flat** (covers up to N guests, extra guests at a set price),
  setup & service fee, minimum guests, hours included and extra-hour price; add-ons **per event / per guest / per hour**.
  “Try a price” runs the exact formula customers see.
- *Payment settings* (Owner only — enforced in the database): down payment %, balance due days before the event, bank account
  for transfers, online payment switch (**starts OFF**), show prices on the page.
- Each inquiry card: website estimate + budget fit, 💬 chat, 🧾 bill & payments, 🔗 copy customer link.
  Sending the bill (Customers permission) uses `catering_send_bill`; the bank details are always copied from the Owner's settings.
  Confirming a bank transfer or recording cash (Payments permission) uses `catering_payment_staff`.

**Customer**
- `catering.html`: pick a package, guests, hours, add-ons and a budget → live total and “your budget covers up to N guests”
  (`catering_quote`, callable by visitors). The server works the estimate out again; the page's numbers are never trusted.
- After sending, the customer gets a private event link: `event.html?ref=CAT-…&t=<token>` (also saved on the phone, and staff can copy it).
  The page shows the details, the estimate, the bill, payments and the chat (polls every 10 s).
- Pay online through HitPay (down payment, part payment from ₱100, or the full balance) or report a bank transfer.

**Money rules**
- An online payment counts only after the server asks HitPay itself (return page `cat_check`, or the `hitpay-webhook` for `CP-` refs):
  completed, for this payment's reference and request id, for at least the amount asked.
- HitPay sandbox payments are TEST and never count. A reported bank transfer counts only once staff confirm it.
- The first real payment moves the event to Confirmed. Paid total, “fully paid” and every payment line in the chat are automatic.
- Catering payments live in `catering_payments`, apart from `orders`, so they never show in “paid today” or order sales.
- Visitors can't read the bank account or payment switches (column grants on `catering_settings`).

Going live: run the migration, deploy `member` and `hitpay-webhook` (both need `catpay.ts` next to `index.ts`), merge (Render).
