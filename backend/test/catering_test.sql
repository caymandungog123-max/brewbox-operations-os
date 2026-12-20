-- Checks for 20261219_catering_billing.sql. Prints PASSED or the first FAIL.
\set QUIET on
insert into public.admins (user_id, name, role, perms) values
  ('00000000-0000-0000-0000-00000000000a', 'Owner', 'owner', '{}'),
  ('00000000-0000-0000-0000-00000000000b', 'Store staff', 'staff', '{store,customers}'),
  ('00000000-0000-0000-0000-00000000000c', 'Cashier', 'staff', '{payments}'),
  ('00000000-0000-0000-0000-00000000000d', 'Barista', 'staff', '{orders}');

create function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAIL: %', m; end if; end $$;
create function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, true); execute 'set local role authenticated'; end $$;

begin;
-- owner sets up the price book
insert into public.catering_prices (id, kind, name, unit, price, base_fee, min_pax, max_pax, extra_pax, hours, extra_hour, sort) values
  ('10000000-0000-0000-0000-000000000001', 'package', 'Classic coffee bar', 'per_pax', 120, 2000, 50, null, null, 3, 1500, 1),
  ('10000000-0000-0000-0000-000000000002', 'package', 'Party of 100', 'flat', 15000, 0, null, 100, 130, 4, null, 2);
insert into public.catering_prices (id, kind, name, unit, price, sort) values
  ('20000000-0000-0000-0000-000000000001', 'addon', 'Name on every cup', 'per_pax', 10, 1),
  ('20000000-0000-0000-0000-000000000002', 'addon', 'Extra barista', 'per_event', 1500, 2),
  ('20000000-0000-0000-0000-000000000003', 'addon', 'Hidden add-on', 'per_event', 999, 3);
update public.catering_prices set active = false where id = '20000000-0000-0000-0000-000000000003';
select pg_temp.ok((select count(*) from public.catering_prices) = 5, 'price rows saved');
commit;

-- 1) the price formula
do $$ declare q jsonb; begin
  q := public.catering_quote('10000000-0000-0000-0000-000000000001', 80, 3, '[]', null);
  perform pg_temp.ok((q->>'total')::int = 80 * 120 + 2000, 'per-guest package: 80 × ₱120 + ₱2,000 setup = ₱11,600, got ' || (q->>'total'));
  q := public.catering_quote('10000000-0000-0000-0000-000000000001', 80, 5, '[{"id":"20000000-0000-0000-0000-000000000001"},{"id":"20000000-0000-0000-0000-000000000002","qty":2}]', null);
  perform pg_temp.ok((q->>'total')::int = 9600 + 2000 + 2 * 1500 + 80 * 10 + 2 * 1500, 'extra hours + add-ons, got ' || (q->>'total'));
  perform pg_temp.ok(jsonb_array_length(q->'lines') = 5, 'five bill lines');
  q := public.catering_quote('10000000-0000-0000-0000-000000000001', 30, null, '[]', null);
  perform pg_temp.ok(q->'warnings' ? 'min_pax:50', 'below minimum guests is flagged');
  q := public.catering_quote('10000000-0000-0000-0000-000000000001', 80, null, '[{"id":"20000000-0000-0000-0000-000000000003"},{"id":"not-a-uuid"},{"id":"20000000-0000-0000-0000-000000000001"},{"id":"20000000-0000-0000-0000-000000000001"}]', null);
  perform pg_temp.ok((q->>'total')::int = 9600 + 2000 + 800, 'hidden, broken and repeated add-ons are ignored, got ' || (q->>'total'));
  -- budget: ₱20,000 on ₱120/guest + ₱2,000 → 150 guests
  q := public.catering_quote('10000000-0000-0000-0000-000000000001', 80, 3, '[]', 20000);
  perform pg_temp.ok((q->>'budget_pax')::int = 150 and (q->>'within_budget')::boolean, 'budget covers 150 guests, got ' || coalesce(q->>'budget_pax', 'null'));
  q := public.catering_quote('10000000-0000-0000-0000-000000000001', 200, 3, '[]', 20000);
  perform pg_temp.ok(not (q->>'within_budget')::boolean, '200 guests is over a ₱20,000 budget');
  -- flat: ₱15,000 for up to 100, ₱130 per extra guest
  q := public.catering_quote('10000000-0000-0000-0000-000000000002', 120, null, '[]', 18000);
  perform pg_temp.ok((q->>'total')::int = 15000 + 20 * 130, 'flat + 20 extra guests, got ' || (q->>'total'));
  perform pg_temp.ok((q->>'budget_pax')::int = 100 + 23, 'flat budget fit = 123, got ' || (q->>'budget_pax'));
  q := public.catering_quote('10000000-0000-0000-0000-000000000002', 60, null, '[]', 10000);
  perform pg_temp.ok((q->>'budget_pax')::int = 0, 'budget under the flat price fits nobody');
  q := public.catering_quote('10000000-0000-0000-0000-000000000002', 60, 6, '[]', null);
  perform pg_temp.ok(q->'warnings' ? 'max_hours:4', 'more hours than a package without extra-hour price is flagged');
  q := public.catering_quote('20000000-0000-0000-0000-000000000001', 60, null, '[]', null);
  perform pg_temp.ok(q->>'error' = 'no_package', 'an add-on is not a package');
