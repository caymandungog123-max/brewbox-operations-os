# Privilege Club (migration `20261212_privilege_club.sql`, not yet live)

Tiers by spend over a rolling 10 months, points with tier multipliers, points taken back on refunds and cancellations,
a monthly tier review with notice before a move down, and the Qashier customer list matched to members by mobile.
Everything new is behind `loyalty_settings.pc_enabled`, which starts **off**: applying the migration changes nothing for
customers until the Owner turns it on.

- Rules: 1 point per ₱100 (`peso_per_point`), 100 points = ₱50 (`redeem_points`, `redeem_value`). Silver 1.0x on joining,
  Gold from ₱10,000 (1.25x), Platinum from ₱25,000 (1.5x), kept in `loyalty_settings.tiers` beside each label.
- Eligible spend: paid, non-test, non-cancelled orders (total minus delivery fee) plus `store_visits`, inside `tier_window_months`.
- Up straight away; down only through `public.privilege_review()` after `downgrade_notice_days` of notice. Run the review monthly
  and once right after turning the club on (places existing members).
- `private.member_me` now returns a `club` block: tier, multiplier, rolling spend, next tier, peso gap, progress %, points value, pending move-down.
- Qashier: `public.admin_import_pos_customers(rows)` (needs the customers permission) upserts by normalised mobile into
  `pos_customers` and links to a member with the same mobile; a member who joins later is linked automatically. No points for past spend,
  and Qashier customers are not made members (no privacy consent).
- `store_visits.source_ref` stops the same POS receipt being recorded twice.

Tests: `test/run_privilege.sh` (41 checks, plus the 40 customer-app checks again with the club on).
