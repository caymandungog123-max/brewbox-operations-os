# Commissary purchasing (migration `backend/migrations/20261212_purchasing.sql`)
A purchaser account for the commissary, in the Supabase hub. Page: `/purchasing.html` (same staff sign-in as the back office).
- **Who:** new `purchaser` role (permission `purchasing`: requests, suppliers, items). New permission `purchase_approve` for the Operations Manager. The Owner can do everything.
- **Suppliers** (`suppliers`, `supplier_items`): contact, address, map location, photo, items carried and the last price paid. Short deliveries and quality problems are logged in `supplier_issues`.
- **Items** (`purchase_items`): raw, finished, packaging or supply, with unit, photo, quality standard, accepted brands and a shared `code` for the ERP.
- **Budgets** (`purchase_budgets`, `purchase_categories`): monthly per category, set by the Owner. Waiting, approved, ordered and received requests count against them.
- **Requests** (`purchase_requests`, `purchase_request_lines`, `purchase_events`): draft → sent → Operations Manager approves → the Owner also approves anything above `purchase_settings.owner_approval_over` (₱10,000) or over the month's budget → ordered → received with a quality check per line. Nobody approves their own request. Requests change only through the `purchase_request_*` functions.
- **Photos:** private storage bucket `purchasing`, read by buying staff only.

Tests: `backend/test/run_purchasing.sh` (43 checks, local Postgres only).

## Purchasing team and delegation (migration `backend/migrations/20261224_purchasing_team.sql`)
- **Page:** `/purchasing.html` → **TEAM** (the Owner, and a *team lead* the Owner picks).
- **Buy / Approve per person:** switch them on for existing staff, or add a new purchaser login (temporary password shown once). Uses the `admin-api` actions `pteam_list`, `pteam_create`, `pteam_set`, `pteam_reset`.
- **Team lead** (new permission `purchase_team`): adds purchasers, switches Buy / Approve for others, switches purchaser logins on or off and resets their passwords. Only the Owner gives or takes Team lead; nobody changes the Owner or their own access there; riders can't join. Other staff logins stay in back office → Team.
- **Owner's approval handover** (`purchase_delegates`, `purchase_delegate_set`): the Owner lets one approver also give the Owner's step (above the limit or over budget) until a date, at most 60 days ahead. Ends by itself after that date, when the person loses Approve or is switched off, or when the Owner ends it. A delegate never approves their own request. History says "approved for the owner (delegated)".
- Nothing changes for anyone until the Owner sets it.

Tests: `backend/test/run_purchasing_team.sh` (old purchasing checks again + 28 team checks, local Postgres) and `backend/test/run_pteam_fn.sh` (admin-api team actions, Node 22, no packages).

## Low stock from the ERP Commissary (migration `20261224_purchase_low_stock.sql`)
- `purchase_stock`: live copy of the Commissary's raw materials (levels, Standard, location, QR value, cost, supplier). Written only by the ERP; `purchase_items` and `suppliers` are created or matched from it.
- `purchase_needs`: items the Commissary sent to be bought: open → requested → ordered → received, or dismissed with a reason. One open need per item. Status follows the purchase request by trigger.
- Function `erp-purchasing` (deploy with `verify_jwt` off): accepts only calls signed by the ERP server, checked against the public key the ERP serves. No shared secret.
- Page: Dashboard (what to buy, by supplier, with "Make request") and Raw materials. Receiving here does not add stock to the Commissary.

Tests: `backend/test/run_purchase_low_stock.sh`, and `test/purchasing/e2e.js` in the ERP repository.
