-- Record the authenticated staff member who creates each POS order.
begin;

alter table public.orders
  add column if not exists created_by uuid references auth.users(id) on delete set null;

create or replace function public.set_order_creator()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is not null then
    new.created_by := auth.uid();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_set_order_creator on public.orders;
create trigger trg_set_order_creator
before insert on public.orders
for each row execute function public.set_order_creator();

create or replace function public.get_order_creator_names(p_user_ids uuid[])
returns table(user_id uuid, full_name text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not exists (
    select 1
    from public.profiles me
    where me.id = auth.uid()
      and me.is_active = true
      and me.role in ('owner', 'cashier')
  ) then
    raise exception 'Unauthorized user access';
  end if;

  return query
  select p.id, coalesce(nullif(trim(p.full_name), ''), 'Staf')
  from public.profiles p
  where p.id = any(coalesce(p_user_ids, array[]::uuid[]))
    and p.role in ('owner', 'cashier');
end;
$$;

revoke all on function public.get_order_creator_names(uuid[]) from public, anon;
grant execute on function public.get_order_creator_names(uuid[]) to authenticated;

comment on column public.orders.created_by is
  'Authenticated staff account that created the order. Existing historical orders may be null.';

commit;
