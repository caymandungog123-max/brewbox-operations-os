-- Catering, 28 Dec 2026 (owner): prices from the ERP's "4 · Price it" (Aggressive / Normal / Protective), catering sizes, travel by distance,
-- booked time slots with a waiting list, receipt with the payment, and alerts that ring like an order.
-- Costs and margins are never readable by customers. The bill only carries the selling price.

create table if not exists public.catering_pricing (
  id int primary key default 1 check (id = 1),
  mode text not null default 'normal' check (mode in ('cup', 'aggressive', 'normal', 'protective')),
  m_aggressive numeric(5,2) check (m_aggressive between 0 and 89), m_normal numeric(5,2) check (m_normal between 0 and 89), m_protective numeric(5,2) check (m_protective between 0 and 89), -- blank = same as the ERP
  erp jsonb not null default '{}'::jsonb, erp_at timestamptz,
  free_km numeric(6,1) not null default 0 check (free_km between 0 and 500),
  travel_base int check (travel_base between 0 and 1000000), per_km int check (per_km between 0 and 100000),
  bands jsonb not null default '[]'::jsonb check (jsonb_typeof(bands) = 'array' and jsonb_array_length(bands) <= 20), -- [{"km":20,"fee":500}, …]
  slot_hours numeric(4,1) not null default 3 check (slot_hours between 0.5 and 24),
  updated_at timestamptz not null default now()
);
insert into public.catering_pricing (id) values (1) on conflict do nothing;
create table if not exists public.catering_erp_items (
  erp_id text primary key, name text not null, category text not null default '', price numeric, cost numeric, vat numeric not null default 0, synced_at timestamptz not null default now()
);
create table if not exists public.catering_costs ( -- which ERP recipe each drink and size uses
  product_id text not null, canon text not null, erp_id text, manual_cost numeric check (manual_cost > 0 and manual_cost < 100000), locked boolean not null default false,
  primary key (product_id, canon)
);
create table if not exists public.catering_sizes (
  id uuid primary key default gen_random_uuid(), label text not null check (char_length(btrim(label)) between 1 and 30), like_label text check (char_length(like_label) <= 30),
  canon text not null default '', extra_cost numeric not null default 0 check (extra_cost between 0 and 10000), sort int not null default 0, active boolean not null default true
);
create unique index if not exists catering_sizes_label on public.catering_sizes (lower(btrim(label)));
create table if not exists public.catering_towns (name text not null, province text not null, lat double precision not null, lng double precision not null, aliases text[] not null default '{}', primary key (name, province));
create table if not exists private.catering_alerts (
  id uuid primary key default gen_random_uuid(), inquiry_id uuid not null references public.catering_inquiries(id) on delete cascade,
  title text not null, body text not null, tag text not null, created_at timestamptz not null default now(), sent_at timestamptz
);
revoke all on private.catering_alerts from public, anon, authenticated;

alter table public.catering_pricing enable row level security; alter table public.catering_erp_items enable row level security;
alter table public.catering_costs enable row level security; alter table public.catering_sizes enable row level security; alter table public.catering_towns enable row level security;
revoke all on public.catering_pricing, public.catering_erp_items, public.catering_costs, public.catering_sizes, public.catering_towns from anon, authenticated;
grant select, update on public.catering_pricing to authenticated;
grant select on public.catering_erp_items to authenticated;
grant select, insert, update, delete on public.catering_costs to authenticated;
grant select on public.catering_sizes, public.catering_towns to anon, authenticated;
grant insert, update, delete on public.catering_sizes to authenticated;
create policy "owner reads catering pricing" on public.catering_pricing for select to authenticated using ((select private.is_owner()));
create policy "owner edits catering pricing" on public.catering_pricing for update to authenticated using ((select private.is_owner())) with check ((select private.is_owner()));
create policy "owner reads erp costs" on public.catering_erp_items for select to authenticated using ((select private.is_owner()));
create policy "owner manages catering costs" on public.catering_costs for all to authenticated using ((select private.is_owner())) with check ((select private.is_owner()));
create policy "customers read catering sizes" on public.catering_sizes for select to anon using (active);
create policy "staff read catering sizes" on public.catering_sizes for select to authenticated using (true);
create policy "store staff add catering sizes" on public.catering_sizes for insert to authenticated with check ((select private.has_perm('store')));
create policy "store staff edit catering sizes" on public.catering_sizes for update to authenticated using ((select private.has_perm('store'))) with check ((select private.has_perm('store')));
create policy "store staff remove catering sizes" on public.catering_sizes for delete to authenticated using ((select private.has_perm('store')));
create policy "anyone reads catering towns" on public.catering_towns for select to anon, authenticated using (true);
create policy "staff view catering receipts" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and name like 'catering/%' and ((select private.has_perm('customers')) or (select private.has_perm('payments'))));

