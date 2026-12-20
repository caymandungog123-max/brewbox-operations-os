-- Minimal stub of the live schema parts the catering billing migration touches (Dec 19 2026), for run_catering.sh.
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public, private to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
create publication supabase_realtime;

create table public.admins (user_id uuid primary key, email text, name text, role text not null default 'owner', perms text[] not null default '{}', active boolean not null default true);
create function private.is_owner() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and a.role = 'owner') $$;
create function private.has_perm(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and (a.role = 'owner' or p = any(a.perms))) $$;
create table public.customers (id uuid primary key default gen_random_uuid(), name text, phone text);
create table public.store_settings (id int primary key, accept_hitpay boolean not null default false);
insert into public.store_settings values (1, true);

create table public.catering_settings (id integer primary key default 1 check (id = 1), accepting boolean not null default true, headline text not null default 'Moments with TBB',
  tagline text, intro text, highlights jsonb not null default '[]', packages jsonb not null default '[]', event_types text[] not null default array['Wedding','Other'],
  min_pax int, lead_days int, note text, updated_at timestamptz not null default now(), updated_by uuid, drinks text[], hero_path text, photo2_path text);
insert into public.catering_settings (id) values (1);
alter table public.catering_settings enable row level security;
create policy "anyone reads catering page" on public.catering_settings for select to anon, authenticated using (true);
create policy "store staff edit catering page" on public.catering_settings for update to authenticated using ((select private.has_perm('store')));
grant all on public.catering_settings to anon, authenticated;

create table public.catering_inquiries (id uuid primary key default gen_random_uuid(), ref text not null unique, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  customer_id uuid references public.customers(id) on delete set null, name text not null check (char_length(name) between 2 and 80), phone text not null check (phone ~ '^09[0-9]{9}$'),
  email text, event_type text not null, concept text, celebrants text, event_date date not null, start_time time, hours numeric, venue text not null, city text, pax int not null check (pax between 1 and 10000),
  drinks text[] not null default '{}', sizes text[] not null default '{}', package text, customizations text, notes text,
  status text not null default 'new' check (status in ('new','contacted','quoted','confirmed','completed','declined','cancelled')), status_at timestamptz,
  quote_amount numeric check (quote_amount is null or quote_amount >= 0), staff_note text, handled_by uuid, archived_at timestamptz, consent_at timestamptz not null, consent_version text not null);
alter table public.catering_inquiries enable row level security;
create policy "staff read catering" on public.catering_inquiries for select to authenticated using ((select private.has_perm('customers')));
create policy "staff update catering" on public.catering_inquiries for update to authenticated using ((select private.has_perm('customers')));
grant all on public.catering_inquiries to authenticated;
create function private.catering_touch() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.status is distinct from old.status then new.status_at := now(); new.handled_by := coalesce(auth.uid(), new.handled_by); end if;
  new.name := old.name; new.phone := old.phone; new.consent_at := old.consent_at; new.consent_version := old.consent_version; new.ref := old.ref; new.created_at := old.created_at;
  return new;
end $$;
create trigger catering_touch before update on public.catering_inquiries for each row execute function private.catering_touch();
