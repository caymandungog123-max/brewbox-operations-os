-- 1) Rider journey: store marks READY -> rider's phone pages -> ON MY WAY TO THE STORE -> PICKED UP (+ optional photo) -> GOING (KPI clock starts).
-- 2) Store delivery: the store's own team brings the order (no rider). Owner only, unless the owner switches it on for store staff.
-- 3) Customers can report a problem with a photo within 24 hours of getting their order. Store team only.
alter table public.orders
  add column if not exists to_store_at timestamptz,
  add column if not exists rider_picked_at timestamptz,
  add column if not exists order_photo_path text,
  add column if not exists order_photo_at timestamptz,
  add column if not exists customer_received_at timestamptz,
  add column if not exists rider_prep_notified_at timestamptz,
  add column if not exists rider_ready_notified_at timestamptz;

alter table public.offline_riders add column if not exists is_store boolean not null default false;
create unique index if not exists offline_riders_one_store on public.offline_riders (is_store) where is_store;
insert into public.offline_riders (name, is_store) select 'Our store team', true where not exists (select 1 from public.offline_riders where is_store);
alter table public.store_settings add column if not exists store_delivery_staff boolean not null default false;

create or replace function private.store_delivery_switch_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.store_delivery_staff is distinct from old.store_delivery_staff and (select auth.uid()) is not null and not private.is_owner() then
    raise exception 'Only the owner can change who may use Store delivery.';
  end if;
  return new;
end $$;
drop trigger if exists a_store_delivery_switch on public.store_settings;
create trigger a_store_delivery_switch before update on public.store_settings for each row execute function private.store_delivery_switch_guard();

create or replace function private.offline_rider_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.offline_riders; w text[];
begin
  if new.offline_rider_id is distinct from old.offline_rider_id then
    if new.offline_rider_id is not null then
      if new.order_type <> 'delivery' then raise exception 'Only delivery orders get a rider.'; end if;
      select * into r from public.offline_riders where id = new.offline_rider_id;
      if not found or not r.active then raise exception 'That offline rider is switched off.'; end if;
      if r.is_store and (select auth.uid()) is not null and not private.is_owner()
         and not coalesce((select store_delivery_staff from public.store_settings order by id limit 1), false) then
        raise exception 'Store delivery is for the owner only. The owner can switch it on for the team in Deliveries.';
      end if;
      w := regexp_split_to_array(btrim(r.name), '\s+');
      new.offline_rider_name := case when r.is_store then r.name
        when lower(w[1]) in ('kuya','ate','manong','manang','sir','maam','ma''am') and array_length(w,1) > 1 then w[1] || ' ' || w[2] else w[1] end;
      new.rider_id := null; new.rider_notified_at := null; new.rider_accepted_at := null;
      new.assigned_at := now(); new.out_at := null; new.arrived_at := null;
    else
      new.offline_rider_name := null; new.offline_eta_min := null;
      if new.rider_id is null then new.assigned_at := null; new.out_at := null; new.arrived_at := null; end if;
    end if;
  end if;
  if new.rider_id is not null and old.rider_id is distinct from new.rider_id and new.offline_rider_id is not distinct from old.offline_rider_id then
    new.offline_rider_id := null; new.offline_rider_name := null; new.offline_eta_min := null;
  end if;
  -- a different rider starts the journey again
  if new.rider_id is distinct from old.rider_id or new.offline_rider_id is distinct from old.offline_rider_id then
    new.to_store_at := null; new.rider_picked_at := null; new.order_photo_path := null; new.order_photo_at := null;
    new.rider_prep_notified_at := null; new.rider_ready_notified_at := null;
  end if;
  if old.status = 'ready' and new.status in ('new', 'preparing') then new.rider_ready_notified_at := null; end if; -- undone on the KDS: page again next time
  return new;
end $$;

-- tells the assigned rider "being prepared", then pages them when it's ready
create or replace function private.rider_stage_trg() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.order_type = 'delivery' and new.rider_id is not null and new.out_at is null and new.delivered_at is null
     and new.status in ('preparing', 'ready') and new.status is distinct from old.status then
    begin
      perform net.http_post(url := 'https://ebvwhzchflwdrkgwshsl.supabase.co/functions/v1/dispatch-notify',
        body := jsonb_build_object('order_id', new.id, 'stage', new.status), headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 8000);
    exception when others then null;
    end;
  end if;
  return null;
end $$;
drop trigger if exists z_rider_stage on public.orders;
create trigger z_rider_stage after update of status on public.orders for each row execute function private.rider_stage_trg();

create table if not exists public.order_problems (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  kind text not null check (kind in ('spill', 'wrong_item', 'missing_item', 'quality', 'late', 'other')),
  note text check (note is null or length(note) <= 600),
  photo_path text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_note text check (resolved_note is null or length(resolved_note) <= 300)
);
create index if not exists order_problems_order on public.order_problems (order_id);
create index if not exists order_problems_open on public.order_problems (created_at desc) where resolved_at is null;
alter table public.order_problems enable row level security;
revoke all on public.order_problems from anon, authenticated;
grant select on public.order_problems to authenticated;
grant update (resolved_at, resolved_by, resolved_note) on public.order_problems to authenticated;
drop policy if exists order_problems_read on public.order_problems;
create policy order_problems_read on public.order_problems for select to authenticated using ((select private.has_perm('orders')));
drop policy if exists order_problems_resolve on public.order_problems;
create policy order_problems_resolve on public.order_problems for update to authenticated using ((select private.has_perm('orders'))) with check ((select private.has_perm('orders')));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('order-photos', 'order-photos', false, 3145728, array['image/jpeg', 'image/png', 'image/webp']) on conflict (id) do nothing;
drop policy if exists "staff view order photos" on storage.objects;
create policy "staff view order photos" on storage.objects for select to authenticated using (bucket_id = 'order-photos' and (select private.has_perm('orders')));
revoke all on function private.store_delivery_switch_guard(), private.rider_stage_trg() from public, anon, authenticated;
