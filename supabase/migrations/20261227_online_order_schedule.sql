-- MATCHABOY ordering schedule and manual closure
-- Schedule: Monday-Saturday 11:00-18:00 WIB; Sunday closed.
-- Manual closure remains active until the Owner reopens ordering.

alter table public.online_order_settings
  add column if not exists manual_closed boolean not null default false;

create or replace function public.online_order_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_settings public.online_order_settings%rowtype;
  v_local timestamp without time zone := now() at time zone 'Asia/Jakarta';
  v_day integer;
  v_clock time;
  v_open boolean := false;
  v_reason text;
  v_message text;
begin
  select * into v_settings
  from public.online_order_settings
  where id = 1;

  if not found or not v_settings.is_enabled then
    v_reason := 'disabled';
    v_message := 'Pemesanan online sedang dinonaktifkan oleh outlet.';
  elsif v_settings.manual_closed then
    v_reason := 'manual_closed';
    v_message := 'Pemesanan online sedang ditutup sementara oleh outlet. Silakan coba lagi nanti.';
  else
    v_day := extract(dow from v_local)::integer; -- Sunday=0
    v_clock := v_local::time;
    v_open := v_day between 1 and 6
      and v_clock >= time '11:00'
      and v_clock < time '18:00';

    if v_open then
      v_reason := 'open';
      v_message := 'Pemesanan online sedang buka.';
    else
      v_reason := 'outside_hours';
      v_message := 'Jam pemesanan online Senin–Sabtu, pukul 11.00–18.00 WIB. Minggu tutup.';
    end if;
  end if;

  return jsonb_build_object(
    'enabled', coalesce(v_open, false) and coalesce(v_settings.is_enabled, false)
      and not coalesce(v_settings.manual_closed, false),
    'reason', v_reason,
    'message', v_message,
    'manual_closed', coalesce(v_settings.manual_closed, false),
    'is_enabled', coalesce(v_settings.is_enabled, false),
    'day_of_week', extract(dow from v_local)::integer,
    'local_time', to_char(v_local, 'HH24:MI')
  );
end;
$$;

create or replace function public.online_order_set_manual_closed(p_closed boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Akses Owner diperlukan.';
  end if;

  update public.online_order_settings
  set manual_closed = coalesce(p_closed, false),
      updated_at = now(),
      updated_by = auth.uid()
  where id = 1;

  if not found then
    raise exception 'Pengaturan pemesanan online tidak ditemukan.';
  end if;

  return public.online_order_status();
end;
$$;

create or replace function public.guard_online_order_schedule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status jsonb;
begin
  if new.is_online_order then
    v_status := public.online_order_status();
    if coalesce((v_status->>'enabled')::boolean, false) is not true then
      raise exception '%', coalesce(v_status->>'message', 'Pemesanan online sedang ditutup.');
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_online_order_schedule on public.orders;
create trigger trg_guard_online_order_schedule
before insert on public.orders
for each row
execute function public.guard_online_order_schedule();

revoke all on function public.online_order_status() from public;
revoke all on function public.online_order_set_manual_closed(boolean) from public;
grant execute on function public.online_order_status() to anon, authenticated;
grant execute on function public.online_order_set_manual_closed(boolean) to authenticated;
