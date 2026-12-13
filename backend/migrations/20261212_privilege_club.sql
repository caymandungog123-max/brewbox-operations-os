-- Brew Box Privilege Club: tiers by spend over a rolling window, tier multipliers on points,
-- points taken back on refunds and cancellations, a monthly tier review with notice before a move down,
-- and the Qashier (in-store POS) customer list matched to members by mobile number.
--
-- SAFE TO APPLY: everything new sits behind loyalty_settings.pc_enabled, which starts OFF.
-- While it is off, points are earned exactly as today (private.earn_for and the live rate).
-- Turning it on is the Owner's call: update public.loyalty_settings set pc_enabled = true where id = 1;
-- Safe to run more than once.
--
-- Rules (website build plan, approved 2026-12-12):
--   * 1 base point per ₱100 of eligible spend; 100 points = ₱50 off the bill (no cash-out, no transfer).
--   * Silver on registration (1.0x), Gold from ₱10,000 spend in the last 10 months (1.25x), Platinum from ₱25,000 (1.5x).
--   * Eligible spend = paid, non-test orders (total minus delivery fee) + recorded store visits, inside the window.
--     Refunded and cancelled orders don't count and their points come back off.
--   * A member moves up the moment spend crosses a threshold. Moves down only at the monthly review,
--     after downgrade_notice_days of notice, and only if spend is still short then.
--   * Past Qashier spend is not turned into points. Qashier customers are not made members (they have
--     not given privacy consent); they are matched to a member when that member joins with the same mobile.

-- ---------- Settings ----------
alter table public.loyalty_settings
  add column if not exists pc_enabled boolean not null default false,
  add column if not exists peso_per_point int not null default 100 check (peso_per_point > 0),
  add column if not exists redeem_points int not null default 100 check (redeem_points > 0),
  add column if not exists redeem_value int not null default 50 check (redeem_value >= 0),
  add column if not exists tier_window_months int not null default 10 check (tier_window_months between 1 and 24),
  add column if not exists downgrade_notice_days int not null default 30 check (downgrade_notice_days between 0 and 120);

-- Thresholds and multipliers live beside each tier's label and benefits. Existing values win, so the Owner's edits survive a re-run.
update public.loyalty_settings set tiers = coalesce(tiers, '{}'::jsonb) || jsonb_build_object(
  'silver',   '{"label":"Silver","benefits":"","min_spend":0,"multiplier":1.0}'::jsonb      || coalesce(tiers -> 'silver', '{}'::jsonb),
  'gold',     '{"label":"Gold","benefits":"","min_spend":10000,"multiplier":1.25}'::jsonb   || coalesce(tiers -> 'gold', '{}'::jsonb),
  'platinum', '{"label":"Platinum","benefits":"","min_spend":25000,"multiplier":1.5}'::jsonb || coalesce(tiers -> 'platinum', '{}'::jsonb))
where id = 1;

-- ---------- Members: pending move-down notice ----------
alter table public.customers
  add column if not exists tier_down_to text check (tier_down_to in ('silver', 'gold', 'platinum')),
  add column if not exists tier_down_at timestamptz;

-- ---------- Store visits: one row per POS receipt ----------
alter table public.store_visits add column if not exists source_ref text;
create unique index if not exists store_visits_source_ref on public.store_visits (source_ref) where source_ref is not null;

-- ---------- Helpers ----------
create or replace function private.tier_rank(t text) returns int
language sql immutable set search_path = '' as $$
  select case t when 'silver' then 1 when 'gold' then 2 when 'platinum' then 3 else 0 end
$$;

create or replace function private.club_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled and pc_enabled from public.loyalty_settings where id = 1), false)
$$;