end $$;

-- 2) who can read and change prices and payment settings
begin;
select pg_temp.as_user('');
set local role anon;
select pg_temp.ok((select count(*) from public.catering_prices) = 4, 'visitors see only active prices');
select pg_temp.ok((public.catering_quote('10000000-0000-0000-0000-000000000001', 60))->>'ok' = 'true', 'visitors can price an event');
rollback;
begin;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.ok((select count(*) from public.catering_prices) = 4, 'barista sees active prices only');
update public.catering_prices set price = 1 where kind = 'package';
reset role;
select pg_temp.ok((select min(price) from public.catering_prices where kind = 'package') = 120, 'barista cannot change prices');
rollback;
begin;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
update public.catering_prices set price = 125 where id = '10000000-0000-0000-0000-000000000001';
update public.catering_settings set note = 'Travel fee outside Jasaan';
reset role;
select pg_temp.ok((select price from public.catering_prices where id = '10000000-0000-0000-0000-000000000001') = 125, 'store staff can change prices');
rollback;
do $$ begin
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  begin
    update public.catering_settings set bank = '{"bank":"X","account_name":"Staff","account_no":"999"}';
    raise exception 'FAIL: store staff changed the bank account';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
begin;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
update public.catering_settings set bank = '{"bank":"BDO","account_name":"The Brew Box Coffee","account_no":"0012-3456-7890"}', pay_online = true, down_pct = 50;
commit;
reset role;
select pg_temp.ok((select bank->>'bank' from public.catering_settings) = 'BDO' and (select pay_online from public.catering_settings), 'owner sets bank + online payments');

-- 3) an inquiry, the chat and what staff may not touch
insert into public.catering_inquiries (ref, name, phone, event_type, event_date, venue, pax, consent_at, consent_version, package_id, budget, estimate_total)
  values ('CAT-261219-AAAA', 'Maria Santos', '09171234567', 'Wedding', current_date + 40, 'Jasaan Gym', 80, now(), 'x', '10000000-0000-0000-0000-000000000001', 20000, 11600);
do $$ declare t uuid; r jsonb; begin
  select access_token into t from public.catering_inquiries where ref = 'CAT-261219-AAAA';
  perform pg_temp.ok(t is not null, 'event link token made');
  r := public.catering_api(jsonb_build_object('action', 'view', 'ref', 'CAT-261219-AAAA', 'token', gen_random_uuid()));
  perform pg_temp.ok(r->>'error' = 'not_found', 'wrong token sees nothing');
  r := public.catering_api(jsonb_build_object('action', 'view', 'ref', 'cat-261219-aaaa', 'token', t));
  perform pg_temp.ok(r->>'ok' = 'true' and r->'bill' = 'null'::jsonb and (r->'event'->>'estimate_total')::int = 11600, 'customer sees the event, no bill yet');
  perform pg_temp.ok(not (r->'event') ? 'phone' and not (r->'event') ? 'staff_note', 'event page shows no phone or team notes');
  r := public.catering_api(jsonb_build_object('action', 'send', 'ref', 'CAT-261219-AAAA', 'token', t, 'body', 'Hi! Can we add oat milk?'));
  perform pg_temp.ok(r->>'ok' = 'true', 'customer sends a message');
  r := public.catering_api(jsonb_build_object('action', 'pay_start', 'ref', 'CAT-261219-AAAA', 'token', t, 'kind', 'down'));
  perform pg_temp.ok(r->>'error' = 'no_bill', 'no paying before a bill');
