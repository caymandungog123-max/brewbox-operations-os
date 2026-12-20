-- Activity log: every change a team member makes in the back office (yours included), who, when, what, before and after.
-- Only the Owner can read it. Nobody can edit or delete a line, not even the server (guard triggers below).
-- Staff only: changes made by customers, payment callbacks and the system itself are not logged here.
-- Safe to run twice.

create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_name text,
  actor_role text,
  action text not null check (action in ('added', 'edited', 'deleted', 'signed_in')),
  area text not null,
  thing text,
  table_name text,
  record_id text,
  record_label text,
  changes jsonb,            -- edits: { column: { "from": old, "to": new } }
  snapshot jsonb,           -- adds: the new record; deletes: the record as it was
  auto boolean not null default false, -- true = a knock-on change the database made because of the person's action
  via text,
  device text,
  ip text,
  search text generated always as (lower(coalesce(actor_name, '') || ' ' || area || ' ' || coalesce(thing, '') || ' ' || coalesce(record_label, '') || ' ' || coalesce(changes::text, '') || ' ' || coalesce(snapshot::text, ''))) stored
);
create index if not exists activity_log_at on public.activity_log (at desc);
create index if not exists activity_log_actor on public.activity_log (actor_id, at desc);
create index if not exists activity_log_area on public.activity_log (area, at desc);

alter table public.activity_log enable row level security;
drop policy if exists "owner reads activity log" on public.activity_log;
create policy "owner reads activity log" on public.activity_log for select to authenticated using ((select private.is_owner()));
revoke all on public.activity_log from anon, authenticated, service_role;
grant select on public.activity_log to authenticated;

-- Append-only: no edits, deletes or wipes, from anyone (the service role skips RLS but not triggers).
create or replace function private.activity_log_lock() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'The activity log can''t be changed or deleted.';
end $$;
drop trigger if exists activity_log_no_change on public.activity_log;
create trigger activity_log_no_change before update or delete on public.activity_log for each row execute function private.activity_log_lock();
drop trigger if exists activity_log_no_wipe on public.activity_log;
create trigger activity_log_no_wipe before truncate on public.activity_log for each statement execute function private.activity_log_lock();

-- Columns whose values are secrets: the log says they changed but never stores them.
create or replace function private.audit_secret(k text) returns boolean language sql immutable set search_path = '' as $$
  select k ~ '(secret|_key$|token|salt|hash|jwk|^auth$|p256dh|password|google_sub)'
$$;
create or replace function private.audit_mask(r jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(e.key, case when private.audit_secret(e.key) and e.value <> 'null'::jsonb then '"(hidden)"'::jsonb else e.value end), '{}'::jsonb)
  from jsonb_each(r) e
$$;

create or replace function private.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c jsonb; h jsonb; uid uuid; via text; who record;
  o jsonb; n jsonb; r jsonb; ch jsonb := '{}'::jsonb; k text; act text; lbl text; snap jsonb; area text; thing text; cust text;
  -- housekeeping columns that change by themselves (timestamps, rider GPS pings, read receipts)
  ign constant text[] := array['updated_at', 'last_seen_at', 'duty_lat', 'duty_lng', 'duty_at', 'read_by_store_at', 'read_by_customer_at',
    'last_msg_at', 'recheck_at', 'ready_seen_at', 'rider_notified_at', 'pool_notified_at', 'last_used_at', 'search'];
