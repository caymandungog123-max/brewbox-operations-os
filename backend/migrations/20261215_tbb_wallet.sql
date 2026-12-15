-- TBB Wallet: closed-loop store credit (usable only at The Brew Box).
-- Top-ups: ₱500 / ₱1,000 / ₱2,000 through HitPay. No cash refunds. A balance unused for 10 months expires.
-- The balance only ever changes inside these functions (service role), and every change is in the ledger.

alter table public.customers
  add column if not exists wallet_balance int not null default 0 check (wallet_balance >= 0),
  add column if not exists wallet_used_at timestamptz;

create table if not exists public.wallet_ledger (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.customers(id) on delete cascade,
  kind text not null check (kind in ('topup','spend','refund','expire','adjust')),
  amount int not null,                       -- + adds to the balance, − takes from it
  balance_after int not null check (balance_after >= 0),
  order_id uuid references public.orders(id) on delete set null,
  topup_id uuid,
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists wallet_ledger_customer_idx on public.wallet_ledger (customer_id, created_at desc);
create unique index if not exists wallet_ledger_topup_once on public.wallet_ledger (topup_id) where kind = 'topup';
create unique index if not exists wallet_ledger_spend_once on public.wallet_ledger (order_id) where kind = 'spend';
create unique index if not exists wallet_ledger_refund_once on public.wallet_ledger (order_id) where kind = 'refund';

create table if not exists public.wallet_topups (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  customer_id uuid not null references public.customers(id) on delete cascade,
  amount int not null check (amount in (500, 1000, 2000)),
  hitpay_request_id text unique,
  status text not null default 'pending' check (status in ('pending','paid','failed','expired')),
  paid_with text,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists wallet_topups_customer_idx on public.wallet_topups (customer_id, created_at desc);

alter table public.wallet_ledger enable row level security;
alter table public.wallet_topups enable row level security;
grant select on public.wallet_ledger, public.wallet_topups to authenticated;
create policy "staff read wallet ledger" on public.wallet_ledger for select to authenticated
  using ((select private.has_perm('customers')) or (select private.is_owner()));
create policy "staff read wallet topups" on public.wallet_topups for select to authenticated
  using ((select private.has_perm('customers')) or (select private.is_owner()));

-- one place that moves money in the wallet (locks the customer row, never goes below zero)
create or replace function private.wallet_move(p_customer uuid, p_kind text, p_amount int, p_order uuid, p_topup uuid, p_note text, p_by uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare bal int; nb int;
begin
  select wallet_balance into bal from public.customers where id = p_customer for update;
  if bal is null then return jsonb_build_object('error', 'not_found'); end if;
  nb := bal + p_amount;
  if nb < 0 then return jsonb_build_object('error', 'insufficient', 'balance', bal); end if;
  insert into public.wallet_ledger (customer_id, kind, amount, balance_after, order_id, topup_id, note, created_by)
    values (p_customer, p_kind, p_amount, nb, p_order, p_topup, left(p_note, 200), p_by);
  update public.customers set wallet_balance = nb, wallet_used_at = case when p_kind in ('topup','spend') then now() else wallet_used_at end where id = p_customer;
  return jsonb_build_object('ok', true, 'balance', nb);
exception when unique_violation then
  return jsonb_build_object('ok', true, 'duplicate', true, 'balance', (select wallet_balance from public.customers where id = p_customer));
end $$;
revoke all on function private.wallet_move(uuid, text, int, uuid, uuid, text, uuid) from public, anon, authenticated;

-- server API (edge functions only)
create or replace function public.wallet_api(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a text := p->>'action'; cid uuid; t record; o record; r jsonb;
begin
  if a in ('status', 'topup_new', 'pay') then
    select id into cid from public.customers where member_token::text = p->>'token';
    if cid is null then select customer_id into cid from public.customer_family where token::text = p->>'token'; end if;
    if cid is null then return jsonb_build_object('error', 'not_found'); end if;
  end if;
  if a = 'status' then
    return jsonb_build_object('balance', (select wallet_balance from public.customers where id = cid),
      'expires_at', (select case when wallet_balance > 0 then coalesce(wallet_used_at, created_at) + interval '10 months' end from public.customers where id = cid),
      'history', coalesce((select jsonb_agg(x order by x.created_at desc) from (select kind, amount, balance_after, created_at, note from public.wallet_ledger where customer_id = cid order by created_at desc limit 20) x), '[]'::jsonb));
  end if;
  if a = 'topup_new' then
    if (p->>'amount')::int not in (500, 1000, 2000) then return jsonb_build_object('error', 'bad_amount'); end if;
    if (select count(*) from public.wallet_topups where customer_id = cid and created_at > now() - interval '1 hour') >= 6 then return jsonb_build_object('error', 'too_many'); end if;
    insert into public.wallet_topups (ref, customer_id, amount, is_test)
      values ('TOP-' || to_char(now() at time zone 'Asia/Manila', 'YYMMDD') || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 5)), cid, (p->>'amount')::int, coalesce((p->>'test')::boolean, false))
      returning id, ref, amount into t;
    return jsonb_build_object('id', t.id, 'ref', t.ref, 'amount', t.amount, 'name', (select name from public.customers where id = cid));
  end if;
  if a = 'topup_link' then
    update public.wallet_topups set hitpay_request_id = p->>'request_id' where id = (p->>'id')::uuid and hitpay_request_id is null;
    return jsonb_build_object('ok', true);
  end if;
  if a = 'topup_paid' then -- called only after HitPay itself confirmed the payment and the amount
    select * into t from public.wallet_topups where ref = p->>'ref' for update;
    if t is null then return jsonb_build_object('error', 'not_found'); end if;
    if t.status = 'paid' then return jsonb_build_object('ok', true, 'already', true); end if;
    if (p->>'amount')::int < t.amount then return jsonb_build_object('error', 'short'); end if;
    update public.wallet_topups set status = 'paid', paid_at = now(), paid_with = left(p->>'paid_with', 20) where id = t.id;
    return private.wallet_move(t.customer_id, 'topup', t.amount, null, t.id, 'Top-up ' || t.ref);
  end if;
  if a = 'topup_failed' then
    update public.wallet_topups set status = case when p->>'status' = 'expired' then 'expired' else 'failed' end where ref = p->>'ref' and status = 'pending';
    return jsonb_build_object('ok', true);
  end if;
  if a = 'pay' then -- pay an order in full from the balance
    select id, ref, total, customer_id, payment_status into o from public.orders where id = (p->>'order_id')::uuid for update;
    if o.id is null or o.customer_id is distinct from cid then return jsonb_build_object('error', 'not_found'); end if;
    if o.payment_status = 'paid' then return jsonb_build_object('ok', true, 'already', true); end if;
    r := private.wallet_move(cid, 'spend', -o.total, o.id, null, 'Order ' || o.ref);
    if r ? 'error' then return r; end if;
    update public.orders set payment_status = 'paid', paid_with = 'wallet', paid_amount = o.total, paid_at = now() where id = o.id;
    return r;
  end if;
  return jsonb_build_object('error', 'unknown');
end $$;
revoke all on function public.wallet_api(jsonb) from public, anon, authenticated;
grant execute on function public.wallet_api(jsonb) to service_role;

-- a cancelled order that was paid from the wallet goes straight back to the wallet
create or replace function private.wallet_refund_on_cancel() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' and new.paid_with = 'wallet' and new.customer_id is not null then
    perform private.wallet_move(new.customer_id, 'refund', coalesce(new.paid_amount, new.total), new.id, null, 'Refund for cancelled order ' || new.ref);
    new.payment_status := 'refunded';
  end if;
  return new;
end $$;
drop trigger if exists wallet_refund_on_cancel on public.orders;
create trigger wallet_refund_on_cancel before update of status on public.orders for each row execute function private.wallet_refund_on_cancel();

-- balances unused for 10 months expire (checked daily)
create or replace function private.wallet_expire() returns int
language plpgsql security definer set search_path = '' as $$
declare c record; n int := 0;
begin
  for c in select id, wallet_balance from public.customers where wallet_balance > 0 and coalesce(wallet_used_at, created_at) < now() - interval '10 months' loop
    perform private.wallet_move(c.id, 'expire', -c.wallet_balance, null, null, 'Balance expired after 10 months unused');
    n := n + 1;
  end loop;
  return n;
end $$;
select cron.schedule('tbb-wallet-expire', '30 18 * * *', 'select private.wallet_expire()');
