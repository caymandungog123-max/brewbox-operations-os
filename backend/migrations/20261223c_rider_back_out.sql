-- A rider who accepted a delivery can pass it on before leaving, with a reason. Shown to the store on the order; the customer gets a polite version.
alter table public.orders add column if not exists backout_at timestamptz, add column if not exists backout_kind text,
  add column if not exists backout_reason text, add column if not exists backout_rider text, add column if not exists backout_had_order boolean;
