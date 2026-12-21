-- TBB Wallet, Phase 1 (Cayman's picks, Dec 21 2026). Runs after 20261215_tbb_wallet.sql and 20261220_activity_log.sql.
-- Closed-loop store credit: ₱1 loaded = ₱1, spend only at The Brew Box, no cash-out, no transfers between customers.
-- * Top-ups ₱300 / ₱500 / ₱1,000 / ₱2,000 / ₱5,000 through HitPay (QR Ph: GCash, Maya, any bank app). The Brew Box pays the fee.
-- * Loaded pesos never expire (Gift Check Act). The 10-month expiry from Dec 15 is removed.
-- * Limits: balance up to ₱10,000; up to ₱5,000 loaded a day; ₱2,000 in an account's first 24 hours.
-- * A top-up is added only when HitPay itself confirms it, for exactly the amount asked. Any other amount is held for the Owner.
-- * Orders over ₱500 need the customer's 4-digit wallet PIN (5 wrong tries = locked 30 minutes).
-- * Cancelled wallet orders go back to the wallet. Nothing is ever sent back to GCash, a bank or a card by the system.
-- * The wallet starts OFF (wallet_settings.enabled). Only the Owner turns it on, changes limits, adjusts a balance or resets a PIN.
-- Safe to run twice.

-- 1) settings (one row)
create or replace function private.wallet_amounts_ok(a int[]) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(array_length(a, 1), 0) between 1 and 8 and not exists (select 1 from unnest(a) x where x < 100 or x > 50000)
$$;
create table if not exists public.wallet_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false,
  amounts int[] not null default '{300,500,1000,2000,5000}' check (private.wallet_amounts_ok(amounts)),
  max_balance int not null default 10000 check (max_balance between 500 and 100000),
  daily_load int not null default 5000 check (daily_load between 300 and 100000),
  first_day_load int not null default 2000 check (first_day_load between 300 and 100000),
  pin_over int not null default 500 check (pin_over >= 0),
  alert_topups int not null default 3 check (alert_topups between 2 and 20),
  alert_minutes int not null default 10 check (alert_minutes between 1 and 120),
  alert_spend_day int not null default 3000 check (alert_spend_day >= 100),
  updated_at timestamptz not null default now()
);
insert into public.wallet_settings (id) values (1) on conflict (id) do nothing;
alter table public.wallet_settings enable row level security;
drop policy if exists "staff read wallet settings" on public.wallet_settings;
create policy "staff read wallet settings" on public.wallet_settings for select to authenticated
  using ((select private.has_perm('customers')) or (select private.is_owner()));
grant select on public.wallet_settings to authenticated;   -- changes go through the admin-api (Owner only)

-- 2) top-ups: new amounts, "held" for the Owner when HitPay's amount differs from the request
alter table public.wallet_topups drop constraint if exists wallet_topups_amount_check;
alter table public.wallet_topups add constraint wallet_topups_amount_check check (amount between 100 and 50000);
alter table public.wallet_topups drop constraint if exists wallet_topups_status_check;
alter table public.wallet_topups add constraint wallet_topups_status_check check (status in ('pending','paid','failed','expired','held','rejected'));
alter table public.wallet_topups
  add column if not exists paid_amount int,
  add column if not exists held_reason text,
  add column if not exists reviewed_by uuid,
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_note text;

-- 3) PINs live in their own table: no staff or customer can read it (not even the hash)
create table if not exists public.wallet_pins (
  customer_id uuid primary key references public.customers(id) on delete cascade,
  pin_hash text not null,
  tries int not null default 0,
  locked_until timestamptz,
  set_at timestamptz not null default now()
);
alter table public.wallet_pins enable row level security;
revoke all on public.wallet_pins from anon, authenticated;

-- 4) customer requests about their balance (cash-out or questions). The Owner answers; the system never sends money.
create table if not exists public.wallet_requests (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  kind text not null default 'cash_out' check (kind in ('cash_out','question')),
  note text,
  balance_at int not null default 0,
  status text not null default 'open' check (status in ('open','answered')),
  answer_note text,
  answered_by uuid,
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists wallet_requests_open_idx on public.wallet_requests (status, created_at desc);
alter table public.wallet_requests enable row level security;
drop policy if exists "staff read wallet requests" on public.wallet_requests;
create policy "staff read wallet requests" on public.wallet_requests for select to authenticated
  using ((select private.has_perm('customers')) or (select private.is_owner()));
grant select on public.wallet_requests to authenticated;

-- 5) no expiry: stop the daily job and remove the expiry function
do $$ begin perform cron.unschedule('tbb-wallet-expire'); exception when others then null; end $$;
drop function if exists private.wallet_expire();

