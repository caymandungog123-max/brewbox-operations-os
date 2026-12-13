-- Phase 4 (marketing back office) + item 16 (rider profile and ratings).
-- Safe to run twice. Nothing changes for customers until the back office adds a promo, an ad or a campaign.
--
-- New permission 'marketing' (promos, bundles, ads, campaigns). The existing Marketing role gets it in the
-- back office's preset; nobody's saved access changes here.

alter table public.admins drop constraint if exists admins_perms_check;
alter table public.admins add constraint admins_perms_check check (perms <@ array['orders','backdate','menu','customers','store','exports','payments','deliver','purchasing','purchase_approve','marketing']::text[]);

-- ---------- Rider profile (item 16) ----------
alter table public.admins
  add column if not exists photo_path text,
  add column if not exists vehicle_model text,
  add column if not exists vehicle_color text,
  add column if not exists plate text;
alter table public.admins drop constraint if exists admins_vehicle_model_check;
alter table public.admins add constraint admins_vehicle_model_check check (vehicle_model is null or char_length(vehicle_model) <= 40);
alter table public.admins drop constraint if exists admins_vehicle_color_check;
alter table public.admins add constraint admins_vehicle_color_check check (vehicle_color is null or char_length(vehicle_color) <= 30);
alter table public.admins drop constraint if exists admins_plate_check;
alter table public.admins add constraint admins_plate_check check (plate is null or char_length(plate) <= 12);

-- One rating per delivered order, written only by the order-status function (service role) after
-- checking the order's private token. Ratings feed the rider's KPI (average and count).
create table if not exists public.rider_ratings (
  order_id uuid primary key references public.orders(id) on delete cascade,
  rider_id uuid not null references auth.users(id),
  customer_id uuid references public.customers(id) on delete set null,
  stars smallint not null check (stars between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists rider_ratings_rider on public.rider_ratings (rider_id, created_at desc);
alter table public.rider_ratings enable row level security;
revoke all on public.rider_ratings from anon;
drop policy if exists "staff read rider ratings" on public.rider_ratings;
create policy "staff read rider ratings" on public.rider_ratings for select to authenticated
  using ((select private.has_perm('orders')) or rider_id = (select auth.uid()));

create or replace function public.rider_kpis() returns table (rider_id uuid, ratings bigint, avg_stars numeric, last_30_avg numeric)
language sql stable security definer set search_path = '' as $$
  select r.rider_id, count(*), round(avg(r.stars)::numeric, 2),
         round((avg(r.stars) filter (where r.created_at > now() - interval '30 days'))::numeric, 2)
  from public.rider_ratings r
  where (select private.has_perm('orders')) or r.rider_id = (select auth.uid())
  group by r.rider_id
$$;
revoke all on function public.rider_kpis() from public, anon;
grant execute on function public.rider_kpis() to authenticated, service_role;

-- ---------- Marketing: promos and bundles (item 11) ----------
create table if not exists public.promos (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'promo' check (kind in ('promo','bundle')),
  title text not null check (char_length(title) between 2 and 80),
  body text check (body is null or char_length(body) <= 500),
  price integer check (price is null or price between 0 and 100000),
  was_price integer check (was_price is null or was_price between 0 and 100000),
  product_ids text[] not null default '{}',
  photo_path text,
  audience text not null default 'all' check (audience in ('all','members','silver','gold','platinum')),
  starts_at timestamptz,
  ends_at timestamptz,
  active boolean not null default true,
  sort integer not null default 0,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

-- ---------- Marketing: ads, picture or video (item 12) ----------
create table if not exists public.ads (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 80),
  media_path text not null,
  media_kind text not null check (media_kind in ('image','video')),
  link_url text check (link_url is null or link_url ~ '^(https://|/|[a-z0-9_-]+\.html)'),
  placement text not null default 'home' check (placement in ('home','menu','both')),
  starts_at timestamptz,
  ends_at timestamptz,
  active boolean not null default true,
  sort integer not null default 0,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

-- Visitors see only what is switched on and inside its dates. Staff with 'marketing' manage everything.
alter table public.promos enable row level security;
alter table public.ads enable row level security;
grant select on public.promos, public.ads to anon, authenticated;
grant insert, update, delete on public.promos, public.ads to authenticated;
drop policy if exists "everyone reads live promos" on public.promos;
create policy "everyone reads live promos" on public.promos for select to anon, authenticated
  using ((active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now())) or (select private.has_perm('marketing')));
drop policy if exists "marketing manages promos" on public.promos;
create policy "marketing manages promos" on public.promos for all to authenticated
  using ((select private.has_perm('marketing'))) with check ((select private.has_perm('marketing')));
drop policy if exists "everyone reads live ads" on public.ads;
create policy "everyone reads live ads" on public.ads for select to anon, authenticated
  using ((active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now())) or (select private.has_perm('marketing')));
drop policy if exists "marketing manages ads" on public.ads;
create policy "marketing manages ads" on public.ads for all to authenticated
  using ((select private.has_perm('marketing'))) with check ((select private.has_perm('marketing')));

-- ---------- Marketing: email / SMS campaigns (item 11) ----------
-- Campaigns go only to customers who ticked marketing_opt_in. Sending is done by the admin-api function
-- (email through the store's Resend key; SMS once a provider is chosen). Recipients are counted before a send.
create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('email','sms')),
  name text not null check (char_length(name) between 2 and 80),
  subject text check (subject is null or char_length(subject) <= 120),
  body text not null check (char_length(body) between 2 and 2000),
  promo_id uuid references public.promos(id) on delete set null,
  audience jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft','sending','sent','failed')),
  recipients integer,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  last_error text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  sent_by uuid references auth.users(id)
);
alter table public.campaigns enable row level security;
revoke all on public.campaigns from anon;
grant select, insert, update, delete on public.campaigns to authenticated;
drop policy if exists "marketing manages campaigns" on public.campaigns;
create policy "marketing manages campaigns" on public.campaigns for all to authenticated
  using ((select private.has_perm('marketing'))) with check ((select private.has_perm('marketing')) and status = 'draft');

