\set ON_ERROR_STOP 1
do $$
declare r jsonb; r2 jsonb; tok uuid; cid uuid; ok boolean;
begin
  insert into public.customers (name, phone, email) values ('Juan Dela Cruz', '09171234567', 'Juan@Example.com') returning id, member_token into cid, tok;
  insert into public.customers (name, phone, email) values ('A', '09170000001', 'shared@example.com'), ('B', '09170000002', 'SHARED@example.com');
  -- sign in by email (any case), code goes to the lower-cased email
  r := public.member_otp(jsonb_build_object('action','issue','purpose','signin','channel','email','email','JUAN@example.com'));
  if r ? 'error' or r->>'target' <> 'juan@example.com' then raise exception 'FAIL email signin issue %', r; end if;
  r2 := public.member_otp(jsonb_build_object('action','check','id',r->>'id','code','000000'));
  if r2->>'error' <> 'bad_code' and (r->>'code') <> '000000' then raise exception 'FAIL wrong code accepted %', r2; end if;
  r2 := public.member_otp(jsonb_build_object('action','check','id',r->>'id','code',r->>'code'));
  if not (r2->>'ok')::boolean or (r2->>'token')::uuid <> tok then raise exception 'FAIL email signin check %', r2; end if;
  select email_verified_at is not null into ok from public.customers where id = cid;
  if not ok then raise exception 'FAIL email not marked verified'; end if;
  raise notice 'ok  sign in by email code verifies the email and returns the account';
  r := public.member_otp(jsonb_build_object('action','issue','purpose','signin','channel','email','email','nobody@example.com'));
  if r->>'error' <> 'not_found' then raise exception 'FAIL unknown email %', r; end if;
  r := public.member_otp(jsonb_build_object('action','issue','purpose','signin','channel','email','email','shared@example.com'));
  if r->>'error' <> 'email_shared' then raise exception 'FAIL shared email %', r; end if;
  r := public.member_otp(jsonb_build_object('action','issue','purpose','signin','channel','email','email','not-an-email'));
  if r->>'error' <> 'bad_email' then raise exception 'FAIL bad email %', r; end if;
  raise notice 'ok  unknown, shared and bad emails refused';
  r := public.member_otp(jsonb_build_object('action','issue','purpose','signin','channel','sms','phone','09171234567'));
  if r ? 'error' or r->>'target' <> '09171234567' then raise exception 'FAIL sms signin still works %', r; end if;
  raise notice 'ok  sign in by text code unchanged';
end $$;

-- the database backstop follows the switches
do $$
declare cv uuid; cu uuid; blocked boolean;
begin
  insert into public.customers (name, phone, email, email_verified_at) values ('Verified Mail', '09175550001', 'v@example.com', now()) returning id into cv;
  insert into public.customers (name, phone, email) values ('Not Verified', '09175550002', 'n@example.com') returning id into cu;
  update public.store_settings set require_account = false;
  insert into public.orders (customer_id) values (cu); insert into public.orders (customer_id) values (null);
  raise notice 'ok  switch off: guests and unverified can order';
  update public.store_settings set require_account = true, require_email_verified = true, require_phone_verified = false;
  insert into public.orders (customer_id) values (cv);
  begin insert into public.orders (customer_id) values (cu); blocked := false; exception when others then blocked := sqlerrm like '%email%'; end;
  if not blocked then raise exception 'FAIL email mode let an unverified email order'; end if;
  begin insert into public.orders (customer_id) values (null); blocked := false; exception when others then blocked := true; end;
  if not blocked then raise exception 'FAIL email mode let a guest order'; end if;
  insert into public.orders (customer_id, entry_source) values (cu, 'pos');
  raise notice 'ok  email mode: verified email orders; unverified and guests blocked; counter (POS) orders untouched';
  update public.store_settings set require_email_verified = false, require_phone_verified = false;
  begin insert into public.orders (customer_id) values (cu); blocked := false; exception when others then blocked := true; end;
  if not blocked then raise exception 'FAIL both off must still need the email code'; end if;
  raise notice 'ok  both codes off: email code still required (never zero codes)';
  update public.store_settings set require_email_verified = false, require_phone_verified = true;
  begin insert into public.orders (customer_id) values (cv); blocked := false; exception when others then blocked := sqlerrm like '%mobile%'; end;
  if not blocked then raise exception 'FAIL sms mode let an unverified mobile order'; end if;
  update public.customers set phone_verified_at = now() where id = cv; insert into public.orders (customer_id) values (cv);
  raise notice 'ok  text mode (later): needs the texted code, as before';
end $$;

-- sender watch keeps email mode when the SMS sender gets approved
create schema if not exists net; create table net._http_response (id bigint, status_code int, content text);
create schema if not exists cron; create function cron.unschedule(text) returns boolean language sql as 'select true';
create function net.http_get(text) returns bigint language sql as 'select 1::bigint';
do $$
declare s public.store_settings;
begin
  update public.store_settings set require_account = true, require_email_verified = true, require_phone_verified = false;
  insert into net._http_response values (7, 200, '[{"name":"THEBREWBOX","status":"Active"}]');
  update private.sms_watch set req_id = 7, done_at = null;
  perform private.sms_sender_watch();
  select * into s from public.store_settings;
  if not s.require_email_verified or s.require_phone_verified then raise exception 'FAIL watch changed email mode %', row_to_json(s); end if;
  if (select semaphore_sender from public.payment_settings) <> 'THEBREWBOX' then raise exception 'FAIL sender not saved'; end if;
  update public.store_settings set require_account = false, require_email_verified = true, require_phone_verified = false;
  update private.sms_watch set done_at = null; perform private.sms_sender_watch(); select * into s from public.store_settings;
  if not (s.require_account and s.require_phone_verified) then raise exception 'FAIL watch with switch off should turn on text codes %', row_to_json(s); end if;
  raise notice 'ok  sender watch: keeps email mode if on; turns text codes on only when the switch was off (old behaviour)';
  raise notice 'PASSED';
end $$;
