-- Scheduled maintenance checks. Each statement is its own transaction, so now() moves on between them.
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$ begin
  if c then raise notice 'PASSED %', m; else raise notice 'FAIL %', m; end if; end $$;
create or replace function pg_temp.fails(q text, m text) returns void language plpgsql as $$ begin
  begin execute q; raise notice 'FAIL % (it was allowed)', m; exception when others then raise notice 'PASSED % (%)', m, sqlerrm; end; end $$;
create or replace function pg_temp.st() returns public.store_settings language sql as $$ select * from public.store_settings where id = 1 $$;

-- staff schedule one that runs now
set role authenticated; set test.perm = 'store';
insert into public.maintenance_windows (title, details, starts_at, ends_at) values ('  Payment upgrade  ', E'New PayMongo checkout\nFaster menu', now() - interval '1 minute', now() + interval '1 hour');
reset role;
select pg_temp.ok((pg_temp.st()).maintenance and not (pg_temp.st()).ordering_open, 'a running window turns maintenance on and ordering off at once');
select pg_temp.ok((pg_temp.st()).maintenance_msg = 'Payment upgrade' and (pg_temp.st()).maintenance_window_id is not null, 'title trimmed and copied to the old message field');
select pg_temp.ok((pg_temp.st()).maintenance_until = (select ends_at from public.maintenance_windows where title = 'Payment upgrade'), 'back-by time is the window end');
set role anon;
select pg_temp.ok((select count(*) from public.maintenance_windows) = 1, 'customers can read the schedule');
select pg_temp.fails($$insert into public.maintenance_windows (title, starts_at, ends_at) values ('Hack', now(), now() + interval '1 hour')$$, 'customers cannot add maintenance');
select pg_temp.fails($$select public.maintenance_now()$$, 'customers cannot run the check function');
reset role;
set role authenticated; set test.perm = '';
select pg_temp.fails($$insert into public.maintenance_windows (title, starts_at, ends_at) values ('Hack', now() + interval '5 hours', now() + interval '6 hours')$$, 'staff without Store settings cannot add');
with u as (update public.maintenance_windows set title = 'xxx' returning 1) select pg_temp.ok((select count(*) from u) = 0, 'staff without Store settings cannot edit');
set test.perm = 'store';
select pg_temp.fails($$insert into public.maintenance_windows (title, starts_at, ends_at) values ('Overlap', now() + interval '30 minutes', now() + interval '2 hours')$$, 'two windows at the same time refused');
select pg_temp.fails($$insert into public.maintenance_windows (title, starts_at, ends_at) values ('Backwards', now() + interval '5 hours', now() + interval '4 hours')$$, 'end before start refused');
select pg_temp.fails($$insert into public.maintenance_windows (title, starts_at, ends_at) values ('Too long', now() + interval '5 hours', now() + interval '4 days')$$, 'longer than 3 days refused');
select pg_temp.fails($$insert into public.maintenance_windows (title, starts_at, ends_at) values ('Past', now() - interval '3 hours', now() - interval '2 hours')$$, 'a time already passed refused');
select pg_temp.fails($$insert into public.maintenance_windows (title, starts_at, ends_at) values ('  ', now() + interval '5 hours', now() + interval '6 hours')$$, 'empty title refused');
-- a progress note
update public.maintenance_windows set progress = progress || jsonb_build_array(jsonb_build_object('text', '  Checkout done, now testing  ')) where title = 'Payment upgrade';
select pg_temp.ok((select progress->0->>'text' = 'Checkout done, now testing' and (progress->0->>'at') is not null from public.maintenance_windows where title = 'Payment upgrade'), 'progress note trimmed and time-stamped');
-- extend by 30 minutes: back-by follows
update public.maintenance_windows set ends_at = ends_at + interval '30 minutes' where title = 'Payment upgrade';
reset role;
select pg_temp.ok((pg_temp.st()).maintenance_until = (select ends_at from public.maintenance_windows where title = 'Payment upgrade'), 'extending moves the back-by time');
-- finish now
set role authenticated; set test.perm = 'store';
update public.maintenance_windows set finished_at = now() where title = 'Payment upgrade';
reset role;
select pg_temp.ok(not (pg_temp.st()).maintenance and (pg_temp.st()).ordering_open and (pg_temp.st()).maintenance_window_id is null, 'finish now: maintenance off, ordering open again');
select pg_temp.ok((select finished_at <= now() from public.maintenance_windows where title = 'Payment upgrade'), 'finished time recorded');
set role anon;
select pg_temp.ok((select count(*) from public.maintenance_windows where finished_at is not null) = 1, 'customers still see the finished one (done)');
reset role;
set role authenticated; set test.perm = 'store';
select pg_temp.fails($$update public.maintenance_windows set finished_at = null where title = 'Payment upgrade'$$, 'a finished maintenance cannot be reopened');
select pg_temp.fails($$update public.maintenance_windows set ends_at = now() + interval '9 hours' where title = 'Payment upgrade'$$, 'a finished maintenance keeps its times');
-- ordering was paused before: it stays paused after
reset role;
update public.store_settings set ordering_open = false where id = 1;
set role authenticated; set test.perm = 'store';
insert into public.maintenance_windows (title, starts_at, ends_at) values ('Menu photos', now(), now() + interval '20 minutes');
update public.maintenance_windows set finished_at = now() where title = 'Menu photos';
reset role;
select pg_temp.ok(not (pg_temp.st()).maintenance and not (pg_temp.st()).ordering_open, 'ordering stays paused if it was paused before maintenance');
update public.store_settings set ordering_open = true where id = 1;
-- a notice-only window does not stop orders
set role authenticated; set test.perm = 'store';
insert into public.maintenance_windows (title, starts_at, ends_at, pause_orders) values ('New look for the menu', now(), now() + interval '20 minutes', false);
reset role;
select pg_temp.ok(not (pg_temp.st()).maintenance and (pg_temp.st()).ordering_open, 'notice-only window keeps ordering open');
-- cancel: customers no longer see it
set role authenticated; set test.perm = 'store';
update public.maintenance_windows set status = 'cancelled' where title = 'New look for the menu';
set role anon;
select pg_temp.ok((select count(*) from public.maintenance_windows where title = 'New look for the menu') = 0, 'a cancelled maintenance is hidden from customers');
reset role;
-- upcoming: off until its start, then on at the next check
set role authenticated; set test.perm = 'store';
insert into public.maintenance_windows (title, starts_at, ends_at) values ('Server move', now() + interval '2 seconds', now() + interval '1 hour');
reset role;
select pg_temp.ok(not (pg_temp.st()).maintenance, 'an upcoming window does not stop orders yet');
select pg_sleep(3);
set role service_role;
select pg_temp.ok((public.maintenance_now()->>'maintenance')::boolean, 'at its start time the checkout check turns it on');
reset role;
select pg_temp.ok((pg_temp.st()).maintenance and not (pg_temp.st()).ordering_open, 'store switch on after the start time');
update public.maintenance_windows set status = 'cancelled' where title = 'Server move';
select pg_temp.ok(not (pg_temp.st()).maintenance and (pg_temp.st()).ordering_open, 'cancelling a running one ends it');
-- an old-style manual switch (no window) is left alone by the schedule
update public.store_settings set maintenance = true where id = 1;
select private.maintenance_sync();
select pg_temp.ok((pg_temp.st()).maintenance, 'manual maintenance without a window is not switched off by the schedule');
update public.store_settings set maintenance = false where id = 1;
select pg_temp.ok((pg_temp.st()).ordering_open, 'manual maintenance off reopens');
set role authenticated; set test.perm = 'store';
select pg_temp.fails($$delete from public.maintenance_windows$$, 'staff cannot delete maintenance records');
reset role;
