create or replace function public.admin_has_capability(p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal' = 'aal2', false)
    and exists (
      select 1
      from public.admin_memberships m
      join public.admin_tiers t on t.id = m.tier_id
      where m.user_id = (select auth.uid())
        and p_capability = any(t.capabilities)
    )
$$;

create or replace function public.admin_get_context()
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
      'mfa_required', coalesce(auth.jwt() ->> 'aal', '') <> 'aal2',
      'can_view_dashboard', public.admin_has_capability('view_dashboard'),
      'can_review_doctors', public.admin_has_capability('review_doctors'),
      'can_manage_team', public.admin_has_capability('manage_team'),
      'can_manage_tiers', public.admin_has_capability('manage_tiers')
    )
  end
$$;

create or replace function public.admin_update_tier(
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
  if not public.admin_has_capability('manage_tiers') then
    raise exception 'CEO-tier access with verified multi-factor authentication is required';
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
