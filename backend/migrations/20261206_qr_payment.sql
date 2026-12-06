-- Pay by the store's own InstaPay QR (Maya / GCash / bank app), no gateway.
-- Additive only: the customer's reference number, and an optional switch (null/true = shown).
alter table public.orders add column if not exists pay_ref text;
alter table public.orders drop constraint if exists orders_pay_ref_len;
alter table public.orders add constraint orders_pay_ref_len check (pay_ref is null or char_length(pay_ref) between 6 and 40);
alter table public.store_settings add column if not exists accept_qr boolean not null default true;
