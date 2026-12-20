# CRM (migration `20261218_crm.sql`, function `crm`, page `website/assets/crm.js`)

Back office → **CRM** tab, plus upgrades to **Help requests** and the public **Help** page.

| Part | What it does | Team area |
|---|---|---|
| Overview | Sales, orders, average order, repeat rate, new members, daily sales + 7-day estimate, favourite items, busiest hours, customer pipeline, "do new members come back", plain-language notes on what moved, activity feed | `insights` |
| Customers | Every member: orders, spend, average order, days between orders, last order, favourite item, stage (New, Regular, Loyal, At risk, Lost, Not yet ordered), CSV | `insights` |
| Texts | Automatic SMS: welcome, Silver/Gold/Platinum, points milestones, new promo, seasonal campaigns. Each has its own switch and editable words | `sms` |
| Campaigns | Seasonal texts (12 ready messages: Christmas, graduation, summer...), tied to menu items via `{items}`, by tier, scheduled | `sms` |
| Text costs | Every text with its cost in pesos and centavos; today, month, year, per day, per month, per year, by kind; monthly budget | `sms` or `data_feeds` |
| Data emails | Daily/weekly/monthly email with CSV files + a fixed-layout JSON summary for AI tools; download now | `data_feeds` |
| Help requests | Text a reply, in-app calls from customers ring the back office, missed calls wait for a call back | `support` (or `customers`) |

Money safety: everything starts **OFF** and in **TEST** mode (texts are logged with the cost they would have had, nothing is sent).
Only the Owner can switch texts on, go LIVE, or change the price per text (default ₱0.56, Semaphore) and the monthly budget (default ₱500).
Texts wait (`held`) once the month's budget is used. Promo texts go only to members with `marketing_opt_in`, never to `sms_opt_out`,
and wait for morning outside quiet hours (21:00–08:00 Manila). Each automatic text is sent once per member and reason.

How it runs: database triggers queue texts in `sms_log`; `pg_cron` job `tbb-crm-tick` runs `private.crm_tick()` every minute
(due campaigns, new promos, scheduled data email) and wakes the `crm` function, which sends through Semaphore and records the cost.

Tests (local only, nothing is sent):
- `test/run_crm.sh` — database rules, consent, switches, costs, insights, permissions (local Postgres 16)
- `deno run -A test/crm_fn_test.ts` — the `crm` function with a fake Semaphore (TEST vs LIVE, budget, switch off, calls)
