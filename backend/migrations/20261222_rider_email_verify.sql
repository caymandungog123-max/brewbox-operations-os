-- Rider email verification by link (tap "Verify my email"), as a second option next to SMS codes.
create table if not exists public.rider_email_links (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (purpose in ('apply','login')),
  email text not null check (length(email) <= 120),
  phone text,
  token_hash text not null unique,   -- secret in the emailed link (hashed)
  wait_hash text not null unique,    -- secret kept by the page that asked (hashed)
  ip text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  confirmed_at timestamptz,
  consumed_at timestamptz
);
create index if not exists rider_email_links_email_idx on public.rider_email_links (email, created_at);
create index if not exists rider_email_links_ip_idx on public.rider_email_links (ip, created_at);
alter table public.rider_email_links enable row level security;
revoke all on public.rider_email_links from anon, authenticated;

alter table public.rider_applications add column if not exists email_verified_at timestamptz;
alter table public.rider_applications alter column phone_verified_at drop not null;
alter table public.rider_applications drop constraint if exists rider_applications_verified_chk;
alter table public.rider_applications add constraint rider_applications_verified_chk
  check (phone_verified_at is not null or (email_verified_at is not null and email is not null));

-- Sender address for Resend once a domain is verified there (e.g. 'The Brew Box <verify@thebrewbox.ph>').
alter table public.payment_settings add column if not exists email_from text;

-- 2026-12-22 13:10: Cayman dropped SMS/email checks from the rider application; the owner approves every rider.
alter table public.rider_applications drop constraint if exists rider_applications_verified_chk;

-- 2026-12-22 17:20: independent rider terms acceptance (required to apply)
alter table public.rider_applications add column if not exists terms_version text;
alter table public.rider_applications add column if not exists terms_at timestamptz;
