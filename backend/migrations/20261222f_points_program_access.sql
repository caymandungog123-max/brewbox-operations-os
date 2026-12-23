-- Points program settings (Customers & points → Points program, TBB card levels, family members, SAVE PROGRAM)
-- are owner-only unless the owner gives a team member "Points program" access. Kept as its own switch on the
-- team member (not in perms), so editing their other areas never removes it.
alter table public.admins add column if not exists can_points_program boolean not null default false;

create or replace function private.can_points_program() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()) and a.active
                 and (a.role = 'owner' or a.can_points_program))
$$;
revoke all on function private.can_points_program() from public, anon;
grant execute on function private.can_points_program() to authenticated;

drop policy if exists "staff update loyalty settings" on public.loyalty_settings;
create policy "points program access updates loyalty settings" on public.loyalty_settings for update to authenticated
  using ((select private.can_points_program())) with check ((select private.can_points_program()));

-- Owner only: who has the access, and switch it on or off.
create or replace function public.points_access_list() returns table (user_id uuid, can_points_program boolean)
language sql stable security definer set search_path = '' as $$
  select a.user_id, a.can_points_program from public.admins a where (select private.is_owner()) and a.role <> 'rider'
$$;
create or replace function public.points_access_set(p_user uuid, p_on boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not (select private.is_owner()) then raise exception 'Only the owner can give points program access.'; end if;
  update public.admins set can_points_program = coalesce(p_on, false) where user_id = p_user and role not in ('owner', 'rider');
  if not found then raise exception 'That team member was not found.'; end if;
  return coalesce(p_on, false);
end $$;
revoke all on function public.points_access_list() from public, anon;
revoke all on function public.points_access_set(uuid, boolean) from public, anon;
grant execute on function public.points_access_list() to authenticated;
grant execute on function public.points_access_set(uuid, boolean) to authenticated;