-- 6) the customer-side API (edge functions only, service role)
create or replace function private.wallet_cid(tok text) returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce((select id from public.customers where member_token::text = tok),
                  (select customer_id from public.customer_family where token::text = tok))
$$;
revoke all on function private.wallet_cid(text) from public, anon, authenticated;

create or replace function private.wallet_weak_pin(pin text) returns boolean language sql immutable set search_path = '' as $$
  select pin !~ '^\d{4}$' or pin ~ '^(\d)\1{3}$' or pin in ('1234','4321','0123','3210','2345','5432','6789','9876','1212','2121','1122','2580')
$$;

create or replace function public.wallet_api(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a text := p->>'action'; cid uuid; t record; o record; r jsonb; s record; c record; pn record;
  amt int; today_amt int; first_amt int; day0 timestamptz;
begin
  select * into s from public.wallet_settings where id = 1;
  if a in ('status', 'topup_new', 'pay', 'pin_set', 'pin_verify', 'request') then
    cid := private.wallet_cid(p->>'token');
    if cid is null then return jsonb_build_object('error', 'not_found'); end if;
  end if;

  if a = 'status' then
    select wallet_balance, phone_verified_at, email_verified_at into c from public.customers where id = cid;
    return jsonb_build_object('balance', c.wallet_balance, 'enabled', s.enabled, 'amounts', to_jsonb(s.amounts),
      'max_balance', s.max_balance, 'daily_load', s.daily_load, 'pin_over', s.pin_over,
      'verified', c.phone_verified_at is not null or c.email_verified_at is not null,
      'pin_set', exists (select 1 from public.wallet_pins where customer_id = cid),
      'open_request', exists (select 1 from public.wallet_requests where customer_id = cid and status = 'open'),
      'history', coalesce((select jsonb_agg(x order by x.created_at desc) from (select kind, amount, balance_after, created_at, note from public.wallet_ledger where customer_id = cid order by created_at desc limit 20) x), '[]'::jsonb));
  end if;

  if a = 'topup_new' then
    if not s.enabled then return jsonb_build_object('error', 'off'); end if;
    amt := (p->>'amount')::int;
    if amt is null or not (amt = any(s.amounts)) then return jsonb_build_object('error', 'bad_amount', 'amounts', to_jsonb(s.amounts)); end if;
    select id, name, wallet_balance, created_at, phone_verified_at, email_verified_at into c from public.customers where id = cid for update;
    if c.phone_verified_at is null and c.email_verified_at is null then return jsonb_build_object('error', 'not_verified'); end if;
    if (select count(*) from public.wallet_topups where customer_id = cid and created_at > now() - interval '1 hour') >= 6 then return jsonb_build_object('error', 'too_many'); end if;
    -- money already on its way: paid or held today (Manila), plus requests still open from the last hour
    day0 := date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila';
    select coalesce(sum(coalesce(paid_amount, amount)) filter (where status in ('paid','held') and coalesce(paid_at, created_at) >= day0), 0)
         + coalesce(sum(amount) filter (where status = 'pending' and created_at > now() - interval '1 hour'), 0)
      into today_amt from public.wallet_topups where customer_id = cid;
    if c.wallet_balance + amt + coalesce((select sum(amount) from public.wallet_topups where customer_id = cid and status = 'pending' and created_at > now() - interval '1 hour'), 0) > s.max_balance then
      return jsonb_build_object('error', 'over_max', 'max', s.max_balance, 'balance', c.wallet_balance); end if;
    if today_amt + amt > s.daily_load then return jsonb_build_object('error', 'over_daily', 'max', s.daily_load, 'left', greatest(s.daily_load - today_amt, 0)); end if;
    if c.created_at > now() - interval '24 hours' then
      select coalesce(sum(coalesce(paid_amount, amount)) filter (where status in ('paid','held') or (status = 'pending' and created_at > now() - interval '1 hour')), 0)
        into first_amt from public.wallet_topups where customer_id = cid;
      if first_amt + amt > s.first_day_load then return jsonb_build_object('error', 'over_first_day', 'max', s.first_day_load, 'left', greatest(s.first_day_load - first_amt, 0)); end if;
    end if;
    insert into public.wallet_topups (ref, customer_id, amount, is_test)
      values ('TOP-' || to_char(now() at time zone 'Asia/Manila', 'YYMMDD') || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 5)), cid, amt, coalesce((p->>'test')::boolean, false))
      returning id, ref, amount into t;
    return jsonb_build_object('id', t.id, 'ref', t.ref, 'amount', t.amount, 'name', c.name);
  end if;

  if a = 'topup_link' then
    update public.wallet_topups set hitpay_request_id = p->>'request_id' where id = (p->>'id')::uuid and hitpay_request_id is null;
    return jsonb_build_object('ok', true);
  end if;

  if a = 'topup_paid' then -- called only after HitPay itself said the request is completed; p.amount = what HitPay received
    select * into t from public.wallet_topups where ref = p->>'ref' for update;
    if t is null then return jsonb_build_object('error', 'not_found'); end if;
    if t.status in ('paid', 'held', 'rejected') then return jsonb_build_object('ok', true, 'already', true, 'status', t.status); end if;
    amt := round((p->>'amount')::numeric);
    if amt is distinct from t.amount then
      update public.wallet_topups set status = 'held', paid_at = now(), paid_amount = amt, paid_with = left(p->>'paid_with', 20),
        held_reason = 'HitPay received ₱' || coalesce(amt::text, '?') || ' but the top-up asked for ₱' || t.amount || '. Nothing was added; the Owner decides.' where id = t.id;
      return jsonb_build_object('ok', true, 'held', true);
    end if;
    update public.wallet_topups set status = 'paid', paid_at = now(), paid_amount = amt, paid_with = left(p->>'paid_with', 20) where id = t.id;
    return private.wallet_move(t.customer_id, 'topup', t.amount, null, t.id, 'Top-up ' || t.ref);
  end if;

  if a = 'topup_failed' then
    update public.wallet_topups set status = case when p->>'status' = 'expired' then 'expired' else 'failed' end where ref = p->>'ref' and status = 'pending';
    return jsonb_build_object('ok', true);
  end if;

  if a = 'pin_set' then
    if private.wallet_weak_pin(coalesce(p->>'pin', '')) then return jsonb_build_object('error', 'weak_pin'); end if;
    select * into pn from public.wallet_pins where customer_id = cid for update;
    if pn.customer_id is not null then
      if pn.locked_until > now() then return jsonb_build_object('error', 'pin_locked', 'until', pn.locked_until); end if;
      if pn.pin_hash <> extensions.crypt(coalesce(p->>'current', ''), pn.pin_hash) then
        update public.wallet_pins set tries = tries + 1, locked_until = case when tries + 1 >= 5 then now() + interval '30 minutes' end where customer_id = cid;
        return jsonb_build_object('error', 'bad_pin', 'left', greatest(4 - pn.tries, 0));
      end if;
    end if;
    insert into public.wallet_pins (customer_id, pin_hash) values (cid, extensions.crypt(p->>'pin', extensions.gen_salt('bf', 8)))
      on conflict (customer_id) do update set pin_hash = excluded.pin_hash, tries = 0, locked_until = null, set_at = now();
    return jsonb_build_object('ok', true);
  end if;

  if a = 'pin_verify' then
    select * into pn from public.wallet_pins where customer_id = cid for update;
    if pn.customer_id is null then return jsonb_build_object('error', 'no_pin'); end if;
    if pn.locked_until > now() then return jsonb_build_object('error', 'pin_locked', 'until', pn.locked_until); end if;
    if pn.pin_hash = extensions.crypt(coalesce(p->>'pin', ''), pn.pin_hash) then
      update public.wallet_pins set tries = 0, locked_until = null where customer_id = cid;
      return jsonb_build_object('ok', true);
    end if;
    update public.wallet_pins set tries = tries + 1, locked_until = case when tries + 1 >= 5 then now() + interval '30 minutes' end where customer_id = cid;
    return jsonb_build_object('error', case when pn.tries + 1 >= 5 then 'pin_locked' else 'bad_pin' end, 'left', greatest(4 - pn.tries, 0));
  end if;

  if a = 'pay' then -- pay an order in full from the balance (spending stays open even when top-ups are switched off)
    select id, ref, total, customer_id, payment_status into o from public.orders where id = (p->>'order_id')::uuid for update;
    if o.id is null or o.customer_id is distinct from cid then return jsonb_build_object('error', 'not_found'); end if;
    if o.payment_status = 'paid' then return jsonb_build_object('ok', true, 'already', true); end if;
    if o.total > s.pin_over and not coalesce((p->>'pin_checked')::boolean, false) then return jsonb_build_object('error', 'pin_needed'); end if;
    r := private.wallet_move(cid, 'spend', -o.total, o.id, null, 'Order ' || o.ref);
    if r ? 'error' then return r; end if;
    update public.orders set payment_status = 'paid', paid_with = 'wallet', paid_amount = o.total, paid_at = now() where id = o.id;
    return r;
  end if;

  if a = 'request' then
    if (select count(*) from public.wallet_requests where customer_id = cid and status = 'open') >= 1 then return jsonb_build_object('error', 'already_open'); end if;
    insert into public.wallet_requests (customer_id, kind, note, balance_at)
      values (cid, case when p->>'kind' = 'question' then 'question' else 'cash_out' end, left(nullif(trim(p->>'note'), ''), 500),
              (select wallet_balance from public.customers where id = cid));
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('error', 'unknown');
end $$;
revoke all on function public.wallet_api(jsonb) from public, anon, authenticated;
grant execute on function public.wallet_api(jsonb) to service_role;

