-- Rider pay and rider messages.
-- 1. Every delivered order earns its rider a share of the delivery fee the customer paid (default 100%).
--    The money is "waiting" until its release time: the delivery day (Philippine time) + N days at a set hour
--    (default: next day 1:00 PM). The owner can change the share, the days and the hour in the back office,
--    and can move one rider's waiting pay to another time.
-- 2. A payout only RECORDS money the owner hands over: cash (the rider signs on the screen) or GCash
--    (reference no. + receipt photo). Nothing here sends money anywhere.
-- 3. Rider messages: announcements, memos and updates, to all riders or one rider, with read / "I've read this" marks.
-- Tables are reached only through the rider-pay and rider-api functions (RLS on, no policies for app roles).
-- Safe to run twice.

-- ---------- settings ----------
alter table public.store_settings add column if not exists rider_share_pct int not null default 100;
alter table public.store_settings add column if not exists rider_payout_days int not null default 1;
alter table public.store_settings add column if not exists rider_payout_time time not null default '13:00';
do $$ begin
  alter table public.store_settings add constraint rider_pay_settings_ok check (rider_share_pct between 0 and 100 and rider_payout_days between 0 and 14);
exception when duplicate_object then null; end $$;

-- release time: delivery day in Manila + days, at the payout hour (Manila)
create or replace function private.rider_release_at(earned timestamptz, days int, at_time time) returns timestamptz
language sql immutable set search_path = '' as $$
  select (((earned at time zone 'Asia/Manila')::date + days) + at_time) at time zone 'Asia/Manila'
$$;

-- ---------- payouts ----------
create table if not exists public.rider_payouts (
  id bigint generated always as identity primary key,
  rider_id uuid not null references public.admins(user_id),
  amount numeric(10,2) not null check (amount > 0),
  method text not null check (method in ('cash', 'gcash')),
  status text not null check (status in ('awaiting_signature', 'paid', 'cancelled')),
  gcash_ref text, gcash_number text, receipt_path text,
  signature_path text, signed_at timestamptz, signed_on text check (signed_on in ('store', 'rider_app')),
  note text,
  created_by uuid, created_by_name text, created_at timestamptz not null default now(),
  paid_at timestamptz,
  cancelled_at timestamptz, cancelled_by uuid, cancel_reason text,
  constraint payout_gcash_proof check (method <> 'gcash' or status = 'cancelled' or (gcash_ref is not null and receipt_path is not null)),
  constraint payout_cash_signed check (method <> 'cash' or status <> 'paid' or (signature_path is not null and signed_at is not null))
);
create index if not exists rider_payouts_rider on public.rider_payouts (rider_id, created_at desc);