-- Town centres (checked against the PSA boundaries), used when the customer types a town and drops no pin
insert into public.catering_towns (name, province, lat, lng, aliases) values
  ('Jasaan', 'Misamis Oriental', 8.6525, 124.7544, '{}'),
  ('Alubijid', 'Misamis Oriental', 8.5714, 124.4751, '{}'),
  ('Balingasag', 'Misamis Oriental', 8.7447, 124.7756, '{}'),
  ('Balingoan', 'Misamis Oriental', 9.0056, 124.8522, '{}'),
  ('Binuangan', 'Misamis Oriental', 8.9189, 124.7853, '{}'),
  ('Cagayan de Oro', 'Misamis Oriental', 8.4803, 124.6498, '{cdo,cdoc,cagayan}'),
  ('Claveria', 'Misamis Oriental', 8.6101, 124.8947, '{}'),
  ('El Salvador', 'Misamis Oriental', 8.5633, 124.5225, '{}'),
  ('Gingoog', 'Misamis Oriental', 8.8236, 125.1017, '{}'),
  ('Gitagum', 'Misamis Oriental', 8.595, 124.4058, '{}'),
  ('Initao', 'Misamis Oriental', 8.4985, 124.3045, '{}'),
  ('Kinoguitan', 'Misamis Oriental', 8.983, 124.796, '{}'),
  ('Lagonglong', 'Misamis Oriental', 8.8064, 124.7898, '{}'),
  ('Laguindingan', 'Misamis Oriental', 8.5739, 124.4433, '{}'),
  ('Libertad', 'Misamis Oriental', 8.5618, 124.3507, '{}'),
  ('Lugait', 'Misamis Oriental', 8.3412, 124.2597, '{}'),
  ('Magsaysay', 'Misamis Oriental', 9.0172, 125.1794, '{}'),
  ('Manticao', 'Misamis Oriental', 8.4042, 124.2867, '{}'),
  ('Medina', 'Misamis Oriental', 8.9139, 125.0244, '{}'),
  ('Naawan', 'Misamis Oriental', 8.4331, 124.2894, '{}'),
  ('Opol', 'Misamis Oriental', 8.5208, 124.5742, '{}'),
  ('Salay', 'Misamis Oriental', 8.8592, 124.7903, '{}'),
  ('Sugbongcogon', 'Misamis Oriental', 8.9561, 124.7892, '{}'),
  ('Tagoloan', 'Misamis Oriental', 8.5389, 124.7531, '{}'),
  ('Talisayan', 'Misamis Oriental', 8.9917, 124.8833, '{}'),
  ('Villanueva', 'Misamis Oriental', 8.5872, 124.7753, '{}'),
  ('Baungon', 'Bukidnon', 8.3125, 124.6869, '{}'),
  ('Cabanglasan', 'Bukidnon', 8.0767, 125.3003, '{}'),
  ('Damulog', 'Bukidnon', 7.4853, 124.9411, '{}'),
  ('Dangcagan', 'Bukidnon', 7.6114, 125.0047, '{}'),
  ('Don Carlos', 'Bukidnon', 7.6809, 124.9958, '{}'),
  ('Impasugong', 'Bukidnon', 8.3031, 125.0014, '{impasug-ong}'),
  ('Kadingilan', 'Bukidnon', 7.6004, 124.9101, '{}'),
  ('Kalilangan', 'Bukidnon', 7.7464, 124.748, '{}'),
  ('Kibawe', 'Bukidnon', 7.5678, 124.9903, '{}'),
  ('Kitaotao', 'Bukidnon', 7.6406, 125.0089, '{}'),
  ('Lantapan', 'Bukidnon', 7.9983, 125.0233, '{}'),
  ('Libona', 'Bukidnon', 8.3333, 124.7436, '{}'),
  ('Malaybalay', 'Bukidnon', 8.1539, 125.1278, '{}'),
  ('Malitbog', 'Bukidnon', 8.5361, 124.8808, '{}'),
  ('Manolo Fortich', 'Bukidnon', 8.3697, 124.8644, '{manolo}'),
  ('Maramag', 'Bukidnon', 7.7632, 125.0053, '{}'),
  ('Pangantucan', 'Bukidnon', 7.8297, 124.8283, '{}'),
  ('Quezon', 'Bukidnon', 7.7308, 125.0989, '{}'),
  ('San Fernando', 'Bukidnon', 7.9175, 125.3283, '{}'),
  ('Sumilao', 'Bukidnon', 8.2878, 124.9456, '{}'),
  ('Talakag', 'Bukidnon', 8.2319, 124.6011, '{}'),
  ('Valencia', 'Bukidnon', 7.9042, 125.0928, '{}'),
  ('Catarman', 'Camiguin', 9.125, 124.675, '{}'),
  ('Guinsiliban', 'Camiguin', 9.099, 124.785, '{}'),
  ('Mahinog', 'Camiguin', 9.1547, 124.7853, '{}'),
  ('Mambajao', 'Camiguin', 9.2508, 124.7156, '{}'),
  ('Sagay', 'Camiguin', 9.1056, 124.7244, '{}'),
  ('Iligan', 'Lanao del Norte', 8.228, 124.2452, '{}')
on conflict (name, province) do update set lat = excluded.lat, lng = excluded.lng, aliases = excluded.aliases;

alter table public.catering_inquiries add column if not exists lat double precision, add column if not exists lng double precision,
  add column if not exists travel_km numeric(6,1), add column if not exists travel_fee int, add column if not exists price_mode text,
  add column if not exists slot_state text not null default 'ok' check (slot_state in ('ok', 'waiting', 'approved'));
alter table public.catering_payments add column if not exists receipt_path text;
-- which cups each drink is offered in for catering: {"spanish-latte": ["Hot 8 oz", "Iced 16 oz"]}. A drink that isn't listed comes in all its sizes.
alter table public.catering_settings add column if not exists drink_sizes jsonb not null default '{}'::jsonb check (jsonb_typeof(drink_sizes) = 'object');
grant select (drink_sizes) on public.catering_settings to anon;

/* ---------- sizes: "Medium", "Iced 16 oz" and "Medium Iced" are the same cup ---------- */
create or replace function private.catering_canon(t text) returns text language plpgsql immutable set search_path = '' as $$
declare s text := lower(btrim(coalesce(t, ''))); hot boolean := s ~ '\mhot\M'; oz text := substring(s from '(\d+(?:\.\d+)?)\s*oz');
begin
  if oz is null then
    oz := case when s ~ '\msmall\M' then case when hot then '8' else '12' end when s ~ '\m(medium|meduim|med)\M' then case when hot then '12' else '16' end end;
  end if;
  if oz is null then return s; end if;
  return case when hot then 'hot ' else 'iced ' end || oz || ' oz';
