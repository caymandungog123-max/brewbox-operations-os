-- Purchasing team and delegation (purchasing page → TEAM).
--   * New team area "purchase_team": the Owner can let one person (e.g. the Operations Manager) add purchasers and
--     switch Buy / Approve for the purchasing team. Only the Owner gives or takes "purchase_team" itself.
--   * Owner-step delegation (purchase_delegates): while the Owner is away, the Owner can let one approver also give the
--     Owner's approval (requests above the limit or over the month's budget) until a set date (at most 60 days ahead).
--     A delegate never approves their own request, and the Owner can end it any time.
--   * Nothing changes for anyone until the Owner sets it: no one has "purchase_team" and the delegate list starts empty.
-- Safe to run twice.

-- ---------- new team area ----------
alter table public.admins drop constraint if exists admins_perms_check;
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.admins'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%perms <@%' loop
    execute format('alter table public.admins drop constraint %I', c);
  end loop;
end $$;
alter table public.admins add constraint admins_perms_check check (perms <@ array['orders','backdate','menu','customers','store','exports','payments',
  'deliver','purchasing','purchase_approve','sms','insights','data_feeds','support','void','purchase_team']::text[]);

create or replace function private.can_lead_buying() returns boolean
language sql stable security definer set search_path = '' as $$ select private.has_perm('purchase_team') $$;
revoke all on function private.can_lead_buying() from public, anon;
grant execute on function private.can_lead_buying() to authenticated;

-- The team lead also sees the purchasing page (requests, budgets, suppliers, items), read only unless also Buy / Approve.
create or replace function private.sees_buying() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_perm('purchasing') or private.has_perm('purchase_approve') or private.has_perm('exports') or private.has_perm('purchase_team') $$;

-- ---------- owner-step delegation ----------
create table if not exists public.purchase_delegates (
  user_id uuid primary key references public.admins (user_id) on delete cascade,
  until date not null,
  note text check (note is null or char_length(note) <= 200),
  set_by uuid default auth.uid(),
  set_at timestamptz not null default now());
alter table public.purchase_delegates enable row level security;
revoke all on public.purchase_delegates from anon;
drop policy if exists "buying staff read" on public.purchase_delegates;
create policy "buying staff read" on public.purchase_delegates for select to authenticated using ((select private.sees_buying()));
drop policy if exists "owner edits" on public.purchase_delegates;
create policy "owner edits" on public.purchase_delegates for all to authenticated using ((select private.is_owner())) with check ((select private.is_owner()));

-- True while the signed-in person may give the Owner's approval: still active, still an approver, and the date has not passed (Manila).
create or replace function private.acts_for_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.purchase_delegates d join public.admins a on a.user_id = d.user_id
                 where d.user_id = (select auth.uid()) and a.active and 'purchase_approve' = any (a.perms)
                   and d.until >= (now() at time zone 'Asia/Manila')::date) $$;
revoke all on function private.acts_for_owner() from public, anon;
grant execute on function private.acts_for_owner() to authenticated;

