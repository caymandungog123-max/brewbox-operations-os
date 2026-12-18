-- CRM: SMS automations with a peso cost log, seasonal SMS campaigns, a customer "brain" (habits, pipeline, retention,
-- forecast, plain-language narration), scheduled data emails, in-app calls to the store, and team access per feature.
-- Safe to run twice. Nothing is texted until the Owner turns SMS on AND switches it from TEST to LIVE.

-- ---------- team access: four new areas ----------
alter table public.admins drop constraint if exists admins_perms_check;
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.admins'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%perms <@%' loop
    execute format('alter table public.admins drop constraint %I', c);
  end loop;
end $$;
alter table public.admins add constraint admins_perms_check check (perms <@ array['orders','backdate','menu','customers','store','exports','payments',
  'deliver','purchasing','purchase_approve','sms','insights','data_feeds','support']::text[]);

-- Help requests: the Customers area keeps access; the new Help & calls area gets it too.
drop policy if exists "admins read support" on public.support_requests;
create policy "admins read support" on public.support_requests for select to authenticated
  using ((select private.has_perm('customers')) or (select private.has_perm('support')));
drop policy if exists "admins update support" on public.support_requests;
create policy "admins update support" on public.support_requests for update to authenticated
  using ((select private.has_perm('customers')) or (select private.has_perm('support')))
  with check ((select private.has_perm('customers')) or (select private.has_perm('support')));

-- ---------- customer and promo flags ----------
alter table public.customers add column if not exists sms_opt_out boolean not null default false; -- "no texts at all", set by staff on request
grant update (sms_opt_out) on public.customers to authenticated;                                  -- RLS still limits it to the Customers area
alter table public.promos add column if not exists sms_sent_at timestamptz;                        -- the "new promo" text went out once

