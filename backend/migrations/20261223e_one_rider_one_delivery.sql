-- Every free On-duty rider sees a new delivery; the first to accept gets it. One rider, one delivery at a time (batches of the same order travel together).
create or replace function private.rider_one_job() returns trigger language plpgsql security definer set search_path = '' as $$
declare other text;
begin
  if new.rider_id is not null and new.rider_id is distinct from old.rider_id then
    perform pg_advisory_xact_lock(hashtextextended('rider:' || new.rider_id::text, 0)); -- two taps at the same moment can't both win
    select o.ref into other from public.orders o
     where o.rider_id = new.rider_id and o.id <> new.id and o.order_type = 'delivery' and o.status in ('new','preparing','ready')
       and o.delivered_at is null and o.voided_at is null and o.archived_at is null
       and coalesce(o.parent_ref, o.ref) <> coalesce(new.parent_ref, new.ref) limit 1;
    if other is not null then raise exception 'This rider is still on another delivery (%). One delivery at a time.', other; end if;
  end if;
  return new;
end $$;
revoke all on function private.rider_one_job() from public, anon, authenticated;
drop trigger if exists rider_one_job on public.orders;
create trigger rider_one_job before update of rider_id on public.orders for each row execute function private.rider_one_job();

-- nearest-rider mode (if the owner ever switches it back on) also gives only to a free rider
create or replace function private.pick_rider(p_order uuid) returns uuid language sql stable security definer set search_path = '' as $$
  with st as (select store_lat, store_lng from public.store_settings limit 1)
  select a.user_id from public.admins a cross join st
  where a.role = 'rider' and a.active and a.on_duty and a.duty_at > now() - interval '15 minutes'
    and not exists (select 1 from public.orders o where o.rider_id = a.user_id and o.order_type = 'delivery' and o.status in ('new','preparing','ready') and o.delivered_at is null and o.voided_at is null and o.archived_at is null)
    and not exists (select 1 from public.delivery_events e where e.order_id = p_order and e.rider_id = a.user_id and e.kind = 'declined')
  order by case when a.duty_lat is null or st.store_lat is null then 1e9
      else 6371000 * 2 * asin(sqrt(power(sin(radians(a.duty_lat - st.store_lat) / 2), 2)
        + cos(radians(st.store_lat)) * cos(radians(a.duty_lat)) * power(sin(radians(a.duty_lng - st.store_lng) / 2), 2))) end,
    a.duty_at desc
  limit 1
$$;

update public.store_settings set auto_dispatch = false;
