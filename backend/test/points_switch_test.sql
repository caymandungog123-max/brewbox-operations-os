-- Checks for 20261217_points_earn_switch.sql. Prints "ok  ..." per check and PASSED at the end; raises on failure.
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', what; end if; raise notice 'ok  %', what; end $$;

insert into public.admins (user_id, email, name, role, perms) values
  ('00000000-0000-0000-0000-00000000000a', 'owner@x', 'Cayman', 'owner', '{}'),
  ('00000000-0000-0000-0000-00000000000b', 'mgr@x', 'Manager', 'manager', '{customers}');

-- 1. Applying the migration changes nothing: switch starts ON and orders earn as before.
select pg_temp.ok((select earn_enabled from public.loyalty_settings where id = 1), 'switch starts ON after the migration');
insert into public.customers (id, name, phone) values ('00000000-0000-0000-0000-000000000c01', 'Ana', '09170000001');
select pg_temp.ok((select points from public.customers where name = 'Ana') = 50, 'welcome points with switch ON');
insert into public.orders (ref, customer_id, total) values ('A1', '00000000-0000-0000-0000-000000000c01', 500);
update public.orders set payment_status = 'paid' where ref = 'A1';
select pg_temp.ok((select points from public.customers where name = 'Ana') = 55, 'paid ₱500 order earns 5 points with switch ON');

-- 2. Manager (customers permission) cannot flip it; Owner can; both logged.
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  update public.loyalty_settings set earn_enabled = false where id = 1;
  raise exception 'FAIL: manager flipped the switch';
exception when insufficient_privilege then raise notice 'ok  manager cannot flip the switch';
end $$;
update public.loyalty_settings set welcome_points = 50, earn_changed_by = 'Somebody else' where id = 1;
select pg_temp.ok((select earn_changed_by is null from public.loyalty_settings where id = 1), 'manager can still save the program, cannot fake who changed the switch');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
update public.loyalty_settings set earn_enabled = false where id = 1;
reset role; reset request.jwt.claim.sub;
select pg_temp.ok((select not earn_enabled and earn_changed_by = 'Cayman' and earn_changed_at is not null from public.loyalty_settings where id = 1), 'owner turns it OFF, name and time saved');
select pg_temp.ok((select count(*) = 1 and bool_and(not earn_enabled and changed_by_name = 'Cayman') from public.points_switch_log), 'flip is in the switch log');

-- 3. While OFF: orders and counter check-ins earn nothing; new members still get welcome points.
insert into public.orders (ref, customer_id, total) values ('A2', '00000000-0000-0000-0000-000000000c01', 1000);
update public.orders set payment_status = 'paid' where ref = 'A2';
select pg_temp.ok((select points from public.customers where name = 'Ana') = 55, 'paid order earns no points while OFF');
select pg_temp.ok((select points_awarded from public.orders where ref = 'A2'), 'order paid while OFF is marked done (no back-pay later)');
insert into public.store_visits (customer_id, amount) values ('00000000-0000-0000-0000-000000000c01', 800);
select pg_temp.ok((select points from public.customers where name = 'Ana') = 55, 'counter check-in earns no points while OFF');
insert into public.customers (id, name, phone) values ('00000000-0000-0000-0000-000000000c02', 'Ben', '09170000002');
select pg_temp.ok((select points from public.customers where name = 'Ben') = 50, 'NEW member still gets 50 welcome points while OFF');

-- 4. While OFF: using points (staff take them off) and adding by hand still work; refunds still take back earlier points.
insert into public.points_ledger (customer_id, delta, reason) values ('00000000-0000-0000-0000-000000000c02', -50, 'Used 50 points: ₱25 off');
select pg_temp.ok((select points from public.customers where name = 'Ben') = 0, 'redeeming points works while OFF');
insert into public.points_ledger (customer_id, delta, reason) values ('00000000-0000-0000-0000-000000000c02', 10, 'Birthday treat');
select pg_temp.ok((select points from public.customers where name = 'Ben') = 10, 'adding points by hand works while OFF');
update public.orders set payment_status = 'refunded' where ref = 'A1';
select pg_temp.ok((select points from public.customers where name = 'Ana') = 50, 'refund of an order paid while ON still takes its 5 points back');

-- 5. Customer app sees the switch.
select pg_temp.ok((select (private.member_me('00000000-0000-0000-0000-000000000c01', null, null) -> 'program' ->> 'earn')::boolean = false), 'customer app gets program.earn = false');

-- 6. Back ON (system/go-live change, no signed-in user): new orders earn again; A2 is never back-paid.
update public.loyalty_settings set earn_enabled = true where id = 1;
select pg_temp.ok((select earn_changed_by = 'System' from public.loyalty_settings where id = 1), 'change with no signed-in user is logged as System');
update public.orders set status = 'done' where ref = 'A2';
select pg_temp.ok((select points from public.customers where name = 'Ana') = 50, 'turning ON does not back-pay the order paid while OFF');
insert into public.orders (ref, customer_id, total) values ('A3', '00000000-0000-0000-0000-000000000c01', 300);
update public.orders set payment_status = 'paid' where ref = 'A3';
select pg_temp.ok((select points from public.customers where name = 'Ana') = 53, 'after turning ON, a new paid order earns again');
select pg_temp.ok((select (private.member_me('00000000-0000-0000-0000-000000000c01', null, null) -> 'program' ->> 'earn')::boolean), 'customer app gets program.earn = true');

-- 7. Anyone signed in as a customer-facing role cannot read the log or flip the switch.
set role anon;
do $$ begin perform 1 from public.points_switch_log; raise exception 'FAIL: anon read the log';
exception when insufficient_privilege then raise notice 'ok  public cannot read the switch log'; end $$;
reset role;
select pg_temp.ok((select count(*) = 2 from public.points_switch_log), 'switch log has both flips');
do $$ begin raise notice 'PASSED'; end $$;
