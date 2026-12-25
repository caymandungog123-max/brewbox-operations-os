-- Commissary low stock -> Purchasing. Run after stub_purchasing.sql + 20261212_purchasing.sql + 20261224_purchase_low_stock.sql (twice).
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
create or replace function pg_temp.need(n int) returns text language sql security definer as $$ select status from public.purchase_needs where id = ('00000000-0000-0000-0000-00000000000' || n)::uuid $$;
insert into public.admins (user_id, email, name, role, perms) values
  ('00000000-0000-0000-0000-0000000000aa', 'owner@test', 'Owner', 'owner', '{}'),
  ('00000000-0000-0000-0000-0000000000cc', 'buyer@test', 'Buyer', 'purchaser', '{purchasing}'),
  ('00000000-0000-0000-0000-0000000000dd', 'cashier@test', 'Cashier', 'cashier', '{orders}');
insert into public.suppliers (name) values ('beanworks coffee co.');
insert into public.purchase_items (code, name, unit, quality_standard) values ('B02', 'Old name', 'pc', 'Sealed bottle');

create temp table pay (j jsonb); grant all on pay to service_role;
insert into pay values ('{"items":[
 {"erp_id":"rm_b02","sku":"b02","name":"Salted Caramel Syrup (750ml)","brand":"House","category":"Bar - Syrups","unit":"g","supplier":{"erp_id":"sup_03","name":"Beanworks Coffee Co.","phone":"0917"},"location":"BAR","location_color":"#7b3f00","qr":"BBI|B02","on_hand":0,"min":250,"reorder":500,"standard":1037,"order_qty":1037,"unit_cost":0.255,"status":"critical","notes":""},
 {"erp_id":"rm_b46","sku":"B46","name":"Hot Cup Lids","category":"Packaging","unit":"pack","supplier":{"erp_id":"sup_04","name":"PackRight","terms":"COD"},"location":"UTILITY","location_color":"red","qr":"BBI|B46","on_hand":2,"min":1,"reorder":2,"standard":8,"order_qty":6,"unit_cost":34.87,"status":"low"},
 {"erp_id":"rm_dup","sku":"B46","name":"Lids copy","category":"Packaging","unit":"pack","supplier":null,"on_hand":9,"min":1,"reorder":2,"standard":8,"order_qty":0,"unit_cost":1,"status":"ok"}]}');
set role service_role;
select pg_temp.ok((public.purchase_erp_sync((select j from pay)) ->> 'saved')::int = 3 and (public.purchase_erp_sync((select j from pay)) ->> 'saved')::int = 3, 'the ERP sends three items, twice');
reset role;
select pg_temp.ok((select count(*) = 3 from public.purchase_items) and (select count(*) = 3 from public.purchase_stock) and (select count(*) = 2 from public.suppliers), 'nothing doubles; the supplier is matched by name');
select pg_temp.ok((select name = 'Salted Caramel Syrup (750ml)' and unit = 'g' and quality_standard = 'Sealed bottle' from public.purchase_items where code = 'B02'), 'an item with the same code is linked, and the purchaser''s quality standard stays');
select pg_temp.ok((select code is null and category_id = 'packaging' and kind = 'packaging' from public.purchase_items where name = 'Lids copy'), 'a code used twice does not stop the sync');
select pg_temp.ok((select location_color is null and location = 'UTILITY' from public.purchase_stock where erp_id = 'rm_b46'), 'a bad colour is dropped, the location stays');
select pg_temp.ok((select count(*) = 2 from public.supplier_items), 'items are listed under their supplier');

set role service_role;
select pg_temp.ok(public.purchase_erp_photo('rm_b02', 'items/erp-a-1.jpg') is null and public.purchase_erp_photo('rm_b02', 'items/erp-a-2.jpg') = 'items/erp-a-1.jpg', 'the Commissary photo is set, then replaced');
reset role;
update public.purchase_items set photo_path = 'items/mine.jpg' where code = 'B02';
set role service_role;
select pg_temp.ok(public.purchase_erp_photo('rm_b02', 'items/erp-a-3.jpg') = 'items/erp-a-3.jpg', 'the purchaser''s own photo is kept');
create temp table s1 as select public.purchase_erp_send('{"sends":[
 {"id":"00000000-0000-0000-0000-000000000001","erp_id":"rm_b02","level":"critical","on_hand":0,"standard":1037,"order_qty":1037,"unit":"g","location":"BAR","unit_cost":0.255,"by":"John","at":"2026-12-23T12:00:00Z"},
 {"id":"00000000-0000-0000-0000-000000000002","erp_id":"rm_b46","level":"low","on_hand":2,"standard":8,"order_qty":6,"unit":"pack","unit_cost":34.87,"by":"John","at":"2026-12-23T12:00:00Z"},
 {"id":"00000000-0000-0000-0000-000000000003","erp_id":"rm_b02","level":"critical","on_hand":0,"standard":1037,"order_qty":1037,"unit":"g","by":"Ana","at":"2026-12-23T12:01:00Z"},
 {"id":"00000000-0000-0000-0000-000000000004","erp_id":"nope","level":"low","on_hand":0,"standard":1,"order_qty":1,"unit":"g","by":"Ana","at":"2026-12-23T12:01:00Z"}]}') r;
