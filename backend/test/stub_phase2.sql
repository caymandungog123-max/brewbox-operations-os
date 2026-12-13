-- Minimal copy of the live tables that the Phase 2 migration touches (columns and checks as on 13 Dec 2026).
create schema if not exists private;
create table public.payment_settings (id int primary key check (id = 1), env text not null default 'sandbox' check (env in ('sandbox','production')),
  public_key text, secret_key text, xendit_secret_key text, xendit_callback_token text);
insert into public.payment_settings (id) values (1);
create table public.store_settings (id int primary key check (id = 1), accept_online boolean not null default false, accept_gcash boolean not null default false,
  accept_cash boolean not null default true, delivery boolean not null default false, delivery_max_km numeric);
insert into public.store_settings (id) values (1);
create table public.loyalty_settings (id int primary key check (id = 1), enabled boolean not null default false, points_per_peso numeric);
insert into public.loyalty_settings (id, enabled) values (1, true);
create table public.customers (id uuid primary key default gen_random_uuid(), name text, points int not null default 0 check (points >= 0),
  preferred_payment text check (preferred_payment = any (array['online','gcash','qr','cash'])));
create table public.points_ledger (id bigserial primary key, customer_id uuid not null references public.customers(id), delta int not null check (delta <> 0),
  reason text not null check (char_length(reason) between 2 and 120), order_ref text, created_at timestamptz default now());
create function private.apply_points() returns trigger language plpgsql security definer set search_path = '' as $$
begin update public.customers set points = points + new.delta where id = new.customer_id; return new;
exception when check_violation then raise exception 'Not enough points: that would make the balance negative.'; end $$;
create trigger points_ledger_apply after insert on public.points_ledger for each row execute function private.apply_points();
create table public.orders (id uuid primary key default gen_random_uuid(), ref text unique not null, order_type text not null default 'take_out',
  subtotal int not null, total int not null, delivery_fee int not null default 0, payment_method text not null default 'cash',
  payment_status text not null default 'pay_at_counter', status text not null default 'new', gateway text check (gateway = any (array['maya','xendit'])),
  customer_id uuid references public.customers(id));
create function private.guard_online() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger t_guard_online before update on public.store_settings for each row execute function private.guard_online();
