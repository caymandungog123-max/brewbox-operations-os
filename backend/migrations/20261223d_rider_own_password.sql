-- Riders make their own password when they apply. Only a scrambled (bcrypt) copy is kept, in a private table nobody can read,
-- until the owner approves. Approval turns it into their login and signs their waiting phone in. No password passes through the back office.
create table if not exists private.rider_join (
  application_id uuid primary key references public.rider_applications(id) on delete cascade,
  pw_hash text, wait_hash text not null, privacy_version text, created_at timestamptz not null default now()
);
revoke all on private.rider_join from public, anon, authenticated;
alter table public.rider_applications add column if not exists has_password boolean not null default false;

create or replace function public.rider_join_set(p_app uuid, p_password text, p_privacy text) returns text language plpgsql security definer set search_path = '' as $$
declare w text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if length(p_password) not between 6 and 72 then raise exception 'bad password length'; end if;
  insert into private.rider_join (application_id, pw_hash, wait_hash, privacy_version)
  values (p_app, extensions.crypt(p_password, extensions.gen_salt('bf', 10)), encode(extensions.digest(w, 'sha256'), 'hex'), p_privacy);
  update public.rider_applications set has_password = true where id = p_app and status = 'pending';
  return w;
end $$;

-- the waiting phone asks: still waiting, approved or not approved? "fresh" = approved and never signed in yet (may be signed in once)
create or replace function public.rider_join_poll(p_ref text, p_wait text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('status', a.status, 'name', split_part(a.full_name, ' ', 1), 'phone', a.phone, 'email', m.email,
           'fresh', a.status = 'approved' and m.active and m.blocked_at is null and u.last_sign_in_at is null)
    from public.rider_applications a join private.rider_join j on j.application_id = a.id
    left join public.admins m on m.user_id = a.rider_user_id left join auth.users u on u.id = a.rider_user_id
   where a.ref = p_ref and j.wait_hash = encode(extensions.digest(p_wait, 'sha256'), 'hex') and length(p_wait) = 48
$$;

-- signing in while still under review: right number + password brings the waiting screen back on any phone
create or replace function public.rider_join_login(p_phone text, p_password text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a record; w text;
begin
  select x.id, x.ref, x.status, j.pw_hash into a from public.rider_applications x join private.rider_join j on j.application_id = x.id
   where x.phone = p_phone and x.status in ('pending', 'rejected') order by x.created_at desc limit 1;
  if not found or a.pw_hash is null or extensions.crypt(left(p_password, 72), a.pw_hash) <> a.pw_hash then return null; end if;
  if a.status = 'rejected' then return jsonb_build_object('status', 'rejected', 'ref', a.ref); end if;
  w := encode(extensions.gen_random_bytes(24), 'hex');
  update private.rider_join set wait_hash = encode(extensions.digest(w, 'sha256'), 'hex') where application_id = a.id;
  return jsonb_build_object('status', 'pending', 'ref', a.ref, 'wait', w);
end $$;

create or replace function private.rider_join_approve() returns trigger language plpgsql security definer set search_path = '' as $$
declare j private.rider_join;
begin
  if new.status = 'approved' and new.rider_user_id is not null and old.status is distinct from 'approved' then
    select * into j from private.rider_join where application_id = new.id;
    if j.pw_hash is not null and exists (select 1 from public.admins where user_id = new.rider_user_id and role = 'rider') then
      update auth.users set encrypted_password = j.pw_hash, updated_at = now() where id = new.rider_user_id;
      update public.admins set must_change_password = false, privacy_consent_at = coalesce(privacy_consent_at, new.consent_at), privacy_consent_version = coalesce(j.privacy_version, privacy_consent_version) where user_id = new.rider_user_id;
      update private.rider_join set pw_hash = null where application_id = new.id; -- no longer needed here
    end if;
  elsif new.status = 'blocked' and old.status is distinct from 'blocked' then
    update private.rider_join set pw_hash = null where application_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists rider_join_approve on public.rider_applications;
create trigger rider_join_approve after update of status on public.rider_applications for each row execute function private.rider_join_approve();

revoke all on function public.rider_join_set(uuid, text, text), public.rider_join_poll(text, text), public.rider_join_login(text, text), private.rider_join_approve() from public, anon, authenticated;
grant execute on function public.rider_join_set(uuid, text, text), public.rider_join_poll(text, text), public.rider_join_login(text, text) to service_role;
