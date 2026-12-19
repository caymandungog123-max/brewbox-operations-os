-- Catering: price book, live pax pricing, chat per event, prebuilt bill, HitPay / bank / cash payments (Dec 19 2026).
-- Safe to run twice. Builds on catering_settings + catering_inquiries (already live).
--
--  catering_prices     every price the store runs on catering: packages (per guest or flat) and add-ons
--  catering_quote()    one price formula for the page, the inquiry and the back office (anon may call it)
--  catering_inquiries  + private event link token, chosen package/add-ons/budget, saved estimate, the bill, paid total
--  catering_messages   chat between the customer (event page) and the store (back office)
--  catering_payments   every payment: HitPay online (confirmed by HitPay itself), bank transfer (customer reports,
--                      staff confirm), cash (staff record). Paid total and "confirmed" status follow automatically.
--  catering_api()      service-role only: what the member edge function does for the customer's event page.
-- Money is whole pesos (₱). Catering payments are kept apart from orders, so they never land in "paid today".

-- ---------- settings: down payment, balance due, bank details, online payment switch ----------
alter table public.catering_settings add column if not exists down_pct smallint not null default 50;
alter table public.catering_settings add column if not exists balance_days smallint not null default 3;
alter table public.catering_settings add column if not exists bank jsonb not null default '{}'::jsonb;
alter table public.catering_settings add column if not exists pay_online boolean not null default false;
alter table public.catering_settings add column if not exists show_prices boolean not null default true;
alter table public.catering_settings add column if not exists price_note text;
do $$ begin
  alter table public.catering_settings add constraint cs_down_pct check (down_pct between 0 and 100);
  alter table public.catering_settings add constraint cs_balance_days check (balance_days between 0 and 60);
  alter table public.catering_settings add constraint cs_bank check (jsonb_typeof(bank) = 'object' and length(bank::text) <= 600);
  alter table public.catering_settings add constraint cs_price_note check (char_length(price_note) <= 300);
exception when duplicate_object then null; end $$;

-- money settings (bank account, online payments, down payment %) are the Owner's: a staff member must never be able
-- to swap in their own bank account
create or replace function private.catering_settings_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.bank is distinct from old.bank or new.pay_online is distinct from old.pay_online or new.down_pct is distinct from old.down_pct
      or new.balance_days is distinct from old.balance_days)
     and current_user not in ('postgres', 'service_role', 'supabase_admin') and not private.is_owner() then
    raise exception 'Only the Owner can change catering payment settings' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists catering_settings_guard on public.catering_settings;
create trigger catering_settings_guard before update on public.catering_settings for each row execute function private.catering_settings_guard();

-- ---------- the price book ----------
create table if not exists public.catering_prices (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('package', 'addon')),
  name text not null check (char_length(name) between 2 and 80),
  description text check (char_length(description) <= 300),
  -- package: per_pax = price × guests; flat = price covers up to max_pax guests, extra guests at extra_pax each
  -- add-on: per_event / per_pax / per_hour
  unit text not null check (unit in ('per_pax', 'flat', 'per_event', 'per_hour')),
  price integer not null check (price between 0 and 10000000),
  base_fee integer not null default 0 check (base_fee between 0 and 10000000),
  min_pax integer check (min_pax is null or min_pax between 1 and 10000),
  max_pax integer check (max_pax is null or max_pax between 1 and 10000),
  extra_pax integer check (extra_pax is null or extra_pax between 0 and 1000000),
  hours numeric check (hours is null or hours between 0.5 and 24),
  extra_hour integer check (extra_hour is null or extra_hour between 0 and 1000000),
  active boolean not null default true,
  sort integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint cp_unit_kind check ((kind = 'package' and unit in ('per_pax', 'flat')) or (kind = 'addon' and unit in ('per_event', 'per_pax', 'per_hour'))),
  constraint cp_flat_needs_max check (unit <> 'flat' or max_pax is not null),
  constraint cp_pax_range check (min_pax is null or max_pax is null or min_pax <= max_pax)
);
create index if not exists catering_prices_sort_idx on public.catering_prices (kind, sort, name);
alter table public.catering_prices enable row level security;
revoke all on public.catering_prices from anon, authenticated;
grant select on public.catering_prices to anon, authenticated;
grant insert, update, delete on public.catering_prices to authenticated;
drop policy if exists "anyone reads live catering prices" on public.catering_prices;
create policy "anyone reads live catering prices" on public.catering_prices for select to anon, authenticated using (active or (select private.has_perm('store')));
drop policy if exists "store staff add catering prices" on public.catering_prices;
create policy "store staff add catering prices" on public.catering_prices for insert to authenticated with check ((select private.has_perm('store')));
drop policy if exists "store staff edit catering prices" on public.catering_prices;
create policy "store staff edit catering prices" on public.catering_prices for update to authenticated using ((select private.has_perm('store'))) with check ((select private.has_perm('store')));
drop policy if exists "store staff remove catering prices" on public.catering_prices;
create policy "store staff remove catering prices" on public.catering_prices for delete to authenticated using ((select private.has_perm('store')));
create or replace function private.catering_prices_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); new.updated_by := coalesce(auth.uid(), new.updated_by); return new; end $$;
drop trigger if exists catering_prices_touch on public.catering_prices;
create trigger catering_prices_touch before insert or update on public.catering_prices for each row execute function private.catering_prices_touch();

