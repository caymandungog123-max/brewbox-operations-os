-- Minimal stand-in for the live schema, for the scheduled-maintenance checks (test/run_maintenance.sh). Live shapes copied Dec 30 2026 (read-only).
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create schema if not exists auth; create schema if not exists private;
grant usage on schema public, private, auth to anon, authenticated, service_role;
-- the test sets test.perm to 'store' for staff with the Store settings area, '' for anyone else
create or replace function private.has_perm(p text) returns boolean language sql stable as $$ select coalesce(current_setting('test.perm', true), '') = p $$;
grant execute on function private.has_perm(text) to authenticated;
create table public.store_settings (id int primary key, ordering_open boolean not null default true, maintenance boolean not null default false,
  maintenance_msg text, maintenance_until timestamptz, maintenance_at timestamptz, announcement text);
insert into public.store_settings (id) values (1);
-- the live trigger before this change
create or replace function private.store_maintenance() returns trigger language plpgsql set search_path to '' as $f$
begin
  if new.maintenance then
    new.ordering_open := false;
    if not coalesce(old.maintenance, false) then new.maintenance_at := now(); end if;
  elsif coalesce(old.maintenance, false) then
    new.ordering_open := true;
    new.maintenance_until := null;
  end if;
  return new;
end $f$;
create trigger store_maintenance before update on public.store_settings for each row execute function private.store_maintenance();
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
