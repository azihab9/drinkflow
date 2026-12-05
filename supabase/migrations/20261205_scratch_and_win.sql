-- MATCHABOY Scratch & Win
begin;
alter table public.orders add column if not exists discount_amount numeric(14,2) not null default 0;

create table if not exists public.scratch_campaigns (
 id uuid primary key default gen_random_uuid(), name text not null, slug text not null unique,
 starts_at timestamptz not null, ends_at timestamptz not null,
 participant_limit integer not null check(participant_limit>0), is_active boolean not null default false,
 created_by uuid not null references auth.users(id), created_at timestamptz not null default now(),
 check(ends_at>starts_at)
);
create table if not exists public.scratch_prizes (
 id uuid primary key default gen_random_uuid(), campaign_id uuid not null references public.scratch_campaigns(id) on delete cascade,
 prize_name text not null, discount_amount numeric(14,2) not null check(discount_amount>0),
 quantity integer not null check(quantity>=0), awarded_count integer not null default 0 check(awarded_count>=0),
 created_at timestamptz not null default now(), unique(campaign_id,prize_name), check(awarded_count<=quantity)
);
create table if not exists public.scratch_participants (
 id uuid primary key default gen_random_uuid(), campaign_id uuid not null references public.scratch_campaigns(id) on delete cascade,
 phone_normalized text not null, outcome text not null check(outcome in('win','lose')),
 prize_id uuid references public.scratch_prizes(id), created_at timestamptz not null default now(),
 unique(campaign_id,phone_normalized),
 check((outcome='win' and prize_id is not null) or (outcome='lose' and prize_id is null))
);
create table if not exists public.scratch_vouchers (
 id uuid primary key default gen_random_uuid(), participant_id uuid not null unique references public.scratch_participants(id) on delete cascade,
 campaign_id uuid not null references public.scratch_campaigns(id) on delete cascade,
 prize_id uuid not null references public.scratch_prizes(id), phone_normalized text not null,
 code text not null unique, discount_amount numeric(14,2) not null check(discount_amount>0),
 status text not null default 'issued' check(status in('issued','reserved','redeemed','expired')),
 order_id uuid references public.orders(id), issued_at timestamptz not null default now(), redeemed_at timestamptz
);
create index if not exists scratch_vouchers_code_idx on public.scratch_vouchers(code);
create index if not exists scratch_vouchers_campaign_status_idx on public.scratch_vouchers(campaign_id,status);
alter table public.scratch_campaigns enable row level security;
alter table public.scratch_prizes enable row level security;
alter table public.scratch_participants enable row level security;
alter table public.scratch_vouchers enable row level security;
drop policy if exists "Owner manages scratch campaigns" on public.scratch_campaigns;
create policy "Owner manages scratch campaigns" on public.scratch_campaigns for all to authenticated using(public.is_owner()) with check(public.is_owner());
drop policy if exists "Owner manages scratch prizes" on public.scratch_prizes;
create policy "Owner manages scratch prizes" on public.scratch_prizes for all to authenticated using(public.is_owner()) with check(public.is_owner());
drop policy if exists "Owner reads scratch participants" on public.scratch_participants;
create policy "Owner reads scratch participants" on public.scratch_participants for select to authenticated using(public.is_owner());
drop policy if exists "Owner reads scratch vouchers" on public.scratch_vouchers;
create policy "Owner reads scratch vouchers" on public.scratch_vouchers for select to authenticated using(public.is_owner());

create or replace function public.scratch_normalize_phone(p_phone text)
returns text language sql immutable as $$
 with digits as (select regexp_replace(coalesce(p_phone,''),'[^0-9]','','g') as value)
 select case
  when left(value,2)='62' then '0'||substr(value,3)
  when left(value,1)='8' then '0'||value
  else value
 end from digits
$$;

