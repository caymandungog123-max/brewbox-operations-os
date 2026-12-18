-- Checks for 20261218_crm.sql. Prints "ok  ..." per check and PASSED at the end; raises on failure. No text is ever sent here:
-- the sender is an edge function, and net.http_post is a local stand-in that only records the call.
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', what; end if; raise notice 'ok  %', what; end $$;
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;

-- staff for these checks: SMS person, insights person, data person, help person
insert into public.admins (user_id, email, name, role, perms) values
 ('00000000-0000-0000-0000-0000000000d1', 'sms@x.ph', 'Judy', 'custom', '{sms}'),
 ('00000000-0000-0000-0000-0000000000d2', 'ins@x.ph', 'Rhoyd', 'custom', '{insights}'),
 ('00000000-0000-0000-0000-0000000000d3', 'data@x.ph', 'Cherry', 'custom', '{data_feeds}'),
 ('00000000-0000-0000-0000-0000000000d4', 'help@x.ph', 'Cristy', 'custom', '{support}');
select pg_temp.ok(true, 'team accounts accept the new areas sms, insights, data_feeds, support');

-- 1. Fresh install: everything off, test mode, nothing queued when someone joins.
select pg_temp.ok((select not sms_on and sms_mode = 'test' and cost_centavos = 56 and monthly_budget_centavos = 50000 from public.crm_settings), 'starts OFF, in TEST mode, P0.56 per text, P500 budget');
select pg_temp.ok((select bool_and(not enabled) and count(*) = 7 from public.sms_automations), '7 automations, all off');
select pg_temp.ok((select count(*) >= 10 from public.sms_templates), 'prebuilt season library is there');
insert into public.customers (id, name, phone, marketing_opt_in) values ('00000000-0000-0000-0000-000000000c01', 'Ana Reyes', '09170000001', true);
select pg_temp.ok((select count(*) = 0 from public.sms_log), 'no text while SMS is off');
select pg_temp.ok((select count(*) = 1 from public.crm_activity where line like 'Ana joined%'), 'joining is narrated in the activity feed');

-- 2. Only the Owner flips the master switch, goes live, or changes price and budget.
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
do $$ begin update public.crm_settings set sms_on = true where id = 1; raise exception 'FAIL: staff turned SMS on';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok  SMS staff cannot turn texts on'; end $$;
do $$ begin update public.crm_settings set monthly_budget_centavos = 999999 where id = 1; raise exception 'FAIL: staff changed budget';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok  SMS staff cannot change the budget'; end $$;
update public.sms_automations set enabled = true where key in ('welcome', 'tier_gold', 'points_milestone', 'new_promo', 'season');
select pg_temp.ok((select count(*) = 5 from public.sms_automations where enabled and updated_by = 'Judy'), 'SMS staff can switch automations on (name saved)');
do $$ begin update public.sms_automations set kind = 'member' where key = 'new_promo'; raise exception 'FAIL: staff changed the kind';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok  staff cannot turn a promo text into a member text'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.ok((select count(*) = 0 from public.sms_automations), 'a cashier sees no automations');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
update public.crm_settings set sms_on = true, quiet_from = 0, quiet_to = 0 where id = 1;   -- no quiet hours, so the checks don't depend on the clock
reset role;
select pg_temp.ok((select sms_on and updated_by = 'Cayman' from public.crm_settings), 'Owner turns texts on (still TEST mode)');
select pg_temp.ok((select count(*) = 1 from public.crm_activity where line = 'Cayman turned automatic texts ON.'), 'the switch is narrated');