-- 7) the back-office API (admin-api only, service role). admin-api checks who may do what before calling.
create or replace function public.wallet_admin(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a text := p->>'action'; t record; r jsonb; s record; f timestamptz; tt timestamptz; amt int; who uuid := nullif(p->>'by', '')::uuid;
begin
  select * into s from public.wallet_settings where id = 1;
  if a = 'overview' then
    f := coalesce((p->>'from')::timestamptz, date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila');
    tt := coalesce((p->>'to')::timestamptz, now() + interval '1 minute');
    return jsonb_build_object(
      'settings', to_jsonb(s),
      'owed', (select coalesce(sum(wallet_balance), 0) from public.customers),
      'holders', (select count(*) from public.customers where wallet_balance > 0),
      'topups', (select jsonb_build_object('count', count(*), 'sum', coalesce(sum(amount), 0)) from public.wallet_ledger where kind = 'topup' and created_at >= f and created_at < tt),
      'spends', (select jsonb_build_object('count', count(*), 'sum', coalesce(-sum(amount), 0)) from public.wallet_ledger where kind = 'spend' and created_at >= f and created_at < tt),
      'returns', (select jsonb_build_object('count', count(*), 'sum', coalesce(sum(amount), 0)) from public.wallet_ledger where kind = 'refund' and created_at >= f and created_at < tt),
      'adjusts', (select jsonb_build_object('count', count(*), 'sum', coalesce(sum(amount), 0)) from public.wallet_ledger where kind = 'adjust' and created_at >= f and created_at < tt),
      'held', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'ref', w.ref, 'customer', cu.name, 'phone', cu.phone, 'amount', w.amount, 'paid_amount', w.paid_amount,
                 'paid_with', w.paid_with, 'reason', w.held_reason, 'paid_at', w.paid_at, 'is_test', w.is_test) order by w.paid_at)
                from public.wallet_topups w join public.customers cu on cu.id = w.customer_id where w.status = 'held'), '[]'::jsonb),
      'requests', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'customer', cu.name, 'phone', cu.phone, 'kind', q.kind, 'note', q.note, 'balance_at', q.balance_at,
                 'balance_now', cu.wallet_balance, 'created_at', q.created_at) order by q.created_at)
                from public.wallet_requests q join public.customers cu on cu.id = q.customer_id where q.status = 'open'), '[]'::jsonb),
      'flags', coalesce((select jsonb_agg(x order by x.at desc) from (
          select 'Many top-ups' as kind, cu.name as customer, cu.phone, w.created_at as at,
                 (select count(*) from public.wallet_topups w2 where w2.customer_id = w.customer_id and w2.created_at between w.created_at - make_interval(mins => s.alert_minutes) and w.created_at) as n,
                 null::int as amount
            from public.wallet_topups w join public.customers cu on cu.id = w.customer_id
           where w.created_at >= f and w.created_at < tt
             and (select count(*) from public.wallet_topups w2 where w2.customer_id = w.customer_id and w2.created_at between w.created_at - make_interval(mins => s.alert_minutes) and w.created_at) = s.alert_topups
          union all
          select 'Big spending day', cu.name, cu.phone, max(l.created_at), count(*), (-sum(l.amount))::int
            from public.wallet_ledger l join public.customers cu on cu.id = l.customer_id
           where l.kind = 'spend' and l.created_at >= f and l.created_at < tt
           group by cu.id, cu.name, cu.phone, (l.created_at at time zone 'Asia/Manila')::date having -sum(l.amount) > s.alert_spend_day) x), '[]'::jsonb));
  end if;

  if a = 'ledger' then -- one customer's full history, or the latest lines for everyone
    return jsonb_build_object('lines', coalesce((select jsonb_agg(x order by x.created_at desc, x.id desc) from (
      select l.id, l.created_at, l.kind, l.amount, l.balance_after, l.note, cu.name as customer, cu.phone, l.created_by,
             (select coalesce(nullif(ad.name, ''), ad.email) from public.admins ad where ad.user_id = l.created_by) as by_name
        from public.wallet_ledger l join public.customers cu on cu.id = l.customer_id
       where (p->>'customer_id' is null or l.customer_id = (p->>'customer_id')::uuid)
         and (p->>'q' is null or cu.name ilike '%' || (p->>'q') || '%' or cu.phone like '%' || (p->>'q') || '%')
       order by l.created_at desc, l.id desc limit least(coalesce((p->>'limit')::int, 200), 1000)) x), '[]'::jsonb));
  end if;

  if a = 'topups' then -- for the HitPay check: top-ups in a range
    f := (p->>'from')::timestamptz; tt := (p->>'to')::timestamptz;
    return jsonb_build_object('topups', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'ref', w.ref, 'amount', w.amount, 'paid_amount', w.paid_amount, 'status', w.status,
        'hitpay_request_id', w.hitpay_request_id, 'created_at', w.created_at, 'customer', cu.name, 'is_test', w.is_test,
        'credited', exists (select 1 from public.wallet_ledger l where l.topup_id = w.id and l.kind = 'topup')) order by w.created_at)
      from public.wallet_topups w join public.customers cu on cu.id = w.customer_id where w.created_at >= f and w.created_at < tt), '[]'::jsonb));
  end if;

  if a = 'adjust' then
    amt := (p->>'amount')::int;
    if amt is null or amt = 0 or abs(amt) > 50000 then return jsonb_build_object('error', 'bad_amount'); end if;
    if length(trim(coalesce(p->>'reason', ''))) < 5 then return jsonb_build_object('error', 'need_reason'); end if;
    return private.wallet_move((p->>'customer_id')::uuid, 'adjust', amt, null, null, 'Owner adjustment: ' || trim(p->>'reason'), who);
  end if;

  if a = 'review_topup' then
    select * into t from public.wallet_topups where id = (p->>'id')::uuid for update;
    if t.id is null or t.status <> 'held' then return jsonb_build_object('error', 'not_held'); end if;
    if p->>'decision' = 'credit' then
      if coalesce(t.paid_amount, 0) <= 0 then return jsonb_build_object('error', 'bad_amount'); end if;
      update public.wallet_topups set status = 'paid', reviewed_by = who, reviewed_at = now(), review_note = left(p->>'note', 300) where id = t.id;
      return private.wallet_move(t.customer_id, 'topup', t.paid_amount, null, t.id, 'Top-up ' || t.ref || ' (Owner added the ₱' || t.paid_amount || ' HitPay received)', who);
    elsif p->>'decision' = 'reject' then
      update public.wallet_topups set status = 'rejected', reviewed_by = who, reviewed_at = now(), review_note = left(p->>'note', 300) where id = t.id;
      return jsonb_build_object('ok', true);
    end if;
    return jsonb_build_object('error', 'bad_decision');
  end if;

  if a = 'answer_request' then
    update public.wallet_requests set status = 'answered', answer_note = left(p->>'note', 500), answered_by = who, answered_at = now()
      where id = (p->>'id')::uuid and status = 'open';
    return jsonb_build_object('ok', found);
  end if;

  if a = 'pin_reset' then
    delete from public.wallet_pins where customer_id = (p->>'customer_id')::uuid;
    return jsonb_build_object('ok', true, 'had_pin', found);
  end if;

  if a = 'settings' then
    update public.wallet_settings set
      enabled = coalesce((p->'set'->>'enabled')::boolean, enabled),
      amounts = coalesce((select array_agg(x::int order by x::int) from jsonb_array_elements_text(p->'set'->'amounts') x), amounts),
      max_balance = coalesce((p->'set'->>'max_balance')::int, max_balance),
      daily_load = coalesce((p->'set'->>'daily_load')::int, daily_load),
      first_day_load = coalesce((p->'set'->>'first_day_load')::int, first_day_load),
      pin_over = coalesce((p->'set'->>'pin_over')::int, pin_over),
      alert_topups = coalesce((p->'set'->>'alert_topups')::int, alert_topups),
      alert_minutes = coalesce((p->'set'->>'alert_minutes')::int, alert_minutes),
      alert_spend_day = coalesce((p->'set'->>'alert_spend_day')::int, alert_spend_day),
      updated_at = now() where id = 1;
    return jsonb_build_object('ok', true, 'settings', (select to_jsonb(w) from public.wallet_settings w where id = 1));
  end if;
  return jsonb_build_object('error', 'unknown');
