-- Take-out & delivery containers.
-- The back office keeps a list of containers (photo, name, price). Each menu item can name the containers it goes out in.
-- place-order adds them automatically to take-out and delivery orders as clearly named lines (kind = 'container'),
-- priced from this table — never from the browser. The team can add extra containers to an open order via admin-api.

create table if not exists public.containers (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 2 and 60),
  price integer not null check (price between 0 and 500),
  image_path text check (image_path is null or image_path ~ '^containers/[A-Za-z0-9._-]{1,80}$'),
  note text check (note is null or char_length(note) <= 80),
  active boolean not null default true,
  sort integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.containers enable row level security;
grant select on public.containers to anon, authenticated;
grant insert, update, delete on public.containers to authenticated;

drop policy if exists "active containers are public" on public.containers;
create policy "active containers are public" on public.containers for select to anon using (active);
drop policy if exists "signed-in read containers" on public.containers;
create policy "signed-in read containers" on public.containers for select to authenticated
  using (active or (select private.has_perm('menu')) or (select private.has_perm('orders')));
drop policy if exists "menu staff add containers" on public.containers;
create policy "menu staff add containers" on public.containers for insert to authenticated with check ((select private.has_perm('menu')));
drop policy if exists "menu staff edit containers" on public.containers;
create policy "menu staff edit containers" on public.containers for update to authenticated
  using ((select private.has_perm('menu'))) with check ((select private.has_perm('menu')));
drop policy if exists "menu staff delete containers" on public.containers;
create policy "menu staff delete containers" on public.containers for delete to authenticated using ((select private.has_perm('menu')));

-- Which containers each item goes out in: [{"id": 3, "qty": 1}, ...] (per item ordered)
alter table public.products add column if not exists containers jsonb not null default '[]'::jsonb;
do $$ begin
  alter table public.products add constraint products_containers_array check (jsonb_typeof(containers) = 'array' and jsonb_array_length(containers) <= 4);
exception when duplicate_object then null; end $$;

-- What the customer pays for containers (already inside total). container_due = extra the team added after the order was paid.
alter table public.orders add column if not exists container_fee integer not null default 0 check (container_fee >= 0);
alter table public.orders add column if not exists container_due integer not null default 0 check (container_due >= 0);

-- Container photos: menu staff may upload into site-media/containers/ only.
drop policy if exists "menu staff upload container photos" on storage.objects;
create policy "menu staff upload container photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'site-media' and name like 'containers/%' and (select private.has_perm('menu')));

-- Points: containers (like delivery) don't earn points.
create or replace function private.order_points() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p int; earned int; bal int; club boolean := private.club_on();
begin
  if new.payment_status = 'paid' and new.customer_id is not null and not new.points_awarded and not new.is_test then
    p := case when club then private.club_points(new.customer_id, new.total - coalesce(new.delivery_fee, 0) - coalesce(new.container_fee, 0)) else private.earn_for(new.total - coalesce(new.container_fee, 0)) end;
    new.points_awarded := true;
    if p > 0 then insert into public.points_ledger (customer_id, delta, reason, order_ref) values (new.customer_id, p, 'Order ' || new.ref, new.ref); end if;
  end if;
  -- Refunded or cancelled after points were given: take the order's points back, never below a zero balance.
  if club and tg_op = 'UPDATE' and new.points_awarded and new.customer_id is not null
     and ((new.payment_status = 'refunded' and old.payment_status is distinct from 'refunded')
       or (new.status = 'cancelled' and old.status is distinct from 'cancelled'))
     and not exists (select 1 from public.points_ledger where order_ref = new.ref and reason like 'Reversed:%') then
    select coalesce(sum(delta), 0) into earned from public.points_ledger where order_ref = new.ref and customer_id = new.customer_id and delta > 0;
    select points into bal from public.customers where id = new.customer_id;
    earned := least(earned, coalesce(bal, 0));
    if earned > 0 then
      insert into public.points_ledger (customer_id, delta, reason, order_ref)
      values (new.customer_id, -earned, 'Reversed: order ' || new.ref || case when new.payment_status = 'refunded' then ' refunded' else ' cancelled' end, new.ref);
    end if;
  end if;
  return new;
end $$;
