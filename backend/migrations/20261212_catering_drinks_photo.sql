-- Wish list item 2 (Dec 2026): the back office picks which drinks the Catering page offers,
-- and which photo leads the page. Both are optional: empty drinks = every drink on the menu (as before),
-- empty photo = the current coffee-cart photo. Not applied to the live project until the owner says yes.
alter table public.catering_settings add column if not exists drinks text[];
alter table public.catering_settings add column if not exists hero_photo text;
comment on column public.catering_settings.drinks is 'Product ids offered on the Catering page, in the order shown. Null or empty = all available drinks.';
comment on column public.catering_settings.hero_photo is 'Site path of the main Catering photo, e.g. assets/img/photo/catering-cart.jpg. Null = default.';
