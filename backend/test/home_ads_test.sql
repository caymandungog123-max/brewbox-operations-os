-- Home banner ad checks (run_home_ads.sh).
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$ begin
  if c then raise notice 'PASSED %', m; else raise notice 'FAIL %', m; end if; end $$;
create or replace function pg_temp.fails(q text, m text) returns void language plpgsql as $$ begin
  begin execute q; raise notice 'FAIL % (it was allowed)', m; exception when others then raise notice 'PASSED % (%)', m, sqlerrm; end; end $$;

-- who may post
set role authenticated; set test.owner = 'no';
select pg_temp.fails($$insert into public.home_ads (name, template, title) values ('Staff try', 'drink', 'Sikwate')$$, 'staff who are not the Owner cannot post');
reset role; set role anon;
select pg_temp.fails($$insert into public.home_ads (name, template, title) values ('Hack', 'drink', 'Sikwate')$$, 'customers cannot post');
reset role;
set role authenticated; set test.owner = 'yes';
insert into public.home_ads (name, template, kicker, title, body, price_label, product_id, starts_at) values ('  Sikwate push ', 'drink', 'SIGNATURE', 'Sikwate', 'Rich, familiar, and close to the heart', 'FROM', 'sikwate', now() - interval '1 hour');
insert into public.home_ads (name, template, title, image_phone, image_pc, starts_at, ends_at) values ('Later', 'photo', 'New Year', 'ads/p.jpg', 'ads/d.jpg', now() + interval '1 day', now() + interval '3 days');
insert into public.home_ads (name, template, image_phone, starts_at, ends_at) values ('Ended', 'poster', 'ads/x.webp', now() - interval '3 days', now() - interval '1 day');
insert into public.home_ads (name, template, title, active) values ('Paused', 'announce', 'Closed Jan 5 for inventory', false);
select pg_temp.ok((select name from public.home_ads where title = 'Sikwate') = 'Sikwate push', 'Owner posts; name trimmed');
select pg_temp.fails($$insert into public.home_ads (name, template, title) values ('Long', 'drink', 'This title is far too long to fit')$$, 'drink title over 24 characters refused');
select pg_temp.fails($$insert into public.home_ads (name, template) values ('No pic', 'poster')$$, 'poster without a picture refused');
select pg_temp.fails($$insert into public.home_ads (name, template, title) values ('No pic', 'photo', 'x')$$, 'photo template without a picture refused');
select pg_temp.fails($$insert into public.home_ads (name, template, title, link) values ('Out', 'announce', 'x', 'https://evil.example/pay')$$, 'links to other sites refused');
select pg_temp.fails($$insert into public.home_ads (name, template, title, image_phone) values ('Bad path', 'photo', 'x', '../secret.jpg')$$, 'picture outside ads/ refused');
select pg_temp.fails($$insert into public.home_ads (name, template, title, starts_at, ends_at) values ('Back', 'announce', 'x', now(), now() - interval '1 hour')$$, 'end before start refused');
select pg_temp.fails($$insert into public.home_ads (name, template, title, days) values ('Day', 'announce', 'x', '{7}')$$, 'day 7 refused');
select pg_temp.fails($$insert into public.home_ads (name, template, title, daily_from) values ('Hr', 'announce', 'x', '08:00')$$, 'only one of the daily hours refused');
insert into public.home_ads (name, template, title, link) values ('Catering', 'announce', 'Book our catering', 'catering.html#book');
select pg_temp.ok((select count(*) from public.home_ads) = 5, 'Owner sees every ad, running or not');
reset role;

-- what customers see
set role anon;
select pg_temp.ok((select count(*) from public.home_ads) = 2, 'customers see only running ads (not scheduled, ended or paused)');
select pg_temp.fails($$select name from public.home_ads$$, 'customers cannot read the team name');
select pg_temp.ok((select title from public.home_ads order by title limit 1) = 'Book our catering', 'customers read the ad text');
reset role;

-- days and hours (Philippine time)
create temp table tt as select private.home_ad_on_at(true, now() - interval '1 day', null, '{}', null, null, '2027-01-04 01:00+00') all_day,
  private.home_ad_on_at(true, now() - interval '1 day', null, '{1}', null, null, '2027-01-04 01:00+00') monday,            -- Mon Jan 4, 9 AM Manila
  private.home_ad_on_at(true, now() - interval '1 day', null, '{2}', null, null, '2027-01-04 01:00+00') tuesday,
  private.home_ad_on_at(true, now() - interval '1 day', null, '{}', '06:00', '10:00', '2027-01-04 01:00+00') breakfast_in,
  private.home_ad_on_at(true, now() - interval '1 day', null, '{}', '06:00', '10:00', '2027-01-04 03:00+00') breakfast_out, -- 11 AM
  private.home_ad_on_at(true, now() - interval '1 day', null, '{}', '22:00', '02:00', '2027-01-04 17:30+00') late_in,       -- 1:30 AM
  private.home_ad_on_at(true, now() - interval '1 day', null, '{1}', null, null, '2027-01-04 17:30+00') mon_utc_but_tue;   -- Tue 1:30 AM Manila
select pg_temp.ok(all_day and monday and not tuesday, 'days of the week follow Philippine time') from tt;
select pg_temp.ok(breakfast_in and not breakfast_out, 'daily hours 6–10 AM') from tt;
select pg_temp.ok(late_in and not mon_utc_but_tue, 'hours past midnight; the day is the Philippine day') from tt;

