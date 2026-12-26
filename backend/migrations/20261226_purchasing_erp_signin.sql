-- Purchasing opens inside the ERP with the ERP sign-in (Dec 26, 2026).
-- A purchasing login that the ERP made for one of its people carries that ERP person's id here.
-- Its Buy and Approve come from the Commissary (User Management -> Purchasing team) and are kept in step by the
-- ERP server through the erp-purchasing function; the website does not change them. Its email is made up and
-- never receives mail: people sign in through the ERP, never with it.
alter table public.admins add column if not exists erp_user text;
create unique index if not exists admins_erp_user_key on public.admins (erp_user) where erp_user is not null;
comment on column public.admins.erp_user is 'ERP person id for a purchasing login made by the ERP (signs in only through the ERP).';
