-- Commissary purchasing in the Supabase hub: a purchaser account, suppliers with map location and photos,
-- item cards (raw, finished, packaging, supplies) with quality standards and accepted brands,
-- purchase requests that go to approval before they are ordered, monthly budgets per category,
-- and a quality check on receiving that is recorded against the supplier.
--
-- Rules (ERP fix list build plan, decided 2026-12-12):
--   * Monthly budgets per category. The amount left is shown before each request.
--   * The Operations Manager (permission purchase_approve) approves every request.
--     The Owner also approves anything above purchase_settings.owner_approval_over (₱10,000),
--     and anything that would take a category over its monthly budget.
--   * The purchaser (permission purchasing) sees only buying, suppliers and items.
--
-- New tables only, plus two new team permissions and the purchaser role. Nothing existing changes behaviour.
-- Safe to run more than once.

-- ---------- Team: purchaser role and two permissions ----------
alter table public.admins drop constraint if exists admins_perms_check;
alter table public.admins add constraint admins_perms_check
  check (perms <@ array['orders','backdate','menu','customers','store','exports','payments','deliver','purchasing','purchase_approve']::text[]);
alter table public.admins drop constraint if exists admins_role_check;
alter table public.admins add constraint admins_role_check
  check (role in ('owner','manager','cashier','marketing','custom','rider','purchaser'));

-- ---------- Settings ----------
create table if not exists public.purchase_settings (
  id int primary key default 1 check (id = 1),
  owner_approval_over numeric(12,2) not null default 10000 check (owner_approval_over >= 0),
  updated_at timestamptz not null default now());
insert into public.purchase_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.purchase_categories (
  id text primary key check (id ~ '^[a-z0-9_]{2,30}$'),
  name text not null check (char_length(name) between 2 and 60),
  sort int not null default 0,
  active boolean not null default true);
insert into public.purchase_categories (id, name, sort) values
  ('coffee', 'Coffee and tea', 1), ('dairy', 'Dairy and milk', 2), ('syrups', 'Syrups and sauces', 3),
  ('food', 'Food ingredients', 4), ('packaging', 'Cups and packaging', 5), ('supplies', 'Cleaning and supplies', 6),
  ('equipment', 'Equipment and repairs', 7)
on conflict (id) do nothing;

create table if not exists public.purchase_budgets (
  category_id text not null references public.purchase_categories (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  amount numeric(12,2) not null check (amount >= 0),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (category_id, month));

-- ---------- Suppliers and items ----------
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  contact_name text, phone text, email text,
  address text, lat double precision check (lat between -90 and 90), lng double precision check (lng between -180 and 180),
  terms text,                      -- e.g. cash on delivery, 15 days
  notes text,
  photo_path text,                 -- storage bucket "purchasing"
  active boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());

create table if not exists public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  code text unique check (code ~ '^[A-Z0-9][A-Z0-9_-]{1,29}$'),   -- the shared product code
  name text not null check (char_length(name) between 2 and 80),
  kind text not null default 'raw' check (kind in ('raw', 'finished', 'packaging', 'supply')),
  category_id text references public.purchase_categories (id),
  unit text not null default 'pc' check (char_length(unit) between 1 and 12),
  photo_path text,
  quality_standard text,           -- what a good delivery looks like
  accepted_brands text[] not null default '{}',
  par_qty numeric(12,3) check (par_qty >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());

create table if not exists public.supplier_items (
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  item_id uuid not null references public.purchase_items (id) on delete cascade,
  last_price numeric(12,2) check (last_price >= 0),
  last_price_at timestamptz,
  primary key (supplier_id, item_id));