-- views and taps
set role anon;
select pg_temp.ok(public.ad_track((select id from public.home_ads where title = 'Sikwate'), 'view', 'phone', 'sessaaaaaaaaaaaa1'), 'a view is counted');
select pg_temp.ok(not public.ad_track((select id from public.home_ads where title = 'Sikwate'), 'view', 'phone', 'sessaaaaaaaaaaaa1'), 'the same visitor twice the same day counts once');
select public.ad_track((select id from public.home_ads where title = 'Sikwate'), 'view', 'pc', 'sessbbbbbbbbbbbb2');
select public.ad_track((select id from public.home_ads where title = 'Sikwate'), 'tap', 'phone', 'sessaaaaaaaaaaaa1');
select pg_temp.ok(not public.ad_track((select id from public.home_ads where title = 'New Year'), 'view', 'phone', 'sessaaaaaaaaaaaa1'), 'an ad that has not started is not counted');
select pg_temp.ok(not public.ad_track((select id from public.home_ads where title = 'Sikwate'), 'click', 'phone', 'sessaaaaaaaaaaaa1'), 'unknown kind refused');
select pg_temp.ok(not public.ad_track((select id from public.home_ads where title = 'Sikwate'), 'view', 'phone', 'x'), 'bad visitor id refused');
select pg_temp.fails($$select * from public.home_ad_events$$, 'customers cannot read the events');
select pg_temp.fails($$insert into public.home_ad_events (ad_id, kind, device, session) select id, 'view', 'pc', 'zzzzzzzzzzzzzz' from public.home_ads limit 1$$, 'customers cannot write events directly');
reset role;

-- orders after a tap
insert into public.orders (ref, total) values ('TBB-1', 195), ('TBB-2', 300), ('TBB-OLD', 500), ('TBB-X', 999);
update public.orders set created_at = now() - interval '2 hours' where ref = 'TBB-OLD';
set role anon;
select pg_temp.ok(not public.ad_order((select id from public.home_ads where title = 'Sikwate'), 'TBB-1', gen_random_uuid(), 'sessaaaaaaaaaaaa1'), 'wrong order token not counted');
reset role; create temp table tk as select ref, access_token from public.orders; grant select on tk to anon; set role anon;
select pg_temp.ok(public.ad_order((select id from public.home_ads where title = 'Sikwate'), 'TBB-1', (select access_token from tk where ref = 'TBB-1'), 'sessaaaaaaaaaaaa1'), 'order after a tap counted');
select pg_temp.ok(not public.ad_order((select id from public.home_ads where title = 'Sikwate'), 'TBB-1', (select access_token from tk where ref = 'TBB-1'), 'sessaaaaaaaaaaaa1'), 'same order not counted twice');
select pg_temp.ok(not public.ad_order((select id from public.home_ads where title = 'Sikwate'), 'TBB-2', (select access_token from tk where ref = 'TBB-2'), 'sessbbbbbbbbbbbb2'), 'visitor who only saw the ad (no tap) not counted');
select pg_temp.ok(not public.ad_order((select id from public.home_ads where title = 'Sikwate'), 'TBB-OLD', (select access_token from tk where ref = 'TBB-OLD'), 'sessaaaaaaaaaaaa1'), 'old order not counted');
select pg_temp.fails($$select public.home_ad_results()$$, 'customers cannot read results');
reset role;

-- results
set role authenticated; set test.owner = 'no';
select pg_temp.fails($$select public.home_ad_results()$$, 'staff who are not the Owner cannot read results');
set test.owner = 'yes';
create temp table rr as select e from jsonb_array_elements(public.home_ad_results()) e where e->>'id' = (select id::text from public.home_ads where title = 'Sikwate');
select pg_temp.ok((e->>'views')::int = 2 and (e->>'taps')::int = 1 and (e->>'tap_rate')::numeric = 50 and (e->>'phone_views')::int = 1 and (e->>'pc_views')::int = 1, 'results: views, taps, tap rate, phone/PC') from rr;
select pg_temp.ok((e->>'orders')::int = 1 and (e->>'sales')::int = 195 and (e->>'order_rate')::numeric = 100, 'results: orders and ₱ from taps') from rr;
select pg_temp.ok((e->'store'->>'orders')::int = 3 and (e->'store'->>'before_orders')::int = 1, 'results: all store orders while it ran vs the same time before') from rr;
select pg_temp.ok(e->>'verdict' = 'too_early' and jsonb_array_length(e->'daily') = 1 and (e->>'on_now')::boolean, 'results: verdict waits for 100 views; day list') from rr;
reset role;
update public.orders set status = 'cancelled' where ref = 'TBB-1';
set role authenticated; set test.owner = 'yes';
select pg_temp.ok((select (e->>'orders')::int = 0 from jsonb_array_elements(public.home_ad_results((select id from public.home_ads where title = 'Sikwate'))) e), 'cancelled order drops out of the results');
-- delete removes its numbers too
delete from public.home_ads where title = 'Sikwate';
reset role;
select pg_temp.ok((select count(*) from public.home_ad_events) = 0 and (select count(*) from public.home_ad_orders) = 0, 'deleting an ad removes its numbers; orders stay');
select pg_temp.ok((select count(*) from public.orders) = 4, 'orders untouched');
set role anon;
select pg_temp.ok((select home_menu_slides from public.store_settings where id = 1), 'signature drink slides switch readable, on by default');
reset role;
