-- Team accounts with per-person permissions for the back office.
-- Owner keeps full access. Staff get only the areas ticked for them, enforced here in RLS.

alter table public.admins
  add column if not exists name text,
  add column if not exists role text not null default 'owner'
    check (role in ('owner','manager','cashier','marketing','custom')),
  add column if not exists perms text[] not null default '{}'
    check (perms <@ array['orders','backdate','menu','customers','store','exports','payments']::text[]),
  add column if not exists active boolean not null default true,
  add column if not exists created_by uuid references auth.users(id),
  add column if not exists last_seen_at timestamptz;

-- Existing rows are the owner (Cayman). New rows created by the team tool set role/perms explicitly.
update public.admins set role = 'owner' where role is null or role = 'owner';
alter table public.admins alter column role set default 'custom';

-- Any active back-office account
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active)
$$;

create or replace function private.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active and a.role = 'owner')
$$;

create or replace function private.has_perm(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a
                 where a.user_id = (select auth.uid()) and a.active
                   and (a.role = 'owner' or p = any(a.perms)))
$$;

revoke all on function private.is_owner() from public, anon;
revoke all on function private.has_perm(text) from public, anon;
grant execute on function private.is_owner() to authenticated;
grant execute on function private.has_perm(text) to authenticated;

-- Staff may only change their own must_change_password / last_seen flags; never role, perms or active.
create or replace function private.admins_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('postgres','service_role','supabase_admin') then return new; end if;
  if new.role is distinct from old.role or new.perms is distinct from old.perms
     or new.active is distinct from old.active or new.email is distinct from old.email
     or new.user_id is distinct from old.user_id or new.created_by is distinct from old.created_by then
    raise exception 'Only the owner can change team access.';
  end if;
  return new;
end $$;
drop trigger if exists admins_guard on public.admins;
create trigger admins_guard before update on public.admins for each row execute function private.admins_guard();

-- ORDERS
drop policy if exists "admins read orders" on public.orders;
create policy "staff read orders" on public.orders for select to authenticated
  using ((select private.has_perm('orders')) or (select private.has_perm('customers')) or (select private.has_perm('exports')) or (select private.has_perm('backdate')));
drop policy if exists "admins update orders" on public.orders;
create policy "staff update orders" on public.orders for update to authenticated
  using ((select private.has_perm('orders'))) with check ((select private.has_perm('orders')));
drop policy if exists "admins add past orders" on public.orders;
create policy "staff add past orders" on public.orders for insert to authenticated
  with check ((select private.has_perm('backdate')) and entry_source = 'backdated' and payment_status = 'paid' and created_at <= now() + interval '5 minutes');

-- PRODUCTS (menu stays publicly readable)
drop policy if exists "admins insert products" on public.products;
create policy "staff insert products" on public.products for insert to authenticated with check ((select private.has_perm('menu')));
drop policy if exists "admins update products" on public.products;
create policy "staff update products" on public.products for update to authenticated
  using ((select private.has_perm('menu'))) with check ((select private.has_perm('menu')));
drop policy if exists "admins delete products" on public.products;
create policy "staff delete products" on public.products for delete to authenticated using ((select private.has_perm('menu')));

-- CUSTOMERS, POINTS, VISITS, LOYALTY RULES
drop policy if exists "admins read customers" on public.customers;
create policy "staff read customers" on public.customers for select to authenticated
  using ((select private.has_perm('customers')) or (select private.has_perm('exports')));
drop policy if exists "admins update customers" on public.customers;
create policy "staff update customers" on public.customers for update to authenticated
  using ((select private.has_perm('customers'))) with check ((select private.has_perm('customers')));
drop policy if exists "admins delete customers" on public.customers;
create policy "owner delete customers" on public.customers for delete to authenticated using ((select private.is_owner()));

drop policy if exists "admins read ledger" on public.points_ledger;
create policy "staff read ledger" on public.points_ledger for select to authenticated
  using ((select private.has_perm('customers')) or (select private.has_perm('exports')));
drop policy if exists "admins add ledger" on public.points_ledger;
create policy "staff add ledger" on public.points_ledger for insert to authenticated with check ((select private.has_perm('customers')));

drop policy if exists "admins read visits" on public.store_visits;
create policy "staff read visits" on public.store_visits for select to authenticated
  using ((select private.has_perm('customers')) or (select private.has_perm('exports')));
drop policy if exists "admins add visits" on public.store_visits;
create policy "staff add visits" on public.store_visits for insert to authenticated with check ((select private.has_perm('customers')));

drop policy if exists "admins update loyalty settings" on public.loyalty_settings;
create policy "staff update loyalty settings" on public.loyalty_settings for update to authenticated
  using ((select private.has_perm('customers'))) with check ((select private.has_perm('customers')));

-- STORE SETTINGS (stay publicly readable)
drop policy if exists "admins update settings" on public.store_settings;
create policy "staff update settings" on public.store_settings for update to authenticated
  using ((select private.has_perm('store'))) with check ((select private.has_perm('store')));

-- ADMINS: everyone reads own row; owner reads the whole team. Writes to other rows go through admin-api (service role).
drop policy if exists "owner reads team" on public.admins;
create policy "owner reads team" on public.admins for select to authenticated using ((select private.is_owner()));

-- Customer-app tables (family, passkeys, sign-in codes, help requests, tier log) follow the Customers & points permission.
do $$
declare r record; q text; w text;
begin
  for r in select c.relname, p.polname, p.polcmd, pg_get_expr(p.polqual,p.polrelid) qual, pg_get_expr(p.polwithcheck,p.polrelid) chk
           from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
           where n.nspname='public' and c.relname in ('customer_family','member_passkeys','signin_codes','support_requests','tier_log')
             and (pg_get_expr(p.polqual,p.polrelid) ilike '%is_admin%' or pg_get_expr(p.polwithcheck,p.polrelid) ilike '%is_admin%')
  loop
    q := replace(coalesce(r.qual,''), 'private.is_admin()', 'private.has_perm(''customers''::text)');
    w := replace(coalesce(r.chk,''), 'private.is_admin()', 'private.has_perm(''customers''::text)');
    if r.qual is not null then execute format('alter policy %I on public.%I using (%s)', r.polname, r.relname, q); end if;
    if r.chk is not null then execute format('alter policy %I on public.%I with check (%s)', r.polname, r.relname, w); end if;
  end loop;
  if exists (select 1 from pg_proc where proname='admin_signin_code' and pronamespace='public'::regnamespace) then
    execute replace(pg_get_functiondef('public.admin_signin_code(uuid)'::regprocedure), 'private.is_admin()', 'private.has_perm(''customers'')');
  end if;
end $$;
