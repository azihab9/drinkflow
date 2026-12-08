-- Prevent public customers from marking their own orders as internal tests.
-- Existing is_test=true test orders are intentionally preserved.
begin;

create or replace function public.mark_test_order()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- The public storefront must never decide whether an order is a test.
  -- Internal test marking must be done through a trusted, owner-only workflow.
  new.is_test := false;
  return new;
end;
$$;

comment on function public.mark_test_order() is
'Forces newly inserted public orders to is_test=false. Existing internal test rows are preserved; test marking must use a trusted owner-only workflow.';

commit;
