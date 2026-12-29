create function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAIL: %', m; end if; end $$;
select pg_temp.ok(private.catering_size_clash('{"Hot 8 oz","Iced 12 oz"}') is null, '8+12 ok');
select pg_temp.ok(private.catering_size_clash('{"Hot 8 oz","Iced 16 oz"}') is null, '8+16 ok');
select pg_temp.ok(private.catering_size_clash('{"Iced 12 oz","Iced 16 oz"}') = '{"Iced 12 oz","Iced 16 oz"}', '12+16 clash');
select pg_temp.ok(private.catering_size_clash('{"hot 8 oz","iced 16 OZ "," Iced 12 oz"}') is not null, '8+16+12 clash, any case');
select pg_temp.ok(private.catering_size_clash('{"Iced 22 oz","Iced 16 oz"}') is null, 'size without a price box never blocked');
select pg_temp.ok(private.catering_size_clash('{}') is null and private.catering_size_clash(null) is null, 'empty ok');
select pg_temp.ok(public.catering_size_clashes() = '[["iced 12 oz","iced 16 oz"]]', 'page list: ' || public.catering_size_clashes()::text);
do $$ begin insert into public.catering_inquiries (sizes) values ('{"Iced 12 oz","Iced 16 oz"}'); raise exception 'FAIL: clash saved'; exception when sqlstate '22023' then null; end $$;
insert into public.catering_inquiries (sizes) values ('{"Hot 8 oz","Iced 16 oz"}');
update public.catering_inquiries set sizes = sizes where id = 1; -- old row still editable
select pg_temp.ok((select count(*) from public.catering_inquiries) = 2, 'old row kept, good row saved');
set role anon; select pg_temp.ok(public.catering_size_clashes() is not null, 'anon can read pairs'); reset role;
do $$ begin set local role anon; perform private.catering_size_clash('{}'); raise exception 'FAIL: anon ran private'; exception when insufficient_privilege then null; end $$;
update public.catering_settings set cup_sets = '[{"price":175,"sizes":["Hot 8 oz","Iced 12 oz","Iced 16 oz"]}]';
select pg_temp.ok(private.catering_size_clash('{"Iced 12 oz","Iced 16 oz"}') is null and public.catering_size_clashes() = '[]', 'one box with all = allowed');
update public.catering_settings set cup_sets = '[]';
select pg_temp.ok(private.catering_size_clash('{"Iced 12 oz","Iced 16 oz"}') is null, 'no boxes = no rule');
select 'PASSED';
