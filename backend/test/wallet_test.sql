-- TBB Wallet checks: Phase 1 and Maya top-ups (run by run_wallet.sh). Each check prints PASS or FAIL.
create or replace function pg_temp.ok(name text, cond boolean) returns void language plpgsql as $$
begin if cond then raise notice 'PASS %', name; else raise notice 'FAIL %', name; end if; end $$;
insert into public.admins (user_id, email, name, role, perms) values
  ('00000000-0000-0000-0000-00000000000a', 'cayman@example.com', 'Cayman', 'owner', '{}'),
  ('00000000-0000-0000-0000-00000000000b', 'mgr@example.com', 'Manager', 'manager', '{orders,customers}'),
  ('00000000-0000-0000-0000-00000000000c', 'cash@example.com', 'Cashier', 'cashier', '{orders}');
insert into public.customers (id, name, phone, member_token, created_at, phone_verified_at) values
  ('00000000-0000-0000-0000-000000000001', 'Ana', '09170000001', '11111111-1111-1111-1111-111111111111', now() - interval '10 days', now() - interval '10 days'),
  ('00000000-0000-0000-0000-000000000002', 'Ben (new today)', '09170000002', '22222222-2222-2222-2222-222222222222', now() - interval '2 hours', now()),
  ('00000000-0000-0000-0000-000000000003', 'Cel (not verified)', '09170000003', '33333333-3333-3333-3333-333333333333', now() - interval '10 days', null);
insert into public.customer_family (customer_id, name, token) values ('00000000-0000-0000-0000-000000000001', 'Ana kid', '44444444-4444-4444-4444-444444444444');

do $$
declare r jsonb; t1 jsonb; t2 jsonb; t3 jsonb; o uuid; o2 uuid; bal int; n int;
  ana text := '11111111-1111-1111-1111-111111111111'; ben text := '22222222-2222-2222-2222-222222222222'; cel text := '33333333-3333-3333-3333-333333333333';
