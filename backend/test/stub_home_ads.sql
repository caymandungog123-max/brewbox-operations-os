-- Minimal stand-in for the live schema, for the home banner ad checks (test/run_home_ads.sh). Live shapes copied Jan 2 2027 (read-only).
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create schema if not exists auth; create schema if not exists private;
grant usage on schema public, private, auth to anon, authenticated, service_role;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
-- the test sets test.owner to 'yes' for the Owner
create or replace function private.is_owner() returns boolean language sql stable security definer as $$ select coalesce(current_setting('test.owner', true), '') = 'yes' $$;
grant execute on function private.is_owner() to anon, authenticated;
create table public.store_settings (id int primary key, ordering_open boolean not null default true);
insert into public.store_settings (id) values (1);
create table public.orders (id uuid primary key default gen_random_uuid(), ref text unique, access_token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(), total int not null default 0, status text not null default 'new', voided_at timestamptz, is_test boolean not null default false);
revoke all on public.orders from anon, authenticated;
alter table public.store_settings enable row level security;
create policy "settings are public" on public.store_settings for select using (true);
revoke all on public.store_settings from anon, authenticated;
grant select (id, ordering_open) on public.store_settings to anon, authenticated;
