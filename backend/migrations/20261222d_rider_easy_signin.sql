-- Easy rider sign-in.
-- 1. Setup link: when the owner approves a rider (or resets their login), the back office makes a one-time link.
--    The rider taps it, agrees to the privacy notice, takes the suggested password (or types their own) and is in.
-- 2. Riders sign in with their MOBILE NUMBER and password; failed tries are counted so nobody can guess passwords.
-- 3. Each rider's privacy agreement is recorded (when and which version).
-- Passwords are never stored by us: Supabase keeps only a scrambled version (a hash), so nobody, the owner included,
-- can read one. The owner can always make a new temporary password and setup link instead.
-- Safe to run twice.

alter table public.admins add column if not exists privacy_consent_at timestamptz;
alter table public.admins add column if not exists privacy_consent_version text;

create table if not exists public.rider_setup_links (
  id bigint generated always as identity primary key,
  rider_id uuid not null references public.admins(user_id) on delete cascade,
  token_hash text not null unique,
  created_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists rider_setup_links_rider on public.rider_setup_links (rider_id, created_at desc);

create table if not exists public.rider_login_fails (
  id bigint generated always as identity primary key,
  login text not null,
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists rider_login_fails_login on public.rider_login_fails (login, created_at);
create index if not exists rider_login_fails_ip on public.rider_login_fails (ip, created_at);

alter table public.rider_setup_links enable row level security;
alter table public.rider_login_fails enable row level security;
revoke all on public.rider_setup_links, public.rider_login_fails from anon, authenticated;
