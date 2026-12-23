-- Voids: only the Owner voids. A voided order is frozen. Un-voiding needs the Owner's own password (checked here, never on the screen).
-- A voided or store-cancelled order also closes for the customer and the riders at once.
alter table public.orders add column if not exists closed_notified_at timestamptz;

create table if not exists private.unvoid_attempts (id bigint generated always as identity primary key, user_id uuid not null, at timestamptz not null default now(), ok boolean not null);
revoke all on private.unvoid_attempts from public, anon, authenticated;

create or replace function private.orders_void_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  c jsonb; svc boolean; nm text;
  ign constant text[] := array['updated_at', 'ready_seen_at', 'rider_notified_at', 'pool_notified_at', 'recheck_at', 'archived_at', 'archived_by', 'closed_notified_at'];
begin
  begin c := nullif(current_setting('request.jwt.claims', true), '')::jsonb; exception when others then c := null; end;
  svc := c is null or coalesce(c->>'role', '') = 'service_role';
  if new.voided_at is distinct from old.voided_at or new.void_reason is distinct from old.void_reason
     or new.voided_by is distinct from old.voided_by or new.voided_by_name is distinct from old.voided_by_name then
    if not svc and not (select private.is_owner()) then
      raise exception 'Only the Owner can void or un-void a transaction.' using errcode = '42501';
    end if;
    if new.voided_at is not null then
      if old.voided_at is not null then raise exception 'This transaction is already voided.' using errcode = '22023'; end if;
      if length(btrim(coalesce(new.void_reason, ''))) < 3 then raise exception 'Write the reason for the void (at least 3 letters).' using errcode = '22023'; end if;
      new.voided_at := now();
      new.void_reason := left(btrim(new.void_reason), 300);
      if not svc then
        new.voided_by := (select auth.uid());
        select coalesce(nullif(a.name, ''), a.email) into nm from public.admins a where a.user_id = new.voided_by;
        new.voided_by_name := nm;
      end if;
    else
      if c is not null and coalesce(current_setting('tbb.unvoid', true), '') <> old.id::text then
        raise exception 'Un-voiding needs the Owner''s password.' using errcode = '42501';
      end if;
      new.voided_by := null; new.voided_by_name := null; new.void_reason := null; new.closed_notified_at := null;
    end if;
  elsif old.voided_at is not null then
    if new.rider_id is not null and new.rider_id is distinct from old.rider_id then raise exception 'This transaction is voided.' using errcode = '42501'; end if;
    if not svc and (to_jsonb(new) - ign) is distinct from (to_jsonb(old) - ign) then
      raise exception 'This transaction is voided and locked. Un-void it first (Owner''s password).' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create or replace function public.unvoid_order(p_order uuid, p_password text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); h text; o public.orders;
begin
  if uid is null or not private.is_owner() then return jsonb_build_object('error', 'Only the Owner can un-void a transaction.'); end if;
  perform pg_advisory_xact_lock(hashtext('unvoid' || uid::text));
  if (select count(*) from private.unvoid_attempts where user_id = uid and not ok and at > now() - interval '15 minutes') >= 5 then
    return jsonb_build_object('error', 'Too many wrong passwords. Try again in 15 minutes.');
  end if;
  select encrypted_password into h from auth.users where id = uid;
  if coalesce(h, '') = '' or length(coalesce(p_password, '')) not between 1 and 72 or extensions.crypt(p_password, h) <> h then
    insert into private.unvoid_attempts (user_id, ok) values (uid, false);
    return jsonb_build_object('error', 'Wrong password. Use the password you sign in with here.');
  end if;
  insert into private.unvoid_attempts (user_id, ok) values (uid, true);
  perform set_config('tbb.unvoid', p_order::text, true);
  update public.orders set voided_at = null where id = p_order and voided_at is not null returning * into o;
  perform set_config('tbb.unvoid', '', true);
  if o.id is null then return jsonb_build_object('error', 'This order isn''t voided.'); end if;
  return jsonb_build_object('order', to_jsonb(o));
end $$;
revoke all on function public.unvoid_order(uuid, text) from public, anon;
grant execute on function public.unvoid_order(uuid, text) to authenticated;

create or replace function private.dispatch_ready(o public.orders) returns boolean language sql immutable set search_path = '' as $$
  select o.order_type = 'delivery' and o.status in ('new','preparing','ready') and o.archived_at is null and o.voided_at is null
     and o.delivered_at is null and o.payment_status in ('paid','pay_at_counter') and o.offline_rider_id is null
$$;

-- an open order was voided or cancelled: stop the riders' phones and tell the customer (once)
create or replace function private.order_closed_trg() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.closed_notified_at is null and old.status in ('new', 'preparing', 'ready') and old.voided_at is null
     and ((new.voided_at is not null) or (new.status = 'cancelled')) then
    begin
      perform net.http_post(url := 'https://ebvwhzchflwdrkgwshsl.supabase.co/functions/v1/dispatch-notify',
        body := jsonb_build_object('order_id', new.id, 'closed', true), headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 8000);
    exception when others then null;
    end;
  end if;
  return null;
end $$;
drop trigger if exists z_order_closed on public.orders;
create trigger z_order_closed after update of status, voided_at on public.orders for each row execute function private.order_closed_trg();
revoke all on function private.order_closed_trg() from public, anon, authenticated;
