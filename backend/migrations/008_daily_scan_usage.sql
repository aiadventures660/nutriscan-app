begin;

create table if not exists public.scan_usage (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  usage_date date not null,
  scan_count integer not null default 0 check (scan_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (profile_id, usage_date)
);

alter table public.scan_usage enable row level security;
revoke all on public.scan_usage from public, anon, authenticated;
grant select, insert, update on public.scan_usage to service_role;

-- Atomically takes one scan for the day. Returns the new count, or null when
-- the limit is already reached (or p_limit <= 0).
create or replace function public.reserve_scan(
  p_profile uuid,
  p_date date,
  p_limit integer
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_limit is null or p_limit <= 0 then
    return null;
  end if;

  insert into public.scan_usage as su (profile_id, usage_date, scan_count, updated_at)
  values (p_profile, p_date, 1, now())
  on conflict (profile_id, usage_date) do update
    set scan_count = su.scan_count + 1,
        updated_at = now()
    where su.scan_count < p_limit
  returning su.scan_count into v_count;

  return v_count; -- null when the conflict update was skipped
end;
$$;

-- Gives one scan back, never going below 0. Returns the new count.
create or replace function public.release_scan(
  p_profile uuid,
  p_date date
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.scan_usage as su
     set scan_count = greatest(su.scan_count - 1, 0),
         updated_at = now()
   where su.profile_id = p_profile
     and su.usage_date = p_date
  returning su.scan_count into v_count;

  return coalesce(v_count, 0);
end;
$$;

-- Returns today's count, or 0 when there is no row.
create or replace function public.scan_usage_today(
  p_profile uuid,
  p_date date
) returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select su.scan_count
       from public.scan_usage su
      where su.profile_id = p_profile
        and su.usage_date = p_date),
    0
  );
$$;

revoke all on function public.reserve_scan(uuid, date, integer) from public, anon, authenticated;
revoke all on function public.release_scan(uuid, date) from public, anon, authenticated;
revoke all on function public.scan_usage_today(uuid, date) from public, anon, authenticated;

grant execute on function public.reserve_scan(uuid, date, integer) to service_role;
grant execute on function public.release_scan(uuid, date) to service_role;
grant execute on function public.scan_usage_today(uuid, date) to service_role;

commit;