begin
  perform pg_temp.ok('expiry job removed', not exists (select 1 from cron.job where jobname = 'tbb-wallet-expire'));
  perform pg_temp.ok('expiry function removed', to_regprocedure('private.wallet_expire()') is null);
  perform pg_temp.ok('wallet starts OFF', not (select enabled from public.wallet_settings));
  r := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', ana, 'amount', 500));
  perform pg_temp.ok('no top-ups while OFF', r->>'error' = 'off');
  update public.wallet_settings set enabled = true;

  r := public.wallet_api(jsonb_build_object('action', 'status', 'token', ana));
  perform pg_temp.ok('status shows amounts 300..5000', r->'amounts' = '[300,500,1000,2000,5000]'::jsonb and (r->>'balance')::int = 0 and (r->>'verified')::boolean and not (r->>'pin_set')::boolean);
  perform pg_temp.ok('status has no expiry date', not (r ? 'expires_at'));
  r := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', ana, 'amount', 100));
  perform pg_temp.ok('₱100 top-up refused (minimum ₱300)', r->>'error' = 'bad_amount');
  r := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', cel, 'amount', 500));
  perform pg_temp.ok('unverified account cannot top up', r->>'error' = 'not_verified');

  t1 := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', ana, 'amount', 1000));
  perform pg_temp.ok('₱1,000 top-up created', t1->>'ref' like 'TOP-%' and (t1->>'amount')::int = 1000);
  r := public.wallet_api(jsonb_build_object('action', 'topup_paid', 'ref', t1->>'ref', 'amount', 1000, 'paid_with', 'qrph'));
  perform pg_temp.ok('exact HitPay amount credits the wallet', (r->>'balance')::int = 1000);
  r := public.wallet_api(jsonb_build_object('action', 'topup_paid', 'ref', t1->>'ref', 'amount', 1000, 'paid_with', 'qrph'));
  perform pg_temp.ok('same payment cannot credit twice', (r->>'already')::boolean and (select wallet_balance from public.customers where member_token::text = ana) = 1000);

  t2 := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', ana, 'amount', 500));
  r := public.wallet_api(jsonb_build_object('action', 'topup_paid', 'ref', t2->>'ref', 'amount', 400, 'paid_with', 'qrph'));
  perform pg_temp.ok('short payment is held, nothing added', (r->>'held')::boolean and (select wallet_balance from public.customers where member_token::text = ana) = 1000
    and (select status from public.wallet_topups where ref = t2->>'ref') = 'held');
  t3 := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', ana, 'amount', 500));
  r := public.wallet_api(jsonb_build_object('action', 'topup_paid', 'ref', t3->>'ref', 'amount', 900, 'paid_with', 'qrph'));
  perform pg_temp.ok('over-payment is held too', (r->>'held')::boolean and (select wallet_balance from public.customers where member_token::text = ana) = 1000);

  -- daily limit: 1000 paid + 400 + 900 held = 2300 today; +3000 would make 5300 > 5000
  r := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', ana, 'amount', 5000));
  perform pg_temp.ok('daily ₱5,000 load limit', r->>'error' = 'over_daily');
  r := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', ben, 'amount', 2000));
  perform pg_temp.ok('new account can load ₱2,000', r ? 'ref');
  r := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', ben, 'amount', 300));
  perform pg_temp.ok('new account first-day limit ₱2,000', r->>'error' = 'over_first_day');
  update public.customers set wallet_balance = 9800 where member_token::text = ben;
  update public.wallet_topups set created_at = now() - interval '2 hours' where customer_id = '00000000-0000-0000-0000-000000000002';
  update public.customers set created_at = now() - interval '3 days' where member_token::text = ben;
  r := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', ben, 'amount', 300));
  perform pg_temp.ok('balance cap ₱10,000', r->>'error' = 'over_max');
  update public.customers set wallet_balance = 0 where member_token::text = ben;

  -- family member uses the account holder's wallet
  r := public.wallet_api(jsonb_build_object('action', 'status', 'token', '44444444-4444-4444-4444-444444444444'));
  perform pg_temp.ok('family token sees the same wallet', (r->>'balance')::int = 1000);

  -- PIN
  r := public.wallet_api(jsonb_build_object('action', 'pin_set', 'token', ana, 'pin', '1234'));
  perform pg_temp.ok('easy PIN refused', r->>'error' = 'weak_pin');
  r := public.wallet_api(jsonb_build_object('action', 'pin_set', 'token', ana, 'pin', '4827'));
  perform pg_temp.ok('PIN set', (r->>'ok')::boolean);
  perform pg_temp.ok('PIN stored only as a hash', (select pin_hash from public.wallet_pins where customer_id = '00000000-0000-0000-0000-000000000001') like '$2a$%');
  r := public.wallet_api(jsonb_build_object('action', 'pin_set', 'token', ana, 'pin', '5938', 'current', '0000'));
  perform pg_temp.ok('changing PIN needs the current one', r->>'error' = 'bad_pin');
  r := public.wallet_api(jsonb_build_object('action', 'pin_verify', 'token', ana, 'pin', '4827'));
  perform pg_temp.ok('right PIN accepted', (r->>'ok')::boolean);

  -- paying
  insert into public.orders (ref, customer_id, total) values ('TBB-1', '00000000-0000-0000-0000-000000000001', 650) returning id into o;
  r := public.wallet_api(jsonb_build_object('action', 'pay', 'token', ana, 'order_id', o));
  perform pg_temp.ok('order over ₱500 needs the PIN', r->>'error' = 'pin_needed');
  r := public.wallet_api(jsonb_build_object('action', 'pay', 'token', ana, 'order_id', o, 'pin_checked', true));
  perform pg_temp.ok('order paid from wallet', (r->>'balance')::int = 350 and (select payment_status from public.orders where id = o) = 'paid');
  insert into public.orders (ref, customer_id, total) values ('TBB-2', '00000000-0000-0000-0000-000000000001', 400) returning id into o2;
  r := public.wallet_api(jsonb_build_object('action', 'pay', 'token', ana, 'order_id', o2));
  perform pg_temp.ok('balance can never go below ₱0', r->>'error' = 'insufficient' and (select wallet_balance from public.customers where member_token::text = ana) = 350);
  update public.orders set status = 'cancelled' where id = o;
  perform pg_temp.ok('cancelled order goes back to the wallet', (select wallet_balance from public.customers where member_token::text = ana) = 1000
    and (select note from public.wallet_ledger where order_id = o and kind = 'refund') like 'Returned to wallet%');
  update public.orders set status = 'new' where id = o; update public.orders set status = 'cancelled' where id = o;
  perform pg_temp.ok('returned only once', (select count(*) from public.wallet_ledger where order_id = o and kind = 'refund') = 1);

  -- ledger is locked
  begin update public.wallet_ledger set amount = 99999; perform pg_temp.ok('ledger lines cannot be edited', false);
  exception when others then perform pg_temp.ok('ledger lines cannot be edited', true); end;
  begin delete from public.wallet_ledger; perform pg_temp.ok('ledger lines cannot be deleted', false);
  exception when others then perform pg_temp.ok('ledger lines cannot be deleted', true); end;
  select sum(amount) into bal from public.wallet_ledger where customer_id = '00000000-0000-0000-0000-000000000001';
  perform pg_temp.ok('balance = sum of ledger lines', bal = (select wallet_balance from public.customers where member_token::text = ana));

  -- requests
  r := public.wallet_api(jsonb_build_object('action', 'request', 'token', ana, 'note', 'Can I get my balance back?'));
  perform pg_temp.ok('customer can ask about their balance', (r->>'ok')::boolean);
  r := public.wallet_api(jsonb_build_object('action', 'request', 'token', ana, 'note', 'again'));
  perform pg_temp.ok('one open request at a time', r->>'error' = 'already_open');
