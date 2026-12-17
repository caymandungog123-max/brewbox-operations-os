-- Points on purchases: an Owner-only on/off switch in the back office.
--
-- Why: the store POS (Qashier) gives its own points, so points here on app/website orders and counter check-ins
-- would give customers points twice. While the switch is OFF:
--   * paid orders and counter check-ins earn no points here (they are marked as done, so turning the switch
--     back on later never pays points for orders that were paid while it was off);
--   * new members still get their welcome points when they join (the master "Points are ON" switch still controls those);
--   * points members already have stay as they are, and staff can still take points off when a member uses them,
--     or add points by hand (the APPLY POINTS form in a member's profile);
--   * refunds and cancellations still take back points an order earned earlier;
--   * Privilege Club tiers still follow spend, so members still move up a tier.
-- Every flip is logged in public.points_switch_log with who and when. Only the Owner can flip it from the back office.
--
-- Safe to run more than once. Adding the column changes nothing: it starts ON, which is how points work today.
-- To start with points on purchases OFF at go-live, run once after this file:
--   update public.loyalty_settings set earn_enabled = false where id = 1;

alter table public.loyalty_settings
  add column if not exists earn_enabled boolean not null default true,
  add column if not exists earn_changed_at timestamptz,
  add column if not exists earn_changed_by text;

create table if not exists public.points_switch_log (
  id bigint generated always as identity primary key,
  earn_enabled boolean not null,
  changed_by uuid,
  changed_by_name text,
  changed_at timestamptz not null default now()
);
alter table public.points_switch_log enable row level security;
revoke all on public.points_switch_log from anon, authenticated;
grant select on public.points_switch_log to authenticated;
drop policy if exists "staff read points switch log" on public.points_switch_log;
create policy "staff read points switch log" on public.points_switch_log for select to authenticated
  using ((select private.has_perm('customers')));

-- Only the Owner may change the switch from the app. Changes made with no signed-in user (the database itself,
-- e.g. at go-live) are allowed and logged as "System".
create or replace function private.points_switch_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who uuid := (select auth.uid()); nm text;
begin
  if new.earn_enabled is distinct from old.earn_enabled then
    if who is not null and not private.is_owner() then
      raise exception 'Only the Owner can switch points on purchases on or off.' using errcode = '42501';
    end if;
    select coalesce(nullif(trim(a.name), ''), a.email) into nm from public.admins a where a.user_id = who;
    nm := coalesce(nm, 'System');
    new.earn_changed_at := now();
    new.earn_changed_by := nm;
    insert into public.points_switch_log (earn_enabled, changed_by, changed_by_name) values (new.earn_enabled, who, nm);
  else
    -- nobody can rewrite who changed it last
    new.earn_changed_at := old.earn_changed_at;
    new.earn_changed_by := old.earn_changed_by;
  end if;
  return new;
end $$;
revoke all on function private.points_switch_guard() from public, anon, authenticated;
drop trigger if exists loyalty_points_switch on public.loyalty_settings;
create trigger loyalty_points_switch before update on public.loyalty_settings
  for each row execute function private.points_switch_guard();

-- True when purchases earn points: the program is on and points on purchases are on.
create or replace function private.earn_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled and earn_enabled from public.loyalty_settings where id = 1), false)
$$;
revoke all on function private.earn_on() from public, anon, authenticated;

-- Orders: same as before (containers and delivery don't earn), but no points while points on purchases are off.
create or replace function private.order_points() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p int; earned int; bal int; club boolean := private.club_on();
begin
  if new.payment_status = 'paid' and new.customer_id is not null and not new.points_awarded and not new.is_test then
    if private.earn_on() then
      p := case when club then private.club_points(new.customer_id, new.total - coalesce(new.delivery_fee, 0) - coalesce(new.container_fee, 0)) else private.earn_for(new.total - coalesce(new.container_fee, 0)) end;
    else
      p := 0;
    end if;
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

-- Counter check-ins: no points while points on purchases are off (the POS gives its own).
create or replace function private.visit_points() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p int;
begin
  if not private.earn_on() then return new; end if;
  p := case when private.club_on() then private.club_points(new.customer_id, new.amount) else private.earn_for(new.amount) end;
  if p > 0 then insert into public.points_ledger (customer_id, delta, reason, created_by) values (new.customer_id, p, 'Store visit ₱' || new.amount, new.created_by); end if;
  return new;
end $$;

-- The customer app reads program.earn to say "points on purchases are paused" instead of "you earn 1 point per ₱100".
-- Same as the live function, plus 'earn' in the program block.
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
    'program', jsonb_build_object('enabled', ls.enabled, 'points_per_peso', ls.points_per_peso, 'welcome_points', ls.welcome_points, 'redeem_note', ls.redeem_note,
                                  'earn', coalesce(ls.earn_enabled, true)),
    'me_name', me_name, 'first_name', split_part(me_name, ' ', 1), 'is_owner', p_family is null,
    'card_no', c.card_no, 'tier', c.tier, 'tier_since', c.tier_since,
    'tier_label', case when c.tier is null then null else coalesce(ls.tiers -> c.tier ->> 'label', initcap(c.tier)) end,
    'tier_benefits', case when c.tier is null then null else ls.tiers -> c.tier ->> 'benefits' end,
    'tiers', ls.tiers, 'max_family', ls.max_family,
    'family', case when p_family is null then fam else (select coalesce(jsonb_agg(jsonb_build_object('name', e ->> 'name')), '[]') from jsonb_array_elements(fam) e where (e ->> 'joined')::boolean) end,
    'passkeys', pk,
    'club', private.club_status(c.id));
end $$;
