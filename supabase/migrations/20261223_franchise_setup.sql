-- Separate editable franchise standards from live DrinkFlow inventory and POS data.
begin;

create table if not exists public.franchise_ingredients (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  unit text not null check (unit in ('gram','ml','pcs')),
  standard_unit_cost numeric(14,4) not null default 0 check (standard_unit_cost >= 0),
  actual_unit_cost numeric(14,4),
  inventory_ingredient_id uuid references public.ingredients(id) on delete set null,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.franchise_products (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  official_hpp numeric(14,2) not null default 0 check (official_hpp >= 0),
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.franchise_recipe_items (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.franchise_products(id) on delete cascade,
  ingredient_id uuid not null references public.franchise_ingredients(id) on delete restrict,
  quantity numeric(14,4) not null check (quantity > 0),
  unit text not null check (unit in ('gram','ml','pcs')),
  standard_line_cost numeric(14,2) not null default 0 check (standard_line_cost >= 0),
  notes text,
  created_at timestamptz not null default now(),
  unique(product_id, ingredient_id)
);

alter table public.franchise_ingredients enable row level security;
alter table public.franchise_products enable row level security;
alter table public.franchise_recipe_items enable row level security;

drop policy if exists franchise_ingredients_owner_all on public.franchise_ingredients;
create policy franchise_ingredients_owner_all on public.franchise_ingredients
for all to authenticated
using (public.is_owner())
with check (public.is_owner());

drop policy if exists franchise_products_owner_all on public.franchise_products;
create policy franchise_products_owner_all on public.franchise_products
for all to authenticated
using (public.is_owner())
with check (public.is_owner());

drop policy if exists franchise_recipe_items_owner_all on public.franchise_recipe_items;
create policy franchise_recipe_items_owner_all on public.franchise_recipe_items
for all to authenticated
using (public.is_owner())
with check (public.is_owner());

grant select, insert, update, delete on public.franchise_ingredients to authenticated;
grant select, insert, update, delete on public.franchise_products to authenticated;
grant select, insert, update, delete on public.franchise_recipe_items to authenticated;

-- Initial ingredient standards are transcribed from the supplied MATCHABOY franchise HPP sheets.
insert into public.franchise_ingredients (name, unit, standard_unit_cost, notes) values
('Bubuk Matcha','gram',365,'8 gram = Rp2.920'),
('Susu Kental Manis (SKM)','ml',30,'Harga referensi per ml; beberapa baris dokumen berbeda sedikit'),
('Susu UHT','ml',17.68,'Harga referensi per ml; Vanilla dan Choco pada dokumen memakai Rp17,80/ml'),
('Air','ml',0.30,'40 ml = Rp12'),
('Es Batu','gram',1,'200 gram = Rp200'),
('Cup + Tutup 14 Oz','pcs',1000,'Harga per cup'),
('Cloud Cream','gram',96.25,'20 gram = Rp1.925; bahan terpisah dari MATCHIATO'),
('Matcha Crumb','gram',84,'10 gram = Rp840; dipetakan ke bahan COOKIES'),
('Milky Cream','gram',33.2667,'30 gram = Rp998; bahan terpisah dari CREAMER'),
('Powder Santan','gram',90,'15 gram = Rp1.350'),
('Madu','ml',98,'15 ml = Rp1.470'),
('Hydro Coco','ml',29,'100 ml = Rp2.900'),
('Air Hangat','ml',1,'Harga mengikuti baris resep Honey Usucha: 150 ml = Rp150'),
('Powder Strawberry','gram',125,'20 gram = Rp2.500'),
('Krimer','gram',50,'10 gram = Rp500'),
('Powder Ube','gram',125,'20 gram = Rp2.500'),
('Saus Karamel','ml',79,'20 ml = Rp1.580'),
('Powder Vanilla','gram',150,'20 gram = Rp3.000'),
('Creamer Vanilla','gram',68,'20 gram = Rp1.360; terpisah dari Krimer'),
('Powder Coklat','gram',150,'20 gram = Rp3.000'),
('Paper Cup + Tutup','pcs',1250,'Harga per cup untuk varian hangat')
on conflict (name) do nothing;

insert into public.franchise_products (name, official_hpp, notes) values
('Matcha OG',6800,'Nama katalog DrinkFlow: Matcha Original'),
('Cloud Matcha',8194,'Nama katalog DrinkFlow: Matcha Cloud'),
('Matcha Cookies',8638,'Nama katalog DrinkFlow: Matcha Cookies'),
('Coconut Matcha',8982,'Nama katalog DrinkFlow: Matcha Coconut'),
('Honey Matcha',7820,'Nama katalog DrinkFlow: Honey Matcha'),
('Strawberry Cream Matcha',9800,'Nama katalog DrinkFlow: Strawberry Cream Matcha'),
('Ube Cream Matcha Latte',9800,'Nama katalog DrinkFlow: Ube Matcha Cream'),
('Caramel Matcha',8300,'Dokumen mencantumkan HPP Rp8.300, tetapi jumlah biaya per baris terbaca Rp8.570; perlu verifikasi'),
('Vanilla Matcha',10832,'Belum ada produk tersendiri di katalog DrinkFlow'),
('Choco Matcha',9472,'Nama katalog DrinkFlow: Coklat Matcha'),
('Hot Matcha Latte',5843,'Belum ada produk tersendiri di katalog DrinkFlow'),
('Honey Usucha',5185,'Belum ada produk tersendiri di katalog DrinkFlow')
on conflict (name) do nothing;

-- Per-line costs preserve the exact figures printed in the source sheets.
with recipe(product_name, ingredient_name, quantity, unit, line_cost) as (
 values
 ('Matcha OG','Bubuk Matcha',8,'gram',2920),('Matcha OG','Susu Kental Manis (SKM)',30,'ml',900),('Matcha OG','Susu UHT',100,'ml',1768),('Matcha OG','Air',40,'ml',12),('Matcha OG','Es Batu',200,'gram',200),('Matcha OG','Cup + Tutup 14 Oz',1,'pcs',1000),
 ('Cloud Matcha','Bubuk Matcha',8,'gram',2920),('Cloud Matcha','Cloud Cream',20,'gram',1925),('Cloud Matcha','Susu Kental Manis (SKM)',30,'ml',900),('Cloud Matcha','Susu UHT',70,'ml',1237),('Cloud Matcha','Air',40,'ml',12),('Cloud Matcha','Es Batu',200,'gram',200),('Cloud Matcha','Cup + Tutup 14 Oz',1,'pcs',1000),
 ('Matcha Cookies','Bubuk Matcha',8,'gram',2920),('Matcha Cookies','Matcha Crumb',10,'gram',840),('Matcha Cookies','Milky Cream',30,'gram',998),('Matcha Cookies','Susu Kental Manis (SKM)',30,'ml',900),('Matcha Cookies','Susu UHT',100,'ml',1768),('Matcha Cookies','Air',40,'ml',12),('Matcha Cookies','Es Batu',200,'gram',200),('Matcha Cookies','Cup + Tutup 14 Oz',1,'pcs',1000),
 ('Coconut Matcha','Bubuk Matcha',8,'gram',2920),('Coconut Matcha','Powder Santan',15,'gram',1350),('Coconut Matcha','Susu Kental Manis (SKM)',15,'ml',600),('Coconut Matcha','Hydro Coco',100,'ml',2900),('Coconut Matcha','Air Hangat',40,'ml',12),('Coconut Matcha','Es Batu',200,'gram',200),('Coconut Matcha','Cup + Tutup 14 Oz',1,'pcs',1000),
 ('Honey Matcha','Bubuk Matcha',8,'gram',2920),('Honey Matcha','Madu',15,'ml',1470),('Honey Matcha','Susu Kental Manis (SKM)',15,'ml',450),('Honey Matcha','Susu UHT',100,'ml',1768),('Honey Matcha','Air',40,'ml',12),('Honey Matcha','Es Batu',200,'gram',200),('Honey Matcha','Cup + Tutup 14 Oz',1,'pcs',1000),
 ('Strawberry Cream Matcha','Bubuk Matcha',8,'gram',2920),('Strawberry Cream Matcha','Powder Strawberry',20,'gram',2500),('Strawberry Cream Matcha','Krimer',10,'gram',500),('Strawberry Cream Matcha','Susu Kental Manis (SKM)',30,'ml',900),('Strawberry Cream Matcha','Susu UHT',100,'ml',1768),('Strawberry Cream Matcha','Air',40,'ml',12),('Strawberry Cream Matcha','Es Batu',200,'gram',200),('Strawberry Cream Matcha','Cup + Tutup 14 Oz',1,'pcs',1000),
 ('Ube Cream Matcha Latte','Bubuk Matcha',8,'gram',2920),('Ube Cream Matcha Latte','Powder Ube',20,'gram',2500),('Ube Cream Matcha Latte','Susu Kental Manis (SKM)',30,'ml',900),('Ube Cream Matcha Latte','Susu UHT',100,'ml',1768),('Ube Cream Matcha Latte','Krimer',10,'gram',500),('Ube Cream Matcha Latte','Air',40,'ml',12),('Ube Cream Matcha Latte','Es Batu',200,'gram',200),('Ube Cream Matcha Latte','Cup + Tutup 14 Oz',1,'pcs',1000),
 ('Caramel Matcha','Bubuk Matcha',8,'gram',2920),('Caramel Matcha','Saus Karamel',30,'ml',2370),('Caramel Matcha','Susu Kental Manis (SKM)',10,'ml',300),('Caramel Matcha','Susu UHT',100,'ml',1768),('Caramel Matcha','Air',40,'ml',12),('Caramel Matcha','Es Batu',200,'gram',200),('Caramel Matcha','Cup + Tutup 14 Oz',1,'pcs',1000),
 ('Vanilla Matcha','Bubuk Matcha',8,'gram',2920),('Vanilla Matcha','Powder Vanilla',20,'gram',3000),('Vanilla Matcha','Susu Kental Manis (SKM)',20,'ml',620),('Vanilla Matcha','Susu UHT',100,'ml',1780),('Vanilla Matcha','Creamer Vanilla',20,'gram',1360),('Vanilla Matcha','Air',40,'ml',12),('Vanilla Matcha','Es Batu',140,'gram',140),('Vanilla Matcha','Cup + Tutup 14 Oz',1,'pcs',1000),
 ('Choco Matcha','Bubuk Matcha',8,'gram',2920),('Choco Matcha','Powder Coklat',20,'gram',3000),('Choco Matcha','Susu Kental Manis (SKM)',20,'ml',620),('Choco Matcha','Susu UHT',100,'ml',1780),('Choco Matcha','Air',40,'ml',12),('Choco Matcha','Es Batu',140,'gram',140),('Choco Matcha','Cup + Tutup 14 Oz',1,'pcs',1000),
 ('Hot Matcha Latte','Bubuk Matcha',5,'gram',1825),('Hot Matcha Latte','Susu Kental Manis (SKM)',20,'ml',620),('Hot Matcha Latte','Air Hangat',40,'ml',12),('Hot Matcha Latte','Susu UHT',120,'ml',2136),('Hot Matcha Latte','Paper Cup + Tutup',1,'pcs',1250),
 ('Honey Usucha','Bubuk Matcha',5,'gram',1825),('Honey Usucha','Madu',20,'ml',1960),('Honey Usucha','Air Hangat',150,'ml',150),('Honey Usucha','Paper Cup + Tutup',1,'pcs',1250)
)
insert into public.franchise_recipe_items(product_id,ingredient_id,quantity,unit,standard_line_cost)
select p.id,i.id,r.quantity,r.unit,r.line_cost
from recipe r
join public.franchise_products p on p.name=r.product_name
join public.franchise_ingredients i on i.name=r.ingredient_name
on conflict (product_id,ingredient_id) do nothing;


-- Keep an audit trail for edits made in the franchise setup workspace.
create table if not exists public.franchise_audit_log (
  id uuid primary key default gen_random_uuid(),
  table_name text not null,
  record_id uuid not null,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  old_data jsonb,
  new_data jsonb,
  changed_by uuid references auth.users(id),
  changed_at timestamptz not null default now()
);
alter table public.franchise_audit_log enable row level security;
drop policy if exists franchise_audit_owner_read on public.franchise_audit_log;
create policy franchise_audit_owner_read on public.franchise_audit_log
for select to authenticated using (public.is_owner());
grant select on public.franchise_audit_log to authenticated;

create or replace function public.log_franchise_setup_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_old jsonb;
  v_new jsonb;
  v_id uuid;
begin
  if tg_op = 'DELETE' then
    v_old := to_jsonb(old); v_new := null; v_id := old.id;
  elsif tg_op = 'UPDATE' then
    v_old := to_jsonb(old); v_new := to_jsonb(new); v_id := new.id;
  else
    v_old := null; v_new := to_jsonb(new); v_id := new.id;
  end if;
  insert into public.franchise_audit_log(table_name,record_id,action,old_data,new_data,changed_by)
  values (tg_table_name,v_id,tg_op,v_old,v_new,auth.uid());
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

drop trigger if exists franchise_ingredients_audit on public.franchise_ingredients;
create trigger franchise_ingredients_audit after insert or update or delete on public.franchise_ingredients
for each row execute function public.log_franchise_setup_change();
drop trigger if exists franchise_products_audit on public.franchise_products;
create trigger franchise_products_audit after insert or update or delete on public.franchise_products
for each row execute function public.log_franchise_setup_change();
drop trigger if exists franchise_recipe_items_audit on public.franchise_recipe_items;
create trigger franchise_recipe_items_audit after insert or update or delete on public.franchise_recipe_items
for each row execute function public.log_franchise_setup_change();

commit;
