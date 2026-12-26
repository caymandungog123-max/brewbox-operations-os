-- Minimal stub of the live tables the email-code migration touches (local tests only).
create schema if not exists extensions; create extension if not exists pgcrypto schema extensions;
create schema if not exists private;
create table public.customers (id uuid primary key default gen_random_uuid(), name text, phone text unique, email text, member_token uuid unique default gen_random_uuid(),
  phone_verified_at timestamptz, email_verified_at timestamptz);
create table public.customer_family (customer_id uuid, token uuid, joined_at timestamptz);
create table public.member_otps (id uuid primary key default gen_random_uuid(), customer_id uuid, channel text, purpose text, target text, code_hash text,
  attempts smallint default 0, expires_at timestamptz default now() + interval '10 minutes', consumed_at timestamptz, created_at timestamptz default now());
create table public.store_settings (id int primary key, require_account boolean default false, require_email_verified boolean default false);
create table public.payment_settings (id int primary key, semaphore_api_key text, semaphore_sender text, resend_api_key text);
create table public.orders (id serial primary key, customer_id uuid, entry_source text default 'web');
create table private.sms_watch (id int default 1, req_id bigint, checked_at timestamptz, done_at timestamptz);
insert into public.store_settings (id) values (1); insert into public.payment_settings (id) values (1); insert into private.sms_watch values (1, null, null, null);
-- old trigger function name so the migration replaces it; trigger wired like live
create function private.orders_require_verified() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger orders_require_verified before insert on public.orders for each row execute function private.orders_require_verified();
