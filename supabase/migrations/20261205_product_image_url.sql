-- DrinkFlow: optional per-product image URL for POS and catalog.
alter table public.products
  add column if not exists image_url text;

comment on column public.products.image_url is
  'Optional direct HTTP(S) image URL used by the POS product card.';
