-- Home banner ads (Jan 2 2027): the big slides at the top of the customer Home page, run from Back office → Home banner ads.
-- Owner only posts, changes and deletes. Each ad has a ready-made design (template), a phone and a PC picture where the design
-- needs one, a schedule in Philippine time (start, end, days of the week, hours of the day) and its own results:
-- views and taps (once per visitor per day) and orders placed after a tap on it (checked with the order's own ref + token).
-- Safe to run twice.

-- ---------- the ads ----------
create table if not exists public.home_ads (
  id uuid primary key default gen_random_uuid(),
  name text not null,                                   -- for the team only, e.g. "Sikwate January push"
  template text not null default 'drink',               -- drink | photo | announce | poster
  theme text not null default 'forest',                 -- background color for drink / announce: forest | night | cream | gold
  kicker text, title text, body text,
  cta_label text not null default 'Order now',
  price_label text,                                     -- small word on the round price badge, e.g. FROM / ONLY / PROMO
  price int,                                            -- ₱ on the badge; blank = menu item's lowest price (drink) or no badge
  product_id text,                                      -- tap opens this menu item
  link text,                                            -- or this page of our own site, e.g. catering.html
  image_phone text, image_pc text,                      -- paths in the site-media bucket
  starts_at timestamptz not null default now(),
  ends_at timestamptz,                                  -- blank = until switched off
  days smallint[] not null default '{}',                -- 0 = Sunday … 6 = Saturday, Philippine time; empty = every day
  daily_from time, daily_to time,                       -- both blank = all day; 22:00 → 02:00 runs past midnight
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  constraint home_ads_template check (template in ('drink', 'photo', 'announce', 'poster')),
  constraint home_ads_theme check (theme in ('forest', 'night', 'cream', 'gold')),
  constraint home_ads_name check (length(btrim(name)) between 1 and 60),
  constraint home_ads_text check (coalesce(length(kicker), 0) <= 24 and coalesce(length(title), 0) <= 40 and coalesce(length(body), 0) <= 140
    and length(cta_label) between 1 and 18 and coalesce(length(price_label), 0) <= 8),
  constraint home_ads_fit check (template in ('announce', 'poster') or (coalesce(length(title), 0) <= 24 and coalesce(length(body), 0) <= 90)),
  constraint home_ads_needs check (case template
    when 'poster' then image_phone is not null or image_pc is not null
    when 'photo' then (image_phone is not null or image_pc is not null) and length(btrim(coalesce(title, ''))) > 0
    when 'drink' then length(btrim(coalesce(title, ''))) > 0 or product_id is not null
    else length(btrim(coalesce(title, ''))) > 0 end),
  constraint home_ads_price check (price is null or price between 1 and 100000),
  constraint home_ads_link check (link is null or link ~ '^[a-z0-9_-]+\.html([#?][A-Za-z0-9_=&%.#-]*)?$'), -- own pages only
  constraint home_ads_paths check ((image_phone is null or image_phone ~ '^ads/[A-Za-z0-9_.-]+$') and (image_pc is null or image_pc ~ '^ads/[A-Za-z0-9_.-]+$')),
  constraint home_ads_when check (ends_at is null or ends_at > starts_at),
  constraint home_ads_days check (days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]),
  constraint home_ads_hours check ((daily_from is null) = (daily_to is null) and (daily_from is null or daily_from <> daily_to))
);
create index if not exists home_ads_time on public.home_ads (starts_at, ends_at);

-- showing right now? (the schedule in Philippine time)
create or replace function private.home_ad_on_at(p_active boolean, p_start timestamptz, p_end timestamptz, p_days smallint[], p_from time, p_to time, t timestamptz)
returns boolean language sql stable set search_path to '' as $$
  select p_active and p_start <= t and (p_end is null or p_end > t)
    and (cardinality(p_days) = 0 or extract(dow from t at time zone 'Asia/Manila')::smallint = any (p_days))
    and (p_from is null or case when p_from < p_to
      then (t at time zone 'Asia/Manila')::time >= p_from and (t at time zone 'Asia/Manila')::time < p_to
      else (t at time zone 'Asia/Manila')::time >= p_from or (t at time zone 'Asia/Manila')::time < p_to end)
$$;
create or replace function private.home_ad_on(a public.home_ads, t timestamptz default now()) returns boolean
language sql stable set search_path to '' as $$ select private.home_ad_on_at(a.active, a.starts_at, a.ends_at, a.days, a.daily_from, a.daily_to, t) $$;
grant execute on function private.home_ad_on_at(boolean, timestamptz, timestamptz, smallint[], time, time, timestamptz) to anon, authenticated;
grant execute on function private.home_ad_on(public.home_ads, timestamptz) to anon, authenticated;

create or replace function private.home_ads_touch() returns trigger language plpgsql set search_path to '' as $$
begin
  new.updated_at := now();
  new.name := btrim(new.name);
  return new;
end $$;
drop trigger if exists a_home_ads_touch on public.home_ads;
create trigger a_home_ads_touch before insert or update on public.home_ads for each row execute function private.home_ads_touch();

