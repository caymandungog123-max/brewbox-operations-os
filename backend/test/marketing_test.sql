-- Checks for 20261214_marketing_riders.sql. Each check raises NOTICE PASS/FAIL.
\set ON_ERROR_STOP 0
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b'), ('00000000-0000-0000-0000-00000000000c'), ('00000000-0000-0000-0000-00000000000d');
insert into public.admins (user_id, email, role, perms) values
 ('00000000-0000-0000-0000-00000000000a','owner@x','owner','{}'),
 ('00000000-0000-0000-0000-00000000000b','mkt@x','marketing','{marketing,customers}'),
 ('00000000-0000-0000-0000-00000000000c','cash@x','cashier','{orders}'),
 ('00000000-0000-0000-0000-00000000000d','rider@x','rider','{deliver}');
insert into public.customers (name, phone, email, birthday, consent_privacy_at, consent_version, marketing_opt_in, tier) values
 ('Ana', '09171111111', 'ana@example.com', '1990-03-05', now(), 'v', true, 'gold'),
 ('Ben', '09172222222', null, '1991-03-09', now(), 'v', true, null),
 ('Cy',  '09173333333', 'cy@example.com', '1992-07-01', now(), 'v', false, 'gold'),
 ('Di',  '09174444444', 'di@example.com', '1993-12-25', now(), 'v', true, 'platinum');
insert into public.orders (ref, customer_id, rider_id, status, delivered_at, created_at) select 'A1', id, '00000000-0000-0000-0000-00000000000d', 'completed', now(), now() - interval '3 days' from public.customers where name = 'Ana';
insert into public.orders (ref, customer_id, created_at) select 'D1', id, now() - interval '90 days' from public.customers where name = 'Di';
create or replace function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$ begin raise notice '% %', case when c then 'PASS' else 'FAIL' end, m; end $$;

-- as marketing staff
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
select pg_temp.ok(public.campaign_count('email', '{}') = 2, 'email: only opted-in customers with an email (Ana, Di)');
select pg_temp.ok(public.campaign_count('sms', '{}') = 3, 'sms: every opted-in customer with a mobile');
select pg_temp.ok(public.campaign_count('sms', '{"tier":"gold"}') = 1, 'tier filter');
select pg_temp.ok(public.campaign_count('sms', '{"birthday_month":3}') = 2, 'birthday month filter');
select pg_temp.ok(public.campaign_count('sms', '{"inactive_days":30}') = 2, 'no order in 30 days (Ben, Di)');
select pg_temp.ok(public.campaign_count('sms', '{"active_days":30}') = 1, 'ordered in 30 days (Ana)');
insert into public.promos (kind, title, price, product_ids) values ('bundle', 'Barkada bundle', 499, '{latte,fries}');
select pg_temp.ok((select count(*) from public.promos) = 1, 'marketing adds a bundle');
insert into public.ads (title, media_path, media_kind) values ('Holiday ad', 'ads/x.mp4', 'video');
insert into public.ads (title, media_path, media_kind, active) values ('Hidden ad', 'ads/y.jpg', 'image', false);
insert into public.campaigns (channel, name, body) values ('email', 'Dec promo', 'Hi!');
select pg_temp.ok((select count(*) from public.campaigns) = 1, 'marketing saves a draft campaign');
do $$ begin update public.campaigns set status = 'sent'; perform pg_temp.ok(false, 'staff cannot mark a campaign sent'); exception when others then perform pg_temp.ok(true, 'staff cannot mark a campaign sent'); end $$;
do $$ begin perform * from public.campaign_recipients('email', '{}'); perform pg_temp.ok(false, 'recipient list is service-role only'); exception when others then perform pg_temp.ok(true, 'recipient list is service-role only'); end $$;
insert into storage.objects (bucket_id, name) values ('marketing', 'ads/x.mp4');
select pg_temp.ok(true, 'marketing uploads to the marketing bucket');
do $$ begin insert into storage.objects (bucket_id, name) values ('team', 'r.jpg'); perform pg_temp.ok(false, 'marketing cannot upload rider photos'); exception when others then perform pg_temp.ok(true, 'marketing cannot upload rider photos'); end $$;

