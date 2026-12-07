-- MATCHABOY Online Ordering
-- Additive migration: keeps the existing POS checkout and finance trigger intact.

create table if not exists public.online_order_settings (
  id smallint primary key default 1 check (id = 1),
  is_enabled boolean not null default false,
  allow_pickup boolean not null default true,
  allow_delivery boolean not null default true,
  minimum_order numeric(14,2) not null default 0 check (minimum_order >= 0),
  qris_image_url text,
  store_notice text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

insert into public.online_order_settings (id)
values (1)
on conflict (id) do nothing;

create table if not exists public.online_delivery_zones (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  delivery_fee numeric(14,2) not null default 0 check (delivery_fee >= 0),
  min_order numeric(14,2) not null default 0 check (min_order >= 0),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint online_delivery_zones_name_nonempty check (length(trim(name)) > 0)
);

alter table public.orders
  add column if not exists online_request_key uuid,
  add column if not exists is_online_order boolean not null default false,
  add column if not exists payment_status text not null default 'paid',
  add column if not exists payment_verified_at timestamptz,
  add column if not exists customer_name text,
  add column if not exists customer_phone text,
  add column if not exists fulfillment_type text,
  add column if not exists fulfillment_status text not null default 'not_applicable',
  add column if not exists delivery_zone_id uuid references public.online_delivery_zones(id),
  add column if not exists delivery_address text,
  add column if not exists delivery_fee numeric(14,2) not null default 0;

alter table public.orders
  add constraint orders_payment_status_check
  check (payment_status in ('paid','unpaid','awaiting_verification','rejected'))
  not valid;

alter table public.orders
  add constraint orders_fulfillment_type_check
  check (fulfillment_type is null or fulfillment_type in ('pickup','delivery'))
  not valid;

alter table public.orders
  add constraint orders_fulfillment_status_check
  check (fulfillment_status in ('not_applicable','waiting','preparing','ready','on_delivery','delivered','picked_up','cancelled'))
  not valid;

create unique index if not exists orders_online_request_key_uidx
  on public.orders (online_request_key)
  where online_request_key is not null;

create index if not exists online_delivery_zones_active_sort_idx
  on public.online_delivery_zones (is_active, sort_order, name);

alter table public.online_order_settings enable row level security;
alter table public.online_delivery_zones enable row level security;

drop policy if exists online_order_settings_owner_manage on public.online_order_settings;
create policy online_order_settings_owner_manage
  on public.online_order_settings for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

drop policy if exists online_delivery_zones_owner_manage on public.online_delivery_zones;
create policy online_delivery_zones_owner_manage
  on public.online_delivery_zones for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

revoke all on public.online_order_settings from anon, authenticated;
revoke all on public.online_delivery_zones from anon, authenticated;
grant select, insert, update, delete on public.online_order_settings to authenticated;
grant select, insert, update, delete on public.online_delivery_zones to authenticated;

-- Keep public access behind narrow SECURITY DEFINER RPCs only.
create or replace function public.online_order_catalog()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings jsonb;
  v_zones jsonb;
  v_products jsonb;
  v_offline_channel uuid;
begin
  select to_jsonb(s) - 'updated_by'
  into v_settings
  from public.online_order_settings s
  where s.id = 1;

  if coalesce((v_settings->>'is_enabled')::boolean, false) is not true then
    return jsonb_build_object('enabled', false, 'message', 'Pemesanan online sedang ditutup.');
  end if;

  select id into v_offline_channel
  from public.sales_channels
  where lower(code) = 'offline' and is_active = true
  limit 1;

  if v_offline_channel is null then
    raise exception 'Channel harga offline belum tersedia.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', z.id, 'name', z.name, 'description', z.description,
    'delivery_fee', z.delivery_fee, 'min_order', z.min_order
  ) order by z.sort_order, z.name), '[]'::jsonb)
  into v_zones
  from public.online_delivery_zones z
  where z.is_active = true;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'sku', p.sku, 'name', p.name, 'description', p.description,
    'image_url', p.image_url, 'category', c.name, 'price', cp.price
  ) order by c.name nulls last, p.name), '[]'::jsonb)
  into v_products
  from public.products p
  join public.product_channel_prices cp
    on cp.product_id = p.id and cp.channel_id = v_offline_channel
  left join public.product_categories c on c.id = p.category_id
  where p.is_active = true and cp.price > 0;

  return jsonb_build_object(
    'enabled', true,
    'settings', v_settings,
    'zones', v_zones,
    'products', v_products
  );
