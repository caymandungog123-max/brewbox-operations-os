-- Offline riders: riders with no app account (a relative, a hired habal-habal). The owner keeps the list;
-- staff pick one on a delivery. The open pool closes for app riders at once, and the customer sees the rider's
-- first name with an estimated arrival. Staff tap ON THE WAY / DELIVERED in the back office. No rider pay is tracked.
create table if not exists public.offline_riders (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60),
  phone text check (phone is null or phone ~ '^09\d{9}$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
alter table public.offline_riders enable row level security;
revoke all on public.offline_riders from anon;
grant select, insert, update on public.offline_riders to authenticated;
drop policy if exists offline_riders_read on public.offline_riders;
create policy offline_riders_read on public.offline_riders for select to authenticated using ((select private.has_perm('orders')));
drop policy if exists offline_riders_add on public.offline_riders;
create policy offline_riders_add on public.offline_riders for insert to authenticated with check ((select private.is_owner()));
drop policy if exists offline_riders_edit on public.offline_riders;
create policy offline_riders_edit on public.offline_riders for update to authenticated using ((select private.is_owner())) with check ((select private.is_owner()));

alter table public.orders
  add column if not exists offline_rider_id uuid references public.offline_riders(id),
  add column if not exists offline_rider_name text,
  add column if not exists offline_eta_min int check (offline_eta_min is null or offline_eta_min between 3 and 120);

-- an offline rider replaces any app rider; picking one closes the pool and tells the app riders' phones to stop
create or replace function private.offline_rider_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.offline_riders; w text[];
begin
  if new.offline_rider_id is distinct from old.offline_rider_id then
    if new.offline_rider_id is not null then
      if new.order_type <> 'delivery' then raise exception 'Only delivery orders get a rider.'; end if;
      select * into r from public.offline_riders where id = new.offline_rider_id;
      if not found or not r.active then raise exception 'That offline rider is switched off.'; end if;
      w := regexp_split_to_array(btrim(r.name), '\s+');
      new.offline_rider_name := case when lower(w[1]) in ('kuya','ate','manong','manang','sir','maam','ma''am') and array_length(w,1) > 1 then w[1] || ' ' || w[2] else w[1] end; -- "Kuya Loloc", not just "Kuya"
      new.rider_id := null; new.rider_notified_at := null; new.rider_accepted_at := null;
      new.assigned_at := now(); new.out_at := null; new.arrived_at := null;
    else
      new.offline_rider_name := null; new.offline_eta_min := null;
      if new.rider_id is null then new.assigned_at := null; new.out_at := null; new.arrived_at := null; end if;
    end if;
  end if;
  if new.rider_id is not null and old.rider_id is distinct from new.rider_id and new.offline_rider_id is not distinct from old.offline_rider_id then
    new.offline_rider_id := null; new.offline_rider_name := null; new.offline_eta_min := null; -- an app rider took over
  end if;
  return new;
end $$;
drop trigger if exists a1_offline_rider on public.orders;
create trigger a1_offline_rider before update on public.orders for each row execute function private.offline_rider_guard();

-- not for the pool or auto-dispatch while an offline rider has it
create or replace function private.dispatch_ready(o public.orders) returns boolean language sql immutable set search_path = '' as $$
  select o.order_type = 'delivery' and o.status in ('new','preparing','ready') and o.archived_at is null
     and o.delivered_at is null and o.payment_status in ('paid','pay_at_counter') and o.offline_rider_id is null
$$;

create or replace function private.offline_notify_trg() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.offline_rider_id is not null and new.offline_rider_id is distinct from old.offline_rider_id then
    begin
      perform net.http_post(url := 'https://ebvwhzchflwdrkgwshsl.supabase.co/functions/v1/dispatch-notify',
        body := jsonb_build_object('order_id', new.id, 'offline', true), headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 8000);
    exception when others then null;
    end;
  end if;
  return null;
end $$;
drop trigger if exists z_offline_notify on public.orders;
create trigger z_offline_notify after update of offline_rider_id on public.orders for each row execute function private.offline_notify_trg();

-- the customer's order page asks this (with the order's private link token) for the offline rider's name and estimate
create or replace function public.offline_rider_status(p_ref text, p_token text)
returns table (name text, assigned_at timestamptz, out_at timestamptz, eta_at timestamptz, delivered_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.offline_rider_name, o.assigned_at, o.out_at,
         case when o.out_at is null then null else o.out_at + make_interval(mins => coalesce(o.offline_eta_min, 15)) end,
         o.delivered_at
    from public.orders o
   where o.ref = p_ref and o.access_token::text = p_token and o.offline_rider_id is not null and length(coalesce(p_token,'')) >= 16
   limit 1
$$;
revoke all on function public.offline_rider_status(text, text) from public;
grant execute on function public.offline_rider_status(text, text) to anon, authenticated;