end $$;
revoke all on function public.wallet_admin(jsonb) from public, anon, authenticated;
grant execute on function public.wallet_admin(jsonb) to service_role;

-- 8) the wallet's own lines read the same everywhere: a cancelled order's money "goes back to the wallet"
create or replace function private.wallet_refund_on_cancel() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' and new.paid_with = 'wallet' and new.customer_id is not null
     and new.payment_status = 'paid' then
    perform private.wallet_move(new.customer_id, 'refund', coalesce(new.paid_amount, new.total), new.id, null, 'Returned to wallet: cancelled order ' || new.ref);
    new.payment_status := 'refunded';
  end if;
  return new;
end $$;

-- 9) ledger lines can never be edited or deleted, by anyone
-- (the only exception: a customer who deletes their account takes their own lines with them, through the foreign key)
create or replace function private.wallet_ledger_lock() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
  raise exception 'TBB Wallet lines can never be changed or deleted';
end $$;
drop trigger if exists wallet_ledger_no_change on public.wallet_ledger;
create trigger wallet_ledger_no_change before update or delete on public.wallet_ledger for each row execute function private.wallet_ledger_lock();
drop trigger if exists wallet_ledger_no_wipe on public.wallet_ledger;
create trigger wallet_ledger_no_wipe before truncate on public.wallet_ledger for each statement execute function private.wallet_ledger_lock();

