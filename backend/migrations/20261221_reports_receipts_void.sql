-- Transaction reports, printed store receipts (order slips) and admin-only voids.
-- 1. Orders get a "void" mark (who, when, why). Voiding never refunds money; it only marks the record and takes it out of sales.
--    Only the Owner, or a team member the Owner ticks "Void transactions" for, can void or un-void, and a voided order is
--    locked for everyone else. The database enforces this, so it holds even outside the back office screens.
--    Every void and un-void lands in the Activity log (the orders table already has its tbb_activity trigger).
-- 2. Receipt settings (business name, address, TIN, VAT status, slip title, footer, paper width) for the printed slip.
--    The Owner fills these in; nothing is invented. Staff who work orders can read them so they can print.
-- Safe to run twice.

-- ---------- 1. void mark on orders ----------
alter table public.orders add column if not exists voided_at timestamptz;
alter table public.orders add column if not exists voided_by uuid;
alter table public.orders add column if not exists voided_by_name text;
alter table public.orders add column if not exists void_reason text;

-- New team area "void" (Owner always has it).
alter table public.admins drop constraint if exists admins_perms_check;
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.admins'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%perms <@%' loop
    execute format('alter table public.admins drop constraint %I', c);
  end loop;
end $$;
alter table public.admins add constraint admins_perms_check check (perms <@ array['orders','backdate','menu','customers','store','exports','payments',
  'deliver','purchasing','purchase_approve','sms','insights','data_feeds','support','void']::text[]);

create or replace function private.orders_void_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c jsonb; svc boolean; ok boolean; nm text;
  -- columns that move by themselves (timestamps, pings, read marks) and never count as changing a voided order
  ign constant text[] := array['updated_at', 'ready_seen_at', 'rider_notified_at', 'pool_notified_at', 'recheck_at'];
begin
  begin c := nullif(current_setting('request.jwt.claims', true), '')::jsonb; exception when others then c := null; end;
  -- No signed-in person (the database itself) or the server's own functions (payment callbacks): allowed.
  svc := c is null or coalesce(c->>'role', '') = 'service_role';
  ok := svc or (select private.has_perm('void'));

  if new.voided_at is distinct from old.voided_at or new.void_reason is distinct from old.void_reason
     or new.voided_by is distinct from old.voided_by or new.voided_by_name is distinct from old.voided_by_name then
    if not ok then
      raise exception 'Only the Owner, or a team member allowed to void, can void or un-void a transaction.' using errcode = '42501';
    end if;
    if new.voided_at is not null then
      if old.voided_at is not null then
        raise exception 'This transaction is already voided.' using errcode = '22023';
      end if;
      if length(btrim(coalesce(new.void_reason, ''))) < 3 then
        raise exception 'Write the reason for the void (at least 3 letters).' using errcode = '22023';
      end if;
      new.voided_at := now();
      new.void_reason := left(btrim(new.void_reason), 300);
      if not svc then
        new.voided_by := (select auth.uid());
        select coalesce(nullif(a.name, ''), a.email) into nm from public.admins a where a.user_id = new.voided_by;
        new.voided_by_name := nm;
      end if;
    else
      -- un-void: the Activity log keeps who voided it, when and why
      new.voided_by := null; new.voided_by_name := null; new.void_reason := null;
    end if;
  elsif old.voided_at is not null and not ok then
    if (to_jsonb(new) - ign) is distinct from (to_jsonb(old) - ign) then
      raise exception 'This transaction is voided. Only the Owner, or a team member allowed to void, can change it.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.orders_void_guard() from public, anon, authenticated;

-- "a0_" so it runs before the other before-update triggers on orders.
drop trigger if exists a0_void_guard on public.orders;
create trigger a0_void_guard before update on public.orders for each row execute function private.orders_void_guard();

-- ---------- 2. receipt settings ----------
create table if not exists public.receipt_settings (
  id int primary key default 1 check (id = 1),
  business_name text not null default 'THE BREW BOX COFFEE',
  address text,
  tin text,                                   -- the Owner types it; left empty until then
  vat_mode text not null default 'unset' check (vat_mode in ('unset', 'vat', 'non_vat')),
  slip_title text not null default 'ORDER SLIP',
  slip_note text not null default 'THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE. THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX.',
  footer text default 'Thank you! Salamat!',
  paper_mm int not null default 58 check (paper_mm in (58, 80)),
  show_logo boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.receipt_settings (id, address) values (1, 'Del Pilar Street, Upper Jasaan, Jasaan, Misamis Oriental') on conflict (id) do nothing;

alter table public.receipt_settings enable row level security;
drop policy if exists "staff read receipt settings" on public.receipt_settings;
create policy "staff read receipt settings" on public.receipt_settings for select to authenticated
  using ((select private.has_perm('orders')) or (select private.has_perm('exports')) or (select private.has_perm('backdate')) or (select private.has_perm('void')));
drop policy if exists "owner updates receipt settings" on public.receipt_settings;
create policy "owner updates receipt settings" on public.receipt_settings for update to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));
revoke all on public.receipt_settings from anon;
grant select, update on public.receipt_settings to authenticated;

create or replace function private.receipt_settings_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists receipt_settings_touch on public.receipt_settings;
create trigger receipt_settings_touch before update on public.receipt_settings for each row execute function private.receipt_settings_touch();

-- Changes to receipt settings show in the Activity log too.
do $$ begin
  if to_regprocedure('private.audit_row()') is not null then
    execute 'drop trigger if exists tbb_activity on public.receipt_settings';
    execute 'create trigger tbb_activity after insert or update or delete on public.receipt_settings for each row execute function private.audit_row()';
  end if;
end $$;
