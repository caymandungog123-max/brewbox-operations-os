-- Checks for 20261213_phase2_hitpay_cash_points.sql. Each block raises FAIL or prints PASSED.
do $$ declare c uuid; n int; begin
  -- 1. HitPay switch needs live keys
  begin update public.store_settings set accept_hitpay = true; raise exception 'FAIL 1: HitPay turned on without keys';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  update public.payment_settings set hitpay_env = 'sandbox', hitpay_api_key = 'k', hitpay_salt = 's';
  begin update public.store_settings set accept_hitpay = true; raise exception 'FAIL 1b: HitPay turned on with sandbox keys';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  update public.payment_settings set hitpay_env = 'production';
  update public.store_settings set accept_hitpay = true;
  raise notice 'PASSED 1: HitPay switch needs live API key and salt';
  -- 2. gateway hitpay allowed, unknown gateway refused
  insert into public.orders (ref, subtotal, total, payment_method, payment_status, gateway) values ('TBB-1', 100, 100, 'online', 'pending', 'hitpay');
  begin insert into public.orders (ref, subtotal, total, gateway) values ('TBB-X', 100, 100, 'paypal'); raise exception 'FAIL 2';
  exception when check_violation then null; end;
  raise notice 'PASSED 2: orders accept gateway hitpay only among known gateways';
  -- 3. preferred payment hitpay
  insert into public.customers (name, points, preferred_payment) values ('Ana', 0, 'hitpay') returning id into c;
  raise notice 'PASSED 3: members can remember HitPay as their usual';
  -- 4. points: spend, cannot go negative, given back once on cancel
  insert into public.points_ledger (customer_id, delta, reason) values (c, 250, 'Order seed');
  insert into public.points_ledger (customer_id, delta, reason, order_ref) values (c, -200, 'Used on order TBB-2', 'TBB-2');
  begin insert into public.points_ledger (customer_id, delta, reason) values (c, -100, 'Used again'); raise exception 'FAIL 4: balance went negative';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  insert into public.orders (ref, subtotal, total, customer_id, points_redeemed, points_discount) values ('TBB-2', 300, 200, c, 200, 100);
  update public.orders set status = 'cancelled' where ref = 'TBB-2';
  update public.orders set payment_status = 'refunded' where ref = 'TBB-2';
  select points into n from public.customers where id = c;
  if n <> 250 then raise exception 'FAIL 4b: balance % after cancel, want 250', n; end if;
  if (select count(*) from public.points_ledger where order_ref = 'TBB-2' and delta > 0) <> 1 then raise exception 'FAIL 4c: points returned more than once'; end if;
  raise notice 'PASSED 4: points spent through the ledger, never below zero, returned once on cancel';
  -- 5. discount never more than the food and drinks; cash tendered sane
  begin insert into public.orders (ref, subtotal, total, points_discount) values ('TBB-3', 100, 0, 150); raise exception 'FAIL 5';
  exception when check_violation then null; end;
  begin insert into public.orders (ref, subtotal, total, cash_tendered) values ('TBB-4', 100, 100, -1); raise exception 'FAIL 5b';
  exception when check_violation then null; end;
  insert into public.orders (ref, subtotal, total, order_type, cash_tendered) values ('TBB-5', 380, 380, 'delivery', 1000);
  raise notice 'PASSED 5: discount capped at subtotal; cash tendered checked';
  -- 6. redeem settings default off
  if (select redeem_online from public.loyalty_settings) then raise exception 'FAIL 6'; end if;
  if (select (redeem_points, redeem_value) from public.loyalty_settings) <> (100, 50) then raise exception 'FAIL 6b'; end if;
  raise notice 'PASSED 6: points at checkout start switched off (100 points = 50 pesos)';
end $$;