end $$;

-- back office (service role through admin-api, with the person's id in x-tbb-actor)
select set_config('request.jwt.claims', '{"role":"service_role"}', false), set_config('request.headers', '{"x-tbb-actor":"00000000-0000-0000-0000-00000000000a"}', false);
do $$
declare r jsonb; h uuid; q uuid; bal int;
begin
  r := public.wallet_admin('{"action":"overview"}');
  perform pg_temp.ok('overview: owed, held, requests', (r->>'owed')::int = 1000 and jsonb_array_length(r->'held') = 2 and jsonb_array_length(r->'requests') = 1);
  r := public.wallet_admin(jsonb_build_object('action', 'adjust', 'customer_id', '00000000-0000-0000-0000-000000000001', 'amount', 50, 'reason', 'x'));
  perform pg_temp.ok('adjustment needs a reason', r->>'error' = 'need_reason');
  r := public.wallet_admin(jsonb_build_object('action', 'adjust', 'customer_id', '00000000-0000-0000-0000-000000000001', 'amount', -5000, 'reason', 'Testing a big minus'));
  perform pg_temp.ok('adjustment cannot go below ₱0', r->>'error' = 'insufficient');
  r := public.wallet_admin(jsonb_build_object('action', 'adjust', 'customer_id', '00000000-0000-0000-0000-000000000001', 'amount', 50, 'reason', 'Sorry for the late order', 'by', '00000000-0000-0000-0000-00000000000a'));
  perform pg_temp.ok('owner adjustment added', (r->>'balance')::int = 1050);
  perform pg_temp.ok('adjustment is in the activity log', exists (select 1 from public.activity_log where area = 'TBB Wallet' and thing = 'wallet line' and actor_name = 'Cayman' and record_label like 'Ana%+₱50%'));
  select id into h from public.wallet_topups where status = 'held' and paid_amount = 400;
  r := public.wallet_admin(jsonb_build_object('action', 'review_topup', 'id', h, 'decision', 'credit', 'by', '00000000-0000-0000-0000-00000000000a'));
  perform pg_temp.ok('owner adds a held top-up: the ₱400 HitPay received', (r->>'balance')::int = 1450);
  select id into h from public.wallet_topups where status = 'held' and paid_amount = 900;
  r := public.wallet_admin(jsonb_build_object('action', 'review_topup', 'id', h, 'decision', 'reject', 'note', 'Cayman to sort out with customer'));
  perform pg_temp.ok('owner rejects a held top-up: nothing added', (r->>'ok')::boolean and (select wallet_balance from public.customers where name = 'Ana') = 1450);
  r := public.wallet_admin(jsonb_build_object('action', 'review_topup', 'id', h, 'decision', 'credit'));
  perform pg_temp.ok('a decided top-up cannot be decided again', r->>'error' = 'not_held');
  select id into q from public.wallet_requests where status = 'open';
  r := public.wallet_admin(jsonb_build_object('action', 'answer_request', 'id', q, 'note', 'Called her'));
  perform pg_temp.ok('owner answers a request', (r->>'ok')::boolean);
  r := public.wallet_admin(jsonb_build_object('action', 'pin_reset', 'customer_id', '00000000-0000-0000-0000-000000000001'));
  perform pg_temp.ok('owner resets a PIN', (r->>'had_pin')::boolean and not exists (select 1 from public.wallet_pins));
  perform pg_temp.ok('PIN reset logged, hash hidden', exists (select 1 from public.activity_log where thing = 'wallet PIN' and action = 'deleted' and snapshot->>'pin_hash' = '(hidden)'));
  r := public.wallet_admin('{"action":"settings","set":{"enabled":false,"amounts":[500,300,1000]}}');
  perform pg_temp.ok('settings saved and logged', not (r->'settings'->>'enabled')::boolean and r->'settings'->'amounts' = '[300,500,1000]'::jsonb
    and exists (select 1 from public.activity_log where thing = 'wallet settings' and action = 'edited'));
  begin perform public.wallet_admin('{"action":"settings","set":{"amounts":[50]}}'); perform pg_temp.ok('top-up amount under ₱100 refused', false);
  exception when others then perform pg_temp.ok('top-up amount under ₱100 refused', true); end;
  r := public.wallet_admin(jsonb_build_object('action', 'ledger', 'customer_id', '00000000-0000-0000-0000-000000000001'));
  perform pg_temp.ok('ledger shows who made the adjustment', exists (select 1 from jsonb_array_elements(r->'lines') x where x->>'kind' = 'adjust' and x->>'by_name' = 'Cayman'));
  select sum(amount) into bal from public.wallet_ledger where customer_id = '00000000-0000-0000-0000-000000000001';
  perform pg_temp.ok('still: balance = sum of ledger lines', bal = (select wallet_balance from public.customers where name = 'Ana'));
end $$;
select set_config('request.jwt.claims', '', false), set_config('request.headers', '', false);

-- who can read what
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000c"}', false);
do $$ begin perform pg_temp.ok('cashier cannot read the wallet ledger', (select count(*) from public.wallet_ledger) = 0); end $$;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b"}', false);
do $$ begin perform pg_temp.ok('manager can read the ledger', (select count(*) from public.wallet_ledger) > 0); end $$;
do $$ begin perform 1 from public.wallet_pins; perform pg_temp.ok('nobody on the team can read PINs', false);
exception when insufficient_privilege then perform pg_temp.ok('nobody on the team can read PINs', true); end $$;
do $$ begin update public.wallet_settings set enabled = true; perform pg_temp.ok('manager cannot change wallet settings', false);
exception when insufficient_privilege then perform pg_temp.ok('manager cannot change wallet settings', true); end $$;
do $$ begin perform public.wallet_admin('{"action":"overview"}'); perform pg_temp.ok('team cannot call the wallet admin function directly', false);
exception when insufficient_privilege then perform pg_temp.ok('team cannot call the wallet admin function directly', true); end $$;
do $$ begin perform public.wallet_api('{"action":"status"}'); perform pg_temp.ok('browser cannot call the wallet function directly', false);
exception when insufficient_privilege then perform pg_temp.ok('browser cannot call the wallet function directly', true); end $$;
reset role;

-- Maya top-ups (20261221b_wallet_maya.sql)
insert into public.customers (id, name, phone, member_token, created_at, phone_verified_at) values
  ('00000000-0000-0000-0000-000000000005', 'Dee', '09170000005', '55555555-5555-5555-5555-555555555555', now() - interval '10 days', now() - interval '10 days');
do $$
declare r jsonb; t jsonb; h uuid; dee text := '55555555-5555-5555-5555-555555555555';
begin
  update public.wallet_settings set enabled = true;
  t := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', dee, 'amount', 500));
  perform public.wallet_api(jsonb_build_object('action', 'topup_link', 'id', t->>'id', 'gateway', 'maya', 'checkout_id', 'chk_1'));
  perform public.wallet_api(jsonb_build_object('action', 'topup_link', 'id', t->>'id', 'gateway', 'maya', 'checkout_id', 'chk_other'));
  perform pg_temp.ok('Maya top-up remembers its provider and first checkout', exists (select 1 from public.wallet_topups where ref = t->>'ref' and gateway = 'maya' and maya_checkout_id = 'chk_1' and hitpay_request_id is null));
  r := public.wallet_api(jsonb_build_object('action', 'topup_paid', 'ref', t->>'ref', 'amount', 500, 'paid_with', 'qrph', 'payment_id', 'pay_1'));
  perform pg_temp.ok('Maya top-up paid in full is added', (r->>'balance')::int = 500 and exists (select 1 from public.wallet_topups where ref = t->>'ref' and status = 'paid' and maya_payment_id = 'pay_1'));
  r := public.wallet_api(jsonb_build_object('action', 'topup_paid', 'ref', t->>'ref', 'amount', 500, 'paid_with', 'qrph', 'payment_id', 'pay_1'));
  perform pg_temp.ok('the same Maya payment is never added twice', (r->>'already')::boolean and (select wallet_balance from public.customers where name = 'Dee') = 500);
  t := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', dee, 'amount', 300));
  perform public.wallet_api(jsonb_build_object('action', 'topup_link', 'id', t->>'id', 'gateway', 'maya', 'checkout_id', 'chk_2'));
  r := public.wallet_api(jsonb_build_object('action', 'topup_paid', 'ref', t->>'ref', 'amount', 250, 'paid_with', 'qrph', 'payment_id', 'pay_2'));
  perform pg_temp.ok('Maya short payment is held and says Maya', (r->>'held')::boolean and (select held_reason from public.wallet_topups where ref = t->>'ref') like 'Maya received ₱250 %'
    and (select wallet_balance from public.customers where name = 'Dee') = 500);
  r := public.wallet_admin('{"action":"overview"}');
  perform pg_temp.ok('back office sees the held Maya top-up', exists (select 1 from jsonb_array_elements(r->'held') x where x->>'ref' = t->>'ref' and x->>'gateway' = 'maya'));
  select id into h from public.wallet_topups where ref = t->>'ref';
  r := public.wallet_admin(jsonb_build_object('action', 'review_topup', 'id', h, 'decision', 'credit', 'by', '00000000-0000-0000-0000-00000000000a'));
  perform pg_temp.ok('owner adds what Maya received; the line says Maya', (r->>'balance')::int = 750
    and exists (select 1 from public.wallet_ledger where topup_id = h and note like '%₱250 Maya received)'));
  r := public.wallet_admin(jsonb_build_object('action', 'topups', 'from', now() - interval '1 hour', 'to', now() + interval '1 hour'));
  perform pg_temp.ok('top-up list shows the provider for the Maya check', exists (select 1 from jsonb_array_elements(r->'topups') x where x->>'ref' = t->>'ref' and x->>'gateway' = 'maya' and x->>'maya_checkout_id' = 'chk_2'));
  t := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', dee, 'amount', 300));
  perform public.wallet_api(jsonb_build_object('action', 'topup_link', 'id', t->>'id', 'request_id', 'hp_1'));
  perform pg_temp.ok('older HitPay top-ups still link the HitPay way', exists (select 1 from public.wallet_topups where ref = t->>'ref' and gateway = 'hitpay' and hitpay_request_id = 'hp_1'));
  perform pg_temp.ok('wallet functions still run as the owner of the data', (select bool_and(prosecdef) from pg_proc where proname in ('wallet_api', 'wallet_admin')));
  perform pg_temp.ok('Maya: balance = sum of ledger lines', (select sum(amount) from public.wallet_ledger where customer_id = '00000000-0000-0000-0000-000000000005') = 750);
end $$;
select 'PASSED' where not exists (select 1);
