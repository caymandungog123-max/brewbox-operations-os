-- Auto-dispatch: riders go "On duty", the nearest free rider gets each delivery automatically,
-- unclaimed deliveries sit in an open pool any active rider can accept.
alter table public.admins
  add column if not exists on_duty boolean not null default false,
  add column if not exists duty_lat double precision,
  add column if not exists duty_lng double precision,
  add column if not exists duty_at timestamptz,
  add column if not exists call_key text not null default replace(gen_random_uuid()::text, '-', '');
alter table public.orders
  add column if not exists rider_notified_at timestamptz,
  add column if not exists pool_notified_at timestamptz,
  add column if not exists delivery_consent_at timestamptz,
  add column if not exists delivery_consent_v text check (delivery_consent_v is null or length(delivery_consent_v) <= 20);
alter table public.store_settings add column if not exists auto_dispatch boolean not null default true;

-- duty fields and call key are written only by the rider API / owner tools (service role)
create or replace function private.admins_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('postgres','service_role','supabase_admin') then return new; end if;
  if new.role is distinct from old.role or new.perms is distinct from old.perms
     or new.active is distinct from old.active or new.email is distinct from old.email
     or new.user_id is distinct from old.user_id or new.created_by is distinct from old.created_by
     or new.on_duty is distinct from old.on_duty or new.duty_lat is distinct from old.duty_lat or new.duty_lng is distinct from old.duty_lng
     or new.duty_at is distinct from old.duty_at or new.call_key is distinct from old.call_key then
    raise exception 'Only the owner can change team access.';
  end if;
  return new;
end $$;

-- is this delivery ready to hand to a rider? (paid online, or cash on delivery; still open)
create or replace function private.dispatch_ready(o public.orders) returns boolean language sql immutable set search_path = '' as $$
  select o.order_type = 'delivery' and o.status in ('new','preparing','ready') and o.archived_at is null
     and o.delivered_at is null and o.payment_status in ('paid','pay_at_counter')
$$;

-- nearest free on-duty rider to the store (pickup point); fewest active deliveries first; skips riders who declined this order
create or replace function private.pick_rider(p_order uuid) returns uuid language sql stable security definer set search_path = '' as $$
  with st as (select store_lat, store_lng from public.store_settings limit 1),
  loads as (select rider_id, count(*) n from public.orders where order_type = 'delivery' and rider_id is not null
              and status in ('new','preparing','ready') and delivered_at is null group by rider_id)
  select a.user_id from public.admins a cross join st left join loads l on l.rider_id = a.user_id
  where a.role = 'rider' and a.active and a.on_duty and a.duty_at > now() - interval '15 minutes'
    and coalesce(l.n, 0) < 3
    and not exists (select 1 from public.delivery_events e where e.order_id = p_order and e.rider_id = a.user_id and e.kind = 'declined')
  order by coalesce(l.n, 0),
    case when a.duty_lat is null or st.store_lat is null then 1e9
      else 6371000 * 2 * asin(sqrt(power(sin(radians(a.duty_lat - st.store_lat) / 2), 2)
        + cos(radians(st.store_lat)) * cos(radians(a.duty_lat)) * power(sin(radians(a.duty_lng - st.store_lng) / 2), 2))) end,
    a.duty_at desc
  limit 1
$$;

create or replace function private.notify_dispatch(p_order uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(url := 'https://ebvwhzchflwdrkgwshsl.supabase.co/functions/v1/dispatch-notify',
    body := jsonb_build_object('order_id', p_order), headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 8000);
exception when others then null; -- a failed alert never blocks an order
end $$;

create or replace function private.auto_dispatch(p_order uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare o public.orders; r uuid;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or o.rider_id is not null or not private.dispatch_ready(o) then return null; end if;
  if coalesce((select auto_dispatch from public.store_settings limit 1), true) then r := private.pick_rider(p_order); end if;
  if r is not null then
    perform set_config('tbb.actor', 'system', true);
    update public.orders set rider_id = r, rider_notified_at = null where id = p_order and rider_id is null;
    perform set_config('tbb.actor', '', true);
  end if;
  perform private.notify_dispatch(p_order); -- assigned rider gets a ringing alert; otherwise the open pool is announced
  return r;
end $$;

create or replace function private.dispatch_trg() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.order_type <> 'delivery' or new.rider_id is not null or not private.dispatch_ready(new) then return null; end if;
  if tg_op = 'INSERT' or old.rider_id is not null or not private.dispatch_ready(old) then perform private.auto_dispatch(new.id); end if;
  return null;
end $$;
drop trigger if exists z_auto_dispatch on public.orders;
create trigger z_auto_dispatch after insert or update on public.orders for each row execute function private.dispatch_trg();

-- a rider coming on duty picks up waiting deliveries
create or replace function private.duty_trg() returns trigger language plpgsql security definer set search_path = '' as $$
declare x record;
begin
  if new.role = 'rider' and new.active and new.on_duty and not coalesce(old.on_duty, false) then
    for x in select id from public.orders o where o.order_type = 'delivery' and o.rider_id is null and private.dispatch_ready(o) order by created_at loop
      perform private.auto_dispatch(x.id);
    end loop;
  end if;
  return null;
end $$;
drop trigger if exists z_duty_dispatch on public.admins;
create trigger z_duty_dispatch after update of on_duty on public.admins for each row execute function private.duty_trg();

-- assignment log says who assigned: store staff, the system (auto) or the rider (accepted / declined)
create or replace function private.delivery_sync() returns trigger language plpgsql security definer set search_path = '' as $$
declare who text := coalesce(nullif(current_setting('tbb.actor', true), ''), 'store');
begin
  if new.order_type <> 'delivery' then return new; end if;
  if tg_op = 'INSERT' then
    insert into public.delivery_tracks (order_id) values (new.id) on conflict do nothing;
    return new;
  end if;
  if new.rider_id is distinct from old.rider_id then
    update public.delivery_tracks set rider_id = new.rider_id, rider_lat = null, rider_lng = null, rider_acc = null, rider_heading = null, rider_speed = null, rider_at = null where order_id = new.id;
    if who <> 'rider' then -- the rider API writes its own accepted/declined event
      insert into public.delivery_events (order_id, rider_id, actor, actor_id, kind) values (new.id, new.rider_id, who, auth.uid(),
        case when old.rider_id is null then (case when who = 'system' then 'auto_assigned' else 'assigned' end) when new.rider_id is null then 'unassigned' else 'reassigned' end);
    end if;
  end if;
  if new.status in ('completed','cancelled') and old.status is distinct from new.status then
    update public.delivery_tracks set cust_lat = null, cust_lng = null, cust_acc = null, rider_lat = null, rider_lng = null, rider_acc = null, rider_heading = null, rider_speed = null,
      cust_sharing = case when cust_sharing = 'sharing' then 'stopped' else cust_sharing end, ended_at = now() where order_id = new.id;
    insert into public.delivery_events (order_id, rider_id, actor, kind) values (new.id, new.rider_id, 'system', 'tracking_stopped');
  end if;
  return new;
end $$;

revoke all on function private.pick_rider(uuid), private.auto_dispatch(uuid), private.notify_dispatch(uuid), private.dispatch_ready(public.orders) from public, anon, authenticated;
