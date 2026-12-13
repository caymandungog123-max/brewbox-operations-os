-- Website build plan, Phase 2 (Dec 2026): ordering and payments.
-- Not applied to the live project until the owner says yes. Safe to run more than once.
--
--   * Item 17  HitPay as the one online payment step: keys live only in payment_settings (server side),
--              the store switch accept_hitpay can only be turned on with LIVE (production) HitPay keys,
--              and orders remember the HitPay payment request id.
--   * Item 8   Cash on delivery with change: orders.cash_tendered is the bill the customer will pay with
--              (null = exact amount), so the rider knows how much change to bring.
--   * Item 14  Points off the bill: orders.points_redeemed / points_discount. Points are taken through the
--              ledger when the order is placed (the balance can never go negative) and given back once
--              if the order is cancelled or refunded. Rates come from loyalty_settings.redeem_points /
--              redeem_value (same columns and defaults as the Privilege Club migration, so either can run first),
--              and nothing is offered at checkout until loyalty_settings.redeem_online is switched on.

-- ---------- HitPay ----------
alter table public.payment_settings
  add column if not exists hitpay_env text not null default 'sandbox',
  add column if not exists hitpay_api_key text,
  add column if not exists hitpay_salt text;
alter table public.payment_settings drop constraint if exists payment_settings_hitpay_env_check;
alter table public.payment_settings add constraint payment_settings_hitpay_env_check check (hitpay_env in ('sandbox', 'production'));

alter table public.store_settings add column if not exists accept_hitpay boolean not null default false;

alter table public.orders add column if not exists hitpay_request_id text;
-- members' remembered way to pay may now be "hitpay" (the type only, never numbers)
alter table public.customers drop constraint if exists customers_preferred_payment_check;
alter table public.customers add constraint customers_preferred_payment_check check (preferred_payment = any (array['online', 'gcash', 'qr', 'cash', 'hitpay']));
alter table public.orders drop constraint if exists orders_gateway_check;
alter table public.orders add constraint orders_gateway_check check (gateway = any (array['maya', 'xendit', 'hitpay']));

-- Same guard as Maya and GCash: online payment switches need live keys first.
create or replace function private.guard_online() returns trigger
language plpgsql security definer set search_path = '' as $$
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
  return new;
end $$;

-- ---------- Cash on delivery: the bill the customer pays with ----------
alter table public.orders add column if not exists cash_tendered integer;
alter table public.orders drop constraint if exists orders_cash_tendered_check;
alter table public.orders add constraint orders_cash_tendered_check check (cash_tendered is null or (cash_tendered >= 0 and cash_tendered <= 100000));
comment on column public.orders.cash_tendered is 'Cash on delivery: the amount the customer will hand the rider. Null = exact amount. Change = cash_tendered - total.';

-- ---------- Points off the bill ----------
alter table public.loyalty_settings
  add column if not exists redeem_points int not null default 100 check (redeem_points > 0),
  add column if not exists redeem_value int not null default 50 check (redeem_value >= 0),
  add column if not exists redeem_online boolean not null default false;
comment on column public.loyalty_settings.redeem_online is 'When true, signed-in members can use points for money off at online checkout.';

alter table public.orders
  add column if not exists points_redeemed integer not null default 0,
  add column if not exists points_discount integer not null default 0,
  add column if not exists points_returned boolean not null default false;
alter table public.orders drop constraint if exists orders_points_redeem_check;
alter table public.orders add constraint orders_points_redeem_check check (points_redeemed >= 0 and points_discount >= 0 and points_discount <= subtotal);

create or replace function private.return_redeemed_points() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.points_redeemed > 0 and not new.points_returned and new.customer_id is not null
     and (new.status = 'cancelled' or new.payment_status = 'refunded')
     and (old.status is distinct from new.status or old.payment_status is distinct from new.payment_status) then
    new.points_returned := true;
    insert into public.points_ledger (customer_id, delta, reason, order_ref)
      values (new.customer_id, new.points_redeemed, 'Points returned: order ' || new.ref || ' cancelled or refunded', new.ref);
  end if;
  return new;
end $$;
drop trigger if exists orders_return_points on public.orders;
create trigger orders_return_points before update of status, payment_status on public.orders
  for each row execute function private.return_redeemed_points();
