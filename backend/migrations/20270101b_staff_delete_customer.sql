-- Back office "DELETE MEMBER" uses the same safe delete as the customer's own "Delete my account".
--
-- Before: the button deleted the customers row directly. That failed for every member who had ever ordered
-- (orders point at the customer), and for the rest it took their wallet lines and top-ups with it.
-- Now: public.staff_delete_customer (Owner only, as before; needs the word DELETE) runs the same steps as
-- public.member_delete_account: refused while the wallet has a balance or an order, top-up, wallet request or
-- catering event is open; orders and wallet records kept as "Deleted customer"; the account, points, family,
-- sign-ins and wallet PIN removed; a line in customer_deletions (via 'back office').
-- The Activity log gets one line (who deleted which card), not a copy of the customer's details.
-- The direct delete on customers is switched off, so every delete goes through these steps.
-- Nothing here moves, refunds or pays out money. Safe to run more than once. Needs 20270101_delete_my_account.sql.

-- 1) the shared steps (called only by the two functions below)
create or replace function private.delete_customer_core(cid uuid, p_via text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c public.customers; n_orders int; n_wallet int; o_ids uuid[];
begin
  select * into c from public.customers where id = cid for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;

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
  delete from public.sms_log where customer_id = cid and sent_at is null;
  update public.sms_log set customer_id = null, phone = '09000000000', message = '(deleted with the account)' where customer_id = cid;

  -- finished catering events stay with the store; the in-store POS list is the store's own record
  update public.catering_inquiries set customer_id = null where customer_id = cid;
  update public.pos_customers set customer_id = null where customer_id = cid;

  insert into public.customer_deletions (card_no, tier, member_since, points_given_up, orders_kept, wallet_lines_kept, via)
  values (c.card_no, c.tier, c.created_at, coalesce(c.points, 0), n_orders, n_wallet, coalesce(p_via, 'customer'));

  delete from public.customers where id = cid;
  return jsonb_build_object('deleted', true, 'card_no', c.card_no, 'orders_kept', n_orders);
end $$;
revoke all on function private.delete_customer_core(uuid, text) from public, anon, authenticated, service_role;

-- 2) the customer's own delete (same answers as before)
create or replace function public.member_delete_account(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t uuid; cid uuid; fid uuid; r jsonb;
begin
  if coalesce(p ->> 'token', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('error', 'not_found'); end if;
  t := (p ->> 'token')::uuid;
  select id into cid from public.customers where member_token = t;
  if cid is null then
    select f.customer_id, f.id into cid, fid from public.customer_family f where f.token = t;
    if fid is null then return jsonb_build_object('error', 'not_found'); end if;
    delete from public.customer_family where id = fid;   -- a family member only leaves the card
    return jsonb_build_object('deleted', true, 'left_card', true);
  end if;
  if coalesce(p ->> 'confirm', '') <> 'DELETE' then return jsonb_build_object('error', 'confirm_delete'); end if;
  r := private.delete_customer_core(cid, 'customer');
  if (r ->> 'deleted')::boolean then return jsonb_build_object('deleted', true); end if;
  return r;
end $$;
revoke all on function public.member_delete_account(jsonb) from public, anon, authenticated;
grant execute on function public.member_delete_account(jsonb) to service_role;

-- 3) the back office delete (Owner only, as before)
create or replace function public.staff_delete_customer(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare cid uuid; who record; r jsonb;
begin
  if not (select private.is_owner()) then return jsonb_build_object('error', 'owner_only'); end if;
  begin cid := nullif(p ->> 'id', '')::uuid; exception when others then cid := null; end;
  if cid is null then return jsonb_build_object('error', 'not_found'); end if;
  if upper(btrim(coalesce(p ->> 'confirm', ''))) <> 'DELETE' then return jsonb_build_object('error', 'confirm_delete'); end if;
  select a.user_id, coalesce(nullif(a.name, ''), a.email) as nm, a.role into who from public.admins a where a.user_id = (select auth.uid());

  -- run the steps as the system, so the Activity log keeps one line below instead of a copy of the customer's
  -- details on every order, and so voided orders (locked to staff) can still be cleared of the name and number
  perform set_config('request.jwt.claims', '', true);
  r := private.delete_customer_core(cid, 'back office');
  if (r ->> 'deleted')::boolean then
    insert into public.activity_log (actor_id, actor_name, actor_role, action, area, thing, table_name, record_id, record_label, via)
    values (who.user_id, who.nm, who.role, 'deleted', 'Customers & points', 'customer', 'customers', cid::text,
            left('Card ' || coalesce(r ->> 'card_no', '?') || ' · ' || (r ->> 'orders_kept') || ' orders kept as Deleted customer', 200), 'Back office');
  end if;
  return r;
end $$;
revoke all on function public.staff_delete_customer(jsonb) from public, anon;
grant execute on function public.staff_delete_customer(jsonb) to authenticated;

-- 4) no more direct deletes of a customer row from the back office (they skipped the steps above)
drop policy if exists "owner delete customers" on public.customers;
