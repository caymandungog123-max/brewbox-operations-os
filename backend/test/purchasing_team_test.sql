-- Purchasing team and owner-step delegation. Run by run_purchasing_team.sh, after purchasing_test.sql left its people
-- (aa Owner, bb Ops Manager approver, cc / ee purchasers, dd cashier, ff manager who buys and approves) and requests.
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
create temp table v (k text primary key, val text); grant all on v to authenticated;
create or replace function pg_temp.g(k text) returns text language sql as $$ select val from v where v.k = g.k $$;
create or replace function pg_temp.st(k text) returns text language sql security definer as $$ select status from public.purchase_requests where id = (select val from v where v.k = st.k)::uuid $$;
create or replace function pg_temp.newreq(p_k text, amount numeric) returns void language plpgsql as $$
declare r jsonb; it uuid; s uuid;
begin
  select id into it from public.purchase_items order by created_at limit 1;
  select id into s from public.suppliers order by created_at limit 1;
  r := public.purchase_request_save(jsonb_build_object('supplier_id', s, 'category_id', 'packaging', 'lines', jsonb_build_array(jsonb_build_object('item_id', it, 'qty', 1, 'unit_price', amount))));
  perform public.purchase_request_submit((r ->> 'id')::uuid);
  insert into v values (p_k, r ->> 'id') on conflict (k) do update set val = excluded.val;
end $$;
reset role;

select pg_temp.ok((select count(*) = 0 from public.purchase_delegates) and not exists (select 1 from public.admins where 'purchase_team' = any (perms)),
  'at the start nobody is team lead and nobody gives the Owner''s approval');
select pg_temp.fails($q$insert into public.admins (user_id, email, role, perms) values (gen_random_uuid(), 'x2@test', 'custom', '{everything}')$q$, 'admins_perms_check', 'an unknown area is still refused');
insert into public.admins (user_id, email, name, role, perms) values ('00000000-0000-0000-0000-000000000011', 'lead@test', 'Lead', 'purchaser', '{purchase_team}');
select pg_temp.ok(true, 'the new area purchase_team is accepted');

-- The team lead sees the purchasing data, read only
select pg_temp.who('11'); set role authenticated;
select pg_temp.ok((select count(*) > 0 from public.purchase_requests) and (select count(*) > 0 from public.suppliers), 'a team lead (no Buy, no Approve) can see requests and suppliers');
select pg_temp.fails($q$select public.purchase_request_save('{"category_id":"packaging","lines":[{"item_id":"00000000-0000-0000-0000-000000000000","qty":1}]}'::jsonb)$q$, 'forbidden', 'a team lead without Buy can''t make requests');
select pg_temp.fails($q$select public.purchase_delegate_set('00000000-0000-0000-0000-0000000000bb', current_date + 3)$q$, 'Only the Owner', 'a team lead can''t hand over the Owner''s approval');
select pg_temp.fails($q$insert into public.purchase_delegates (user_id, until) values ('00000000-0000-0000-0000-000000000011', current_date + 3)$q$, null, 'nobody but the Owner writes the delegate list directly');
reset role;

-- Delegation rules (Owner)
select pg_temp.who('cc'); set role authenticated;
select pg_temp.fails($q$select public.purchase_delegate_set('00000000-0000-0000-0000-0000000000bb', current_date + 3)$q$, 'Only the Owner', 'a purchaser can''t hand over the Owner''s approval');
select pg_temp.who('aa'); set role authenticated;
select pg_temp.fails($q$select public.purchase_delegate_set('00000000-0000-0000-0000-0000000000cc', current_date + 3)$q$, 'Give this person Approve first', 'only an approver can get the Owner''s step');
select pg_temp.fails($q$select public.purchase_delegate_set('00000000-0000-0000-0000-0000000000bb', current_date - 1)$q$, 'today or a later date', 'a date in the past is refused');
select pg_temp.fails($q$select public.purchase_delegate_set('00000000-0000-0000-0000-0000000000bb', current_date + 61)$q$, 'at most 60 days', 'more than 60 days is refused');
select pg_temp.fails($q$select public.purchase_delegate_set('00000000-0000-0000-0000-0000000000aa', current_date + 3)$q$, 'already approves', 'the Owner can''t delegate to themselves');
reset role;

-- Before any delegation: a big request still waits for the Owner (same as before)
select pg_temp.who('cc'); set role authenticated;
select pg_temp.newreq('big1', 20000);
select pg_temp.who('bb'); set role authenticated;
select public.purchase_request_decide(pg_temp.g('big1')::uuid, true);
select pg_temp.ok(pg_temp.st('big1') = 'needs_owner', 'without a handover the manager''s approval still sends a big request to the Owner');
select pg_temp.fails(format($q$select public.purchase_request_decide(%L, true)$q$, pg_temp.g('big1')), 'waits for the Owner', 'and the manager can''t give the Owner''s step');

