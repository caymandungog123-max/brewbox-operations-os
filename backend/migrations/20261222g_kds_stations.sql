-- Kitchen display stations (Cayman, 2026-12-22)
-- KDS1 (bar) shows every item of every order. KDS2 (kitchen) shows only food items.
-- The kitchen taps FOOD DONE on KDS2; that is saved on the order so KDS1 sees "Food ready".
alter table public.orders add column if not exists kitchen_done_at timestamptz;
alter table public.orders add column if not exists kitchen_done_by uuid;
-- Which menu categories go to the kitchen screen (KDS2). The Owner or Store settings staff can change it on the KDS page.
alter table public.store_settings add column if not exists kds_food_categories text[] not null default array['Food','Pasta','Pastries']::text[];
