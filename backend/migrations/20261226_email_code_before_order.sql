-- Email security code before a new customer can order (Dec 26 2026).
-- Which code the owner requires is now two plain switches, so email now and SMS later is one tap:
--   store_settings.require_account        master switch: no web order without a verified Brew Box account
--   store_settings.require_email_verified the email on the account must be confirmed with a code (Resend)
--   store_settings.require_phone_verified the mobile must be confirmed with a texted code (Semaphore / Cast)
-- Email-only (now): require_email_verified = true, require_phone_verified = false.
-- A Google sign-in also proves the email (Google checks it), so it counts as a verified email.

alter table public.store_settings add column if not exists require_phone_verified boolean not null default true;
-- sender for code emails once a domain is verified in Resend, e.g. 'The Brew Box <codes@mail.yourdomain.com>'
alter table public.payment_settings add column if not exists resend_from text;
create index if not exists customers_email_lower on public.customers (lower(email));

-- member_otp: sign in with an email code too (purpose 'signin', channel 'email', p.email)
create or replace function public.member_otp(p jsonb)
 returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare a text := p ->> 'action'; c public.customers; o public.member_otps; code text; tgt text; ch text; pur text; n int; tok uuid; em text;
begin
  if a = 'issue' then
    pur := coalesce(p ->> 'purpose', 'verify'); ch := coalesce(p ->> 'channel', 'sms');
    if pur not in ('verify','signin') or ch not in ('sms','email') then return jsonb_build_object('error','mismatch'); end if;
    if pur = 'verify' then
      begin tok := (p ->> 'token')::uuid; exception when others then return jsonb_build_object('error','not_found'); end;
      select cu.* into c from public.customers cu where cu.member_token = tok;
      if not found then return jsonb_build_object('error','owner_only'); end if;
    elsif ch = 'email' then
      em := lower(trim(coalesce(p ->> 'email', '')));
      if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('error','bad_email'); end if;
      select count(*) into n from public.customers cu where lower(cu.email) = em;
      if n = 0 then return jsonb_build_object('error','not_found'); end if;
      if n > 1 then return jsonb_build_object('error','email_shared'); end if; -- two accounts share it: sign in with the mobile instead
      select cu.* into c from public.customers cu where lower(cu.email) = em;
    else
      select cu.* into c from public.customers cu where cu.phone = p ->> 'phone';
      if not found then return jsonb_build_object('error','not_found'); end if;
    end if;
    tgt := case when ch = 'sms' then c.phone else lower(c.email) end;
    if tgt is null or tgt = '' then return jsonb_build_object('error','no_email'); end if;
    select count(*) into n from public.member_otps where customer_id = c.id and created_at > now() - interval '15 minutes';
    if n >= 3 then return jsonb_build_object('error','too_many'); end if;
    select count(*) into n from public.member_otps where customer_id = c.id and created_at > now() - interval '1 day';
    if n >= 10 then return jsonb_build_object('error','too_many'); end if;
    code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
    update public.member_otps set consumed_at = now() where customer_id = c.id and channel = ch and consumed_at is null;
    insert into public.member_otps (customer_id, channel, purpose, target, code_hash)
      values (c.id, ch, pur, tgt, encode(extensions.digest(code || ':' || c.id::text, 'sha256'), 'hex')) returning * into o;
    return jsonb_build_object('id', o.id, 'code', code, 'target', tgt, 'name', split_part(c.name, ' ', 1));
  elsif a = 'check' then
    begin select * into o from public.member_otps where id = (p ->> 'id')::uuid for update; exception when others then return jsonb_build_object('error','bad_code'); end;
    if not found or o.consumed_at is not null then return jsonb_build_object('error','bad_code'); end if;
    if o.expires_at < now() then return jsonb_build_object('error','expired'); end if;
    if o.attempts >= 5 then return jsonb_build_object('error','too_many'); end if;
    if o.code_hash <> encode(extensions.digest(coalesce(p ->> 'code','') || ':' || o.customer_id::text, 'sha256'), 'hex') then
      update public.member_otps set attempts = attempts + 1 where id = o.id;
      return jsonb_build_object('error','bad_code');
    end if;
    update public.member_otps set consumed_at = now() where id = o.id;
    if o.channel = 'sms' then update public.customers set phone_verified_at = coalesce(phone_verified_at, now()) where id = o.customer_id and phone = o.target;
    else update public.customers set email_verified_at = coalesce(email_verified_at, now()) where id = o.customer_id and lower(email) = o.target; end if;
    select * into c from public.customers where id = o.customer_id;
    return jsonb_build_object('ok', true, 'purpose', o.purpose, 'token', case when o.purpose = 'signin' then c.member_token end);
  elsif a = 'status' then
    begin tok := (p ->> 'token')::uuid; exception when others then return jsonb_build_object('error','not_found'); end;
    select cu.* into c from public.customers cu where cu.member_token = tok
      or cu.id = (select f.customer_id from public.customer_family f where f.token = tok and f.joined_at is not null);
    if not found then return jsonb_build_object('error','not_found'); end if;
    return jsonb_build_object('phone', c.phone, 'email', c.email, 'name', c.name, 'phone_verified', c.phone_verified_at is not null, 'email_verified', c.email_verified_at is not null,
      'is_owner', c.member_token = tok);
  end if;
  return jsonb_build_object('error','mismatch');
end $function$;

-- Backstop at the database: with the switch on, a web order is saved only for an account whose required codes were entered.
create or replace function private.orders_require_verified()
 returns trigger language plpgsql security definer set search_path to ''
as $function$
declare s public.store_settings; c public.customers;
begin
  if coalesce(new.entry_source, 'web') <> 'web' then return new; end if;
  select * into s from public.store_settings where id = 1;
  if not coalesce(s.require_account, false) then return new; end if;
  select * into c from public.customers where id = new.customer_id;
  if c.id is null then raise exception 'Please sign in to your Brew Box account before ordering.' using errcode = 'P0001'; end if;
  if coalesce(s.require_phone_verified, true) and c.phone_verified_at is null then
    raise exception 'Please verify your mobile number with the code we text you before ordering.' using errcode = 'P0001';
  end if;
  if (coalesce(s.require_email_verified, false) or not coalesce(s.require_phone_verified, true)) and c.email_verified_at is null then -- at least one code, always
    raise exception 'Please verify your email with the code we email you before ordering.' using errcode = 'P0001';
  end if;
  return new;
end $function$;

-- Semaphore sender watch: when the sender name is approved, save it. If the owner already turned on
-- verified accounts (email codes), leave the switches as they are: adding text codes is the owner's tap.
create or replace function private.sms_sender_watch()
 returns void language plpgsql security definer set search_path to ''
as $function$
declare w record; body text; approved text;
begin
  select * into w from private.sms_watch where id = 1;
  if w.done_at is not null then return; end if;
  if w.req_id is not null then
    select content::text into body from net._http_response where id = w.req_id and status_code = 200;
    approved := substring(body from '"name":"([A-Za-z0-9 ]{1,11})","status":"Active"');
    if approved is not null then
      update public.payment_settings set semaphore_sender = approved where id = 1;
      update public.store_settings set require_account = true, require_phone_verified = true, require_email_verified = false
        where id = 1 and not coalesce(require_account, false);
      update private.sms_watch set done_at = now() where id = 1;
      perform cron.unschedule('tbb-sms-sender-watch');
      return;
    end if;
  end if;
  update private.sms_watch set req_id = (select net.http_get('https://api.semaphore.co/api/v4/account/sendernames?apikey=' || semaphore_api_key) from public.payment_settings where id = 1), checked_at = now() where id = 1;
end $function$;
