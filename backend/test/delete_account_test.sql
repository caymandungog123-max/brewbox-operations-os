-- Checks for public.member_delete_account (run by run_delete_account.sh). Each check prints "ok ..." or stops.
\set ON_ERROR_STOP 1
do $$
declare a uuid; b uuid; fam uuid; ta uuid; tb uuid; tf uuid; r jsonb; o1 uuid; n int; c public.customers;
begin
  -- A: full member with history; B: someone else who must not be touched
  insert into public.customers (name, phone, email, birthday, points, tier) values ('Ana Cruz', '09171112222', 'ana@example.com', '1990-05-01', 340, 'gold') returning id, member_token into a, ta;
  insert into public.customers (name, phone) values ('Ben Reyes', '09173334444') returning id, member_token into b, tb;
  insert into public.customer_family (customer_id, name, token) values (a, 'Lito', gen_random_uuid()) returning id, token into fam, tf;
  insert into public.points_ledger (customer_id, delta, reason) values (a, 340, 'Order');
  insert into public.tier_log (customer_id, new_tier) values (a, 'gold');
  insert into public.store_visits (customer_id, amount, payment_method) values (a, 250, 'cash');
  insert into public.member_passkeys values ('pk1', a, null, 'key');
  insert into public.signin_codes (customer_id, code_hash, expires_at) values (a, 'h', now());
  insert into public.member_otps (customer_id, channel, purpose, target, code_hash) values (a, 'sms', 'verify', '09171112222', 'h');
  insert into public.wallet_pins values (a, 'h');
  insert into public.orders (ref, customer_name, phone, customer_id, status, delivery_address, drop_lat, drop_lng, notes, paid_at)
    values ('TBB-1001', 'Ana Cruz', '09171112222', a, 'completed', 'Purok 3, Jasaan', 8.65, 124.75, 'Call Ana at gate', now() - interval '5 days') returning id into o1;
  insert into public.orders (ref, customer_name, phone, customer_id, status, created_at) values ('TBB-1000', 'Ana Cruz', '09171112222', a, 'new', now() - interval '9 days');  -- stale, not blocking
  insert into public.orders (ref, customer_name, phone, customer_id, status) values ('TBB-2000', 'Ben Reyes', '09173334444', b, 'completed');
  insert into public.push_subscriptions (order_id, endpoint) values (o1, 'https://push.example/1');
  insert into public.wallet_topups (ref, customer_id, amount, status, paid_at) values ('TU-1', a, 300, 'paid', now());
  insert into public.wallet_ledger (customer_id, kind, amount, balance_after, note) values (a, 'topup', 300, 300, 'Top-up'), (a, 'spend', -300, 0, 'Order TBB-1001');
  insert into public.wallet_requests (customer_id, status) values (a, 'answered');
  insert into public.support_requests (customer_id, name, phone, topic, message, status) values (a, 'Ana Cruz', '09171112222', 'order', 'My address is Purok 3', 'done');
  insert into public.support_calls (customer_id, name, phone) values (a, 'Ana Cruz', '09171112222');
  insert into public.sms_log (customer_id, phone, kind, message, status, cost_centavos, sent_at) values (a, '09171112222', 'otp', 'Your code 1234', 'sent', 56, now());
  insert into public.sms_log (customer_id, phone, kind, message) values (a, '09171112222', 'promo', 'Promo waiting');
  insert into public.catering_inquiries (ref, customer_id, name, phone, status) values ('CAT-1', a, 'Ana Cruz', '09171112222', 'completed');
  insert into public.pos_customers (phone, name, customer_id) values ('09171112222', 'Ana C', a);

  -- bad or missing token
  r := public.member_delete_account(jsonb_build_object('token', 'nope'));
  assert r->>'error' = 'not_found', 'bad token ' || r; raise notice 'ok bad token refused';
  r := public.member_delete_account(jsonb_build_object('token', gen_random_uuid(), 'confirm', 'DELETE'));
  assert r->>'error' = 'not_found', 'unknown token ' || r; raise notice 'ok unknown token refused';

  -- must type DELETE
  r := public.member_delete_account(jsonb_build_object('token', ta));
  assert r->>'error' = 'confirm_delete', 'no confirm ' || r;
  r := public.member_delete_account(jsonb_build_object('token', ta, 'confirm', 'delete'));
  assert r->>'error' = 'confirm_delete', 'lower confirm ' || r;   -- the function wants DELETE exactly; the edge function upper-cases
  raise notice 'ok needs the word DELETE';

  -- wallet balance blocks, nothing changes
  update public.customers set wallet_balance = 150 where id = a;
  r := public.member_delete_account(jsonb_build_object('token', ta, 'confirm', 'DELETE'));
  assert r->>'error' = 'wallet_balance' and (r->>'balance')::int = 150, 'wallet ' || r;
  assert exists (select 1 from public.customers where id = a and name = 'Ana Cruz'), 'changed on wallet block';
  update public.customers set wallet_balance = 0 where id = a;
  raise notice 'ok wallet balance blocks, no change';

  -- open order blocks
  insert into public.orders (ref, customer_name, phone, customer_id, status) values ('TBB-1002', 'Ana Cruz', '09171112222', a, 'preparing');
  r := public.member_delete_account(jsonb_build_object('token', ta, 'confirm', 'DELETE'));
  assert r->>'error' = 'open_order', 'open order ' || r;
  update public.orders set status = 'completed' where ref = 'TBB-1002';
  raise notice 'ok order in progress blocks';

  -- waiting top-up, open wallet request, open catering block
  insert into public.wallet_topups (ref, customer_id, amount, status) values ('TU-2', a, 100, 'held');
  r := public.member_delete_account(jsonb_build_object('token', ta, 'confirm', 'DELETE'));
  assert r->>'error' = 'open_topup', 'topup ' || r;
  update public.wallet_topups set status = 'rejected' where ref = 'TU-2';
  insert into public.wallet_topups (ref, customer_id, amount, status, created_at) values ('TU-3', a, 100, 'pending', now() - interval '3 days'); -- old pending: not blocking
  insert into public.wallet_requests (customer_id, status) values (a, 'open');
  r := public.member_delete_account(jsonb_build_object('token', ta, 'confirm', 'DELETE'));
  assert r->>'error' = 'open_wallet_request', 'wreq ' || r;
  update public.wallet_requests set status = 'answered' where customer_id = a;
  insert into public.catering_inquiries (ref, customer_id, name, phone, status) values ('CAT-2', a, 'Ana Cruz', '09171112222', 'quoted');
  r := public.member_delete_account(jsonb_build_object('token', ta, 'confirm', 'DELETE'));
  assert r->>'error' = 'open_catering', 'catering ' || r;
  update public.catering_inquiries set status = 'cancelled' where ref = 'CAT-2';
  raise notice 'ok waiting top-up, open wallet request and open catering block';

  -- family member leaves the card only
  r := public.member_delete_account(jsonb_build_object('token', tf));
  assert (r->>'left_card')::boolean and not exists (select 1 from public.customer_family where id = fam), 'family ' || r;
  assert exists (select 1 from public.customers where id = a), 'holder gone when family left';
  insert into public.customer_family (customer_id, name, token) values (a, 'Lito', gen_random_uuid());
  raise notice 'ok family member only leaves the card';

  -- wallet lines still locked outside a delete
  begin
    update public.wallet_ledger set customer_id = null where customer_id = a;
    raise exception 'lock let an update through';
  exception when raise_exception then
    if sqlerrm = 'lock let an update through' then raise; end if;
  end;
  perform set_config('tbb.account_delete', b::text, true);   -- flag for someone else does not unlock Ana's lines
  begin
    update public.wallet_ledger set customer_id = null where customer_id = a;
    raise exception 'lock let an update through';
  exception when raise_exception then
    if sqlerrm = 'lock let an update through' then raise; end if;
  end;
  perform set_config('tbb.account_delete', a::text, true);   -- flag is set, but the amount changes: still refused
  begin
    update public.wallet_ledger set customer_id = null, amount = 1 where customer_id = a;
    raise exception 'lock let an update through';
  exception when raise_exception then
    if sqlerrm = 'lock let an update through' then raise; end if;
  end;
  perform set_config('tbb.account_delete', '', true);
  raise notice 'ok wallet lines stay locked outside the delete';

  -- the delete
  select * into c from public.customers where id = a;
  r := public.member_delete_account(jsonb_build_object('token', ta, 'confirm', 'DELETE'));
  assert (r->>'deleted')::boolean, 'delete ' || r;
  assert not exists (select 1 from public.customers where id = a), 'customer row left';
  assert not exists (select 1 from public.customers where phone = '09171112222' or email = 'ana@example.com'), 'contact left';
  assert (select count(*) from public.points_ledger) = 0 and (select count(*) from public.tier_log) = 0 and (select count(*) from public.store_visits) = 0, 'points/tier/visits left';
  assert (select count(*) from public.customer_family) = 0 and (select count(*) from public.member_passkeys) = 0 and (select count(*) from public.signin_codes) = 0
     and (select count(*) from public.member_otps) = 0 and (select count(*) from public.wallet_pins) = 0 and (select count(*) from public.wallet_requests) = 0, 'sign-in data left';
  raise notice 'ok account, points, family, sign-in and PIN removed';

  select count(*) into n from public.orders where customer_name = 'Deleted customer' and customer_id is null and phone = '';
  assert n = 3, 'orders kept ' || n;
  assert exists (select 1 from public.orders where ref = 'TBB-1001' and total = 100 and status = 'completed' and delivery_address is null and drop_lat is null and notes is null and paid_at is not null), 'order details';
  assert not exists (select 1 from public.orders where phone = '09171112222' or customer_name = 'Ana Cruz'), 'order contact left';
  assert exists (select 1 from public.orders where ref = 'TBB-2000' and customer_name = 'Ben Reyes' and customer_id = b), 'other customer order touched';
  assert (select count(*) from public.push_subscriptions) = 0, 'push left';
  raise notice 'ok orders kept for the books with no name, number, address or pin';

  assert (select count(*) from public.wallet_ledger where customer_id is null) = 2 and (select sum(amount) from public.wallet_ledger) = 0, 'wallet lines';
  assert (select count(*) from public.wallet_topups where customer_id is null) = 3, 'topups';
  raise notice 'ok wallet lines and top-ups kept, unlinked';

  assert exists (select 1 from public.support_requests where customer_id is null and name = 'Deleted customer' and phone = '' and message = '(deleted with the account)'), 'support';
  assert exists (select 1 from public.support_calls where customer_id is null and phone is null and name = 'Deleted customer'), 'calls';
  assert (select count(*) from public.sms_log) = 1 and exists (select 1 from public.sms_log where cost_centavos = 56 and phone = '09000000000' and customer_id is null), 'sms';
  assert (select count(*) from public.catering_inquiries where customer_id is null) = 2, 'catering';
  assert exists (select 1 from public.pos_customers where customer_id is null), 'pos';
  raise notice 'ok help requests, texts, catering and POS unlinked; waiting text dropped';

  assert exists (select 1 from public.customer_deletions where card_no = c.card_no and tier = 'gold' and points_given_up = 340 and orders_kept = 3 and wallet_lines_kept = 2 and via = 'customer'), 'deletion record';
  raise notice 'ok back office record (card, level, points, orders kept)';

  assert exists (select 1 from public.customers where id = b and name = 'Ben Reyes'), 'other customer touched';
  r := public.member_delete_account(jsonb_build_object('token', ta, 'confirm', 'DELETE'));
  assert r->>'error' = 'not_found', 'second delete ' || r;
  insert into public.customers (name, phone) values ('Ana Cruz', '09171112222');  -- can join again
  raise notice 'ok other customers untouched; same number can join again';

  -- wallet lines locked again after the delete
  begin
    update public.wallet_ledger set note = 'x';
    raise exception 'lock let an update through';
  exception when raise_exception then
    if sqlerrm = 'lock let an update through' then raise; end if;
  end;
  raise notice 'ok wallet lines locked again';
end $$;
-- only the service role may call it
select case when has_function_privilege('anon', 'public.member_delete_account(jsonb)', 'execute') or has_function_privilege('authenticated', 'public.member_delete_account(jsonb)', 'execute')
  then 'FAIL customers could call it directly' else 'ok only the server can call it' end;
select case when has_table_privilege('anon', 'public.customer_deletions', 'select') then 'FAIL anon reads deletions' else 'ok deletion record is back office only' end;