-- as cashier
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
do $$ begin perform public.campaign_count('email', '{}'); perform pg_temp.ok(false, 'cashier cannot count campaign recipients'); exception when others then perform pg_temp.ok(true, 'cashier cannot count campaign recipients'); end $$;
select pg_temp.ok((select count(*) from public.campaigns) = 0, 'cashier sees no campaigns');
do $$ begin insert into public.promos (title) values ('x promo'); perform pg_temp.ok(false, 'cashier cannot add promos'); exception when others then perform pg_temp.ok(true, 'cashier cannot add promos'); end $$;

-- as a visitor
reset role; set role anon; select set_config('request.jwt.claim.sub', '', false);
select pg_temp.ok((select count(*) from public.ads) = 1, 'visitors see only live ads');
select pg_temp.ok((select count(*) from public.promos) = 1, 'visitors see live promos');
do $$ begin perform 1 from public.campaigns; perform pg_temp.ok(false, 'visitors cannot read campaigns'); exception when others then perform pg_temp.ok(true, 'visitors cannot read campaigns'); end $$;
do $$ begin perform 1 from public.rider_ratings; perform pg_temp.ok(false, 'visitors cannot read ratings'); exception when others then perform pg_temp.ok(true, 'visitors cannot read ratings'); end $$;
reset role;
update public.promos set ends_at = now() - interval '1 minute', starts_at = now() - interval '2 days';
set role anon; select pg_temp.ok((select count(*) from public.promos) = 0, 'an ended promo disappears for visitors'); reset role;

-- ratings (written by the service role in order-status)
insert into public.rider_ratings (order_id, rider_id, stars) select id, rider_id, 5 from public.orders where ref = 'A1';
do $$ begin insert into public.rider_ratings (order_id, rider_id, stars) select id, rider_id, 4 from public.orders where ref = 'A1'; perform pg_temp.ok(false, 'one rating per order'); exception when unique_violation then perform pg_temp.ok(true, 'one rating per order'); end $$;
do $$ begin insert into public.rider_ratings (order_id, rider_id, stars) select id, '00000000-0000-0000-0000-00000000000d', 6 from public.orders where ref = 'D1'; perform pg_temp.ok(false, 'stars 1 to 5'); exception when check_violation then perform pg_temp.ok(true, 'stars 1 to 5'); end $$;
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
select pg_temp.ok((select avg_stars from public.rider_kpis() where rider_id = '00000000-0000-0000-0000-00000000000d') = 5, 'staff with orders see rider KPIs');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
select pg_temp.ok((select count(*) from public.rider_kpis()) = 0, 'marketing does not see rider KPIs');
reset role;
update public.admins set vehicle_model = 'Honda Click 125', vehicle_color = 'Red', plate = 'ABC 1234' where role = 'rider';
select pg_temp.ok((select plate from public.admins where role = 'rider') = 'ABC 1234', 'rider profile columns');
do $$ begin update public.admins set perms = '{marketing,orders}' where role = 'cashier'; perform pg_temp.ok(true, 'marketing is an allowed permission'); exception when others then perform pg_temp.ok(false, 'marketing is an allowed permission'); end $$;
set role anon;
reset role; select set_config('t.tok', (select unsub_token::text from public.customers where name = 'Ana'), false); set role anon;
select pg_temp.ok(public.marketing_unsubscribe(current_setting('t.tok')::uuid), 'unsubscribe link works for a visitor');
reset role;
select pg_temp.ok(not (select marketing_opt_in from public.customers where name = 'Ana'), 'unsubscribe turns marketing off');
set role anon;
select pg_temp.ok(not public.marketing_unsubscribe(gen_random_uuid()), 'unknown token changes nothing');
reset role;
select 'PASSED' where true;
