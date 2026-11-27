create or replace function public.admin_recent_activity()
returns table (id uuid, action text, actor_email text, subject_email text, details jsonb, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('view_dashboard') then
    raise exception 'Administrator dashboard access is required';
  end if;

  return query
  select log.id, log.action, actor.email::text, subject.email::text, log.details, log.created_at
  from public.admin_audit_log log
  left join auth.users actor on actor.id = log.actor_id
  left join auth.users subject on subject.id = log.subject_user_id
  order by log.created_at desc
  limit 12;
end;
$$;

create or replace function public.admin_list_team()
returns table (user_id uuid, email text, tier_id uuid, tier_name text, preset text, created_at timestamptz, email_verified boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Administrator team management access is required';
  end if;

  return query
  select m.user_id, u.email::text, t.id, t.name, t.preset, m.created_at, u.email_confirmed_at is not null
  from public.admin_memberships m
  join auth.users u on u.id = m.user_id
  join public.admin_tiers t on t.id = m.tier_id
  order by t.preset, u.email;
end;
$$;
