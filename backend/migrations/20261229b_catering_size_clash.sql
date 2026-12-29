-- Catering, 29 Dec 2026 (owner): Iced 12 oz and Iced 16 oz can't be in the same catering order, so every order has one cup price.
-- The rule comes from the cup prices (catering_settings.cup_sets): two sizes that each have a price, but never in the same price box,
-- can't be picked together. Today: [Hot 8 oz + Iced 12 oz] and [Hot 8 oz + Iced 16 oz], so Hot 8 oz goes with either, 12 and 16 never together.
-- A size that isn't in any price box is never blocked. Only new inquiries are checked; saved ones stay as they are.

-- the first clashing pair in a list of sizes, or null
create or replace function private.catering_size_clash(p_sizes text[]) returns text[] language sql stable security definer set search_path = '' as $$
  with inset as (select lower(btrim(e)) l, o from public.catering_settings st, jsonb_array_elements(st.cup_sets) with ordinality s(v, o), jsonb_array_elements_text(coalesce(s.v->'sizes', '[]')) e where st.id = 1),
  z as (select distinct on (lower(btrim(x))) lower(btrim(x)) l, btrim(x) x, n from unnest(coalesce(p_sizes, '{}')) with ordinality u(x, n) order by lower(btrim(x)), n)
  select array[a.x, b.x] from z a join z b on a.n < b.n
  where exists (select 1 from inset where l = a.l) and exists (select 1 from inset where l = b.l)
    and not exists (select 1 from inset i join inset j on i.o = j.o where i.l = a.l and j.l = b.l)
  order by a.n, b.n limit 1 $$;

-- for the catering page: every pair of sizes that can't be picked together (lower case, no prices)
create or replace function public.catering_size_clashes() returns jsonb language sql stable security definer set search_path = '' as $$
  with inset as (select distinct lower(btrim(e)) l, o from public.catering_settings st, jsonb_array_elements(st.cup_sets) with ordinality s(v, o), jsonb_array_elements_text(coalesce(s.v->'sizes', '[]')) e where st.id = 1),
  l as (select distinct l from inset)
  select coalesce(jsonb_agg(jsonb_build_array(a.l, b.l) order by a.l, b.l), '[]'::jsonb) from l a join l b on a.l < b.l
  where not exists (select 1 from inset i join inset j on i.o = j.o where i.l = a.l and j.l = b.l) $$;

-- backstop: no new inquiry is saved with a clashing pair, whichever function sends it
create or replace function private.catering_inquiry_sizes_guard() returns trigger language plpgsql set search_path = '' as $$
declare c text[] := private.catering_size_clash(new.sizes);
begin
  if c is not null then raise exception '% and % can''t be in the same catering order', c[1], c[2] using errcode = '22023'; end if;
  return new;
end $$;
create or replace trigger catering_inquiry_sizes_guard before insert on public.catering_inquiries for each row execute function private.catering_inquiry_sizes_guard();

revoke all on function private.catering_size_clash(text[]), private.catering_inquiry_sizes_guard() from public, anon, authenticated;
revoke all on function public.catering_size_clashes() from public;
grant execute on function public.catering_size_clashes() to anon, authenticated;
