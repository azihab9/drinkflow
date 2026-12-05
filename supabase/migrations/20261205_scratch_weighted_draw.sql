create or replace function public.scratch_claim(p_campaign_slug text,p_phone text)
returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
 c public.scratch_campaigns%rowtype;
 p public.scratch_prizes%rowtype;
 v_phone text:=public.scratch_normalize_phone(p_phone);
 v_count integer;
 v_participant uuid;
 v_code text;
 v_slots_remaining integer;
 v_wins_remaining integer;
 v_win_probability numeric;
begin
 if length(v_phone)<9 or length(v_phone)>15 then
  raise exception 'Nomor HP tidak valid.';
 end if;

 -- Lock campaign row so concurrent claims are evaluated one at a time.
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

 -- Distribute the remaining prize slots across the remaining participant slots.
 -- Example: 5 prizes / 50 slots = 10% initially; the final slots guarantee
 -- the remaining winners if the campaign reaches its participant limit.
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

   insert into public.scratch_vouchers(participant_id,campaign_id,prize_id,phone_normalized,code,discount_amount)
   values(v_participant,c.id,p.id,v_phone,v_code,p.discount_amount);

   return jsonb_build_object(
    'success',true,'outcome','win','prize',p.prize_name,
    'discount_amount',p.discount_amount,'voucher_code',v_code,'campaign_name',c.name
   );
  end if;
 end if;

 insert into public.scratch_participants(campaign_id,phone_normalized,outcome)
 values(c.id,v_phone,'lose');

 return jsonb_build_object('success',true,'outcome','lose','campaign_name',c.name);
end;
$$;