alter table public.home_ads enable row level security;
drop policy if exists "customers see running ads" on public.home_ads;
create policy "customers see running ads" on public.home_ads for select to anon, authenticated using (private.home_ad_on_at(active, starts_at, ends_at, days, daily_from, daily_to, now()));
drop policy if exists "owner sees all ads" on public.home_ads;
create policy "owner sees all ads" on public.home_ads for select to authenticated using ((select private.is_owner()));
drop policy if exists "owner adds ads" on public.home_ads;
create policy "owner adds ads" on public.home_ads for insert to authenticated with check ((select private.is_owner()));
drop policy if exists "owner edits ads" on public.home_ads;
create policy "owner edits ads" on public.home_ads for update to authenticated using ((select private.is_owner())) with check ((select private.is_owner()));
drop policy if exists "owner removes ads" on public.home_ads;
create policy "owner removes ads" on public.home_ads for delete to authenticated using ((select private.is_owner()));
revoke all on public.home_ads from anon, authenticated;
grant select (id, template, theme, kicker, title, body, cta_label, price_label, price, product_id, link, image_phone, image_pc, starts_at, ends_at, sort)
  on public.home_ads to anon;
grant select, delete on public.home_ads to authenticated;
grant insert (name, template, theme, kicker, title, body, cta_label, price_label, price, product_id, link, image_phone, image_pc, starts_at, ends_at, days, daily_from, daily_to, active, sort)
  on public.home_ads to authenticated;
grant update (name, template, theme, kicker, title, body, cta_label, price_label, price, product_id, link, image_phone, image_pc, starts_at, ends_at, days, daily_from, daily_to, active, sort)
  on public.home_ads to authenticated;

-- ---------- views and taps ----------
create table if not exists public.home_ad_events (
  id bigint generated always as identity primary key,
  ad_id uuid not null references public.home_ads(id) on delete cascade,
  kind text not null check (kind in ('view', 'tap')),
  device text not null check (device in ('phone', 'pc')),
  session text not null,
  day date not null default (now() at time zone 'Asia/Manila')::date,
  created_at timestamptz not null default now(),
  unique (ad_id, kind, session, day)
);
create index if not exists home_ad_events_ad on public.home_ad_events (ad_id, day);
alter table public.home_ad_events enable row level security;
revoke all on public.home_ad_events from anon, authenticated;
drop policy if exists "owner reads ad events" on public.home_ad_events;
create policy "owner reads ad events" on public.home_ad_events for select to authenticated using ((select private.is_owner()));
grant select on public.home_ad_events to authenticated;

