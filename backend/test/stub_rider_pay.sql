-- Extra live columns the rider pay migration needs (shape copied read-only from live, Dec 22 2026). Load after stub_activity.sql.
alter table public.orders add column order_type text default 'delivery', add column rider_id uuid, add column delivered_at timestamptz, add column delivery_fee int,
  add column voided_at timestamptz, add column payment_status text default 'paid';
create table public.store_settings (id int primary key default 1, delivery boolean default true);
insert into public.store_settings (id) values (1);
create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
insert into public.admins (user_id, email, name, role) values ('00000000-0000-0000-0000-000000000004', 'rider2@x', 'Mia', 'rider');
-- three deliveries made before the migration (one cancelled)
insert into public.orders (ref, rider_id, delivered_at, delivery_fee, status) values
  ('OLD-1', '00000000-0000-0000-0000-000000000003', now() - interval '3 days', 50, 'completed'),
  ('OLD-2', '00000000-0000-0000-0000-000000000003', now() - interval '3 days', 0, 'completed'),
  ('OLD-3', '00000000-0000-0000-0000-000000000003', now() - interval '3 days', 40, 'cancelled');