create or replace function public.scratch_claim(p_campaign_slug text,p_phone text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
 c public.scratch_campaigns%rowtype; p public.scratch_prizes%rowtype;
 v_phone text:=public.scratch_normalize_phone(p_phone); v_count integer; v_participant uuid; v_code text;
begin
 if length(v_phone)<9 or length(v_phone)>15 then raise exception 'Nomor HP tidak valid.'; end if;
 select * into c from public.scratch_campaigns where slug=lower(trim(p_campaign_slug)) and is_active for update;
 if not found then raise exception 'Campaign tidak ditemukan atau tidak aktif.'; end if;
 if now()<c.starts_at or now()>c.ends_at then raise exception 'Periode Scratch & Win belum dimulai atau sudah berakhir.'; end if;
 if exists(select 1 from public.scratch_participants where campaign_id=c.id and phone_normalized=v_phone) then raise exception 'Nomor HP ini sudah mengikuti campaign.'; end if;
 select count(*) into v_count from public.scratch_participants where campaign_id=c.id;
 if v_count>=c.participant_limit then raise exception 'Kuota peserta campaign sudah habis.'; end if;
 select * into p from public.scratch_prizes where campaign_id=c.id and awarded_count<quantity order by random() limit 1 for update;
 if found then
  update public.scratch_prizes set awarded_count=awarded_count+1 where id=p.id;
  insert into public.scratch_participants(campaign_id,phone_normalized,outcome,prize_id) values(c.id,v_phone,'win',p.id) returning id into v_participant;
  v_code:=upper(left(regexp_replace(p.prize_name,'[^A-Za-z]','','g'),8))||'-'||lpad((floor(random()*10000))::int::text,4,'0');
  while exists(select 1 from public.scratch_vouchers where code=v_code) loop
   v_code:=upper(left(regexp_replace(p.prize_name,'[^A-Za-z]','','g'),8))||'-'||lpad((floor(random()*10000))::int::text,4,'0');
  end loop;
  insert into public.scratch_vouchers(participant_id,campaign_id,prize_id,phone_normalized,code,discount_amount)
  values(v_participant,c.id,p.id,v_phone,v_code,p.discount_amount);
  return jsonb_build_object('success',true,'outcome','win','prize',p.prize_name,'discount_amount',p.discount_amount,'voucher_code',v_code,'campaign_name',c.name);
 else
  insert into public.scratch_participants(campaign_id,phone_normalized,outcome) values(c.id,v_phone,'lose');
  return jsonb_build_object('success',true,'outcome','lose','campaign_name',c.name);
 end if;
end $$;

create or replace function public.scratch_apply_voucher(p_order_id uuid,p_code text,p_phone text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare o public.orders%rowtype; v public.scratch_vouchers%rowtype; ph text:=public.scratch_normalize_phone(p_phone); total numeric(14,2);
begin
 if auth.uid() is null or not(public.is_cashier() or public.is_owner()) then raise exception 'Unauthorized user access'; end if;
 select * into o from public.orders where id=p_order_id for update;
 if not found or o.order_status<>'pending' then raise exception 'Pesanan tidak ditemukan atau bukan pending.'; end if;
 select * into v from public.scratch_vouchers where code=upper(trim(p_code)) for update;
 if not found then raise exception 'Kode voucher tidak ditemukan.'; end if;
 if v.status<>'issued' then raise exception 'Voucher sudah digunakan atau sedang dipakai.'; end if;
 if v.phone_normalized<>ph then raise exception 'Nomor HP tidak cocok dengan voucher.'; end if;
 if not exists(select 1 from public.scratch_campaigns where id=v.campaign_id and ends_at>=now()) then
  update public.scratch_vouchers set status='expired' where id=v.id;
  raise exception 'Voucher sudah kedaluwarsa.';
 end if;
 total:=greatest(0,coalesce(o.subtotal,0)-v.discount_amount);
 update public.orders set discount_amount=least(v.discount_amount,coalesce(o.subtotal,0)),total_amount=total,
  net_amount=greatest(0,total-coalesce(o.platform_fee,0)),
  notes=concat_ws(' | ',nullif(o.notes,''),'Voucher Scratch & Win: '||v.code) where id=o.id;
 update public.scratch_vouchers set status='reserved',order_id=o.id where id=v.id;
 return jsonb_build_object('success',true,'discount_amount',least(v.discount_amount,coalesce(o.subtotal,0)),
  'total_amount',total,'net_amount',greatest(0,total-coalesce(o.platform_fee,0)));
end $$;

create or replace function public.scratch_sync_voucher_order()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.order_status='completed' and old.order_status is distinct from 'completed' then
  update public.scratch_vouchers set status='redeemed',redeemed_at=now() where order_id=new.id and status='reserved';
 elsif new.order_status='cancelled' and old.order_status is distinct from 'cancelled' then
  update public.scratch_vouchers set status='issued',order_id=null where order_id=new.id and status='reserved';
 end if;
 return new;
end $$;
drop trigger if exists trg_scratch_sync_voucher_order on public.orders;
create trigger trg_scratch_sync_voucher_order after update of order_status on public.orders for each row execute function public.scratch_sync_voucher_order();
grant execute on function public.scratch_claim(text,text) to anon,authenticated;
grant execute on function public.scratch_apply_voucher(uuid,text,text) to authenticated;
grant execute on function public.scratch_normalize_phone(text) to anon,authenticated;
commit;