-- Who a campaign reaches. audience: {"tier":"all|silver|gold|platinum","birthday_month":1..12,"inactive_days":n,"active_days":n}
create or replace function private.campaign_people(p_channel text, p_aud jsonb)
returns table (id uuid, name text, email text, phone text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.email, c.phone
  from public.customers c
  where c.marketing_opt_in
    and (case when p_channel = 'email' then c.email is not null and c.email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'
              else c.phone is not null and c.phone ~ '^(\+?63|0)9[0-9]{9}$' end)
    and (coalesce(p_aud->>'tier', 'all') = 'all' or lower(coalesce(c.tier, 'silver')) = lower(p_aud->>'tier'))
    and (p_aud->>'birthday_month' is null or extract(month from c.birthday) = (p_aud->>'birthday_month')::int)
    and (p_aud->>'inactive_days' is null or not exists (
          select 1 from public.orders o where o.customer_id = c.id and o.created_at > now() - make_interval(days => (p_aud->>'inactive_days')::int)))
    and (p_aud->>'active_days' is null or exists (
          select 1 from public.orders o where o.customer_id = c.id and o.created_at > now() - make_interval(days => (p_aud->>'active_days')::int)))
$$;
revoke all on function private.campaign_people(text, jsonb) from public, anon, authenticated;

create or replace function public.campaign_count(p_channel text, p_aud jsonb) returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.has_perm('marketing')) then raise exception 'Marketing access is needed.'; end if;
  return (select count(*) from private.campaign_people(p_channel, coalesce(p_aud, '{}'::jsonb)));
end $$;
revoke all on function public.campaign_count(text, jsonb) from public, anon;
grant execute on function public.campaign_count(text, jsonb) to authenticated, service_role;

-- Service role only: the list the send uses.
create or replace function public.campaign_recipients(p_channel text, p_aud jsonb)
returns table (id uuid, name text, email text, phone text)
language sql stable security definer set search_path = '' as $$
  select * from private.campaign_people(p_channel, coalesce(p_aud, '{}'::jsonb))
$$;
revoke all on function public.campaign_recipients(text, jsonb) from public, anon, authenticated;
grant execute on function public.campaign_recipients(text, jsonb) to service_role;

-- ---------- Pictures and videos ----------
-- 'marketing': public bucket for promo photos and ads (they are shown on the public website anyway).
-- 'team': private bucket for rider photos; customers get a short-lived signed link from order-status.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('marketing', 'marketing', true, 31457280, array['image/jpeg','image/png','image/webp','video/mp4','video/webm'])
    on conflict (id) do nothing;
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('team', 'team', false, 3145728, array['image/jpeg','image/png','image/webp'])
    on conflict (id) do nothing;
    drop policy if exists "marketing uploads media" on storage.objects;
    create policy "marketing uploads media" on storage.objects for insert to authenticated
      with check (bucket_id = 'marketing' and (select private.has_perm('marketing')));
    drop policy if exists "marketing replaces media" on storage.objects;
    create policy "marketing replaces media" on storage.objects for update to authenticated
      using (bucket_id = 'marketing' and (select private.has_perm('marketing')));
    drop policy if exists "marketing removes media" on storage.objects;
    create policy "marketing removes media" on storage.objects for delete to authenticated
      using (bucket_id = 'marketing' and (select private.has_perm('marketing')));
    drop policy if exists "owner manages team photos" on storage.objects;
    create policy "owner manages team photos" on storage.objects for all to authenticated
      using (bucket_id = 'team' and (select private.is_owner())) with check (bucket_id = 'team' and (select private.is_owner()));
    drop policy if exists "staff read team photos" on storage.objects;
    create policy "staff read team photos" on storage.objects for select to authenticated
      using (bucket_id = 'team' and (select private.is_admin()));
  end if;
end $$;

-- ---------- Email sender and unsubscribe ----------
-- marketing_from: the sender on the store's own domain, verified in Resend (resend.dev senders only reach the
-- Resend account's own inbox). Server-only like the other payment_settings columns.
alter table public.payment_settings add column if not exists marketing_from text;
-- A separate secret per customer for the unsubscribe link, so an email never carries the member sign-in token.
alter table public.customers add column if not exists unsub_token uuid not null default gen_random_uuid();
create unique index if not exists customers_unsub_token on public.customers (unsub_token);
revoke select (unsub_token) on public.customers from anon, authenticated;

create or replace function public.marketing_unsubscribe(p_token uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.customers set marketing_opt_in = false, updated_at = now() where unsub_token = p_token;
  return found;
end $$;
revoke all on function public.marketing_unsubscribe(uuid) from public;
grant execute on function public.marketing_unsubscribe(uuid) to anon, authenticated, service_role;
