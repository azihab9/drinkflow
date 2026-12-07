-- MATCHABOY Online Ordering foundation
-- Phase 1: schema only. Public checkout RPC and storefront are added after this migration is reviewed.
-- Existing POS order/payment triggers are intentionally left unchanged.

begin;

-- Dedicated sales channel. Existing WhatsApp and marketplace channels remain untouched.
insert into public.sales_channels (code, name, commission_rate, is_active)
values ('online', 'Online Ordering', 0, true)
on conflict (code) do update
set name = excluded.name,
    commission_rate = 0,
    is_active = true;

-- Start online prices at the current Offline price. Future changes can be managed independently.
insert into public.product_channel_prices (product_id, channel_id, price)
select pcp.product_id, online.id, pcp.price
from public.product_channel_prices pcp
join public.sales_channels offline on offline.id = pcp.channel_id and offline.code = 'offline'
join public.sales_channels online on online.code = 'online'
on conflict (product_id, channel_id) do nothing;

-- Keep POS order_status semantics unchanged; add orthogonal payment/fulfillment states.
alter table public.orders
  add column if not exists payment_status text,
  add column if not exists fulfillment_status text;

update public.orders
set payment_status = case
      when order_status = 'completed' then 'paid'
      when order_status = 'cancelled' then 'cancelled'
      else 'pending'
    end
where payment_status is null;

update public.orders
set fulfillment_status = case
      when order_status = 'completed' then 'fulfilled'
      when order_status = 'cancelled' then 'cancelled'
      else 'waiting'
    end
where fulfillment_status is null;