-- Eligible spend in pesos over the rolling window ending at p_at.
create or replace function private.rolling_spend(p_customer uuid, p_at timestamptz default now()) returns int
language sql stable security definer set search_path = '' as $$
  with w as (select p_at - make_interval(months => s.tier_window_months) as since from public.loyalty_settings s where s.id = 1)
  select (coalesce((select sum(greatest(o.total - coalesce(o.delivery_fee, 0), 0)) from public.orders o, w
                     where o.customer_id = p_customer and o.payment_status = 'paid' and o.status <> 'cancelled' and not o.is_test
                       and coalesce(o.paid_at, o.created_at) > w.since and coalesce(o.paid_at, o.created_at) <= p_at), 0)
        + coalesce((select sum(v.amount) from public.store_visits v, w
                     where v.customer_id = p_customer and v.visited_at > w.since and v.visited_at <= p_at), 0))::int
$$;

-- Highest tier whose threshold the spend meets. Silver is the floor.
create or replace function private.tier_for_spend(p_spend int) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select k from public.loyalty_settings s, jsonb_each(s.tiers) t(k, v)
                    where s.id = 1 and private.tier_rank(k) > 0 and coalesce((v ->> 'min_spend')::int, 0) <= p_spend
                    order by private.tier_rank(k) desc limit 1), 'silver')
$$;

create or replace function private.tier_multiplier(p_tier text) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select (s.tiers -> coalesce(p_tier, 'silver') ->> 'multiplier')::numeric from public.loyalty_settings s where s.id = 1), 1.0)
$$;

-- Points for a spend at the member's current tier.
create or replace function private.club_points(p_customer uuid, p_spend int) returns int
language sql stable security definer set search_path = '' as $$
  select floor(greatest(p_spend, 0)::numeric / s.peso_per_point * private.tier_multiplier(c.tier))::int
  from public.loyalty_settings s, public.customers c where s.id = 1 and c.id = p_customer
$$;

