-- HitPay: one hosted checkout for every online method HitPay has switched on for the business
-- (GCash, Maya, QR Ph / InstaPay banks, ShopeePay, GrabPay, cards…). Cash stays at the counter / on delivery.
-- Keys are server-only (payment_settings has no client access). The webhook is verified with the
-- endpoint's salt (Hitpay-Signature = HMAC-SHA256 of the raw body) and every payment is re-checked with HitPay.
alter table public.payment_settings
  add column if not exists hitpay_env text not null default 'sandbox' check (hitpay_env in ('sandbox','production')),
  add column if not exists hitpay_api_key text,
  add column if not exists hitpay_salt text;
alter table public.store_settings
  add column if not exists accept_hitpay boolean not null default false;
alter table public.orders
  add column if not exists hitpay_request_id text,
  add column if not exists hitpay_payment_id text;
alter table public.orders drop constraint if exists orders_gateway_check;
alter table public.orders add constraint orders_gateway_check check (gateway = any (array['maya','xendit','hitpay']));
create index if not exists orders_hitpay_request_idx on public.orders (hitpay_request_id) where hitpay_request_id is not null;
-- live customers only ever see HitPay once LIVE keys and the webhook salt are saved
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
  return new;
end $$;
