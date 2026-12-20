-- Local stand-in for the live tables the activity log touches (shape copied read-only from live, Dec 20 2026).
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$; do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$; do $$ begin create role supabase_auth_admin nologin; exception when duplicate_object then null; end $$;
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid $$;
grant usage on schema auth, public, private to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null, created_at timestamptz default now(), user_agent text, ip inet);
create table public.admins (user_id uuid primary key, email text not null, name text, role text not null default 'custom', perms text[] not null default '{}', active boolean not null default true,
  last_seen_at timestamptz, duty_lat double precision, duty_lng double precision, duty_at timestamptz, on_duty boolean default false, call_key text);
create function private.is_owner() returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and a.role = 'owner') $$;
create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active) $$;
create table public.customers (id uuid primary key default gen_random_uuid(), name text not null, points int not null default 0, member_token uuid default gen_random_uuid(), notes text, updated_at timestamptz default now());
create table public.points_ledger (id bigint generated always as identity primary key, customer_id uuid not null references public.customers(id) on delete cascade, delta int not null, reason text not null, created_by uuid default auth.uid(), created_at timestamptz not null default now());
create function private.apply_points() returns trigger language plpgsql security definer set search_path = '' as $$ begin update public.customers set points = points + new.delta, updated_at = now() where id = new.customer_id; return new; end $$;
create trigger points_ledger_apply after insert on public.points_ledger for each row execute function private.apply_points();
create table public.orders (id uuid primary key default gen_random_uuid(), ref text, access_token uuid default gen_random_uuid(), status text default 'new', total int, updated_at timestamptz default now(), ready_seen_at timestamptz, archived_at timestamptz);
create table public.products (id text primary key, name text, sizes jsonb, available boolean default true, updated_at timestamptz default now());
create table public.payment_settings (id int primary key default 1, env text, secret_key text, hitpay_api_key text, notify_email text);
insert into public.payment_settings values (1, 'sandbox', 'sk-old', null, 'a@b.c');
alter table public.customers enable row level security; alter table public.orders enable row level security; alter table public.products enable row level security; alter table public.points_ledger enable row level security;
create policy a on public.customers for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy a on public.orders for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy a on public.products for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy a on public.points_ledger for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
insert into public.admins (user_id, email, name, role) values ('00000000-0000-0000-0000-000000000001', 'owner@x', 'Cayman', 'owner'), ('00000000-0000-0000-0000-000000000002', 'cash@x', 'Bryan', 'cashier'), ('00000000-0000-0000-0000-000000000003', 'rider@x', 'Rico', 'rider');
