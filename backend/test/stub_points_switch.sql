-- Minimal stub of the live schema parts the points switch touches (Dec 17 2026), for run_points_switch.sh.
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public, private to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

create table public.admins (user_id uuid primary key, email text, name text, role text not null default 'owner', perms text[] not null default '{}', active boolean not null default true);
create function private.is_owner() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and a.role = 'owner') $$;
create function private.has_perm(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and (a.role = 'owner' or p = any(a.perms))) $$;

create table public.loyalty_settings (id int primary key, enabled boolean not null default true, points_per_peso numeric, welcome_points int,
  redeem_note text, popup_enabled boolean default false, popup_delay_s int default 8, updated_at timestamptz, tiers jsonb, max_family int default 3,
  pc_enabled boolean not null default false, peso_per_point int not null default 100, redeem_points int not null default 100, redeem_value int not null default 50,
  tier_window_months int default 10, downgrade_notice_days int default 30);
insert into public.loyalty_settings (id, enabled, points_per_peso, welcome_points, pc_enabled, tiers)
  values (1, true, 0.01, 50, true, '{"silver":{"multiplier":1},"gold":{"multiplier":1.25},"platinum":{"multiplier":1.5}}');
alter table public.loyalty_settings enable row level security;
create policy "loyalty settings are public" on public.loyalty_settings for select using (true);
create policy "staff update loyalty settings" on public.loyalty_settings for update to authenticated
  using ((select private.has_perm('customers'))) with check ((select private.has_perm('customers')));
grant select on public.loyalty_settings to anon, authenticated; grant update on public.loyalty_settings to authenticated;

create table public.customers (id uuid primary key default gen_random_uuid(), name text not null, phone text not null, email text, points int not null default 0 check (points >= 0),
  marketing_opt_in boolean default false, created_at timestamptz default now(), updated_at timestamptz, card_no text, tier text default 'silver', tier_since timestamptz,
  tier_down_to text, tier_down_at timestamptz);
create table public.points_ledger (id bigint generated always as identity primary key, customer_id uuid not null references public.customers(id), delta int not null,
  reason text not null, order_ref text, created_by uuid default auth.uid(), created_at timestamptz not null default now());
create table public.customer_family (id uuid primary key default gen_random_uuid(), customer_id uuid, name text, joined_at timestamptz, invite_expires timestamptz, created_at timestamptz default now());
create table public.member_passkeys (id uuid primary key default gen_random_uuid(), customer_id uuid, family_id uuid);
create table public.orders (ref text primary key, customer_id uuid references public.customers(id), total int not null, delivery_fee int, container_fee int,
  payment_status text not null default 'pending', status text not null default 'new', points_awarded boolean not null default false, is_test boolean not null default false);
create table public.store_visits (id bigint generated always as identity primary key, customer_id uuid not null references public.customers(id), amount int not null, created_by uuid);

create function private.ledger_balance() returns trigger language plpgsql security definer set search_path = '' as $$
begin update public.customers set points = points + new.delta where id = new.customer_id; return new; end $$;
create trigger ledger_balance after insert on public.points_ledger for each row execute function private.ledger_balance();

create function private.club_on() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled and pc_enabled from public.loyalty_settings where id = 1), false) $$;
create function private.earn_for(amount integer) returns integer language sql stable security definer set search_path = '' as $$
  select case when s.enabled and coalesce(s.points_per_peso,0) > 0 then floor(amount * s.points_per_peso)::int else 0 end from public.loyalty_settings s where s.id = 1 $$;
create function private.tier_multiplier(t text) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((tiers -> coalesce(t, 'silver') ->> 'multiplier')::numeric, 1) from public.loyalty_settings where id = 1 $$;
create function private.club_points(p_customer uuid, p_spend int) returns int language sql stable security definer set search_path = '' as $$
  select floor(greatest(p_spend, 0)::numeric / s.peso_per_point * private.tier_multiplier(c.tier))::int
  from public.loyalty_settings s, public.customers c where s.id = 1 and c.id = p_customer $$;
create function private.club_status(p uuid) returns jsonb language sql stable as $$ select jsonb_build_object('tier', 'silver') $$;

-- live triggers, live bodies before the switch
create function private.welcome_points() returns trigger language plpgsql security definer set search_path = '' as $$
declare w int;
begin
  select case when enabled then coalesce(welcome_points,0) else 0 end into w from public.loyalty_settings where id = 1;
  if w > 0 then insert into public.points_ledger (customer_id, delta, reason) values (new.id, w, 'Welcome points'); end if;
  return new;
end $$;
create trigger customers_welcome after insert on public.customers for each row execute function private.welcome_points();
create function private.order_points() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger orders_points before update on public.orders for each row execute function private.order_points();
create function private.visit_points() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger store_visits_points after insert on public.store_visits for each row execute function private.visit_points();
create function private.member_me(p_customer uuid, p_family uuid, p_token uuid) returns jsonb language sql as $$ select null::jsonb $$;