-- 10) activity log: wallet changes made by staff (adjustments, settings, held top-ups, requests, PIN resets) are logged as "TBB Wallet"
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
    when tg_table_name like 'wallet%' then 'TBB Wallet'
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
    when 'supplier_issues' then 'supplier issue' when 'wallet_settings' then 'wallet settings' when 'wallet_ledger' then 'wallet line'
    when 'wallet_topups' then 'wallet top-up' when 'wallet_requests' then 'wallet request' when 'wallet_pins' then 'wallet PIN' else replace(tg_table_name, '_', ' ') end;

  -- A short name for the record so the line reads "edited order TBB-261220-ABCD".
  if r ? 'customer_id' and nullif(r->>'customer_id', '') is not null and tg_table_name <> 'customers' then
    select cu.name into cust from public.customers cu where cu.id = (r->>'customer_id')::uuid;
  end if;
  -- (IF branches, not one CASE: each lookup is only prepared for the table that needs it)
  if tg_table_name = 'wallet_ledger' then
    lbl := concat_ws(' · ', cust, (case when (r->>'amount')::int > 0 then '+₱' else '−₱' end) || abs((r->>'amount')::int), r->>'note');
  elsif tg_table_name = 'points_ledger' then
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
  foreach t in array array['wallet_settings', 'wallet_ledger', 'wallet_topups', 'wallet_requests', 'wallet_pins'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists tbb_activity on public.%I', t);
      execute format('create trigger tbb_activity after insert or update or delete on public.%I for each row execute function private.audit_row()', t);
    end if;
  end loop;
end $$;
