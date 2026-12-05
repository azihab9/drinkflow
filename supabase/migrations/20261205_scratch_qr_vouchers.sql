begin;

alter table public.scratch_vouchers
  add column if not exists qr_token text;

update public.scratch_vouchers
set qr_token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
where qr_token is null;

alter table public.scratch_vouchers
  alter column qr_token set not null;

create unique index if not exists scratch_vouchers_qr_token_uidx
  on public.scratch_vouchers(qr_token);

-- Preserve the weighted draw algorithm while returning a private, high-entropy QR token.
create or replace function public.scratch_claim(p_campaign_slug text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
 c public.scratch_campaigns%rowtype;
 p public.scratch_prizes%rowtype;
 v_phone text := public.scratch_normalize_phone(p_phone);
 v_count integer;
 v_participant uuid;
 v_code text;
 v_qr_token text;
 v_slots_remaining integer;
 v_wins_remaining integer;
 v_win_probability numeric;
begin
 if length(v_phone)<9 or length(v_phone)>15 then
  raise exception 'Nomor HP tidak valid.';
 end if;

 select * into c
 from public.scratch_campaigns
 where slug=lower(trim(p_campaign_slug)) and is_active
 for update;

 if not found then
  raise exception 'Campaign tidak ditemukan atau tidak aktif.';
 end if;

 if now()<c.starts_at or now()>c.ends_at then
  raise exception 'Periode Scratch & Win belum dimulai atau sudah berakhir.';
 end if;

 if exists(
  select 1 from public.scratch_participants
  where campaign_id=c.id and phone_normalized=v_phone
 ) then
  raise exception 'Nomor HP ini sudah mengikuti campaign.';
 end if;

 select count(*) into v_count
 from public.scratch_participants
 where campaign_id=c.id;

 if v_count>=c.participant_limit then
  raise exception 'Kuota peserta campaign sudah habis.';
 end if;

 v_slots_remaining:=c.participant_limit-v_count;

 select coalesce(sum(greatest(quantity-awarded_count,0)),0)::integer
 into v_wins_remaining
 from public.scratch_prizes
 where campaign_id=c.id;

 if v_wins_remaining>0 and v_slots_remaining>0 then
  v_win_probability:=least(1::numeric,v_wins_remaining::numeric/v_slots_remaining::numeric);
 else
  v_win_probability:=0;
 end if;

 if random()<v_win_probability then
  select * into p
  from public.scratch_prizes
  where campaign_id=c.id and awarded_count<quantity
  order by random()
  limit 1
  for update;

  if found then
   update public.scratch_prizes
   set awarded_count=awarded_count+1
   where id=p.id;

   insert into public.scratch_participants(campaign_id,phone_normalized,outcome,prize_id)
   values(c.id,v_phone,'win',p.id)
   returning id into v_participant;

   v_code:=upper(left(regexp_replace(p.prize_name,'[^A-Za-z]','','g'),8))
     ||'-'||lpad((floor(random()*10000))::int::text,4,'0');

   while exists(select 1 from public.scratch_vouchers where code=v_code) loop
    v_code:=upper(left(regexp_replace(p.prize_name,'[^A-Za-z]','','g'),8))
      ||'-'||lpad((floor(random()*10000))::int::text,4,'0');
   end loop;

   v_qr_token:=replace(gen_random_uuid()::text,'-','')
     ||replace(gen_random_uuid()::text,'-','');

   insert into public.scratch_vouchers(
    participant_id,campaign_id,prize_id,phone_normalized,code,qr_token,discount_amount
   )
   values(v_participant,c.id,p.id,v_phone,v_code,v_qr_token,p.discount_amount);

   return jsonb_build_object(
    'success',true,'outcome','win','prize',p.prize_name,
    'discount_amount',p.discount_amount,'voucher_code',v_code,
    'qr_token',v_qr_token,'campaign_name',c.name
   );
  end if;
 end if;

 insert into public.scratch_participants(campaign_id,phone_normalized,outcome)
 values(c.id,v_phone,'lose');

 return jsonb_build_object('success',true,'outcome','lose','campaign_name',c.name);
end;
$function$;

-- Cashier redeems using the unguessable QR token. Phone entry is no longer required.
create or replace function public.scratch_apply_voucher(
 p_order_id uuid,
 p_code text,
 p_phone text default null
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $function$
declare
 o public.orders%rowtype;
 v public.scratch_vouchers%rowtype;
 total numeric(14,2);
begin
 if auth.uid() is null or not(public.is_cashier() or public.is_owner()) then
  raise exception 'Unauthorized user access';
 end if;

 select * into o from public.orders where id=p_order_id for update;
 if not found or o.order_status<>'pending' then
  raise exception 'Pesanan tidak ditemukan atau bukan pending.';
 end if;

 select * into v
 from public.scratch_vouchers
 where qr_token=trim(coalesce(p_code,''))
 for update;

 if not found then
  raise exception 'QR voucher tidak valid. Minta pelanggan menunjukkan QR yang benar.';
 end if;

 if v.status<>'issued' then
  raise exception 'Voucher sudah digunakan atau sedang dipakai.';
 end if;

 if not exists(
  select 1 from public.scratch_campaigns
  where id=v.campaign_id and ends_at>=now()
 ) then
  update public.scratch_vouchers set status='expired' where id=v.id;
  raise exception 'Voucher sudah kedaluwarsa.';
 end if;

 total:=greatest(0,coalesce(o.subtotal,0)-v.discount_amount);

 update public.orders
 set discount_amount=least(v.discount_amount,coalesce(o.subtotal,0)),
     total_amount=total,
     net_amount=greatest(0,total-coalesce(o.platform_fee,0)),
     notes=concat_ws(' | ',nullif(o.notes,''),'Voucher Scratch & Win: '||v.code)
 where id=o.id;

 update public.scratch_vouchers
 set status='reserved',order_id=o.id
 where id=v.id;

 return jsonb_build_object(
  'success',true,
  'discount_amount',least(v.discount_amount,coalesce(o.subtotal,0)),
  'total_amount',total,
  'net_amount',greatest(0,total-coalesce(o.platform_fee,0))
 );
end;
$function$;

grant execute on function public.scratch_claim(text,text) to anon,authenticated;
grant execute on function public.scratch_apply_voucher(uuid,text,text) to authenticated;

commit;