-- ---------- settings (one row) ----------
create table if not exists public.crm_settings (
  id int primary key default 1 check (id = 1),
  sms_on boolean not null default false,                       -- master switch for every automatic and scheduled text
  sms_mode text not null default 'test' check (sms_mode in ('test','live')), -- test: recorded with the cost it WOULD have, nothing is sent
  cost_centavos int not null default 56 check (cost_centavos between 1 and 1000), -- per 160-character part (Semaphore: P0.56 per credit, Dec 2026)
  monthly_budget_centavos int not null default 50000 check (monthly_budget_centavos >= 0), -- texts wait once the month reaches this (P500)
  quiet_from smallint not null default 21 check (quiet_from between 0 and 23), -- promo texts wait until morning (Manila time)
  quiet_to smallint not null default 8 check (quiet_to between 0 and 23),
  export_every text not null default 'off' check (export_every in ('off','daily','weekly','monthly')),
  export_hour smallint not null default 7 check (export_hour between 0 and 23),
  export_email text check (export_email is null or export_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  export_what text[] not null default array['customers','orders','sms','summary']::text[]
    check (export_what <@ array['customers','orders','sms','summary','support']::text[]),
  export_last_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by text
);
insert into public.crm_settings (id) values (1) on conflict do nothing;

-- ---------- automations ----------
create table if not exists public.sms_automations (
  key text primary key,
  label text not null,
  about text not null,
  kind text not null check (kind in ('member','promo')),       -- promo texts go only to members who said yes to promos
  enabled boolean not null default false,
  template text not null check (char_length(template) between 5 and 459),
  milestones int[],                                            -- points automation only
  sort int not null default 0,
  enabled_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by text
);
insert into public.sms_automations (key, label, about, kind, template, milestones, sort) values
 ('welcome', 'Welcome, new member', 'Sent once when someone joins the Brew Box Club.', 'member',
  'Hi {name}! Congratulations, you are now a Brew Box Club member. Card no. {card}. Earn points every order: {link}', null, 10),
 ('tier_silver', 'Reached Silver', 'Sent when a member moves up to Silver.', 'member',
  'Hi {name}! You are now a SILVER member of The Brew Box Club. Salamat for every cup! {link}', null, 20),
 ('tier_gold', 'Reached Gold', 'Sent when a member moves up to Gold.', 'member',
  'Congrats {name}! You are now a GOLD member of The Brew Box Club. You earn more points on every order. {link}', null, 30),
 ('tier_platinum', 'Reached Platinum', 'Sent when a member moves up to Platinum.', 'member',
  'Congrats {name}! You reached PLATINUM, our top Brew Box Club level. Thank you for being family. {link}', null, 40),
 ('points_milestone', 'Points milestone', 'Sent when a member''s points pass one of the milestones.', 'member',
  'Hi {name}! You now have {points} Brew Box points (worth P{value}). Use them on your next visit. {link}', array[100,250,500,1000], 50),
 ('new_promo', 'New promo', 'Sent once to members who said yes to promos when a promo goes live in the app.', 'promo',
  'The Brew Box: {promo}! {details} Order: {link}', null, 60),
 ('season', 'Seasonal campaigns', 'Lets scheduled seasonal campaigns (Christmas, graduation, summer...) go out.', 'promo',
  '{message}', null, 70)
on conflict (key) do nothing;

-- ---------- prebuilt message library ----------
create table if not exists public.sms_templates (
  id text primary key,
  theme text not null,
  label text not null,
  message text not null,
  sort int not null default 0
);
insert into public.sms_templates (id, theme, label, message, sort) values
 ('christmas', 'christmas', 'Christmas', 'Maayong Pasko, {name}! Warm up the season with {items} from The Brew Box. Order: {link}', 10),
 ('new_year', 'new_year', 'New Year', 'Happy New Year, {name}! Start the year with {items} at The Brew Box. Order: {link}', 20),
 ('valentines', 'valentines', 'Valentine''s', 'Coffee date, {name}? Share {items} with someone special this Valentine''s. Order: {link}', 30),
 ('graduation', 'graduation', 'Graduation', 'Congrats to the graduates, {name}! Celebrate with {items} from The Brew Box. Order: {link}', 40),
 ('summer', 'summer', 'Summer', 'Init kaayo? Cool down with {items} at The Brew Box this summer, {name}. Order: {link}', 50),
 ('rainy', 'rainy', 'Rainy season', 'Rainy day, {name}? Stay cozy with {items}. We deliver around Jasaan. Order: {link}', 60),
 ('back_to_school', 'back_to_school', 'Back to school', 'Back to school, {name}! Fuel up with {items} before class. Order: {link}', 70),
 ('fiesta', 'fiesta', 'Fiesta', 'Felices fiestas, {name}! Visit The Brew Box for {items} this fiesta. Order: {link}', 80),
 ('mothers_day', 'mothers_day', 'Mother''s Day', 'Treat Mama this Mother''s Day, {name}: {items} at The Brew Box. Order: {link}', 90),
 ('fathers_day', 'fathers_day', 'Father''s Day', 'For Papa this Father''s Day, {name}: {items} at The Brew Box. Order: {link}', 100),
 ('anniversary', 'anniversary', 'Brew Box anniversary', 'The Brew Box turns another year older, {name}! Celebrate with us over {items}. Order: {link}', 110),
 ('new_item', 'custom', 'New on the menu', 'New at The Brew Box, {name}: {items}! Try it today. Order: {link}', 120)
on conflict (id) do nothing;

-- ---------- seasonal campaigns ----------
create table if not exists public.sms_seasons (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  theme text not null default 'custom',
  message text not null check (char_length(message) between 5 and 459),
  product_ids text[] not null default '{}',                      -- menu items the text features ({items})
  promo_id uuid references public.promos(id) on delete set null,
  tiers text[] not null default '{}',                           -- empty = every opted-in member
  send_at timestamptz,
  status text not null default 'draft' check (status in ('draft','scheduled','sent','cancelled')),
  recipients int not null default 0,
  sent_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- every text, sent or not, with its cost ----------
create table if not exists public.sms_log (
  id bigint generated by default as identity primary key,
  created_at timestamptz not null default now(),
  customer_id uuid references public.customers(id) on delete set null,
  phone text not null check (phone ~ '^09[0-9]{9}$'),
  kind text not null,                                          -- automation key, 'season', 'reply', 'test'
  ref text not null default '',                                -- what it is about: milestone, season id, promo id, help request id
  message text not null,
  parts smallint not null default 1,
  not_before timestamptz not null default now(),
  status text not null default 'queued' check (status in ('queued','sending','sent','test','failed','held','skipped')),
  cost_centavos int not null default 0,                        -- real cost for sent; would-be cost for test
  provider_id text,
  error text,
  sent_at timestamptz,
  created_by uuid default auth.uid()
);
create unique index if not exists sms_log_once on public.sms_log (kind, ref, customer_id) where customer_id is not null and kind not in ('reply','test');
create index if not exists sms_log_due on public.sms_log (not_before) where status = 'queued';
create index if not exists sms_log_created on public.sms_log (created_at desc);

-- ---------- what happened, in plain words (marketing, service, customers) ----------
create table if not exists public.crm_activity (
  id bigint generated by default as identity primary key,
  at timestamptz not null default now(),
  area text not null check (area in ('sms','marketing','service','customers','data')),
  actor text,
  line text not null
);
create index if not exists crm_activity_at on public.crm_activity (at desc);

-- ---------- data emails ----------
create table if not exists public.crm_exports (
  id bigint generated by default as identity primary key,
  at timestamptz not null default now(),
  to_email text,
  rows int not null default 0,
  status text not null check (status in ('sent','failed','no_key')),
  error text,
  by_name text
);

-- ---------- in-app calls to the store ----------
create table if not exists public.support_calls (
  id bigint generated by default as identity primary key,
  key text not null unique default replace(gen_random_uuid()::text, '-', ''),
  customer_id uuid references public.customers(id) on delete set null,
  name text not null,
  phone text check (phone is null or phone ~ '^09[0-9]{9}$'),
  started_at timestamptz not null default now(),
  status text not null default 'ringing' check (status in ('ringing','answered','missed','ended')),
  secs int,
  called_back_at timestamptz,
  called_back_by uuid
);

-- ---------- row-level security ----------
alter table public.crm_settings enable row level security;
alter table public.sms_automations enable row level security;
alter table public.sms_templates enable row level security;
alter table public.sms_seasons enable row level security;
alter table public.sms_log enable row level security;
alter table public.crm_activity enable row level security;
alter table public.crm_exports enable row level security;
alter table public.support_calls enable row level security;

drop policy if exists "crm staff read settings" on public.crm_settings;
create policy "crm staff read settings" on public.crm_settings for select to authenticated
  using ((select private.has_perm('sms')) or (select private.has_perm('data_feeds')) or (select private.has_perm('insights')));
drop policy if exists "crm staff edit settings" on public.crm_settings;
create policy "crm staff edit settings" on public.crm_settings for update to authenticated
  using ((select private.has_perm('sms')) or (select private.has_perm('data_feeds')))
  with check ((select private.has_perm('sms')) or (select private.has_perm('data_feeds')));

drop policy if exists "sms staff read automations" on public.sms_automations;
create policy "sms staff read automations" on public.sms_automations for select to authenticated using ((select private.has_perm('sms')));
drop policy if exists "sms staff edit automations" on public.sms_automations;
create policy "sms staff edit automations" on public.sms_automations for update to authenticated
  using ((select private.has_perm('sms'))) with check ((select private.has_perm('sms')));

drop policy if exists "sms staff read templates" on public.sms_templates;
create policy "sms staff read templates" on public.sms_templates for select to authenticated using ((select private.has_perm('sms')));

drop policy if exists "sms staff seasons" on public.sms_seasons;
create policy "sms staff seasons" on public.sms_seasons for all to authenticated
  using ((select private.has_perm('sms'))) with check ((select private.has_perm('sms')) and status in ('draft','scheduled','cancelled'));

drop policy if exists "sms staff read log" on public.sms_log;
create policy "sms staff read log" on public.sms_log for select to authenticated
  using ((select private.has_perm('sms')) or (select private.has_perm('data_feeds')));

drop policy if exists "crm staff read activity" on public.crm_activity;
create policy "crm staff read activity" on public.crm_activity for select to authenticated
  using ((select private.has_perm('sms')) or (select private.has_perm('insights')) or (select private.has_perm('support')) or (select private.has_perm('customers')));

drop policy if exists "data staff read exports" on public.crm_exports;
create policy "data staff read exports" on public.crm_exports for select to authenticated using ((select private.has_perm('data_feeds')));

drop policy if exists "support staff calls" on public.support_calls;
create policy "support staff calls" on public.support_calls for select to authenticated
  using ((select private.has_perm('support')) or (select private.has_perm('customers')) or (select private.has_perm('orders')));
drop policy if exists "support staff mark calls" on public.support_calls;
create policy "support staff mark calls" on public.support_calls for update to authenticated
  using ((select private.has_perm('support')) or (select private.has_perm('customers')) or (select private.has_perm('orders')))
  with check ((select private.has_perm('support')) or (select private.has_perm('customers')) or (select private.has_perm('orders')));

revoke all on public.crm_settings, public.sms_automations, public.sms_templates, public.sms_seasons, public.sms_log,
  public.crm_activity, public.crm_exports, public.support_calls from anon;
revoke insert, delete on public.crm_settings, public.sms_automations, public.sms_log, public.crm_activity, public.crm_exports, public.support_calls from authenticated;
revoke insert, update, delete on public.sms_templates from authenticated;
revoke update on public.support_calls from authenticated;
grant update (status, called_back_at, called_back_by) on public.support_calls to authenticated;

-- Staff can't sneak past the money rules: only the Owner flips SMS on/off, test/live, the price per text or the monthly budget.
create or replace function private.crm_settings_guard() returns trigger language plpgsql security invoker set search_path = '' as $$
declare who text;
begin
  select coalesce(a.name, a.email) into who from public.admins a where a.user_id = (select auth.uid());
  new.updated_at := now(); new.updated_by := coalesce(who, 'System');
  if current_user in ('postgres','service_role','supabase_admin') then return new; end if;
  if (new.sms_on, new.sms_mode, new.cost_centavos, new.monthly_budget_centavos, new.quiet_from, new.quiet_to)
     is distinct from (old.sms_on, old.sms_mode, old.cost_centavos, old.monthly_budget_centavos, old.quiet_from, old.quiet_to)
     and not private.is_owner() then
    raise exception 'Only the Owner can switch texts on or off, go live, or change the price and budget.';
  end if;
  if (new.export_every, new.export_hour, new.export_email, new.export_what) is distinct from (old.export_every, old.export_hour, old.export_email, old.export_what)
     and not private.has_perm('data_feeds') then
    raise exception 'You don''t have access to data emails.';
  end if;
  if new.export_last_at is distinct from old.export_last_at then new.export_last_at := old.export_last_at; end if;
  return new;
end $$;
drop trigger if exists crm_settings_guard on public.crm_settings;
create trigger crm_settings_guard before update on public.crm_settings for each row execute function private.crm_settings_guard();

-- Staff may switch an automation on/off and edit its words, nothing else.
create or replace function private.sms_automation_guard() returns trigger language plpgsql security invoker set search_path = '' as $$
declare who text;
begin
  select coalesce(a.name, a.email) into who from public.admins a where a.user_id = (select auth.uid());
  if current_user not in ('postgres','service_role','supabase_admin') and
     (new.key, new.label, new.about, new.kind, new.sort) is distinct from (old.key, old.label, old.about, old.kind, old.sort) then
    raise exception 'Only the on/off switch, the message and the milestones can be changed.';
  end if;
  if new.milestones is not null then
    new.milestones := (select coalesce(array_agg(distinct m order by m), '{}') from unnest(new.milestones) m where m between 1 and 1000000);
  end if;
  if new.enabled and not old.enabled then new.enabled_at := now(); end if;
  new.updated_at := now(); new.updated_by := coalesce(who, 'System');
  return new;
end $$;
drop trigger if exists sms_automation_guard on public.sms_automations;
create trigger sms_automation_guard before update on public.sms_automations for each row execute function private.sms_automation_guard();

create or replace function private.sms_season_guard() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.status in ('sent') and current_user not in ('postgres','service_role','supabase_admin') then
    raise exception 'This campaign was already sent.';
  end if;
  if new.status = 'scheduled' and new.send_at is null then new.send_at := now(); end if;
  if new.status = 'scheduled' and current_user not in ('postgres','service_role','supabase_admin') and new.send_at < now() - interval '5 minutes' then
    new.send_at := now();
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists sms_season_guard on public.sms_seasons;
create trigger sms_season_guard before insert or update on public.sms_seasons for each row execute function private.sms_season_guard();

-- ---------- helpers ----------
create or replace function private.crm_actor() returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select coalesce(a.name, split_part(a.email, '@', 1)) from public.admins a where a.user_id = (select auth.uid())), 'System')
$$;
create or replace function private.crm_note(p_area text, p_line text) returns void language sql security definer set search_path = '' as $$
  insert into public.crm_activity (area, actor, line) values (p_area, private.crm_actor(), left(p_line, 400))
