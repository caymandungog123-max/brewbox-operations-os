-- Local stand-in for the parts of the live schema the purchasing migration touches (copied 2026-12-12, read only):
-- API roles, auth.uid(), the admins table with its role and permission checks, and the live has_perm / is_admin / is_owner helpers.
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public, private to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;
create table public.admins (user_id uuid primary key, email text not null, name text, role text not null default 'owner', perms text[] not null default '{}',
  active boolean not null default true, created_at timestamptz not null default now(),
  constraint admins_perms_check check (perms <@ array['orders','backdate','menu','customers','store','exports','payments','deliver']::text[]),
  constraint admins_role_check check (role = any (array['owner','manager','cashier','marketing','custom','rider'])));
create function private.has_perm(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and (a.role = 'owner' or p = any(a.perms))) $$;
create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active) $$;
create function private.is_owner() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and a.role = 'owner') $$;
grant execute on function private.has_perm(text), private.is_admin(), private.is_owner() to authenticated;
-- Supabase's default grants: table privileges for API roles, RLS decides.
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
grant select, insert, update, delete on public.admins to authenticated, service_role;