end $$;
begin;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into public.catering_messages (inquiry_id, sender, staff_id, body) select id, 'store', '00000000-0000-0000-0000-00000000000b', 'Yes, oat milk is ₱15 a cup.' from public.catering_inquiries where ref = 'CAT-261219-AAAA';
update public.catering_inquiries set paid_total = 999999, bill_total = 1, access_token = gen_random_uuid(), estimate_total = 1, staff_note = 'VIP' where ref = 'CAT-261219-AAAA';
commit;
reset role;
select pg_temp.ok((select paid_total = 0 and bill_total is null and estimate_total = 11600 and staff_note = 'VIP' from public.catering_inquiries where ref = 'CAT-261219-AAAA'), 'staff can add notes but not money, bill, estimate or link');
select pg_temp.ok((select count(*) from public.catering_messages) = 2 and (select last_msg_at is not null from public.catering_inquiries where ref = 'CAT-261219-AAAA'), 'two chat messages');
do $$ begin
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  begin
    insert into public.catering_messages (inquiry_id, sender, body) select id, 'customer', 'fake' from public.catering_inquiries limit 1;
    raise exception 'FAIL: staff wrote as the customer';
  exception when insufficient_privilege then null; end;
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
  perform pg_temp.ok((select count(*) from public.catering_messages) = 0, 'barista cannot read catering chat');
end $$;
reset role;
do $$ begin
  set local role anon;
  begin perform public.catering_api('{"action":"view"}'); raise exception 'FAIL: visitors can call catering_api'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 4) the bill
do $$ declare r jsonb; iid uuid; begin
  select id into iid from public.catering_inquiries where ref = 'CAT-261219-AAAA';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
  begin perform public.catering_send_bill(iid, 12000, 6000, current_date + 37); raise exception 'FAIL: barista sent a bill'; exception when insufficient_privilege then null; end;
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  r := public.catering_send_bill(iid, 12000, 13000, current_date + 37);
  perform pg_temp.ok(r->>'error' = 'bad_down', 'down payment above total refused');
  r := public.catering_send_bill(iid, 12000, 6000, current_date + 37, 'Includes oat milk for 20 cups');
  perform pg_temp.ok(r->>'ok' = 'true' and (r->>'bank')::boolean, 'bill sent with the owner''s bank details');
end $$;
reset role;
select pg_temp.ok((select status = 'quoted' and quote_amount = 12000 and bill_bank->>'account_no' = '0012-3456-7890' from public.catering_inquiries where ref = 'CAT-261219-AAAA'), 'bill saved, status quote sent');
select pg_temp.ok((select count(*) from public.catering_messages where sender = 'system' and body like 'Your bill is ready: total ₱12,000, down payment ₱6,000%') = 1, 'bill posted in the chat');

