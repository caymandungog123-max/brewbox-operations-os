-- Commissary stock reaches Purchasing by itself, and "Send to Purchaser" in the Commissary lands here.
--
--   * purchase_stock: a live copy of each Commissary raw material (on hand, minimum, reorder, standard, storage
--     location, QR value, supplier, cost). Written only by the ERP through the erp-purchasing function.
--   * purchase_needs: one row each time the Commissary sends a critical or low item to the purchaser, with the
--     numbers as they were at that moment. It follows the purchase request the item is put on.
--
-- The Commissary owns stock, name, unit and location; the purchaser owns photo (once replaced), quality standard,
-- brands, category and prices. New tables and triggers only; approvals and budgets are unchanged.
-- Safe to run more than once.

-- Commissary costs are often below ₱1 per gram, so prices keep 4 decimals (line totals still round to the centavo).
do $$
begin
  if (select numeric_scale from information_schema.columns where table_schema = 'public' and table_name = 'purchase_request_lines' and column_name = 'unit_price') = 2 then
    alter table public.purchase_request_lines drop column line_total;
    alter table public.purchase_request_lines alter column unit_price type numeric(14,4);
    alter table public.purchase_request_lines add column line_total numeric(12,2) generated always as (round(qty * unit_price, 2)) stored;
    alter table public.supplier_items alter column last_price type numeric(14,4);
  end if;
end $$;

alter table public.suppliers add column if not exists erp_id text unique;

create table if not exists public.purchase_stock (
  item_id uuid primary key references public.purchase_items (id) on delete cascade,
  erp_id text not null unique,            -- the Commissary's own item id
  sku text, brand text, erp_category text,
  supplier_id uuid references public.suppliers (id) on delete set null,
  supplier_name text,
  location text, location_color text check (location_color ~ '^#[0-9a-fA-F]{6}$'),
  qr text,                                -- same value as the Commissary's printed label
  unit text not null,
  on_hand numeric not null default 0, min_qty numeric not null default 0, reorder_qty numeric not null default 0,
  standard_qty numeric not null default 0, order_qty numeric not null default 0,
  unit_cost numeric(14,4) not null default 0,
  status text not null check (status in ('critical', 'low', 'ok')),
  notes text,
  active boolean not null default true,   -- false once the item is deleted in the Commissary
  synced_at timestamptz not null default now());
create index if not exists purchase_stock_supplier on public.purchase_stock (supplier_id);

create table if not exists public.purchase_needs (
  id uuid primary key,                    -- made by the ERP, so a repeated send is the same row
  item_id uuid not null references public.purchase_items (id) on delete cascade,
  level text not null check (level in ('critical', 'low')),
  on_hand numeric not null, standard_qty numeric not null, order_qty numeric not null check (order_qty >= 0),
  unit text not null, location text, unit_cost numeric(14,4) not null default 0,
  sent_by text not null, sent_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'requested', 'ordered', 'received', 'dismissed')),
  request_id uuid references public.purchase_requests (id) on delete set null,
  closed_note text, closed_by uuid, closed_at timestamptz,
  updated_at timestamptz not null default now());
create unique index if not exists purchase_needs_one_open on public.purchase_needs (item_id) where status in ('open', 'requested', 'ordered');
create index if not exists purchase_needs_request on public.purchase_needs (request_id);
create index if not exists purchase_needs_updated on public.purchase_needs (updated_at desc);

do $$
declare t text;
begin
  foreach t in array array['purchase_stock', 'purchase_needs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists "buying staff read" on public.%I', t);
    execute format('create policy "buying staff read" on public.%I for select to authenticated using ((select private.sees_buying()))', t);
  end loop;
  -- The purchaser's screen updates the moment something is sent.
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'purchase_needs') then
    alter publication supabase_realtime add table public.purchase_needs;
  end if;
end $$;

