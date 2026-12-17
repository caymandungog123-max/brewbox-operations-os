-- Rider KPI: every delivery's real travel time (store -> customer) judged against the Google Maps estimate
-- taken the moment the rider taps "Start delivery".
--   actual  = out_at -> arrived_at (or delivered_at when the rider skipped "Arrived")
--   verdict = on_time when actual <= estimate + grace, otherwise late
-- Until a Google Maps key is added, the estimate falls back to the checkout road distance at kpi_fallback_kmh
-- (est_source = 'store_estimate'), so the record works from day one. Customers never see this table.
alter table public.store_settings
  add column if not exists kpi_grace_min smallint not null default 0 check (kpi_grace_min between 0 and 30),
  add column if not exists kpi_fallback_kmh smallint not null default 25 check (kpi_fallback_kmh between 5 and 80);

-- owner's private note on a rider (back office only)
alter table public.admins add column if not exists rider_note text check (rider_note is null or length(rider_note) <= 300);

-- the owner can hide an unfair or rude comment from other customers (the stars still count)
alter table public.delivery_ratings add column if not exists hidden boolean not null default false;

create table if not exists public.delivery_kpi (
  order_id uuid primary key references public.orders(id) on delete cascade,
  rider_id uuid not null,
  out_at timestamptz not null,
  est_sec integer check (est_sec is null or est_sec > 0),
  est_m integer,
  est_source text not null default 'none' check (est_source in ('google', 'store_estimate', 'none')),
  est_at timestamptz,
  grace_sec integer not null default 0,
  arrived_at timestamptz,
  actual_sec integer,
  over_sec integer,
  verdict text check (verdict in ('on_time', 'late', 'no_estimate')),
  void boolean not null default false, -- order cancelled after the rider left: not counted
  created_at timestamptz not null default now()
);
create index if not exists delivery_kpi_rider on public.delivery_kpi (rider_id, out_at desc);
alter table public.delivery_kpi enable row level security;
drop policy if exists "staff read delivery kpi" on public.delivery_kpi;
create policy "staff read delivery kpi" on public.delivery_kpi for select to authenticated
  using ((select private.has_perm('orders')) or (select private.is_owner()));
revoke insert, update, delete on public.delivery_kpi from anon, authenticated;
revoke all on public.delivery_kpi from anon;
grant select on public.delivery_kpi to authenticated;

-- works out time, minutes over and the verdict whenever a KPI row is written
create or replace function private.kpi_judge() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.arrived_at is null then new.actual_sec := null; new.over_sec := null; new.verdict := null; return new; end if;
  new.actual_sec := greatest(0, round(extract(epoch from new.arrived_at - new.out_at)))::int;
  if new.est_sec is null then new.over_sec := null; new.verdict := 'no_estimate';
  else
    new.over_sec := new.actual_sec - new.est_sec;
    new.verdict := case when new.actual_sec <= new.est_sec + new.grace_sec then 'on_time' else 'late' end;
  end if;
  return new;
end $$;
drop trigger if exists a_kpi_judge on public.delivery_kpi;
create trigger a_kpi_judge before insert or update on public.delivery_kpi for each row execute function private.kpi_judge();

-- store estimate from the checkout road distance (used until / unless Google answers)
create or replace function private.kpi_fallback_sec(p_km numeric) returns integer language sql stable security definer set search_path = '' as $$
  select case when p_km is null or p_km <= 0 then null
    else greatest(180, round(p_km / greatest(coalesce((select kpi_fallback_kmh from public.store_settings limit 1), 25), 5) * 3600) + 120)::int end
$$;

-- follows the order: opens the record when the rider leaves, closes it when they arrive, voids it on cancel
create or replace function private.kpi_sync() returns trigger language plpgsql security definer set search_path = '' as $$
declare est integer; reach timestamptz;
begin
  if new.order_type <> 'delivery' then return null; end if;
  if new.out_at is not null and new.rider_id is not null and (old.out_at is null or tg_op = 'INSERT') then
    est := private.kpi_fallback_sec(new.drop_km);
    insert into public.delivery_kpi (order_id, rider_id, out_at, est_sec, est_m, est_source, est_at, grace_sec)
    values (new.id, new.rider_id, new.out_at, est, case when new.drop_km is null then null else round(new.drop_km * 1000)::int end,
            case when est is null then 'none' else 'store_estimate' end, case when est is null then null else now() end,
            coalesce((select kpi_grace_min from public.store_settings limit 1), 0) * 60)
    on conflict (order_id) do nothing;
  end if;
  reach := coalesce(new.arrived_at, new.delivered_at);
  if reach is not null and (tg_op = 'INSERT' or reach is distinct from coalesce(old.arrived_at, old.delivered_at)) then
    update public.delivery_kpi set arrived_at = reach where order_id = new.id and arrived_at is null;
  end if;
  if new.status = 'cancelled' and (tg_op = 'INSERT' or old.status is distinct from 'cancelled') then
    update public.delivery_kpi set void = true where order_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists z_kpi_sync on public.orders;
create trigger z_kpi_sync after insert or update of out_at, arrived_at, delivered_at, status on public.orders for each row execute function private.kpi_sync();

revoke all on function private.kpi_judge(), private.kpi_sync(), private.kpi_fallback_sec(numeric) from public, anon, authenticated;

-- records for deliveries finished before this feature (store estimate only)
insert into public.delivery_kpi (order_id, rider_id, out_at, est_sec, est_m, est_source, est_at, grace_sec, arrived_at, void)
select o.id, o.rider_id, o.out_at, private.kpi_fallback_sec(o.drop_km), case when o.drop_km is null then null else round(o.drop_km * 1000)::int end,
       case when private.kpi_fallback_sec(o.drop_km) is null then 'none' else 'store_estimate' end, now(), 0,
       coalesce(o.arrived_at, o.delivered_at), o.status = 'cancelled'
from public.orders o
where o.order_type = 'delivery' and o.out_at is not null and o.rider_id is not null
on conflict (order_id) do nothing;