-- ---------- one price formula ----------
-- p_addons: [{"id": "<uuid>", "qty": 1}]  (qty only matters for per_event add-ons, e.g. 2 extra baristas)
-- p_budget: optional; answers "how many guests does my budget cover on this package?"
create or replace function public.catering_quote(p_package uuid, p_pax integer, p_hours numeric default null, p_addons jsonb default '[]'::jsonb, p_budget integer default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  pk public.catering_prices; a public.catering_prices; it jsonb;
  pax int := greatest(coalesce(p_pax, 0), 0);
  hrs numeric; extra_h numeric := 0; qty int;
  lines jsonb := '[]'::jsonb; total bigint := 0; amt bigint;
  fixed_part bigint := 0; per_guest bigint := 0;  -- total = fixed_part + per_guest × pax (for the budget answer)
  warn jsonb := '[]'::jsonb; fit int; seen uuid[] := '{}';
begin
  if p_package is null then return jsonb_build_object('ok', false, 'error', 'no_package'); end if;
  select * into pk from public.catering_prices where id = p_package and kind = 'package' and active;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_package'); end if;
  if pax < 1 or pax > 10000 then return jsonb_build_object('ok', false, 'error', 'bad_pax'); end if;
  if pk.min_pax is not null and pax < pk.min_pax then warn := warn || to_jsonb('min_pax:' || pk.min_pax); end if;
  if pk.unit = 'per_pax' and pk.max_pax is not null and pax > pk.max_pax then warn := warn || to_jsonb('max_pax:' || pk.max_pax); end if;
  hrs := coalesce(p_hours, pk.hours);
  if hrs is not null and (hrs < 0.5 or hrs > 24) then return jsonb_build_object('ok', false, 'error', 'bad_hours'); end if;

  if pk.unit = 'per_pax' then
    amt := pk.price::bigint * pax; per_guest := per_guest + pk.price;
    lines := lines || jsonb_build_object('label', pk.name, 'qty', pax, 'unit', 'guest', 'each', pk.price, 'amount', amt);
  else
    amt := pk.price; fixed_part := fixed_part + pk.price;
    lines := lines || jsonb_build_object('label', pk.name || ' (up to ' || pk.max_pax || ' guests)', 'qty', 1, 'unit', 'package', 'each', pk.price, 'amount', amt);
    if pax > pk.max_pax then
      if pk.extra_pax is null then warn := warn || to_jsonb('max_pax:' || pk.max_pax);
      else
        lines := lines || jsonb_build_object('label', 'Extra guests', 'qty', pax - pk.max_pax, 'unit', 'guest', 'each', pk.extra_pax, 'amount', (pax - pk.max_pax)::bigint * pk.extra_pax);
        amt := amt + (pax - pk.max_pax)::bigint * pk.extra_pax;
      end if;
    end if;
  end if;
  total := total + amt;
  if pk.base_fee > 0 then
    lines := lines || jsonb_build_object('label', 'Setup & service fee', 'qty', 1, 'unit', 'event', 'each', pk.base_fee, 'amount', pk.base_fee);
    total := total + pk.base_fee; fixed_part := fixed_part + pk.base_fee;
  end if;
  if hrs is not null and pk.hours is not null and hrs > pk.hours then
    extra_h := hrs - pk.hours;
    if pk.extra_hour is null then warn := warn || to_jsonb('max_hours:' || pk.hours);
    else
      amt := ceil(extra_h * pk.extra_hour);
      lines := lines || jsonb_build_object('label', 'Extra service hours', 'qty', extra_h, 'unit', 'hour', 'each', pk.extra_hour, 'amount', amt);
      total := total + amt; fixed_part := fixed_part + amt;
    end if;
  end if;

  for it in select * from jsonb_array_elements(case when jsonb_typeof(p_addons) = 'array' then p_addons else '[]'::jsonb end) loop
    begin
      select * into a from public.catering_prices where id = (it->>'id')::uuid and kind = 'addon' and active;
    exception when others then continue; end;
    if not found or a.id = any(seen) then continue; end if;
    seen := seen || a.id;
    qty := least(greatest(coalesce(nullif(it->>'qty', '')::int, 1), 1), 50);
    if a.unit = 'per_pax' then
      amt := a.price::bigint * pax; per_guest := per_guest + a.price;
      lines := lines || jsonb_build_object('label', a.name, 'qty', pax, 'unit', 'guest', 'each', a.price, 'amount', amt, 'addon', a.id);
    elsif a.unit = 'per_hour' then
      amt := ceil(coalesce(hrs, 1) * a.price);
      lines := lines || jsonb_build_object('label', a.name, 'qty', coalesce(hrs, 1), 'unit', 'hour', 'each', a.price, 'amount', amt, 'addon', a.id);
      fixed_part := fixed_part + amt;
    else
      amt := a.price::bigint * qty;
      lines := lines || jsonb_build_object('label', a.name, 'qty', qty, 'unit', 'event', 'each', a.price, 'amount', amt, 'addon', a.id);
      fixed_part := fixed_part + amt;
    end if;
    total := total + amt;
  end loop;

  if p_budget is not null and p_budget > 0 then
    if pk.unit = 'per_pax' then
      fit := case when per_guest > 0 then floor((p_budget - fixed_part)::numeric / per_guest)::int else null end;
    else
      -- flat package: covers up to max_pax; past that, every guest costs extra_pax plus the per-guest add-ons
      if p_budget >= fixed_part + per_guest * pk.max_pax then
        if pk.extra_pax is null or pk.extra_pax + per_guest = 0 then fit := pk.max_pax;
        else fit := pk.max_pax + floor((p_budget - fixed_part - per_guest * pk.max_pax)::numeric / (pk.extra_pax + per_guest))::int;
        end if;
      elsif per_guest > 0 then fit := greatest(floor((p_budget - fixed_part)::numeric / per_guest)::int, 0);
      else fit := 0;
      end if;
    end if;
    if fit is not null then fit := greatest(least(fit, 10000), 0); end if;
  end if;

  return jsonb_build_object('ok', true, 'package', pk.name, 'package_id', pk.id, 'pax', pax, 'hours', hrs, 'lines', lines, 'total', total,
    'per_guest', case when pax > 0 then round(total::numeric / pax) end, 'warnings', warn,
    'budget', p_budget, 'within_budget', case when p_budget is null then null else total <= p_budget end, 'budget_pax', fit);
end $$;
revoke all on function public.catering_quote(uuid, integer, numeric, jsonb, integer) from public;
grant execute on function public.catering_quote(uuid, integer, numeric, jsonb, integer) to anon, authenticated, service_role;

-- ---------- inquiry: event link, estimate, bill, paid total ----------
alter table public.catering_inquiries add column if not exists access_token uuid not null default gen_random_uuid();
alter table public.catering_inquiries add column if not exists package_id uuid references public.catering_prices(id) on delete set null;
alter table public.catering_inquiries add column if not exists addons jsonb not null default '[]'::jsonb;
alter table public.catering_inquiries add column if not exists budget integer;
alter table public.catering_inquiries add column if not exists estimate jsonb;
alter table public.catering_inquiries add column if not exists estimate_total integer;
alter table public.catering_inquiries add column if not exists bill_total integer;
alter table public.catering_inquiries add column if not exists bill_down integer;
alter table public.catering_inquiries add column if not exists bill_due date;
alter table public.catering_inquiries add column if not exists bill_bank jsonb;
alter table public.catering_inquiries add column if not exists bill_note text;
alter table public.catering_inquiries add column if not exists bill_sent_at timestamptz;
alter table public.catering_inquiries add column if not exists bill_sent_by uuid;
alter table public.catering_inquiries add column if not exists paid_total integer not null default 0;
alter table public.catering_inquiries add column if not exists last_msg_at timestamptz;
do $$ begin
  alter table public.catering_inquiries add constraint ci_budget check (budget is null or budget between 1 and 100000000);
  alter table public.catering_inquiries add constraint ci_bill check (bill_total is null or (bill_total between 1 and 100000000 and coalesce(bill_down, 0) between 0 and bill_total));
  alter table public.catering_inquiries add constraint ci_bill_note check (char_length(bill_note) <= 600);
  alter table public.catering_inquiries add constraint ci_addons check (jsonb_typeof(addons) = 'array' and jsonb_array_length(addons) <= 30);
exception when duplicate_object then null; end $$;
create unique index if not exists catering_inquiries_token_idx on public.catering_inquiries (access_token);

-- staff edit status/quote/notes from the back office; everything the customer entered, the estimate, the event link,
-- the bill and the paid total can't be changed there (the bill goes through catering_send_bill, money through payments)
create or replace function private.catering_touch() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.status is distinct from old.status then new.status_at := now(); new.handled_by := coalesce(auth.uid(), new.handled_by); end if;
  -- customer-entered fields can't be changed from the back office
  new.name := old.name; new.phone := old.phone; new.consent_at := old.consent_at; new.consent_version := old.consent_version; new.ref := old.ref; new.created_at := old.created_at;
  if coalesce(current_setting('tbb.catering_sys', true), '') <> '1' then
    new.access_token := old.access_token; new.package_id := old.package_id; new.addons := old.addons; new.budget := old.budget;
    new.estimate := old.estimate; new.estimate_total := old.estimate_total;
    new.bill_total := old.bill_total; new.bill_down := old.bill_down; new.bill_due := old.bill_due; new.bill_bank := old.bill_bank;
    new.bill_note := old.bill_note; new.bill_sent_at := old.bill_sent_at; new.bill_sent_by := old.bill_sent_by;
    new.paid_total := old.paid_total; new.last_msg_at := old.last_msg_at;
  end if;
  return new;
end $$;

-- ---------- chat ----------
create table if not exists public.catering_messages (
  id bigint generated always as identity primary key,
  inquiry_id uuid not null references public.catering_inquiries(id) on delete cascade,
  sender text not null check (sender in ('customer', 'store', 'system')),
  staff_id uuid,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now(),
  read_by_store_at timestamptz,
  read_by_customer_at timestamptz
);
create index if not exists catering_messages_inq_idx on public.catering_messages (inquiry_id, created_at);
alter table public.catering_messages enable row level security;
revoke all on public.catering_messages from anon, authenticated;
grant select, insert on public.catering_messages to authenticated;
grant update (read_by_store_at) on public.catering_messages to authenticated;
drop policy if exists "staff read catering chat" on public.catering_messages;
create policy "staff read catering chat" on public.catering_messages for select to authenticated using ((select private.has_perm('customers')));
drop policy if exists "staff write catering chat" on public.catering_messages;
create policy "staff write catering chat" on public.catering_messages for insert to authenticated
  with check ((select private.has_perm('customers')) and sender = 'store' and staff_id = (select auth.uid()) and read_by_store_at is null and read_by_customer_at is null);
drop policy if exists "staff mark catering chat read" on public.catering_messages;
create policy "staff mark catering chat read" on public.catering_messages for update to authenticated using ((select private.has_perm('customers'))) with check ((select private.has_perm('customers')));
create or replace function private.catering_msg_after() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('tbb.catering_sys', '1', true);
  update public.catering_inquiries set last_msg_at = new.created_at where id = new.inquiry_id;
  perform set_config('tbb.catering_sys', '', true);
  return new;
end $$;
drop trigger if exists catering_msg_after on public.catering_messages;
create trigger catering_msg_after after insert on public.catering_messages for each row execute function private.catering_msg_after();

-- ---------- payments ----------
create table if not exists public.catering_payments (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique check (ref ~ '^CP-[0-9]{6}-[A-Z0-9]{5}$'),
  inquiry_id uuid not null references public.catering_inquiries(id) on delete restrict,
  kind text not null check (kind in ('down', 'partial', 'balance')),
  method text not null check (method in ('hitpay', 'bank', 'cash')),
  amount integer not null check (amount between 1 and 100000000),
  status text not null default 'pending' check (status in ('pending', 'to_confirm', 'paid', 'failed', 'expired', 'cancelled', 'rejected')),
  hitpay_request_id text, hitpay_payment_id text, paid_with text,
  bank_ref text check (char_length(bank_ref) <= 60),
  note text check (char_length(note) <= 300),
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid,
  paid_at timestamptz,
  confirmed_by uuid, confirmed_at timestamptz,
  recheck_at timestamptz
);
create index if not exists catering_payments_inq_idx on public.catering_payments (inquiry_id, created_at);
create index if not exists catering_payments_paid_idx on public.catering_payments (paid_at) where status = 'paid';
alter table public.catering_payments enable row level security;
revoke all on public.catering_payments from anon, authenticated;
grant select on public.catering_payments to authenticated;
drop policy if exists "staff read catering payments" on public.catering_payments;
create policy "staff read catering payments" on public.catering_payments for select to authenticated
  using ((select private.has_perm('customers')) or (select private.has_perm('payments')));

-- paid total, auto-confirm on the first payment, a line in the chat for every money event
create or replace function private.catering_pay_after() returns trigger language plpgsql security definer set search_path = '' as $$
declare paid bigint; ci public.catering_inquiries;
begin
  select coalesce(sum(amount), 0) into paid from public.catering_payments where inquiry_id = new.inquiry_id and status = 'paid' and not is_test;
  select * into ci from public.catering_inquiries where id = new.inquiry_id;
  perform set_config('tbb.catering_sys', '1', true);
  update public.catering_inquiries set paid_total = paid,
    status = case when paid > 0 and status in ('new', 'contacted', 'quoted') then 'confirmed' else status end
  where id = new.inquiry_id;
  perform set_config('tbb.catering_sys', '', true);
  -- fully paid: close any online attempt still open so nobody pays twice
  if ci.bill_total is not null and paid >= ci.bill_total and new.status = 'paid' then
    update public.catering_payments set status = 'cancelled' where inquiry_id = new.inquiry_id and method = 'hitpay' and status = 'pending' and id <> new.id;
  end if;
  if new.status is distinct from (case when tg_op = 'UPDATE' then old.status else null end) then
    if new.status = 'paid' then
      insert into public.catering_messages (inquiry_id, sender, body) values (new.inquiry_id, 'system',
        'Payment received: ₱' || to_char(new.amount, 'FM999,999,999') || case new.method when 'hitpay' then ' online' when 'bank' then ' by bank transfer' else ' in cash' end ||
        case when new.is_test then ' (TEST — not counted)' else '' end || '. Paid so far ₱' || to_char(paid, 'FM999,999,999') ||
        case when ci.bill_total is not null then ' of ₱' || to_char(ci.bill_total, 'FM999,999,999') else '' end || '. Ref ' || new.ref || '.');
    elsif new.status = 'to_confirm' then
      insert into public.catering_messages (inquiry_id, sender, body) values (new.inquiry_id, 'system',
        'Bank transfer reported: ₱' || to_char(new.amount, 'FM999,999,999') || coalesce(' · ref ' || new.bank_ref, '') || '. We’ll confirm once it shows in our account.');
    elsif new.status = 'rejected' then
      insert into public.catering_messages (inquiry_id, sender, body) values (new.inquiry_id, 'system',
        'We couldn’t find the bank transfer of ₱' || to_char(new.amount, 'FM999,999,999') || coalesce(' (ref ' || new.bank_ref || ')', '') || ' in our account yet. Please check with your bank or message us here.');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists catering_pay_after on public.catering_payments;
create trigger catering_pay_after after insert or update on public.catering_payments for each row execute function private.catering_pay_after();

create or replace function private.catering_pay_ref() returns text language sql volatile set search_path = '' as $$
  select 'CP-' || to_char(now() at time zone 'Asia/Manila', 'YYMMDD') || '-' ||
    (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') from generate_series(1, 5)) $$;

-- balance left to pay on an event (never below 0); null when no bill was sent yet
create or replace function private.catering_balance(ci public.catering_inquiries) returns integer language sql stable set search_path = '' as $$
  select case when ci.bill_total is null or ci.bill_sent_at is null then null else greatest(ci.bill_total - ci.paid_total, 0) end $$;

-- ---------- back office: send the bill (bank details always come from the Owner's settings) ----------
create or replace function public.catering_send_bill(p_id uuid, p_total integer, p_down integer, p_due date, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare ci public.catering_inquiries; st public.catering_settings; first boolean;
begin
  if not private.has_perm('customers') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into ci from public.catering_inquiries where id = p_id for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if ci.status in ('declined', 'cancelled') then return jsonb_build_object('error', 'closed'); end if;
  if p_total is null or p_total < 1 or p_total > 100000000 then return jsonb_build_object('error', 'bad_total'); end if;
  if p_total < ci.paid_total then return jsonb_build_object('error', 'below_paid'); end if;
  if p_down is null or p_down < 0 or p_down > p_total then return jsonb_build_object('error', 'bad_down'); end if;
  if p_due is not null and (p_due < (now() at time zone 'Asia/Manila')::date - 1 or p_due > ci.event_date + 30) then return jsonb_build_object('error', 'bad_due'); end if;
  select * into st from public.catering_settings where id = 1;
  first := ci.bill_sent_at is null;
  perform set_config('tbb.catering_sys', '1', true);
  update public.catering_inquiries set bill_total = p_total, bill_down = p_down, bill_due = p_due, bill_note = nullif(left(trim(coalesce(p_note, '')), 600), ''),
    bill_bank = case when st.bank ? 'account_no' and coalesce(st.bank->>'account_no', '') <> '' then st.bank else null end,
    bill_sent_at = now(), bill_sent_by = auth.uid(), quote_amount = p_total,
    status = case when status in ('new', 'contacted') then 'quoted' else status end
  where id = p_id returning * into ci;
  perform set_config('tbb.catering_sys', '', true);
  insert into public.catering_messages (inquiry_id, sender, staff_id, body) values (p_id, 'system', auth.uid(),
    case when first then 'Your bill is ready' else 'Your bill was updated' end || ': total ₱' || to_char(p_total, 'FM999,999,999') ||
    case when p_down > 0 then ', down payment ₱' || to_char(p_down, 'FM999,999,999') else '' end ||
    case when p_due is not null then ', balance due ' || to_char(p_due, 'Mon FMDD, YYYY') else '' end || '. Pay online or by bank transfer on this page.');
  return jsonb_build_object('ok', true, 'bill_total', ci.bill_total, 'bill_down', ci.bill_down, 'bill_due', ci.bill_due, 'bank', ci.bill_bank is not null);
end $$;
revoke all on function public.catering_send_bill(uuid, integer, integer, date, text) from public, anon;
grant execute on function public.catering_send_bill(uuid, integer, integer, date, text) to authenticated;

-- ---------- back office: record cash / bank money, confirm or reject a reported transfer (Payments permission) ----------
create or replace function public.catering_payment_staff(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a text := p->>'action'; ci public.catering_inquiries; cp public.catering_payments; amt int; bal int;
begin
  if not (private.has_perm('payments') or private.is_owner()) then raise exception 'Only staff with the Payments permission can do this' using errcode = '42501'; end if;
  if a = 'record' then
    select * into ci from public.catering_inquiries where id = (p->>'inquiry_id')::uuid for update;
    if not found then return jsonb_build_object('error', 'not_found'); end if;
    amt := nullif(p->>'amount', '')::int;
    if amt is null or amt < 1 or amt > 100000000 then return jsonb_build_object('error', 'bad_amount'); end if;
    if coalesce(p->>'method', '') not in ('bank', 'cash') then return jsonb_build_object('error', 'bad_method'); end if;
    insert into public.catering_payments (ref, inquiry_id, kind, method, amount, status, bank_ref, note, created_by, paid_at, confirmed_by, confirmed_at)
    values (private.catering_pay_ref(), ci.id, case when ci.paid_total = 0 and ci.bill_down is not null and amt <= ci.bill_down then 'down' when ci.bill_total is not null and amt >= ci.bill_total - ci.paid_total then 'balance' else 'partial' end,
      p->>'method', amt, 'paid', nullif(left(trim(coalesce(p->>'bank_ref', '')), 60), ''), nullif(left(trim(coalesce(p->>'note', '')), 300), ''), auth.uid(), now(), auth.uid(), now())
    returning * into cp;
    return jsonb_build_object('ok', true, 'ref', cp.ref);
  elsif a in ('confirm', 'reject') then
    select * into cp from public.catering_payments where id = (p->>'payment_id')::uuid for update;
    if not found or cp.status <> 'to_confirm' then return jsonb_build_object('error', 'not_pending'); end if;
    update public.catering_payments set status = case when a = 'confirm' then 'paid' else 'rejected' end,
      paid_at = case when a = 'confirm' then now() end, confirmed_by = auth.uid(), confirmed_at = now(),
      note = coalesce(nullif(left(trim(coalesce(p->>'note', '')), 300), ''), note)
    where id = cp.id;
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('error', 'unknown');
end $$;
revoke all on function public.catering_payment_staff(jsonb) from public, anon;
grant execute on function public.catering_payment_staff(jsonb) to authenticated;

-- ---------- customer side (member edge function only, with the event's private link token) ----------
create or replace function public.catering_api(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a text := p->>'action'; ci public.catering_inquiries; st public.catering_settings; cp public.catering_payments;
  bal int; amt int; n int; body text;
begin
  -- every action is for one event, found by its reference AND its private token
  select * into ci from public.catering_inquiries where ref = upper(p->>'ref') and access_token = nullif(p->>'token', '')::uuid;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  select * into st from public.catering_settings where id = 1;
  bal := private.catering_balance(ci);

  if a = 'view' then
    if coalesce((p->>'read')::boolean, false) then
      update public.catering_messages set read_by_customer_at = now() where inquiry_id = ci.id and sender <> 'customer' and read_by_customer_at is null;
    end if;
    -- expire stale online attempts older than a day so the page doesn't show them as waiting
    update public.catering_payments set status = 'expired' where inquiry_id = ci.id and method = 'hitpay' and status = 'pending' and created_at < now() - interval '1 day';
    return jsonb_build_object('ok', true,
      'event', jsonb_build_object('ref', ci.ref, 'name', ci.name, 'event_type', ci.event_type, 'celebrants', ci.celebrants, 'event_date', ci.event_date,
        'start_time', ci.start_time, 'hours', ci.hours, 'venue', ci.venue, 'city', ci.city, 'pax', ci.pax, 'package', ci.package, 'status', ci.status,
        'budget', ci.budget, 'estimate', ci.estimate, 'estimate_total', ci.estimate_total, 'created_at', ci.created_at),
      'bill', case when ci.bill_sent_at is null then null else jsonb_build_object('total', ci.bill_total, 'down', ci.bill_down, 'due', ci.bill_due,
        'note', ci.bill_note, 'bank', ci.bill_bank, 'sent_at', ci.bill_sent_at, 'paid', ci.paid_total, 'balance', bal,
        'down_left', greatest(coalesce(ci.bill_down, 0) - ci.paid_total, 0)) end,
      'can_pay_online', st.pay_online and coalesce((select accept_hitpay from public.store_settings where id = 1), false) and ci.status not in ('declined', 'cancelled', 'completed'),
      'payments', coalesce((select jsonb_agg(jsonb_build_object('ref', x.ref, 'kind', x.kind, 'method', x.method, 'amount', x.amount, 'status', x.status,
        'paid_with', x.paid_with, 'bank_ref', x.bank_ref, 'test', x.is_test, 'at', coalesce(x.paid_at, x.created_at)) order by x.created_at)
        from public.catering_payments x where x.inquiry_id = ci.id and x.status <> 'cancelled' and not (x.method = 'hitpay' and x.status in ('pending', 'expired', 'failed') and x.paid_at is null and x.created_at < now() - interval '1 day')), '[]'::jsonb),
      'messages', coalesce((select jsonb_agg(jsonb_build_object('from', m.sender, 'body', m.body, 'at', m.created_at, 'unread', m.sender <> 'customer' and m.read_by_customer_at is null) order by m.created_at)
        from (select * from public.catering_messages where inquiry_id = ci.id order by created_at desc limit 300) m), '[]'::jsonb));

  elsif a = 'send' then
    body := left(trim(regexp_replace(coalesce(p->>'body', ''), '[\u0000-\u001f]', ' ', 'g')), 1000);
    if char_length(body) < 1 then return jsonb_build_object('error', 'empty'); end if;
    select count(*) into n from public.catering_messages where inquiry_id = ci.id and sender = 'customer' and created_at > now() - interval '10 minutes';
    if n >= 20 then return jsonb_build_object('error', 'too_many'); end if;
    insert into public.catering_messages (inquiry_id, sender, body) values (ci.id, 'customer', body);
    return jsonb_build_object('ok', true);

  elsif a = 'pay_start' then  -- online: make a pending payment row; the edge function then opens HitPay for it
    if ci.status in ('declined', 'cancelled', 'completed') then return jsonb_build_object('error', 'closed'); end if;
    if not (st.pay_online and coalesce((select accept_hitpay from public.store_settings where id = 1), false)) and not coalesce((p->>'test')::boolean, false) then
      return jsonb_build_object('error', 'pay_off'); end if;
    if bal is null then return jsonb_build_object('error', 'no_bill'); end if;
    if bal <= 0 then return jsonb_build_object('error', 'fully_paid'); end if;
    if p->>'kind' = 'down' then amt := greatest(coalesce(ci.bill_down, 0) - ci.paid_total, 0); if amt <= 0 then return jsonb_build_object('error', 'down_done'); end if;
    elsif p->>'kind' = 'balance' then amt := bal;
    elsif p->>'kind' = 'partial' then
      amt := nullif(p->>'amount', '')::int;
      if amt is null or amt < least(100, bal) then return jsonb_build_object('error', 'bad_amount', 'min', least(100, bal)); end if;
      if amt > bal then return jsonb_build_object('error', 'over_balance', 'balance', bal); end if;
    else return jsonb_build_object('error', 'bad_kind'); end if;
    select count(*) into n from public.catering_payments where inquiry_id = ci.id and method = 'hitpay' and created_at > now() - interval '1 hour';
    if n >= 8 then return jsonb_build_object('error', 'too_many'); end if;
    -- one open online attempt at a time: an older unpaid one is closed first
    update public.catering_payments set status = 'cancelled' where inquiry_id = ci.id and method = 'hitpay' and status = 'pending';
    insert into public.catering_payments (ref, inquiry_id, kind, method, amount, is_test)
      values (private.catering_pay_ref(), ci.id, p->>'kind', 'hitpay', amt, coalesce((p->>'test')::boolean, false) or coalesce((p->>'sandbox')::boolean, false)) returning * into cp;
    return jsonb_build_object('ok', true, 'id', cp.id, 'ref', cp.ref, 'amount', cp.amount, 'name', ci.name, 'event_ref', ci.ref, 'token', ci.access_token);

  elsif a = 'pay_request' then  -- the HitPay request id for a pending payment, saved once
    update public.catering_payments set hitpay_request_id = p->>'request_id' where ref = p->>'pay_ref' and inquiry_id = ci.id and status = 'pending' and hitpay_request_id is null;
    return jsonb_build_object('ok', found);

  elsif a = 'pay_get' then
    select * into cp from public.catering_payments where ref = p->>'pay_ref' and inquiry_id = ci.id;
    if not found then return jsonb_build_object('error', 'not_found'); end if;
    return jsonb_build_object('ok', true, 'ref', cp.ref, 'status', cp.status, 'amount', cp.amount, 'hitpay_request_id', cp.hitpay_request_id);

  elsif a = 'bank_sent' then  -- the customer says they transferred; staff confirm it against the bank account
    if ci.bill_sent_at is null or ci.bill_bank is null then return jsonb_build_object('error', 'no_bank'); end if;
    if bal <= 0 then return jsonb_build_object('error', 'fully_paid'); end if;
    amt := nullif(p->>'amount', '')::int;
    if amt is null or amt < 1 then return jsonb_build_object('error', 'bad_amount', 'min', 1); end if;
    if amt > bal then return jsonb_build_object('error', 'over_balance', 'balance', bal); end if;
    select count(*) into n from public.catering_payments where inquiry_id = ci.id and method = 'bank' and status = 'to_confirm';
    if n >= 3 then return jsonb_build_object('error', 'too_many'); end if;
    insert into public.catering_payments (ref, inquiry_id, kind, method, amount, status, bank_ref)
      values (private.catering_pay_ref(), ci.id, case when ci.paid_total = 0 and amt <= coalesce(ci.bill_down, 0) then 'down' when amt >= bal then 'balance' else 'partial' end,
        'bank', amt, 'to_confirm', nullif(left(trim(coalesce(p->>'bank_ref', '')), 60), '')) returning * into cp;
    return jsonb_build_object('ok', true, 'ref', cp.ref);
  end if;
  return jsonb_build_object('error', 'unknown');
end $$;
revoke all on function public.catering_api(jsonb) from public, anon, authenticated;
grant execute on function public.catering_api(jsonb) to service_role;

-- HitPay result, only after the edge function asked HitPay itself (by payment ref, no event token needed)
create or replace function public.catering_pay_result(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare cp public.catering_payments; st text := p->>'status'; got int := nullif(p->>'amount', '')::int;
begin
  select * into cp from public.catering_payments where ref = p->>'ref' and method = 'hitpay' for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if cp.hitpay_request_id is null or cp.hitpay_request_id is distinct from p->>'request_id' then return jsonb_build_object('error', 'mismatch'); end if;
  if cp.status = 'paid' then return jsonb_build_object('ok', true, 'status', 'paid'); end if;
  if st = 'paid' then
    if got is null or got < cp.amount then
      update public.catering_payments set recheck_at = now() where id = cp.id;
      return jsonb_build_object('ok', true, 'status', cp.status, 'short', true);
    end if;
    -- a payment HitPay confirms counts even if the attempt was replaced or timed out in the meantime
    update public.catering_payments set status = 'paid', paid_at = now(), recheck_at = now(), hitpay_payment_id = left(p->>'payment_id', 60), paid_with = left(p->>'paid_with', 20) where id = cp.id;
    return jsonb_build_object('ok', true, 'status', 'paid');
  elsif st in ('failed', 'expired') and cp.status = 'pending' then
    update public.catering_payments set status = st, recheck_at = now() where id = cp.id;
    return jsonb_build_object('ok', true, 'status', st);
  end if;
  update public.catering_payments set recheck_at = now() where id = cp.id;
  return jsonb_build_object('ok', true, 'status', cp.status);
end $$;
revoke all on function public.catering_pay_result(jsonb) from public, anon, authenticated;
grant execute on function public.catering_pay_result(jsonb) to service_role;

-- live back office updates
do $$ begin alter publication supabase_realtime add table public.catering_messages; exception when duplicate_object or undefined_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.catering_payments; exception when duplicate_object or undefined_object then null; end $$;

-- visitors read the page content but never the bank account or payment switches (those reach the customer
-- only on their own bill, through catering_api)
revoke select on public.catering_settings from anon;
grant select (id, accepting, headline, tagline, intro, highlights, packages, event_types, min_pax, lead_days, note, updated_at, drinks, hero_path, photo2_path, show_prices, price_note)
  on public.catering_settings to anon;
