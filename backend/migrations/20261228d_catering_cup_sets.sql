-- Catering, 28 Dec 2026 (owner): one price for "Hot 8 oz + Iced 12 oz" and another for "Hot 8 oz + Iced 16 oz".
-- The sizes the customer picks decide which price is used. The ERP's Price it stays for review only (catering_pricing.mode = 'cup').
alter table public.catering_settings add column if not exists cup_sets jsonb not null default '[]'::jsonb; -- [{"sizes":["Hot 8 oz","Iced 12 oz"],"price":175}, …]; no price yet = the first one's
create or replace function private.catering_cup_sets_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.cup_sets is distinct from old.cup_sets then
    if current_user not in ('postgres', 'service_role', 'supabase_admin') and not private.is_owner() then raise exception 'Only the Owner can change catering prices' using errcode = '42501'; end if;
    if jsonb_typeof(new.cup_sets) <> 'array' or jsonb_array_length(new.cup_sets) > 12 or exists (select 1 from jsonb_array_elements(new.cup_sets) s where coalesce(jsonb_typeof(s->'sizes'), '') <> 'array'
      or (coalesce(jsonb_typeof(s->'price'), 'null') <> 'null' and (jsonb_typeof(s->'price') <> 'number' or (s->>'price')::numeric not between 1 and 100000 or (s->>'price')::numeric % 1 <> 0))) then
      raise exception 'Each cup price needs its sizes and a price in whole pesos' using errcode = '22023'; end if;
  end if;
  return new;
end $$;
create or replace trigger catering_cup_sets_guard before update on public.catering_settings for each row execute function private.catering_cup_sets_guard();
-- the price of one cup: the set with this size that holds the most of what the customer picked (a tie goes to the first set)
create or replace function private.catering_cup_price(p_label text, p_sizes text[]) returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select (s->>'price')::int from jsonb_array_elements(st.cup_sets) with ordinality x(s, o) where s->'sizes' ? p_label
    order by (select count(*) from jsonb_array_elements_text(s->'sizes') z where exists (select 1 from unnest(p_sizes) y where lower(btrim(y)) = lower(z))) desc, o limit 1), st.cup_price)
  from public.catering_settings st where st.id = 1 $$;
do $m$
declare f text := pg_get_functiondef('private.catering_estimate(text[],text[],int,numeric,text,double precision,double precision,text)'::regprocedure); a text := '(x->>''extra'')::numeric, p_mode), st.cup_price)';
begin
  if (length(f) - length(replace(f, a, ''))) / length(a) <> 1 then raise exception 'estimate edit not found once'; end if;
  execute replace(f, a, '(x->>''extra'')::numeric, p_mode), private.catering_cup_price(x->>''label'', p_sizes), st.cup_price)');
end $m$;
revoke all on function private.catering_cup_sets_guard(), private.catering_cup_price(text, text[]) from public, anon, authenticated;
update public.catering_settings set cup_sets = jsonb_build_array(jsonb_build_object('sizes', '["Hot 8 oz","Iced 12 oz"]'::jsonb, 'price', cup_price), jsonb_build_object('sizes', '["Hot 8 oz","Iced 16 oz"]'::jsonb, 'price', null)) where id = 1 and cup_sets = '[]'::jsonb;