-- Move a member up straight away when their spend has crossed a threshold. Never moves down (that is the monthly review).
create or replace function private.refresh_tier(p_customer uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare cur text; earned text;
begin
  if not private.club_on() then return null; end if;
  select tier into cur from public.customers where id = p_customer for update;
  if not found then return null; end if;
  earned := private.tier_for_spend(private.rolling_spend(p_customer));
  if private.tier_rank(earned) > private.tier_rank(cur) then
    update public.customers set tier = earned, tier_down_to = null, tier_down_at = null, updated_at = now() where id = p_customer;
    return earned;
  elsif private.tier_rank(earned) = private.tier_rank(cur) then
    update public.customers set tier_down_to = null, tier_down_at = null where id = p_customer and tier_down_to is not null;
  end if;
  return cur;
end $$;

-- ---------- Earning (replaces the live functions; same behaviour while the club is off) ----------
create or replace function private.order_points() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p int; earned int; bal int; club boolean := private.club_on();
begin
  if new.payment_status = 'paid' and new.customer_id is not null and not new.points_awarded and not new.is_test then
    p := case when club then private.club_points(new.customer_id, new.total - coalesce(new.delivery_fee, 0)) else private.earn_for(new.total) end;
    new.points_awarded := true;
    if p > 0 then insert into public.points_ledger (customer_id, delta, reason, order_ref) values (new.customer_id, p, 'Order ' || new.ref, new.ref); end if;
  end if;
  -- Refunded or cancelled after points were given: take the order's points back, never below a zero balance.
  if club and tg_op = 'UPDATE' and new.points_awarded and new.customer_id is not null
     and ((new.payment_status = 'refunded' and old.payment_status is distinct from 'refunded')
       or (new.status = 'cancelled' and old.status is distinct from 'cancelled'))
     and not exists (select 1 from public.points_ledger where order_ref = new.ref and reason like 'Reversed:%') then
    select coalesce(sum(delta), 0) into earned from public.points_ledger where order_ref = new.ref and customer_id = new.customer_id and delta > 0;
    select points into bal from public.customers where id = new.customer_id;
    earned := least(earned, coalesce(bal, 0));
    if earned > 0 then
      insert into public.points_ledger (customer_id, delta, reason, order_ref)
      values (new.customer_id, -earned, 'Reversed: order ' || new.ref || case when new.payment_status = 'refunded' then ' refunded' else ' cancelled' end, new.ref);
    end if;
  end if;
  return new;
end $$;

create or replace function private.visit_points() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p int;
begin
  p := case when private.club_on() then private.club_points(new.customer_id, new.amount) else private.earn_for(new.amount) end;
  if p > 0 then insert into public.points_ledger (customer_id, delta, reason, created_by) values (new.customer_id, p, 'Store visit ₱' || new.amount, new.created_by); end if;
  return new;
end $$;

-- Tier check after the payment is saved (an AFTER trigger, so the new order counts in the spend).
create or replace function private.order_tier() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.payment_status = 'paid' and new.customer_id is not null and not new.is_test
     and (tg_op = 'INSERT' or old.payment_status is distinct from 'paid') then
    perform private.refresh_tier(new.customer_id);
  end if;
  return null;
end $$;
drop trigger if exists orders_tier on public.orders;
create trigger orders_tier after insert or update of payment_status on public.orders for each row execute function private.order_tier();

create or replace function private.visit_tier() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform private.refresh_tier(new.customer_id); return null; end $$;
drop trigger if exists store_visits_tier on public.store_visits;
create trigger store_visits_tier after insert on public.store_visits for each row execute function private.visit_tier();

-- New members start at Silver once the club is on.
create or replace function private.club_join_tier() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.tier is null and private.club_on() then new.tier := 'silver'; new.tier_since := now(); end if;
  return new;
end $$;
drop trigger if exists customers_club_tier on public.customers;
create trigger customers_club_tier before insert on public.customers for each row execute function private.club_join_tier();

-- ---------- Monthly tier review ----------
-- Run once a month (and once right after turning the club on, to place existing members).
-- Up: straight away. Same: clears any notice. Down: first run gives notice; a later run after the notice date applies it if spend is still short.
create or replace function public.privilege_review() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; earned text; nd int; n_up int := 0; n_notice int := 0; n_down int := 0; n_kept int := 0;
begin
  if (select auth.uid()) is not null and not private.has_perm('customers') then raise exception 'forbidden'; end if;
  if not private.club_on() then return jsonb_build_object('enabled', false); end if;
  select downgrade_notice_days into nd from public.loyalty_settings where id = 1;
  for c in select id, tier, tier_down_at from public.customers for update loop
    earned := private.tier_for_spend(private.rolling_spend(c.id));
    if private.tier_rank(earned) > private.tier_rank(c.tier) then
      update public.customers set tier = earned, tier_down_to = null, tier_down_at = null where id = c.id; n_up := n_up + 1;
    elsif private.tier_rank(earned) = private.tier_rank(c.tier) then
      update public.customers set tier_down_to = null, tier_down_at = null where id = c.id and tier_down_to is not null; n_kept := n_kept + 1;
    elsif c.tier_down_at is null then
      update public.customers set tier_down_to = earned, tier_down_at = now() + make_interval(days => nd) where id = c.id; n_notice := n_notice + 1;
    elsif c.tier_down_at <= now() then
      update public.customers set tier = earned, tier_down_to = null, tier_down_at = null where id = c.id; n_down := n_down + 1;
    else
      update public.customers set tier_down_to = earned where id = c.id; n_kept := n_kept + 1;
    end if;
  end loop;
  return jsonb_build_object('enabled', true, 'moved_up', n_up, 'notice_given', n_notice, 'moved_down', n_down, 'unchanged', n_kept);
end $$;
revoke all on function public.privilege_review() from public, anon;
grant execute on function public.privilege_review() to authenticated, service_role;

-- ---------- What a member sees ----------
create or replace function private.club_status(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.loyalty_settings; c public.customers; spend int; t text; nxt text; nxt_min int; cur_min int;
begin
  select * into s from public.loyalty_settings where id = 1;
  if not private.club_on() then return jsonb_build_object('enabled', false); end if;
  select * into c from public.customers where id = p_customer;
  if not found then return null; end if;
  spend := private.rolling_spend(p_customer);
  t := coalesce(c.tier, 'silver');
  select k, (v ->> 'min_spend')::int into nxt, nxt_min from jsonb_each(s.tiers) e(k, v)
   where private.tier_rank(k) = private.tier_rank(t) + 1;
  cur_min := coalesce((s.tiers -> t ->> 'min_spend')::int, 0);
  return jsonb_build_object(
    'enabled', true, 'tier', t, 'label', coalesce(s.tiers -> t ->> 'label', initcap(t)),
    'multiplier', private.tier_multiplier(t), 'window_months', s.tier_window_months, 'rolling_spend', spend,
    'next_tier', nxt, 'next_label', case when nxt is not null then coalesce(s.tiers -> nxt ->> 'label', initcap(nxt)) end,
    'next_min_spend', nxt_min, 'gap', case when nxt is not null then greatest(nxt_min - spend, 0) end,
    'progress_pct', case when nxt is null then 100 when nxt_min <= cur_min then 100
                         else least(100, greatest(0, floor(100.0 * (spend - cur_min) / (nxt_min - cur_min))))::int end,
    'peso_per_point', s.peso_per_point, 'redeem_points', s.redeem_points, 'redeem_value', s.redeem_value,
    'points_value', (c.points / s.redeem_points) * s.redeem_value,
    'down_to', c.tier_down_to, 'down_at', c.tier_down_at);
end $$;

-- Live member_me (copied 2026-12-12) plus the 'club' block.
create or replace function private.member_me(p_customer uuid, p_family uuid, p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.customers; ls public.loyalty_settings; me_name text; fam jsonb; led jsonb; pk int;
begin
  select * into c from public.customers where id = p_customer;
  if not found then return null; end if;
  select * into ls from public.loyalty_settings where id = 1;
  me_name := coalesce((select name from public.customer_family where id = p_family), c.name);
  select coalesce(jsonb_agg(jsonb_build_object('delta', delta, 'reason', reason, 'created_at', created_at) order by created_at desc), '[]')
    into led from (select * from public.points_ledger where customer_id = c.id order by created_at desc limit 20) x;
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'joined', f.joined_at is not null,
           'invite_open', f.joined_at is null and f.invite_expires > now()) order by f.created_at), '[]')
    into fam from public.customer_family f where f.customer_id = c.id;
  select count(*) into pk from public.member_passkeys where customer_id = c.id and family_id is not distinct from p_family;
  return jsonb_build_object(
    'token', p_token, 'name', c.name, 'phone', left(c.phone, 4) || '•••' || right(c.phone, 4), 'email', case when p_family is null then c.email end,
    'points', c.points, 'marketing', c.marketing_opt_in, 'since', c.created_at, 'history', led,
    'program', jsonb_build_object('enabled', ls.enabled, 'points_per_peso', ls.points_per_peso, 'welcome_points', ls.welcome_points, 'redeem_note', ls.redeem_note),
    'me_name', me_name, 'first_name', split_part(me_name, ' ', 1), 'is_owner', p_family is null,
    'card_no', c.card_no, 'tier', c.tier, 'tier_since', c.tier_since,
    'tier_label', case when c.tier is null then null else coalesce(ls.tiers -> c.tier ->> 'label', initcap(c.tier)) end,
    'tier_benefits', case when c.tier is null then null else ls.tiers -> c.tier ->> 'benefits' end,
    'tiers', ls.tiers, 'max_family', ls.max_family,
    'family', case when p_family is null then fam else (select coalesce(jsonb_agg(jsonb_build_object('name', e ->> 'name')), '[]') from jsonb_array_elements(fam) e where (e ->> 'joined')::boolean) end,
    'passkeys', pk,
    'club', private.club_status(c.id));
