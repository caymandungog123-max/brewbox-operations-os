-- Customer app (2026-12-07, NOT YET APPLIED to the live project ebvwhzchflwdrkgwshsl — needs John's OK).
-- Adds to the Brew Box Club, without changing points rules:
--   * TBB card: every member gets a card number; the Owner sets a tier (Silver / Gold / Platinum) by hand, logged in tier_log.
--     What each tier gets is text the Owner writes in loyalty_settings.tiers (no automatic discounts — business rule not decided yet).
--   * Family: an account holder can add up to loyalty_settings.max_family (default 3) people who share the card and points.
--   * Sign-in on another phone: passkeys (fingerprint / face) or a 6-digit code the counter makes (admin_signin_code).
--   * Help & Support requests from the website.
-- Customers never get table access: the `member` edge function calls public.member_api with the service role.

-- ---------- TBB card and tiers ----------
alter table public.loyalty_settings
  add column if not exists tiers jsonb not null default
    '{"silver":{"label":"Silver","benefits":""},"gold":{"label":"Gold","benefits":""},"platinum":{"label":"Platinum","benefits":""}}'::jsonb,
  add column if not exists max_family int not null default 3 check (max_family between 0 and 10);

alter table public.customers
  add column if not exists tier text check (tier in ('silver', 'gold', 'platinum')),
  add column if not exists tier_since timestamptz,
  add column if not exists card_no text;

create or replace function private.new_card_no() returns text
language plpgsql volatile set search_path = '' as $$
declare a constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; s text; b bytea; i int;
begin
  loop
    b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex'); s := '';
    for i in 0..7 loop s := s || substr(a, (get_byte(b, i) % 32) + 1, 1); end loop;
    s := 'TBB-' || substr(s, 1, 4) || '-' || substr(s, 5, 4);
    exit when not exists (select 1 from public.customers where card_no = s);
  end loop;
  return s;
end $$;

update public.customers set card_no = private.new_card_no() where card_no is null;
alter table public.customers alter column card_no set default private.new_card_no();
alter table public.customers alter column card_no set not null;
create unique index if not exists customers_card_no on public.customers (card_no);

create table if not exists public.tier_log (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.customers (id) on delete cascade,
  old_tier text, new_tier text,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now());
create index if not exists tier_log_customer on public.tier_log (customer_id, changed_at desc);
alter table public.tier_log enable row level security;
drop policy if exists "admins read tier log" on public.tier_log;
create policy "admins read tier log" on public.tier_log for select to authenticated using ((select private.is_admin()));

create or replace function private.log_tier() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.tier is distinct from old.tier then
    new.tier_since := case when new.tier is null then null else now() end;
    insert into public.tier_log (customer_id, old_tier, new_tier, changed_by) values (new.id, old.tier, new.tier, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists customers_tier on public.customers;
create trigger customers_tier before update of tier on public.customers for each row execute function private.log_tier();
-- Admins already may update some customer columns (RLS "admins update customers"); tier joins them. Points still only move through the ledger.
grant update (tier) on public.customers to authenticated;

-- ---------- Family members (share the card and points) ----------
create table if not exists public.customer_family (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 60),
  token uuid unique,                -- their own private sign-in token, set when they accept the invite
  invite_hash text,                 -- sha256 of the one-time invite code
  invite_expires timestamptz,
  joined_at timestamptz,
  created_at timestamptz not null default now());
create index if not exists customer_family_customer on public.customer_family (customer_id);
alter table public.customer_family enable row level security;
drop policy if exists "admins read family" on public.customer_family;
create policy "admins read family" on public.customer_family for select to authenticated using ((select private.is_admin()));
drop policy if exists "admins remove family" on public.customer_family;
create policy "admins remove family" on public.customer_family for delete to authenticated using ((select private.is_admin()));

create or replace function private.family_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare mx int;
begin
  select max_family into mx from public.loyalty_settings where id = 1;
  perform pg_advisory_xact_lock(hashtext(new.customer_id::text));
  if (select count(*) from public.customer_family where customer_id = new.customer_id) >= coalesce(mx, 3) then
    raise exception 'family_full';
  end if;
  return new;
end $$;
drop trigger if exists customer_family_limit on public.customer_family;
create trigger customer_family_limit before insert on public.customer_family for each row execute function private.family_limit();

-- ---------- Passkeys (fingerprint / face) — server only ----------
create table if not exists public.member_passkeys (
  id text primary key,              -- credential id (base64url)
  customer_id uuid not null references public.customers (id) on delete cascade,
  family_id uuid references public.customer_family (id) on delete cascade,
  public_key text not null,         -- COSE public key (base64url); never a fingerprint or face, those stay on the phone
  counter bigint not null default 0,
  transports text[],
  label text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz);
create index if not exists member_passkeys_customer on public.member_passkeys (customer_id);
alter table public.member_passkeys enable row level security;
drop policy if exists "admins read passkeys" on public.member_passkeys;
create policy "admins read passkeys" on public.member_passkeys for select to authenticated using ((select private.is_admin()));
drop policy if exists "admins remove passkeys" on public.member_passkeys;
create policy "admins remove passkeys" on public.member_passkeys for delete to authenticated using ((select private.is_admin()));

create table if not exists public.member_challenges (
  id uuid primary key default gen_random_uuid(),
  challenge text not null,
  kind text not null check (kind in ('reg', 'auth')),
  customer_id uuid references public.customers (id) on delete cascade,
  family_id uuid references public.customer_family (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '5 minutes');
alter table public.member_challenges enable row level security;   -- no policies: server only

-- ---------- Counter sign-in codes ----------
create table if not exists public.signin_codes (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.customers (id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  tries int not null default 0,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now());
create index if not exists signin_codes_customer on public.signin_codes (customer_id, id desc);
alter table public.signin_codes enable row level security;
drop policy if exists "admins read signin codes" on public.signin_codes;
create policy "admins read signin codes" on public.signin_codes for select to authenticated using ((select private.is_admin()));

-- Staff make a one-time 6-digit code (15 minutes) after checking the customer in person.
create or replace function public.admin_signin_code(p_customer uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not (select private.is_admin()) then raise exception 'Not allowed'; end if;
  if not exists (select 1 from public.customers where id = p_customer) then raise exception 'Member not found'; end if;
  c := lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0');
  update public.signin_codes set used_at = now() where customer_id = p_customer and used_at is null;
  insert into public.signin_codes (customer_id, code_hash, expires_at)
    values (p_customer, encode(sha256(convert_to(c, 'UTF8')), 'hex'), now() + interval '15 minutes');
  return c;
end $$;
revoke all on function public.admin_signin_code(uuid) from public, anon;
grant execute on function public.admin_signin_code(uuid) to authenticated;

-- ---------- Help & Support ----------
create table if not exists public.support_requests (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  customer_id uuid references public.customers (id) on delete set null,
  name text not null, phone text not null, order_ref text,
  topic text not null check (topic in ('order', 'payment', 'account', 'points', 'feedback', 'other')),
  message text not null,
  status text not null default 'open' check (status in ('open', 'done')),
  staff_note text, handled_by uuid, handled_at timestamptz);
create index if not exists support_requests_created on public.support_requests (created_at desc);
create index if not exists support_requests_phone on public.support_requests (phone, created_at desc);
alter table public.support_requests enable row level security;
drop policy if exists "admins read support" on public.support_requests;
create policy "admins read support" on public.support_requests for select to authenticated using ((select private.is_admin()));
drop policy if exists "admins update support" on public.support_requests;
create policy "admins update support" on public.support_requests for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
revoke insert, update, delete on public.support_requests from anon;
revoke insert, delete on public.support_requests from authenticated;

-- ---------- What a member sees ----------
create or replace function private.member_me(p_customer uuid, p_family uuid, p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.customers; ls public.loyalty_settings; me_name text; fam jsonb; led jsonb; pk int;
begin
  select * into c from public.customers where id = p_customer;
  if not found then return null; end if;
  select * into ls from public.loyalty_settings where id = 1;
  me_name := coalesce((select name from public.customer_family where id = p_family), c.name);
  select coalesce(jsonb_agg(jsonb_build_object('delta', delta, 'reason', reason, 'created_at', created_at) order by created_at desc), '[]')
    into led from (select * from public.points_ledger where customer_id = c.id order by created_at desc limit 20) x;
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'joined', f.joined_at is not null,
           'invite_open', f.joined_at is null and f.invite_expires > now()) order by f.created_at), '[]')
    into fam from public.customer_family f where f.customer_id = c.id;
  select count(*) into pk from public.member_passkeys where customer_id = c.id and family_id is not distinct from p_family;
  return jsonb_build_object(
    'token', p_token, 'name', c.name, 'phone', left(c.phone, 4) || '•••' || right(c.phone, 4), 'email', case when p_family is null then c.email end,
    'points', c.points, 'marketing', c.marketing_opt_in, 'since', c.created_at, 'history', led,
    'program', jsonb_build_object('enabled', ls.enabled, 'points_per_peso', ls.points_per_peso, 'welcome_points', ls.welcome_points, 'redeem_note', ls.redeem_note),
    'me_name', me_name, 'first_name', split_part(me_name, ' ', 1), 'is_owner', p_family is null,
    'card_no', c.card_no, 'tier', c.tier, 'tier_since', c.tier_since,
    'tier_label', case when c.tier is null then null else coalesce(ls.tiers -> c.tier ->> 'label', initcap(c.tier)) end,
    'tier_benefits', case when c.tier is null then null else ls.tiers -> c.tier ->> 'benefits' end,
    'tiers', ls.tiers, 'max_family', ls.max_family,
    'family', case when p_family is null then fam else (select coalesce(jsonb_agg(jsonb_build_object('name', e ->> 'name')), '[]') from jsonb_array_elements(fam) e where (e ->> 'joined')::boolean) end,
    'passkeys', pk);
end $$;

-- ---------- The one entry point the `member` edge function uses (service role only) ----------
create or replace function public.member_api(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  a text := p ->> 'action'; t uuid; cid uuid; fid uuid; is_owner boolean := false;
  r record; code text; h text; n int;
begin
  if coalesce(p ->> 'token', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    t := (p ->> 'token')::uuid;
    select id into cid from public.customers where member_token = t;
    if cid is not null then is_owner := true;
    else select f.customer_id, f.id into cid, fid from public.customer_family f where f.token = t; end if;
  end if;

  -- ----- no sign-in needed -----
  if a = 'join' then
    if exists (select 1 from public.customers where phone = p ->> 'phone') then return jsonb_build_object('error', 'exists'); end if;
    insert into public.customers (name, phone, email, birthday, consent_privacy_at, consent_version, marketing_opt_in, source)
      values (p ->> 'name', p ->> 'phone', nullif(p ->> 'email', ''), nullif(p ->> 'birthday', '')::date, now(), p ->> 'consent_version',
              coalesce((p ->> 'marketing')::boolean, false), 'website')
      returning id, member_token into cid, t;
    return private.member_me(cid, null, t);
  end if;

  if a = 'code_signin' then
    select id, member_token into cid, t from public.customers where phone = p ->> 'phone';
    if cid is null then return jsonb_build_object('error', 'bad_code'); end if;
    select * into r from public.signin_codes where customer_id = cid and used_at is null and expires_at > now() order by id desc limit 1 for update;
    if not found or r.tries >= 5 then return jsonb_build_object('error', 'bad_code'); end if;
    if r.code_hash <> encode(sha256(convert_to(coalesce(p ->> 'code', ''), 'UTF8')), 'hex') then
      update public.signin_codes set tries = tries + 1 where id = r.id;
      return jsonb_build_object('error', 'bad_code');
    end if;
    update public.signin_codes set used_at = now() where id = r.id;
    return private.member_me(cid, null, t);
  end if;

  if a = 'family_join' then
    h := encode(sha256(convert_to(upper(coalesce(p ->> 'code', '')), 'UTF8')), 'hex');
    update public.customer_family set token = gen_random_uuid(), joined_at = now(), invite_hash = null, invite_expires = null
      where invite_hash = h and invite_expires > now() and token is null
      returning customer_id, id, token into cid, fid, t;
    if cid is null then return jsonb_build_object('error', 'bad_code'); end if;
    return private.member_me(cid, fid, t);
  end if;

  if a = 'challenge_take' then   -- single use
    delete from public.member_challenges where id = (p ->> 'id')::uuid and expires_at > now()
      returning challenge, kind, customer_id, family_id into r;
    if not found then return jsonb_build_object('error', 'expired'); end if;
    return jsonb_build_object('challenge', r.challenge, 'kind', r.kind, 'customer_id', r.customer_id, 'family_id', r.family_id);
  end if;

  if a = 'challenge_new' and p ->> 'kind' = 'auth' then
    delete from public.member_challenges where expires_at < now();
    insert into public.member_challenges (challenge, kind) values (p ->> 'challenge', 'auth') returning id into r;
    return jsonb_build_object('id', r.id);
  end if;

  if a = 'pk_get' then
    select k.*, coalesce(f.token, c.member_token) as tok into r
      from public.member_passkeys k join public.customers c on c.id = k.customer_id left join public.customer_family f on f.id = k.family_id
      where k.id = p ->> 'id';
    if not found or r.tok is null then return jsonb_build_object('error', 'not_found'); end if;
    return jsonb_build_object('public_key', r.public_key, 'counter', r.counter, 'transports', to_jsonb(r.transports), 'token', r.tok);
  end if;

  if a = 'pk_touch' then
    update public.member_passkeys set counter = greatest(counter, coalesce((p ->> 'counter')::bigint, 0)), last_used_at = now() where id = p ->> 'id';
    return private.member_me(
      (select customer_id from public.member_passkeys where id = p ->> 'id'),
      (select family_id from public.member_passkeys where id = p ->> 'id'), t);
  end if;

  if a = 'support' then
    select count(*) into n from public.support_requests where phone = p ->> 'phone' and created_at > now() - interval '1 hour';
    if n >= 3 then return jsonb_build_object('error', 'too_many'); end if;
    insert into public.support_requests (customer_id, name, phone, order_ref, topic, message)
      values (cid, p ->> 'name', p ->> 'phone', nullif(p ->> 'order_ref', ''), p ->> 'topic', p ->> 'message') returning id into r;
    return jsonb_build_object('ok', true, 'id', r.id);
  end if;

  -- ----- signed in -----
  if cid is null then return jsonb_build_object('error', 'not_found'); end if;

  if a = 'me' then return private.member_me(cid, fid, t); end if;

  if a = 'challenge_new' and p ->> 'kind' = 'reg' then
    delete from public.member_challenges where expires_at < now();
    insert into public.member_challenges (challenge, kind, customer_id, family_id) values (p ->> 'challenge', 'reg', cid, fid) returning id into r;
    return jsonb_build_object('id', r.id, 'customer_id', cid, 'family_id', fid, 'me_name', coalesce((select name from public.customer_family where id = fid), (select name from public.customers where id = cid)));
  end if;

  if a = 'pk_add' then
    -- the passkey must be saved for the same person who asked for the registration challenge
    if nullif(p ->> 'ch_customer', '')::uuid is distinct from cid or nullif(p ->> 'ch_family', '')::uuid is distinct from fid then
      return jsonb_build_object('error', 'mismatch'); end if;
    if (select count(*) from public.member_passkeys where customer_id = cid and family_id is not distinct from fid) >= 10 then
      return jsonb_build_object('error', 'too_many'); end if;
    insert into public.member_passkeys (id, customer_id, family_id, public_key, counter, transports, label)
      values (p ->> 'id', cid, fid, p ->> 'public_key', coalesce((p ->> 'counter')::bigint, 0),
              (select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p -> 'transports') = 'array' then p -> 'transports' else '[]' end) x), left(p ->> 'label', 60))
      on conflict (id) do nothing;
    return private.member_me(cid, fid, t);
  end if;

  if a = 'pk_clear' then   -- "turn off fingerprint sign-in" for this person
    delete from public.member_passkeys where customer_id = cid and family_id is not distinct from fid;
    return private.member_me(cid, fid, t);
  end if;

  if a = 'delete' then
    if is_owner then delete from public.customers where id = cid; else delete from public.customer_family where id = fid; end if;
    return jsonb_build_object('deleted', true);
  end if;

  -- ----- account holder only -----
  if not is_owner then return jsonb_build_object('error', 'owner_only'); end if;

  if a = 'marketing' then
    update public.customers set marketing_opt_in = coalesce((p ->> 'marketing')::boolean, false), updated_at = now() where id = cid;
    return private.member_me(cid, null, t);
  end if;

  if a = 'family_add' then
    code := '';
    for n in 1..8 loop
      code := code || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (get_byte(decode(replace(gen_random_uuid()::text, '-', ''), 'hex'), 0) % 32) + 1, 1);
    end loop;
    begin
      insert into public.customer_family (customer_id, name, invite_hash, invite_expires)
        values (cid, p ->> 'name', encode(sha256(convert_to(code, 'UTF8')), 'hex'), now() + interval '48 hours');
    exception when raise_exception then
      if sqlerrm = 'family_full' then return jsonb_build_object('error', 'family_full'); end if; raise;
    end;
    return private.member_me(cid, null, t) || jsonb_build_object('invite_code', code);
  end if;

  if a = 'family_remove' then
    delete from public.customer_family where id = (p ->> 'id')::uuid and customer_id = cid;
    return private.member_me(cid, null, t);
  end if;

  return jsonb_build_object('error', 'unknown_action');
end $$;
revoke all on function public.member_api(jsonb) from public, anon, authenticated;
grant execute on function public.member_api(jsonb) to service_role;
revoke all on function private.member_me(uuid, uuid, uuid) from public, anon, authenticated;

-- ---------- Second lock: visitors (anon) never need customer tables directly ----------
revoke all on public.customers, public.points_ledger, public.store_visits, public.tier_log, public.customer_family,
  public.member_passkeys, public.member_challenges, public.signin_codes from anon;
