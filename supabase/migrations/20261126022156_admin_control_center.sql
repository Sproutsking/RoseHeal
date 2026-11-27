create table public.admin_tiers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 60),
  preset text not null check (preset in ('owner', 'manager', 'reviewer', 'viewer')),
  is_system boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index admin_tiers_name_unique_idx on public.admin_tiers (lower(btrim(name)));

insert into public.admin_tiers (name, preset, is_system)
values
  ('CEO', 'owner', true),
  ('Operations manager', 'manager', true),
  ('Verification reviewer', 'reviewer', true),
  ('Read only', 'viewer', true)
on conflict do nothing;

create table public.admin_memberships (
  user_id uuid primary key references auth.users (id) on delete cascade,
  tier_id uuid not null references public.admin_tiers (id),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (user_id is distinct from invited_by)
);

create table public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users (id) on delete set null,
  subject_user_id uuid references auth.users (id) on delete set null,
  action text not null check (action in ('tier_created', 'team_member_added', 'team_tier_changed', 'team_member_removed', 'doctor_approved')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index admin_audit_log_created_idx on public.admin_audit_log (created_at desc);
alter table public.admin_audit_log enable row level security;

alter table public.admin_tiers enable row level security;
alter table public.admin_memberships enable row level security;

create function public.ensure_admin_profile_separation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  subject_id uuid;
begin
  if tg_op = 'DELETE' then
    return old;
  end if;

  if tg_table_name = 'admin_memberships' then
    subject_id := new.user_id;
  else
    subject_id := new.id;
  end if;

  perform 1 from auth.users where id = subject_id for update;
  if not found then
    raise exception 'The account does not exist';
  end if;

  if tg_table_name = 'admin_memberships'
    and exists (select 1 from public.profiles where id = subject_id) then
    raise exception 'An administrator account cannot also have a doctor, lab, or pharmacy profile';
  end if;
  if tg_table_name = 'profiles'
    and exists (select 1 from public.admin_memberships where user_id = subject_id) then
    raise exception 'A doctor, lab, or pharmacy account cannot also be an administrator';
  end if;

  return new;
end;
$$;

create trigger admin_memberships_prevent_clinical_profile
before insert or update on public.admin_memberships
for each row execute function public.ensure_admin_profile_separation();

create trigger profiles_prevent_admin_membership
before insert or update on public.profiles
for each row execute function public.ensure_admin_profile_separation();

create function public.current_admin_preset()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select (
    select t.preset
    from public.admin_memberships m
    join public.admin_tiers t on t.id = m.tier_id
    where m.user_id = (select auth.uid())
  )
$$;

create function public.admin_has_capability(p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case public.current_admin_preset()
    when 'owner' then p_capability in ('view_dashboard', 'review_doctors', 'manage_team', 'manage_tiers')
    when 'manager' then p_capability in ('view_dashboard', 'review_doctors', 'manage_team')
    when 'reviewer' then p_capability in ('view_dashboard', 'review_doctors')
    when 'viewer' then p_capability = 'view_dashboard'
    else false
  end
$$;

create function public.admin_get_context()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when public.current_admin_preset() is null then null
    else jsonb_build_object(
      'tier_name', (select t.name
        from public.admin_memberships m
        join public.admin_tiers t on t.id = m.tier_id
        where m.user_id = (select auth.uid())),
      'preset', public.current_admin_preset(),
      'can_view_dashboard', public.admin_has_capability('view_dashboard'),
      'can_review_doctors', public.admin_has_capability('review_doctors'),
      'can_manage_team', public.admin_has_capability('manage_team'),
      'can_manage_tiers', public.admin_has_capability('manage_tiers')
    )
  end
$$;

create function public.write_admin_audit(p_action text, p_subject_user_id uuid, p_details jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.admin_audit_log (actor_id, subject_user_id, action, details)
  values ((select auth.uid()), p_subject_user_id, p_action, coalesce(p_details, '{}'::jsonb));
end;
$$;

create function public.admin_recent_activity()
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
  select log.id, log.action, actor.email, subject.email, log.details, log.created_at
  from public.admin_audit_log log
  left join auth.users actor on actor.id = log.actor_id
  left join auth.users subject on subject.id = log.subject_user_id
  order by log.created_at desc
  limit 12;
end;
$$;

create function public.admin_dashboard_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.admin_has_capability('view_dashboard') then
    raise exception 'Administrator dashboard access is required';
  end if;

  select jsonb_build_object(
    'pending_doctors', count(*) filter (where role = 'doctor' and verification_status = 'pending'),
    'active_doctors', count(*) filter (where role = 'doctor' and verification_status = 'active'),
    'suspended_accounts', count(*) filter (where verification_status = 'suspended'),
    'active_partners', (select count(*) from public.organizations where active),
    'admin_team', (select count(*) from public.admin_memberships),
    'total_cases', (select count(*) from public.cases),
    'lab_requests', (select count(*) from public.lab_requests),
    'prescriptions', (select count(*) from public.prescriptions),
    'partner_sites', coalesce(
      (select jsonb_agg(jsonb_build_object('name', name, 'role', role, 'active', active) order by role, name)
       from public.organizations),
      '[]'::jsonb
    )
  )
  into result
  from public.profiles;

  return result;
end;
$$;

create function public.admin_list_tiers()
returns table (id uuid, name text, preset text, is_system boolean)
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
  select t.id, t.name, t.preset, t.is_system
  from public.admin_tiers t
  order by case t.preset when 'owner' then 1 when 'manager' then 2 when 'reviewer' then 3 else 4 end, t.name;
end;
$$;

create function public.admin_list_team()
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
  select m.user_id, u.email, t.id, t.name, t.preset, m.created_at, u.email_confirmed_at is not null
  from public.admin_memberships m
  join auth.users u on u.id = m.user_id
  join public.admin_tiers t on t.id = m.tier_id
  order by t.preset, u.email;
end;
$$;

create function public.admin_create_tier(p_name text, p_preset text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_id uuid;
begin
  if not public.admin_has_capability('manage_tiers') then
    raise exception 'Only owner-tier administrators can create administrator tiers';
  end if;
  if p_preset not in ('manager', 'reviewer', 'viewer') then
    raise exception 'Choose a supported permission preset';
  end if;
  if length(btrim(p_name)) not between 2 and 60 then
    raise exception 'Tier names must be between 2 and 60 characters';
  end if;

  insert into public.admin_tiers (name, preset, created_by)
  values (btrim(p_name), p_preset, (select auth.uid()))
  returning id into created_id;
  perform public.write_admin_audit('tier_created', null, jsonb_build_object('tier_name', btrim(p_name), 'preset', p_preset));
  return created_id;
end;
$$;

create function public.admin_assign_tier(p_user_id uuid, p_tier_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_preset text := public.current_admin_preset();
  target_preset text;
  existing_preset text;
  actor_rank integer;
  target_rank integer;
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Administrator team management access is required';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'You cannot change your own administrator tier';
  end if;
  if exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'A clinical or partner account cannot also be an administrator';
  end if;

  select t.preset into target_preset from public.admin_tiers t where t.id = p_tier_id;
  if target_preset is null then
    raise exception 'The selected administrator tier does not exist';
  end if;
  if target_preset = 'owner' then
    raise exception 'The CEO tier can only be assigned through trusted database provisioning';
  end if;

  select t.preset into existing_preset
  from public.admin_memberships m
  join public.admin_tiers t on t.id = m.tier_id
  where m.user_id = p_user_id;

  actor_rank := case actor_preset when 'owner' then 4 when 'manager' then 3 when 'reviewer' then 2 else 1 end;
  target_rank := case target_preset when 'owner' then 4 when 'manager' then 3 when 'reviewer' then 2 else 1 end;

  if actor_preset <> 'owner' and target_rank >= actor_rank then
    raise exception 'You cannot assign a tier at or above your own authority';
  end if;
  if existing_preset is not null then
    if actor_preset <> 'owner'
      and (case existing_preset when 'owner' then 4 when 'manager' then 3 when 'reviewer' then 2 else 1 end) >= actor_rank then
      raise exception 'You cannot change an administrator at or above your own authority';
    end if;
  end if;

  insert into public.admin_memberships (user_id, tier_id, invited_by)
  values (p_user_id, p_tier_id, (select auth.uid()))
  on conflict (user_id) do update set tier_id = excluded.tier_id, invited_by = excluded.invited_by;
  perform public.write_admin_audit(
    case when existing_preset is null then 'team_member_added' else 'team_tier_changed' end,
    p_user_id,
    jsonb_build_object('tier_preset', target_preset)
  );
end;
$$;

create function public.admin_remove_member(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_preset text := public.current_admin_preset();
  target_preset text;
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Administrator team management access is required';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'You cannot remove your own administrator access';
  end if;

  select t.preset into target_preset
  from public.admin_memberships m
  join public.admin_tiers t on t.id = m.tier_id
  where m.user_id = p_user_id;
  if target_preset is null then
    raise exception 'The administrator is not on the team';
  end if;
  if actor_preset <> 'owner'
    and (case target_preset when 'owner' then 4 when 'manager' then 3 when 'reviewer' then 2 else 1 end)
      >= (case actor_preset when 'owner' then 4 when 'manager' then 3 when 'reviewer' then 2 else 1 end) then
    raise exception 'You cannot remove an administrator at or above your own authority';
  end if;

  perform public.write_admin_audit('team_member_removed', p_user_id, jsonb_build_object('tier_preset', target_preset));
  delete from public.admin_memberships where user_id = p_user_id;
end;
$$;

drop policy if exists "Admins may review pending doctor profiles" on public.profiles;
create policy "Admins may review pending doctor profiles"
on public.profiles for select to authenticated
using (
  role = 'doctor'
  and verification_status = 'pending'
  and public.admin_has_capability('review_doctors')
);

create or replace function public.admin_approve_doctor(p_doctor_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('review_doctors') then
    raise exception 'Doctor review access is required';
  end if;

  update public.profiles
  set verification_status = 'active'
  where id = p_doctor_id
    and role = 'doctor'
    and verification_status = 'pending';

  if not found then
    raise exception 'No pending doctor application was found';
  end if;
  perform public.write_admin_audit('doctor_approved', p_doctor_id, '{}'::jsonb);
end;
$$;

revoke all on function public.current_admin_preset() from public, anon;
revoke all on function public.ensure_admin_profile_separation() from public, anon, authenticated;
revoke all on function public.admin_has_capability(text) from public, anon;
revoke all on function public.admin_get_context() from public, anon;
revoke all on function public.write_admin_audit(text, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.admin_recent_activity() from public, anon;
revoke all on function public.admin_dashboard_summary() from public, anon;
revoke all on function public.admin_list_tiers() from public, anon;
revoke all on function public.admin_list_team() from public, anon;
revoke all on function public.admin_create_tier(text, text) from public, anon;
revoke all on function public.admin_assign_tier(uuid, uuid) from public, anon;
revoke all on function public.admin_remove_member(uuid) from public, anon;
revoke all on function public.admin_approve_doctor(uuid) from public, anon;

grant execute on function public.current_admin_preset() to authenticated;
grant execute on function public.admin_has_capability(text) to authenticated;
grant execute on function public.admin_get_context() to authenticated;
grant execute on function public.admin_recent_activity() to authenticated;
grant execute on function public.admin_dashboard_summary() to authenticated;
grant execute on function public.admin_list_tiers() to authenticated;
grant execute on function public.admin_list_team() to authenticated;
grant execute on function public.admin_create_tier(text, text) to authenticated;
grant execute on function public.admin_assign_tier(uuid, uuid) to authenticated;
grant execute on function public.admin_remove_member(uuid) to authenticated;
grant execute on function public.admin_approve_doctor(uuid) to authenticated;
