-- Store the business's initial operating capital for the remaining-capital dashboard.
begin;

create table if not exists public.business_capital_settings (
  id smallint primary key default 1 check (id = 1),
  initial_capital numeric(14,2) not null default 0 check (initial_capital >= 0),
  start_date date not null default current_date,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

alter table public.business_capital_settings enable row level security;

drop policy if exists "Owner manages business capital settings" on public.business_capital_settings;
create policy "Owner manages business capital settings"
on public.business_capital_settings
for all to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
))
with check (exists (
  select 1 from public.profiles p
  where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
));

grant select, insert, update on public.business_capital_settings to authenticated;

commit;