-- 5) paying: online (HitPay) down payment, a short payment, bank transfer, cash
do $$ declare t uuid; r jsonb; pr text; begin
  select access_token into t from public.catering_inquiries where ref = 'CAT-261219-AAAA';
  r := public.catering_api(jsonb_build_object('action', 'pay_start', 'ref', 'CAT-261219-AAAA', 'token', t, 'kind', 'partial', 'amount', 50));
  perform pg_temp.ok(r->>'error' = 'bad_amount', 'tiny partial refused');
  r := public.catering_api(jsonb_build_object('action', 'pay_start', 'ref', 'CAT-261219-AAAA', 'token', t, 'kind', 'partial', 'amount', 12001));
  perform pg_temp.ok(r->>'error' = 'over_balance', 'more than the balance refused');
  r := public.catering_api(jsonb_build_object('action', 'pay_start', 'ref', 'CAT-261219-AAAA', 'token', t, 'kind', 'down'));
  perform pg_temp.ok(r->>'ok' = 'true' and (r->>'amount')::int = 6000, 'down payment attempt of ₱6,000');
  pr := r->>'ref';
  r := public.catering_pay_result(jsonb_build_object('ref', pr, 'request_id', 'hp-1', 'status', 'paid', 'amount', 6000));
  perform pg_temp.ok(r->>'error' = 'mismatch', 'a result without our saved HitPay request is refused');
  r := public.catering_api(jsonb_build_object('action', 'pay_request', 'ref', 'CAT-261219-AAAA', 'token', t, 'pay_ref', pr, 'request_id', 'hp-1'));
  r := public.catering_api(jsonb_build_object('action', 'pay_request', 'ref', 'CAT-261219-AAAA', 'token', t, 'pay_ref', pr, 'request_id', 'hp-evil'));
  perform pg_temp.ok((select hitpay_request_id from public.catering_payments where ref = pr) = 'hp-1', 'request id saved once only');
  r := public.catering_pay_result(jsonb_build_object('ref', pr, 'request_id', 'hp-1', 'status', 'paid', 'amount', 5000));
  perform pg_temp.ok((select status from public.catering_payments where ref = pr) = 'pending', 'short HitPay amount is not paid');
  r := public.catering_pay_result(jsonb_build_object('ref', pr, 'request_id', 'hp-1', 'status', 'paid', 'amount', 6000, 'payment_id', 'pay-1', 'paid_with', 'gcash'));
  perform pg_temp.ok(r->>'status' = 'paid', 'HitPay-confirmed payment is paid');
  r := public.catering_pay_result(jsonb_build_object('ref', pr, 'request_id', 'hp-1', 'status', 'paid', 'amount', 6000));
  perform pg_temp.ok((select paid_total from public.catering_inquiries where ref = 'CAT-261219-AAAA') = 6000, 'paid once even if HitPay calls twice');
  perform pg_temp.ok((select status from public.catering_inquiries where ref = 'CAT-261219-AAAA') = 'confirmed', 'first payment confirms the event');
  r := public.catering_api(jsonb_build_object('action', 'pay_start', 'ref', 'CAT-261219-AAAA', 'token', t, 'kind', 'down'));
  perform pg_temp.ok(r->>'error' = 'down_done', 'down payment already done');
  -- a replaced attempt: the older pending one is cancelled
  r := public.catering_api(jsonb_build_object('action', 'pay_start', 'ref', 'CAT-261219-AAAA', 'token', t, 'kind', 'partial', 'amount', 1000));
  pr := r->>'ref';
  r := public.catering_api(jsonb_build_object('action', 'pay_start', 'ref', 'CAT-261219-AAAA', 'token', t, 'kind', 'balance'));
  perform pg_temp.ok((r->>'amount')::int = 6000 and (select status from public.catering_payments where ref = pr) = 'cancelled', 'balance ₱6,000; older attempt closed');
  -- bank transfer reported by the customer
  r := public.catering_api(jsonb_build_object('action', 'bank_sent', 'ref', 'CAT-261219-AAAA', 'token', t, 'amount', 2000, 'bank_ref', 'BDO 778812'));
  perform pg_temp.ok(r->>'ok' = 'true', 'customer reports a bank transfer');
  perform pg_temp.ok((select paid_total from public.catering_inquiries where ref = 'CAT-261219-AAAA') = 6000, 'reported transfer not counted until confirmed');
  r := public.catering_api(jsonb_build_object('action', 'view', 'ref', 'CAT-261219-AAAA', 'token', t, 'read', true));
  perform pg_temp.ok((r->'bill'->>'balance')::int = 6000 and (r->'bill'->>'down_left')::int = 0, 'page shows balance ₱6,000');
  perform pg_temp.ok((select count(*) from public.catering_messages where sender <> 'customer' and read_by_customer_at is null) = 0, 'customer read marks messages');
end $$;
do $$ declare pid uuid; r jsonb; iid uuid; begin
  select id into pid from public.catering_payments where method = 'bank' and status = 'to_confirm';
  select id into iid from public.catering_inquiries where ref = 'CAT-261219-AAAA';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  begin perform public.catering_payment_staff(jsonb_build_object('action', 'confirm', 'payment_id', pid)); raise exception 'FAIL: store staff confirmed money'; exception when insufficient_privilege then null; end;
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
  r := public.catering_payment_staff(jsonb_build_object('action', 'confirm', 'payment_id', pid));
  perform pg_temp.ok(r->>'ok' = 'true', 'cashier confirms the transfer');
  r := public.catering_payment_staff(jsonb_build_object('action', 'confirm', 'payment_id', pid));
  perform pg_temp.ok(r->>'error' = 'not_pending', 'cannot confirm twice');
  r := public.catering_payment_staff(jsonb_build_object('action', 'record', 'inquiry_id', iid, 'amount', 4000, 'method', 'cash', 'note', 'Paid at the counter'));
  perform pg_temp.ok(r->>'ok' = 'true', 'cashier records cash');
