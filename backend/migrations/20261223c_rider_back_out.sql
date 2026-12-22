-- A rider who accepted a delivery can pass it on before leaving, with a reason. Shown to the store on the order; the customer gets a polite version.
alter table public.orders add column if not exists backout_at timestamptz, add column if not exists backout_kind text,
  add column if not exists backout_reason text, add column if not exists backout_rider text, add column if not exists backout_had_order boolean;

-- voided orders no longer count toward a rider's active deliveries when auto-assigning
do $$ declare d text; begin
 select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='pick_rider';
 execute replace(d, 'delivered_at is null group by rider_id', 'delivered_at is null and voided_at is null group by rider_id');
end $$;
