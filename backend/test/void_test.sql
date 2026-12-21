\set ON_ERROR_STOP 0
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, false) $$;
set role authenticated;
-- cashier cannot void
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
do $$ begin update public.orders set voided_at = now(), void_reason = 'wrong item' where ref = 'TBB-1'; raise notice 'FAIL cashier voided'; exception when insufficient_privilege then raise notice 'ok cashier blocked'; end $$;
-- owner void without reason fails
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
do $$ begin update public.orders set voided_at = now() where ref = 'TBB-1'; raise notice 'FAIL void with no reason'; exception when others then raise notice 'ok reason needed'; end $$;
update public.orders set voided_at = now(), void_reason = '  customer double order ' where ref = 'TBB-1';
do $$ declare r record; begin select * into r from public.orders where ref = 'TBB-1';
  if r.voided_by_name = 'Cayman' and r.void_reason = 'customer double order' then raise notice 'ok owner voided, name stamped'; else raise notice 'FAIL stamp %', r; end if; end $$;
-- cashier cannot edit a voided order, but cashier can still edit others
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
do $$ begin update public.orders set status = 'completed' where ref = 'TBB-1'; raise notice 'FAIL cashier changed voided'; exception when insufficient_privilege then raise notice 'ok voided order locked'; end $$;
update public.orders set status = 'completed' where ref = 'TBB-2';
do $$ begin if (select status from public.orders where ref = 'TBB-2') = 'completed' then raise notice 'ok normal edit works'; else raise notice 'FAIL normal edit'; end if; end $$;
-- manager with void can un-void
select pg_temp.as_user('00000000-0000-0000-0000-000000000004');
update public.orders set voided_at = null where ref = 'TBB-1';
do $$ declare r record; begin select * into r from public.orders where ref = 'TBB-1';
  if r.voided_at is null and r.void_reason is null then raise notice 'ok manager un-voided'; else raise notice 'FAIL unvoid'; end if; end $$;
-- activity log shows the void and un-void
reset role;
do $$ declare n int; begin select count(*) into n from public.activity_log where table_name = 'orders' and changes ? 'voided_at';
  if n = 2 then raise notice 'ok activity log has void + un-void'; else raise notice 'FAIL activity rows %', n; end if; end $$;
-- receipt settings: cashier reads, cannot update; owner updates
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
do $$ declare n int; begin select count(*) into n from public.receipt_settings; if n = 1 then raise notice 'ok cashier reads receipt settings'; else raise notice 'FAIL read'; end if;
  update public.receipt_settings set tin = 'x'; get diagnostics n = row_count; if n = 0 then raise notice 'ok cashier cannot update'; else raise notice 'FAIL cashier updated'; end if; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
do $$ declare n int; begin update public.receipt_settings set footer = 'Salamat'; get diagnostics n = row_count; if n = 1 then raise notice 'ok owner updates'; else raise notice 'FAIL owner'; end if; end $$;
