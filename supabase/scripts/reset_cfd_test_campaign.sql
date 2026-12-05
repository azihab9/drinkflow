-- RESET KHUSUS CAMPAIGN TEST "cfd-test".
-- Jalankan sekali setelah hotfix weighted draw berhasil diterapkan.
-- Ini menghapus seluruh peserta dan voucher pada campaign test tersebut.
begin;

do $$
declare
 v_campaign_id uuid;
begin
 select id into v_campaign_id
 from public.scratch_campaigns
 where slug='cfd-test'
 for update;

 if v_campaign_id is null then
  raise exception 'Campaign test dengan slug cfd-test tidak ditemukan.';
 end if;

 delete from public.scratch_vouchers where campaign_id=v_campaign_id;
 delete from public.scratch_participants where campaign_id=v_campaign_id;
 update public.scratch_prizes
 set awarded_count=0
 where campaign_id=v_campaign_id;
end;
$$;

commit;