-- ---------- Purchase requests ----------
create table if not exists public.purchase_requests (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  status text not null default 'draft'
    check (status in ('draft','submitted','needs_owner','approved','rejected','ordered','partly_received','received','cancelled')),
  requested_by uuid not null default auth.uid(),
  supplier_id uuid references public.suppliers (id),
  category_id text not null references public.purchase_categories (id),
  needed_by date,
  note text,
  total numeric(12,2) not null default 0,
  budget_month date,
  over_budget boolean not null default false,
  submitted_at timestamptz,
  manager_by uuid, manager_at timestamptz,
  owner_by uuid, owner_at timestamptz,
  decided_note text,
  ordered_at timestamptz, received_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
create index if not exists purchase_requests_status on public.purchase_requests (status, created_at desc);
create index if not exists purchase_requests_budget on public.purchase_requests (category_id, budget_month);

create table if not exists public.purchase_request_lines (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.purchase_requests (id) on delete cascade,
  item_id uuid not null references public.purchase_items (id),
  qty numeric(12,3) not null check (qty > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  line_total numeric(12,2) generated always as (round(qty * unit_price, 2)) stored,
  received_qty numeric(12,3) check (received_qty >= 0),
  quality_ok boolean,
  quality_note text);
create index if not exists purchase_request_lines_request on public.purchase_request_lines (request_id);

create table if not exists public.purchase_events (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.purchase_requests (id) on delete cascade,
  action text not null,
  note text,
  by_user uuid default auth.uid(),
  at timestamptz not null default now());
create index if not exists purchase_events_request on public.purchase_events (request_id, at);

create table if not exists public.supplier_issues (
  id bigint generated always as identity primary key,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  request_id uuid references public.purchase_requests (id) on delete set null,
  item_id uuid references public.purchase_items (id) on delete set null,
  kind text not null check (kind in ('short', 'quality')),
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now());
create index if not exists supplier_issues_supplier on public.supplier_issues (supplier_id, created_at desc);

-- ---------- Who can do what ----------
create or replace function private.can_buy() returns boolean
language sql stable security definer set search_path = '' as $$ select private.has_perm('purchasing') $$;
create or replace function private.can_approve_buy() returns boolean
language sql stable security definer set search_path = '' as $$ select private.has_perm('purchase_approve') $$;
create or replace function private.sees_buying() returns boolean
language sql stable security definer set search_path = '' as $$ select private.has_perm('purchasing') or private.has_perm('purchase_approve') or private.has_perm('exports') $$;
revoke all on function private.can_buy(), private.can_approve_buy(), private.sees_buying() from public, anon;
grant execute on function private.can_buy(), private.can_approve_buy(), private.sees_buying() to authenticated;

alter table public.purchase_settings enable row level security;
alter table public.purchase_categories enable row level security;
alter table public.purchase_budgets enable row level security;
alter table public.suppliers enable row level security;
alter table public.purchase_items enable row level security;
alter table public.supplier_items enable row level security;
alter table public.purchase_requests enable row level security;
alter table public.purchase_request_lines enable row level security;
alter table public.purchase_events enable row level security;
alter table public.supplier_issues enable row level security;

do $$
declare t text;
begin
  foreach t in array array['purchase_settings','purchase_categories','purchase_budgets','suppliers','purchase_items','supplier_items',
                           'purchase_requests','purchase_request_lines','purchase_events','supplier_issues'] loop
    execute format('revoke all on public.%I from anon', t);
    execute format('drop policy if exists "buying staff read" on public.%I', t);
    execute format('create policy "buying staff read" on public.%I for select to authenticated using ((select private.sees_buying()))', t);
  end loop;
  -- The purchaser keeps the supplier and item lists.
  foreach t in array array['suppliers','purchase_items','supplier_items'] loop
    execute format('drop policy if exists "purchaser adds" on public.%I', t);
    execute format('create policy "purchaser adds" on public.%I for insert to authenticated with check ((select private.can_buy()))', t);
    execute format('drop policy if exists "purchaser edits" on public.%I', t);
    execute format('create policy "purchaser edits" on public.%I for update to authenticated using ((select private.can_buy())) with check ((select private.can_buy()))', t);
  end loop;
  -- The purchaser can take an item off a supplier's list.
  drop policy if exists "purchaser removes" on public.supplier_items;
  create policy "purchaser removes" on public.supplier_items for delete to authenticated using ((select private.can_buy()));
  -- Budgets, categories and the approval limit are the Owner's.
  foreach t in array array['purchase_settings','purchase_categories','purchase_budgets'] loop
    execute format('drop policy if exists "owner edits" on public.%I', t);
    execute format('create policy "owner edits" on public.%I for all to authenticated using ((select private.is_owner())) with check ((select private.is_owner()))', t);
  end loop;
end $$;
-- Requests, lines, events and issues change only through the functions below.
revoke insert, update, delete on public.purchase_requests, public.purchase_request_lines, public.purchase_events, public.supplier_issues from authenticated;

-- ---------- Budget ----------
-- Committed = requests in that category and month that are approved or further (and waiting ones, so two requests can't both squeeze into the same peso).
create or replace function private.budget_used(p_category text, p_month date, p_except uuid default null) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(total), 0) from public.purchase_requests
  where category_id = p_category and budget_month = p_month and id is distinct from p_except
    and status in ('submitted', 'needs_owner', 'approved', 'ordered', 'partly_received', 'received')
$$;

create or replace function public.purchase_budget_status(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m date := date_trunc('month', coalesce(p_month, (now() at time zone 'Asia/Manila')::date))::date;
begin
  if not private.sees_buying() then raise exception 'forbidden'; end if;
  return jsonb_build_object('month', m, 'categories', coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'budget', b.amount,
             'used', private.budget_used(c.id, m), 'left', case when b.amount is null then null else b.amount - private.budget_used(c.id, m) end)
           order by c.sort, c.name)
    from public.purchase_categories c left join public.purchase_budgets b on b.category_id = c.id and b.month = m
    where c.active), '[]'::jsonb));
