-- Local stand-in for the parts of the live Supabase schema the customer-app migration touches (copied 2026-12-07, read-only).
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$; do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$; do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema private to anon, authenticated, service_role;
create table public.admins (user_id uuid primary key, email text not null, must_change_password boolean not null default true, created_at timestamptz not null default now());
create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.admins a where a.user_id = (select auth.uid())) $$;
create table public.loyalty_settings (id int primary key default 1, enabled boolean not null default false, points_per_peso numeric, welcome_points int, redeem_note text,
  popup_enabled boolean not null default true, popup_delay_s int not null default 8, updated_at timestamptz not null default now());
insert into public.loyalty_settings (enabled, points_per_peso, welcome_points) values (true, 0.05, 20);
create table public.customers (id uuid primary key default gen_random_uuid(), name text not null, phone text not null unique, email text, birthday date,
  member_token uuid not null default gen_random_uuid() unique, consent_privacy_at timestamptz not null, consent_version text not null,
  marketing_opt_in boolean not null default false, points int not null default 0 check (points >= 0), notes text, source text not null default 'website',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists public.store_visits (id bigint generated always as identity primary key, customer_id uuid);
create table public.points_ledger (id bigint generated always as identity primary key, customer_id uuid not null references public.customers(id) on delete cascade,
  delta int not null, reason text not null, order_ref text, created_by uuid default auth.uid(), created_at timestamptz not null default now());
create function private.apply_points() returns trigger language plpgsql security definer set search_path = '' as $$
begin update public.customers set points = points + new.delta, updated_at = now() where id = new.customer_id; return new;
exception when check_violation then raise exception 'Not enough points: that would make the balance negative.'; end $$;
create function private.welcome_points() returns trigger language plpgsql security definer set search_path = '' as $$
declare w int; begin select case when enabled then coalesce(welcome_points,0) else 0 end into w from public.loyalty_settings where id = 1;
if w > 0 then insert into public.points_ledger (customer_id, delta, reason) values (new.id, w, 'Welcome points'); end if; return new; end $$;
create trigger points_ledger_apply after insert on public.points_ledger for each row execute function private.apply_points();
create trigger customers_welcome after insert on public.customers for each row execute function private.welcome_points();
alter table public.customers enable row level security; alter table public.loyalty_settings enable row level security; alter table public.points_ledger enable row level security;
create policy "admins read customers" on public.customers for select to authenticated using ((select private.is_admin()));
create policy "admins update customers" on public.customers for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "loyalty settings are public" on public.loyalty_settings for select to anon, authenticated using (true);
create policy "admins update loyalty settings" on public.loyalty_settings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
-- Supabase's default grants: table privileges for API roles, RLS decides. customers has column grants only (migration customers_column_grants).
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
revoke update on public.customers from authenticated; grant update (name, email, birthday, notes, marketing_opt_in, updated_at) on public.customers to authenticated;
insert into public.customers (name, phone, consent_privacy_at, consent_version) values ('Existing Member', '09170000001', now(), '2026-12-02');