select pg_temp.ok((select r -> 0 ->> 'result' = 'ok' and r -> 1 ->> 'result' = 'ok' and r -> 2 ->> 'result' = 'already_open' and r -> 3 ->> 'result' = 'unknown_item' from s1), 'two items are sent; a second send of the same item is not doubled');
select pg_temp.ok(public.purchase_erp_send('{"sends":[{"id":"00000000-0000-0000-0000-000000000001","erp_id":"rm_b02","level":"critical","on_hand":0,"standard":1037,"order_qty":1037,"unit":"g","by":"John","at":"2026-12-23T12:00:00Z"}]}') -> 0 ->> 'result' = 'ok', 'a retry of the same send is accepted once');
reset role;

-- Who sees and does what
select pg_temp.who('dd'); set role authenticated;
select pg_temp.ok((select count(*) = 0 from public.purchase_needs) and (select count(*) = 0 from public.purchase_stock), 'a cashier sees none of it');
select pg_temp.fails($q$select public.purchase_need_dismiss('00000000-0000-0000-0000-000000000001', 'x')$q$, 'forbidden', 'a cashier can''t close a sent item');
reset role; set role anon;
select pg_temp.fails($q$select 1 from public.purchase_needs$q$, 'permission denied', 'the public can''t read sent items');
reset role;
select pg_temp.who('cc'); set role authenticated;
select pg_temp.ok((select count(*) = 2 from public.purchase_needs) and (select count(*) = 3 from public.purchase_stock), 'the purchaser sees sent items and all raw materials');
select pg_temp.fails($q$select public.purchase_erp_sync('{}')$q$, 'permission denied', 'only the ERP can write stock');
select pg_temp.fails($q$update public.purchase_needs set status = 'received'$q$, 'permission denied', 'nobody edits a sent item directly');

-- The sent item follows its request
create temp table rq (k text, id uuid); grant all on rq to service_role;
insert into rq select 'a', (public.purchase_request_save(jsonb_build_object('category_id', 'syrups', 'supplier_id', (select id from public.suppliers where erp_id = 'sup_03'),
  'lines', jsonb_build_array(jsonb_build_object('item_id', (select id from public.purchase_items where code = 'B02'), 'qty', 1037, 'unit_price', 0.255)))) ->> 'id')::uuid;
select pg_temp.ok(pg_temp.need(1) = 'requested' and pg_temp.need(2) = 'open', 'put on a request, the item shows as requested');
select pg_temp.ok((select total = 264.44 from public.purchase_requests), 'a ₱0.255 price is not rounded to ₱0.26 (264.44)');
select public.purchase_request_save((select jsonb_build_object('id', id, 'category_id', 'syrups', 'supplier_id', (select id from public.suppliers where erp_id = 'sup_03'),
  'lines', jsonb_build_array(jsonb_build_object('item_id', (select id from public.purchase_items where code = 'B02'), 'qty', 1000, 'unit_price', 0.25))) from rq));
select pg_temp.ok(pg_temp.need(1) = 'requested', 'editing the draft keeps the link');
select pg_temp.fails($q$select public.purchase_need_dismiss('00000000-0000-0000-0000-000000000001', 'no')$q$, 'already on a request', 'an item on a request can''t be closed by hand');
select public.purchase_request_cancel(id) from rq;
select pg_temp.ok(pg_temp.need(1) = 'open', 'a cancelled request puts the item back on the list');
insert into rq select 'b', (public.purchase_request_save(jsonb_build_object('category_id', 'syrups', 'supplier_id', (select id from public.suppliers where erp_id = 'sup_03'),
  'lines', jsonb_build_array(jsonb_build_object('item_id', (select id from public.purchase_items where code = 'B02'), 'qty', 1037, 'unit_price', 0.255)))) ->> 'id')::uuid;
select public.purchase_request_submit(id) from rq where k = 'b';
reset role; select pg_temp.who('aa'); set role authenticated;
select public.purchase_request_decide(id, true) from rq where k = 'b';
reset role; select pg_temp.who('cc'); set role authenticated;
select public.purchase_request_ordered(id) from rq where k = 'b';
select pg_temp.ok(pg_temp.need(1) = 'ordered', 'ordered on the request, ordered on the item');
select public.purchase_request_receive(id, (select jsonb_agg(jsonb_build_object('id', l ->> 'id')) from jsonb_array_elements(public.purchase_request_get(id) -> 'lines') l)) from rq where k = 'b';
select pg_temp.ok(pg_temp.need(1) = 'received', 'received on the request, received on the item');
select pg_temp.fails($q$select public.purchase_need_dismiss('00000000-0000-0000-0000-000000000002', ' ')$q$, 'Say why', 'closing without buying needs a reason');
select public.purchase_need_dismiss('00000000-0000-0000-0000-000000000002', 'Still have 3 at the store');
reset role; set role service_role;
select pg_temp.ok((select count(*) = 2 and bool_or(x ->> 'note' = 'Still have 3 at the store') and bool_or(x ->> 'ref' like 'PR-%') from jsonb_array_elements(public.purchase_erp_status(array['00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002']::uuid[])) x), 'the ERP reads the status, the PR number and the reason back');
select pg_temp.ok(public.purchase_erp_send('{"sends":[{"id":"00000000-0000-0000-0000-000000000005","erp_id":"rm_b02","level":"low","on_hand":400,"standard":1037,"order_qty":637,"unit":"g","by":"John","at":"2026-12-24T12:00:00Z"}]}') -> 0 ->> 'result' = 'ok', 'after it is received, the item can be sent again');
select public.purchase_erp_sync('{"gone":["rm_dup"]}');
select pg_temp.ok((select not active from public.purchase_stock where erp_id = 'rm_dup'), 'an item deleted in the Commissary leaves the raw materials list');
\echo PASSED