end $$;

-- ---------- Qashier (in-store POS) customer list ----------
create or replace function private.norm_ph_mobile(x text) returns text
language plpgsql immutable set search_path = '' as $$
declare d text := regexp_replace(coalesce(x, ''), '\D', '', 'g');
begin
  if d ~ '^639\d{9}$' then d := '0' || substr(d, 3);
  elsif d ~ '^9\d{9}$' then d := '0' || d; end if;
  return case when d ~ '^09\d{9}$' then d end;
end $$;

create table if not exists public.pos_customers (
  id bigint generated always as identity primary key,
  phone text not null unique check (phone ~ '^09\d{9}$'),
  name text, email text,
  source text not null default 'qashier',
  visits int check (visits >= 0), spend int check (spend >= 0), last_visit date,   -- as the POS reports them; never turned into points
  customer_id uuid references public.customers (id) on delete set null,
  imported_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
create index if not exists pos_customers_customer on public.pos_customers (customer_id);
alter table public.pos_customers enable row level security;   -- writes only through admin_import_pos_customers
revoke insert, update, delete on public.pos_customers from anon, authenticated;
revoke select on public.pos_customers from anon;
drop policy if exists "staff with customers read pos customers" on public.pos_customers;
create policy "staff with customers read pos customers" on public.pos_customers for select to authenticated using ((select private.has_perm('customers')));

-- rows: [{"name","phone","email","visits","spend","last_visit"}, ...] (up to 5000 a call). Upserts by mobile; links to a member with the same mobile.
create or replace function public.admin_import_pos_customers(p_rows jsonb, p_source text default 'qashier') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb; ph text; n_saved int := 0; n_bad int := 0; n_linked int;
begin
  if (select auth.uid()) is not null and not private.has_perm('customers') then raise exception 'forbidden'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'rows must be a list'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'too many rows (max 5000 a call)'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    ph := private.norm_ph_mobile(r ->> 'phone');
    if ph is null then n_bad := n_bad + 1; continue; end if;
    begin
      insert into public.pos_customers as p (phone, name, email, source, visits, spend, last_visit, customer_id)
      values (ph, nullif(btrim(r ->> 'name'), ''), nullif(lower(btrim(r ->> 'email')), ''), coalesce(nullif(p_source, ''), 'qashier'),
              round((r ->> 'visits')::numeric)::int, round((r ->> 'spend')::numeric)::int, (r ->> 'last_visit')::date,
              (select id from public.customers where phone = ph))
      on conflict (phone) do update set
        name = coalesce(excluded.name, p.name), email = coalesce(excluded.email, p.email),
        visits = coalesce(excluded.visits, p.visits), spend = coalesce(excluded.spend, p.spend),
        last_visit = greatest(excluded.last_visit, p.last_visit), customer_id = coalesce(p.customer_id, excluded.customer_id), updated_at = now();
      n_saved := n_saved + 1;
    exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range or check_violation then
      n_bad := n_bad + 1;
    end;
  end loop;
  select count(*) into n_linked from public.pos_customers where customer_id is not null;
  return jsonb_build_object('received', jsonb_array_length(p_rows), 'saved', n_saved, 'skipped', n_bad, 'linked_total', n_linked,
                            'total', (select count(*) from public.pos_customers));
end $$;
revoke all on function public.admin_import_pos_customers(jsonb, text) from public, anon;
grant execute on function public.admin_import_pos_customers(jsonb, text) to authenticated, service_role;

-- A member who joins (or changes mobile) is matched to their Qashier record.
create or replace function private.link_pos_customer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.pos_customers set customer_id = new.id, updated_at = now() where phone = new.phone and customer_id is null;
  return null;
end $$;
drop trigger if exists customers_link_pos on public.customers;
create trigger customers_link_pos after insert or update of phone on public.customers for each row execute function private.link_pos_customer();

revoke all on function private.refresh_tier(uuid) from public, anon, authenticated;
revoke all on function private.club_status(uuid) from public, anon, authenticated;
