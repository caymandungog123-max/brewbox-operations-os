-- Commissary purchasing checks. Run after stub_purchasing.sql + 20261212_purchasing.sql (twice).
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$ begin if not coalesce(c,false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok  %', msg; end $$;
create or replace function pg_temp.fails(q text, want text, msg text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL: % (it was allowed)', msg;
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
  if want is not null and position(want in sqlerrm) = 0 then raise exception 'FAIL: % (wrong error: %)', msg, sqlerrm; end if;
  raise notice 'ok  %', msg;
end $$;
create or replace function pg_temp.who(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000' || u, false) $$;
create temp table v (k text primary key, val text);
grant all on v to authenticated;
create or replace function pg_temp.g(k text) returns text language sql as $$ select val from v where v.k = g.k $$;
create or replace function pg_temp.st(k text) returns text language sql security definer as $$ select status from public.purchase_requests where id = (select val from v where v.k = st.k)::uuid $$;

-- Team: the new role and permissions are accepted, old ones keep working
insert into public.admins (user_id, email, name, role, perms) values
  ('00000000-0000-0000-0000-0000000000aa', 'owner@test', 'Cayman', 'owner', '{}'),
  ('00000000-0000-0000-0000-0000000000bb', 'ops@test', 'Ops Manager', 'manager', '{orders,menu,store,purchase_approve}'),
  ('00000000-0000-0000-0000-0000000000cc', 'buyer@test', 'Buyer', 'purchaser', '{purchasing}'),
  ('00000000-0000-0000-0000-0000000000dd', 'cashier@test', 'Cashier', 'cashier', '{orders}'),
  ('00000000-0000-0000-0000-0000000000ee', 'buyer2@test', 'Buyer Two', 'purchaser', '{purchasing}'),
  ('00000000-0000-0000-0000-0000000000ff', 'ops2@test', 'Ops Buyer', 'manager', '{purchasing,purchase_approve}');
select pg_temp.ok(true, 'purchaser role and purchasing / purchase_approve permissions are accepted next to the old ones');
select pg_temp.fails($q$insert into public.admins (user_id, email, role, perms) values (gen_random_uuid(), 'x@test', 'custom', '{everything}')$q$, 'admins_perms_check', 'an unknown permission is still refused');
select pg_temp.ok((select owner_approval_over = 10000 from public.purchase_settings) and (select count(*) = 7 from public.purchase_categories), 'Owner approval above ₱10,000 and 7 starting categories');

-- Owner sets this month's packaging budget
select pg_temp.who('aa'); set role authenticated;
insert into public.purchase_budgets (category_id, month, amount) values ('packaging', date_trunc('month', (now() at time zone 'Asia/Manila')::date)::date, 20000);
reset role;
select pg_temp.ok((select count(*) = 1 from public.purchase_budgets), 'the Owner sets a monthly budget per category');

-- Purchaser keeps suppliers and items, but can't touch budgets
select pg_temp.who('cc'); set role authenticated;
insert into public.suppliers (name, phone, address, lat, lng) values ('CDO Packaging Supply', '09170000100', 'Lapasan, CDO', 8.48, 124.66);
insert into public.purchase_items (code, name, kind, category_id, unit, quality_standard, accepted_brands) values
  ('CUP-16', '16oz cups', 'packaging', 'packaging', 'sleeve', 'No dents, sealed sleeves', '{Dart,Generic}'),
  ('LID-16', '16oz lids', 'packaging', 'packaging', 'sleeve', 'Fits 16oz cup', '{}');
select pg_temp.fails($q$insert into public.purchase_budgets (category_id, month, amount) values ('coffee', date_trunc('month', now())::date, 99999)$q$, null, 'the purchaser can''t set a budget');
update public.purchase_settings set owner_approval_over = 999999;
select pg_temp.ok((select owner_approval_over = 10000 from public.purchase_settings), 'the purchaser can''t raise the approval limit');
select pg_temp.ok((select (budget ->> 'left')::numeric = 20000 from jsonb_array_elements(public.purchase_budget_status() -> 'categories') budget where budget ->> 'id' = 'packaging'), 'the purchaser sees ₱20,000 left in packaging');
insert into v select 'sup', id::text from public.suppliers;
insert into public.supplier_items (supplier_id, item_id) select pg_temp.g('sup')::uuid, id from public.purchase_items;
delete from public.supplier_items where item_id = (select id from public.purchase_items where code = 'LID-16');
select pg_temp.ok((select count(*) = 1 from public.supplier_items), 'the purchaser lists what each supplier carries and can take an item off');
insert into v select 'cup', id::text from public.purchase_items where code = 'CUP-16';
insert into v select 'lid', id::text from public.purchase_items where code = 'LID-16';
reset role;

-- Other staff see nothing
select pg_temp.who('dd'); set role authenticated;
select pg_temp.ok((select count(*) = 0 from public.suppliers), 'a cashier can''t see suppliers');
select pg_temp.fails($q$insert into public.suppliers (name) values ('Sneaky Supplier')$q$, null, 'a cashier can''t add a supplier');
select pg_temp.fails($q$select public.purchase_budget_status()$q$, 'forbidden', 'a cashier can''t see budgets');
reset role;
set role anon;
select pg_temp.fails($q$select count(*) from public.suppliers$q$, 'permission denied', 'the public can''t read suppliers');
select pg_temp.fails($q$select public.purchase_budget_status()$q$, 'permission denied', 'the public can''t call purchasing functions');
reset role;

-- A small request: draft, submit, manager approves
select pg_temp.who('cc'); set role authenticated;
insert into v select 'r1', public.purchase_request_save(jsonb_build_object('category_id', 'packaging', 'note', 'Weekend stock',
  'lines', jsonb_build_array(jsonb_build_object('item_id', pg_temp.g('cup'), 'qty', 10, 'unit_price', 350), jsonb_build_object('item_id', pg_temp.g('lid'), 'qty', 10, 'unit_price', 150)))) ->> 'id';
select pg_temp.ok((select total = 5000 and ref like 'PR-____-0001' and status = 'draft' from public.purchase_requests where id = pg_temp.g('r1')::uuid), 'a draft works out its total (₱5,000) and gets the first PR number');
select pg_temp.fails($q$update public.purchase_requests set total = 1$q$, 'permission denied', 'nobody edits a request directly');
select pg_temp.fails(format($q$select public.purchase_request_submit(%L)$q$, pg_temp.g('r1')), 'Pick a supplier', 'a request needs a supplier before it is sent');
select public.purchase_request_save(jsonb_build_object('id', pg_temp.g('r1'), 'supplier_id', pg_temp.g('sup'), 'category_id', 'packaging',
  'lines', jsonb_build_array(jsonb_build_object('item_id', pg_temp.g('cup'), 'qty', 10, 'unit_price', 350), jsonb_build_object('item_id', pg_temp.g('lid'), 'qty', 10, 'unit_price', 150))));
reset role;
select pg_temp.who('ee'); set role authenticated;
select pg_temp.fails(format($q$select public.purchase_request_save(jsonb_build_object('id', %L, 'category_id', 'packaging', 'lines', jsonb_build_array(jsonb_build_object('item_id', %L, 'qty', 1, 'unit_price', 1))))$q$, pg_temp.g('r1'), pg_temp.g('cup')), 'Only the person', 'another purchaser can''t change someone else''s draft');
reset role;
select pg_temp.who('cc'); set role authenticated;
select public.purchase_request_submit(pg_temp.g('r1')::uuid);
select pg_temp.ok(pg_temp.st('r1') = 'submitted', 'the draft is sent for approval');
select pg_temp.fails(format($q$select public.purchase_request_save(jsonb_build_object('id', %L, 'category_id', 'packaging', 'lines', jsonb_build_array(jsonb_build_object('item_id', %L, 'qty', 1, 'unit_price', 1))))$q$, pg_temp.g('r1'), pg_temp.g('cup')), 'Only a draft', 'a sent request can''t be changed');
select pg_temp.ok((select (budget ->> 'used')::numeric = 5000 and (budget ->> 'left')::numeric = 15000 from jsonb_array_elements(public.purchase_budget_status() -> 'categories') budget where budget ->> 'id' = 'packaging'), 'a waiting request already counts against the budget (₱15,000 left)');
select pg_temp.fails(format($q$select public.purchase_request_decide(%L, true)$q$, pg_temp.g('r1')), 'forbidden', 'the purchaser can''t approve');
reset role;
select pg_temp.who('bb'); set role authenticated;
select public.purchase_request_decide(pg_temp.g('r1')::uuid, true, 'OK');
select pg_temp.ok(pg_temp.st('r1') = 'approved', 'the Operations Manager approves a ₱5,000 request on their own');
reset role;

-- Over ₱10,000: manager first, then the Owner
select pg_temp.who('cc'); set role authenticated;
insert into v select 'r2', public.purchase_request_save(jsonb_build_object('supplier_id', pg_temp.g('sup'), 'category_id', 'packaging',
  'lines', jsonb_build_array(jsonb_build_object('item_id', pg_temp.g('cup'), 'qty', 40, 'unit_price', 300)))) ->> 'id';
select public.purchase_request_submit(pg_temp.g('r2')::uuid);
reset role;
select pg_temp.who('bb'); set role authenticated;
select public.purchase_request_decide(pg_temp.g('r2')::uuid, true);
select pg_temp.ok(pg_temp.st('r2') = 'needs_owner', 'a ₱12,000 request waits for the Owner after the manager approves');
select pg_temp.fails(format($q$select public.purchase_request_decide(%L, true)$q$, pg_temp.g('r2')), 'waits for the Owner', 'the manager can''t give the Owner''s approval');
reset role;
select pg_temp.who('aa'); set role authenticated;
select public.purchase_request_decide(pg_temp.g('r2')::uuid, true, 'Go');
select pg_temp.ok(pg_temp.st('r2') = 'approved' and (select owner_by is not null and manager_by is not null from public.purchase_requests where id = pg_temp.g('r2')::uuid), 'the Owner approves it and both approvals are recorded');
select pg_temp.ok((select jsonb_array_length(public.purchase_request_get(pg_temp.g('r2')::uuid) -> 'events') = 4), 'the history shows created, sent, manager, owner');
reset role;

-- Under ₱10,000 but over the monthly budget: also goes to the Owner
select pg_temp.who('cc'); set role authenticated;
insert into v select 'r3', public.purchase_request_save(jsonb_build_object('supplier_id', pg_temp.g('sup'), 'category_id', 'packaging',
  'lines', jsonb_build_array(jsonb_build_object('item_id', pg_temp.g('lid'), 'qty', 30, 'unit_price', 150)))) ->> 'id';
select public.purchase_request_submit(pg_temp.g('r3')::uuid);
select pg_temp.ok((select over_budget from public.purchase_requests where id = pg_temp.g('r3')::uuid), 'a ₱4,500 request is flagged when only ₱3,000 is left');
reset role;
select pg_temp.who('bb'); set role authenticated;
select public.purchase_request_decide(pg_temp.g('r3')::uuid, true);
select pg_temp.ok(pg_temp.st('r3') = 'needs_owner', 'an over-budget request waits for the Owner even under ₱10,000');
select pg_temp.fails(format($q$select public.purchase_request_decide(%L, false)$q$, pg_temp.g('r3')), 'waits for the Owner', 'once it waits for the Owner, only the Owner decides');
reset role;
select pg_temp.who('aa'); set role authenticated;
select pg_temp.fails(format($q$select public.purchase_request_decide(%L, false, '  ')$q$, pg_temp.g('r3')), 'Say why', 'a rejection needs a reason');
select public.purchase_request_decide(pg_temp.g('r3')::uuid, false, 'Wait for next month');
select pg_temp.ok(pg_temp.st('r3') = 'rejected', 'the Owner rejects it with a reason');
select pg_temp.ok((select (budget ->> 'used')::numeric = 17000 from jsonb_array_elements(public.purchase_budget_status() -> 'categories') budget where budget ->> 'id' = 'packaging'), 'a rejected request stops counting against the budget');
reset role;

-- Nobody approves their own request
select pg_temp.who('ff'); set role authenticated;
insert into v select 'r4', public.purchase_request_save(jsonb_build_object('supplier_id', pg_temp.g('sup'), 'category_id', 'supplies',
  'lines', jsonb_build_array(jsonb_build_object('item_id', pg_temp.g('lid'), 'qty', 1, 'unit_price', 150)))) ->> 'id';
select public.purchase_request_submit(pg_temp.g('r4')::uuid);
select pg_temp.fails(format($q$select public.purchase_request_decide(%L, true)$q$, pg_temp.g('r4')), 'your own request', 'a manager who also buys can''t approve their own request');
select public.purchase_request_cancel(pg_temp.g('r4')::uuid, 'Not needed');
select pg_temp.ok(pg_temp.st('r4') = 'cancelled', 'they can cancel their own waiting request');
reset role;

-- Order and receive with a quality check
select pg_temp.who('cc'); set role authenticated;
select public.purchase_request_ordered(pg_temp.g('r1')::uuid);
select pg_temp.ok(pg_temp.st('r1') = 'ordered', 'the purchaser marks the approved request as ordered');
select pg_temp.fails(format($q$select public.purchase_request_ordered(%L)$q$, pg_temp.g('r3')), 'Only an approved', 'a rejected request can''t be ordered');
insert into v select 'l_cup', (l ->> 'id') from jsonb_array_elements(public.purchase_request_get(pg_temp.g('r1')::uuid) -> 'lines') l where l ->> 'item_id' = pg_temp.g('cup');
insert into v select 'l_lid', (l ->> 'id') from jsonb_array_elements(public.purchase_request_get(pg_temp.g('r1')::uuid) -> 'lines') l where l ->> 'item_id' = pg_temp.g('lid');
select pg_temp.fails(format($q$select public.purchase_request_receive(%L, jsonb_build_array(jsonb_build_object('id', %s, 'received_qty', 10, 'quality_ok', false)))$q$, pg_temp.g('r1'), pg_temp.g('l_cup')), 'Say what was wrong', 'a failed quality check needs a note');
select public.purchase_request_receive(pg_temp.g('r1')::uuid, jsonb_build_array(
  jsonb_build_object('id', pg_temp.g('l_cup')::int, 'received_qty', 8, 'quality_ok', true),
  jsonb_build_object('id', pg_temp.g('l_lid')::int, 'received_qty', 10, 'quality_ok', false, 'quality_note', 'Two sleeves crushed')));
select pg_temp.ok(pg_temp.st('r1') = 'partly_received', 'a short delivery leaves the request partly received');
select pg_temp.ok((select count(*) = 2 from public.supplier_issues where supplier_id = pg_temp.g('sup')::uuid)
  and (select count(*) = 1 from public.supplier_issues where kind = 'short' and note = 'Got 8 of 10'), 'the short delivery and the quality problem are recorded against the supplier');
select pg_temp.ok((select last_price = 350 from public.supplier_items where supplier_id = pg_temp.g('sup')::uuid and item_id = pg_temp.g('cup')::uuid), 'the supplier''s last price for cups is kept (₱350)');
select public.purchase_request_receive(pg_temp.g('r1')::uuid, jsonb_build_array(jsonb_build_object('id', pg_temp.g('l_cup')::int, 'received_qty', 10)));
select pg_temp.ok(pg_temp.st('r1') = 'received', 'the rest arrives and the request is received');
select pg_temp.fails(format($q$select public.purchase_request_cancel(%L)$q$, pg_temp.g('r1')), 'no longer be cancelled', 'a received request can''t be cancelled');
reset role;
select pg_temp.ok((select count(*) = 4 from public.purchase_requests where ref like 'PR-____-000_'), 'PR numbers run in order');
\echo PASSED
