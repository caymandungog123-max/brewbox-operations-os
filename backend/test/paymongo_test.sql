-- PayMongo migration checks (run by run_paymongo.sh after the wallet tests' data). Moves no real money.
create function pg_temp.ok(name text, c boolean) returns void language plpgsql as $$ begin
  if c is distinct from true then raise exception 'FAIL %', name; end if; raise notice 'PASS %', name; end $$;
do $$
declare r jsonb; t jsonb; h uuid; eve text := '66666666-6666-6666-6666-666666666666';
begin
  insert into public.customers (id, name, phone, member_token, created_at, phone_verified_at) values
    ('00000000-0000-0000-0000-000000000006', 'Eve', '09170000006', eve::uuid, now() - interval '10 days', now() - interval '10 days');
  update public.wallet_settings set enabled = true;
  -- top-up through PayMongo
  t := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', eve, 'amount', 500));
  perform public.wallet_api(jsonb_build_object('action', 'topup_link', 'id', t->>'id', 'gateway', 'paymongo', 'checkout_id', 'cs_first'));
  perform public.wallet_api(jsonb_build_object('action', 'topup_link', 'id', t->>'id', 'gateway', 'paymongo', 'checkout_id', 'cs_other'));
  perform pg_temp.ok('PayMongo top-up remembers its provider and first session', exists (select 1 from public.wallet_topups where ref = t->>'ref' and gateway = 'paymongo'
    and paymongo_session_id = 'cs_first' and maya_checkout_id is null and hitpay_request_id is null));
  r := public.wallet_api(jsonb_build_object('action', 'topup_paid', 'ref', t->>'ref', 'amount', 500, 'paid_with', 'qrph', 'payment_id', 'pay_pm1'));
  perform pg_temp.ok('PayMongo top-up paid in full is added, payment id in its own column', (r->>'balance')::int = 500 and exists (select 1 from public.wallet_topups
    where ref = t->>'ref' and status = 'paid' and paymongo_payment_id = 'pay_pm1' and maya_payment_id is null));
  r := public.wallet_api(jsonb_build_object('action', 'topup_paid', 'ref', t->>'ref', 'amount', 500, 'paid_with', 'qrph', 'payment_id', 'pay_pm1'));
  perform pg_temp.ok('the same PayMongo payment is never added twice', (r->>'already')::boolean and (select wallet_balance from public.customers where name = 'Eve') = 500);
  t := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', eve, 'amount', 300));
  perform public.wallet_api(jsonb_build_object('action', 'topup_link', 'id', t->>'id', 'gateway', 'paymongo', 'checkout_id', 'cs_two'));
  r := public.wallet_api(jsonb_build_object('action', 'topup_paid', 'ref', t->>'ref', 'amount', 250, 'paid_with', 'gcash', 'payment_id', 'pay_pm2'));
  perform pg_temp.ok('PayMongo short payment is held and says PayMongo', (r->>'held')::boolean and (select held_reason from public.wallet_topups where ref = t->>'ref') like 'PayMongo received ₱250 %'
    and (select wallet_balance from public.customers where name = 'Eve') = 500);
  select id into h from public.wallet_topups where ref = t->>'ref';
  r := public.wallet_admin(jsonb_build_object('action', 'review_topup', 'id', h, 'decision', 'credit', 'by', '00000000-0000-0000-0000-00000000000a'));
  perform pg_temp.ok('owner adds what PayMongo received; the line says PayMongo', (r->>'balance')::int = 750
    and exists (select 1 from public.wallet_ledger where topup_id = h and note like '%₱250 PayMongo received)'));
  r := public.wallet_admin(jsonb_build_object('action', 'topups', 'from', now() - interval '1 hour', 'to', now() + interval '1 hour'));
  perform pg_temp.ok('top-up list shows PayMongo and its session', exists (select 1 from jsonb_array_elements(r->'topups') x where x->>'ref' = t->>'ref' and x->>'gateway' = 'paymongo' and x->>'paymongo_session_id' = 'cs_two'));
  -- Maya and HitPay keep working as before
  t := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', eve, 'amount', 300));
  perform public.wallet_api(jsonb_build_object('action', 'topup_link', 'id', t->>'id', 'gateway', 'maya', 'checkout_id', 'chk_9'));
  r := public.wallet_api(jsonb_build_object('action', 'topup_paid', 'ref', t->>'ref', 'amount', 300, 'paid_with', 'qrph', 'payment_id', 'mpay_9'));
  perform pg_temp.ok('Maya top-ups still keep the Maya payment id', exists (select 1 from public.wallet_topups where ref = t->>'ref' and gateway = 'maya' and maya_payment_id = 'mpay_9' and paymongo_payment_id is null));
  t := public.wallet_api(jsonb_build_object('action', 'topup_new', 'token', eve, 'amount', 300));
  perform public.wallet_api(jsonb_build_object('action', 'topup_link', 'id', t->>'id', 'request_id', 'hp_9'));
  perform pg_temp.ok('HitPay top-ups still link the HitPay way', exists (select 1 from public.wallet_topups where ref = t->>'ref' and gateway = 'hitpay' and hitpay_request_id = 'hp_9'));
  perform pg_temp.ok('PayMongo: balance = sum of ledger lines', (select sum(amount) from public.wallet_ledger where customer_id = '00000000-0000-0000-0000-000000000006') = 1050);
  perform pg_temp.ok('wallet functions still run as the owner of the data', (select bool_and(prosecdef) from pg_proc where proname in ('wallet_api', 'wallet_admin')));
  -- orders and settings
  insert into public.orders (ref, total, gateway) values ('TBB-261230-PMAA', 300, 'paymongo');
  perform pg_temp.ok('orders accept the paymongo gateway', exists (select 1 from public.orders where ref = 'TBB-261230-PMAA'));
  perform pg_temp.ok('QR Ph is the default PayMongo method', (select paymongo_methods from public.payment_settings where id = 1) = array['qrph']);
  perform pg_temp.ok('PayMongo starts OFF for customers', not (select accept_paymongo from public.store_settings where id = 1));
end $$;
do $$ begin update public.store_settings set accept_paymongo = true where id = 1; perform pg_temp.ok('cannot turn PayMongo on without a key', false);
exception when raise_exception then perform pg_temp.ok('cannot turn PayMongo on without a key', true); end $$;
do $$ begin update public.payment_settings set paymongo_secret_key = 'sk_test_abcdefghijklmnop1234', paymongo_webhook_secret = 'whsk_abc' where id = 1;
  update public.store_settings set accept_paymongo = true where id = 1; perform pg_temp.ok('cannot turn PayMongo on with a TEST key', false);
exception when raise_exception then perform pg_temp.ok('cannot turn PayMongo on with a TEST key', true); end $$;
do $$ begin update public.payment_settings set paymongo_secret_key = 'sk_live_abcdefghijklmnop1234', paymongo_webhook_secret = null where id = 1;
  update public.store_settings set accept_paymongo = true where id = 1; perform pg_temp.ok('cannot turn PayMongo on without its webhook', false);
exception when raise_exception then perform pg_temp.ok('cannot turn PayMongo on without its webhook', true); end $$;
do $$ begin update public.payment_settings set paymongo_secret_key = 'sk_live_abcdefghijklmnop1234', paymongo_webhook_secret = 'whsk_abc' where id = 1;
  update public.store_settings set accept_paymongo = true where id = 1;
  perform pg_temp.ok('LIVE key + webhook lets PayMongo turn on', (select accept_paymongo from public.store_settings where id = 1));
  perform pg_temp.ok('catering online pay opens when PayMongo is on', public.catering_api('{}') ? 'ok');
  update public.store_settings set accept_paymongo = false where id = 1;
  perform pg_temp.ok('catering online pay stays off when PayMongo and HitPay are off', public.catering_api('{}') ? 'error');
end $$;
do $$ begin insert into public.orders (ref, total, gateway) values ('TBB-X', 1, 'stripe'); perform pg_temp.ok('unknown gateways still refused', false);
exception when check_violation then perform pg_temp.ok('unknown gateways still refused', true); end $$;
select 'PASSED PayMongo checks';
