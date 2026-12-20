-- Checks for 20261220_activity_log.sql. Prints PASSED or FAIL lines.
create or replace function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$ begin if cond then raise notice 'ok   %', what; else raise notice 'FAIL %', what; end if; end $$;
create or replace function pg_temp.as_user(id text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, false), set_config('request.headers', '{}', false) $$;
create or replace function pg_temp.as_service(actor text) returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false), set_config('request.headers', coalesce(json_build_object('x-tbb-actor', actor, 'x-tbb-via', 'Back office')::text, '{}'), false) $$;
create or replace function pg_temp.n() returns bigint language sql as $$ select count(*) from public.activity_log $$;

-- customer / system changes (no staff) are not logged
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into public.orders (ref, total) values ('TBB-CUST', 100);
reset role; select pg_temp.as_service(null); update public.orders set status = 'preparing' where ref = 'TBB-CUST';
select pg_temp.ok(pg_temp.n() = 0, 'customer and system changes are not logged');

-- cashier (signed in) adds, edits, deletes
select pg_temp.as_user('00000000-0000-0000-0000-000000000002'); set role authenticated;
insert into public.products (id, name, sizes) values ('latte', 'Latte', '[{"s":"M","p":120}]');
update public.products set sizes = '[{"s":"M","p":99}]', updated_at = now() where id = 'latte';
update public.products set updated_at = now() + interval '1 minute' where id = 'latte';
update public.orders set status = 'cancelled' where ref = 'TBB-CUST';
update public.orders set ready_seen_at = now() where ref = 'TBB-CUST';
delete from public.products where id = 'latte';
reset role;
select pg_temp.ok((select count(*) from public.activity_log where actor_name = 'Bryan') = 4, 'cashier: add + price edit + order edit + delete = 4 lines (housekeeping-only edits skipped)');
select pg_temp.ok(exists (select 1 from public.activity_log where action = 'edited' and thing = 'menu item' and record_label = 'Latte' and changes->'sizes'->'from'->0->>'p' = '120' and changes->'sizes'->'to'->0->>'p' = '99' and not changes ? 'updated_at'), 'edit keeps before and after, drops updated_at');
select pg_temp.ok(exists (select 1 from public.activity_log where action = 'deleted' and snapshot->>'name' = 'Latte' and area = 'Menu & prices'), 'delete keeps the deleted record');
select pg_temp.ok(exists (select 1 from public.activity_log where action = 'edited' and record_label = 'TBB-CUST' and changes->'status'->>'to' = 'cancelled' and area = 'Orders' and via = 'Back office'), 'order status change logged with ref');

-- points: knock-on change on customers is marked automatic; tokens hidden
select pg_temp.as_user('00000000-0000-0000-0000-000000000001'); set role authenticated;
insert into public.customers (name) values ('Ana Cruz');
insert into public.points_ledger (customer_id, delta, reason) select id, 50, 'Promo' from public.customers where name = 'Ana Cruz';
reset role;
select pg_temp.ok(exists (select 1 from public.activity_log where thing = 'points' and record_label = 'Ana Cruz · +50 pts · Promo' and not auto), 'points line names the customer');
select pg_temp.ok(exists (select 1 from public.activity_log where thing = 'customer' and action = 'edited' and auto and changes->'points'->>'to' = '50'), 'balance change marked automatic');
select pg_temp.ok((select snapshot->>'member_token' from public.activity_log where thing = 'customer' and action = 'added') = '(hidden)', 'member token hidden in snapshot');

-- server function acting for staff (service role + actor header); secrets hidden
select pg_temp.as_service('00000000-0000-0000-0000-000000000001');
update public.payment_settings set secret_key = 'sk-new', env = 'production' where id = 1;
select pg_temp.ok(exists (select 1 from public.activity_log where thing = 'payment keys' and actor_name = 'Cayman' and changes->'secret_key'->>'to' = '(hidden)' and changes->'env'->>'to' = 'production'), 'server change credited to the owner, key hidden');
select pg_temp.ok(not exists (select 1 from public.activity_log where search like '%sk-new%' or search like '%sk-old%'), 'secret never stored');
-- forged header from a non-service caller is ignored (uses the JWT sub)
select set_config('request.jwt.claims', '{"role":"anon"}', false), set_config('request.headers', '{"x-tbb-actor":"00000000-0000-0000-0000-000000000001"}', false);
update public.payment_settings set notify_email = 'z@z.z' where id = 1;
select pg_temp.ok(not exists (select 1 from public.activity_log where changes ? 'notify_email'), 'actor header ignored unless from the server');
-- bad header does not break the write
select set_config('request.jwt.claims', '{"role":"service_role"}', false), set_config('request.headers', '{"x-tbb-actor":"nope"}', false);
update public.payment_settings set notify_email = 'y@y.y' where id = 1;
select pg_temp.ok((select notify_email from public.payment_settings) = 'y@y.y', 'bad header: write still goes through');

-- sign-ins
reset role;
insert into auth.sessions (user_id, user_agent, ip) values ('00000000-0000-0000-0000-000000000003', 'Mozilla/5.0 (Linux; Android 14) Chrome/131', '1.2.3.4'), ('11111111-1111-1111-1111-111111111111', 'x', '5.6.7.8');
select pg_temp.ok((select count(*) from public.activity_log where action = 'signed_in') = 1, 'only staff sign-ins logged');
select pg_temp.ok(exists (select 1 from public.activity_log where action = 'signed_in' and actor_name = 'Rico' and via = 'Rider app' and ip = '1.2.3.4'), 'sign-in has device and IP');

-- who can read
select pg_temp.as_user('00000000-0000-0000-0000-000000000002'); set role authenticated;
select pg_temp.ok((select count(*) from public.activity_log) = 0, 'cashier sees nothing');
reset role; select pg_temp.as_user('00000000-0000-0000-0000-000000000001'); set role authenticated;
select pg_temp.ok((select count(*) from public.activity_log) > 5, 'owner sees the log');
do $$ begin insert into public.activity_log (action, area) values ('added', 'x'); raise notice 'FAIL owner can insert'; exception when insufficient_privilege then raise notice 'ok   nobody can add lines by hand'; end $$;
do $$ begin update public.activity_log set actor_name = 'x'; raise notice 'FAIL owner can update'; exception when insufficient_privilege then raise notice 'ok   owner cannot edit lines'; end $$;
reset role;
do $$ begin update public.activity_log set actor_name = 'x'; raise notice 'FAIL admin update'; exception when raise_exception then raise notice 'ok   even the database admin cannot edit lines'; end $$;
do $$ begin delete from public.activity_log; raise notice 'FAIL admin delete'; exception when raise_exception then raise notice 'ok   even the database admin cannot delete lines'; end $$;
do $$ begin truncate public.activity_log; raise notice 'FAIL admin truncate'; exception when raise_exception then raise notice 'ok   log cannot be wiped'; end $$;
set role service_role;
do $$ begin delete from public.activity_log; raise notice 'FAIL service delete'; exception when insufficient_privilege or raise_exception then raise notice 'ok   server key cannot delete lines'; end $$;
reset role;
select pg_temp.ok(true, 'PASSED if no FAIL above');
