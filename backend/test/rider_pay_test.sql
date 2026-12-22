-- Checks for 20261222c_rider_pay.sql. Prints PASS/FAIL notices.
create or replace function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin if cond then raise notice 'PASS %', what; else raise notice 'FAIL %', what; end if; end $$;
\set R1 '''00000000-0000-0000-0000-000000000003'''
\set R2 '''00000000-0000-0000-0000-000000000004'''
\set OW '''00000000-0000-0000-0000-000000000001'''
select pg_temp.ok((select count(*) from rider_earnings) = 2, 'backfill: 2 old deliveries, cancelled one skipped');
select pg_temp.ok((select amount from rider_earnings where ref = 'OLD-1') = 50, 'backfill: 100% of ₱50 fee');
select pg_temp.ok((select release_at <= now() from rider_earnings where ref = 'OLD-1'), 'backfill: old pay already released');
-- release time rule: Manila day + 1 at 13:00
select pg_temp.ok(private.rider_release_at('2026-12-22 15:30+00', 1, '13:00') = '2026-12-23 13:00+08', 'release: 11:30 PM Manila Dec 22 -> Dec 23 1 PM');
select pg_temp.ok(private.rider_release_at('2026-12-22 17:30+00', 1, '13:00') = '2026-12-24 13:00+08', 'release: 1:30 AM Manila Dec 23 -> Dec 24 1 PM');
-- new delivery
insert into orders (ref, rider_id, delivery_fee, status) values ('N-1', :R1, 60, 'ready');
select pg_temp.ok(not exists (select 1 from rider_earnings where ref = 'N-1'), 'not delivered yet: no earning');
update orders set status = 'completed', delivered_at = now() where ref = 'N-1';
select pg_temp.ok((select amount from rider_earnings where ref = 'N-1') = 60 and (select release_at > now() from rider_earnings where ref = 'N-1'), 'delivered: ₱60 waiting until release');
-- share change only affects new ones
update store_settings set rider_share_pct = 80, rider_payout_days = 0, rider_payout_time = '00:00';
insert into orders (ref, rider_id, delivery_fee, status, delivered_at) values ('N-2', :R1, 55, 'completed', now() - interval '1 day');
select pg_temp.ok((select amount from rider_earnings where ref = 'N-2') = 44 and (select amount from rider_earnings where ref = 'N-1') = 60, '80% share applies to new deliveries only (₱44)');
select pg_temp.ok((select release_at <= now() from rider_earnings where ref = 'N-2'), 'same-day 12 AM release already passed');
-- fee corrected while unpaid
update orders set delivery_fee = 65 where ref = 'N-1';
select pg_temp.ok((select amount from rider_earnings where ref = 'N-1') = 65, 'fee changed before payout: earning follows');
-- void before payout
insert into orders (ref, rider_id, delivery_fee, status, delivered_at) values ('N-3', :R1, 30, 'completed', now() - interval '2 days');
update orders set voided_at = now() where ref = 'N-3';
select pg_temp.ok((select void from rider_earnings where ref = 'N-3'), 'voided order: earning taken back');
-- payout: released only (OLD-1 50, OLD-2 0 skipped, N-2 44) = 94
select pg_temp.ok((select amount from rider_payout_make(:R1, 'cash', false, :OW, 'Cayman', null, null, null, null, null)) = 94, 'cash payout of released pay = ₱94');
select pg_temp.ok((select status from rider_payouts order by id desc limit 1) = 'awaiting_signature', 'cash without signature waits for the rider to sign');
do $$ begin perform public.rider_payout_make('00000000-0000-0000-0000-000000000003', 'cash', false, null, null, null, null, null, null, null); raise notice 'FAIL second payout should be refused';
exception when others then raise notice 'PASS no double pay: %', sqlerrm; end $$;
do $$ begin perform public.rider_payout_make('00000000-0000-0000-0000-000000000003', 'gcash', true, null, null, null, '', null, null, null); raise notice 'FAIL gcash needs proof';
exception when others then raise notice 'PASS gcash needs proof: %', sqlerrm; end $$;
select pg_temp.ok((select amount from rider_payout_make(:R1, 'gcash', true, :OW, 'Cayman', null, '1234567890123', '09171234567', 'p/r.jpg', 'early')) = 65, 'early GCash payout takes waiting ₱65');
select pg_temp.ok((select status from rider_payouts order by id desc limit 1) = 'paid', 'GCash with proof = paid');
-- paid earnings never change
update orders set delivery_fee = 999, voided_at = now() where ref = 'N-1';
select pg_temp.ok((select amount from rider_earnings where ref = 'N-1') = 65 and not (select void from rider_earnings where ref = 'N-1'), 'paid-out earning stays as paid');
-- cash paid needs signature (constraint)
do $$ begin update rider_payouts set status = 'paid' where method = 'cash'; raise notice 'FAIL cash paid without signature';
exception when check_violation then raise notice 'PASS cash cannot be paid without a signature'; end $$;
-- app roles can't touch the tables
set role authenticated;
do $$ begin perform 1 from rider_earnings; raise notice 'FAIL authenticated read rider_earnings'; exception when insufficient_privilege then raise notice 'PASS app users cannot read earnings'; end $$;
do $$ begin perform public.rider_payout_make('00000000-0000-0000-0000-000000000003', 'cash', true, null, null, 's.png', null, null, null, null); raise notice 'FAIL authenticated can make payout';
exception when insufficient_privilege then raise notice 'PASS app users cannot make payouts'; end $$;
reset role;
-- messages
insert into rider_messages (kind, title, body, needs_ack) values ('memo', 'Helmet rule', 'Wear it.', true);
insert into rider_message_reads (message_id, rider_id) select id, :R1 from rider_messages;
select pg_temp.ok((select count(*) from rider_message_reads) = 1, 'message read mark saved');
-- audit trigger with an actor
select set_config('request.jwt.claims', '{"role":"service_role"}', false), set_config('request.headers', '{"x-tbb-actor":"00000000-0000-0000-0000-000000000001"}', false);
insert into rider_messages (kind, title, body) values ('announcement', 'Hi', 'All riders');
select pg_temp.ok(exists (select 1 from activity_log where table_name = 'rider_messages' and actor_name = 'Cayman' and action = 'added'), 'owner announcement lands in the activity log');
