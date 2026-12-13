-- Extra stand-in for the Phase 4 marketing + rider migration, run after stub.sql + 20261207_customer_app.sql.
-- Copied from the live schema on 2026-12-14 (read only): admins roles/perms/rider columns, orders, auth.users, storage.
create table if not exists auth.users (id uuid primary key);
alter table public.admins add column if not exists role text not null default 'owner', add column if not exists perms text[] not null default '{}',
  add column if not exists active boolean not null default true, add column if not exists name text, add column if not exists phone text, add column if not exists vehicle text;
alter table public.admins add constraint admins_perms_check check (perms <@ array['orders','backdate','menu','customers','store','exports','payments','deliver','purchasing','purchase_approve']::text[]);
create or replace function private.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active) $$;
create or replace function private.is_owner() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and a.role = 'owner') $$;
create or replace function private.has_perm(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and (a.role = 'owner' or p = any(a.perms))) $$;
grant execute on function private.has_perm(text), private.is_owner(), private.is_admin() to authenticated;
alter table public.customers add column if not exists tier text;
create table if not exists public.orders (id uuid primary key default gen_random_uuid(), ref text not null unique, created_at timestamptz not null default now(),
  total int not null default 0, status text not null default 'new', customer_id uuid references public.customers(id), rider_id uuid, delivered_at timestamptz);
create schema if not exists storage;
create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated;
create table if not exists public.payment_settings (id int primary key default 1, resend_api_key text, notify_email text);
alter table public.payment_settings enable row level security;
