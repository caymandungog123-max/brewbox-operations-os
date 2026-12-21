-- Local stand-in for the live parts the TBB Wallet touches (shapes read from live, Dec 21 2026), for run_wallet.sh.
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create schema auth; create schema private; create schema extensions; create schema cron;
create extension pgcrypto schema extensions;
create function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub', '')::uuid $$;
grant usage on schema auth, public, private, extensions to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job values (n, s, c) on conflict (jobname) do update set schedule = excluded.schedule returning 1::bigint $$;
create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname = n returning true $$;

create table public.admins (user_id uuid primary key, email text not null, name text, role text not null default 'custom', perms text[] not null default '{}', active boolean not null default true);
create function private.is_owner() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and a.role = 'owner') $$;
create function private.has_perm(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and (a.role = 'owner' or p = any(a.perms))) $$;
create table public.customers (id uuid primary key default gen_random_uuid(), name text not null, phone text not null, email text, points int not null default 0,
  member_token uuid not null default gen_random_uuid(), created_at timestamptz not null default now(), phone_verified_at timestamptz, email_verified_at timestamptz);
create table public.customer_family (id uuid primary key default gen_random_uuid(), customer_id uuid references public.customers(id) on delete cascade, name text, token uuid default gen_random_uuid());
create table public.orders (id uuid primary key default gen_random_uuid(), ref text, customer_id uuid references public.customers(id), total int not null,
  status text not null default 'new', payment_status text not null default 'pending', paid_with text, paid_amount int, paid_at timestamptz);
alter table public.customers enable row level security; alter table public.orders enable row level security;
-- activity log (same columns and lock as live)
create table public.activity_log (id bigint generated always as identity primary key, at timestamptz not null default now(), actor_id uuid, actor_name text, actor_role text,
  action text, area text, thing text, table_name text, record_id text, record_label text, changes jsonb, snapshot jsonb, auto boolean default false, via text);
create function private.audit_secret(k text) returns boolean language sql immutable set search_path = '' as $$
  select k ~ '(secret|_key$|token|salt|hash|jwk|^auth$|p256dh|password|google_sub)' $$;
create function private.audit_mask(r jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(e.key, case when private.audit_secret(e.key) and e.value <> 'null'::jsonb then '"(hidden)"'::jsonb else e.value end), '{}'::jsonb) from jsonb_each(r) e $$;
