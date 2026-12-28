-- Minimal stand-in for the live schema, for the zone-by-GPS checks (test/run_zone_gps.sh).
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
create schema if not exists private;
create or replace function private.has_perm(p text) returns boolean language sql stable as $$ select coalesce(current_setting('test.perm', true), '') = p $$;
create table public.store_settings (id int primary key, delivery_fee integer not null default 0);
insert into public.store_settings (id) values (1);
create table public.orders (id bigint generated always as identity primary key, status text, order_type text);
