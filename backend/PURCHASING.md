# Commissary purchasing (migration `backend/migrations/20261212_purchasing.sql`, not yet live)
A purchaser account for the commissary, in the Supabase hub. Page: `/purchasing.html` (same staff sign-in as the back office).
- **Who:** new `purchaser` role (permission `purchasing`: requests, suppliers, items). New permission `purchase_approve` for the Operations Manager. The Owner can do everything.
- **Suppliers** (`suppliers`, `supplier_items`): contact, address, map location, photo, items carried and the last price paid. Short deliveries and quality problems are logged in `supplier_issues`.
- **Items** (`purchase_items`): raw, finished, packaging or supply, with unit, photo, quality standard, accepted brands and a shared `code` for the ERP.
- **Budgets** (`purchase_budgets`, `purchase_categories`): monthly per category, set by the Owner. Waiting, approved, ordered and received requests count against them.
- **Requests** (`purchase_requests`, `purchase_request_lines`, `purchase_events`): draft → sent → Operations Manager approves → the Owner also approves anything above `purchase_settings.owner_approval_over` (₱10,000) or over the month's budget → ordered → received with a quality check per line. Nobody approves their own request. Requests change only through the `purchase_request_*` functions.
- **Photos:** private storage bucket `purchasing`, read by buying staff only.

Tests: `backend/test/run_purchasing.sh` (43 checks, local Postgres only).
