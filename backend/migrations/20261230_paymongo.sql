-- PayMongo hosted checkout (Dec 30 2026): app orders, TBB Wallet top-ups and catering bills.
-- One PayMongo page shows every method ticked in the back office (QR Ph by default; GCash, Maya, cards… once PayMongo activates them).
-- Keys stay server-only (payment_settings has no client access). Every payment is re-checked with PayMongo before it counts.
-- Runs after 20261221b_wallet_maya.sql and 20261219_catering_billing.sql. Safe to run twice. Moves no money and changes no balance.
-- HitPay and Maya are left exactly as they are.

alter table public.payment_settings
  add column if not exists paymongo_secret_key text,
  add column if not exists paymongo_webhook_secret text,
  add column if not exists paymongo_webhook_id text,
  add column if not exists paymongo_methods text[] not null default array['qrph'];
alter table public.store_settings
  add column if not exists accept_paymongo boolean not null default false;

alter table public.orders
  add column if not exists paymongo_session_id text,
  add column if not exists paymongo_payment_id text;
alter table public.orders drop constraint if exists orders_gateway_check;
alter table public.orders add constraint orders_gateway_check check (gateway = any (array['maya','xendit','hitpay','paymongo']));
create index if not exists orders_paymongo_session_idx on public.orders (paymongo_session_id) where paymongo_session_id is not null;

alter table public.wallet_topups
  add column if not exists paymongo_session_id text,
  add column if not exists paymongo_payment_id text;
alter table public.wallet_topups drop constraint if exists wallet_topups_gateway_check;
alter table public.wallet_topups add constraint wallet_topups_gateway_check check (gateway in ('hitpay', 'maya', 'paymongo'));

-- customers only ever see PayMongo once a LIVE secret key and its webhook secret are saved
create or replace function private.guard_online() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.accept_online and coalesce((select env from public.payment_settings where id = 1), 'sandbox') <> 'production' then
    raise exception 'Switch Maya to Production with your live keys before turning on online payment.';
  end if;
  if new.accept_gcash and coalesce((select xendit_secret_key from public.payment_settings where id = 1), '') not like 'xnd_production_%' then
    raise exception 'Save your LIVE Xendit secret key (xnd_production_…) before turning on GCash.';
  end if;
  if new.accept_hitpay and not exists (select 1 from public.payment_settings where id = 1 and hitpay_env = 'production'
      and coalesce(hitpay_api_key, '') <> '' and coalesce(hitpay_salt, '') <> '') then
    raise exception 'Save your LIVE HitPay API key and webhook salt (Production) before turning on HitPay.';
  end if;
  if new.accept_paymongo and not exists (select 1 from public.payment_settings where id = 1
      and coalesce(paymongo_secret_key, '') like 'sk_live_%' and coalesce(paymongo_webhook_secret, '') <> '') then
    raise exception 'Save your LIVE PayMongo secret key (sk_live_…) and set up its webhook before turning on PayMongo.';
  end if;
  return new;
end $$;

-- the same small-text-edit helper as 20261221b (each edit must find its exact old text, or nothing changes)
create or replace function private.wallet_patch(fn regprocedure, edits text[][]) returns void language plpgsql set search_path = '' as $$
declare d text := pg_get_functiondef(fn); i int;
begin
  for i in 1 .. coalesce(array_length(edits, 1), 0) loop
    if position(edits[i][2] in d) > 0 then continue; end if;               -- already done (second run)
    if position(edits[i][1] in d) = 0 then raise exception 'wallet_patch: text % not found in %', i, fn; end if;
    d := replace(d, edits[i][1], edits[i][2]);
  end loop;
  execute d;
end $$;
revoke all on function private.wallet_patch(regprocedure, text[][]) from public, anon, authenticated;

select private.wallet_patch('public.wallet_api(jsonb)'::regprocedure, array[
  -- topup_link: remember PayMongo and its checkout session
  [$o$gateway = case when p->>'gateway' = 'maya' then 'maya' else gateway end,$o$,
   $n$gateway = case when p->>'gateway' in ('maya', 'paymongo') then p->>'gateway' else gateway end,
      paymongo_session_id = case when p->>'gateway' = 'paymongo' then coalesce(paymongo_session_id, nullif(p->>'checkout_id', '')) else paymongo_session_id end,$n$],
  [$o$hitpay_request_id = case when p->>'gateway' = 'maya' then hitpay_request_id$o$,
   $n$hitpay_request_id = case when p->>'gateway' in ('maya', 'paymongo') then hitpay_request_id$n$],
  -- held or paid top-up: keep PayMongo's payment id in its own column
  [$o$maya_payment_id = coalesce(left(p->>'payment_id', 80), maya_payment_id)$o$,
   $n$maya_payment_id = case when t.gateway = 'paymongo' then maya_payment_id else coalesce(left(p->>'payment_id', 80), maya_payment_id) end,
      paymongo_payment_id = case when t.gateway = 'paymongo' then coalesce(left(p->>'payment_id', 80), paymongo_payment_id) else paymongo_payment_id end$n$],
  [$o$case t.gateway when 'maya' then 'Maya' else 'HitPay' end$o$,
   $n$case t.gateway when 'maya' then 'Maya' when 'paymongo' then 'PayMongo' else 'HitPay' end$n$]
]);

select private.wallet_patch('public.wallet_admin(jsonb)'::regprocedure, array[
  [$o$case t.gateway when 'maya' then 'Maya' else 'HitPay' end$o$,
   $n$case t.gateway when 'maya' then 'Maya' when 'paymongo' then 'PayMongo' else 'HitPay' end$n$],
  [$o$'maya_checkout_id', w.maya_checkout_id, 'created_at'$o$,
   $n$'maya_checkout_id', w.maya_checkout_id, 'paymongo_session_id', w.paymongo_session_id, 'created_at'$n$]
]);

-- catering bills: "online" payments (method 'hitpay' in the table means "paid online") open when HitPay OR PayMongo is on.
-- The PayMongo checkout session id is kept in the same request-id column, so catering_pay_result checks it the same way.
select private.wallet_patch('public.catering_api(jsonb)'::regprocedure, array[
  [$o$coalesce((select accept_hitpay from public.store_settings where id = 1), false)$o$,
   $n$coalesce((select accept_hitpay or accept_paymongo from public.store_settings where id = 1), false)$n$]
]);
