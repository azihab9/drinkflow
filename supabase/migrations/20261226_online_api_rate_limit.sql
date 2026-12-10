-- Rate limiting for public MATCHABOY online ordering API.
-- Additive only; does not modify POS orders or finance tables.

create table if not exists public.online_api_rate_limits (
  key_hash text not null,
  action text not null check (action in ('quote','create')),
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0 check (request_count >= 0),
  primary key (key_hash, action)
);

alter table public.online_api_rate_limits enable row level security;
revoke all on public.online_api_rate_limits from anon, authenticated;
grant select, insert, update, delete on public.online_api_rate_limits to service_role;

create or replace function public.online_order_rate_limit(
  p_key_hash text,
  p_action text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_key_hash is null or length(p_key_hash) <> 64
     or p_action not in ('quote','create')
     or p_limit < 1 or p_limit > 100
     or p_window_seconds < 1 or p_window_seconds > 3600 then
    raise exception 'Parameter rate limit tidak valid.';
  end if;

  insert into public.online_api_rate_limits as current_limit
    (key_hash, action, window_started_at, request_count)
  values (p_key_hash, p_action, now(), 1)
  on conflict (key_hash, action) do update
  set
    window_started_at = case
      when current_limit.window_started_at <= now() - make_interval(secs => p_window_seconds)
      then now() else current_limit.window_started_at end,
    request_count = case
      when current_limit.window_started_at <= now() - make_interval(secs => p_window_seconds)
      then 1 else current_limit.request_count + 1 end
  returning request_count into v_count;

  return v_count <= p_limit;
end;
$$;

revoke all on function public.online_order_rate_limit(text,text,integer,integer) from public, anon, authenticated;
grant execute on function public.online_order_rate_limit(text,text,integer,integer) to service_role;