-- 3. Welcome: name and card filled in, once, plain characters = 1 part.
insert into public.customers (id, name, phone, marketing_opt_in) values ('00000000-0000-0000-0000-000000000c02', 'Ben Cruz', '09170000002', false);
select pg_temp.ok((select count(*) = 1 from public.sms_log where kind = 'welcome' and phone = '09170000002' and status = 'queued'), 'welcome text queued for a new member');
select pg_temp.ok((select message like 'Hi Ben! Congratulations%' and message like '%TBB%' and message not like '%{%' and parts = 1 from public.sms_log where kind = 'welcome'), 'first name and card number filled in, 1 part');
update public.customers set sms_opt_out = true where id = '00000000-0000-0000-0000-000000000c01';
insert into public.points_ledger (customer_id, delta, reason) values ('00000000-0000-0000-0000-000000000c01', 60, 'test');
select pg_temp.ok((select count(*) = 0 from public.sms_log where customer_id = '00000000-0000-0000-0000-000000000c01'), 'a member marked "no texts" gets none');
update public.customers set sms_opt_out = false where id = '00000000-0000-0000-0000-000000000c01';

-- 4. Points milestones: once each, the highest crossed when jumping.
insert into public.points_ledger (customer_id, delta, reason) values ('00000000-0000-0000-0000-000000000c02', 60, 'order');   -- 50 -> 110
select pg_temp.ok((select count(*) = 1 from public.sms_log where kind = 'points_milestone' and ref = '100' and message like '%110 Brew Box points (worth P55)%'), 'crossing 100 points queues one text with balance and peso value');
insert into public.points_ledger (customer_id, delta, reason) values ('00000000-0000-0000-0000-000000000c02', -20, 'redeem');
insert into public.points_ledger (customer_id, delta, reason) values ('00000000-0000-0000-0000-000000000c02', 20, 'order');   -- back over 100
select pg_temp.ok((select count(*) = 1 from public.sms_log where kind = 'points_milestone' and ref = '100'), 'the 100 milestone is never texted twice');
insert into public.points_ledger (customer_id, delta, reason) values ('00000000-0000-0000-0000-000000000c02', 400, 'order');  -- 110 -> 510
select pg_temp.ok((select count(*) = 1 from public.sms_log where kind = 'points_milestone' and ref = '500') and (select count(*) = 0 from public.sms_log where ref = '250'), 'a big jump texts only the highest milestone passed');