end $$;
create or replace function private.catering_sizes_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.label := btrim(new.label); new.like_label := nullif(btrim(new.like_label), ''); new.canon := private.catering_canon(coalesce(new.like_label, new.label)); return new; end $$;
create or replace trigger catering_sizes_touch before insert or update on public.catering_sizes for each row execute function private.catering_sizes_touch();
insert into public.catering_sizes (label, sort) values ('Hot 8 oz', 1), ('Hot 12 oz', 2), ('Iced 12 oz', 3), ('Iced 16 oz', 4) on conflict do nothing;
create or replace function private.catering_pricing_touch() returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from jsonb_array_elements(new.bands) b where coalesce(jsonb_typeof(b->'km'), '') <> 'number' or coalesce(jsonb_typeof(b->'fee'), '') <> 'number' or (b->>'km')::numeric <= 0 or (b->>'fee')::numeric < 0) then
    raise exception 'Each travel step needs a distance and a fee' using errcode = '22023'; end if;
  if current_user = 'authenticated' then new.erp := old.erp; new.erp_at := old.erp_at; end if;
  new.updated_at := now(); return new;
end $$;
create or replace trigger catering_pricing_touch before update on public.catering_pricing for each row execute function private.catering_pricing_touch();

/* ---------- link website drinks to ERP recipes by name, size and (when unsure) the same menu price ---------- */
create or replace function private.catering_match() returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from public.catering_costs where not locked and manual_cost is null;
  with e as (
    select erp_id, price, private.catering_canon(case when name !~* '\m(hot|iced|cold)\M' and category ~* '\mhot\M' then 'hot ' else '' end || name) canon,
      btrim(regexp_replace(regexp_replace(replace(lower(name), 'tibuok', 'tibook'), '\m(hot|iced|cold|small|medium|meduim|med)\M|\d+(\.\d+)?\s*oz\M|[^a-z ]', ' ', 'g'), '\s+', ' ', 'g')) nm
    from public.catering_erp_items where cost > 0),
  w as (
    select p.id, private.catering_canon(z->>'label') canon, max((z->>'price')::numeric) price, btrim(regexp_replace(lower(p.name), '[^a-z]+', ' ', 'g')) nm
    from public.products p, jsonb_array_elements(p.sizes) z where p.category not in ('Food', 'Pasta', 'Desserts', 'Pastries') and z->>'price' ~ '^\d+(\.\d+)?$' group by p.id, 2, p.name),
  c as (
    select w.id, w.canon, e.erp_id, (case when e.nm = w.nm then 2 else 0 end) + (case when e.price = w.price then 1 else 0 end) score
    from w join e on e.canon = w.canon and (e.nm = w.nm or (e.price = w.price and btrim(regexp_replace(e.nm, '\s*\m(latte|coffee)\M', '', 'g')) = btrim(regexp_replace(w.nm, '\s*\m(latte|coffee)\M', '', 'g'))))),
  b as (select id, canon, max(score) score from c group by 1, 2),
  o as (select c.id, c.canon, min(c.erp_id) erp_id from c join b using (id, canon, score) group by 1, 2 having count(*) = 1)   -- two equal candidates: the Owner picks
  insert into public.catering_costs (product_id, canon, erp_id) select id, canon, erp_id from o on conflict do nothing;
  get diagnostics n = row_count; return n;
end $$;
create or replace function public.catering_erp_sync(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare n int; m int;
begin
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 or jsonb_array_length(p->'items') > 5000 then return jsonb_build_object('ok', false, 'error', 'no items'); end if; -- never wipe good prices
  delete from public.catering_erp_items e where not exists (select 1 from jsonb_array_elements(p->'items') x where left(x->>'id', 80) = e.erp_id);
  insert into public.catering_erp_items (erp_id, name, category, price, cost, vat, synced_at)
    select distinct on (left(x->>'id', 80)) left(x->>'id', 80), left(coalesce(x->>'name', ''), 120), left(coalesce(x->>'category', ''), 80), nullif((x->>'price')::numeric, 0), case when (x->>'cost')::numeric > 0 then (x->>'cost')::numeric end,
      least(greatest(coalesce((x->>'vat')::numeric, 0), 0), 1), now() from jsonb_array_elements(p->'items') x where coalesce(x->>'id', '') <> ''
  on conflict (erp_id) do update set name = excluded.name, category = excluded.category, price = excluded.price, cost = excluded.cost, vat = excluded.vat, synced_at = now();
  get diagnostics n = row_count;
  update public.catering_pricing set erp = coalesce(p->'settings', '{}'::jsonb), erp_at = now() where id = 1;
  m := private.catering_match();
  return jsonb_build_object('ok', true, 'items', n, 'linked', m);
end $$;

/* ---------- one cup's price: cost ÷ (1 − margin), VAT, rounded up. Same as the ERP's Price it ---------- */
create or replace function private.catering_margin(p_mode text) returns numeric language sql stable security definer set search_path = '' as $$
  select case p_mode when 'aggressive' then coalesce(m_aggressive, (erp->'margins'->>'aggressive')::numeric, 45) when 'normal' then coalesce(m_normal, (erp->'margins'->>'normal')::numeric, 55)
    when 'protective' then coalesce(m_protective, (erp->'margins'->>'protective')::numeric, 65) end from public.catering_pricing where id = 1 $$;
create or replace function private.catering_unit(p_product text, p_canon text, p_extra numeric, p_mode text) returns int language plpgsql stable security definer set search_path = '' as $$
declare c numeric; v numeric; m numeric := private.catering_margin(p_mode); e jsonb; step numeric; net numeric;
begin
  if m is null then return null; end if;
  select erp into e from public.catering_pricing where id = 1;
  select coalesce(k.manual_cost, i.cost), coalesce(i.vat, (e->>'vat')::numeric, 0.12) into c, v from public.catering_costs k left join public.catering_erp_items i on i.erp_id = k.erp_id where k.product_id = p_product and k.canon = p_canon;
  if c is null then return null; end if;
  step := greatest(coalesce((e->>'rounding')::numeric, 5), 1); net := (c + coalesce(p_extra, 0)) / (1 - least(m, 90) / 100);
  if coalesce((e->>'inclusive')::boolean, true) then return ceil(round(net * (1 + v) / step, 6)) * step; end if;
  return round(ceil(round(net / step, 6)) * step * (1 + v));
end $$;

/* ---------- travel ---------- */
create or replace function private.catering_in_jasaan(p_lat double precision, p_lng double precision) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.barangay_areas a, jsonb_array_elements(a.geom) g where a.town = 'Jasaan' and p_lat between a.min_lat and a.max_lat and p_lng between a.min_lng and a.max_lng
    and (select count(*) % 2 = 1 from generate_series(0, jsonb_array_length(g->0) - 2) i,
      lateral (select (g->0->i->>0)::float8 x1, (g->0->i->>1)::float8 y1, (g->0->(i + 1)->>0)::float8 x2, (g->0->(i + 1)->>1)::float8 y2) e
      where (y1 > p_lat) <> (y2 > p_lat) and p_lng < (x2 - x1) * (p_lat - y1) / nullif(y2 - y1, 0) + x1)) $$;
