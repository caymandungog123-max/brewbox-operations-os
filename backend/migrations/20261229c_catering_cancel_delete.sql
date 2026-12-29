-- Catering, 29 Dec 2026 (owner): customers can cancel with a reason until a payment is confirmed; after that the booking is locked
-- (down payment non-refundable, non-cancellable, non-convertible); the Owner can delete archived inquiries that hold no money.
alter table public.catering_inquiries add column if not exists cancel_reason text check (char_length(cancel_reason) <= 80), add column if not exists cancel_note text check (char_length(cancel_note) <= 500),
  add column if not exists cancelled_by text check (cancelled_by in ('customer', 'team')), add column if not exists cancelled_at timestamptz, add column if not exists policy_ok_at timestamptz;

create or replace function private.catering_status_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('tbb.catering_sys', true), '') <> '1' then
    new.cancel_reason := old.cancel_reason; new.cancel_note := old.cancel_note; new.cancelled_by := old.cancelled_by; new.cancelled_at := old.cancelled_at; new.policy_ok_at := old.policy_ok_at;
    if new.status is distinct from old.status and new.status in ('cancelled', 'declined') then
      if old.paid_total > 0 and current_user = 'authenticated' and not private.is_owner() then raise exception 'This event has a confirmed payment, so only the Owner can cancel or decline it' using errcode = '42501'; end if;
      new.cancelled_by := 'team'; new.cancelled_at := now(); new.cancel_reason := null; new.cancel_note := null;
    end if;
  end if;
  return new;
end $$;
create or replace trigger catering_status_guard before update on public.catering_inquiries for each row execute function private.catering_status_guard();

create or replace function private.catering_can_cancel(c public.catering_inquiries) returns text language sql stable security definer set search_path = '' as $$
  select case when c.status in ('cancelled', 'declined', 'completed') then 'closed' when c.paid_total > 0 then 'paid'
    when exists (select 1 from public.catering_payments y where y.inquiry_id = c.id and y.status = 'to_confirm') then 'checking'
    when c.event_date < (now() at time zone 'Asia/Manila')::date then 'closed' else 'ok' end $$;
-- Called from the event page with its private link (ref + token): agree to the down payment policy, or cancel with a reason
create or replace function public.catering_customer(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.catering_inquiries; r text := left(btrim(regexp_replace(coalesce(p->>'reason', ''), '\s+', ' ', 'g')), 80); why text; n text := nullif(left(btrim(regexp_replace(coalesce(p->>'note', ''), '\s+', ' ', 'g')), 500), ''); ok text;
begin
  if coalesce(p->>'token', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return jsonb_build_object('error', 'not_found'); end if;
  select * into c from public.catering_inquiries where ref = upper(p->>'ref') and access_token = (p->>'token')::uuid for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if p->>'action' = 'agree' then
    perform set_config('tbb.catering_sys', '1', true); update public.catering_inquiries set policy_ok_at = coalesce(policy_ok_at, now()) where id = c.id; perform set_config('tbb.catering_sys', '', true);
    return jsonb_build_object('ok', true);
  elsif p->>'action' = 'cancel' then
    ok := private.catering_can_cancel(c); if ok <> 'ok' then return jsonb_build_object('error', ok); end if;
    if char_length(r) < 3 or (r = 'Other reason' and char_length(coalesce(n, '')) < 3) then return jsonb_build_object('error', 'reason'); end if;
    why := case when r = 'Other reason' then n else r || coalesce(': ' || n, '') end;
    perform set_config('tbb.catering_sys', '1', true);
    update public.catering_payments set status = 'cancelled' where inquiry_id = c.id and method = 'hitpay' and status = 'pending';
    perform set_config('tbb.catering_sys', '1', true);
    update public.catering_inquiries set status = 'cancelled', cancel_reason = r, cancel_note = n, cancelled_by = 'customer', cancelled_at = now() where id = c.id;
    perform set_config('tbb.catering_sys', '', true);
    insert into public.catering_messages (inquiry_id, sender, body) values (c.id, 'system', '❌ Cancelled by the customer. Reason: ' || why || case when why ~ '[.!?]$' then '' else '.' end);
    perform private.catering_alert(c.id, '❌ Catering cancelled: ' || c.name, c.event_type || ' · ' || to_char(c.event_date, 'Mon FMDD') || ' · ' || why, 'neworder-' || c.ref);
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('error', 'unknown');
end $$;

-- Delete for good: Owner only, archived only, and never when money was paid or is being checked
create or replace function public.catering_delete(p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.catering_inquiries; files jsonb;
begin
  if not private.is_owner() then raise exception 'Only the Owner can delete a catering inquiry' using errcode = '42501'; end if;
  select * into c from public.catering_inquiries where id = p_id for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if c.archived_at is null then return jsonb_build_object('error', 'not_archived'); end if;
  if c.paid_total > 0 or exists (select 1 from public.catering_payments where inquiry_id = p_id and (status = 'to_confirm' or (status = 'paid' and not is_test))) then return jsonb_build_object('error', 'has_money'); end if;
  select coalesce(jsonb_agg(receipt_path), '[]'::jsonb) into files from public.catering_payments where inquiry_id = p_id and receipt_path is not null;
  delete from public.catering_payments where inquiry_id = p_id;
  delete from public.catering_inquiries where id = p_id;
  return jsonb_build_object('ok', true, 'files', files);
end $$;
create policy "owner deletes catering receipts" on storage.objects for delete to authenticated using (bucket_id = 'receipts' and name like 'catering/%' and (select private.is_owner()));

do $m$
declare f text := pg_get_functiondef('public.catering_api(jsonb)'::regprocedure); a text := '''slot'', ci.slot_state,';
begin
  if (length(f) - length(replace(f, a, ''))) / length(a) <> 1 then raise exception 'catering_api edit not found once'; end if;
  execute replace(f, a, a || ' ''can_cancel'', private.catering_can_cancel(ci), ''cancel_reason'', ci.cancel_reason, ''cancelled_by'', ci.cancelled_by, ''policy_ok'', ci.policy_ok_at is not null,');
end $m$;
revoke all on function private.catering_status_guard(), private.catering_can_cancel(public.catering_inquiries), public.catering_customer(jsonb), public.catering_delete(uuid) from public, anon, authenticated;
grant execute on function public.catering_customer(jsonb) to anon, authenticated, service_role;
grant execute on function public.catering_delete(uuid) to authenticated;
