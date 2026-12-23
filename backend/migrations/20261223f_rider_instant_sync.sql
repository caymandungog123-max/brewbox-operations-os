-- Instant sync: the moment a delivery is taken (or opens), every signed-in rider's screen is told. Only the order number is sent.
create or replace function private.is_active_rider() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()) and role = 'rider' and active and blocked_at is null)
$$;
revoke all on function private.is_active_rider() from public, anon;
grant execute on function private.is_active_rider() to authenticated;

create policy "active riders hear the delivery pool" on realtime.messages for select to authenticated
  using ((select realtime.topic()) = 'riders-pool' and realtime.messages.extension = 'broadcast' and (select private.is_active_rider()));

create or replace function private.pool_sync_trg() returns trigger language plpgsql security definer set search_path = '' as $$
declare was boolean := false; now_open boolean;
begin
  if new.order_type <> 'delivery' then return null; end if;
  if tg_op = 'UPDATE' then was := old.rider_id is null and private.dispatch_ready(old); end if;
  now_open := new.rider_id is null and private.dispatch_ready(new);
  if was is distinct from now_open then
    begin
      perform realtime.send(jsonb_build_object('ref', new.ref), case when now_open then 'open' else 'taken' end, 'riders-pool', true);
    exception when others then null; -- an alert problem must never stop an order
    end;
  end if;
  return null;
end $$;
revoke all on function private.pool_sync_trg() from public, anon, authenticated;
create or replace trigger z_pool_sync after insert or update on public.orders for each row execute function private.pool_sync_trg();