create or replace function private.catering_travel(p_lat double precision, p_lng double precision, p_city text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.catering_pricing; t public.catering_towns; la double precision := p_lat; ln double precision := p_lng; km numeric; f numeric; b jsonb; l jsonb; place text; txt text := lower(coalesce(p_city, ''));
begin
  select * into s from public.catering_pricing where id = 1;
  select x.* into t from public.catering_towns x where txt ~ ('\m' || lower(x.name) || '\M') or exists (select 1 from unnest(x.aliases) a where txt ~ ('\m' || a || '\M'))
    order by (txt ~ ('\m' || lower(x.province) || '\M')) desc, (txt ~ ('\m' || lower(x.name) || '\M')) desc, char_length(x.name) desc limit 1;
  place := coalesce(t.name, left(nullif(btrim(p_city), ''), 60), 'your venue');
  if la is null or ln is null then
    if t.name is null then return jsonb_build_object('place', place, 'km', null, 'fee', null, 'free', false); end if;
    if t.name = 'Jasaan' then return jsonb_build_object('place', 'Jasaan', 'km', 0, 'fee', 0, 'free', true); end if;
    la := t.lat; ln := t.lng;
  end if;
  km := round((6371 * 2 * asin(sqrt(power(sin(radians(la - 8.652959) / 2), 2) + cos(radians(8.652959)) * cos(radians(la)) * power(sin(radians(ln - 124.755368) / 2), 2))))::numeric, 1);
  if private.catering_in_jasaan(la, ln) or km <= s.free_km then return jsonb_build_object('place', place, 'km', km, 'fee', 0, 'free', true); end if;
  select x into b from jsonb_array_elements(s.bands) x where (x->>'km')::numeric >= km order by (x->>'km')::numeric limit 1;
  if b is not null then f := (b->>'fee')::numeric;
  elsif s.per_km is not null then
    select x into l from jsonb_array_elements(s.bands) x order by (x->>'km')::numeric desc limit 1;
    f := case when l is not null then (l->>'fee')::numeric + s.per_km * ceil(km - (l->>'km')::numeric) else coalesce(s.travel_base, 0) + s.per_km * ceil(km - s.free_km) end;
  end if;
  return jsonb_build_object('place', place, 'km', km, 'fee', round(f), 'free', false); -- fee null = the team confirms it
end $$;

/* ---------- the whole price: cups split evenly over the flavors and sizes picked ---------- */
create or replace function private.catering_estimate(p_drinks text[], p_sizes text[], p_pax int, p_hours numeric, p_mode text, p_lat double precision, p_lng double precision, p_city text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare st public.catering_settings; tr jsonb; combos jsonb; lines jsonb := '[]'::jsonb; total bigint := 0; n int; i int := 0; q int; u int; x jsonb; hot1 boolean;
begin
  select * into st from public.catering_settings where id = 1;
  if st.cup_price is null then return null; end if;
  select bool_or(private.catering_canon(z) like 'hot%') and not bool_or(private.catering_canon(z) like 'iced%') into hot1 from unnest(p_sizes) z;
  with d as (select p.id, p.name, p.sizes, y.o from unnest(p_drinks) with ordinality y(nm, o) join public.products p on lower(p.name) = lower(y.nm)),
    s as (select z.label, z.canon, z.extra_cost, z.sort, exists (select 1 from unnest(p_sizes) y where lower(btrim(y)) = lower(z.label)) picked from public.catering_sizes z where z.active),
    a as (select d.id, d.name, d.o, s.* from d join s on exists (select 1 from jsonb_array_elements(d.sizes) y where private.catering_canon(y->>'label') = s.canon) and (not st.drink_sizes ? d.id or st.drink_sizes->d.id ? s.label)),
    k as (select a.*, bool_or(picked) over (partition by a.id) anyp, row_number() over (partition by a.id order by ((a.canon like 'hot%') = coalesce(hot1, false)) desc, a.sort desc) rn from a)
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'label', label, 'canon', canon, 'extra', extra_cost) order by o, sort), '[]'::jsonb) into combos
      from k where picked or (not anyp and rn = 1); -- a flavor without that cup gets the closest one we make
  n := jsonb_array_length(combos);
  if n = 0 then
    lines := jsonb_build_array(jsonb_build_object('label', 'Coffee, per cup', 'qty', p_pax, 'unit', 'cup', 'each', st.cup_price, 'amount', st.cup_price::bigint * p_pax)); total := st.cup_price::bigint * p_pax;
  else
    for x in select * from jsonb_array_elements(combos) loop
      i := i + 1; q := p_pax / n + case when i <= p_pax % n then 1 else 0 end; continue when q = 0;
      u := coalesce(private.catering_unit(x->>'id', x->>'canon', (x->>'extra')::numeric, p_mode), st.cup_price);
      lines := lines || jsonb_build_object('label', (x->>'name') || ' · ' || (x->>'label'), 'product', x->>'id', 'size', x->>'label', 'qty', q, 'unit', 'cup', 'each', u, 'amount', u::bigint * q);
      total := total + u::bigint * q;
    end loop;
  end if;
  tr := private.catering_travel(p_lat, p_lng, p_city);
  lines := lines || jsonb_build_object('label', 'Travel to ' || (tr->>'place'), 'unit', 'travel', 'qty', 1, 'km', tr->'km', 'free', tr->'free', 'each', tr->'fee', 'amount', tr->'fee');
  total := total + coalesce((tr->>'fee')::numeric, 0);
  return jsonb_build_object('ok', true, 'package', 'Coffee bar', 'cups', true, 'pax', p_pax, 'hours', p_hours, 'total', total, 'per_guest', round(total::numeric / greatest(p_pax, 1)), 'mixes', n, 'warnings', '[]'::jsonb, 'lines', lines, 'travel', tr);
