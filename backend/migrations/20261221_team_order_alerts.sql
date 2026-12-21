-- Loud new-order alerts on every staff phone (owner + anyone with the Orders permission), even with the back office closed.
-- A web order rings the team once: right away for cash / QR / pay-at-counter, or the moment an online payment turns PAID.
alter table public.push_subscriptions add column if not exists staff_id uuid;
create index if not exists push_subscriptions_staff_idx on public.push_subscriptions (staff_id) where staff_id is not null;
alter table public.orders add column if not exists team_notified_at timestamptz;

create or replace function private.notify_team() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.team_notified_at is null
     and coalesce(new.entry_source, 'web') = 'web'
     and new.status not in ('cancelled', 'completed')
     and new.payment_status in ('paid', 'pay_at_counter')
     and (tg_op = 'INSERT' or old.payment_status is distinct from new.payment_status) then
    perform net.http_post(url := 'https://ebvwhzchflwdrkgwshsl.supabase.co/functions/v1/team-notify',
      body := jsonb_build_object('order_id', new.id), headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 8000);
  end if;
  return null;
exception when others then return null; -- an alert never blocks an order
end $$;

drop trigger if exists orders_notify_team on public.orders;
create trigger orders_notify_team after insert or update of payment_status on public.orders
  for each row execute function private.notify_team();
