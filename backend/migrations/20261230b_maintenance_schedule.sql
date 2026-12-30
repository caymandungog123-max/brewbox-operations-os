-- Scheduled maintenance (Dec 30 2026).
-- The team sets each maintenance as a time window (start + end, Manila time in the back office) with a title, a plain list of what is
-- being updated, and progress notes. Customers read the windows (never cancelled ones) and see the real schedule and status.
-- While a window that pauses orders is running, store_settings.maintenance is ON (the existing trigger then turns ordering off);
-- when it ends (its end time, or "Finish now"), maintenance goes OFF and ordering goes back to what it was before.
-- A minute job keeps this exact; place-order also asks at checkout, so an order can't slip in at the start.
-- Safe to run twice.

create table if not exists public.maintenance_windows (
  id           bigint generated always as identity primary key,
  title        text not null,
  details      text,                                    -- what is being updated, one item per line
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  pause_orders boolean not null default true,           -- false = notice only, ordering stays open
  status       text not null default 'scheduled' check (status in ('scheduled', 'cancelled')),
  finished_at  timestamptz,                             -- set by "Finish now" (or when it was cut short)
  progress     jsonb not null default '[]'::jsonb,       -- [{ "at": timestamptz, "text": "..." }] progress notes customers see
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists maintenance_windows_time on public.maintenance_windows (starts_at, ends_at);

alter table public.store_settings add column if not exists maintenance_window_id bigint;
alter table public.store_settings add column if not exists maintenance_prev_open boolean;

-- checks on every save: clear wording, end after start, at most 3 days, no two windows at the same time, tidy progress notes
create or replace function private.maintenance_window_check() returns trigger
language plpgsql set search_path = '' as $$
declare p jsonb := '[]'::jsonb; e jsonb; t text;
begin
  new.title := btrim(regexp_replace(coalesce(new.title, ''), '[[:cntrl:]]', ' ', 'g'));
  if length(new.title) < 3 then raise exception 'Write a short title of what you are updating (at least 3 letters).' using errcode = '22023'; end if;
  new.title := left(new.title, 80);
  new.details := nullif(left(btrim(coalesce(new.details, '')), 1500), '');
  if new.ends_at <= new.starts_at then raise exception 'The end time must be after the start time.' using errcode = '22023'; end if;
  if new.ends_at - new.starts_at > interval '3 days' then raise exception 'One maintenance can run 3 days at most. Split it into two.' using errcode = '22023'; end if;
  if tg_op = 'INSERT' then
    new.status := coalesce(new.status, 'scheduled'); new.finished_at := null;
    if new.ends_at <= now() then raise exception 'That time has already passed. Pick an end time in the future.' using errcode = '22023'; end if;
  else
    -- a finished or cancelled window is the record of what happened: its times stay as they were
    if (old.finished_at is not null or old.status = 'cancelled')
       and (new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at or new.pause_orders is distinct from old.pause_orders) then
      raise exception 'This maintenance is already over. Schedule a new one instead.' using errcode = '22023';
    end if;
    if old.finished_at is not null and new.finished_at is null then raise exception 'A finished maintenance can''t be reopened. Schedule a new one.' using errcode = '22023'; end if;
  end if;
  if new.finished_at is not null then
    if new.finished_at > now() then new.finished_at := now(); end if;
    if new.finished_at < new.starts_at then new.finished_at := new.starts_at; end if;
  end if;
  if new.status = 'scheduled' and exists (
       select 1 from public.maintenance_windows w
       where w.id is distinct from new.id and w.status = 'scheduled'
         and tstzrange(w.starts_at, coalesce(w.finished_at, w.ends_at)) && tstzrange(new.starts_at, coalesce(new.finished_at, new.ends_at))) then
    raise exception 'Another maintenance is already set for that time. Change its time or pick another.' using errcode = '23P01';
  end if;
  if jsonb_typeof(new.progress) <> 'array' then new.progress := '[]'::jsonb; end if;
  for e in select * from jsonb_array_elements(new.progress) loop
    t := btrim(regexp_replace(coalesce(e->>'text', ''), '[[:cntrl:]]', ' ', 'g'));
    if t <> '' then
      p := p || jsonb_build_array(jsonb_build_object('at', coalesce(nullif(e->>'at', ''), now()::text), 'text', left(t, 240)));
    end if;
  end loop;
  if jsonb_array_length(p) > 30 then raise exception 'Up to 30 progress notes per maintenance.' using errcode = '22023'; end if;
  new.progress := p;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists a_maintenance_check on public.maintenance_windows;
create trigger a_maintenance_check before insert or update on public.maintenance_windows
  for each row execute function private.maintenance_window_check();

-- the one place that turns maintenance on and off from the schedule; only touches maintenance that a window started
create or replace function private.maintenance_sync() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w record; s record;
begin
  select id, title, ends_at into w from public.maintenance_windows
   where status = 'scheduled' and pause_orders and starts_at <= now() and coalesce(finished_at, ends_at) > now()
   order by starts_at limit 1;
  select maintenance, maintenance_msg, maintenance_until, maintenance_window_id into s from public.store_settings where id = 1;
  if w.id is not null then
    if not coalesce(s.maintenance, false) or s.maintenance_window_id is distinct from w.id
       or s.maintenance_msg is distinct from w.title or s.maintenance_until is distinct from w.ends_at then
      update public.store_settings set maintenance = true, maintenance_msg = w.title, maintenance_until = w.ends_at, maintenance_window_id = w.id where id = 1;
    end if;
  elsif coalesce(s.maintenance, false) and s.maintenance_window_id is not null then
    update public.store_settings set maintenance = false, maintenance_window_id = null where id = 1;
  end if;
  return jsonb_build_object('maintenance', w.id is not null or (coalesce(s.maintenance, false) and s.maintenance_window_id is null),
                            'window_id', w.id, 'title', w.title, 'ends_at', w.ends_at);
end $$;
revoke all on function private.maintenance_sync() from public, anon, authenticated;

-- for place-order (service role only): bring the switch up to the minute, then answer
create or replace function public.maintenance_now() returns jsonb
language sql security definer set search_path = '' as $$ select private.maintenance_sync() $$;
revoke all on function public.maintenance_now() from public, anon, authenticated;
grant execute on function public.maintenance_now() to service_role;

create or replace function private.maintenance_window_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform private.maintenance_sync(); return null; end $$;
drop trigger if exists z_maintenance_sync on public.maintenance_windows;
create trigger z_maintenance_sync after insert or update or delete on public.maintenance_windows
  for each statement execute function private.maintenance_window_after();

-- ordering goes back to what it was before maintenance (it used to always reopen)
create or replace function private.store_maintenance() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.maintenance then
    if not coalesce(old.maintenance, false) then
      new.maintenance_at := now();
      new.maintenance_prev_open := coalesce(old.ordering_open, true);
    end if;
    new.ordering_open := false;                     -- nobody can place an order while we fix things
  elsif coalesce(old.maintenance, false) then
    new.ordering_open := coalesce(old.maintenance_prev_open, true);   -- back to normal when maintenance ends
    new.maintenance_until := null;
    new.maintenance_window_id := null;
    new.maintenance_prev_open := null;
  end if;
  return new;
end $$;

-- who may see and set it: customers see scheduled windows (not cancelled), up to 14 days after they ended;
-- the Owner and staff with the Store settings area see and manage all
alter table public.maintenance_windows enable row level security;
drop policy if exists "customers see the schedule" on public.maintenance_windows;
create policy "customers see the schedule" on public.maintenance_windows for select to anon, authenticated
  using (status = 'scheduled' and coalesce(finished_at, ends_at) > now() - interval '14 days');
drop policy if exists "staff see all maintenance" on public.maintenance_windows;
create policy "staff see all maintenance" on public.maintenance_windows for select to authenticated
  using ((select private.has_perm('store')));
drop policy if exists "staff add maintenance" on public.maintenance_windows;
create policy "staff add maintenance" on public.maintenance_windows for insert to authenticated
  with check ((select private.has_perm('store')));
drop policy if exists "staff edit maintenance" on public.maintenance_windows;
create policy "staff edit maintenance" on public.maintenance_windows for update to authenticated
  using ((select private.has_perm('store'))) with check ((select private.has_perm('store')));
revoke all on public.maintenance_windows from anon, authenticated;
grant select on public.maintenance_windows to anon, authenticated;
grant insert (title, details, starts_at, ends_at, pause_orders, progress) on public.maintenance_windows to authenticated;
grant update (title, details, starts_at, ends_at, pause_orders, status, finished_at, progress) on public.maintenance_windows to authenticated;
-- no delete: a cancelled window stays as a record (customers no longer see it)

-- the Activity log records who scheduled, changed, finished or cancelled each maintenance
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'audit_row') then
    execute 'drop trigger if exists tbb_activity on public.maintenance_windows';
    execute 'create trigger tbb_activity after insert or update or delete on public.maintenance_windows for each row execute function private.audit_row()';
  end if;
end $$;

-- every minute: start and end on time even when nobody is on the site
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('tbb-maintenance-sync', '* * * * *', 'select private.maintenance_sync()');
  end if;
end $$;
