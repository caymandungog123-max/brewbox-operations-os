-- Barangay delivery zones: a fixed fee per barangay (or any place the owner adds), editable in the back office.
-- The customer taps their barangay at checkout and pays that zone's fee. The map pin is optional (it helps the rider).
-- Each zone keeps a "standard delivery point": the average of the real drop pins of its completed deliveries
-- (learned automatically, outliers ignored). Only the average is kept; customer pins are still deleted when a delivery ends.
create table if not exists public.delivery_zones (
  id bigint generated always as identity primary key,
  name text not null check (char_length(btrim(name)) between 2 and 40),
  fee integer not null check (fee between 0 and 5000),
  lat double precision check (lat is null or lat between 4 and 22),
  lng double precision check (lng is null or lng between 116 and 127),
  radius_km numeric(4,1) not null default 1.5 check (radius_km > 0 and radius_km <= 30),
  samples integer not null default 0 check (samples >= 0),
  auto_point boolean not null default true,
  sort integer not null default 100,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists delivery_zones_name_key on public.delivery_zones (lower(btrim(name)));

alter table public.delivery_zones enable row level security;
drop policy if exists "zones are public" on public.delivery_zones;
create policy "zones are public" on public.delivery_zones for select to anon, authenticated
  using (active or (select private.has_perm('store')));
drop policy if exists "store staff add zones" on public.delivery_zones;
create policy "store staff add zones" on public.delivery_zones for insert to authenticated
  with check ((select private.has_perm('store')));
drop policy if exists "store staff edit zones" on public.delivery_zones;
create policy "store staff edit zones" on public.delivery_zones for update to authenticated
  using ((select private.has_perm('store'))) with check ((select private.has_perm('store')));
drop policy if exists "store staff delete zones" on public.delivery_zones;
create policy "store staff delete zones" on public.delivery_zones for delete to authenticated
  using ((select private.has_perm('store')));
grant select on public.delivery_zones to anon, authenticated;
grant insert, update, delete on public.delivery_zones to authenticated;

alter table public.orders
  add column if not exists delivery_zone_id bigint references public.delivery_zones(id) on delete set null,
  add column if not exists delivery_zone text,
  add column if not exists delivery_zone_flag text;

-- Starting rates (owner, 14 Dec 2026). Upper Jasaan starts at the store pin and Kimaya at its census point;
-- every zone's point is replaced by the average of real deliveries as orders complete (samples = 0 means "not learned yet").
insert into public.delivery_zones (name, fee, lat, lng, radius_km, sort) values
  ('Upper Jasaan', 25, 8.6529592, 124.755368, 1.2, 10),
  ('Lower Jasaan', 30, null, null, 1.2, 20),
  ('Nahalinan',    40, null, null, 1.5, 30),
  ('Kimaya',       40, 8.6447, 124.7604, 1.5, 40),
  ('Jampason',     60, null, null, 2.0, 50),
  ('San Antonio',  75, null, null, 2.0, 60),
  ('Aplaya',       80, null, null, 2.0, 70),
  ('Villanueva',  155, null, null, 3.0, 80)
on conflict do nothing;

-- When a delivery completes: fold its pin into the zone's standard point, then delete the pin (privacy, as before).
create or replace function private.drop_pin_clear() returns trigger language plpgsql security definer set search_path = '' as $$
declare z public.delivery_zones; dkm double precision;
begin
  if new.status in ('completed','cancelled') and old.status is distinct from new.status then
    if new.status = 'completed' and new.order_type = 'delivery' and new.delivery_zone_id is not null
       and old.drop_lat is not null and old.drop_lng is not null then
      select * into z from public.delivery_zones where id = new.delivery_zone_id for update;
      if found and z.auto_point then
        if z.lat is null or z.samples = 0 then
          update public.delivery_zones set lat = old.drop_lat, lng = old.drop_lng, samples = 1, updated_at = now() where id = z.id;
        else
          dkm := sqrt(power((old.drop_lat - z.lat) * 110.57, 2) + power((old.drop_lng - z.lng) * 111.32 * cos(radians(z.lat)), 2));
          if z.samples < 3 or dkm <= greatest(z.radius_km * 2, 1) then -- ignore pins far from the zone (wrong barangay picked)
            update public.delivery_zones set
              lat = (z.lat * least(z.samples, 50) + old.drop_lat) / (least(z.samples, 50) + 1),
              lng = (z.lng * least(z.samples, 50) + old.drop_lng) / (least(z.samples, 50) + 1),
              samples = z.samples + 1, updated_at = now()
            where id = z.id;
          end if;
        end if;
      end if;
    end if;
    new.drop_lat := null; new.drop_lng := null; new.drop_acc := null;
  end if;
  return new;
end $$;
revoke all on function private.drop_pin_clear() from public, anon, authenticated;