end $$;

/* ---------- time slots: only a paid (or reported-paid) booking holds its time ---------- */
create or replace function private.catering_overlap(d1 date, s1 time, h1 numeric, d2 date, s2 time, h2 numeric) returns boolean language sql stable security definer set search_path = '' as $$
  select case when s1 is null or s2 is null then d1 = d2 else (d1 + s1) < (d2 + s2) + coalesce(h2, slot_hours) * interval '1 hour' and (d2 + s2) < (d1 + s1) + coalesce(h1, slot_hours) * interval '1 hour' end
  from public.catering_pricing where id = 1 $$;
create or replace function private.catering_holds(c public.catering_inquiries) returns boolean language sql stable security definer set search_path = '' as $$
  select c.slot_state <> 'waiting' and (c.status = 'confirmed' or (c.status in ('new', 'contacted', 'quoted') and exists (select 1 from public.catering_payments y where y.inquiry_id = c.id and y.status = 'to_confirm' and not y.is_test))) $$;
create or replace function public.catering_slot_busy(p_date date, p_start time, p_hours numeric) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.catering_inquiries c where c.event_date between p_date - 1 and p_date + 1 and private.catering_holds(c) and private.catering_overlap(p_date, p_start, p_hours, c.event_date, c.start_time, c.hours)) $$;
-- For the Catering page: only the taken hours of one day, never whose event it is
create or replace function public.catering_slots(p_date date) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('from', to_char(c.start_time, 'HH24:MI'), 'hours', coalesce(c.hours, s.slot_hours)) order by c.start_time), '[]'::jsonb)
  from public.catering_inquiries c, public.catering_pricing s where s.id = 1 and c.event_date = p_date and p_date between current_date - 1 and current_date + 800 and private.catering_holds(c) $$;

/* ---------- the automatic bill ---------- */
create or replace function private.catering_place(c public.catering_inquiries) returns text language sql immutable set search_path = '' as $$ select case when nullif(btrim(c.city), '') is null then c.venue else c.city end $$;
create or replace function private.catering_auto_bill() returns trigger language plpgsql security definer set search_path = '' as $$
declare st public.catering_settings; pr public.catering_pricing; e jsonb;
begin
  select * into st from public.catering_settings where id = 1; select * into pr from public.catering_pricing where id = 1;
  new.slot_state := case when public.catering_slot_busy(new.event_date, new.start_time, new.hours) then 'waiting' else 'ok' end;
  if st.cup_price is null or new.package_id is not null then return new; end if;
  e := private.catering_estimate(new.drinks, new.sizes, new.pax, new.hours, pr.mode, new.lat, new.lng, private.catering_place(new));
  if e is null then return new; end if;
  new.price_mode := pr.mode; new.cup_price := case when pr.mode = 'cup' then st.cup_price end;
  new.estimate := e; new.estimate_total := (e->>'total')::int; new.travel_km := (e->'travel'->>'km')::numeric; new.travel_fee := (e->'travel'->>'fee')::int;
  if st.auto_bill and new.slot_state <> 'waiting' then
    new.bill_total := new.estimate_total; new.bill_down := round(new.estimate_total * st.down_pct / 100.0); new.bill_due := greatest(new.event_date - st.balance_days, (now() at time zone 'Asia/Manila')::date);
    new.bill_bank := case when coalesce(st.bank->>'account_no', '') <> '' then st.bank end; new.bill_sent_at := now(); new.quote_amount := new.estimate_total;
  end if;
  return new;
end $$;
create or replace function private.catering_alert(p_inquiry uuid, p_title text, p_body text, p_tag text) returns void language plpgsql security definer set search_path = '' as $$
declare i uuid;
begin
  insert into private.catering_alerts (inquiry_id, title, body, tag) values (p_inquiry, left(p_title, 120), left(p_body, 200), p_tag) returning id into i;
  perform net.http_post(url := 'https://ebvwhzchflwdrkgwshsl.supabase.co/functions/v1/catering-notify', body := jsonb_build_object('id', i), headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 8000);
exception when others then raise warning 'catering alert: %', sqlerrm; -- an alert never blocks a booking or a payment
end $$;
create or replace function public.catering_alert_take(p_id uuid) returns jsonb language sql security definer set search_path = '' as $$
  update private.catering_alerts set sent_at = now() where id = p_id and sent_at is null returning jsonb_build_object('title', title, 'body', body, 'tag', tag) $$;
