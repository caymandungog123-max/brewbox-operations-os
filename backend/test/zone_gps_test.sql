-- The live rates as of 28 Dec 2026, then the new migration (run twice by run_zone_gps.sh).
\set ON_ERROR_STOP 1
do $$
declare n int; c text[];
begin
  select count(*) into n from public.barangay_areas; if n <> 26 then raise exception 'FAIL areas %', n; end if;
  raise notice 'ok   26 official barangays (15 Jasaan + 11 Villanueva)';
  select areas into c from public.delivery_zones where name = 'Upper Jasaan'; if c <> array['1004311014'] then raise exception 'FAIL upper %', c; end if;
  select areas into c from public.delivery_zones where name = 'LUZ BANSON'; if c <> array['1004311008'] then raise exception 'FAIL luz %', c; end if;
  select areas into c from public.delivery_zones where name = 'SOLANA'; if c <> array['1004311013'] then raise exception 'FAIL solana %', c; end if;
  select areas into c from public.delivery_zones where name = 'Kimaya'; if c <> array['1004311006'] then raise exception 'FAIL kimaya (must be Jasaan''s, not Villanueva''s) %', c; end if;
  select cardinality(areas) into n from public.delivery_zones where name = 'Villanueva'; if n <> 11 then raise exception 'FAIL villanueva %', n; end if;
  select cardinality(areas) into n from public.delivery_zones where name = 'Nahalinan'; if n <> 0 then raise exception 'FAIL nahalinan %', n; end if;
  raise notice 'ok   rates linked by name (Luz Banson = Luz Banzon, Kimaya = Jasaan''s, Villanueva = whole town, Nahalinan has none)';
  if (select zone_by_gps from public.store_settings where id = 1) is not true or (select zone_pin_max_m from public.store_settings where id = 1) <> 150 then raise exception 'FAIL switch defaults'; end if;
  raise notice 'ok   switch starts ON, pin may move 150 m';
  begin update public.store_settings set zone_pin_max_m = 5; raise exception 'FAIL pin max accepted 5'; exception when check_violation then null; end;
  raise notice 'ok   pin distance kept between 30 and 1,000 m';
end $$;
set role anon;
do $$ begin if (select count(*) from public.barangay_areas) <> 26 then raise exception 'FAIL anon cannot read areas'; end if; raise notice 'ok   customers can read the barangay map'; end $$;
do $$ begin begin insert into public.barangay_areas values ('x','x','x','[]',0,0,0,0); raise exception 'FAIL anon wrote'; exception when insufficient_privilege then null; end; raise notice 'ok   customers cannot change the map'; end $$;
reset role;
set role authenticated;
do $$ begin begin update public.barangay_areas set name = 'x'; if found then raise exception 'FAIL staff edited the map'; end if; exception when insufficient_privilege then null; end; raise notice 'ok   staff cannot change the map'; end $$;
reset role;