-- orders placed after a tap on an ad (one ad per order)
create table if not exists public.home_ad_orders (
  order_id uuid primary key references public.orders(id) on delete cascade,
  ad_id uuid not null references public.home_ads(id) on delete cascade,
  tapped_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists home_ad_orders_ad on public.home_ad_orders (ad_id);
alter table public.home_ad_orders enable row level security;
revoke all on public.home_ad_orders from anon, authenticated;
drop policy if exists "owner reads ad orders" on public.home_ad_orders;
create policy "owner reads ad orders" on public.home_ad_orders for select to authenticated using ((select private.is_owner()));
grant select on public.home_ad_orders to authenticated;

-- the Home page records a view (slide seen for a moment) or a tap; once per visitor, ad and day
create or replace function public.ad_track(p_ad uuid, p_kind text, p_device text, p_session text) returns boolean
language plpgsql security definer set search_path to '' as $$
declare a public.home_ads; n int;
begin
  if p_kind not in ('view', 'tap') or p_device not in ('phone', 'pc') or p_session !~ '^[a-z0-9]{12,40}$' then return false; end if;
  select * into a from public.home_ads where id = p_ad;
  if not found or not (private.home_ad_on(a) or private.home_ad_on(a, now() - interval '10 minutes')) then return false; end if;
  -- a ceiling so a script can't blow up the numbers
  select count(*) into n from public.home_ad_events where ad_id = p_ad and day = (now() at time zone 'Asia/Manila')::date;
  if n >= 20000 then return false; end if;
  insert into public.home_ad_events (ad_id, kind, device, session) values (p_ad, p_kind, p_device, p_session) on conflict do nothing;
  return found;
end $$;
revoke all on function public.ad_track(uuid, text, text, text) from public;
grant execute on function public.ad_track(uuid, text, text, text) to anon, authenticated;

-- right after an order goes through, the page says which ad it came from. Counted only when the order's own ref + token match,
-- the order is less than an hour old, and the same visitor tapped that ad up to 24 hours before the order.
create or replace function public.ad_order(p_ad uuid, p_ref text, p_token uuid, p_session text) returns boolean
language plpgsql security definer set search_path to '' as $$
declare o record; t timestamptz;
begin
  if p_session !~ '^[a-z0-9]{12,40}$' then return false; end if;
  select id, created_at into o from public.orders where ref = p_ref and access_token = p_token;
  if not found or o.created_at < now() - interval '1 hour' then return false; end if;
  select max(created_at) into t from public.home_ad_events
   where ad_id = p_ad and kind = 'tap' and session = p_session
     and created_at between o.created_at - interval '24 hours' and o.created_at + interval '1 minute';
  if t is null then return false; end if;
  insert into public.home_ad_orders (order_id, ad_id, tapped_at) values (o.id, p_ad, t) on conflict do nothing;
  return found;
end $$;
revoke all on function public.ad_order(uuid, text, uuid, text) from public;
grant execute on function public.ad_order(uuid, text, uuid, text) to anon, authenticated;

-- ---------- results (Owner only) ----------
-- For each ad: unique views and taps, tap rate, phone/PC, orders and sales from taps (not cancelled, voided or test),
-- all store orders while it ran against the same number of days just before it started, a day-by-day list and a verdict.
create or replace function public.home_ad_results(p_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare r jsonb := '[]'::jsonb; a public.home_ads; e record; s record; b record; bj jsonb; d jsonb; t0 timestamptz; t1 timestamptz; span interval; verdict text; rate numeric;
begin
  if not private.is_owner() then raise exception 'owner_only'; end if;
  for a in select * from public.home_ads where p_id is null or id = p_id order by starts_at desc loop
    t0 := a.starts_at; t1 := least(coalesce(a.ends_at, now()), now());
    select count(*) filter (where kind = 'view') views, count(*) filter (where kind = 'tap') taps,
           count(*) filter (where kind = 'view' and device = 'phone') phone_views, count(*) filter (where kind = 'view' and device = 'pc') pc_views
      into e from public.home_ad_events where ad_id = a.id;
    select count(*) n, coalesce(sum(o.total), 0) sales into s
      from public.home_ad_orders x join public.orders o on o.id = x.order_id
     where x.ad_id = a.id and o.status is distinct from 'cancelled' and o.voided_at is null and not coalesce(o.is_test, false);
    if t1 > t0 then
      span := t1 - t0;
      select count(*) filter (where o.created_at >= t0 and o.created_at < t1) during_n,
             coalesce(sum(o.total) filter (where o.created_at >= t0 and o.created_at < t1), 0) during_sales,
             count(*) filter (where o.created_at >= t0 - span and o.created_at < t0) before_n,
             coalesce(sum(o.total) filter (where o.created_at >= t0 - span and o.created_at < t0), 0) before_sales
        into b from public.orders o
       where o.created_at >= t0 - span and o.created_at < t1 and o.status is distinct from 'cancelled' and o.voided_at is null and not coalesce(o.is_test, false);
      bj := jsonb_build_object('orders', b.during_n, 'sales', b.during_sales, 'before_orders', b.before_n, 'before_sales', b.before_sales,
        'days', round(extract(epoch from span) / 86400.0, 1));
    else
      bj := null;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('day', dd.day, 'views', dd.v, 'taps', dd.t, 'orders', coalesce(oo.n, 0), 'sales', coalesce(oo.s, 0)) order by dd.day), '[]'::jsonb) into d
      from (select day, count(*) filter (where kind = 'view') v, count(*) filter (where kind = 'tap') t from public.home_ad_events where ad_id = a.id group by day) dd
      left join (select (o.created_at at time zone 'Asia/Manila')::date as day, count(*) n, sum(o.total) s from public.home_ad_orders x join public.orders o on o.id = x.order_id
                  where x.ad_id = a.id and o.status is distinct from 'cancelled' and o.voided_at is null and not coalesce(o.is_test, false) group by 1) oo on oo.day = dd.day;
    rate := case when e.views > 0 then round(100.0 * e.taps / e.views, 1) end;
    verdict := case when e.views < 100 then 'too_early'
                    when rate >= 3 and s.n >= 1 then 'working'
                    when rate < 1 then 'weak' else 'ok' end;
    r := r || jsonb_build_object('id', a.id, 'views', e.views, 'taps', e.taps, 'tap_rate', rate, 'phone_views', e.phone_views, 'pc_views', e.pc_views,
      'orders', s.n, 'sales', s.sales, 'order_rate', case when e.taps > 0 then round(100.0 * s.n / e.taps, 1) end,
      'store', bj,
      'daily', d, 'verdict', verdict, 'on_now', private.home_ad_on(a));
  end loop;
  return r;
end $$;
revoke all on function public.home_ad_results(uuid) from public, anon;
grant execute on function public.home_ad_results(uuid) to authenticated;

-- ---------- keep the 4 signature drink slides after the ads? (Owner switches it in the same screen) ----------
alter table public.store_settings add column if not exists home_menu_slides boolean not null default true;
grant select (home_menu_slides) on public.store_settings to anon, authenticated;
grant update (home_menu_slides) on public.store_settings to authenticated;

-- the Activity log records who posted, changed, paused or deleted each ad
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'audit_row') then
    execute 'drop trigger if exists tbb_activity on public.home_ads';
    execute 'create trigger tbb_activity after insert or update or delete on public.home_ads for each row execute function private.audit_row()';
  end if;
end $$;