create or replace function private.catering_auto_bill_msg() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.slot_state = 'waiting' then
    insert into public.catering_messages (inquiry_id, sender, body) values (new.id, 'system', 'The time you picked already has a booking, so your request is waiting for our team’s confirmation. It isn’t guaranteed. Please don’t pay yet. We’ll answer you here.');
  elsif new.bill_sent_at is not null then
    insert into public.catering_messages (inquiry_id, sender, body) values (new.id, 'system', 'Your bill is ready: ' || to_char(new.pax, 'FM999,999') || ' cups, total ₱' || to_char(new.bill_total, 'FM999,999,999') ||
      case when new.bill_down > 0 then '. Down payment ₱' || to_char(new.bill_down, 'FM999,999,999') else '' end || case when new.bill_down < new.bill_total then ', balance due ' || to_char(new.bill_due, 'Mon FMDD, YYYY') else '' end ||
      case when new.travel_fee is null then '. The travel fee isn’t included yet. Our team will confirm it here' else '' end || '. Pay on this page to reserve your date.');
  end if;
  perform private.catering_alert(new.id, '🎉 New catering inquiry ' || new.ref, new.name || ' · ' || new.event_type || ' · ' || new.pax || ' cups · ' || to_char(new.event_date, 'Mon FMDD') || case when new.slot_state = 'waiting' then ' · WAITING FOR YOUR OK (time already booked)' else '' end, 'neworder-' || new.ref);
  return null;
end $$;
create or replace function private.catering_chat_alert() returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.catering_inquiries;
begin
  select * into c from public.catering_inquiries where id = new.inquiry_id;
  perform private.catering_alert(c.id, '💬 Catering message from ' || c.name, new.body, 'neworder-' || c.ref); return null;
end $$;
create or replace trigger catering_chat_alert after insert on public.catering_messages for each row when (new.sender = 'customer') execute function private.catering_chat_alert();

/* ---------- payments: receipt, a clear "confirmed" message, and the first paid event keeps the time ---------- */
create or replace function private.catering_pay_after() returns trigger language plpgsql security definer set search_path = '' as $$
declare paid bigint; ci public.catering_inquiries; o record; how text := case new.method when 'hitpay' then ' online' when 'bank' then ' by bank transfer' when 'qr' then ' by QR' else ' in cash' end;
begin
  select coalesce(sum(amount), 0) into paid from public.catering_payments where inquiry_id = new.inquiry_id and status = 'paid' and not is_test;
  select * into ci from public.catering_inquiries where id = new.inquiry_id;
  perform set_config('tbb.catering_sys', '1', true);
  update public.catering_inquiries set paid_total = paid, status = case when paid > 0 and status in ('new', 'contacted', 'quoted') then 'confirmed' else status end where id = new.inquiry_id;
  if paid > 0 and ci.status in ('new', 'contacted', 'quoted') and ci.slot_state <> 'waiting' then -- this event now holds its time: unpaid requests for the same time wait for the team
    for o in select x.id, exists (select 1 from public.catering_payments y where y.inquiry_id = x.id and y.status = 'to_confirm') told from public.catering_inquiries x
      where x.id <> ci.id and x.status in ('new', 'contacted', 'quoted') and x.slot_state = 'ok' and x.paid_total = 0 and x.event_date between ci.event_date - 1 and ci.event_date + 1
        and private.catering_overlap(x.event_date, x.start_time, x.hours, ci.event_date, ci.start_time, ci.hours) loop
      update public.catering_inquiries set slot_state = 'waiting' where id = o.id;
      insert into public.catering_messages (inquiry_id, sender, body) values (o.id, 'system', case when o.told then 'Our team is checking your time slot and your payment. We’ll message you here.' else 'Another event was confirmed for this time first, so your request is now waiting for our team’s confirmation. Please don’t pay yet. We’ll answer you here.' end);
    end loop;
  end if;
  perform set_config('tbb.catering_sys', '', true);
  if ci.bill_total is not null and paid >= ci.bill_total and new.status = 'paid' then
    update public.catering_payments set status = 'cancelled' where inquiry_id = new.inquiry_id and method = 'hitpay' and status = 'pending' and id <> new.id;
  end if;
  if new.status is distinct from (case when tg_op = 'UPDATE' then old.status else null end) then
    if new.status = 'paid' then
      insert into public.catering_messages (inquiry_id, sender, body) values (new.inquiry_id, 'system',
        '✓ Payment confirmed: ₱' || to_char(new.amount, 'FM999,999,999') || how || case when new.is_test then ' (TEST — not counted)' else '' end || '. Paid so far ₱' || to_char(paid, 'FM999,999,999') ||
        case when ci.bill_total is not null then ' of ₱' || to_char(ci.bill_total, 'FM999,999,999') else '' end || '. Ref ' || new.ref || '.' ||
        case when new.is_test or ci.paid_total > 0 or ci.slot_state = 'waiting' then '' else ' Your booking for ' || to_char(ci.event_date, 'FMMonth FMDD, YYYY') || ' is confirmed. Next, our team will go over the final details with you here in this chat.' end ||
        case when new.is_test or ci.bill_total is null then '' when paid >= ci.bill_total then ' You’re fully paid. Thank you!' else ' Your balance is ₱' || to_char(ci.bill_total - paid, 'FM999,999,999') || coalesce(', due ' || to_char(ci.bill_due, 'Mon FMDD, YYYY'), '') || '.' end);
    elsif new.status = 'to_confirm' then
      insert into public.catering_messages (inquiry_id, sender, body) values (new.inquiry_id, 'system',
        case new.method when 'qr' then 'QR payment' else 'Bank transfer' end || ' sent: ₱' || to_char(new.amount, 'FM999,999,999') || coalesce(' · ref ' || new.bank_ref, '') || case when new.receipt_path is not null then ' · 🧾 receipt attached' else '' end || '. We’re checking it and will confirm here.');
      perform private.catering_alert(ci.id, '💸 Catering payment to check ₱' || to_char(new.amount, 'FM999,999,999'), ci.name || ' · ' || ci.ref || case when new.receipt_path is not null then ' · receipt attached' else '' end, 'neworder-' || ci.ref);
    elsif new.status = 'rejected' then
      insert into public.catering_messages (inquiry_id, sender, body) values (new.inquiry_id, 'system',
        'We couldn’t find the ' || case new.method when 'qr' then 'QR payment' else 'bank transfer' end || ' of ₱' || to_char(new.amount, 'FM999,999,999') || coalesce(' (ref ' || new.bank_ref || ')', '') || ' in our account yet. Please check with your bank or message us here.');
    end if;
  end if;
  return new;