end;
$$;

create or replace function public.online_order_create(
  p_request_key uuid,
  p_customer_name text,
  p_customer_phone text,
  p_fulfillment_type text,
  p_zone_id uuid,
  p_delivery_address text,
  p_payment_method text,
  p_notes text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.online_order_settings%rowtype;
  v_zone public.online_delivery_zones%rowtype;
  v_offline_channel uuid;
  v_online_channel uuid;
  v_item jsonb;
  v_product_id uuid;
  v_qty numeric;
  v_price numeric(14,2);
  v_product_name text;
  v_subtotal numeric(14,2) := 0;
  v_delivery_fee numeric(14,2) := 0;
  v_zone_min_order numeric(14,2) := 0;
  v_total numeric(14,2);
  v_recent_count integer := 0;
  v_order_id uuid;
  v_order_number text;
  v_seen uuid[] := array[]::uuid[];
begin
  if p_request_key is null then raise exception 'Kunci pesanan tidak valid.'; end if;

  select * into v_settings from public.online_order_settings where id = 1;
  if not found or not v_settings.is_enabled then raise exception 'Pemesanan online sedang ditutup.'; end if;

  if length(trim(coalesce(p_customer_name,''))) < 2 or length(trim(coalesce(p_customer_name,''))) > 100 then
    raise exception 'Nama pelanggan wajib diisi.';
  end if;
  if length(regexp_replace(coalesce(p_customer_phone,''), '[^0-9+]', '', 'g')) < 9
     or length(regexp_replace(coalesce(p_customer_phone,''), '[^0-9+]', '', 'g')) > 16 then
    raise exception 'Nomor WhatsApp tidak valid.';
  end if;
  if p_fulfillment_type is null or p_fulfillment_type not in ('pickup','delivery') then raise exception 'Metode penerimaan pesanan tidak valid.'; end if;
  if p_payment_method is null or p_payment_method not in ('cash','qris') then raise exception 'Metode pembayaran tidak valid.'; end if;
  if p_fulfillment_type = 'pickup' and not v_settings.allow_pickup then raise exception 'Pickup sedang tidak tersedia.'; end if;
  if p_fulfillment_type = 'delivery' and not v_settings.allow_delivery then raise exception 'Delivery sedang tidak tersedia.'; end if;

  if p_fulfillment_type = 'delivery' then
    if length(trim(coalesce(p_delivery_address,''))) < 8 or length(p_delivery_address) > 500 then raise exception 'Alamat pengantaran wajib diisi (maksimal 500 karakter).'; end if;
    select * into v_zone from public.online_delivery_zones where id = p_zone_id and is_active = true;
    if not found then raise exception 'Zona pengiriman tidak tersedia.'; end if;
    v_delivery_fee := v_zone.delivery_fee;
    v_zone_min_order := v_zone.min_order;
  else
    p_zone_id := null;
    p_delivery_address := null;
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 30 then
    raise exception 'Keranjang pesanan tidak valid.';
  end if;

  -- Return the already-created order for a retried network request.
  select id, order_number into v_order_id, v_order_number
  from public.orders where online_request_key = p_request_key;
  if found then
    return jsonb_build_object('success', true, 'order_id', v_order_id, 'order_number', v_order_number, 'duplicate_request', true);
  end if;

  select count(*) into v_recent_count
  from public.orders
  where is_online_order = true
    and customer_phone = regexp_replace(p_customer_phone,'[^0-9+]', '', 'g')
    and created_at >= now() - interval '15 minutes';
  if v_recent_count >= 5 then raise exception 'Terlalu banyak pesanan dalam waktu singkat. Coba lagi beberapa menit.'; end if;

  select id into v_offline_channel
  from public.sales_channels where lower(code) = 'offline' and is_active = true limit 1;
  if v_offline_channel is null then raise exception 'Channel harga offline belum tersedia.'; end if;

  perform pg_advisory_xact_lock(hashtext('drinkflow-online-channel'));
  select id into v_online_channel from public.sales_channels where lower(code) = 'online' limit 1;
  if v_online_channel is null then
    insert into public.sales_channels(code,name,commission_rate,is_active)
    values ('online','Online Ordering',0,true)
    returning id into v_online_channel;
  elsif not exists(select 1 from public.sales_channels where id=v_online_channel and is_active=true) then
    raise exception 'Channel Online sedang nonaktif.';
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' then raise exception 'Format item tidak valid.'; end if;
    v_product_id := nullif(v_item->>'product_id','')::uuid;
    v_qty := nullif(v_item->>'quantity','')::numeric;
    if v_product_id is null or v_qty is null or v_qty <= 0 or v_qty <> trunc(v_qty) or v_qty > 30 then
      raise exception 'Jumlah produk tidak valid.';
    end if;
    if v_product_id = any(v_seen) then raise exception 'Produk duplikat pada keranjang.'; end if;
    v_seen := array_append(v_seen,v_product_id);

    select p.name, cp.price into v_product_name, v_price
    from public.products p
    join public.product_channel_prices cp on cp.product_id=p.id and cp.channel_id=v_offline_channel
    where p.id=v_product_id and p.is_active=true
    for share of p,cp;
    if not found or v_price is null or v_price <= 0 then raise exception 'Produk tidak tersedia atau harga belum diatur.'; end if;
    v_subtotal := v_subtotal + (v_price * v_qty);
  end loop;

  if v_subtotal < greatest(v_settings.minimum_order, v_zone_min_order) then
    raise exception 'Minimum pembelian belum terpenuhi.';
  end if;
  v_total := v_subtotal + v_delivery_fee;
  v_order_number := 'MBP-' || to_char(now() at time zone 'Asia/Jakarta','YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));

  insert into public.orders(
    order_number,channel_id,created_by,payment_method,subtotal,discount_amount,
    platform_fee,total_amount,net_amount,notes,order_status,online_request_key,
    is_online_order,payment_status,customer_name,customer_phone,fulfillment_type,
    fulfillment_status,delivery_zone_id,delivery_address,delivery_fee
  ) values (
    v_order_number,v_online_channel,null,p_payment_method,v_subtotal,0,0,v_total,v_total,
    nullif(trim(coalesce(p_notes,'')),''),'pending',p_request_key,true,
    case when p_payment_method='qris' then 'awaiting_verification' else 'unpaid' end,
    trim(p_customer_name),regexp_replace(p_customer_phone,'[^0-9+]', '', 'g'),
    p_fulfillment_type,'waiting',p_zone_id,nullif(trim(coalesce(p_delivery_address,'')),''),
    v_delivery_fee
  ) returning id into v_order_id;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'quantity')::numeric;
    select p.name, cp.price into v_product_name,v_price
    from public.products p
    join public.product_channel_prices cp on cp.product_id=p.id and cp.channel_id=v_offline_channel
    where p.id=v_product_id;
    insert into public.order_items(order_id,product_id,product_name,quantity,unit_price,subtotal)
    values(v_order_id,v_product_id,v_product_name,v_qty,v_price,v_price*v_qty);
  end loop;

  return jsonb_build_object(
    'success',true,'order_id',v_order_id,'order_number',v_order_number,
    'subtotal',v_subtotal,'delivery_fee',v_delivery_fee,'total_amount',v_total,
    'payment_status',case when p_payment_method='qris' then 'awaiting_verification' else 'unpaid' end
  );
end;
$$;

create or replace function public.online_order_lookup(p_order_number text, p_customer_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_order record; v_items jsonb;
begin
  select o.id,o.order_number,o.order_status,o.payment_status,o.payment_method,
         o.fulfillment_type,o.fulfillment_status,o.total_amount,o.created_at
  into v_order
  from public.orders o
  where o.is_online_order=true
    and o.order_number=upper(trim(coalesce(p_order_number,'')))
    and regexp_replace(o.customer_phone,'[^0-9]','','g') =
        regexp_replace(coalesce(p_customer_phone,''),'[^0-9]','','g');
  if not found then raise exception 'Pesanan tidak ditemukan. Periksa nomor pesanan dan WhatsApp.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('name',oi.product_name,'quantity',oi.quantity,'subtotal',oi.subtotal)), '[]'::jsonb)
  into v_items from public.order_items oi where oi.order_id=v_order.id;
  return jsonb_build_object('order_number',v_order.order_number,'order_status',v_order.order_status,
    'payment_status',v_order.payment_status,'payment_method',v_order.payment_method,
    'fulfillment_type',v_order.fulfillment_type,'fulfillment_status',v_order.fulfillment_status,
    'total_amount',v_order.total_amount,'created_at',v_order.created_at,'items',v_items);
end;
$$;

create or replace function public.online_order_admin_action(p_order_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_order public.orders%rowtype;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Akses Owner diperlukan.'; end if;
  select * into v_order from public.orders where id=p_order_id and is_online_order=true for update;
  if not found then raise exception 'Pesanan online tidak ditemukan.'; end if;

  if p_action='verify_payment' then
    if v_order.order_status <> 'pending' or v_order.payment_method <> 'qris' or v_order.payment_status <> 'awaiting_verification' then raise exception 'Tidak ada pembayaran QRIS aktif yang menunggu verifikasi.'; end if;
    update public.orders set payment_status='paid',payment_verified_at=now(),order_status='processing',
      fulfillment_status='preparing' where id=p_order_id;
  elsif p_action='reject_payment' then
    if v_order.payment_status <> 'awaiting_verification' then raise exception 'Tidak ada pembayaran QRIS yang menunggu verifikasi.'; end if;
    update public.orders set payment_status='rejected' where id=p_order_id;
  elsif p_action='accept_cash' then
    if v_order.order_status <> 'pending' or v_order.payment_method <> 'cash' or v_order.payment_status <> 'unpaid' then raise exception 'Pesanan ini bukan pembayaran tunai aktif yang menunggu.'; end if;
    update public.orders set order_status='processing',fulfillment_status='preparing' where id=p_order_id;
  elsif p_action='mark_paid_cash' then
    if v_order.order_status not in ('pending','processing') or v_order.payment_method <> 'cash' or v_order.payment_status <> 'unpaid' then raise exception 'Pesanan tunai ini tidak menunggu pembayaran.'; end if;
    update public.orders set payment_status='paid',payment_verified_at=now(),
      order_status='processing',fulfillment_status='preparing' where id=p_order_id;
  elsif p_action='ready' then
    if v_order.order_status <> 'processing' or v_order.payment_status <> 'paid' then raise exception 'Pesanan harus dibayar sebelum siap.'; end if;
    update public.orders set fulfillment_status='ready' where id=p_order_id;
  elsif p_action='on_delivery' then
    if v_order.fulfillment_type <> 'delivery' or v_order.fulfillment_status <> 'ready' then raise exception 'Pesanan belum siap diantar.'; end if;
    update public.orders set fulfillment_status='on_delivery' where id=p_order_id;
  elsif p_action='complete' then
    if v_order.payment_status <> 'paid' then raise exception 'Pembayaran belum diterima.'; end if;
    if v_order.order_status not in ('processing','pending') then raise exception 'Status pesanan tidak dapat diselesaikan.'; end if;
    update public.orders set order_status='completed',
      fulfillment_status=case when fulfillment_type='pickup' then 'picked_up' when fulfillment_type='delivery' then 'delivered' else fulfillment_status end
    where id=p_order_id;
  elsif p_action='cancel' then
    if v_order.order_status='completed' then raise exception 'Pesanan selesai harus melalui proses pembatalan transaksi.'; end if;
    if v_order.payment_status='paid' then raise exception 'Pembayaran sudah diterima. Lakukan rekonsiliasi/refund sebelum membatalkan pesanan.'; end if;
    update public.orders set order_status='cancelled',fulfillment_status='cancelled' where id=p_order_id;
  else
    raise exception 'Aksi pesanan tidak dikenal.';
  end if;
  return jsonb_build_object('success',true,'order_id',p_order_id,'action',p_action);
end;
$$;

create or replace function public.online_order_save_zone(
  p_zone_id uuid, p_name text, p_description text, p_delivery_fee numeric,
  p_min_order numeric, p_is_active boolean, p_sort_order integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Akses Owner diperlukan.'; end if;
  if length(trim(coalesce(p_name,''))) < 2 or p_delivery_fee < 0 or p_min_order < 0 then raise exception 'Data zona tidak valid.'; end if;
  if p_zone_id is null then
    insert into public.online_delivery_zones(name,description,delivery_fee,min_order,is_active,sort_order)
    values(trim(p_name),nullif(trim(coalesce(p_description,'')),''),p_delivery_fee,p_min_order,coalesce(p_is_active,true),coalesce(p_sort_order,0))
    returning id into v_id;
  else
    update public.online_delivery_zones set name=trim(p_name),description=nullif(trim(coalesce(p_description,'')),''),
      delivery_fee=p_delivery_fee,min_order=p_min_order,is_active=coalesce(p_is_active,true),
      sort_order=coalesce(p_sort_order,0),updated_at=now()
    where id=p_zone_id returning id into v_id;
    if v_id is null then raise exception 'Zona tidak ditemukan.'; end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.online_order_save_settings(
  p_is_enabled boolean,p_allow_pickup boolean,p_allow_delivery boolean,
  p_minimum_order numeric,p_qris_image_url text,p_store_notice text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Akses Owner diperlukan.'; end if;
  if p_minimum_order < 0 then raise exception 'Minimum order tidak valid.'; end if;
  if nullif(trim(coalesce(p_qris_image_url,'')),'') is not null
     and p_qris_image_url !~ '^https://'
  then raise exception 'URL QRIS harus menggunakan HTTPS.'; end if;
  update public.online_order_settings set is_enabled=coalesce(p_is_enabled,false),
    allow_pickup=coalesce(p_allow_pickup,false),allow_delivery=coalesce(p_allow_delivery,false),
    minimum_order=p_minimum_order,qris_image_url=nullif(trim(coalesce(p_qris_image_url,'')),''),
    store_notice=nullif(trim(coalesce(p_store_notice,'')),''),updated_at=now(),updated_by=auth.uid()
  where id=1;
end;
$$;

-- A legacy POS confirmation must never complete an unpaid online order.
create or replace function public.guard_online_order_completion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_online_order and new.order_status='completed' and new.payment_status <> 'paid' then
    raise exception 'Pesanan online belum dibayar; penyelesaian ditolak.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_online_order_completion on public.orders;
create trigger trg_guard_online_order_completion
before insert or update of order_status,payment_status,is_online_order
on public.orders for each row execute function public.guard_online_order_completion();

revoke all on function public.online_order_catalog() from public;
revoke all on function public.online_order_create(uuid,text,text,text,uuid,text,text,text,jsonb) from public;
revoke all on function public.online_order_lookup(text,text) from public;
revoke all on function public.online_order_admin_action(uuid,text) from public;
revoke all on function public.online_order_save_zone(uuid,text,text,numeric,numeric,boolean,integer) from public;
revoke all on function public.online_order_save_settings(boolean,boolean,boolean,numeric,text,text) from public;

grant execute on function public.online_order_catalog() to anon, authenticated;
grant execute on function public.online_order_create(uuid,text,text,text,uuid,text,text,text,jsonb) to anon, authenticated;
grant execute on function public.online_order_lookup(text,text) to anon, authenticated;
grant execute on function public.online_order_admin_action(uuid,text) to authenticated;
grant execute on function public.online_order_save_zone(uuid,text,text,numeric,numeric,boolean,integer) to authenticated;
grant execute on function public.online_order_save_settings(boolean,boolean,boolean,numeric,text,text) to authenticated;
