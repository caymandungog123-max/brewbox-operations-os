-- "Delete my account" for customers (website / app → Brew Box Club page).
--
-- The account holder deletes their own account. What happens:
--   * Their personal details go: name, mobile, email, birthday, Google link, TBB card, family members,
--     fingerprint sign-in, codes, wallet PIN, points and points history.
--   * The store's books stay: past orders, wallet lines and wallet top-ups are KEPT, but unlinked and with no
--     name, mobile, address or map pin on them ("Deleted customer").
--   * Help requests and text-message records keep their date and cost, with no name, mobile or message.
--   * Finished catering events stay with the store (they are event contracts) but are unlinked from the account.
--   * A line goes into public.customer_deletions (date, card no., level, points given up, how many orders kept)
--     so the back office can see it happened. No name or mobile is kept there.
-- It is refused (nothing changes) while:
--   * the TBB Wallet still has a balance (the customer uses it first, or asks the store; refunds are the Owner's),
--   * an order from the last 3 days is still new / preparing / ready,
--   * a wallet top-up is waiting (held, or pending in the last day), or a wallet request is open,
--   * a catering event is still open.
-- Nothing here moves, refunds or pays out money.
-- Safe to run more than once.

-- 1) record of deletions for the back office (no personal details)
create table if not exists public.customer_deletions (
  id bigint generated always as identity primary key,
  deleted_at timestamptz not null default now(),
  card_no text,
  tier text,
  member_since timestamptz,
  points_given_up int not null default 0,
  orders_kept int not null default 0,
  wallet_lines_kept int not null default 0,
  via text not null default 'customer'
);
alter table public.customer_deletions enable row level security;
revoke all on public.customer_deletions from anon, authenticated;
grant select on public.customer_deletions to authenticated;
drop policy if exists "admins read customer deletions" on public.customer_deletions;
create policy "admins read customer deletions" on public.customer_deletions for select to authenticated using ((select private.is_admin()));

-- 2) wallet money records can outlive the account (unlinked, never changed otherwise)
alter table public.wallet_ledger alter column customer_id drop not null;
alter table public.wallet_topups alter column customer_id drop not null;

-- Wallet lines stay locked. The one change allowed: unlinking the customer while their own account is being deleted
-- (set only inside public.member_delete_account, for that one customer, in that one transaction).
create or replace function private.wallet_ledger_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
  if tg_op = 'UPDATE' then
    if old.customer_id is not null and new.customer_id is null
       and coalesce(current_setting('tbb.account_delete', true), '') = old.customer_id::text
       and (to_jsonb(new) - 'customer_id') = (to_jsonb(old) - 'customer_id') then
      return new;
    end if;
  end if;
  raise exception 'TBB Wallet lines can never be changed or deleted';
end $$;

-- 3) the delete itself (service role only: called by the member function with the customer's private token)
create or replace function public.member_delete_account(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  t uuid; cid uuid; fid uuid; c public.customers; n_orders int; n_wallet int; o_ids uuid[];
begin
  if coalesce(p ->> 'token', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('error', 'not_found'); end if;
  t := (p ->> 'token')::uuid;
  select id into cid from public.customers where member_token = t;
  if cid is null then
    select f.customer_id, f.id into cid, fid from public.customer_family f where f.token = t;
    if fid is null then return jsonb_build_object('error', 'not_found'); end if;
    -- a family member only leaves the card; the account holder's account stays
    delete from public.customer_family where id = fid;
    return jsonb_build_object('deleted', true, 'left_card', true);
  end if;

  if coalesce(p ->> 'confirm', '') <> 'DELETE' then return jsonb_build_object('error', 'confirm_delete'); end if;

  select * into c from public.customers where id = cid for update;

  if coalesce(c.wallet_balance, 0) > 0 then
    return jsonb_build_object('error', 'wallet_balance', 'balance', c.wallet_balance); end if;
  if exists (select 1 from public.orders o where o.customer_id = cid and o.status in ('new', 'preparing', 'ready')
             and o.voided_at is null and o.archived_at is null and o.created_at > now() - interval '3 days') then
    return jsonb_build_object('error', 'open_order'); end if;
  if exists (select 1 from public.wallet_topups w where w.customer_id = cid
             and (w.status = 'held' or (w.status = 'pending' and w.created_at > now() - interval '1 day'))) then
    return jsonb_build_object('error', 'open_topup'); end if;
  if exists (select 1 from public.wallet_requests w where w.customer_id = cid and w.status = 'open') then
    return jsonb_build_object('error', 'open_wallet_request'); end if;
  if exists (select 1 from public.catering_inquiries ci where ci.customer_id = cid
             and ci.status not in ('declined', 'cancelled', 'completed') and ci.archived_at is null) then
    return jsonb_build_object('error', 'open_catering'); end if;

  select array_agg(id) into o_ids from public.orders where customer_id = cid;
  n_orders := coalesce(array_length(o_ids, 1), 0);
  select count(*) into n_wallet from public.wallet_ledger where customer_id = cid;

  -- orders: kept for the books, with no personal details
  update public.orders set customer_id = null, customer_name = 'Deleted customer', phone = '',
         notes = null, delivery_address = null, delivery_landmark = null, drop_lat = null, drop_lng = null, drop_acc = null
   where customer_id = cid;
  if n_orders > 0 then delete from public.push_subscriptions where order_id = any(o_ids); end if;

  -- wallet money records: kept, unlinked (the balance is ₱0 at this point)
  perform set_config('tbb.account_delete', cid::text, true);
  update public.wallet_ledger set customer_id = null where customer_id = cid;
  perform set_config('tbb.account_delete', '', true);
  update public.wallet_topups set customer_id = null where customer_id = cid;

  -- help requests, in-app calls, texts: keep date and cost only
  update public.support_requests set customer_id = null, name = 'Deleted customer', phone = '', message = '(deleted with the account)'
   where customer_id = cid;
  update public.support_calls set customer_id = null, name = 'Deleted customer', phone = null where customer_id = cid;
  delete from public.sms_log where customer_id = cid and sent_at is null;   -- never send a waiting text to a deleted account
  update public.sms_log set customer_id = null, phone = '09000000000', message = '(deleted with the account)' where customer_id = cid;

  -- finished catering events stay with the store; the in-store POS list is the store's own record
  update public.catering_inquiries set customer_id = null where customer_id = cid;
  update public.pos_customers set customer_id = null where customer_id = cid;

  insert into public.customer_deletions (card_no, tier, member_since, points_given_up, orders_kept, wallet_lines_kept)
  values (c.card_no, c.tier, c.created_at, coalesce(c.points, 0), n_orders, n_wallet);

  -- the account itself (points history, levels, visits, family, passkeys, codes, wallet PIN and requests go with it)
  delete from public.customers where id = cid;
  return jsonb_build_object('deleted', true);
end $$;
revoke all on function public.member_delete_account(jsonb) from public, anon, authenticated;
grant execute on function public.member_delete_account(jsonb) to service_role;