-- Owner hands over to bb for 7 days
select pg_temp.who('aa'); set role authenticated;
select pg_temp.ok((public.purchase_delegate_set('00000000-0000-0000-0000-0000000000bb', ((now() at time zone 'Asia/Manila')::date + 7), 'Owner on leave') ->> 'ok')::boolean, 'the Owner hands over the Owner''s approval to the Ops Manager for 7 days');
select pg_temp.who('bb'); set role authenticated;
select pg_temp.ok(private.acts_for_owner(), 'the Ops Manager now acts for the Owner');
select public.purchase_request_decide(pg_temp.g('big1')::uuid, true, 'for Cayman');
select pg_temp.ok(pg_temp.st('big1') = 'approved', 'the delegate approves a request that waited for the Owner');
select pg_temp.ok((select action = 'approved for the owner (delegated)' from public.purchase_events where request_id = pg_temp.g('big1')::uuid order by id desc limit 1), 'the history says it was approved for the Owner');
select pg_temp.who('cc'); set role authenticated;
select pg_temp.newreq('big2', 15000);
select pg_temp.who('bb'); set role authenticated;
select public.purchase_request_decide(pg_temp.g('big2')::uuid, true);
select pg_temp.ok(pg_temp.st('big2') = 'approved' and (select manager_by = owner_by from public.purchase_requests where id = pg_temp.g('big2')::uuid), 'a big request goes straight to approved when the delegate approves it (both steps by them)');
reset role;
update public.admins set perms = perms || '{purchasing}' where user_id = '00000000-0000-0000-0000-0000000000bb';
select pg_temp.who('bb'); set role authenticated;
select pg_temp.newreq('own', 12000);
select pg_temp.who('ff'); set role authenticated;
select public.purchase_request_decide(pg_temp.g('own')::uuid, true);
select pg_temp.ok(pg_temp.st('own') = 'needs_owner', 'another approver (not the delegate) still sends it to the Owner');
select pg_temp.who('bb'); set role authenticated;
select pg_temp.fails(format($q$select public.purchase_request_decide(%L, true)$q$, pg_temp.g('own')), 'your own request', 'the delegate can''t approve their own request');
select pg_temp.who('cc'); set role authenticated;
select pg_temp.newreq('rej', 30000);
select pg_temp.who('bb'); set role authenticated;
select public.purchase_request_decide(pg_temp.g('rej')::uuid, false, 'Too much');
select pg_temp.ok(pg_temp.st('rej') = 'rejected' and (select action = 'rejected for the owner' from public.purchase_events where request_id = pg_temp.g('rej')::uuid order by id desc limit 1), 'the delegate can reject for the Owner too, with a reason');

-- The handover ends: by date, by losing Approve, by being switched off, or by the Owner
reset role;
update public.purchase_delegates set until = (now() at time zone 'Asia/Manila')::date - 1 where user_id = '00000000-0000-0000-0000-0000000000bb';
select pg_temp.who('bb'); set role authenticated;
select pg_temp.ok(not private.acts_for_owner(), 'after the last day the handover stops by itself');
reset role;
update public.purchase_delegates set until = (now() at time zone 'Asia/Manila')::date + 2 where user_id = '00000000-0000-0000-0000-0000000000bb';
update public.admins set perms = array_remove(perms, 'purchase_approve') where user_id = '00000000-0000-0000-0000-0000000000bb';
select pg_temp.who('bb'); set role authenticated;
select pg_temp.ok(not private.acts_for_owner(), 'without Approve the handover does nothing');
reset role;
update public.admins set perms = perms || '{purchase_approve}', active = false where user_id = '00000000-0000-0000-0000-0000000000bb';
select pg_temp.who('bb'); set role authenticated;
select pg_temp.ok(not private.acts_for_owner(), 'a switched-off login can''t act for the Owner');
reset role;
update public.admins set active = true where user_id = '00000000-0000-0000-0000-0000000000bb';
select pg_temp.who('aa'); set role authenticated;
select pg_temp.ok((public.purchase_delegate_set('00000000-0000-0000-0000-0000000000bb', null) ->> 'ended')::boolean, 'the Owner ends the handover');
select pg_temp.who('cc'); set role authenticated;
select pg_temp.newreq('big3', 25000);
select pg_temp.who('bb'); set role authenticated;
select public.purchase_request_decide(pg_temp.g('big3')::uuid, true);
select pg_temp.ok(pg_temp.st('big3') = 'needs_owner', 'after it ends, big requests wait for the Owner again');
select pg_temp.who('aa'); set role authenticated;
select public.purchase_request_decide(pg_temp.g('big3')::uuid, true);
select pg_temp.ok(pg_temp.st('big3') = 'approved', 'and the Owner approves as before');
select 'PASSED';
