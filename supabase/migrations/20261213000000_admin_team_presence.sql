create table if not exists public.admin_presence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_seen_at timestamptz not null default now()
);

alter table public.admin_presence enable row level security;
revoke all on table public.admin_presence from public, anon, authenticated;

create or replace function public.admin_record_presence()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('view_dashboard') then
    raise exception 'Administrator dashboard access is required';
  end if;

  insert into public.admin_presence (user_id, last_seen_at)
  values ((select auth.uid()), now())
  on conflict (user_id) do update set last_seen_at = excluded.last_seen_at;
end;
$$;

revoke all on function public.admin_record_presence() from public, anon;
grant execute on function public.admin_record_presence() to authenticated;

drop function public.admin_list_team();
create function public.admin_list_team()
returns table (
  user_id uuid,
  email text,
  tier_id uuid,
  tier_name text,
  preset text,
  created_at timestamptz,
  email_verified boolean,
  mfa_verified boolean,
  display_name text,
  avatar_path text,
  last_sign_in_at timestamptz,
  last_seen_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Only the CEO can manage the administrator team';
  end if;

  return query
  select
    m.user_id,
    u.email::text,
    t.id,
    t.name,
    t.preset,
    m.created_at,
    u.email_confirmed_at is not null,
    exists (
      select 1
      from auth.mfa_factors f
      where f.user_id = u.id
        and f.factor_type = 'totp'
        and f.status = 'verified'
    ),
    p.display_name,
    p.avatar_path,
    u.last_sign_in_at,
    presence.last_seen_at
  from public.admin_memberships m
  join auth.users u on u.id = m.user_id
  join public.admin_tiers t on t.id = m.tier_id
  left join public.admin_profiles p on p.user_id = m.user_id
  left join public.admin_presence presence on presence.user_id = m.user_id
  order by case t.preset when 'owner' then 0 when 'manager' then 1 when 'reviewer' then 2 else 3 end, u.email;
end;
$$;

revoke all on function public.admin_list_team() from public, anon;
grant execute on function public.admin_list_team() to authenticated;
