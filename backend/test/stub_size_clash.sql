do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$; do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create schema private;
create table public.catering_settings (id int primary key, cup_sets jsonb not null default '[]');
create table public.catering_inquiries (id serial primary key, sizes text[] not null default '{}');
insert into public.catering_inquiries (sizes) values ('{"Hot 8 oz","Iced 12 oz","Iced 16 oz"}'); -- an old row saved before the rule
insert into public.catering_settings values (1, '[{"price":175,"sizes":["Hot 8 oz","Iced 12 oz"]},{"price":185,"sizes":["Hot 8 oz","Iced 16 oz"]}]');