-- ---------- The ERP writes (service role only) ----------
-- Starting budget category for a new item; the purchaser can change it afterwards.
create or replace function private.erp_buy_category(p text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p ~* 'syrup|sauce' then 'syrups'
    when p ~* 'dairy|milk|cheese' then 'dairy'
    when p ~* 'coffee|tea' then 'coffee'
    when p ~* 'packag|cup|lid|straw' then 'packaging'
    when p ~* 'utilit|clean|suppl' then 'supplies'
    when p ~* 'equip|tool|repair' then 'equipment'
    else 'food' end
$$;

-- p: {items:[…], gone:[erp ids no longer in the Commissary]}. Returns the items that have no photo of the purchaser's own.
create or replace function public.purchase_erp_sync(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare i jsonb; s jsonb; iid uuid; sid uuid; code_ text; name_ text; unit_ text; cat text; n int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('purchase_erp_sync'));
  for i in select * from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) loop
    name_ := left(btrim(i ->> 'name'), 80);
    if char_length(coalesce(name_, '')) < 2 then name_ := left('Item ' || coalesce(nullif(i ->> 'sku', ''), i ->> 'erp_id'), 80); end if;
    unit_ := left(coalesce(nullif(btrim(i ->> 'unit'), ''), 'pcs'), 12);
    code_ := upper(btrim(coalesce(i ->> 'sku', '')));
    if code_ !~ '^[A-Z0-9][A-Z0-9_-]{1,29}$' then code_ := null; end if;

    -- supplier: by the Commissary's id, then by name, else added
    s := i -> 'supplier'; sid := null;
    if nullif(s ->> 'erp_id', '') is not null and char_length(btrim(coalesce(s ->> 'name', ''))) >= 2 then
      select id into sid from public.suppliers where erp_id = s ->> 'erp_id';
      if sid is null then
        update public.suppliers set erp_id = s ->> 'erp_id'
        where id = (select id from public.suppliers where erp_id is null and lower(name) = lower(left(btrim(s ->> 'name'), 80)) order by created_at limit 1)
        returning id into sid;
      end if;
      if sid is null then
        insert into public.suppliers (name, contact_name, phone, email, address, terms, erp_id)
        values (left(btrim(s ->> 'name'), 80), nullif(s ->> 'contact', ''), nullif(s ->> 'phone', ''), nullif(s ->> 'email', ''), nullif(s ->> 'address', ''), nullif(s ->> 'terms', ''), s ->> 'erp_id')
        returning id into sid;
      end if;
    end if;

    -- item: by the Commissary's id, then by the shared code, else added
    select item_id into iid from public.purchase_stock where erp_id = i ->> 'erp_id';
    if iid is null and code_ is not null then
      select x.id into iid from public.purchase_items x where x.code = code_ and not exists (select 1 from public.purchase_stock k where k.item_id = x.id);
    end if;
    if code_ is not null and exists (select 1 from public.purchase_items x where x.code = code_ and x.id is distinct from iid) then code_ := null; end if;
    if iid is null then
      cat := private.erp_buy_category(i ->> 'category');
      insert into public.purchase_items (code, name, kind, category_id, unit, accepted_brands, par_qty)
      values (code_, name_, case cat when 'packaging' then 'packaging' when 'supplies' then 'supply' else 'raw' end,
        (select id from public.purchase_categories where id = cat), unit_,
        case when nullif(btrim(i ->> 'brand'), '') is null then '{}'::text[] else array[btrim(i ->> 'brand')] end, greatest((i ->> 'standard')::numeric, 0))
      returning id into iid;
    else
      update public.purchase_items set name = name_, unit = unit_, code = coalesce(code_, code), updated_at = now()
      where id = iid and (name, unit, code) is distinct from (name_, unit_, coalesce(code_, code));
    end if;
    if sid is not null then insert into public.supplier_items (supplier_id, item_id) values (sid, iid) on conflict do nothing; end if;

    insert into public.purchase_stock as k (item_id, erp_id, sku, brand, erp_category, supplier_id, supplier_name, location, location_color, qr, unit,
      on_hand, min_qty, reorder_qty, standard_qty, order_qty, unit_cost, status, notes, active, synced_at)
    values (iid, i ->> 'erp_id', nullif(i ->> 'sku', ''), nullif(i ->> 'brand', ''), nullif(i ->> 'category', ''), sid, nullif(s ->> 'name', ''),
      nullif(i ->> 'location', ''), case when i ->> 'location_color' ~ '^#[0-9a-fA-F]{6}$' then i ->> 'location_color' end, nullif(i ->> 'qr', ''), unit_,
      (i ->> 'on_hand')::numeric, (i ->> 'min')::numeric, (i ->> 'reorder')::numeric, (i ->> 'standard')::numeric, (i ->> 'order_qty')::numeric,
      (i ->> 'unit_cost')::numeric, i ->> 'status', left(nullif(btrim(i ->> 'notes'), ''), 500), true, now())
    on conflict (erp_id) do update set sku = excluded.sku, brand = excluded.brand, erp_category = excluded.erp_category, supplier_id = excluded.supplier_id,
      supplier_name = excluded.supplier_name, location = excluded.location, location_color = excluded.location_color, qr = excluded.qr, unit = excluded.unit,
      on_hand = excluded.on_hand, min_qty = excluded.min_qty, reorder_qty = excluded.reorder_qty, standard_qty = excluded.standard_qty,
      order_qty = excluded.order_qty, unit_cost = excluded.unit_cost, status = excluded.status, notes = excluded.notes, active = true, synced_at = now();
    n := n + 1;
  end loop;
  update public.purchase_stock set active = false, synced_at = now()
  where active and erp_id in (select jsonb_array_elements_text(coalesce(p -> 'gone', '[]'::jsonb)));
  return jsonb_build_object('saved', n);
end $$;

