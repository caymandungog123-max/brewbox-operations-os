-- Customers see on-duty riders as anonymous moto icons on the delivery map (like Grab).
-- No names, ids or exact spots: only riders on duty with a fix in the last 10 minutes, each rounded to ~110 m
-- and nudged by a fixed per-rider offset that changes every hour.
create or replace function public.riders_on_map() returns table (lat double precision, lng double precision)
language sql stable security definer set search_path = '' as $$
  select (round(a.duty_lat::numeric, 3) + ((abs(hashtext(a.user_id::text || date_trunc('hour', now())::text)) % 100) - 50) / 100000.0)::double precision,
         (round(a.duty_lng::numeric, 3) + ((abs(hashtext(date_trunc('hour', now())::text || a.user_id::text)) % 100) - 50) / 100000.0)::double precision
    from public.admins a
   where a.role = 'rider' and a.active and a.blocked_at is null and a.on_duty
     and a.duty_lat is not null and a.duty_lng is not null and a.duty_at > now() - interval '10 minutes'
   limit 40
$$;
revoke all on function public.riders_on_map() from public;
grant execute on function public.riders_on_map() to anon, authenticated;
