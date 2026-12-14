-- Exact delivery pin + distance-based delivery fare.
-- The customer confirms a map pin at checkout (required for delivery). The fee is worked out on the server from
-- the road distance between the store pin and the customer's pin:
--   km  = straight-line km × delivery_road_factor (roads bend), rounded to 0.1 km
--   fee = delivery_fee (base) + ceil(km − delivery_base_km) × delivery_per_km  (only past the base km)
alter table public.store_settings
  add column if not exists delivery_base_km numeric(5,1) not null default 2 check (delivery_base_km >= 0 and delivery_base_km <= 100),
  add column if not exists delivery_per_km integer not null default 0 check (delivery_per_km >= 0 and delivery_per_km <= 1000),
  add column if not exists delivery_road_factor numeric(3,2) not null default 1.30 check (delivery_road_factor >= 1 and delivery_road_factor <= 2);

alter table public.orders
  add column if not exists drop_lat double precision,
  add column if not exists drop_lng double precision,
  add column if not exists drop_acc integer,
  add column if not exists drop_km numeric(6,1);

-- privacy: the pin is deleted when the delivery ends (completed or cancelled), like live location
create or replace function private.drop_pin_clear() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status in ('completed','cancelled') and old.status is distinct from new.status then
    new.drop_lat := null; new.drop_lng := null; new.drop_acc := null;
  end if;
  return new;
end $$;
drop trigger if exists a_drop_pin_clear on public.orders;
create trigger a_drop_pin_clear before update of status on public.orders for each row execute function private.drop_pin_clear();
revoke all on function private.drop_pin_clear() from public, anon, authenticated;
