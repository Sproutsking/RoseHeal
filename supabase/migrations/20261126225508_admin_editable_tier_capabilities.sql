alter table public.admin_tiers
  add column capabilities text[];

update public.admin_tiers
set capabilities = case preset
  when 'owner' then array['view_dashboard', 'review_doctors', 'manage_team', 'manage_tiers']::text[]
  when 'manager' then array['view_dashboard', 'review_doctors', 'manage_team']::text[]
  when 'reviewer' then array['view_dashboard', 'review_doctors']::text[]
  else array['view_dashboard']::text[]
end;

alter table public.admin_tiers
  alter column capabilities set not null,
  add constraint admin_tiers_capabilities_valid check (
    capabilities <@ array['view_dashboard', 'review_doctors', 'manage_team', 'manage_tiers']::text[]
    and 'view_dashboard' = any(capabilities)
    and (
      not ('manage_team' = any(capabilities))
      or 'view_dashboard' = any(capabilities)
    )
    and (
      not ('manage_tiers' = any(capabilities))
      or (preset = 'owner' and 'manage_team' = any(capabilities))
    )
  );

create or replace function public.admin_has_capability(p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_memberships m
    join public.admin_tiers t on t.id = m.tier_id
    where m.user_id = (select auth.uid())
      and p_capability = any(t.capabilities)
  )
$$;

alter table public.admin_audit_log
  drop constraint admin_audit_log_action_check,
  add constraint admin_audit_log_action_check
    check (action in ('tier_created', 'tier_updated', 'team_member_added', 'team_tier_changed', 'team_member_removed', 'doctor_approved'));

drop function public.admin_list_tiers();
create function public.admin_list_tiers()
returns table (id uuid, name text, preset text, is_system boolean, capabilities text[])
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
  select t.id, t.name, t.preset, t.is_system, t.capabilities
  from public.admin_tiers t
  order by case t.preset when 'owner' then 1 when 'manager' then 2 when 'reviewer' then 3 else 4 end, t.name;
end;
$$;

create or replace function public.admin_create_tier(p_name text, p_preset text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_id uuid;
  tier_capabilities text[];
begin
  if not public.admin_has_capability('manage_tiers') then
    raise exception 'Only CEO-tier administrators can create administrator tiers';
  end if;
  if p_preset not in ('manager', 'reviewer', 'viewer') then
    raise exception 'Choose a supported permission preset';
  end if;
  if length(btrim(p_name)) not between 2 and 60 then
    raise exception 'Tier names must be between 2 and 60 characters';
  end if;

  tier_capabilities := case p_preset
    when 'manager' then array['view_dashboard', 'review_doctors', 'manage_team']::text[]
    when 'reviewer' then array['view_dashboard', 'review_doctors']::text[]
    else array['view_dashboard']::text[]
  end;

  insert into public.admin_tiers (name, preset, capabilities, created_by)
  values (btrim(p_name), p_preset, tier_capabilities, (select auth.uid()))
  returning id into created_id;
  perform public.write_admin_audit(
    'tier_created',
    null,
    jsonb_build_object('tier_name', btrim(p_name), 'preset', p_preset, 'capabilities', tier_capabilities)
  );
  return created_id;
end;
$$;

create function public.admin_update_tier(
  p_tier_id uuid,
  p_name text,
  p_preset text,
  p_capabilities text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_capabilities text[];
begin
  if public.current_admin_preset() is distinct from 'owner' then
    raise exception 'Only the CEO-tier administrator can edit administrator tiers';
  end if;
  if p_preset is null or p_preset not in ('manager', 'reviewer', 'viewer') then
    raise exception 'The CEO tier is protected; choose a supported non-owner position';
  end if;
  if p_name is null or length(btrim(p_name)) not between 2 and 60 then
    raise exception 'Tier names must be between 2 and 60 characters';
  end if;
  if p_capabilities is null then
    raise exception 'Choose at least the dashboard capability';
  end if;

  select array_agg(distinct capability order by capability)
  into normalized_capabilities
  from unnest(p_capabilities) as input(capability);

  if coalesce(cardinality(normalized_capabilities), 0) = 0
    or not ('view_dashboard' = any(normalized_capabilities)) then
    raise exception 'Administrator tiers must include dashboard access';
  end if;
  if array_position(normalized_capabilities, null) is not null then
    raise exception 'Administrator capabilities cannot contain empty values';
  end if;
  if exists (
    select 1 from unnest(normalized_capabilities) as selected(capability)
    where capability not in ('view_dashboard', 'review_doctors', 'manage_team')
  ) then
    raise exception 'Only the CEO tier can manage administrator tiers';
  end if;

  update public.admin_tiers
  set name = btrim(p_name),
      preset = p_preset,
      capabilities = normalized_capabilities
  where id = p_tier_id
    and preset <> 'owner';
  if not found then
    raise exception 'The requested tier does not exist or is protected';
  end if;

  perform public.write_admin_audit(
    'tier_updated',
    null,
    jsonb_build_object(
      'tier_name', btrim(p_name),
      'preset', p_preset,
      'capabilities', normalized_capabilities
    )
  );
end;
$$;

revoke all on function public.admin_list_tiers() from public, anon;
revoke all on function public.admin_create_tier(text, text) from public, anon;
revoke all on function public.admin_update_tier(uuid, text, text, text[]) from public, anon;

grant execute on function public.admin_list_tiers() to authenticated;
grant execute on function public.admin_create_tier(text, text) to authenticated;
grant execute on function public.admin_update_tier(uuid, text, text, text[]) to authenticated;