begin
  -- Who did it: the signed-in person, or (for the back office's server functions) the staff member the function checked.
  begin c := nullif(current_setting('request.jwt.claims', true), '')::jsonb; exception when others then c := null; end;
  if coalesce(c->>'role', '') = 'service_role' then
    begin h := nullif(current_setting('request.headers', true), '')::jsonb; exception when others then h := null; end;
    begin uid := nullif(h->>'x-tbb-actor', '')::uuid; exception when others then uid := null; end;
    via := nullif(left(h->>'x-tbb-via', 30), '');
  else
    begin uid := nullif(c->>'sub', '')::uuid; exception when others then uid := null; end;
  end if;
  if uid is null then return null; end if;
  select a.user_id, coalesce(nullif(a.name, ''), a.email) as nm, a.role into who from public.admins a where a.user_id = uid;
  if not found then return null; end if; -- customers and the system are not staff
  via := coalesce(via, case when who.role = 'rider' then 'Rider app' else 'Back office' end);

  if tg_op = 'INSERT' then
    n := to_jsonb(new); r := n; act := 'added'; snap := private.audit_mask(n);
  elsif tg_op = 'DELETE' then
    o := to_jsonb(old); r := o; act := 'deleted'; snap := private.audit_mask(o);
  else
    o := to_jsonb(old); n := to_jsonb(new); r := n; act := 'edited';
    for k in select jsonb_object_keys(n) loop
      continue when k = any(ign);
      if (o->k) is distinct from (n->k) then
        if private.audit_secret(k) then
          ch := ch || jsonb_build_object(k, jsonb_build_object('from', case when o->>k is null then null else '(hidden)' end, 'to', case when n->>k is null then null else '(hidden)' end));
        else
          ch := ch || jsonb_build_object(k, jsonb_build_object('from', o->k, 'to', n->k));
        end if;
      end if;
    end loop;
    if ch = '{}'::jsonb then return null; end if; -- only housekeeping columns moved
  end if;

  area := case
    when tg_table_name in ('orders', 'order_messages') then 'Orders'
    when tg_table_name in ('products', 'containers') then 'Menu & prices'
    when tg_table_name in ('store_settings', 'delivery_zones') then 'Store settings'
    when tg_table_name in ('customers', 'customer_family', 'member_passkeys', 'points_ledger', 'store_visits', 'pos_customers', 'loyalty_settings', 'signin_codes') then 'Customers & points'
    when tg_table_name like 'catering%' then 'Catering'
    when tg_table_name in ('campaigns', 'promos') then 'Promos & rewards'
    when tg_table_name in ('crm_settings') or tg_table_name like 'sms%' then 'CRM & texts'
    when tg_table_name in ('support_requests', 'support_calls') then 'Help requests'
    when tg_table_name = 'delivery_ratings' then 'Deliveries'
    when tg_table_name = 'payment_settings' then 'Payments'
    when tg_table_name = 'admins' then 'Team'
    when tg_table_name like 'purchase%' or tg_table_name like 'supplier%' then 'Purchasing'
    else initcap(replace(tg_table_name, '_', ' ')) end;
  thing := case tg_table_name
    when 'orders' then 'order' when 'order_messages' then 'order message' when 'products' then 'menu item' when 'containers' then 'container'
    when 'store_settings' then 'store settings' when 'delivery_zones' then 'delivery zone' when 'customers' then 'customer'
    when 'customer_family' then 'family member' when 'member_passkeys' then 'fingerprint sign-in' when 'points_ledger' then 'points'
    when 'store_visits' then 'store visit' when 'pos_customers' then 'POS customer' when 'loyalty_settings' then 'points program settings'
    when 'signin_codes' then 'counter sign-in code' when 'catering_inquiries' then 'catering event' when 'catering_messages' then 'catering message'
    when 'catering_payments' then 'catering payment' when 'catering_prices' then 'catering price' when 'catering_settings' then 'catering page settings'
    when 'campaigns' then 'promo send' when 'promos' then 'promo' when 'crm_settings' then 'CRM settings' when 'sms_automations' then 'automatic text'
    when 'sms_seasons' then 'text campaign' when 'sms_templates' then 'text template' when 'support_requests' then 'help request'
    when 'support_calls' then 'in-app call' when 'delivery_ratings' then 'delivery rating' when 'payment_settings' then 'payment keys'
    when 'admins' then 'team member' when 'purchase_requests' then 'purchase request' when 'purchase_request_lines' then 'purchase request item'
    when 'purchase_items' then 'purchase item' when 'purchase_budgets' then 'purchase budget' when 'purchase_categories' then 'purchase category'
    when 'purchase_settings' then 'purchasing settings' when 'suppliers' then 'supplier' when 'supplier_items' then 'supplier price'
    when 'supplier_issues' then 'supplier issue' else replace(tg_table_name, '_', ' ') end;

  -- A short name for the record so the line reads "edited order TBB-261220-ABCD".
  if r ? 'customer_id' and nullif(r->>'customer_id', '') is not null and tg_table_name <> 'customers' then
    select cu.name into cust from public.customers cu where cu.id = (r->>'customer_id')::uuid;
  end if;
  -- (IF branches, not one CASE: each lookup is only prepared for the table that needs it)
  if tg_table_name = 'points_ledger' then
    lbl := concat_ws(' · ', cust, (case when (r->>'delta')::int > 0 then '+' else '' end) || (r->>'delta') || ' pts', r->>'reason');
  elsif tg_table_name in ('order_messages', 'delivery_ratings') then
    select od.ref into lbl from public.orders od where od.id = (r->>'order_id')::uuid;
  elsif tg_table_name = 'purchase_request_lines' then
    select pr.ref into lbl from public.purchase_requests pr where pr.id = (r->>'request_id')::uuid;
  elsif tg_table_name in ('supplier_items', 'supplier_issues') then
    select s.name into lbl from public.suppliers s where s.id = (r->>'supplier_id')::uuid;
  elsif tg_table_name = 'purchase_budgets' then
    lbl := concat_ws(' · ', r->>'category_id', r->>'month');
  elsif tg_table_name = 'catering_messages' then
    select ci.ref into lbl from public.catering_inquiries ci where ci.id = (r->>'inquiry_id')::uuid;
  elsif tg_table_name not like '%settings' then
    lbl := coalesce(r->>'ref', r->>'name', r->>'title', r->>'label', r->>'code', r->>'email', cust, r->>'key');
  end if;
  if lbl is null and cust is not null then lbl := cust; end if;

  insert into public.activity_log (actor_id, actor_name, actor_role, action, area, thing, table_name, record_id, record_label, changes, snapshot, auto, via)
  values (who.user_id, who.nm, who.role, act, area, thing, tg_table_name,
          left(coalesce(r->>'id', r->>'user_id', r->>'key', r->>'order_id', r->>'customer_id', r->>'category_id'), 100), left(lbl, 200),
          case when act = 'edited' then ch end, case when act <> 'edited' then snap end, pg_trigger_depth() > 1, via);
  return null;
exception when others then
  -- Never block the person's work because of the log.
  raise warning 'activity log skipped: %', sqlerrm;
  return null;
end $$;
revoke all on function private.audit_row() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['admins', 'campaigns', 'catering_inquiries', 'catering_messages', 'catering_payments', 'catering_prices', 'catering_settings',
    'containers', 'crm_settings', 'customer_family', 'customers', 'delivery_ratings', 'delivery_zones', 'loyalty_settings', 'member_passkeys',
    'order_messages', 'orders', 'payment_settings', 'points_ledger', 'pos_customers', 'products', 'promos', 'purchase_budgets', 'purchase_categories',
    'purchase_items', 'purchase_request_lines', 'purchase_requests', 'purchase_settings', 'signin_codes', 'sms_automations', 'sms_seasons',
    'sms_templates', 'store_settings', 'store_visits', 'supplier_issues', 'supplier_items', 'suppliers', 'support_calls', 'support_requests']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists tbb_activity on public.%I', t);
      execute format('create trigger tbb_activity after insert or update or delete on public.%I for each row execute function private.audit_row()', t);
    end if;
  end loop;
end $$;

-- Sign-ins of team members (device and IP), from Supabase's own session table.
create or replace function private.audit_signin() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who record;
begin
  select a.user_id, coalesce(nullif(a.name, ''), a.email) as nm, a.role into who from public.admins a where a.user_id = new.user_id;
  if found then
    insert into public.activity_log (actor_id, actor_name, actor_role, action, area, thing, table_name, record_id, via, device, ip)
    values (who.user_id, who.nm, who.role, 'signed_in', 'Sign-in', 'sign-in', 'sessions', new.id::text,
            case when who.role = 'rider' then 'Rider app' else 'Back office' end, left(new.user_agent, 300), host(new.ip));
  end if;
  return null;
exception when others then
  return null; -- a sign-in must never fail because of the log
end $$;
revoke all on function private.audit_signin() from public, anon, authenticated;

do $$
begin
  if to_regclass('auth.sessions') is not null then
    begin grant usage on schema private to supabase_auth_admin; grant execute on function private.audit_signin() to supabase_auth_admin;
    exception when undefined_object then null; end;
    execute 'drop trigger if exists tbb_activity_signin on auth.sessions';
    execute 'create trigger tbb_activity_signin after insert on auth.sessions for each row execute function private.audit_signin()';
  end if;
end $$;