end $$;

-- ---------- Requests ----------
create or replace function private.next_pr_ref() returns text
language plpgsql security definer set search_path = '' as $$
declare p text := 'PR-' || to_char(now() at time zone 'Asia/Manila', 'YYMM') || '-'; n int;
begin
  perform pg_advisory_xact_lock(hashtext('purchase_ref'));
  select coalesce(max(substr(ref, 9)::int), 0) + 1 into n from public.purchase_requests where ref like p || '%';
  return p || lpad(n::text, 4, '0');
end $$;

create or replace function private.pr_log(p_id uuid, p_action text, p_note text default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.purchase_events (request_id, action, note) values (p_id, p_action, p_note)
$$;

-- Create or update a draft. p: {id?, supplier_id, category_id, needed_by, note, lines:[{item_id, qty, unit_price}]}
create or replace function public.purchase_request_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.purchase_requests; l jsonb; rid uuid := nullif(p ->> 'id', '')::uuid;
begin
  if not private.can_buy() then raise exception 'forbidden'; end if;
  if jsonb_typeof(p -> 'lines') is distinct from 'array' or jsonb_array_length(p -> 'lines') = 0 then raise exception 'Add at least one item.'; end if;
  if jsonb_array_length(p -> 'lines') > 100 then raise exception 'Too many lines (max 100).'; end if;
  if rid is null then
    insert into public.purchase_requests (ref, category_id) values (private.next_pr_ref(), p ->> 'category_id') returning * into r;
    perform private.pr_log(r.id, 'created');
  else
    select * into r from public.purchase_requests where id = rid for update;
    if not found then raise exception 'That request no longer exists.'; end if;
    if r.status <> 'draft' then raise exception 'Only a draft can be changed.'; end if;
    if r.requested_by is distinct from (select auth.uid()) and not private.is_owner() then raise exception 'Only the person who made this draft can change it.'; end if;
    delete from public.purchase_request_lines where request_id = r.id;
  end if;
  update public.purchase_requests set supplier_id = nullif(p ->> 'supplier_id', '')::uuid, category_id = p ->> 'category_id',
    needed_by = nullif(p ->> 'needed_by', '')::date, note = nullif(btrim(p ->> 'note'), ''), updated_at = now()
  where id = r.id;
  for l in select * from jsonb_array_elements(p -> 'lines') loop
    insert into public.purchase_request_lines (request_id, item_id, qty, unit_price)
    values (r.id, (l ->> 'item_id')::uuid, (l ->> 'qty')::numeric, coalesce((l ->> 'unit_price')::numeric, 0));
  end loop;
  update public.purchase_requests set total = (select coalesce(sum(line_total), 0) from public.purchase_request_lines where request_id = r.id) where id = r.id;
  return private.pr_json(r.id);
end $$;

create or replace function private.pr_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(r) || jsonb_build_object(
    'supplier', (select jsonb_build_object('id', s.id, 'name', s.name) from public.suppliers s where s.id = r.supplier_id),
    'requested_by_name', (select coalesce(a.name, a.email) from public.admins a where a.user_id = r.requested_by),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'item', i.name, 'unit', i.unit, 'qty', l.qty,
                         'unit_price', l.unit_price, 'line_total', l.line_total, 'received_qty', l.received_qty, 'quality_ok', l.quality_ok,
                         'quality_note', l.quality_note) order by l.id)
                       from public.purchase_request_lines l join public.purchase_items i on i.id = l.item_id where l.request_id = r.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('action', e.action, 'note', e.note, 'at', e.at,
                          'by', (select coalesce(a.name, a.email) from public.admins a where a.user_id = e.by_user)) order by e.at, e.id)
                        from public.purchase_events e where e.request_id = r.id), '[]'::jsonb))
  from public.purchase_requests r where r.id = p_id
$$;

create or replace function public.purchase_request_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.sees_buying() then raise exception 'forbidden'; end if;
  return private.pr_json(p_id);
