-- Extra stand-ins for the void / receipt settings test (on top of stub_activity.sql).
create function private.has_perm(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and (a.role = 'owner' or p = any(a.perms))) $$;
grant execute on function private.has_perm(text), private.is_owner() to authenticated;
alter table public.orders add column payment_status text default 'paid', add column notes text, add column created_at timestamptz default now();
update public.admins set perms = '{orders}' where role = 'cashier';
insert into public.admins (user_id, email, name, role, perms) values ('00000000-0000-0000-0000-000000000004', 'mgr@x', 'Rhoyd', 'manager', '{orders,void}');
insert into public.orders (id, ref, total) values ('10000000-0000-0000-0000-000000000001', 'TBB-1', 150), ('10000000-0000-0000-0000-000000000002', 'TBB-2', 90);
