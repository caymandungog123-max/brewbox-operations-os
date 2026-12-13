-- Extra stand-in for the Privilege Club migration, run after stub.sql + 20261207_customer_app.sql.
-- Copied from the live schema on 2026-12-12 (read only): admins roles, has_perm, orders (columns the points logic uses),
-- store_visits, and the live earn_for / order_points / visit_points functions and triggers.
alter table public.admins add column if not exists role text not null default 'owner', add column if not exists perms text[] not null default '{}',
  add column if not exists active boolean not null default true;
create or replace function private.has_perm(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and (a.role = 'owner' or p = any(a.perms))) $$;
grant execute on function private.has_perm(text) to authenticated;
create table public.orders (id uuid primary key default gen_random_uuid(), ref text not null unique, created_at timestamptz not null default now(),
  total int not null, delivery_fee int not null default 0, payment_status text not null default 'pending', status text not null default 'new',
  is_test boolean not null default false, customer_id uuid references public.customers(id), points_awarded boolean not null default false,
  paid_at timestamptz, cancelled_at timestamptz);
drop table if exists public.store_visits;
create table public.store_visits (id bigint generated always as identity primary key, customer_id uuid not null references public.customers(id) on delete cascade,
  amount int not null, payment_method text not null default 'cash', items text, visited_at timestamptz not null default now(), created_by uuid default auth.uid());
create or replace function private.earn_for(amount integer) returns integer language sql stable security definer set search_path = '' as $$
  select case when s.enabled and coalesce(s.points_per_peso,0) > 0 then floor(amount * s.points_per_peso)::int else 0 end from public.loyalty_settings s where s.id = 1 $$;
create or replace function private.order_points() returns trigger language plpgsql security definer set search_path = '' as $$
declare p int;
begin
  if new.payment_status = 'paid' and new.customer_id is not null and not new.points_awarded and not new.is_test then
    p := private.earn_for(new.total);
    new.points_awarded := true;
    if p > 0 then insert into public.points_ledger (customer_id, delta, reason, order_ref) values (new.customer_id, p, 'Order ' || new.ref, new.ref); end if;
  end if;
  return new;
end $$;
create or replace function private.visit_points() returns trigger language plpgsql security definer set search_path = '' as $$
declare p int;
begin
  p := private.earn_for(new.amount);
  if p > 0 then insert into public.points_ledger (customer_id, delta, reason, created_by) values (new.customer_id, p, 'Store visit ₱' || new.amount, new.created_by); end if;
  return new;
end $$;
create trigger orders_points before update on public.orders for each row execute function private.order_points();
create trigger store_visits_points after insert on public.store_visits for each row execute function private.visit_points();
grant select, insert, update, delete on public.orders, public.store_visits to anon, authenticated, service_role;
-- Live tiers value (labels only, no benefits text yet).
update public.loyalty_settings set tiers = '{"silver":{"label":"Silver","benefits":""},"gold":{"label":"Gold","benefits":""},"platinum":{"label":"Platinum","benefits":""}}' where id = 1;
