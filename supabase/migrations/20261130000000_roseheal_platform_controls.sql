alter table public.profiles
  add column avatar_path text,
  add constraint profiles_avatar_path_owned check (
    avatar_path is null or role = 'doctor' and avatar_path like 'doctor/' || id::text || '/%'
  );
grant update (display_name, avatar_path) on public.profiles to authenticated;

create table public.admin_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (length(display_name) <= 100),
  avatar_path text check (avatar_path is null or avatar_path like 'admin/' || user_id::text || '/%'),
  updated_at timestamptz not null default now()
);

alter table public.admin_profiles enable row level security;
grant select, insert, update on public.admin_profiles to authenticated;

create policy "Administrators read their own profile"
on public.admin_profiles for select to authenticated
using (user_id = (select auth.uid()));
create policy "Administrators create their own profile"
on public.admin_profiles for insert to authenticated
with check (user_id = (select auth.uid()) and public.current_admin_preset() is not null);
create policy "Administrators update their own profile"
on public.admin_profiles for update to authenticated
using (user_id = (select auth.uid()) and public.current_admin_preset() is not null)
with check (user_id = (select auth.uid()) and public.current_admin_preset() is not null);

create function public.ensure_admin_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.admin_profiles (user_id)
  values (new.user_id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

create trigger admin_membership_create_profile
after insert on public.admin_memberships
for each row execute function public.ensure_admin_profile();

insert into public.admin_profiles (user_id)
select user_id from public.admin_memberships
on conflict (user_id) do nothing;

update public.admin_tiers
set capabilities = array_remove(array_remove(capabilities, 'manage_team'), 'manage_tiers')
where preset <> 'owner';

alter table public.admin_tiers
  drop constraint admin_tiers_capabilities_valid,
  add constraint admin_tiers_capabilities_valid check (
    capabilities <@ array['view_dashboard', 'review_doctors', 'view_activity', 'manage_team', 'manage_tiers']::text[]
    and 'view_dashboard' = any(capabilities)
    and (
      preset = 'owner'
      and capabilities = array['view_dashboard', 'review_doctors', 'manage_team', 'manage_tiers']::text[]
      or preset <> 'owner'
      and not ('manage_team' = any(capabilities))
      and not ('manage_tiers' = any(capabilities))
    )
  );

create or replace function public.admin_has_capability(p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal' = 'aal2', false)
    and case
      when public.current_admin_preset() = 'owner' then
        p_capability in ('view_dashboard', 'review_doctors', 'view_activity', 'manage_team', 'manage_tiers')
      when p_capability in ('manage_team', 'manage_tiers') then false
      else exists (
        select 1
        from public.admin_memberships m
        join public.admin_tiers t on t.id = m.tier_id
        where m.user_id = (select auth.uid())
          and p_capability = any(t.capabilities)
      )
    end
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
      'can_view_activity', public.admin_has_capability('view_activity'),
      'can_manage_team', public.admin_has_capability('manage_team'),
      'can_manage_tiers', public.admin_has_capability('manage_tiers')
    )
  end
$$;

create or replace function public.admin_recent_activity()
returns table (id uuid, action text, actor_email text, subject_email text, details jsonb, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('view_activity') then
    raise exception 'Administrator activity access is required';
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
  avatar_path text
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
  select m.user_id, u.email::text, t.id, t.name, t.preset, m.created_at,
         u.email_confirmed_at is not null,
         exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.factor_type = 'totp' and f.status = 'verified'),
         p.display_name, p.avatar_path
  from public.admin_memberships m
  join auth.users u on u.id = m.user_id
  join public.admin_tiers t on t.id = m.tier_id
  left join public.admin_profiles p on p.user_id = m.user_id
  order by case t.preset when 'owner' then 0 when 'manager' then 1 when 'reviewer' then 2 else 3 end, u.email;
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
    raise exception 'Only the verified owner can create administrator tiers';
  end if;
  if p_preset not in ('manager', 'reviewer', 'viewer') then
    raise exception 'Choose a supported non-owner position';
  end if;
  if length(btrim(p_name)) not between 2 and 60 then
    raise exception 'Position names must be between 2 and 60 characters';
  end if;

  tier_capabilities := case p_preset
    when 'manager' then array['view_dashboard', 'review_doctors', 'view_activity']::text[]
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

create or replace function public.admin_assign_tier(p_user_id uuid, p_tier_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_preset text;
  existing_preset text;
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Only the CEO can manage the administrator team';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'You cannot change your own administrator tier';
  end if;
  if exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'A clinical or partner account cannot also be an administrator';
  end if;

  select t.preset into target_preset from public.admin_tiers t where t.id = p_tier_id;
  if target_preset is null or target_preset = 'owner' then
    raise exception 'Choose an existing non-owner administrator tier';
  end if;

  select t.preset into existing_preset
  from public.admin_memberships m
  join public.admin_tiers t on t.id = m.tier_id
  where m.user_id = p_user_id;
  if existing_preset = 'owner' then
    raise exception 'The owner tier can only change through the protected ownership-transfer process';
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

create or replace function public.admin_remove_member(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_preset text;
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Only the CEO can manage the administrator team';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'You cannot remove your own administrator access';
  end if;

  select t.preset into target_preset
  from public.admin_memberships m
  join public.admin_tiers t on t.id = m.tier_id
  where m.user_id = p_user_id
  for update of m;
  if target_preset is null or target_preset = 'owner' then
    raise exception 'The owner cannot be removed; use the protected ownership-transfer process';
  end if;

  perform public.write_admin_audit('team_member_removed', p_user_id, jsonb_build_object('tier_preset', target_preset));
  delete from public.admin_memberships where user_id = p_user_id;
end;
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
  current_preset text;
begin
  if not public.admin_has_capability('manage_tiers') then
    raise exception 'CEO-tier access with verified multi-factor authentication is required';
  end if;
  if p_name is null or length(btrim(p_name)) not between 2 and 60 then
    raise exception 'Position names must be between 2 and 60 characters';
  end if;
  select preset into current_preset from public.admin_tiers where id = p_tier_id for update;
  if current_preset is null then
    raise exception 'The requested administrator tier does not exist';
  end if;

  if current_preset = 'owner' then
    if p_preset is distinct from 'owner'
      or p_capabilities is distinct from array['view_dashboard', 'review_doctors', 'manage_team', 'manage_tiers']::text[] then
      raise exception 'Owner privileges are immutable; only the displayed position name can be changed';
    end if;
    update public.admin_tiers set name = btrim(p_name) where id = p_tier_id;
    perform public.write_admin_audit('tier_updated', null, jsonb_build_object('tier_name', btrim(p_name), 'preset', 'owner'));
    return;
  end if;

  if p_preset is null or p_preset not in ('manager', 'reviewer', 'viewer') then
    raise exception 'Choose a supported non-owner position';
  end if;
  if p_capabilities is null then
    raise exception 'Choose at least the dashboard capability';
  end if;

  select array_agg(distinct capability order by capability)
  into normalized_capabilities
  from unnest(p_capabilities) as input(capability);
  if coalesce(cardinality(normalized_capabilities), 0) = 0
    or not ('view_dashboard' = any(normalized_capabilities))
    or array_position(normalized_capabilities, null) is not null
    or exists (
      select 1 from unnest(normalized_capabilities) as selected(capability)
      where capability not in ('view_dashboard', 'review_doctors', 'view_activity')
    ) then
    raise exception 'Non-owner tiers may include dashboard, doctor review, and activity access only';
  end if;

  update public.admin_tiers
  set name = btrim(p_name), preset = p_preset, capabilities = normalized_capabilities
  where id = p_tier_id and preset <> 'owner';
  if not found then
    raise exception 'The requested tier does not exist or is protected';
  end if;
  perform public.write_admin_audit(
    'tier_updated',
    null,
    jsonb_build_object('tier_name', btrim(p_name), 'preset', p_preset, 'capabilities', normalized_capabilities)
  );
end;
$$;

alter table public.admin_audit_log
  drop constraint admin_audit_log_action_check,
  add constraint admin_audit_log_action_check
    check (action in ('tier_created', 'tier_updated', 'team_member_added', 'team_tier_changed', 'team_member_removed', 'doctor_approved', 'ownership_transferred'));

create function public.admin_transfer_ownership(p_target_user_id uuid, p_previous_owner_tier_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_owner_id uuid := (select auth.uid());
  owner_tier_id uuid;
  previous_tier_preset text;
  target_email_confirmed boolean;
begin
  if not public.admin_has_capability('manage_tiers')
    or public.current_admin_preset() <> 'owner' then
    raise exception 'Verified owner access is required to transfer ownership';
  end if;
  if p_target_user_id is null or p_target_user_id = current_owner_id then
    raise exception 'Choose another existing administrator for ownership transfer';
  end if;

  select id into owner_tier_id from public.admin_tiers where preset = 'owner';
  select preset into previous_tier_preset from public.admin_tiers where id = p_previous_owner_tier_id;
  if owner_tier_id is null or previous_tier_preset is null or previous_tier_preset = 'owner' then
    raise exception 'Choose a valid non-owner tier for the previous owner';
  end if;
  select email_confirmed_at is not null into target_email_confirmed from auth.users where id = p_target_user_id;
  if target_email_confirmed is distinct from true then
    raise exception 'The new owner must have a verified email address';
  end if;
  if not exists (
    select 1 from auth.mfa_factors
    where user_id = p_target_user_id
      and factor_type = 'totp'
      and status = 'verified'
  ) then
    raise exception 'The new owner must already have a verified authenticator factor';
  end if;

  perform 1 from public.admin_memberships
  where user_id in (current_owner_id, p_target_user_id)
  order by user_id
  for update;
  if not exists (
    select 1 from public.admin_memberships
    where user_id = current_owner_id and tier_id = owner_tier_id
  ) or not exists (
    select 1 from public.admin_memberships m
    join public.admin_tiers t on t.id = m.tier_id
    where m.user_id = p_target_user_id and t.preset <> 'owner'
  ) then
    raise exception 'The owner or selected administrator membership changed; refresh and try again';
  end if;

  update public.admin_memberships set tier_id = p_previous_owner_tier_id where user_id = current_owner_id;
  update public.admin_memberships set tier_id = owner_tier_id where user_id = p_target_user_id;
  insert into public.user_notifications (user_id, event_type, title, body, href)
  values (p_target_user_id, 'admin_access', 'Platform ownership transferred', 'You are now the RoseHeal owner. Sign in to manage the platform.', '/admin');
  perform public.write_admin_audit(
    'ownership_transferred',
    p_target_user_id,
    jsonb_build_object('previous_owner_tier_id', p_previous_owner_tier_id)
  );
end;
$$;

revoke all on function public.ensure_admin_profile() from public, anon, authenticated;
revoke all on function public.admin_transfer_ownership(uuid, uuid) from public, anon;
grant execute on function public.admin_transfer_ownership(uuid, uuid) to authenticated;
revoke all on function public.admin_list_team() from public, anon;
grant execute on function public.admin_list_team() to authenticated;

create function public.admin_list_partner_sites()
returns table (id uuid, slug text, name text, role text, active boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Only the verified owner can manage partner access';
  end if;
  return query
  select o.id, o.slug, o.name, o.role, o.active
  from public.organizations o
  order by o.role, o.name;
end;
$$;

create function public.admin_update_partner_site(p_organization_id uuid, p_name text, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Only the verified owner can manage partner access';
  end if;
  if p_name is null or length(btrim(p_name)) not between 2 and 100 then
    raise exception 'Organization names must be between 2 and 100 characters';
  end if;
  if p_active is null then
    raise exception 'Choose whether this partner organization is active';
  end if;
  update public.organizations
  set name = btrim(p_name), active = p_active
  where id = p_organization_id;
  if not found then
    raise exception 'The selected partner organization does not exist';
  end if;
  update public.profiles
  set verification_status = case when p_active then 'active' else 'pending' end
  where organization_id = p_organization_id
    and role in ('lab', 'pharmacy')
    and verification_status = case when p_active then 'pending' else 'active' end;
  perform public.write_admin_audit(
    'partner_site_updated',
    null,
    jsonb_build_object('organization_id', p_organization_id, 'name', btrim(p_name), 'active', p_active)
  );
end;
$$;

create function public.admin_provision_partner(p_user_id uuid, p_role text, p_display_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  organization_id uuid;
  organization_active boolean;
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Only the verified owner can invite partner users';
  end if;
  if p_role not in ('lab', 'pharmacy') then
    raise exception 'Choose a supported partner workspace';
  end if;
  if p_display_name is null or length(btrim(p_display_name)) not between 1 and 100 then
    raise exception 'Enter a partner display name';
  end if;
  if exists (select 1 from public.profiles where id = p_user_id)
    or exists (select 1 from public.admin_memberships where user_id = p_user_id) then
    raise exception 'This account already has an application or administrator profile';
  end if;
  select id, active into organization_id, organization_active
  from public.organizations where role = p_role;
  if organization_id is null then
    raise exception 'The selected partner organization is not configured';
  end if;

  insert into public.profiles (id, role, organization_id, display_name, verification_status)
  values (p_user_id, p_role, organization_id, btrim(p_display_name),
          case when organization_active then 'active' else 'pending' end);
  perform public.write_admin_audit(
    'partner_user_invited',
    p_user_id,
    jsonb_build_object('role', p_role, 'organization_id', organization_id, 'organization_active', organization_active)
  );
end;
$$;

alter table public.admin_audit_log
  drop constraint admin_audit_log_action_check,
  add constraint admin_audit_log_action_check
    check (action in ('tier_created', 'tier_updated', 'team_member_added', 'team_tier_changed', 'team_member_removed', 'doctor_approved', 'ownership_transferred', 'partner_site_updated', 'partner_user_invited', 'partner_user_updated'));
revoke all on function public.admin_update_partner_site(uuid, text, boolean) from public, anon;
revoke all on function public.admin_provision_partner(uuid, text, text) from public, anon;
revoke all on function public.admin_list_partner_sites() from public, anon;
grant execute on function public.admin_update_partner_site(uuid, text, boolean) to authenticated;
grant execute on function public.admin_provision_partner(uuid, text, text) to authenticated;
grant execute on function public.admin_list_partner_sites() to authenticated;

create function public.admin_list_partner_users()
returns table (
  user_id uuid,
  email text,
  display_name text,
  role text,
  verification_status text,
  organization_id uuid,
  organization_name text,
  created_at timestamptz,
  last_sign_in_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Only the verified owner can manage partner users';
  end if;
  return query
  select p.id, u.email::text, p.display_name, p.role, p.verification_status,
         p.organization_id, o.name, p.created_at, u.last_sign_in_at
  from public.profiles p
  join auth.users u on u.id = p.id
  join public.organizations o on o.id = p.organization_id
  where p.role in ('lab', 'pharmacy')
  order by o.name, p.display_name, u.email;
end;
$$;

create function public.admin_update_partner_user(
  p_user_id uuid,
  p_display_name text,
  p_verification_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_role text;
  target_organization_id uuid;
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Only the verified owner can manage partner users';
  end if;
  if p_display_name is null or length(btrim(p_display_name)) not between 1 and 100 then
    raise exception 'Partner display names must be between 1 and 100 characters';
  end if;
  if p_verification_status is null or p_verification_status not in ('active', 'suspended') then
    raise exception 'Choose active or suspended partner access';
  end if;
  select p.role, p.organization_id into target_role, target_organization_id
  from public.profiles p where p.id = p_user_id for update;
  if target_role is null or target_role not in ('lab', 'pharmacy') then
    raise exception 'The selected account is not a partner user';
  end if;
  if p_verification_status = 'active' and not exists (
    select 1 from public.organizations o
    where o.id = target_organization_id and o.active
  ) then
    raise exception 'Activate the partner organization before activating its staff';
  end if;

  update public.profiles
  set display_name = btrim(p_display_name), verification_status = p_verification_status
  where id = p_user_id;
  perform public.write_admin_audit(
    'partner_user_updated',
    p_user_id,
    jsonb_build_object(
      'role', target_role,
      'organization_id', target_organization_id,
      'verification_status', p_verification_status
    )
  );
end;
$$;

create table public.partner_activity_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  actor_user_id uuid references auth.users (id) on delete set null,
  event_type text not null check (length(event_type) between 1 and 80),
  entity_type text not null check (entity_type in ('lab_request', 'lab_result', 'prescription', 'message', 'lab_catalogue', 'pharmacy_stock')),
  entity_id uuid,
  created_at timestamptz not null default now()
);
create index partner_activity_org_created_idx
  on public.partner_activity_log (organization_id, created_at desc);
alter table public.partner_activity_log enable row level security;
revoke all on public.partner_activity_log from public, anon, authenticated;

create function public.record_partner_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_role text;
  actor_organization_id uuid;
  event_name text;
  entity_name text;
  entity_uuid uuid;
  target_organization_id uuid;
begin
  if actor_id is null then return null; end if;
  select p.role, p.organization_id into actor_role, actor_organization_id
  from public.profiles p where p.id = actor_id;
  if actor_role is null or actor_role not in ('lab', 'pharmacy') then return null; end if;

  case tg_table_name
    when 'lab_requests' then
      if tg_op <> 'UPDATE' or old.status is not distinct from new.status or actor_role <> 'lab' then return null; end if;
      event_name := 'lab_request_' || new.status;
      entity_name := 'lab_request';
      entity_uuid := new.id;
      target_organization_id := new.lab_organization_id;
    when 'lab_results' then
      if tg_op <> 'INSERT' or actor_role <> 'lab' then return null; end if;
      select lr.lab_organization_id into target_organization_id
      from public.lab_requests lr where lr.id = new.lab_request_id;
      event_name := 'lab_result_added';
      entity_name := 'lab_result';
      entity_uuid := new.lab_request_id;
    when 'prescriptions' then
      if tg_op <> 'UPDATE' or old.status is not distinct from new.status or actor_role <> 'pharmacy' then return null; end if;
      event_name := 'prescription_' || new.status;
      entity_name := 'prescription';
      entity_uuid := new.id;
      target_organization_id := new.pharmacy_organization_id;
    when 'messages' then
      if tg_op <> 'INSERT' or new.sender_id <> actor_id or actor_role <> 'pharmacy' then return null; end if;
      select rx.pharmacy_organization_id into target_organization_id
      from public.prescriptions rx where rx.id = new.prescription_id;
      event_name := 'message_sent';
      entity_name := 'message';
      entity_uuid := new.prescription_id;
    when 'lab_catalogue' then
      if actor_role <> 'lab' then return null; end if;
      event_name := case tg_op when 'INSERT' then 'catalogue_item_added' when 'UPDATE' then 'catalogue_item_updated' else 'catalogue_item_removed' end;
      entity_name := 'lab_catalogue';
      entity_uuid := case when tg_op = 'DELETE' then old.id else new.id end;
      target_organization_id := case when tg_op = 'DELETE' then old.organization_id else new.organization_id end;
    when 'pharmacy_stock' then
      if actor_role <> 'pharmacy' then return null; end if;
      event_name := case tg_op when 'INSERT' then 'stock_item_added' when 'UPDATE' then 'stock_item_updated' else 'stock_item_removed' end;
      entity_name := 'pharmacy_stock';
      entity_uuid := case when tg_op = 'DELETE' then old.id else new.id end;
      target_organization_id := case when tg_op = 'DELETE' then old.organization_id else new.organization_id end;
    else
      return null;
  end case;

  if target_organization_id is distinct from actor_organization_id then return null; end if;
  insert into public.partner_activity_log (organization_id, actor_user_id, event_type, entity_type, entity_id)
  values (target_organization_id, actor_id, event_name, entity_name, entity_uuid);
  return null;
end;
$$;

create trigger partner_activity_lab_requests
after update on public.lab_requests
for each row execute function public.record_partner_activity();
create trigger partner_activity_lab_results
after insert on public.lab_results
for each row execute function public.record_partner_activity();
create trigger partner_activity_prescriptions
after update on public.prescriptions
for each row execute function public.record_partner_activity();
create trigger partner_activity_messages
after insert on public.messages
for each row execute function public.record_partner_activity();
create trigger partner_activity_lab_catalogue
after insert or update or delete on public.lab_catalogue
for each row execute function public.record_partner_activity();
create trigger partner_activity_pharmacy_stock
after insert or update or delete on public.pharmacy_stock
for each row execute function public.record_partner_activity();
revoke all on function public.record_partner_activity() from public, anon, authenticated;

create function public.admin_partner_activity(p_limit integer default 50)
returns table (
  id uuid,
  actor_user_id uuid,
  actor_name text,
  actor_email text,
  role text,
  organization_name text,
  event_type text,
  entity_type text,
  entity_id uuid,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Only the verified owner can view partner activity';
  end if;
  return query
  select a.id, a.actor_user_id, coalesce(p.display_name, u.email)::text,
         u.email::text, p.role, o.name, a.event_type, a.entity_type, a.entity_id, a.created_at
  from public.partner_activity_log a
  left join auth.users u on u.id = a.actor_user_id
  left join public.profiles p on p.id = a.actor_user_id
  join public.organizations o on o.id = a.organization_id
  order by a.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 100));
end;
$$;

revoke all on function public.admin_list_partner_users() from public, anon;
revoke all on function public.admin_update_partner_user(uuid, text, text) from public, anon;
revoke all on function public.admin_partner_activity(integer) from public, anon;
grant execute on function public.admin_list_partner_users() to authenticated;
grant execute on function public.admin_update_partner_user(uuid, text, text) to authenticated;
grant execute on function public.admin_partner_activity(integer) to authenticated;

create table public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  event_type text not null check (event_type in ('message', 'lab_request', 'lab_status', 'prescription', 'prescription_status', 'doctor_verified', 'admin_access', 'partner_access')),
  title text not null check (length(title) between 1 and 100),
  body text not null check (length(body) between 1 and 220),
  href text not null check (href in ('/doctors', '/partners?role=lab', '/partners?role=pharmacy', '/admin')),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index user_notifications_unread_idx on public.user_notifications (user_id, created_at desc) where read_at is null;
alter table public.user_notifications enable row level security;
grant select on public.user_notifications to authenticated;
grant update (read_at) on public.user_notifications to authenticated;
create policy "Users read their own notifications"
on public.user_notifications for select to authenticated
using (user_id = (select auth.uid()));
create policy "Users mark their own notifications read"
on public.user_notifications for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create table public.notification_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email_enabled boolean not null default false,
  push_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.notification_preferences enable row level security;
grant select, insert, update on public.notification_preferences to authenticated;
create policy "Users manage their own notification preferences"
on public.notification_preferences for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create function public.cancel_disabled_notification_deliveries()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.email_enabled then
    update public.notification_deliveries
    set status = 'failed', last_error = 'Recipient disabled email notifications.', updated_at = now()
    where user_id = new.user_id and channel = 'email' and status in ('pending', 'retry');
  end if;
  if not new.push_enabled then
    update public.notification_deliveries
    set status = 'failed', last_error = 'Recipient disabled push notifications.', updated_at = now()
    where user_id = new.user_id and channel = 'push' and status in ('pending', 'retry');
  end if;
  return new;
end;
$$;
create trigger notification_preferences_cancel_disabled
after insert or update on public.notification_preferences
for each row execute function public.cancel_disabled_notification_deliveries();

create table public.user_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null check (
    length(endpoint) between 1 and 2048
    and endpoint ~* '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[A-Za-z0-9.-]+\.push\.apple\.com|[A-Za-z0-9.-]+\.notify\.windows\.com)(/|$)'
  ),
  p256dh text not null check (length(p256dh) between 16 and 256),
  auth_secret text not null check (length(auth_secret) between 8 and 128),
  created_at timestamptz not null default now(),
  unique (user_id, endpoint)
);
alter table public.user_push_subscriptions enable row level security;
grant select, insert, update, delete on public.user_push_subscriptions to authenticated;
grant select, delete on public.user_push_subscriptions to service_role;
create policy "Users manage their own push subscriptions"
on public.user_push_subscriptions for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create function public.limit_user_push_subscriptions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id is distinct from (select auth.uid()) then
    raise exception 'Push subscriptions may only be registered for the signed-in user';
  end if;
  perform 1 from auth.users where id = new.user_id for update;
  if not found then
    raise exception 'The push subscription account does not exist';
  end if;
  if tg_op = 'INSERT'
    and not exists (
      select 1 from public.user_push_subscriptions
      where user_id = new.user_id and endpoint = new.endpoint
    )
    and (select count(*) from public.user_push_subscriptions where user_id = new.user_id) >= 5 then
    raise exception 'A maximum of five browser push subscriptions is allowed per account';
  end if;
  return new;
end;
$$;
create trigger user_push_subscription_limit
before insert or update on public.user_push_subscriptions
for each row execute function public.limit_user_push_subscriptions();
revoke all on function public.limit_user_push_subscriptions() from public, anon, authenticated;

create table public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.user_notifications (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  channel text not null check (channel in ('email', 'push')),
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'retry', 'failed')),
  attempts integer not null default 0 check (attempts between 0 and 5),
  next_attempt_at timestamptz not null default now(),
  last_error text,
  updated_at timestamptz not null default now(),
  unique (notification_id, channel)
);
create index notification_deliveries_queue_idx on public.notification_deliveries (status, next_attempt_at);
alter table public.notification_deliveries enable row level security;
revoke all on public.notification_deliveries from public, anon, authenticated;
grant select, insert, update on public.notification_deliveries to service_role;

create function public.enqueue_notification_delivery()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notification_deliveries (notification_id, user_id, channel)
  select new.id, new.user_id, 'email'
  from public.notification_preferences p
  join auth.users u on u.id = p.user_id
  where p.user_id = new.user_id and p.email_enabled and u.email is not null
  on conflict (notification_id, channel) do nothing;

  insert into public.notification_deliveries (notification_id, user_id, channel)
  select new.id, new.user_id, 'push'
  from public.notification_preferences p
  where p.user_id = new.user_id
    and p.push_enabled
    and exists (select 1 from public.user_push_subscriptions s where s.user_id = new.user_id)
  on conflict (notification_id, channel) do nothing;
  return new;
end;
$$;
create trigger user_notifications_enqueue_delivery
after insert on public.user_notifications
for each row execute function public.enqueue_notification_delivery();

create function public.create_message_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  doctor_id uuid;
  pharmacy_id uuid;
  recipient record;
begin
  select c.doctor_id, rx.pharmacy_organization_id into doctor_id, pharmacy_id
  from public.prescriptions rx
  join public.cases c on c.id = rx.case_id
  where rx.id = new.prescription_id;

  if new.sender_id = doctor_id then
    for recipient in
      select p.id from public.profiles p
      where p.organization_id = pharmacy_id and p.role = 'pharmacy' and p.verification_status = 'active'
    loop
      insert into public.user_notifications (user_id, event_type, title, body, href)
      values (recipient.id, 'message', 'New secure message', 'A care-team member sent you a message. Sign in to view it.', '/partners?role=pharmacy');
    end loop;
  else
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (doctor_id, 'message', 'New secure message', 'A care-team member sent you a message. Sign in to view it.', '/doctors');
  end if;
  return new;
end;
$$;
create trigger messages_create_notification
after insert on public.messages
for each row execute function public.create_message_notification();

create function public.create_lab_request_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recipient record;
begin
  for recipient in
    select p.id from public.profiles p
    where p.organization_id = new.lab_organization_id and p.role = 'lab' and p.verification_status = 'active'
  loop
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (recipient.id, 'lab_request', 'New diagnostic request', 'A doctor sent a diagnostic request. Sign in to review it.', '/partners?role=lab');
  end loop;
  return new;
end;
$$;
create trigger lab_requests_create_notification
after insert on public.lab_requests
for each row execute function public.create_lab_request_notification();

create function public.create_lab_status_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  doctor_id uuid;
begin
  if old.status is not distinct from new.status then return new; end if;
  select c.doctor_id into doctor_id
  from public.cases c where c.id = new.case_id;
  insert into public.user_notifications (user_id, event_type, title, body, href)
  values (doctor_id, 'lab_status', 'Diagnostic request updated', 'A diagnostic request has a new status. Sign in to review it.', '/doctors');
  return new;
end;
$$;
create trigger lab_requests_status_notification
after update of status on public.lab_requests
for each row execute function public.create_lab_status_notification();

create function public.create_prescription_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  doctor_id uuid;
  recipient record;
begin
  select c.doctor_id into doctor_id from public.cases c where c.id = new.case_id;
  for recipient in
    select p.id from public.profiles p
    where p.organization_id = new.pharmacy_organization_id and p.role = 'pharmacy' and p.verification_status = 'active'
  loop
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (recipient.id, 'prescription', 'New prescription', 'A doctor sent a prescription. Sign in to review it.', '/partners?role=pharmacy');
  end loop;
  return new;
end;
$$;
create trigger prescriptions_create_notification
after insert on public.prescriptions
for each row execute function public.create_prescription_notification();

create function public.create_prescription_status_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  doctor_id uuid;
begin
  if old.status is not distinct from new.status then return new; end if;
  select c.doctor_id into doctor_id
  from public.cases c where c.id = new.case_id;
  insert into public.user_notifications (user_id, event_type, title, body, href)
  values (doctor_id, 'prescription_status', 'Prescription updated', 'A prescription has a new status. Sign in to review it.', '/doctors');
  return new;
end;
$$;
create trigger prescriptions_status_notification
after update of status on public.prescriptions
for each row execute function public.create_prescription_status_notification();

create function public.create_doctor_verified_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.verification_status = 'pending' and new.verification_status = 'active' and new.role = 'doctor' then
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (new.id, 'doctor_verified', 'Doctor verification completed', 'Your account is approved. Sign in to complete security setup.', '/doctors');
  end if;
  return new;
end;
$$;
create trigger doctor_verification_notification
after update of verification_status on public.profiles
for each row execute function public.create_doctor_verified_notification();

create function public.create_partner_access_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  status_changed boolean;
begin
  if tg_op = 'INSERT' then
    status_changed := true;
  else
    status_changed := old.verification_status is distinct from new.verification_status;
  end if;
  if new.role in ('lab', 'pharmacy') and status_changed then
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (
      new.id,
      'partner_access',
      case when new.verification_status = 'active' then 'Partner access is ready' else 'Partner access is pending' end,
      case when new.verification_status = 'active'
        then 'Your partner workspace is available. Sign in and complete security setup.'
        else 'Your partner workspace is waiting for organization approval.' end,
      case when new.role = 'lab' then '/partners?role=lab' else '/partners?role=pharmacy' end
    );
  end if;
  return new;
end;
$$;
create trigger partner_access_notification
after insert or update of verification_status on public.profiles
for each row execute function public.create_partner_access_notification();

create function public.create_admin_access_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_notifications (user_id, event_type, title, body, href)
  values (new.user_id, 'admin_access', 'Administrator access granted', 'Your administrator invitation is ready. Sign in to continue.', '/admin');
  return new;
end;
$$;
create trigger admin_membership_create_notification
after insert on public.admin_memberships
for each row execute function public.create_admin_access_notification();

create function public.notification_claim_deliveries(p_limit integer default 50)
returns table (
  delivery_id uuid,
  notification_id uuid,
  user_id uuid,
  channel text,
  title text,
  body text,
  href text,
  email text,
  attempts integer
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role is required';
  end if;
  update public.notification_deliveries
  set status = case when attempts >= 5 then 'failed' else 'retry' end,
      next_attempt_at = now(),
      last_error = 'A previous notification worker attempt timed out.',
      updated_at = now()
  where status = 'processing'
    and updated_at < now() - interval '15 minutes';
  return query
  with candidates as (
    select d.id
    from public.notification_deliveries d
    where d.status in ('pending', 'retry')
      and d.attempts < 5
      and d.next_attempt_at <= now()
      and exists (
        select 1 from public.notification_preferences p
        where p.user_id = d.user_id
          and ((d.channel = 'email' and p.email_enabled) or (d.channel = 'push' and p.push_enabled))
      )
      and exists (
        select 1 from public.user_notifications n
        where n.id = d.notification_id and n.created_at > now() - interval '7 days'
      )
    order by d.next_attempt_at, d.id
    limit greatest(1, least(coalesce(p_limit, 50), 100))
    for update skip locked
  ),
  claimed as (
    update public.notification_deliveries d
    set status = 'processing', attempts = d.attempts + 1, updated_at = now()
    from candidates c
    where d.id = c.id
    returning d.id, d.notification_id, d.user_id, d.channel, d.attempts
  )
  select c.id, n.id, c.user_id, c.channel, n.title, n.body, n.href, u.email::text, c.attempts
  from claimed c
  join public.user_notifications n on n.id = c.notification_id
  join auth.users u on u.id = c.user_id;
end;
$$;

create function public.notification_complete_delivery(p_delivery_id uuid, p_success boolean, p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_attempt integer;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role is required';
  end if;
  select attempts into current_attempt
  from public.notification_deliveries where id = p_delivery_id for update;
  if current_attempt is null then
    raise exception 'Notification delivery was not found';
  end if;

  update public.notification_deliveries
  set status = case when p_success then 'sent' when current_attempt >= 5 then 'failed' else 'retry' end,
      next_attempt_at = case when p_success then next_attempt_at
        else now() + make_interval(secs => least(3600, 30 * power(2, current_attempt)::integer)) end,
      last_error = case when p_success then null else left(coalesce(p_error, 'Delivery failed'), 500) end,
      updated_at = now()
  where id = p_delivery_id;
end;
$$;

revoke all on function public.enqueue_notification_delivery() from public, anon, authenticated;
revoke all on function public.cancel_disabled_notification_deliveries() from public, anon, authenticated;
revoke all on function public.create_message_notification() from public, anon, authenticated;
revoke all on function public.create_lab_request_notification() from public, anon, authenticated;
revoke all on function public.create_lab_status_notification() from public, anon, authenticated;
revoke all on function public.create_prescription_notification() from public, anon, authenticated;
revoke all on function public.create_prescription_status_notification() from public, anon, authenticated;
revoke all on function public.create_doctor_verified_notification() from public, anon, authenticated;
revoke all on function public.create_partner_access_notification() from public, anon, authenticated;
revoke all on function public.create_admin_access_notification() from public, anon, authenticated;
revoke all on function public.notification_claim_deliveries(integer) from public, anon, authenticated;
revoke all on function public.notification_complete_delivery(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.notification_claim_deliveries(integer) to service_role;
grant execute on function public.notification_complete_delivery(uuid, boolean, text) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-avatars', 'profile-avatars', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = excluded.allowed_mime_types;

create policy "Users upload their own profile avatars"
on storage.objects for insert to authenticated with check (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and (
    (storage.foldername(name))[1] = 'doctor'
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'doctor')
    or (storage.foldername(name))[1] = 'admin'
    and public.current_admin_preset() is not null
  )
);
create policy "Users read allowed profile avatars"
on storage.objects for select to authenticated using (
  bucket_id = 'profile-avatars'
  and (
    (storage.foldername(name))[2] = (select auth.uid())::text
    or (storage.foldername(name))[1] = 'admin'
      and public.admin_has_capability('manage_team')
  )
);
create policy "Users update their own profile avatars"
on storage.objects for update to authenticated using (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and (
    (storage.foldername(name))[1] = 'doctor'
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'doctor')
    or (storage.foldername(name))[1] = 'admin'
    and public.current_admin_preset() is not null
  )
) with check (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and (
    (storage.foldername(name))[1] = 'doctor'
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'doctor')
    or (storage.foldername(name))[1] = 'admin'
    and public.current_admin_preset() is not null
  )
);
create policy "Users delete their own profile avatars"
on storage.objects for delete to authenticated using (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and (
    (storage.foldername(name))[1] = 'doctor'
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'doctor')
    or (storage.foldername(name))[1] = 'admin'
    and public.current_admin_preset() is not null
  )
);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'user_notifications'
    ) then
    alter publication supabase_realtime add table public.user_notifications;
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
    ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'organizations'
    ) then
    alter publication supabase_realtime add table public.organizations;
  end if;
end;
$$;