$$;

-- 160 plain characters per text (153 each when split); a peso sign, emoji or curly quote makes it 70 (67).
create or replace function private.sms_parts(p text) returns smallint language sql immutable set search_path = '' as $$
  select case when p ~ '^[\x20-\x7E\n]*$'
    then (case when char_length(p) <= 160 then 1 else ceil(char_length(p) / 153.0) end)::smallint
    else (case when char_length(p) <= 70 then 1 else ceil(char_length(p) / 67.0) end)::smallint end
$$;

create or replace function private.sms_fill(p_tpl text, v jsonb) returns text language plpgsql immutable set search_path = '' as $$
declare out text := p_tpl; k text;
begin
  for k in select jsonb_object_keys(v) loop out := replace(out, '{' || k || '}', coalesce(v ->> k, '')); end loop;
  return regexp_replace(regexp_replace(out, '\{[a-z_]+\}', '', 'g'), '\s{2,}', ' ', 'g');
end $$;

-- Next time outside quiet hours (Manila time) for promo texts.
create or replace function private.sms_after_quiet(p_at timestamptz) returns timestamptz language plpgsql stable set search_path = '' as $$
declare s public.crm_settings; loc timestamp := p_at at time zone 'Asia/Manila'; h int := extract(hour from loc);
begin
  select * into s from public.crm_settings where id = 1;
  if s.quiet_from = s.quiet_to then return p_at; end if;
  if (s.quiet_from > s.quiet_to and (h >= s.quiet_from or h < s.quiet_to)) or (s.quiet_from < s.quiet_to and h >= s.quiet_from and h < s.quiet_to) then
    return ((date_trunc('day', loc) + case when h >= s.quiet_to then interval '1 day' else interval '0' end + make_interval(hours => s.quiet_to)) at time zone 'Asia/Manila');
  end if;
  return p_at;