-- A Commissary photo is used until the purchaser puts their own. Returns the replaced file, if any, for clean-up.
create or replace function public.purchase_erp_photo(p_erp_id text, p_path text) returns text
language plpgsql security definer set search_path = '' as $$
declare old text; iid uuid;
begin
  if p_path !~ '^items/erp-' then raise exception 'bad path'; end if;
  select i.id, i.photo_path into iid, old from public.purchase_stock k join public.purchase_items i on i.id = k.item_id where k.erp_id = p_erp_id for update of i;
  if iid is null then raise exception 'unknown item'; end if;
  if old is not null and old !~ '^items/erp-' then return p_path; end if;   -- the purchaser's own photo stays; the new file is not needed
  if old = p_path then return null; end if;
  update public.purchase_items set photo_path = p_path, updated_at = now() where id = iid;
  return old;
end $$;

-- p: {sends:[{id, erp_id, level, on_hand, standard, order_qty, unit, location, unit_cost, by, at}]}
create or replace function public.purchase_erp_send(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb; iid uuid; got uuid; res jsonb := '[]'::jsonb;
begin
  for s in select * from jsonb_array_elements(coalesce(p -> 'sends', '[]'::jsonb)) loop
    select item_id into iid from public.purchase_stock where erp_id = s ->> 'erp_id';
    if iid is null then res := res || jsonb_build_object('id', s ->> 'id', 'result', 'unknown_item'); continue; end if;
    insert into public.purchase_needs (id, item_id, level, on_hand, standard_qty, order_qty, unit, location, unit_cost, sent_by, sent_at)
    values ((s ->> 'id')::uuid, iid, s ->> 'level', (s ->> 'on_hand')::numeric, (s ->> 'standard')::numeric, (s ->> 'order_qty')::numeric,
      s ->> 'unit', nullif(s ->> 'location', ''), coalesce((s ->> 'unit_cost')::numeric, 0), left(s ->> 'by', 80), (s ->> 'at')::timestamptz)
    on conflict do nothing returning id into got;
    res := res || jsonb_build_object('id', s ->> 'id', 'result', case when got is not null or exists (select 1 from public.purchase_needs where id = (s ->> 'id')::uuid) then 'ok' else 'already_open' end);
    got := null;
  end loop;
  return res;
end $$;

create or replace function public.purchase_erp_status(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'status', n.status, 'ref', r.ref, 'request_status', r.status, 'note', n.closed_note)), '[]'::jsonb)
  from public.purchase_needs n left join public.purchase_requests r on r.id = n.request_id where n.id = any(p_ids)
$$;

revoke all on function private.erp_buy_category(text), public.purchase_erp_sync(jsonb), public.purchase_erp_photo(text, text), public.purchase_erp_send(jsonb), public.purchase_erp_status(uuid[]) from public, anon, authenticated;
grant execute on function public.purchase_erp_sync(jsonb), public.purchase_erp_photo(text, text), public.purchase_erp_send(jsonb), public.purchase_erp_status(uuid[]) to service_role;

-- ---------- A sent item follows its purchase request ----------
create or replace function private.need_follow_line() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.purchase_needs set status = 'requested', request_id = new.request_id, updated_at = now() where item_id = new.item_id and status = 'open';
  else
    update public.purchase_needs set status = 'open', request_id = null, updated_at = now() where item_id = old.item_id and request_id = old.request_id and status = 'requested';
  end if;
  return null;
end $$;
drop trigger if exists need_follow_line on public.purchase_request_lines;
create trigger need_follow_line after insert or delete on public.purchase_request_lines for each row execute function private.need_follow_line();

create or replace function private.need_follow_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('rejected', 'cancelled') then
    update public.purchase_needs set status = 'open', request_id = null, updated_at = now() where request_id = new.id and status in ('requested', 'ordered');
  elsif new.status in ('ordered', 'partly_received') then
    update public.purchase_needs set status = 'ordered', updated_at = now() where request_id = new.id and status = 'requested';
  elsif new.status = 'received' then
    update public.purchase_needs set status = 'received', closed_at = now(), updated_at = now() where request_id = new.id and status in ('requested', 'ordered');
  end if;
  return null;
end $$;
drop trigger if exists need_follow_request on public.purchase_requests;
create trigger need_follow_request after update of status on public.purchase_requests for each row when (old.status is distinct from new.status) execute function private.need_follow_request();
revoke all on function private.need_follow_line(), private.need_follow_request() from public, anon, authenticated;

-- The purchaser can close an item without buying it, with a reason the Commissary sees.
create or replace function public.purchase_need_dismiss(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_buy() then raise exception 'forbidden'; end if;
  if nullif(btrim(p_note), '') is null then raise exception 'Say why, so the Commissary knows.'; end if;
  update public.purchase_needs set status = 'dismissed', closed_note = left(btrim(p_note), 300), closed_by = (select auth.uid()), closed_at = now(), updated_at = now()
  where id = p_id and status = 'open';
  if not found then raise exception 'This item is already on a request or closed.'; end if;
end $$;
revoke all on function public.purchase_need_dismiss(uuid, text) from public, anon;
grant execute on function public.purchase_need_dismiss(uuid, text) to authenticated, service_role;