end $$;
reset role;
select pg_temp.ok((select paid_total from public.catering_inquiries where ref = 'CAT-261219-AAAA') = 12000, 'fully paid ₱12,000');
do $$ declare t uuid; r jsonb; begin
  select access_token into t from public.catering_inquiries where ref = 'CAT-261219-AAAA';
  r := public.catering_api(jsonb_build_object('action', 'pay_start', 'ref', 'CAT-261219-AAAA', 'token', t, 'kind', 'balance'));
  perform pg_temp.ok(r->>'error' = 'fully_paid', 'nothing left to pay');
  r := public.catering_api(jsonb_build_object('action', 'view', 'ref', 'CAT-261219-AAAA', 'token', t));
  perform pg_temp.ok((r->'bill'->>'balance')::int = 0 and jsonb_array_length(r->'payments') = 3, 'page lists the three payments');
end $$;
select pg_temp.ok((select count(*) from public.catering_messages where sender = 'system' and body like 'Payment received%') = 3, 'each payment posted in the chat');
do $$ declare iid uuid; r jsonb; begin
  select id into iid from public.catering_inquiries where ref = 'CAT-261219-AAAA';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  r := public.catering_send_bill(iid, 11000, 5000, null);
  perform pg_temp.ok(r->>'error' = 'below_paid', 'bill cannot go below what was paid');
end $$;
reset role;

-- 6) online payments off, test payments, closed events
update public.catering_settings set pay_online = false;
insert into public.catering_inquiries (ref, name, phone, event_type, event_date, venue, pax, consent_at, consent_version)
  values ('CAT-261219-BBBB', 'Jun Reyes', '09181234567', 'Birthday', current_date + 20, 'Villanueva', 60, now(), 'x');
do $$ declare t uuid; r jsonb; iid uuid; pr text; begin
  select id, access_token into iid, t from public.catering_inquiries where ref = 'CAT-261219-BBBB';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
  r := public.catering_send_bill(iid, 9000, 0, null);
  reset role;
  r := public.catering_api(jsonb_build_object('action', 'view', 'ref', 'CAT-261219-BBBB', 'token', t));
  perform pg_temp.ok(not (r->>'can_pay_online')::boolean, 'online pay hidden when switched off');
  r := public.catering_api(jsonb_build_object('action', 'pay_start', 'ref', 'CAT-261219-BBBB', 'token', t, 'kind', 'balance'));
  perform pg_temp.ok(r->>'error' = 'pay_off', 'online pay refused when switched off');
  r := public.catering_api(jsonb_build_object('action', 'pay_start', 'ref', 'CAT-261219-BBBB', 'token', t, 'kind', 'balance', 'test', true));
  pr := r->>'ref';
  perform public.catering_api(jsonb_build_object('action', 'pay_request', 'ref', 'CAT-261219-BBBB', 'token', t, 'pay_ref', pr, 'request_id', 'hp-test'));
  perform public.catering_pay_result(jsonb_build_object('ref', pr, 'request_id', 'hp-test', 'status', 'paid', 'amount', 9000));
  perform pg_temp.ok((select paid_total = 0 and status = 'quoted' from public.catering_inquiries where id = iid), 'a TEST payment is never counted as money');
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  update public.catering_inquiries set status = 'cancelled' where id = iid;
  reset role;
  r := public.catering_api(jsonb_build_object('action', 'pay_start', 'ref', 'CAT-261219-BBBB', 'token', t, 'kind', 'balance', 'test', true));
  perform pg_temp.ok(r->>'error' = 'closed', 'no paying on a cancelled event');
end $$;

select 'PASSED catering billing checks';
do $$ begin
  set local role anon;
  perform pg_temp.ok((select headline from public.catering_settings) is not null, 'visitors read the page text');
  begin perform (select bank from public.catering_settings); raise exception 'FAIL: visitors can read the bank account'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'PASSED visitor column check';
