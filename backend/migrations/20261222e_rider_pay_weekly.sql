-- Rider pay, part 2 (Cayman, 2026-12-22):
-- 1. Weekly pay day: every delivery from one pay day up to the day before the next is paid on the next pay day
--    (default Monday: deliveries Mon..Sun are paid the following Monday; a delivery made on pay-day morning waits a week).
--    The old rule (same day / next day / 2 / 3 / 7 days later) stays as the other choice.
-- 2. Each delivery's pay line keeps its barangay / area, so rider and owner see e.g. 3 deliveries = ₱60 = ₱20 + ₱20 + ₱20.
-- 3. Riders can save their GCash number, name and QR (optional: a rider can still deliver without it).
-- 4. An announcement on the rider pay screen that the owner can edit.
-- Safe to run twice.
alter table public.store_settings add column if not exists rider_payout_mode text not null default 'days';
alter table public.store_settings add column if not exists rider_payout_weekday int not null default 1; -- 0 Sunday .. 6 Saturday
alter table public.store_settings add column if not exists rider_pay_notice text;
do $$ begin
  alter table public.store_settings add constraint rider_pay_weekly_ok check (rider_payout_mode in ('days', 'weekly') and rider_payout_weekday between 0 and 6 and (rider_pay_notice is null or length(rider_pay_notice) <= 1500));
exception when duplicate_object then null; end $$;

alter table public.admins add column if not exists gcash_number text;
alter table public.admins add column if not exists gcash_name text;
alter table public.admins add column if not exists gcash_qr_path text;
alter table public.admins add column if not exists gcash_updated_at timestamptz;

alter table public.rider_earnings add column if not exists zone text;
update public.rider_earnings e set zone = o.delivery_zone from public.orders o where o.id = e.order_id and e.zone is null and o.delivery_zone is not null;

-- When a delivery's pay is released, by the current rule.
create or replace function private.rider_release_for(earned timestamptz) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case when coalesce(s.rider_payout_mode, 'days') = 'weekly' then
      (((earned at time zone 'Asia/Manila')::date
        + ((coalesce(s.rider_payout_weekday, 1) - extract(dow from (earned at time zone 'Asia/Manila')::date)::int + 6) % 7) + 1)
        + coalesce(s.rider_payout_time, '13:00'::time)) at time zone 'Asia/Manila'
    else private.rider_release_at(earned, coalesce(s.rider_payout_days, 1), coalesce(s.rider_payout_time, '13:00'::time)) end
  from (select * from public.store_settings order by id limit 1) s
$$;
revoke all on function private.rider_release_for(timestamptz) from public, anon, authenticated;

create or replace function private.rider_earning_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s record; e record; pct int; amt numeric(10,2); gone boolean;
begin
  if new.order_type is distinct from 'delivery' or new.rider_id is null or new.delivered_at is null then return new; end if;
  if not exists (select 1 from public.admins where user_id = new.rider_id) then return new; end if; -- rider account removed
  gone := new.status = 'cancelled' or new.voided_at is not null or new.payment_status in ('refunded', 'cancelled');
  select * into e from public.rider_earnings where order_id = new.id;
  if e.id is not null and e.payout_id is not null then return new; end if; -- already paid out: leave it
  if gone then
    if e.id is not null and not e.void then update public.rider_earnings set void = true, void_reason = 'Order ' || coalesce(new.status, '') || case when new.voided_at is not null then ' (voided)' else '' end where id = e.id; end if;
    return new;
  end if;
  select rider_share_pct into s from public.store_settings order by id limit 1;
  pct := coalesce(e.share_pct, s.rider_share_pct, 100);
  amt := round(coalesce(new.delivery_fee, 0) * pct / 100.0, 2);
  if e.id is null then
    insert into public.rider_earnings (order_id, rider_id, ref, delivery_fee, share_pct, amount, earned_at, release_at, zone)
    values (new.id, new.rider_id, new.ref, coalesce(new.delivery_fee, 0), pct, amt, new.delivered_at, private.rider_release_for(new.delivered_at), new.delivery_zone)
    on conflict (order_id) do nothing;
  else
    update public.rider_earnings set rider_id = new.rider_id, delivery_fee = coalesce(new.delivery_fee, 0), amount = amt, void = false, void_reason = null, zone = coalesce(new.delivery_zone, zone)
     where id = e.id and payout_id is null
       and (rider_id, delivery_fee, amount, void, zone) is distinct from (new.rider_id, coalesce(new.delivery_fee, 0), amt, false, coalesce(new.delivery_zone, e.zone));
  end if;
  return new;
exception when others then -- pay bookkeeping must never block an order from being saved
  raise warning 'rider pay not recorded for order %: %', new.ref, sqlerrm;
  return new;
end $$;
revoke all on function private.rider_earning_sync() from public, anon, authenticated;

-- After the owner changes the pay rule: give every not-yet-released, unpaid delivery the new release time
-- (pay the owner moved by hand keeps its time). Returns how many changed.
create or replace function public.rider_pay_reschedule() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.rider_earnings set release_at = private.rider_release_for(earned_at)
   where payout_id is null and not void and moved_at is null and release_at > now()
     and release_at is distinct from private.rider_release_for(earned_at);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.rider_pay_reschedule() from public, anon, authenticated;
grant execute on function public.rider_pay_reschedule() to service_role;
