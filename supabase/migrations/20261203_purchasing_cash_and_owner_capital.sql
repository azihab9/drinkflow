-- Record purchasing cash source and owner-funded purchases.
-- Inventory remains independent from POS: stock is still added only by receive_purchase().
begin;

alter table public.purchases
  add column if not exists payment_account_id uuid references public.cash_accounts(id),
  add column if not exists cash_transaction_id uuid references public.cash_transactions(id),
  add column if not exists payment_method text;

create table if not exists public.owner_capital_contributions (
  id uuid primary key default gen_random_uuid(),
  contribution_date date not null default current_date,
  amount numeric(14,2) not null check (amount > 0),
  contribution_type text not null default 'purchase_paid_personally',
  description text not null,
  source_type text not null,
  source_id uuid not null,
  purchase_id uuid references public.purchases(id) on delete restrict,
  cash_account_id uuid references public.cash_accounts(id),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  constraint owner_capital_contributions_source_once unique (source_type, source_id)
);

alter table public.owner_capital_contributions enable row level security;
drop policy if exists "Owner reads capital contributions" on public.owner_capital_contributions;
create policy "Owner reads capital contributions"
on public.owner_capital_contributions
for select to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
));
grant select on public.owner_capital_contributions to authenticated;

-- Any business expense paid directly from the owner's personal account is also
-- recorded as an owner contribution, without adding cash to the business account.
create or replace function public.capture_personal_expense_as_capital()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account_code text;
begin
  select code into v_account_code
  from public.cash_accounts
  where id = new.cash_account_id;

  if v_account_code = 'personal' then
    insert into public.owner_capital_contributions
      (contribution_date, amount, contribution_type, description,
       source_type, source_id, cash_account_id, created_by)
    values
      (new.expense_date, new.amount, 'expense_paid_personally',
       'Modal pemilik: ' || coalesce(nullif(trim(new.description),''),'pengeluaran usaha'),
       'expense', new.id, new.cash_account_id, auth.uid())
    on conflict (source_type, source_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_capture_personal_expense_as_capital on public.expenses;
create trigger trg_capture_personal_expense_as_capital
after insert on public.expenses
for each row execute function public.capture_personal_expense_as_capital();

create or replace function public.create_purchase_with_cash(
  p_supplier_id uuid,
  p_items jsonb,
  p_notes text,
  p_cash_account_id uuid,
  p_payment_method text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account public.cash_accounts%rowtype;
  v_purchase_result jsonb;
  v_purchase_id uuid;
  v_purchase_number text;
  v_total numeric(14,2) := 0;
  v_movement numeric(14,2) := 0;
  v_cash_tx_id uuid;
  v_item jsonb;
  v_qty numeric;
  v_price numeric;
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Unauthorized user access';
  end if;

  if p_cash_account_id is null then
    raise exception 'Pilih sumber dana pembelian.';
  end if;

  if p_payment_method is null or p_payment_method not in ('cash','qris','transfer') then
    raise exception 'Metode pembayaran tidak valid.';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 then
    raise exception 'Item pembelian belum diisi.';
  end if;

  -- Calculate purchase total using the same package-level values as create_purchase().
  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_qty := coalesce(
      nullif(v_item->>'purchase_quantity','')::numeric,
      nullif(v_item->>'quantity','')::numeric
    );
    v_price := coalesce(
      nullif(v_item->>'purchase_unit_cost','')::numeric,
      nullif(v_item->>'unit_cost','')::numeric
    );
    if v_qty is null or v_qty <= 0 or v_price is null or v_price < 0 then
      raise exception 'Jumlah atau harga pembelian tidak valid.';
    end if;
    v_total := v_total + (v_qty * v_price);
  end loop;

  if v_total <= 0 then
    raise exception 'Total pembelian harus lebih dari nol.';
  end if;

  select * into v_account
  from public.cash_accounts
  where id = p_cash_account_id and is_active and opening_balance_set
  for update;

  if not found then
    raise exception 'Atur saldo awal sumber dana terlebih dahulu di Finance.';
  end if;

  if current_date < v_account.opening_balance_date then
    raise exception 'Tanggal mulai saldo awal berada setelah tanggal pembelian.';
  end if;

  select coalesce(sum(
    case when transaction_type in ('income','transfer_in') then amount else -amount end
  ),0)
  into v_movement
  from public.cash_transactions
  where account_id = p_cash_account_id
    and transaction_date >= v_account.opening_balance_date;

  if v_total > coalesce(v_account.opening_balance,0) + v_movement then
    raise exception 'Saldo sumber dana tidak mencukupi. Pilih sumber dana lain atau koreksi saldo awal.';
  end if;

  -- Keep the existing purchase validation and item creation as the source of truth.
  v_purchase_result := public.create_purchase(p_supplier_id, p_items, p_notes);
  if coalesce((v_purchase_result->>'success')::boolean,false) is not true then
    raise exception 'Draft pembelian tidak berhasil dibuat.';
  end if;

  v_purchase_id := (v_purchase_result->>'purchase_id')::uuid;
  v_purchase_number := v_purchase_result->>'purchase_number';

  insert into public.cash_transactions
    (account_id, transaction_date, transaction_type, amount, category, description,
     payment_method, source_type, source_id, created_by)
  values
    (p_cash_account_id, current_date, 'expense', v_total, 'Pembelian bahan baku',
     'Pembayaran pembelian ' || coalesce(v_purchase_number, v_purchase_id::text),
     p_payment_method, 'purchase', v_purchase_id, auth.uid())
  returning id into v_cash_tx_id;

  update public.purchases
  set payment_account_id = p_cash_account_id,
      cash_transaction_id = v_cash_tx_id,
      payment_method = p_payment_method
  where id = v_purchase_id;

  -- A personal-account payment is an owner contribution paid directly to the supplier.
  -- It reduces personal cash, but does not create fictitious business cash inflow.
  if v_account.code = 'personal' then
    insert into public.owner_capital_contributions
      (contribution_date, amount, contribution_type, description,
       source_type, source_id, purchase_id, cash_account_id, created_by)
    values
      (current_date, v_total, 'purchase_paid_personally',
       'Modal pemilik: pembayaran pembelian ' || coalesce(v_purchase_number, v_purchase_id::text),
       'purchase', v_purchase_id, v_purchase_id, p_cash_account_id, auth.uid());
  end if;

  return v_purchase_result || jsonb_build_object(
    'payment_account', v_account.name,
    'payment_method', p_payment_method,
    'owner_capital_contribution', case when v_account.code = 'personal' then v_total else 0 end,
    'cash_transaction_id', v_cash_tx_id
  );
end;
$$;

grant execute on function public.create_purchase_with_cash(uuid,jsonb,text,uuid,text) to authenticated;

commit;