-- 5. Tier moves: up = text (if that tier's text is on), down = no text.
insert into public.tier_log (customer_id, old_tier, new_tier) values ('00000000-0000-0000-0000-000000000c02', 'silver', 'gold');
select pg_temp.ok((select count(*) = 1 from public.sms_log where kind = 'tier_gold' and message like 'Congrats Ben! You are now a GOLD%'), 'moving up to Gold queues the Gold text');
insert into public.tier_log (customer_id, old_tier, new_tier) values ('00000000-0000-0000-0000-000000000c02', 'gold', 'platinum');
select pg_temp.ok((select count(*) = 0 from public.sms_log where kind = 'tier_platinum'), 'Platinum text is off, so nothing queued');
insert into public.tier_log (customer_id, old_tier, new_tier) values ('00000000-0000-0000-0000-000000000c02', 'platinum', 'gold');
select pg_temp.ok((select count(*) = 1 from public.sms_log where kind like 'tier_%'), 'moving down sends nothing');
select pg_temp.ok((select count(*) = 1 from public.crm_activity where line = 'Ben moved down to Gold.'), 'moving down is narrated');

-- 6. Seasonal campaign: only to members who said yes to promos, featured menu items filled in, sent once.
insert into public.customers (id, name, phone, marketing_opt_in, tier) values ('00000000-0000-0000-0000-000000000c03', 'Cara Lim', '09170000003', true, 'gold');
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
insert into public.sms_seasons (name, theme, message, product_ids, status, send_at)
  values ('Christmas 2026', 'christmas', (select message from public.sms_templates where id = 'christmas'), array['sikwate','spanish-latte'], 'scheduled', now() - interval '1 minute');
reset role;
select private.crm_tick();
select pg_temp.ok((select count(*) = 2 from public.sms_log where kind = 'season'), 'campaign queued for the 2 opted-in members (not Ben)');
select pg_temp.ok((select message = 'Maayong Pasko, Cara! Warm up the season with Sikwate & Spanish Latte from The Brew Box. Order: thebrewbox.onrender.com' from public.sms_log where kind = 'season' and phone = '09170000003'), 'menu items and first name filled in');
select pg_temp.ok((select status = 'sent' and recipients = 2 from public.sms_seasons), 'campaign marked sent with 2 recipients');
select private.crm_tick();
select pg_temp.ok((select count(*) = 2 from public.sms_log where kind = 'season'), 'a second tick sends nothing again');
select pg_temp.ok((select count(*) >= 1 from net.calls where body ->> 'action' = 'run'), 'the tick wakes the sender when texts are due');
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
do $$ begin update public.sms_seasons set message = 'changed' where name = 'Christmas 2026'; raise exception 'FAIL: edited a sent campaign';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok  a sent campaign cannot be edited'; end $$;
reset role;

-- 7. Gold-only campaign reaches Gold only.
insert into public.sms_seasons (name, message, tiers, status, send_at) values ('Gold night', 'Hi {name}, Gold members get a free upsize tonight!', array['gold'], 'scheduled', now());
select private.crm_tick();
select pg_temp.ok((select recipients = 1 from public.sms_seasons where name = 'Gold night'), 'tier-only campaign reaches only that tier');

-- 8. New promo: only promos that go live after the switch was turned on; once.
update public.sms_automations set enabled_at = now() - interval '1 hour' where key = 'new_promo';
insert into public.promos (title, body, created_at, starts_at) values ('Old promo', 'x', now() - interval '2 days', now() - interval '2 days');
insert into public.promos (title, body) values ('Ube Week', '2nd Ube Latte half price.');
select private.crm_tick(); select private.crm_tick();
select pg_temp.ok((select count(*) = 2 from public.sms_log where kind = 'new_promo'), 'new promo texted once to the 2 opted-in members');
select pg_temp.ok((select bool_and(message like 'The Brew Box: Ube Week! 2nd Ube Latte half price. Order:%') from public.sms_log where kind = 'new_promo'), 'promo title and details filled in');
select pg_temp.ok((select count(*) = 0 from public.sms_log l join public.promos p on p.id::text = l.ref where p.title = 'Old promo'), 'a promo that was already live before the switch is not blasted');

-- 9. Quiet hours: promo texts wait for morning, member texts don't.
update public.crm_settings set quiet_from = 21, quiet_to = 8 where id = 1;
select pg_temp.ok(extract(hour from private.sms_after_quiet('2026-12-18 23:30+08') at time zone 'Asia/Manila') = 8
  and private.sms_after_quiet('2026-12-18 23:30+08')::date = '2026-12-19'
  and private.sms_after_quiet('2026-12-19 05:00+08') = '2026-12-19 08:00+08'
  and private.sms_after_quiet('2026-12-19 14:00+08') = '2026-12-19 14:00+08', 'promo texts at night wait until 8 AM Manila');
select pg_temp.ok(private.sms_parts(repeat('a', 160)) = 1 and private.sms_parts(repeat('a', 161)) = 2 and private.sms_parts('Only ₱50!') = 1 and private.sms_parts(repeat('₱', 71)) = 2, 'parts: 160 plain characters, 70 with a peso sign or emoji');

-- 10. Sender claims each text once; cost report by day, month, year.
select pg_temp.ok((select count(*) from public.sms_claim(3)) = 3, 'sender claims 3 texts');
select pg_temp.ok((select count(*) = 3 from public.sms_log where status = 'sending'), 'claimed texts are marked sending, so a second sender skips them');
update public.sms_log set status = 'sent', cost_centavos = 56, sent_at = now() where status = 'sending';
update public.sms_log set status = 'test', cost_centavos = 56 where id = (select min(id) from public.sms_log where status = 'queued');
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select pg_temp.ok((select (r -> 'today' ->> 'centavos')::int = 168 and (r -> 'month' ->> 'sent')::int = 3 and (r -> 'year' ->> 'centavos')::int = 168
  and (r -> 'today' ->> 'test_centavos')::int = 56 and jsonb_array_length(r -> 'days') = 30 and jsonb_array_length(r -> 'months') = 12 from public.sms_costs() r),
  'cost report: P1.68 today/month/year for 3 texts, test texts counted apart');
select pg_temp.ok(public.sms_month_spend() = 168, 'month spend for the budget check');
select pg_temp.ok((select (r ->> 'reach')::int = 2 from public.sms_audience('{}') r) and (select (r ->> 'reach')::int = 1 from public.sms_audience(array['gold']) r), 'audience count: 2 members said yes to promos, 1 of them Gold');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
do $$ begin perform public.sms_costs(); raise exception 'FAIL: cashier read costs';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok  a cashier cannot read text costs'; end $$;
select pg_temp.ok((select count(*) = 0 from public.sms_log), 'a cashier sees no text log');
reset role;
set role anon;
do $$ begin perform 1 from public.sms_log; raise exception 'FAIL: anon read sms log';
exception when insufficient_privilege then raise notice 'ok  the public cannot read the text log'; end $$;
reset role;
do $$ begin perform public.sms_claim(1); end $$; -- service/owner only in real life; anon/auth have no execute:
set role authenticated;
do $$ begin perform public.sms_claim(1); raise exception 'FAIL: staff claimed texts';
exception when insufficient_privilege then raise notice 'ok  only the server can claim texts to send'; end $$;
reset role;

-- 11. Customer brain: sales, repeat rate, favourites, stages, forecast, notes.
insert into public.orders (ref, customer_name, phone, items, subtotal, total, payment_status, customer_id, created_at, paid_at) values
 ('R1', 'Ben', '09170000002', '[{"id":"spanish-latte","name":"Spanish Latte","qty":2,"total":300}]', 300, 300, 'paid', '00000000-0000-0000-0000-000000000c02', now() - interval '3 days', now() - interval '3 days'),
 ('R2', 'Ben', '09170000002', '[{"id":"spanish-latte","name":"Spanish Latte","qty":1,"total":150},{"id":"sikwate","name":"Sikwate","qty":1,"total":120}]', 270, 270, 'paid', null, now() - interval '1 day', now() - interval '1 day'),
 ('R3', 'Cara', '09170000003', '[{"id":"ube-latte","name":"Ube Latte","qty":1,"total":170}]', 170, 170, 'pay_at_counter', '00000000-0000-0000-0000-000000000c03', now() - interval '45 days', null),
 ('R4', 'Walk-in', '09990000000', '[{"id":"sikwate","name":"Sikwate","qty":1,"total":120}]', 120, 120, 'paid', null, now() - interval '2 days', now() - interval '2 days'),
 ('T1', 'Test', '09170000002', '[{"id":"sikwate","name":"Sikwate","qty":9,"total":999}]', 999, 999, 'paid', '00000000-0000-0000-0000-000000000c02', now(), now());
update public.orders set is_test = true where ref = 'T1';
update public.customers set tier = 'gold' where name = 'Ben Cruz'; -- live: the tier trigger does this
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
create temp table b as select public.crm_brain(30) j;
select pg_temp.ok((select (j -> 'kpis' ->> 'sales')::int = 690 and (j -> 'kpis' ->> 'orders')::int = 3 and (j -> 'kpis' ->> 'avg_basket')::int = 230 from b), 'sales P690 from 3 real orders (test order left out)');
select pg_temp.ok((select (j -> 'kpis' ->> 'repeat_rate')::numeric = 100 and (j -> 'kpis' ->> 'active_members')::int = 1 from b), 'order without member id is matched by phone; repeat rate 100%');
select pg_temp.ok((select j -> 'items' -> 0 ->> 'name' = 'Spanish Latte' and (j -> 'items' -> 0 ->> 'qty')::int = 3 from b), 'favourite item: Spanish Latte x3');
select pg_temp.ok((select p ->> 'fav' = 'Spanish Latte' and p ->> 'stage' = 'loyal' and (p ->> 'orders')::int = 2 and (p ->> 'basket')::int = 285
  from b, jsonb_array_elements(j -> 'people') p where p ->> 'name' = 'Ben Cruz'), 'Ben: 2 orders, P285 basket, favourite Spanish Latte, Loyal (Gold)');
select pg_temp.ok((select p ->> 'stage' = 'at_risk' from b, jsonb_array_elements(j -> 'people') p where p ->> 'name' = 'Cara Lim'), 'Cara: last order 45 days ago = At risk');
select pg_temp.ok((select p ->> 'stage' = 'never' from b, jsonb_array_elements(j -> 'people') p where p ->> 'name' = 'Ana Reyes'), 'Ana: never ordered');
select pg_temp.ok((select jsonb_array_length(j -> 'daily') = 30 and jsonb_array_length(j -> 'forecast') = 7 and jsonb_array_length(j -> 'hours') = 18 from b), '30-day sales line, 7-day forecast, hours chart');
select pg_temp.ok((select exists (select 1 from jsonb_array_elements_text(j -> 'notes') n where n like '1 member hasn''t ordered in 30 to 60 days%') from b), 'plain-language note about members at risk');
select pg_temp.ok((select jsonb_array_length(j -> 'activity') > 0 from b), 'activity feed included');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
do $$ begin perform public.crm_brain(30); raise exception 'FAIL: sms-only staff read insights';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok  insights need the Insights area'; end $$;
reset role;
select pg_temp.ok((select (public.crm_brain_system(30) -> 'kpis' ->> 'sales')::int = 690), 'the scheduled email gets the same numbers');

-- 12. Data emails: data person sets the schedule but can't touch money switches.
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
update public.crm_settings set export_every = 'daily', export_email = 'ai@brewbox.ph' where id = 1;
do $$ begin update public.crm_settings set sms_mode = 'live' where id = 1; raise exception 'FAIL: data staff went live';
exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok  data staff cannot switch texts to LIVE'; end $$;
reset role;
select pg_temp.ok((select export_every = 'daily' and export_email = 'ai@brewbox.ph' from public.crm_settings), 'data person sets a daily email');

-- 13. Help & calls area: reads help requests and calls; not the text log.
insert into public.support_requests (name, phone, topic, message) values ('Dan', '09170000009', 'order', 'Where is my order?');
insert into public.support_calls (name, phone) values ('Dan', '09170000009');
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000000d4');
select pg_temp.ok((select count(*) = 1 from public.support_requests) and (select count(*) = 1 from public.support_calls), 'Help area sees help requests and store calls');
update public.support_requests set status = 'done', handled_at = now() where name = 'Dan';
update public.support_calls set status = 'answered', called_back_at = now() where name = 'Dan';
do $$ begin update public.support_calls set phone = '09999999999' where name = 'Dan'; raise exception 'FAIL: staff changed a caller number';
exception when insufficient_privilege then raise notice 'ok  staff can only mark calls, not change the caller'; end $$;
select pg_temp.ok((select count(*) = 0 from public.sms_log), 'Help area does not see the text log');
reset role;
select pg_temp.ok((select count(*) = 1 from public.crm_activity where line like 'Help request #% was answered after%'), 'answering a help request is narrated');

-- 14. Turning texts off stops new ones.
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
update public.crm_settings set sms_on = false where id = 1;
reset role;
insert into public.customers (name, phone) values ('Eve', '09170000005');
select pg_temp.ok((select count(*) = 0 from public.sms_log where phone = '09170000005'), 'master switch OFF: no new texts');

do $$ begin raise notice 'PASSED'; end $$;