-- ---------- earnings ----------
create table if not exists public.rider_earnings (
  id bigint generated always as identity primary key,
  order_id uuid not null unique references public.orders(id) on delete restrict,
  rider_id uuid not null references public.admins(user_id),
  ref text,
  delivery_fee int not null default 0,
  share_pct int not null,
  amount numeric(10,2) not null check (amount >= 0),
  earned_at timestamptz not null,
  release_at timestamptz not null,
  payout_id bigint references public.rider_payouts(id),
  void boolean not null default false,
  void_reason text,
  moved_by uuid, moved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists rider_earnings_rider on public.rider_earnings (rider_id, earned_at desc);
create index if not exists rider_earnings_unpaid on public.rider_earnings (rider_id) where payout_id is null and not void;

-- A delivered order records (or, while unpaid, refreshes) its rider's earning. A cancelled or voided order
-- takes an unpaid earning back out. A paid-out earning never changes.
create or replace function private.rider_earning_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s record; e record; pct int; amt numeric(10,2); gone boolean;
begin
  if new.order_type is distinct from 'delivery' or new.rider_id is null or new.delivered_at is null then return new; end if;
  if not exists (select 1 from public.admins where user_id = new.rider_id) then return new; end if; -- rider account removed
  gone := new.status = 'cancelled' or new.voided_at is not null or new.payment_status in ('refunded', 'cancelled');
  select * into e from public.rider_earnings where order_id = new.id;
  if e.id is not null and e.payout_id is not null then return new; end if; -- already paid out: leave it
  if gone then
    if e.id is not null and not e.void then update public.rider_earnings set void = true, void_reason = 'Order ' || coalesce(new.status, '') || case when new.voided_at is not null then ' (voided)' else '' end where id = e.id; end if;
    return new;
  end if;
  select rider_share_pct, rider_payout_days, rider_payout_time into s from public.store_settings order by id limit 1;
  pct := coalesce(e.share_pct, s.rider_share_pct, 100);
  amt := round(coalesce(new.delivery_fee, 0) * pct / 100.0, 2);
  if e.id is null then
    insert into public.rider_earnings (order_id, rider_id, ref, delivery_fee, share_pct, amount, earned_at, release_at)
    values (new.id, new.rider_id, new.ref, coalesce(new.delivery_fee, 0), pct, amt, new.delivered_at,
            private.rider_release_at(new.delivered_at, coalesce(s.rider_payout_days, 1), coalesce(s.rider_payout_time, '13:00')))
    on conflict (order_id) do nothing;
  else
    update public.rider_earnings set rider_id = new.rider_id, delivery_fee = coalesce(new.delivery_fee, 0), amount = amt, void = false, void_reason = null
     where id = e.id and payout_id is null
       and (rider_id, delivery_fee, amount, void) is distinct from (new.rider_id, coalesce(new.delivery_fee, 0), amt, false);
  end if;
  return new;
exception when others then -- pay bookkeeping must never block an order from being saved
  raise warning 'rider pay not recorded for order %: %', new.ref, sqlerrm;
  return new;
end $$;
revoke all on function private.rider_earning_sync() from public, anon, authenticated;
drop trigger if exists z_rider_earning on public.orders;
create trigger z_rider_earning after insert or update of delivered_at, rider_id, delivery_fee, status, voided_at, payment_status on public.orders
  for each row execute function private.rider_earning_sync();

-- Earnings for deliveries made before this existed (released already, so they show as "ready to collect").
insert into public.rider_earnings (order_id, rider_id, ref, delivery_fee, share_pct, amount, earned_at, release_at)
select o.id, o.rider_id, o.ref, coalesce(o.delivery_fee, 0), coalesce(s.rider_share_pct, 100),
       round(coalesce(o.delivery_fee, 0) * coalesce(s.rider_share_pct, 100) / 100.0, 2), o.delivered_at,
       private.rider_release_at(o.delivered_at, coalesce(s.rider_payout_days, 1), coalesce(s.rider_payout_time, '13:00'))
  from public.orders o
  left join lateral (select * from public.store_settings order by id limit 1) s on true
 where o.order_type = 'delivery' and o.rider_id is not null and o.delivered_at is not null
   and o.status is distinct from 'cancelled' and o.voided_at is null and coalesce(o.payment_status, '') not in ('refunded', 'cancelled')
   and exists (select 1 from public.admins a where a.user_id = o.rider_id)
on conflict (order_id) do nothing;

-- Makes a payout for one rider: takes every released, unpaid earning (or every unpaid one when early = true)
-- in one step, so the same peso can never be paid twice. Returns the new payout id and amount.
create or replace function public.rider_payout_make(p_rider uuid, p_method text, p_early boolean, p_by uuid, p_by_name text,
  p_signature_path text, p_gcash_ref text, p_gcash_number text, p_receipt_path text, p_note text)
returns table (payout_id bigint, amount numeric, deliveries int)
language plpgsql security definer set search_path = '' as $$
declare pid bigint; total numeric(10,2); n int; st text;
begin
  if p_method not in ('cash', 'gcash') then raise exception 'Choose cash or GCash.'; end if;
  if p_method = 'gcash' and (coalesce(p_gcash_ref, '') = '' or coalesce(p_receipt_path, '') = '') then raise exception 'Add the GCash reference number and the receipt photo.'; end if;
  perform 1 from public.admins where user_id = p_rider and role = 'rider' for update; -- one payout at a time per rider
  if not found then raise exception 'That rider no longer exists.'; end if;
  select coalesce(sum(e.amount), 0), count(*) into total, n from public.rider_earnings e
   where e.rider_id = p_rider and e.payout_id is null and not e.void and e.amount > 0 and (p_early or e.release_at <= now());
  if n = 0 or total <= 0 then raise exception 'Nothing to pay out for this rider right now.'; end if;
  st := case when p_method = 'gcash' or p_signature_path is not null then 'paid' else 'awaiting_signature' end;
  insert into public.rider_payouts (rider_id, amount, method, status, gcash_ref, gcash_number, receipt_path, signature_path, signed_at, signed_on, note, created_by, created_by_name, paid_at)
  values (p_rider, total, p_method, st, nullif(p_gcash_ref, ''), nullif(p_gcash_number, ''), nullif(p_receipt_path, ''), p_signature_path,
          case when p_signature_path is not null then now() end, case when p_signature_path is not null then 'store' end, nullif(p_note, ''), p_by, p_by_name,
          case when st = 'paid' then now() end)
  returning id into pid;
  update public.rider_earnings e set payout_id = pid
   where e.rider_id = p_rider and e.payout_id is null and not e.void and e.amount > 0 and (p_early or e.release_at <= now());
  return query select pid, total, n;
end $$;
revoke all on function public.rider_payout_make(uuid, text, boolean, uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.rider_payout_make(uuid, text, boolean, uuid, text, text, text, text, text, text) to service_role;

-- ---------- rider messages ----------
create table if not exists public.rider_messages (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('announcement', 'memo', 'update')),
  rider_id uuid references public.admins(user_id), -- null = every rider
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) between 1 and 4000),
  needs_ack boolean not null default false,
  created_by uuid, created_by_name text, created_at timestamptz not null default now(),
  pushed int not null default 0,
  deleted_at timestamptz
);
create index if not exists rider_messages_new on public.rider_messages (created_at desc);
create table if not exists public.rider_message_reads (
  message_id bigint not null references public.rider_messages(id) on delete cascade,
  rider_id uuid not null references public.admins(user_id),
  read_at timestamptz not null default now(),
  ack_at timestamptz,
  primary key (message_id, rider_id)
);

-- ---------- private storage for signatures and GCash receipts ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rider-pay', 'rider-pay', false, 3145728, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- ---------- lock down: functions only ----------
alter table public.rider_earnings enable row level security;
alter table public.rider_payouts enable row level security;
alter table public.rider_messages enable row level security;
alter table public.rider_message_reads enable row level security;
revoke all on public.rider_earnings, public.rider_payouts, public.rider_messages, public.rider_message_reads from anon, authenticated;

-- ---------- activity log (owner-only audit) ----------
do $$ declare t text; begin
  if exists (select 1 from pg_proc where proname = 'audit_row' and pronamespace = 'private'::regnamespace) then
    foreach t in array array['rider_payouts', 'rider_messages'] loop
      execute format('drop trigger if exists tbb_activity on public.%I', t);
      execute format('create trigger tbb_activity after insert or update or delete on public.%I for each row execute function private.audit_row()', t);
    end loop;
  end if;
end $$;