end $$;

-- Send a draft for approval. Works out the budget month and whether it goes over.
create or replace function public.purchase_request_submit(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.purchase_requests; m date := date_trunc('month', (now() at time zone 'Asia/Manila')::date)::date; bud numeric;
begin
  if not private.can_buy() then raise exception 'forbidden'; end if;
  select * into r from public.purchase_requests where id = p_id for update;
  if not found then raise exception 'That request no longer exists.'; end if;
  if r.status <> 'draft' then raise exception 'This request was already sent.'; end if;
  if r.supplier_id is null then raise exception 'Pick a supplier first.'; end if;
  if r.total <= 0 then raise exception 'Add prices so the total is more than ₱0.'; end if;
  perform pg_advisory_xact_lock(hashtext('purchase_budget:' || r.category_id));
  select amount into bud from public.purchase_budgets where category_id = r.category_id and month = m;
  update public.purchase_requests set status = 'submitted', submitted_at = now(), budget_month = m, updated_at = now(),
    over_budget = bud is not null and private.budget_used(r.category_id, m, r.id) + r.total > bud
  where id = r.id;
  perform private.pr_log(r.id, 'submitted', '₱' || to_char(r.total, 'FM999,999,990.00'));
  return private.pr_json(r.id);
end $$;

-- Approve or reject. The Operations Manager decides first; the Owner also decides when the total is over the limit or over budget.
-- The Owner can decide at either step, which covers both.
create or replace function public.purchase_request_decide(p_id uuid, p_approve boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.purchase_requests; lim numeric; owner boolean := private.is_owner(); needs_owner boolean;
begin
  if not (owner or private.can_approve_buy()) then raise exception 'forbidden'; end if;
  select * into r from public.purchase_requests where id = p_id for update;
  if not found then raise exception 'That request no longer exists.'; end if;
  if r.status not in ('submitted', 'needs_owner') then raise exception 'This request is not waiting for approval.'; end if;
  if r.status = 'needs_owner' and not owner then raise exception 'This one waits for the Owner.'; end if;
  if r.requested_by = (select auth.uid()) and not owner then raise exception 'You can''t approve your own request.'; end if;
  if not p_approve then
    if nullif(btrim(p_note), '') is null then raise exception 'Say why, so the purchaser knows what to change.'; end if;
    update public.purchase_requests set status = 'rejected', decided_note = btrim(p_note), updated_at = now(),
      manager_by = case when r.status = 'submitted' and not owner then (select auth.uid()) else manager_by end,
      manager_at = case when r.status = 'submitted' and not owner then now() else manager_at end,
      owner_by = case when owner then (select auth.uid()) else owner_by end, owner_at = case when owner then now() else owner_at end
    where id = r.id;
    perform private.pr_log(r.id, 'rejected', btrim(p_note));
    return private.pr_json(r.id);
  end if;
  select owner_approval_over into lim from public.purchase_settings where id = 1;
  needs_owner := r.total > lim or r.over_budget;
  if owner then
    update public.purchase_requests set status = 'approved', owner_by = (select auth.uid()), owner_at = now(), decided_note = nullif(btrim(p_note), ''), updated_at = now() where id = r.id;
    perform private.pr_log(r.id, 'approved by owner', nullif(btrim(p_note), ''));
  else
    update public.purchase_requests set status = case when needs_owner then 'needs_owner' else 'approved' end,
      manager_by = (select auth.uid()), manager_at = now(), decided_note = nullif(btrim(p_note), ''), updated_at = now() where id = r.id;
    perform private.pr_log(r.id, case when needs_owner then 'approved by manager, waits for owner' else 'approved' end,
      case when needs_owner then concat_ws('; ', case when r.total > lim then 'over ₱' || to_char(lim, 'FM999,999,990') end,
                                                 case when r.over_budget then 'over the monthly budget' end) end);
  end if;
  return private.pr_json(r.id);
end $$;

create or replace function public.purchase_request_ordered(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_buy() then raise exception 'forbidden'; end if;
  update public.purchase_requests set status = 'ordered', ordered_at = now(), updated_at = now() where id = p_id and status = 'approved';
  if not found then raise exception 'Only an approved request can be marked as ordered.'; end if;
  perform private.pr_log(p_id, 'ordered');
  return private.pr_json(p_id);
end $$;

create or replace function public.purchase_request_cancel(p_id uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.purchase_requests;
begin
  select * into r from public.purchase_requests where id = p_id for update;
  if not found then raise exception 'That request no longer exists.'; end if;
  if not (private.is_owner() or (private.can_buy() and r.requested_by = (select auth.uid()))) then raise exception 'forbidden'; end if;
  if r.status not in ('draft', 'submitted', 'needs_owner', 'approved') then raise exception 'This request can no longer be cancelled.'; end if;
  update public.purchase_requests set status = 'cancelled', updated_at = now() where id = p_id;
  perform private.pr_log(p_id, 'cancelled', nullif(btrim(p_note), ''));
  return private.pr_json(p_id);
end $$;

-- Receive a delivery. lines: [{id, received_qty, quality_ok, quality_note}]. Short or poor lines are recorded against the supplier,
-- and the price paid becomes that supplier's last price for the item.
create or replace function public.purchase_request_receive(p_id uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.purchase_requests; l jsonb; rl public.purchase_request_lines; all_in boolean;
begin
  if not private.can_buy() then raise exception 'forbidden'; end if;
  select * into r from public.purchase_requests where id = p_id for update;
  if not found then raise exception 'That request no longer exists.'; end if;
  if r.status not in ('approved', 'ordered', 'partly_received') then raise exception 'This request is not waiting for a delivery.'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    select * into rl from public.purchase_request_lines where id = (l ->> 'id')::bigint and request_id = r.id;
    if not found then raise exception 'A line does not belong to this request.'; end if;
    if (l ->> 'quality_ok') = 'false' and nullif(btrim(l ->> 'quality_note'), '') is null then raise exception 'Say what was wrong with %.', (select name from public.purchase_items where id = rl.item_id); end if;
    update public.purchase_request_lines set received_qty = coalesce((l ->> 'received_qty')::numeric, rl.qty),
      quality_ok = coalesce((l ->> 'quality_ok')::boolean, true), quality_note = nullif(btrim(l ->> 'quality_note'), '')
    where id = rl.id returning * into rl;
    if rl.received_qty < rl.qty then
      insert into public.supplier_issues (supplier_id, request_id, item_id, kind, note)
      values (r.supplier_id, r.id, rl.item_id, 'short', 'Got ' || trim_scale(rl.received_qty) || ' of ' || trim_scale(rl.qty));
    end if;
    if not rl.quality_ok then
      insert into public.supplier_issues (supplier_id, request_id, item_id, kind, note) values (r.supplier_id, r.id, rl.item_id, 'quality', rl.quality_note);
    end if;
    insert into public.supplier_items (supplier_id, item_id, last_price, last_price_at) values (r.supplier_id, rl.item_id, rl.unit_price, now())
    on conflict (supplier_id, item_id) do update set last_price = excluded.last_price, last_price_at = excluded.last_price_at;
  end loop;
  select bool_and(received_qty is not null and received_qty >= qty) into all_in from public.purchase_request_lines where request_id = r.id;
  update public.purchase_requests set status = case when all_in then 'received' else 'partly_received' end,
    received_at = case when all_in then now() else received_at end, updated_at = now() where id = r.id;
  perform private.pr_log(r.id, case when all_in then 'received' else 'partly received' end);
  return private.pr_json(r.id);
end $$;

do $$
declare f text;
begin
  foreach f in array array['purchase_budget_status(date)', 'purchase_request_save(jsonb)', 'purchase_request_get(uuid)', 'purchase_request_submit(uuid)',
                           'purchase_request_decide(uuid, boolean, text)', 'purchase_request_ordered(uuid)', 'purchase_request_cancel(uuid, text)',
                           'purchase_request_receive(uuid, jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;
revoke all on function private.pr_json(uuid), private.pr_log(uuid, text, text), private.next_pr_ref(), private.budget_used(text, date, uuid) from public, anon, authenticated;

-- ---------- Photos (private bucket; only buying staff) ----------
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('purchasing', 'purchasing', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;
    drop policy if exists "buying staff read purchasing photos" on storage.objects;
    create policy "buying staff read purchasing photos" on storage.objects for select to authenticated
      using (bucket_id = 'purchasing' and (select private.sees_buying()));
    drop policy if exists "purchaser uploads purchasing photos" on storage.objects;
    create policy "purchaser uploads purchasing photos" on storage.objects for insert to authenticated
      with check (bucket_id = 'purchasing' and (select private.can_buy()));
    drop policy if exists "purchaser replaces purchasing photos" on storage.objects;
    create policy "purchaser replaces purchasing photos" on storage.objects for update to authenticated
      using (bucket_id = 'purchasing' and (select private.can_buy()));
  end if;
end $$;
