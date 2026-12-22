-- One choice only: "Store will deliver". Riders without the app (e.g. "TBB AI") did the same job, so they are switched off.
-- Rows stay because finished orders point to them.
update public.offline_riders set active = false where not is_store;
drop policy if exists offline_riders_add on public.offline_riders;
drop policy if exists offline_riders_edit on public.offline_riders;
revoke insert, update on public.offline_riders from authenticated;
