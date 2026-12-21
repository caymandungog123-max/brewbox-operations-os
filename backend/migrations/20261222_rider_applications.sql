-- Public rider applications: anyone can apply from the open link; the owner reviews and approves, rejects or blocks.
-- ID, driver's license and live selfie photos sit in a PRIVATE bucket (rider-kyc) read only through short signed links.
-- Approved riders sign in with a code texted to their verified mobile (no password).

create table if not exists public.rider_applications (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'blocked', 'withdrawn')),
  full_name text not null check (char_length(full_name) between 4 and 80),
  birthdate date not null,
  phone text not null check (phone ~ '^09\d{9}$'),
  phone_verified_at timestamptz not null,
  email text check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  address text not null check (char_length(address) between 5 and 160),
  id_type text not null check (char_length(id_type) between 3 and 40),
  vehicle_model text not null check (char_length(vehicle_model) between 2 and 60),
  vehicle_color text not null check (char_length(vehicle_color) between 2 and 30),
  plate_no text not null check (plate_no ~ '^[A-Z0-9]{2,8}$'),
  id_path text not null, license_path text not null, selfie_path text not null,
  checks jsonb not null default '{}'::jsonb,       -- automatic flags: name/birthdate read from the ID, live face, blink, duplicates
  consent_version text not null, consent_at timestamptz not null,
  review_note text check (review_note is null or char_length(review_note) <= 300),
  reviewed_by uuid, reviewed_at timestamptz,
  rider_user_id uuid,
  ip text, user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists rider_applications_status_idx on public.rider_applications (status, created_at desc);
create index if not exists rider_applications_phone_idx on public.rider_applications (phone);
create index if not exists rider_applications_plate_idx on public.rider_applications (plate_no);
alter table public.rider_applications enable row level security;
-- No policies: only the server functions (service role) read or write applications.
revoke all on public.rider_applications from anon, authenticated;

-- Anyone blocked for good: a blocked mobile, plate or name + birthdate can't apply again.
create table if not exists public.rider_blocklist (
  id bigint generated always as identity primary key,
  phone text, plate_no text, full_name text, birthdate date,
  reason text check (reason is null or char_length(reason) <= 300),
  application_id uuid, rider_user_id uuid,
  blocked_by uuid, created_at timestamptz not null default now()
);
alter table public.rider_blocklist enable row level security;
revoke all on public.rider_blocklist from anon, authenticated;

-- Codes texted to applicants and riders (only a hash of the code is kept).
create table if not exists public.rider_otps (
  id uuid primary key default gen_random_uuid(),
  phone text not null, purpose text not null check (purpose in ('apply', 'login')),
  code_hash text not null, attempts int not null default 0,
  expires_at timestamptz not null, consumed_at timestamptz,
  ip text, created_at timestamptz not null default now()
);
create index if not exists rider_otps_phone_idx on public.rider_otps (phone, created_at desc);
alter table public.rider_otps enable row level security;
revoke all on public.rider_otps from anon, authenticated;

alter table public.admins add column if not exists blocked_at timestamptz;
alter table public.admins add column if not exists application_id uuid;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rider-kyc', 'rider-kyc', false, 3145728, array['image/jpeg'])
on conflict (id) do nothing;
