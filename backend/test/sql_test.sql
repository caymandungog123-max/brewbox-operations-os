-- Run after stub.sql + the migration. Every check raises on failure.
\set ON_ERROR_STOP 1
insert into public.admins (user_id, email) values ('00000000-0000-0000-0000-0000000000aa', 'owner@test');
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$ begin if not coalesce(c,false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok  %', msg; end $$;

set role service_role;
create temp table s (k text primary key, v jsonb);
-- join + me
insert into s select 'j', public.member_api('{"action":"join","name":"Cayman Dungog","phone":"09168666707","consent_version":"2026-12-02","marketing":true}');
select pg_temp.ok((select v->>'first_name' = 'Cayman' and (v->>'points')::int = 20 and v->>'card_no' ~ '^TBB-[A-Z2-9]{4}-[A-Z2-9]{4}$' and (v->>'is_owner')::boolean from s where k='j'), 'join gives welcome points, card number, first name');
select pg_temp.ok((select public.member_api('{"action":"join","name":"X","phone":"09168666707","consent_version":"x"}')->>'error' = 'exists'), 'same phone cannot join twice');
select pg_temp.ok((select public.member_api(jsonb_build_object('action','me','token',(select v->>'token' from s where k='j')))->>'phone' = '0916•••6707'), 'me masks the phone');
select pg_temp.ok((select public.member_api('{"action":"me","token":"11111111-1111-4111-8111-111111111111"}')->>'error' = 'not_found'), 'unknown token is refused');
-- family: up to 3
insert into s select 'f1', public.member_api(jsonb_build_object('action','family_add','token',(select v->>'token' from s where k='j'),'name','Ana Dungog'));
select pg_temp.ok((select v->>'invite_code' ~ '^[A-Z2-9]{8}$' from s where k='f1'), 'family invite code made');
select public.member_api(jsonb_build_object('action','family_add','token',(select v->>'token' from s where k='j'),'name','Ben Dungog'));
select public.member_api(jsonb_build_object('action','family_add','token',(select v->>'token' from s where k='j'),'name','Cel Dungog'));
select pg_temp.ok((select public.member_api(jsonb_build_object('action','family_add','token',(select v->>'token' from s where k='j'),'name','Dan Dungog'))->>'error' = 'family_full'), '4th family member refused (max 3)');
select pg_temp.ok((select public.member_api('{"action":"family_join","code":"ZZZZZZZZ"}')->>'error' = 'bad_code'), 'wrong family code refused');
insert into s select 'fj', public.member_api(jsonb_build_object('action','family_join','code',lower((select v->>'invite_code' from s where k='f1'))));
select pg_temp.ok((select v->>'me_name' = 'Ana Dungog' and not (v->>'is_owner')::boolean and v->>'email' is null and v->>'token' <> (select v->>'token' from s where k='j') from s where k='fj'), 'family member signs in with own token, sees shared card');
select pg_temp.ok((select public.member_api(jsonb_build_object('action','family_join','code',(select v->>'invite_code' from s where k='f1')))->>'error' = 'bad_code'), 'family code works only once');
select pg_temp.ok((select public.member_api(jsonb_build_object('action','marketing','token',(select v->>'token' from s where k='fj'),'marketing',false))->>'error' = 'owner_only'), 'family member cannot change the holder''s promo consent');
select pg_temp.ok((select public.member_api(jsonb_build_object('action','family_add','token',(select v->>'token' from s where k='fj'),'name','Eve'))->>'error' = 'owner_only'), 'family member cannot add people');
select pg_temp.ok((select jsonb_array_length(v->'family') = 3 from (select public.member_api(jsonb_build_object('action','me','token',(select v->>'token' from s where k='j'))) v) x), 'holder sees 3 family members');
-- passkeys
insert into s select 'c1', public.member_api(jsonb_build_object('action','challenge_new','kind','reg','challenge','abc','token',(select v->>'token' from s where k='fj')));
select pg_temp.ok((select public.member_api(jsonb_build_object('action','challenge_take','id',(select v->>'id' from s where k='c1')))->>'kind' = 'reg'), 'challenge can be taken once');
select pg_temp.ok((select public.member_api(jsonb_build_object('action','challenge_take','id',(select v->>'id' from s where k='c1')))->>'error' = 'expired'), 'challenge cannot be reused');
select pg_temp.ok((select public.member_api('{"action":"challenge_new","kind":"reg","challenge":"x"}')->>'error' = 'not_found'), 'registering a passkey needs a signed-in member');
select pg_temp.ok((select public.member_api(jsonb_build_object('action','pk_add','token',(select v->>'token' from s where k='fj'),'id','credX','public_key','pk','ch_customer',(select v->>'customer_id' from s where k='c1')))->>'error' = 'mismatch'), 'passkey cannot be saved to someone else than the challenge owner');
select pg_temp.ok((select (public.member_api(jsonb_build_object('action','pk_add','token',(select v->>'token' from s where k='fj'),'ch_customer',(select v->>'customer_id' from s where k='c1'),'ch_family',(select v->>'family_id' from s where k='c1'),'id','cred1','public_key','pk','counter',0,'transports','["internal"]'::jsonb))->>'passkeys')::int = 1), 'passkey saved for the family member');
select pg_temp.ok((select public.member_api('{"action":"pk_get","id":"cred1"}')->>'token' = (select v->>'token' from s where k='fj')), 'passkey signs in as that family member');
select pg_temp.ok((select public.member_api('{"action":"pk_get","id":"nope"}')->>'error' = 'not_found'), 'unknown passkey refused');
-- support
select pg_temp.ok((select (public.member_api('{"action":"support","name":"A","phone":"09170000009","topic":"order","message":"late"}')->>'ok')::boolean), 'support request saved');
select public.member_api('{"action":"support","name":"A","phone":"09170000009","topic":"order","message":"2"}'); select public.member_api('{"action":"support","name":"A","phone":"09170000009","topic":"order","message":"3"}');
select pg_temp.ok((select public.member_api('{"action":"support","name":"A","phone":"09170000009","topic":"order","message":"4"}')->>'error' = 'too_many'), 'support limited to 3 an hour per phone');
reset role;

-- Owner sets a tier; it is logged. Anonymous and non-admin users cannot.
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000aa', false);
update public.customers set tier = 'gold' where phone = '09168666707';
select pg_temp.ok((select tier = 'gold' and tier_since is not null from public.customers where phone = '09168666707'), 'admin sets Gold');
select pg_temp.ok((select count(*) = 1 and max(changed_by::text) = '00000000-0000-0000-0000-0000000000aa' from public.tier_log), 'tier change logged with who');
do $$ begin update public.customers set points = 999 where phone = '09168666707'; raise exception 'FAIL: admin changed points directly'; exception when insufficient_privilege then raise notice 'ok  points still cannot be edited directly'; end $$;
create temp table code as select public.admin_signin_code((select id from public.customers where phone = '09168666707')) c;
grant select on code to service_role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000bb', false);
update public.customers set tier = 'platinum' where phone = '09168666707';
select pg_temp.ok((select count(*) = 0 from public.customers), 'non-admin sees no members');
do $$ begin perform public.admin_signin_code(gen_random_uuid()); raise exception 'FAIL: non-admin made a code'; exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok  non-admin cannot make sign-in codes'; end $$;
reset role;
select pg_temp.ok((select tier = 'gold' from public.customers where phone = '09168666707'), 'non-admin update did nothing');
set role anon;
do $$ begin perform public.member_api('{"action":"me"}'); raise exception 'FAIL: anon ran member_api'; exception when insufficient_privilege then raise notice 'ok  website visitors cannot call member_api directly'; end $$;
do $$ begin perform 1 from public.member_passkeys; raise exception 'FAIL: anon read passkeys'; exception when insufficient_privilege then raise notice 'ok  visitors cannot read passkeys at all'; end $$;
do $$ begin perform 1 from public.customers; raise exception 'FAIL: anon read customers'; exception when insufficient_privilege then raise notice 'ok  visitors cannot read customers at all'; end $$;
do $$ begin insert into public.customers (name, phone, consent_privacy_at, consent_version) values ('x','09170000077',now(),'x'); raise exception 'FAIL: anon inserted'; exception when insufficient_privilege then raise notice 'ok  visitors cannot write customers'; end $$;
select pg_temp.ok((select count(*) = 1 from public.loyalty_settings), 'visitors can still read the public points rules');
reset role;

-- Counter code sign-in on a new phone
set role service_role;
select pg_temp.ok((select public.member_api('{"action":"code_signin","phone":"09168666707","code":"000000x"}')->>'error' = 'bad_code'), 'wrong counter code refused');
select pg_temp.ok((select public.member_api(jsonb_build_object('action','code_signin','phone','09168666707','code',(select c from code)))->>'tier_label' = 'Gold'), 'right counter code signs in and shows Gold card');
select pg_temp.ok((select public.member_api(jsonb_build_object('action','code_signin','phone','09168666707','code',(select c from code)))->>'error' = 'bad_code'), 'counter code works once');
-- holder removes a family member; family member deletes self; holder deletes all
select pg_temp.ok((select jsonb_array_length(public.member_api(jsonb_build_object('action','family_remove','token',(select v->>'token' from s where k='j'),'id',(select id from public.customer_family where name='Ben Dungog')))->'family') = 2), 'holder removes a family member');
select pg_temp.ok((select (public.member_api(jsonb_build_object('action','delete','token',(select v->>'token' from s where k='fj')))->>'deleted')::boolean), 'family member leaves');
select pg_temp.ok((select not exists (select 1 from public.member_passkeys)), 'their passkey goes too');
select pg_temp.ok((select (public.member_api(jsonb_build_object('action','delete','token',(select v->>'token' from s where k='j')))->>'deleted')::boolean), 'holder deletes membership');
select pg_temp.ok((select not exists (select 1 from public.customer_family) and not exists (select 1 from public.customers where phone='09168666707')), 'family rows go with it');
reset role;
select 'ALL SQL TESTS PASSED';
