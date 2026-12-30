-- Extra live parts the PayMongo migration touches (shapes read from live, Dec 30 2026), loaded on top of the wallet test database.
create table public.payment_settings (id int primary key, env text not null default 'sandbox', public_key text, secret_key text, webhook_registered_at timestamptz,
  xendit_secret_key text, xendit_callback_token text, hitpay_env text not null default 'sandbox', hitpay_api_key text, hitpay_salt text);
insert into public.payment_settings (id, hitpay_api_key, hitpay_salt) values (1, 'hp_sandbox_key', 'hp_salt');
create table public.store_settings (id int primary key, accept_online boolean not null default false, accept_gcash boolean not null default false,
  accept_hitpay boolean not null default false, accept_cash boolean not null default true);
insert into public.store_settings (id) values (1);
create function private.guard_online() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger t_guard_online before insert or update on public.store_settings for each row execute function private.guard_online();
alter table public.orders add column gateway text, add constraint orders_gateway_check check (gateway = any (array['maya','xendit','hitpay']));
-- stand-in for the live catering function: only the text the migration edits (the real one is checked in the catering database)
create function public.catering_api(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce((select accept_hitpay from public.store_settings where id = 1), false) then return jsonb_build_object('error', 'pay_off'); end if;
  return jsonb_build_object('ok', true);
end $$;
