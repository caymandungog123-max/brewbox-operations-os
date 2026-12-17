-- "Order another batch": when a customer wants more after ordering (another drink, a container, anything),
-- they place a new, separate order linked to the first one, instead of the team editing the first order.
-- parent_ref = the first order's ref (always the first order, never another batch); batch_no = 2, 3, ...
-- Same table (dine-in), same pickup (take-out), same drop and same rider (delivery, no extra delivery fee).
-- Needs 20261216_containers.sql first (container_fee on orders).
alter table public.orders
  add column if not exists parent_ref text,
  add column if not exists batch_no smallint check (batch_no is null or batch_no between 2 and 20),
  add column if not exists converted_at timestamptz,   -- team turned a dine-in order into take-out
  add column if not exists converted_by text;
create index if not exists orders_parent_ref_idx on public.orders (parent_ref) where parent_ref is not null;

-- A delivery batch rides with the first order's rider. When the first order gets (or changes) its rider,
-- open batches that haven't left yet follow it.
create or replace function private.batch_rider_follow() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.parent_ref is null and new.order_type = 'delivery' and new.rider_id is not null and new.rider_id is distinct from old.rider_id then
    begin
      update public.orders set rider_id = new.rider_id
       where parent_ref = new.ref and order_type = 'delivery' and status in ('new','preparing','ready')
         and out_at is null and delivered_at is null and rider_id is distinct from new.rider_id;
    exception when others then null; -- never block the first order's assignment
    end;
  end if;
  return null;
end $$;
revoke all on function private.batch_rider_follow() from public, anon, authenticated;
drop trigger if exists batch_rider_follow on public.orders;
create trigger batch_rider_follow after update of rider_id on public.orders
  for each row execute function private.batch_rider_follow();

-- Auto-dispatch skips a delivery batch while its first order is still out for the same drop: it follows that order's rider.
create or replace function private.dispatch_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.order_type <> 'delivery' or new.rider_id is not null or not private.dispatch_ready(new) then return null; end if;
  if new.parent_ref is not null and exists (select 1 from public.orders p where p.ref = new.parent_ref and p.order_type = 'delivery'
       and p.status in ('new','preparing','ready') and p.delivered_at is null) then
    -- the first order already has a rider who hasn't left: ride along now (the rider already took this drop, so no new accept step)
    begin
      update public.orders o set rider_id = p.rider_id from public.orders p
       where o.id = new.id and o.rider_id is null and p.ref = new.parent_ref and p.rider_id is not null and p.out_at is null;
    exception when others then null; -- never block the order; the team can still assign a rider by hand
    end;
    return null;
  end if;
  if tg_op = 'INSERT' or old.rider_id is not null or not private.dispatch_ready(old) then perform private.auto_dispatch(new.id); end if;
  return null;
end $$;
