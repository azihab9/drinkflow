-- MATCHABOY route-based delivery pricing
-- Apply after 20261224_matchaboy_online_ordering.sql.
-- Delivery creation is routed through the online-order-api Edge Function,
-- which calculates road distance and invokes the RPC with the service role.

insert into public.online_delivery_zones(name, description, delivery_fee, min_order, is_active, sort_order)
select seed.name, seed.description, seed.delivery_fee, seed.min_order, seed.is_active, seed.sort_order
from (values
  ('Jarak 0-5 km', 'Tarif rute jalan sampai dengan 5 km', 10000, 0, true, 1),
  ('Jarak >5-6 km', 'Tarif rute jalan di atas 5 sampai 6 km', 12000, 0, true, 2),
  ('Jarak >6-7 km', 'Tarif rute jalan di atas 6 sampai 7 km', 14000, 0, true, 3),
  ('Jarak >7-8 km', 'Tarif rute jalan di atas 7 sampai 8 km', 16000, 0, true, 4)
) as seed(name, description, delivery_fee, min_order, is_active, sort_order)
where not exists (
  select 1 from public.online_delivery_zones z
  where z.name = seed.name
);

-- Prevent direct browser calls from bypassing server-side route validation.
revoke all on function public.online_order_create(uuid,text,text,text,uuid,text,text,text,jsonb) from anon, authenticated;
grant execute on function public.online_order_create(uuid,text,text,text,uuid,text,text,text,jsonb) to service_role;

-- Cache geocoding and route results so quote + checkout do not repeatedly
-- query the public OSM services for the same address.
create table if not exists public.online_delivery_route_cache (
  address_hash text primary key,
  normalized_address text not null,
  destination_lat double precision not null,
  destination_lon double precision not null,
  distance_km numeric(8,3) not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.online_delivery_route_cache enable row level security;
revoke all on public.online_delivery_route_cache from anon, authenticated;
grant select, insert, update, delete on public.online_delivery_route_cache to service_role;