-- The Owner sets or ends a delegation. p_until null ends it.
create or replace function public.purchase_delegate_set(p_user uuid, p_until date, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.admins; today date := (now() at time zone 'Asia/Manila')::date;
begin
  if not private.is_owner() then raise exception 'Only the Owner can hand over the Owner''s approval.'; end if;
  if p_until is null then
    delete from public.purchase_delegates where user_id = p_user;
    return jsonb_build_object('ok', true, 'ended', true);
  end if;
  select * into a from public.admins where user_id = p_user;
  if not found then raise exception 'That team member no longer exists.'; end if;
  if a.role = 'owner' then raise exception 'The Owner already approves.'; end if;
  if not a.active then raise exception 'Switch this person on first.'; end if;
  if not ('purchase_approve' = any (a.perms)) then raise exception 'Give this person Approve first.'; end if;
  if p_until < today then raise exception 'Pick today or a later date.'; end if;
  if p_until > today + 60 then raise exception 'Pick a date at most 60 days from today.'; end if;
  insert into public.purchase_delegates (user_id, until, note) values (p_user, p_until, nullif(btrim(p_note), ''))
  on conflict (user_id) do update set until = excluded.until, note = excluded.note, set_by = auth.uid(), set_at = now();
  return jsonb_build_object('ok', true, 'until', p_until);
end $$;
revoke all on function public.purchase_delegate_set(uuid, date, text) from public, anon;
grant execute on function public.purchase_delegate_set(uuid, date, text) to authenticated, service_role;

-- ---------- approve / reject: the delegate may give the Owner's step ----------
-- Same rules as before for everyone else. A delegate (acts_for_owner) can approve a request that waits for the Owner,
-- or approve in one go a request that would go to the Owner, but never their own request, and never with the Owner's
-- self-approval exception.
create or replace function public.purchase_request_decide(p_id uuid, p_approve boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.purchase_requests; lim numeric; owner boolean := private.is_owner(); deleg boolean := false; acting boolean; needs_owner boolean;
begin
  if not owner then deleg := private.acts_for_owner(); end if;
  acting := owner or deleg;
  if not (owner or private.can_approve_buy()) then raise exception 'forbidden'; end if;
  select * into r from public.purchase_requests where id = p_id for update;
  if not found then raise exception 'That request no longer exists.'; end if;
  if r.status not in ('submitted', 'needs_owner') then raise exception 'This request is not waiting for approval.'; end if;
  if r.status = 'needs_owner' and not acting then raise exception 'This one waits for the Owner.'; end if;
  if r.requested_by = (select auth.uid()) and not owner then raise exception 'You can''t approve your own request.'; end if;
  if not p_approve then
    if nullif(btrim(p_note), '') is null then raise exception 'Say why, so the purchaser knows what to change.'; end if;
    update public.purchase_requests set status = 'rejected', decided_note = btrim(p_note), updated_at = now(),
      manager_by = case when r.status = 'submitted' and not acting then (select auth.uid()) else manager_by end,
      manager_at = case when r.status = 'submitted' and not acting then now() else manager_at end,
      owner_by = case when acting then (select auth.uid()) else owner_by end, owner_at = case when acting then now() else owner_at end
    where id = r.id;
    perform private.pr_log(r.id, case when deleg then 'rejected for the owner' else 'rejected' end, btrim(p_note));
    return private.pr_json(r.id);
  end if;
  select owner_approval_over into lim from public.purchase_settings where id = 1;
  needs_owner := r.total > lim or r.over_budget;
  if acting then
    update public.purchase_requests set status = 'approved', owner_by = (select auth.uid()), owner_at = now(),
      manager_by = case when deleg and r.status = 'submitted' then (select auth.uid()) else manager_by end,
      manager_at = case when deleg and r.status = 'submitted' then now() else manager_at end,
      decided_note = nullif(btrim(p_note), ''), updated_at = now() where id = r.id;
    perform private.pr_log(r.id, case when deleg then 'approved for the owner (delegated)' else 'approved by owner' end, nullif(btrim(p_note), ''));
  else
    update public.purchase_requests set status = case when needs_owner then 'needs_owner' else 'approved' end,
      manager_by = (select auth.uid()), manager_at = now(), decided_note = nullif(btrim(p_note), ''), updated_at = now() where id = r.id;
    perform private.pr_log(r.id, case when needs_owner then 'approved by manager, waits for owner' else 'approved' end,
      case when needs_owner then concat_ws('; ', case when r.total > lim then 'over ₱' || to_char(lim, 'FM999,999,990') end,
                                                 case when r.over_budget then 'over the monthly budget' end) end);
  end if;
  return private.pr_json(r.id);
end $$;
revoke all on function public.purchase_request_decide(uuid, boolean, text) from public, anon;
grant execute on function public.purchase_request_decide(uuid, boolean, text) to authenticated, service_role;

-- Activity log (if the activity log migration is in)
do $$ begin
  if to_regprocedure('private.audit_row()') is not null then
    drop trigger if exists tbb_activity on public.purchase_delegates;
    create trigger tbb_activity after insert or update or delete on public.purchase_delegates for each row execute function private.audit_row();
  end if;
end $$;
