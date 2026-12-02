-- Repair legacy expenses tables that were created before category_id was present.
-- Existing expense rows remain intact; their category_id stays NULL until manually classified.
begin;

alter table public.expenses
  add column if not exists category_id uuid
  references public.expense_categories(id) on delete restrict;

create index if not exists expenses_category_id_idx
  on public.expenses(category_id);

notify pgrst, 'reload schema';

commit;
