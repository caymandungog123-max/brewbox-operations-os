-- Local stand-in for the live tables the rider pay functions touch (shape copied read-only from live, Dec 22 2026).
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$; do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create schema if not exists private; create schema if not exists storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table public.admins (user_id uuid primary key, email text not null, name text, role text not null default 'custom', perms text[] not null default '{}', active boolean not null default true,
  phone text, vehicle text, must_change_password boolean default false, on_duty boolean default false, duty_at timestamptz, call_key text, vehicle_model text, vehicle_color text, plate_no text, photo_path text, blocked_at timestamptz, created_at timestamptz default now());
create table public.orders (id uuid primary key default gen_random_uuid(), ref text, status text default 'new', order_type text default 'delivery', rider_id uuid, delivered_at timestamptz, delivery_fee int,
  voided_at timestamptz, payment_status text default 'paid');
create table public.store_settings (id int primary key default 1, delivery boolean default true);
insert into public.store_settings (id) values (1);
create table public.push_subscriptions (id bigint generated always as identity primary key, order_id uuid, endpoint text unique, p256dh text, auth text, created_at timestamptz default now(), last_error text, rider_id uuid, staff_id uuid);
create table public.delivery_ratings (order_id uuid, rider_id uuid, stars int);
create table public.payment_settings (id int primary key default 1, vapid_public text, vapid_private_jwk jsonb);
insert into public.payment_settings (id) values (1);
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
insert into public.admins (user_id, email, name, role, phone) values ('00000000-0000-0000-0000-000000000001', 'owner@x', 'Cayman', 'owner', null), ('00000000-0000-0000-0000-000000000002', 'cash@x', 'Bryan', 'cashier', null),
  ('00000000-0000-0000-0000-000000000003', 'rico@x', 'Rico Santos', 'rider', '09170000003'), ('00000000-0000-0000-0000-000000000004', 'mia@x', 'Mia Cruz', 'rider', '09170000004');
insert into public.orders (ref, rider_id, delivered_at, delivery_fee, status) values ('OLD-1', '00000000-0000-0000-0000-000000000003', now() - interval '3 days', 50, 'completed');