end $$;

-- small edits to two existing functions; stops if the text it expects isn't there
do $mig$
declare f text; r text[][]; i int;
begin
  f := pg_get_functiondef('private.catering_touch()'::regprocedure);
  r := array[['new.paid_total := old.paid_total;', 'new.paid_total := old.paid_total; new.lat := old.lat; new.lng := old.lng; new.travel_km := old.travel_km; new.travel_fee := old.travel_fee; new.price_mode := old.price_mode; new.slot_state := old.slot_state; new.cup_price := old.cup_price;']];
  if (length(f) - length(replace(f, r[1][1], ''))) / length(r[1][1]) <> 1 then raise exception 'touch edit not found once'; end if;
  execute replace(f, r[1][1], r[1][2]);
  f := pg_get_functiondef('public.catering_api(jsonb)'::regprocedure);
  r := array[
    ['''created_at'', ci.created_at), ''pay_qr'', st.pay_qr and', '''travel_km'', ci.travel_km, ''slot'', ci.slot_state, ''created_at'', ci.created_at), ''pay_qr'', st.pay_qr and ci.slot_state <> ''waiting'' and'],
    ['''can_pay_online'', st.pay_online and', '''can_pay_online'', st.pay_online and ci.slot_state <> ''waiting'' and'],
    ['''bank_ref'', x.bank_ref,', '''bank_ref'', x.bank_ref, ''receipt'', x.receipt_path is not null,'],
    ['if not (st.pay_online and coalesce((select accept_hitpay', 'if ci.slot_state = ''waiting'' then return jsonb_build_object(''error'', ''slot_wait''); end if;
    if not (st.pay_online and coalesce((select accept_hitpay'],
    ['if coalesce(p->>''bank_ref'', '''') like ''QR %'' then if', 'if ci.slot_state = ''waiting'' then return jsonb_build_object(''error'', ''slot_wait''); end if;
    if p->>''receipt_path'' is not null and p->>''receipt_path'' not like ''catering/'' || ci.ref || ''/%'' then return jsonb_build_object(''error'', ''bad_receipt''); end if;
    if coalesce(p->>''bank_ref'', '''') like ''QR%'' then if'],
    ['amount, status, bank_ref)', 'amount, status, receipt_path, bank_ref)'],
    ['case when p->>''bank_ref'' like ''QR %'' then ''qr'' else ''bank'' end, amt, ''to_confirm'',', 'case when p->>''bank_ref'' like ''QR%'' then ''qr'' else ''bank'' end, amt, ''to_confirm'', p->>''receipt_path'','],
    ['''^QR ''', '''^QR\s*''']];
  for i in 1..array_length(r, 1) loop
    if (length(f) - length(replace(f, r[i][1], ''))) / length(r[i][1]) <> 1 then raise exception 'catering_api edit % not found once', i; end if;
    f := replace(f, r[i][1], r[i][2]);
  end loop;
  execute f;
end $mig$;

/* ---------- back office ---------- */
create or replace function public.catering_slot_staff(p_id uuid, p_ok boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.catering_inquiries; st public.catering_settings; auto boolean;
begin
  if not private.has_perm('customers') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into c from public.catering_inquiries where id = p_id for update;
  if not found or c.slot_state <> 'waiting' then return jsonb_build_object('error', 'not_waiting'); end if;
  select * into st from public.catering_settings where id = 1; auto := st.auto_bill and c.estimate_total is not null and c.bill_sent_at is null;
  perform set_config('tbb.catering_sys', '1', true);
  if p_ok then
    update public.catering_inquiries set slot_state = 'approved', status = case when status = 'new' then 'contacted' else status end where id = p_id;
    if auto then update public.catering_inquiries set bill_total = estimate_total, bill_down = round(estimate_total * st.down_pct / 100.0), bill_due = greatest(event_date - st.balance_days, (now() at time zone 'Asia/Manila')::date),
      bill_bank = case when coalesce(st.bank->>'account_no', '') <> '' then st.bank end, bill_sent_at = now(), quote_amount = estimate_total where id = p_id; end if;
    select * into c from public.catering_inquiries where id = p_id;
    insert into public.catering_messages (inquiry_id, sender, staff_id, body) values (p_id, 'system', auth.uid(), 'Good news! Our team confirmed we can take your event at this time.' ||
      case when c.bill_sent_at is not null then ' Your total is ₱' || to_char(c.bill_total, 'FM999,999,999') || case when c.bill_down > 0 then ', down payment ₱' || to_char(c.bill_down, 'FM999,999,999') else '' end || '. Pay on this page to reserve your date.' else ' Your bill will show here soon.' end);
  else
    update public.catering_inquiries set status = 'declined' where id = p_id;
    insert into public.catering_messages (inquiry_id, sender, staff_id, body) values (p_id, 'system', auth.uid(), 'We’re sorry, we can’t take this time slot. If another date or time works for you, message us here and we’ll gladly help.');
  end if;
  perform set_config('tbb.catering_sys', '', true);
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.catering_reprice(p_id uuid, p_mode text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.catering_inquiries; st public.catering_settings; e jsonb; o jsonb := '{}'::jsonb; m text; t int; r jsonb;
begin
  if not private.has_perm('customers') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into c from public.catering_inquiries where id = p_id; if not found then return jsonb_build_object('error', 'not_found'); end if;
  select * into st from public.catering_settings where id = 1;
  if p_mode is null then
    foreach m in array array['aggressive', 'normal', 'protective'] loop
      e := private.catering_estimate(c.drinks, c.sizes, c.pax, c.hours, m, c.lat, c.lng, private.catering_place(c)); o := o || jsonb_build_object(m, (e->>'total')::int);
    end loop;
    return jsonb_build_object('ok', true, 'totals', o, 'mode', c.price_mode, 'travel', e->'travel');
  end if;
  if p_mode not in ('aggressive', 'normal', 'protective') then return jsonb_build_object('error', 'bad_mode'); end if;
  if c.slot_state = 'waiting' then return jsonb_build_object('error', 'slot_wait'); end if;
  if c.status in ('declined', 'cancelled') then return jsonb_build_object('error', 'closed'); end if;
  e := private.catering_estimate(c.drinks, c.sizes, c.pax, c.hours, p_mode, c.lat, c.lng, private.catering_place(c)); t := (e->>'total')::int;
  if t is null then return jsonb_build_object('error', 'no_price'); end if;
  if t < c.paid_total then return jsonb_build_object('error', 'below_paid'); end if;
  perform set_config('tbb.catering_sys', '1', true);
  update public.catering_inquiries set estimate = e, estimate_total = t, price_mode = p_mode, cup_price = null, travel_km = (e->'travel'->>'km')::numeric, travel_fee = (e->'travel'->>'fee')::int where id = p_id;
  perform set_config('tbb.catering_sys', '', true);
  r := public.catering_send_bill(p_id, t, round(t * st.down_pct / 100.0)::int, greatest(coalesce(c.bill_due, c.event_date - st.balance_days), (now() at time zone 'Asia/Manila')::date), c.bill_note);
  if r ? 'error' then raise exception 'bill: %', r->>'error'; end if;
  return r;
end $$;
create or replace function public.catering_pricing_admin() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare own boolean := private.is_owner(); s public.catering_pricing; st public.catering_settings;
begin
  if not (own or private.has_perm('store')) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into s from public.catering_pricing where id = 1; select * into st from public.catering_settings where id = 1;
  return jsonb_build_object('mode', s.mode, 'margins', jsonb_build_object('aggressive', private.catering_margin('aggressive'), 'normal', private.catering_margin('normal'), 'protective', private.catering_margin('protective')),
    'own', jsonb_build_object('aggressive', s.m_aggressive, 'normal', s.m_normal, 'protective', s.m_protective), 'erp_margins', s.erp->'margins', 'erp_at', s.erp_at, 'rounding', s.erp->'rounding', 'cup_price', st.cup_price,
    'free_km', s.free_km, 'travel_base', s.travel_base, 'per_km', s.per_km, 'bands', s.bands, 'slot_hours', s.slot_hours,
    'sizes', (select coalesce(jsonb_agg(to_jsonb(z) order by z.sort, z.label), '[]') from public.catering_sizes z),
    'menu_sizes', (select jsonb_agg(distinct x.l) from (select y->>'label' l from public.products p, jsonb_array_elements(p.sizes) y where p.category not in ('Food', 'Pasta', 'Desserts', 'Pastries')) x),
    'erp', case when own then (select coalesce(jsonb_agg(jsonb_build_object('id', erp_id, 'name', name, 'category', category, 'cost', round(cost, 2)) order by name), '[]') from public.catering_erp_items) else '[]'::jsonb end,
    'grid', (select coalesce(jsonb_agg(jsonb_build_object('product', p.id, 'name', p.name, 'media', p.media, 'size', z.label, 'canon', z.canon, 'erp_id', case when own then k.erp_id end,
        'manual', case when own then k.manual_cost end, 'cost', case when own then round(coalesce(k.manual_cost, i.cost) + z.extra_cost, 2) end, 'locked', coalesce(k.locked, false),
        'aggressive', private.catering_unit(p.id, z.canon, z.extra_cost, 'aggressive'), 'normal', private.catering_unit(p.id, z.canon, z.extra_cost, 'normal'), 'protective', private.catering_unit(p.id, z.canon, z.extra_cost, 'protective')) order by p.sort, z.sort), '[]')
      from public.products p join public.catering_sizes z on z.active and exists (select 1 from jsonb_array_elements(p.sizes) y where private.catering_canon(y->>'label') = z.canon) and (not st.drink_sizes ? p.id or st.drink_sizes->p.id ? z.label)
      left join public.catering_costs k on k.product_id = p.id and k.canon = z.canon left join public.catering_erp_items i on i.erp_id = k.erp_id
      where p.available is not false and p.category not in ('Food', 'Pasta', 'Desserts', 'Pastries') and (coalesce(cardinality(st.drinks), 0) = 0 or p.id = any(st.drinks))));
end $$;
create or replace function public.catering_travel_try(p_city text, p_lat double precision default null, p_lng double precision default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin if not (private.is_owner() or private.has_perm('store') or private.has_perm('customers')) then raise exception 'Not allowed' using errcode = '42501'; end if; return private.catering_travel(p_lat, p_lng, p_city); end $$;

do $g$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.proname in ('catering_canon', 'catering_sizes_touch', 'catering_pricing_touch', 'catering_match', 'catering_erp_sync', 'catering_margin', 'catering_unit', 'catering_in_jasaan', 'catering_travel',
    'catering_estimate', 'catering_overlap', 'catering_holds', 'catering_slot_busy', 'catering_slots', 'catering_place', 'catering_auto_bill', 'catering_alert', 'catering_alert_take', 'catering_auto_bill_msg', 'catering_chat_alert', 'catering_pay_after', 'catering_slot_staff', 'catering_reprice', 'catering_pricing_admin', 'catering_travel_try') loop
    execute format('revoke all on function %s from public, anon, authenticated', f); end loop; end $g$;
grant execute on function public.catering_erp_sync(jsonb), public.catering_slot_busy(date, time, numeric), public.catering_alert_take(uuid) to service_role;
grant execute on function public.catering_slots(date) to anon, authenticated, service_role;
grant execute on function public.catering_slot_staff(uuid, boolean), public.catering_reprice(uuid, text), public.catering_pricing_admin(), public.catering_travel_try(text, double precision, double precision) to authenticated;
grant execute on function private.catering_canon(text) to authenticated, service_role; -- used by the sizes trigger

-- bookings from 4 days ahead (3 days or less is refused); the Owner can change it in Catering page content
update public.catering_settings set lead_days = 4 where id = 1;
