-- Checks for public.staff_delete_customer (back office DELETE MEMBER). Run by run_delete_account.sh after delete_account_test.sql.
\set ON_ERROR_STOP 1
do $$
declare own uuid := gen_random_uuid(); stf uuid := gen_random_uuid(); d uuid; k uuid; r jsonb;
begin
  insert into public.admins (user_id, name, role) values (own, 'Cayman', 'owner'), (stf, 'Cashier', 'staff');
  insert into public.customers (name, phone, points, wallet_balance) values ('Dina Sy', '09178889999', 55, 0) returning id into d;
  insert into public.customers (name, phone) values ('Kept Person', '09170001111') returning id into k;
  insert into public.orders (ref, customer_name, phone, customer_id, status) values ('TBB-4000', 'Dina Sy', '09178889999', d, 'completed');
  insert into public.orders (ref, customer_name, phone, customer_id, status, voided_at) values ('TBB-4001', 'Dina Sy', '09178889999', d, 'completed', now());
  insert into public.wallet_ledger (customer_id, kind, amount, balance_after) values (d, 'topup', 200, 200), (d, 'spend', -200, 0);

  -- staff (not Owner) refused
  perform set_config('request.jwt.claims', jsonb_build_object('sub', stf, 'role', 'authenticated')::text, true);
  r := public.staff_delete_customer(jsonb_build_object('id', d, 'confirm', 'DELETE'));
  assert r->>'error' = 'owner_only', 'staff ' || r;
  raise notice 'ok only the Owner can delete';

  perform set_config('request.jwt.claims', jsonb_build_object('sub', own, 'role', 'authenticated')::text, true);
  r := public.staff_delete_customer(jsonb_build_object('id', d));
  assert r->>'error' = 'confirm_delete', 'confirm ' || r;
  r := public.staff_delete_customer(jsonb_build_object('id', 'not-a-uuid', 'confirm', 'DELETE'));
  assert r->>'error' = 'not_found', 'bad id ' || r;
  raise notice 'ok needs DELETE and a real member';

  update public.customers set wallet_balance = 75 where id = d;
  r := public.staff_delete_customer(jsonb_build_object('id', d, 'confirm', 'delete'));
  assert r->>'error' = 'wallet_balance' and (r->>'balance')::int = 75, 'wallet ' || r;
  update public.customers set wallet_balance = 0 where id = d;
  raise notice 'ok refused while the wallet has a balance';

  perform set_config('request.jwt.claims', jsonb_build_object('sub', own, 'role', 'authenticated')::text, true);
  r := public.staff_delete_customer(jsonb_build_object('id', d, 'confirm', 'DELETE'));
  assert (r->>'deleted')::boolean and (r->>'orders_kept')::int = 2, 'delete ' || r;
  assert not exists (select 1 from public.customers where id = d), 'row left';
  assert (select count(*) from public.orders where ref in ('TBB-4000','TBB-4001') and customer_name = 'Deleted customer' and phone = '' and customer_id is null) = 2, 'orders (incl. voided) not cleared';
  assert (select count(*) from public.wallet_ledger where customer_id is null and amount in (200, -200)) >= 2, 'wallet lines lost';
  assert exists (select 1 from public.customer_deletions where via = 'back office' and points_given_up = 55 and orders_kept = 2), 'deletion record';
  assert (select count(*) from public.activity_log where actor_id = own and action = 'deleted' and record_label like 'Card %2 orders kept%' and snapshot is null) = 1, 'activity line';
  assert not exists (select 1 from public.activity_log where record_label like '%Dina%' or snapshot::text like '%0917888%'), 'details in activity log';
  assert exists (select 1 from public.customers where id = k), 'other member touched';
  raise notice 'ok Owner delete keeps orders (voided too) and wallet lines, one Activity log line, no details';

  -- direct delete from the back office is off
  assert not exists (select 1 from pg_policy where polrelid = 'public.customers'::regclass and polcmd = 'd'), 'delete policy still there';
  raise notice 'ok direct row delete switched off';
end $$;
select case when has_function_privilege('anon', 'public.staff_delete_customer(jsonb)', 'execute') then 'FAIL anon can call it' else 'ok signed-out visitors cannot call it' end;
select case when has_function_privilege('authenticated', 'private.delete_customer_core(uuid, text)', 'execute') then 'FAIL core callable' else 'ok the shared steps are not callable directly' end;