alter table public.orders
  alter column payment_status set default 'pending',
  alter column payment_status set not null,
  alter column fulfillment_status set default 'waiting',
  alter column fulfillment_status set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.orders'::regclass
      and conname = 'orders_payment_status_check'
  ) then
    alter table public.orders
      add constraint orders_payment_status_check
      check (payment_status in ('pending', 'awaiting_verification', 'paid', 'failed', 'cancelled', 'refunded'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.orders'::regclass
      and conname = 'orders_fulfillment_status_check'
  ) then
    alter table public.orders
      add constraint orders_fulfillment_status_check
      check (fulfillment_status in ('waiting', 'preparing', 'ready', 'delivering', 'fulfilled', 'cancelled'));
  end if;
end $$;

create index if not exists idx_orders_payment_status
  on public.orders(payment_status);
create index if not exists idx_orders_fulfillment_status
  on public.orders(fulfillment_status);

-- Keep legacy POS lifecycle synchronized with the new orthogonal statuses.
-- Online fulfillment remains independent: payment completion must not imply pickup/delivery completion.
create or replace function public.sync_order_lifecycle_statuses()
returns trigger
language plpgsql
security definer
set search_path = public
as $
declare
  v_channel_code text;
begin
  if tg_op = 'UPDATE' and new.order_status is not distinct from old.order_status then
    return new;
  end if;

  select code into v_channel_code
  from public.sales_channels
  where id = new.channel_id;

  if new.order_status = 'completed' then
    new.payment_status := 'paid';

    if coalesce(v_channel_code, '') <> 'online' then
      new.fulfillment_status := 'fulfilled';
    end if;

  elsif new.order_status = 'cancelled' then
    -- Do not infer that money was refunded merely because an order was cancelled.
    if tg_op = 'INSERT' or old.order_status is distinct from 'completed' then
      new.payment_status := 'cancelled';
    end if;
    new.fulfillment_status := 'cancelled';
  end if;

  return new;
end;
$;

drop trigger if exists trg_sync_order_lifecycle_statuses on public.orders;
create trigger trg_sync_order_lifecycle_statuses
before insert or update on public.orders
for each row
execute function public.sync_order_lifecycle_statuses();

revoke all on function public.sync_order_lifecycle_statuses() from public, anon, authenticated;

-- Admin-managed delivery zones. Delivery fee is snapshotted on the order detail.
create table if not exists public.online_delivery_zones (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 80),
  description text,
  delivery_fee numeric(14,2) not null default 0 check (delivery_fee >= 0),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.online_store_settings (
  id boolean primary key default true check (id = true),
  is_open boolean not null default true,
  allow_pickup boolean not null default true,
  allow_delivery boolean not null default true,
  qris_enabled boolean not null default true,
  cash_enabled boolean not null default true,
  minimum_order_amount numeric(14,2) not null default 0 check (minimum_order_amount >= 0),
  store_notice text,
  updated_at timestamptz not null default now()
);

insert into public.online_store_settings (id)
values (true)
on conflict (id) do nothing;

-- One-to-one customer/delivery metadata; no public table write access.
create table if not exists public.online_order_details (
  order_id uuid primary key references public.orders(id) on delete restrict,
  customer_name text not null check (length(trim(customer_name)) between 2 and 100),
  customer_phone text not null check (length(regexp_replace(customer_phone, '[^0-9]', '', 'g')) between 9 and 15),
  order_type text not null check (order_type in ('pickup', 'delivery')),
  delivery_zone_id uuid references public.online_delivery_zones(id) on delete restrict,
  delivery_fee numeric(14,2) not null default 0 check (delivery_fee >= 0),
  delivery_address text,
  customer_note text,
  tracking_token_hash text,
  created_at timestamptz not null default now(),
  constraint online_order_delivery_fields_check check (
    (order_type = 'pickup' and delivery_zone_id is null and delivery_fee = 0 and delivery_address is null)
    or
    (order_type = 'delivery' and delivery_zone_id is not null and length(trim(coalesce(delivery_address, ''))) >= 8)
  )
);

create index if not exists idx_online_order_details_phone
  on public.online_order_details(customer_phone);
create index if not exists idx_online_order_details_zone
  on public.online_order_details(delivery_zone_id);

-- Payment verification audit. A submitted proof is not a payment confirmation.
create table if not exists public.online_payment_verifications (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  submitted_reference text,
  proof_object_path text,
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  constraint online_payment_verification_review_check check (
    (verification_status = 'pending' and reviewed_by is null and reviewed_at is null)
    or
    (verification_status in ('approved', 'rejected') and reviewed_by is not null and reviewed_at is not null)
  )
);

create unique index if not exists idx_online_payment_one_pending_per_order
  on public.online_payment_verifications(order_id)
  where verification_status = 'pending';
create index if not exists idx_online_payment_verifications_order
  on public.online_payment_verifications(order_id, created_at desc);

-- Staff-visible event history; event insertion will be restricted to trusted RPCs in phase 2.
create table if not exists public.online_order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  event_type text not null,
  from_status text,
  to_status text,
  note text,
  actor_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_online_order_events_order
  on public.online_order_events(order_id, created_at desc);

-- RLS: no direct anonymous writes to order/payment tables.
alter table public.online_delivery_zones enable row level security;
alter table public.online_store_settings enable row level security;
alter table public.online_order_details enable row level security;
alter table public.online_payment_verifications enable row level security;
alter table public.online_order_events enable row level security;

drop policy if exists online_zones_public_active_read on public.online_delivery_zones;
create policy online_zones_public_active_read
on public.online_delivery_zones
for select to anon, authenticated
using (is_active = true);

drop policy if exists online_zones_owner_manage on public.online_delivery_zones;
create policy online_zones_owner_manage
on public.online_delivery_zones
for all to authenticated
using (public.is_owner())
with check (public.is_owner());

drop policy if exists online_store_public_read on public.online_store_settings;
create policy online_store_public_read
on public.online_store_settings
for select to anon, authenticated
using (true);

drop policy if exists online_store_owner_manage on public.online_store_settings;
create policy online_store_owner_manage
on public.online_store_settings
for all to authenticated
using (public.is_owner())
with check (public.is_owner());

drop policy if exists online_order_details_staff_read on public.online_order_details;
create policy online_order_details_staff_read
on public.online_order_details
for select to authenticated
using (public.is_owner() or public.is_cashier());

drop policy if exists online_payment_verifications_staff_read on public.online_payment_verifications;
create policy online_payment_verifications_staff_read
on public.online_payment_verifications
for select to authenticated
using (public.is_owner() or public.is_cashier());

drop policy if exists online_payment_verifications_owner_manage on public.online_payment_verifications;
create policy online_payment_verifications_owner_manage
on public.online_payment_verifications
for all to authenticated
using (public.is_owner())
with check (public.is_owner());

drop policy if exists online_order_events_staff_read on public.online_order_events;
create policy online_order_events_staff_read
on public.online_order_events
for select to authenticated
using (public.is_owner() or public.is_cashier());

grant select on public.online_delivery_zones to anon, authenticated;
grant select, insert, update, delete on public.online_delivery_zones to authenticated;
grant select on public.online_store_settings to anon, authenticated;
grant select, insert, update, delete on public.online_store_settings to authenticated;
grant select on public.online_order_details to authenticated;
grant select, insert, update, delete on public.online_payment_verifications to authenticated;
grant select on public.online_order_events to authenticated;

comment on table public.online_order_details is
'Customer and fulfillment metadata for MATCHABOY Online Ordering. Direct public writes are intentionally disabled.';
comment on table public.online_payment_verifications is
'Manual QRIS verification audit. Submitted proof does not itself mark an order as paid.';
comment on column public.orders.payment_status is
'Payment lifecycle, independent of the legacy POS order_status lifecycle.';
comment on column public.orders.fulfillment_status is
'Online order fulfillment lifecycle, independent of payment/order completion.';

commit;
