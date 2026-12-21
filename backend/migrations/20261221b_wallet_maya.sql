-- TBB Wallet top-ups through Maya Checkout (Dec 21 2026). HitPay stays off; top-ups it made before keep working the old way.
-- Runs after 20261221_wallet_phase1.sql. Safe to run twice. Moves no money and changes no balance.
alter table public.wallet_topups
  add column if not exists gateway text not null default 'hitpay',
  add column if not exists maya_checkout_id text,
  add column if not exists maya_payment_id text;
alter table public.wallet_topups drop constraint if exists wallet_topups_gateway_check;
alter table public.wallet_topups add constraint wallet_topups_gateway_check check (gateway in ('hitpay', 'maya'));
create index if not exists wallet_topups_ref_idx on public.wallet_topups (ref);

-- Small text edits to the two wallet functions from 20261221_wallet_phase1.sql, so the full functions are not repeated here.
-- Each edit must find its exact old text, or the whole migration stops and nothing changes.
create or replace function private.wallet_patch(fn regprocedure, edits text[][]) returns void language plpgsql set search_path = '' as $$
declare d text := pg_get_functiondef(fn); i int;
begin
  for i in 1 .. coalesce(array_length(edits, 1), 0) loop
    if position(edits[i][2] in d) > 0 then continue; end if;               -- already done (second run)
    if position(edits[i][1] in d) = 0 then raise exception 'wallet_patch: text % not found in %', i, fn; end if;
    d := replace(d, edits[i][1], edits[i][2]);
  end loop;
  execute d;
end $$;
revoke all on function private.wallet_patch(regprocedure, text[][]) from public, anon, authenticated;

select private.wallet_patch('public.wallet_api(jsonb)'::regprocedure, array[
  -- topup_link: remember which provider and its checkout id
  [$o$update public.wallet_topups set hitpay_request_id = p->>'request_id' where id = (p->>'id')::uuid and hitpay_request_id is null;$o$,
   $n$update public.wallet_topups set gateway = case when p->>'gateway' = 'maya' then 'maya' else gateway end,
      maya_checkout_id = case when p->>'gateway' = 'maya' then coalesce(maya_checkout_id, nullif(p->>'checkout_id', '')) else maya_checkout_id end,
      hitpay_request_id = case when p->>'gateway' = 'maya' then hitpay_request_id else coalesce(hitpay_request_id, p->>'request_id') end
      where id = (p->>'id')::uuid and status = 'pending';$n$],
  -- held top-up: name the provider that actually received the money, and keep its payment id
  [$o$held_reason = 'HitPay received ₱'$o$,
   $n$maya_payment_id = coalesce(left(p->>'payment_id', 80), maya_payment_id), held_reason = case t.gateway when 'maya' then 'Maya' else 'HitPay' end || ' received ₱'$n$],
  -- paid top-up: keep the provider's payment id
  [$o$update public.wallet_topups set status = 'paid', paid_at = now(), paid_amount = amt, paid_with = left(p->>'paid_with', 20) where id = t.id;$o$,
   $n$update public.wallet_topups set status = 'paid', paid_at = now(), paid_amount = amt, paid_with = left(p->>'paid_with', 20), maya_payment_id = coalesce(left(p->>'payment_id', 80), maya_payment_id) where id = t.id;$n$]
]);

select private.wallet_patch('public.wallet_admin(jsonb)'::regprocedure, array[
  [$o$' HitPay received)'$o$, $n$' ' || case t.gateway when 'maya' then 'Maya' else 'HitPay' end || ' received)'$n$],
  [$o$'paid_with', w.paid_with, 'reason', w.held_reason$o$, $n$'paid_with', w.paid_with, 'gateway', w.gateway, 'reason', w.held_reason$n$],
  [$o$'hitpay_request_id', w.hitpay_request_id, 'created_at'$o$, $n$'hitpay_request_id', w.hitpay_request_id, 'gateway', w.gateway, 'maya_checkout_id', w.maya_checkout_id, 'created_at'$n$]
]);