end $$;

-- Puts one text in the queue if the switches, consent and phone allow it. Returns the log id or null.
create or replace function private.sms_queue(p_customer uuid, p_kind text, p_ref text, p_vars jsonb, p_template text default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare s public.crm_settings; a public.sms_automations; c public.customers; ls public.loyalty_settings; msg text; v jsonb; new_id bigint; promo boolean;
begin
  select * into s from public.crm_settings where id = 1;
  if not coalesce(s.sms_on, false) then return null; end if;
  select * into a from public.sms_automations where key = p_kind;
  if not found or not a.enabled then return null; end if;
  select * into c from public.customers where id = p_customer;
  if not found or c.sms_opt_out or coalesce(c.phone, '') !~ '^09[0-9]{9}$' then return null; end if;
  promo := a.kind = 'promo';
  if promo and not c.marketing_opt_in then return null; end if;
  select * into ls from public.loyalty_settings where id = 1;
  v := jsonb_build_object('name', split_part(trim(c.name), ' ', 1), 'card', c.card_no, 'points', c.points,
         'value', floor(c.points::numeric / greatest(coalesce(ls.redeem_points, 100), 1) * coalesce(ls.redeem_value, 50))::int,
         'tier', initcap(coalesce(c.tier, 'silver')), 'link', 'thebrewbox.onrender.com') || coalesce(p_vars, '{}'::jsonb);
  msg := left(trim(private.sms_fill(coalesce(p_template, a.template), v)), 459);
  insert into public.sms_log (customer_id, phone, kind, ref, message, parts, not_before, created_by)
  values (c.id, c.phone, p_kind, coalesce(p_ref, ''), msg, private.sms_parts(msg),
          case when promo then private.sms_after_quiet(now()) else now() end, null)
  on conflict do nothing returning sms_log.id into new_id;
  return new_id;
end $$;

-- ---------- automatic triggers ----------
create or replace function private.crm_member_joined() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.crm_note('customers', format('%s joined the Brew Box Club%s.', split_part(trim(new.name), ' ', 1),
    case when new.marketing_opt_in then ' and said yes to promos' else '' end));
  perform private.sms_queue(new.id, 'welcome', 'join', '{}'::jsonb);
  return new;
exception when others then raise warning 'crm_member_joined: %', sqlerrm; return new; -- a text never blocks a sign-up
end $$;
drop trigger if exists customers_crm_joined on public.customers;
create trigger customers_crm_joined after insert on public.customers for each row execute function private.crm_member_joined();

create or replace function private.crm_tier_rank(t text) returns int language sql immutable set search_path = '' as $$
  select case lower(coalesce(t, '')) when 'silver' then 1 when 'gold' then 2 when 'platinum' then 3 else 0 end
$$;
create or replace function private.crm_tier_moved() returns trigger language plpgsql security definer set search_path = '' as $$
declare nm text;
begin
  select split_part(trim(name), ' ', 1) into nm from public.customers where id = new.customer_id;
  if private.crm_tier_rank(new.new_tier) > private.crm_tier_rank(new.old_tier) then
    perform private.crm_note('customers', format('%s moved up to %s.', coalesce(nm, 'A member'), initcap(new.new_tier)));
    perform private.sms_queue(new.customer_id, 'tier_' || lower(new.new_tier), lower(new.new_tier), '{}'::jsonb);
  elsif private.crm_tier_rank(new.new_tier) < private.crm_tier_rank(new.old_tier) then
    perform private.crm_note('customers', format('%s moved down to %s.', coalesce(nm, 'A member'), initcap(coalesce(new.new_tier, 'no level'))));
  end if;
  return new;
exception when others then raise warning 'crm trigger: %', sqlerrm; return new;
end $$;
drop trigger if exists tier_log_crm on public.tier_log;
create trigger tier_log_crm after insert on public.tier_log for each row execute function private.crm_tier_moved();

-- Runs after points_ledger_apply (triggers fire in name order), so customers.points is already the new balance.
create or replace function private.crm_points_moved() returns trigger language plpgsql security definer set search_path = '' as $$
declare bal int; prev int; m int; ms int[];
begin
  if new.delta <= 0 then return new; end if;
  select points into bal from public.customers where id = new.customer_id;
  prev := bal - new.delta;
  select milestones into ms from public.sms_automations where key = 'points_milestone';
  select max(x) into m from unnest(coalesce(ms, '{}')) x where x > prev and x <= bal;
  if m is not null then perform private.sms_queue(new.customer_id, 'points_milestone', m::text, '{}'::jsonb); end if;
  return new;
exception when others then raise warning 'crm trigger: %', sqlerrm; return new;
end $$;
drop trigger if exists points_ledger_sms on public.points_ledger;
create trigger points_ledger_sms after insert on public.points_ledger for each row execute function private.crm_points_moved();

create or replace function private.crm_support_moved() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.crm_note('service', format('New help request #%s from %s about %s.', new.id, split_part(trim(new.name), ' ', 1), new.topic));
  elsif new.status = 'done' and old.status <> 'done' then
    perform private.crm_note('service', format('Help request #%s was answered%s.', new.id,
      case when new.handled_at is not null then ' after ' || private.crm_span(new.handled_at - new.created_at) else '' end));
  end if;
  return new;
exception when others then raise warning 'crm trigger: %', sqlerrm; return new;
end $$;
create or replace function private.crm_span(i interval) returns text language sql immutable set search_path = '' as $$
  select case when i < interval '1 hour' then greatest(1, extract(epoch from i)::int / 60) || ' min'
              when i < interval '2 days' then round(extract(epoch from i) / 3600) || ' h'
              else round(extract(epoch from i) / 86400) || ' days' end
$$;
drop trigger if exists support_crm on public.support_requests;
create trigger support_crm after insert or update on public.support_requests for each row execute function private.crm_support_moved();

create or replace function private.crm_settings_moved() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.sms_on is distinct from old.sms_on then
    perform private.crm_note('sms', format('%s turned automatic texts %s.', new.updated_by, case when new.sms_on then 'ON' else 'OFF' end)); end if;
  if new.sms_mode is distinct from old.sms_mode then
    perform private.crm_note('sms', format('%s switched texts to %s.', new.updated_by,
      case when new.sms_mode = 'live' then 'LIVE (real texts, real cost)' else 'TEST (nothing is sent)' end)); end if;
  if new.monthly_budget_centavos is distinct from old.monthly_budget_centavos then
    perform private.crm_note('sms', format('%s set the monthly text budget to ₱%s.', new.updated_by, to_char(new.monthly_budget_centavos / 100.0, 'FM999,990.00'))); end if;
  if new.export_every is distinct from old.export_every then
    perform private.crm_note('data', format('%s set data emails to %s.', new.updated_by, new.export_every)); end if;
  return new;
end $$;
drop trigger if exists crm_settings_moved on public.crm_settings;
create trigger crm_settings_moved after update on public.crm_settings for each row execute function private.crm_settings_moved();

create or replace function private.sms_automation_moved() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.enabled is distinct from old.enabled then
    perform private.crm_note('sms', format('%s turned the "%s" text %s.', new.updated_by, new.label, case when new.enabled then 'on' else 'off' end));
  elsif new.template is distinct from old.template then
    perform private.crm_note('sms', format('%s changed the words of the "%s" text.', new.updated_by, new.label));
  end if;
  return new;
end $$;
drop trigger if exists sms_automation_moved on public.sms_automations;
create trigger sms_automation_moved after update on public.sms_automations for each row execute function private.sms_automation_moved();

create or replace function private.sms_season_moved() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'scheduled' and (tg_op = 'INSERT' or old.status <> 'scheduled' or old.send_at is distinct from new.send_at) then
    perform private.crm_note('marketing', format('%s scheduled the "%s" campaign for %s.', private.crm_actor(), new.name,
      to_char(new.send_at at time zone 'Asia/Manila', 'Mon DD, HH12:MI AM')));
  elsif new.status = 'cancelled' and tg_op = 'UPDATE' and old.status <> 'cancelled' then
    perform private.crm_note('marketing', format('%s cancelled the "%s" campaign.', private.crm_actor(), new.name));
  end if;
  return new;
end $$;
drop trigger if exists sms_season_moved on public.sms_seasons;
create trigger sms_season_moved after insert or update on public.sms_seasons for each row execute function private.sms_season_moved();

-- ---------- the minute tick: due campaigns, new promos, then wake the sender ----------
create or replace function private.crm_tick() returns int language plpgsql security definer set search_path = '' as $$
declare s public.crm_settings; se public.sms_seasons; p public.promos; c record; n int; names text; due int; np public.sms_automations;
begin
  select * into s from public.crm_settings where id = 1;
  if coalesce(s.sms_on, false) then
    -- seasonal campaigns that are due
    for se in select * from public.sms_seasons where status = 'scheduled' and send_at <= now() order by send_at for update skip locked loop
      if not exists (select 1 from public.sms_automations where key = 'season' and enabled) then exit; end if;
      select string_agg(name, ' & ' order by array_position(se.product_ids, id)) into names from public.products where id = any(se.product_ids);
      n := 0;
      for c in select id from public.customers where marketing_opt_in and not sms_opt_out and phone ~ '^09[0-9]{9}$'
                 and (cardinality(se.tiers) = 0 or lower(coalesce(tier, 'silver')) = any(se.tiers)) loop
        if private.sms_queue(c.id, 'season', se.id::text, jsonb_build_object('items', coalesce(names, 'our coffee')), se.message) is not null then n := n + 1; end if;
      end loop;
      update public.sms_seasons set status = 'sent', sent_at = now(), recipients = n where id = se.id;
      perform private.crm_note('marketing', format('The "%s" campaign went out to %s member%s.', se.name, n, case when n = 1 then '' else 's' end));
    end loop;
    -- promos that went live after the "new promo" text was switched on
    select * into np from public.sms_automations where key = 'new_promo';
    if np.enabled then
      for p in select * from public.promos where active and sms_sent_at is null and starts_at <= now() and (ends_at is null or ends_at > now())
                 and greatest(starts_at, created_at) >= np.enabled_at for update skip locked loop
        n := 0;
        for c in select id from public.customers where marketing_opt_in and not sms_opt_out and phone ~ '^09[0-9]{9}$'
                   and (cardinality(p.tiers) = 0 or lower(coalesce(tier, 'silver')) = any(p.tiers)) loop
          if private.sms_queue(c.id, 'new_promo', p.id::text, jsonb_build_object('promo', p.title, 'details', coalesce(p.body, ''))) is not null then n := n + 1; end if;
        end loop;
        update public.promos set sms_sent_at = now() where id = p.id;
        perform private.crm_note('marketing', format('The new promo "%s" was texted to %s member%s.', p.title, n, case when n = 1 then '' else 's' end));
      end loop;
    end if;
  end if;
  select count(*) into due from public.sms_log where status = 'queued' and not_before <= now();
  if due > 0 then
    perform net.http_post(url := 'https://ebvwhzchflwdrkgwshsl.supabase.co/functions/v1/crm',
      body := jsonb_build_object('action', 'run'), headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 20000);
  end if;
  -- scheduled data email
  if s.export_every <> 'off' and extract(hour from now() at time zone 'Asia/Manila') = s.export_hour
     and (s.export_last_at is null or s.export_last_at < now() - case s.export_every when 'daily' then interval '20 hours' when 'weekly' then interval '6 days 20 hours' else interval '27 days' end)
     and (s.export_every <> 'weekly' or extract(isodow from now() at time zone 'Asia/Manila') = 1)
     and (s.export_every <> 'monthly' or extract(day from now() at time zone 'Asia/Manila') = 1) then
    update public.crm_settings set export_last_at = now() where id = 1;
    perform net.http_post(url := 'https://ebvwhzchflwdrkgwshsl.supabase.co/functions/v1/crm',
      body := jsonb_build_object('action', 'export_run'), headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 30000);
  end if;
  return due;
exception when others then
  raise warning 'crm_tick: %', sqlerrm; return -1;
end $$;
revoke all on function private.crm_tick() from public, anon, authenticated;

-- The sender claims texts so two runs never send the same one. Service role only.
create or replace function public.sms_claim(p_limit int default 100) returns setof public.sms_log language sql security definer set search_path = '' as $$
  update public.sms_log l set status = 'sending' where l.id in (
    select id from public.sms_log where status = 'queued' and not_before <= now() order by not_before, id limit greatest(1, least(p_limit, 300)) for update skip locked)
  returning l.*
$$;
revoke all on function public.sms_claim(int) from public, anon, authenticated;
grant execute on function public.sms_claim(int) to service_role;

-- Spend this calendar month (Manila), in centavos: real texts only.
create or replace function public.sms_month_spend() returns int language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cost_centavos), 0)::int from public.sms_log
  where status = 'sent' and sent_at >= (date_trunc('month', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila')
$$;
revoke all on function public.sms_month_spend() from public, anon;
grant execute on function public.sms_month_spend() to authenticated, service_role;

-- How many members a promo text or campaign would reach (for the screen before scheduling).
create or replace function public.sms_audience(p_tiers text[] default '{}') returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_perm('sms') then raise exception 'No access to texts.'; end if;
  return jsonb_build_object(
    'reach', (select count(*) from public.customers where marketing_opt_in and not sms_opt_out and phone ~ '^09[0-9]{9}$'
               and (cardinality(coalesce(p_tiers, '{}')) = 0 or lower(coalesce(tier, 'silver')) = any(p_tiers))),
    'members', (select count(*) from public.customers),
    'no_promos', (select count(*) from public.customers where not marketing_opt_in or sms_opt_out));
end $$;
revoke all on function public.sms_audience(text[]) from public, anon;
grant execute on function public.sms_audience(text[]) to authenticated;

-- ---------- cost report: day, month, year ----------
create or replace function public.sms_costs() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; t date := (now() at time zone 'Asia/Manila')::date;
begin
  if not (private.has_perm('sms') or private.has_perm('data_feeds')) then raise exception 'No access to text costs.'; end if;
  with l as (select (coalesce(sent_at, created_at) at time zone 'Asia/Manila') as at, status, cost_centavos c, parts, kind from public.sms_log)
  select jsonb_build_object(
    'today',  (select jsonb_build_object('sent', count(*) filter (where status = 'sent'), 'centavos', coalesce(sum(c) filter (where status = 'sent'), 0),
                 'test', count(*) filter (where status = 'test'), 'test_centavos', coalesce(sum(c) filter (where status = 'test'), 0)) from l where at::date = t),
    'month',  (select jsonb_build_object('sent', count(*) filter (where status = 'sent'), 'centavos', coalesce(sum(c) filter (where status = 'sent'), 0),
                 'test', count(*) filter (where status = 'test'), 'test_centavos', coalesce(sum(c) filter (where status = 'test'), 0)) from l where date_trunc('month', at) = date_trunc('month', t::timestamp)),
    'year',   (select jsonb_build_object('sent', count(*) filter (where status = 'sent'), 'centavos', coalesce(sum(c) filter (where status = 'sent'), 0),
                 'test', count(*) filter (where status = 'test'), 'test_centavos', coalesce(sum(c) filter (where status = 'test'), 0)) from l where date_trunc('year', at) = date_trunc('year', t::timestamp)),
    'days',   (select coalesce(jsonb_agg(jsonb_build_object('d', d::date, 'centavos', coalesce(x.cv, 0), 'sent', coalesce(x.n, 0), 'test_centavos', coalesce(x.tc, 0)) order by d), '[]')
                 from generate_series(t - 29, t, interval '1 day') d
                 left join (select at::date dd, sum(c) filter (where status = 'sent') cv, count(*) filter (where status = 'sent') n, sum(c) filter (where status = 'test') tc from l group by 1) x on x.dd = d::date),
    'months', (select coalesce(jsonb_agg(jsonb_build_object('m', to_char(m, 'YYYY-MM'), 'centavos', coalesce(x.cv, 0), 'sent', coalesce(x.n, 0), 'test_centavos', coalesce(x.tc, 0)) order by m), '[]')
                 from generate_series(date_trunc('month', t::timestamp) - interval '11 months', date_trunc('month', t::timestamp), interval '1 month') m
                 left join (select date_trunc('month', at) mm, sum(c) filter (where status = 'sent') cv, count(*) filter (where status = 'sent') n, sum(c) filter (where status = 'test') tc from l group by 1) x on x.mm = m),
    'years',  (select coalesce(jsonb_agg(jsonb_build_object('y', y, 'centavos', cv, 'sent', n) order by y), '[]')
                 from (select extract(year from at)::int y, sum(c) cv, count(*) n from l where status = 'sent' group by 1) z),
    'by_kind_month', (select coalesce(jsonb_object_agg(kind, cv), '{}') from (select kind, sum(c) cv from l where status = 'sent' and date_trunc('month', at) = date_trunc('month', t::timestamp) group by kind) z),
    'queued', (select count(*) from public.sms_log where status = 'queued'),
    'held',   (select count(*) from public.sms_log where status = 'held')
  ) into r from (select 1) one;
  return r;
end $$;
revoke all on function public.sms_costs() from public, anon;
grant execute on function public.sms_costs() to authenticated;

-- ---------- the customer brain ----------
-- One call returns what the CRM page shows: numbers, charts, pipeline, favourite items, retention, a 7-day forecast and plain-language notes.
create or replace function private.crm_brain_core(p_days int default 30) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare d int := greatest(7, least(coalesce(p_days, 30), 365)); since timestamptz := now() - make_interval(days => d); prev timestamptz := now() - make_interval(days => d * 2);
  k jsonb; series jsonb; fc jsonb; items jsonb; hours jsonb; stages jsonb; people jsonb; cohorts jsonb; notes text[] := '{}';
  sales_now numeric; sales_prev numeric; act_now int; act_prev int; rep_now numeric; bask_now numeric; bask_prev numeric; risk int; top_name text; new_now int; lost int;
  fc_week numeric; best_hour int;
begin
  if to_regclass('pg_temp._crm_sales') is not null then drop table pg_temp._crm_sales; end if;
  create temp table _crm_sales (src text, cust uuid, at timestamptz, total numeric, items jsonb) on commit drop;
  insert into pg_temp._crm_sales
    select 'order', coalesce(o.customer_id, (select c.id from public.customers c where c.phone = o.phone limit 1)), coalesce(o.paid_at, o.created_at), o.total - coalesce(o.delivery_fee, 0), o.items
    from public.orders o where not o.is_test and o.status <> 'cancelled' and o.payment_status in ('paid','pay_at_counter') and o.created_at >= now() - interval '400 days'
    union all
    select 'visit', v.customer_id, v.visited_at, v.amount, null from public.store_visits v where v.visited_at >= now() - interval '400 days';

  select coalesce(sum(total), 0), count(distinct cust) filter (where cust is not null) into sales_now, act_now from pg_temp._crm_sales where at >= since;
  select coalesce(sum(total), 0), count(distinct cust) filter (where cust is not null) into sales_prev, act_prev from pg_temp._crm_sales where at >= prev and at < since;
  select coalesce(avg(total), 0) into bask_now from pg_temp._crm_sales where at >= since;
  select coalesce(avg(total), 0) into bask_prev from pg_temp._crm_sales where at >= prev and at < since;
  select coalesce(round(100.0 * count(*) filter (where n >= 2) / nullif(count(*), 0), 1), 0) into rep_now
    from (select cust, count(*) n from pg_temp._crm_sales where at >= since and cust is not null group by cust) z;
  select count(*) into new_now from public.customers where created_at >= since;

  k := jsonb_build_object('days', d, 'members', (select count(*) from public.customers), 'new_members', new_now,
    'promo_yes', (select count(*) from public.customers where marketing_opt_in and not sms_opt_out),
    'sales', sales_now, 'sales_prev', sales_prev, 'orders', (select count(*) from pg_temp._crm_sales where at >= since),
    'orders_prev', (select count(*) from pg_temp._crm_sales where at >= prev and at < since),
    'active_members', act_now, 'active_prev', act_prev, 'repeat_rate', rep_now,
    'avg_basket', round(bask_now), 'avg_basket_prev', round(bask_prev),
    'member_share', (select coalesce(round(100.0 * sum(total) filter (where cust is not null) / nullif(sum(total), 0)), 0) from pg_temp._crm_sales where at >= since));

  -- daily sales for the period and a simple forecast: each of the next 7 days = average of the same weekday over the last 4 weeks
  select coalesce(jsonb_agg(jsonb_build_object('d', g::date, 'sales', coalesce(x.s, 0), 'orders', coalesce(x.n, 0)) order by g), '[]') into series
    from generate_series(((now() at time zone 'Asia/Manila')::date - (d - 1)), (now() at time zone 'Asia/Manila')::date, interval '1 day') g
    left join (select (at at time zone 'Asia/Manila')::date dd, sum(total) s, count(*) n from pg_temp._crm_sales group by 1) x on x.dd = g::date;
  select coalesce(jsonb_agg(jsonb_build_object('d', f::date, 'sales', round(coalesce(x.s, 0))) order by f), '[]'), coalesce(sum(round(coalesce(x.s, 0))), 0) into fc, fc_week
    from generate_series((now() at time zone 'Asia/Manila')::date + 1, (now() at time zone 'Asia/Manila')::date + 7, interval '1 day') f
    left join (select extract(isodow from dd) dow, sum(s) / 4.0 s from (select (at at time zone 'Asia/Manila')::date dd, sum(total) s from pg_temp._crm_sales
               where at >= now() - interval '28 days' group by 1) y group by 1) x on x.dow = extract(isodow from f);

  -- favourite items and busiest hours
  select coalesce(jsonb_agg(z order by z.qty desc, z.sales desc), '[]') into items from (
    select it ->> 'name' as name, it ->> 'id' as id, sum(coalesce((it ->> 'qty')::int, 1)) qty, sum(coalesce((it ->> 'total')::numeric, 0)) sales, count(distinct s.cust) people
    from pg_temp._crm_sales s, jsonb_array_elements(coalesce(s.items, '[]')) it where s.at >= since and s.src = 'order' group by 1, 2 order by 3 desc, 4 desc limit 10) z;
  select z.name into top_name from jsonb_to_recordset(items) z(name text) limit 1;
  select coalesce(jsonb_agg(jsonb_build_object('h', h, 'orders', coalesce(x.n, 0)) order by h), '[]') into hours
    from generate_series(6, 23) h left join (select extract(hour from at at time zone 'Asia/Manila')::int hh, count(*) n from pg_temp._crm_sales where at >= since group by 1) x on x.hh = h;
  select h into best_hour from (select extract(hour from at at time zone 'Asia/Manila')::int h, count(*) n from pg_temp._crm_sales where at >= since group by 1 order by 2 desc limit 1) z;

  -- one row per member: habits and pipeline stage
  if to_regclass('pg_temp._crm_people') is not null then drop table pg_temp._crm_people; end if;
  create temp table _crm_people on commit drop as
  select c.id, c.name, c.phone, coalesce(c.tier, 'silver') tier, c.points, c.marketing_opt_in, c.sms_opt_out, c.created_at,
         coalesce(x.n, 0) orders, coalesce(x.spend, 0) spend, coalesce(round(x.spend / nullif(x.n, 0)), 0) basket, x.first_at, x.last_at,
         case when x.last_at is null then null else extract(day from now() - x.last_at)::int end days_since,
         case when x.n >= 2 then round(extract(epoch from (x.last_at - x.first_at)) / 86400.0 / (x.n - 1), 1) end gap_days,
         (select it ->> 'name' from pg_temp._crm_sales s2, jsonb_array_elements(coalesce(s2.items, '[]')) it where s2.cust = c.id
            group by it ->> 'name' order by sum(coalesce((it ->> 'qty')::int, 1)) desc limit 1) fav,
         case when x.n is null then 'never'
              when x.last_at < now() - interval '60 days' then 'lost'
              when x.last_at < now() - interval '30 days' then 'at_risk'
              when x.n >= 5 or coalesce(c.tier, 'silver') in ('gold','platinum') then 'loyal'
              when x.n >= 2 then 'regular'
              else 'new' end stage
  from public.customers c
  left join (select cust, count(*) n, sum(total) spend, min(at) first_at, max(at) last_at from pg_temp._crm_sales where cust is not null group by cust) x on x.cust = c.id;

  select coalesce(jsonb_object_agg(stage, n), '{}') into stages from (select stage, count(*) n from pg_temp._crm_people group by stage) z;
  select count(*) into risk from pg_temp._crm_people where stage = 'at_risk';
  select count(*) into lost from pg_temp._crm_people where stage = 'lost';
  select coalesce(jsonb_agg(to_jsonb(p) - 'created_at' order by p.spend desc, p.orders desc, p.name), '[]') into people
    from (select * from pg_temp._crm_people order by spend desc, orders desc limit 300) p;

  -- retention: members who joined each month, and how many came back for a 2nd purchase
  select coalesce(jsonb_agg(z order by z.m), '[]') into cohorts from (
    select to_char(date_trunc('month', p.created_at at time zone 'Asia/Manila'), 'YYYY-MM') m, count(*) joined,
           count(*) filter (where p.orders >= 1) bought, count(*) filter (where p.orders >= 2) came_back,
           coalesce(round(100.0 * count(*) filter (where p.orders >= 2) / nullif(count(*), 0)), 0) pct
    from pg_temp._crm_people p where p.created_at >= date_trunc('month', now()) - interval '5 months' group by 1) z;

  -- plain-language notes (what moved, and what to do)
  if sales_prev > 0 then
    notes := notes || format('Sales are %s %s%% compared with the %s days before (₱%s vs ₱%s).', case when sales_now >= sales_prev then 'up' else 'down' end,
      abs(round(100 * (sales_now - sales_prev) / sales_prev)), d, to_char(sales_now, 'FM999,999,990'), to_char(sales_prev, 'FM999,999,990'));
  elsif sales_now > 0 then notes := notes || format('₱%s in sales over the last %s days.', to_char(sales_now, 'FM999,999,990'), d); end if;
  if bask_prev > 0 and abs(bask_now - bask_prev) >= 10 then
    notes := notes || format('The average order is ₱%s, %s from ₱%s. %s', round(bask_now), case when bask_now > bask_prev then 'up' else 'down' end, round(bask_prev),
      case when bask_now < bask_prev then 'A combo or add-on suggestion at the counter can lift it.' else 'Upselling is working.' end);
  end if;
  if act_now > 0 then notes := notes || format('%s%% of members who ordered came back more than once.', round(rep_now)); end if;
  if new_now > 0 then notes := notes || format('%s new member%s joined.', new_now, case when new_now = 1 then '' else 's' end); end if;
  if top_name is not null then notes := notes || format('Favourite item right now: %s.', top_name); end if;
  if best_hour is not null then notes := notes || format('Busiest hour: %s.', to_char(make_time(best_hour, 0, 0), 'FMHH12 AM')); end if;
  if risk > 0 then notes := notes || format('%s member%s ordered in 30 to 60 days. A "we miss you" text with their favourite drink can bring them back.', risk, case when risk = 1 then ' hasn''t' else 's haven''t' end); end if;
  if lost > 0 then notes := notes || format('%s member%s ordered in over 60 days.', lost, case when lost = 1 then ' hasn''t' else 's haven''t' end); end if;
  if fc_week > 0 then notes := notes || format('Next 7 days, if the last 4 weeks repeat: about ₱%s.', to_char(fc_week, 'FM999,999,990')); end if;

  return jsonb_build_object('kpis', k, 'daily', series, 'forecast', fc, 'forecast_week', fc_week, 'items', items, 'hours', hours,
    'stages', stages, 'people', people, 'cohorts', cohorts, 'notes', to_jsonb(notes),
    'activity', (select coalesce(jsonb_agg(jsonb_build_object('at', at, 'area', area, 'actor', actor, 'line', line) order by at desc), '[]')
                 from (select * from public.crm_activity order by at desc limit 40) a));
end $$;
revoke all on function private.crm_brain_core(int) from public, anon, authenticated;

create or replace function public.crm_brain(p_days int default 30) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if not (private.has_perm('insights') or private.has_perm('data_feeds')) then raise exception 'No access to customer insights.'; end if;
  return private.crm_brain_core(p_days);
end $$;
revoke all on function public.crm_brain(int) from public, anon;
grant execute on function public.crm_brain(int) to authenticated;

-- service-role twin for the scheduled data email (no signed-in user there)
create or replace function public.crm_brain_system(p_days int default 30) returns jsonb language sql volatile security definer set search_path = '' as $$
  select private.crm_brain_core(p_days)
$$;
revoke all on function public.crm_brain_system(int) from public, anon, authenticated;
grant execute on function public.crm_brain_system(int) to service_role;

-- ---------- realtime: a customer's call rings the back office ----------
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'support_calls') then
    execute 'alter publication supabase_realtime add table public.support_calls';
  end if;
end $$;

-- ---------- every minute ----------
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'tbb-crm-tick';
    perform cron.schedule('tbb-crm-tick', '* * * * *', 'select private.crm_tick()');
  end if;
end $$;
