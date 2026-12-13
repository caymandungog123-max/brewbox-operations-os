-- Privilege Club checks. Run after stub.sql + 20261207_customer_app.sql + stub_privilege.sql + 20261212_privilege_club.sql (twice).
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$ begin if not coalesce(c,false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok  %', msg; end $$;
create or replace function pg_temp.cid(p text) returns uuid language sql as $$ select id from public.customers where phone = p $$;
create or replace function pg_temp.pts(p text) returns int language sql as $$ select points from public.customers where phone = p $$;
create or replace function pg_temp.club(p text) returns jsonb language sql as $$ select private.member_me(id, null, member_token) -> 'club' from public.customers where phone = p $$;
insert into public.admins (user_id, email, role, perms) values
  ('00000000-0000-0000-0000-0000000000aa', 'owner@test', 'owner', '{}'),
  ('00000000-0000-0000-0000-0000000000bb', 'cashier@test', 'cashier', '{orders}'),
  ('00000000-0000-0000-0000-0000000000cc', 'crm@test', 'marketing', '{customers}');

-- Settings after the migration
select pg_temp.ok((select not pc_enabled and peso_per_point = 100 and redeem_points = 100 and redeem_value = 50 and tier_window_months = 10 from public.loyalty_settings), 'club starts OFF with 1 point per ₱100, 100 points = ₱50, 10-month window');
select pg_temp.ok((select tiers -> 'gold' ->> 'label' = 'Gold' and (tiers -> 'gold' ->> 'min_spend')::int = 10000 and (tiers -> 'platinum' ->> 'multiplier')::numeric = 1.5 from public.loyalty_settings), 'tier thresholds and multipliers added beside the labels');
update public.loyalty_settings set tiers = jsonb_set(tiers, '{gold,label}', '"Gold Club"');
\o /dev/null
\i :mig
\o
select pg_temp.ok((select tiers -> 'gold' ->> 'label' = 'Gold Club' from public.loyalty_settings), 're-running the migration keeps the Owner''s edits');
update public.loyalty_settings set tiers = jsonb_set(tiers, '{gold,label}', '"Gold"');

-- Club OFF: earning is exactly as today
insert into public.customers (name, phone, consent_privacy_at, consent_version) values ('Off Member', '09170000010', now(), 'v');
select pg_temp.ok((select tier is null from public.customers where phone = '09170000010'), 'club off: a new member gets no tier');
insert into public.orders (ref, total, customer_id) values ('OFF-1', 1000, pg_temp.cid('09170000010'));
update public.orders set payment_status = 'paid', paid_at = now() where ref = 'OFF-1';
select pg_temp.ok(pg_temp.pts('09170000010') = 20 + 50, 'club off: ₱1,000 order still earns 50 points at the current rate');
update public.orders set payment_status = 'refunded' where ref = 'OFF-1';
select pg_temp.ok(pg_temp.pts('09170000010') = 70, 'club off: refunds work as today (no reversal yet)');

-- Turn the club ON
update public.loyalty_settings set pc_enabled = true;
insert into public.customers (name, phone, consent_privacy_at, consent_version) values ('Ana Club', '09170000020', now(), 'v');
select pg_temp.ok((select tier = 'silver' and tier_since is not null from public.customers where phone = '09170000020'), 'club on: a new member starts at Silver');
-- ₱5,000 order with ₱50 delivery: 49 points at 1.0x, delivery fee not counted
insert into public.orders (ref, total, delivery_fee, customer_id) values ('A-1', 5000, 50, pg_temp.cid('09170000020'));
update public.orders set payment_status = 'paid', paid_at = now() where ref = 'A-1';
select pg_temp.ok(pg_temp.pts('09170000020') = 20 + 49, 'Silver earns 1 point per ₱100, delivery fee excluded');
select pg_temp.ok((pg_temp.club('09170000020') ->> 'rolling_spend')::int = 4950 and pg_temp.club('09170000020') ->> 'next_tier' = 'gold'
   and (pg_temp.club('09170000020') ->> 'gap')::int = 5050 and (pg_temp.club('09170000020') ->> 'progress_pct')::int = 49, 'dashboard shows spend ₱4,950, ₱5,050 to Gold, 49% there');
update public.orders set payment_status = 'paid' where ref = 'A-1';
select pg_temp.ok(pg_temp.pts('09170000020') = 69, 'saving a paid order again gives no extra points');
-- Spend outside the 10-month window doesn't count
insert into public.store_visits (customer_id, amount, visited_at) values (pg_temp.cid('09170000020'), 9000, now() - interval '11 months');
select pg_temp.ok((pg_temp.club('09170000020') ->> 'rolling_spend')::int = 4950 and (select tier from public.customers where phone = '09170000020') = 'silver', 'a visit 11 months ago is outside the window');
-- In-store visit crosses ₱10,000: moves to Gold straight away
insert into public.store_visits (customer_id, amount, source_ref) values (pg_temp.cid('09170000020'), 6000, 'QSH-0001');
select pg_temp.ok((select tier from public.customers where phone = '09170000020') = 'gold', 'crossing ₱10,000 moves the member to Gold straight away');
select pg_temp.ok((select count(*) = 1 from public.tier_log t join public.customers c on c.id = t.customer_id where c.phone = '09170000020' and t.new_tier = 'gold'), 'the move is logged');
do $$ begin insert into public.store_visits (customer_id, amount, source_ref) values (pg_temp.cid('09170000020'), 6000, 'QSH-0001'); raise exception 'FAIL: duplicate receipt accepted';
exception when unique_violation then raise notice 'ok  the same POS receipt cannot be recorded twice'; end $$;
-- Gold earns 1.25x
insert into public.orders (ref, total, customer_id) values ('A-2', 1000, pg_temp.cid('09170000020'));
update public.orders set payment_status = 'paid', paid_at = now() where ref = 'A-2';
select pg_temp.ok((select delta from public.points_ledger where order_ref = 'A-2') = 12, 'Gold earns 1.25x (₱1,000 gives 12 points)');
select pg_temp.ok((pg_temp.club('09170000020') ->> 'multiplier')::numeric = 1.25 and pg_temp.club('09170000020') ->> 'next_tier' = 'platinum'
   and (pg_temp.club('09170000020') ->> 'gap')::int = 25000 - 11950, 'dashboard shows Gold, 1.25x and the gap to Platinum');
-- Refund takes the order's points back, once
update public.orders set payment_status = 'refunded' where ref = 'A-2';
select pg_temp.ok((select sum(delta) from public.points_ledger where order_ref = 'A-2') = 0, 'a refund takes the order''s points back');
update public.orders set status = 'cancelled' where ref = 'A-2';
select pg_temp.ok((select count(*) from public.points_ledger where order_ref = 'A-2') = 2, 'refund then cancel takes points back only once');
select pg_temp.ok((pg_temp.club('09170000020') ->> 'rolling_spend')::int = 10950, 'a refunded order no longer counts as spend');
-- Cancel after paid; balance already spent: reversal stops at zero and the cancel still saves
insert into public.orders (ref, total, customer_id) values ('A-3', 8000, pg_temp.cid('09170000020'));
update public.orders set payment_status = 'paid', paid_at = now() where ref = 'A-3';
insert into public.points_ledger (customer_id, delta, reason) values (pg_temp.cid('09170000020'), -(pg_temp.pts('09170000020') - 10), 'Redeemed on order');
update public.orders set status = 'cancelled' where ref = 'A-3';
select pg_temp.ok(pg_temp.pts('09170000020') = 0 and (select status from public.orders where ref = 'A-3') = 'cancelled', 'reversal never makes the balance negative and never blocks the cancel');
-- Points value: 100 points = ₱50, full blocks only
insert into public.points_ledger (customer_id, delta, reason) values (pg_temp.cid('09170000020'), 250, 'Adjustment');
select pg_temp.ok((pg_temp.club('09170000020') ->> 'points_value')::int = 100, '250 points are worth ₱100 off');
-- Unpaid and test orders don't count
insert into public.orders (ref, total, customer_id, is_test) values ('T-1', 50000, pg_temp.cid('09170000020'), true);
update public.orders set payment_status = 'paid' where ref = 'T-1';
insert into public.orders (ref, total, customer_id) values ('P-1', 50000, pg_temp.cid('09170000020'));
select pg_temp.ok((select tier from public.customers where phone = '09170000020') = 'gold', 'test orders and unpaid orders don''t count toward tiers');

-- Monthly review
insert into public.customers (name, phone, consent_privacy_at, consent_version, tier) values ('Ben Plat', '09170000030', now(), 'v', 'platinum');
insert into public.store_visits (customer_id, amount) values (pg_temp.cid('09170000030'), 12000);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000bb'; set role authenticated;
do $$ begin perform public.privilege_review(); raise exception 'FAIL: cashier ran the review'; exception when others then
  if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok  staff without the customers permission cannot run the review'; end $$;
reset role; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000aa'; set role authenticated;
select pg_temp.ok((public.privilege_review() ->> 'notice_given')::int = 1, 'owner runs the review: one notice given');
reset role; set request.jwt.claim.sub = '';
select pg_temp.ok((select tier = 'platinum' and tier_down_to = 'gold' and tier_down_at > now() + interval '29 days' from public.customers where phone = '09170000030'), 'Platinum short on spend keeps Platinum during the 30-day notice');
select pg_temp.ok(pg_temp.club('09170000030') ->> 'down_to' = 'gold', 'the member sees the notice on their dashboard');
select pg_temp.ok((select tier = 'silver' from public.customers where phone = '09170000010'), 'the review places members from before the club at their tier');
update public.customers set tier_down_at = now() - interval '1 day' where phone = '09170000030';
select pg_temp.ok((public.privilege_review() ->> 'moved_down')::int = 1, 'after the notice date the review moves one member down');
select pg_temp.ok((select tier = 'gold' and tier_down_to is null from public.customers where phone = '09170000030'), 'Platinum short on spend is now Gold');
insert into public.customers (name, phone, consent_privacy_at, consent_version, tier) values ('Cel Gold', '09170000040', now(), 'v', 'gold');
select public.privilege_review();
insert into public.store_visits (customer_id, amount) values (pg_temp.cid('09170000040'), 10000);
select pg_temp.ok((select tier = 'gold' and tier_down_to is null from public.customers where phone = '09170000040'), 'spending back over the line clears the notice');

-- Qashier customers
insert into public.customers (name, phone, consent_privacy_at, consent_version) values ('Dan Member', '09170000050', now(), 'v');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000bb'; set role authenticated;
do $$ begin perform public.admin_import_pos_customers('[]'); raise exception 'FAIL: cashier imported'; exception when others then
  if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok  staff without the customers permission cannot import'; end $$;
select pg_temp.ok((select count(*) = 0 from public.pos_customers), 'staff without the customers permission see no Qashier customers');
reset role; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000cc'; set role authenticated;
create temp table imp as select public.admin_import_pos_customers('[
  {"name":"Dan M","phone":"+63 917 000 0050","visits":12,"spend":"8450.50","last_visit":"2026-12-01"},
  {"name":"Eve Walkin","phone":"9171234567","email":" Eve@Mail.COM ","visits":3,"spend":900},
  {"name":"Bad","phone":"12345"},
  {"name":"Bad date","phone":"09179999999","last_visit":"not a date"},
  {"name":"Fay","phone":"0917-765-4321"}]') r;
select pg_temp.ok((select (r ->> 'saved')::int = 3 and (r ->> 'skipped')::int = 2 and (r ->> 'linked_total')::int = 1 from imp), 'import saves 3, skips a bad mobile and a bad date, links 1 to a member');
select pg_temp.ok((select email = 'eve@mail.com' and phone = '09171234567' from public.pos_customers where name = 'Eve Walkin'), 'mobiles and emails are cleaned up');
select pg_temp.ok(pg_temp.pts('09170000050') = 20, 'past Qashier spend gives no points');
select pg_temp.ok((select count(*) = 3 from public.pos_customers), 'staff with the customers permission see the list');
select public.admin_import_pos_customers('[{"phone":"09171234567","visits":4}]');
select pg_temp.ok((select count(*) = 3 and max(visits) filter (where phone = '09171234567') = 4 and max(name) filter (where phone = '09171234567') = 'Eve Walkin' from public.pos_customers), 're-import updates by mobile and keeps the name');
reset role; set request.jwt.claim.sub = '';
set role anon;
do $$ begin perform 1 from public.pos_customers; raise exception 'FAIL: anon read'; exception when insufficient_privilege then raise notice 'ok  the public cannot read the Qashier list'; end $$;
reset role;
insert into public.customers (name, phone, consent_privacy_at, consent_version) values ('Eve Joins', '09171234567', now(), 'v');
select pg_temp.ok((select customer_id = pg_temp.cid('09171234567') from public.pos_customers where phone = '09171234567'), 'a walk-in who joins is matched to their Qashier record');
select pg_temp.ok((select tier = 'silver' from public.customers where phone = '09171234567') and pg_temp.pts('09171234567') = 20, 'and starts at Silver with welcome points only');

-- Turning the club off again returns to today's rules
update public.loyalty_settings set pc_enabled = false;
select pg_temp.ok(pg_temp.club('09170000020') ->> 'enabled' = 'false', 'club off: dashboard hides the club block');
\echo PASSED
