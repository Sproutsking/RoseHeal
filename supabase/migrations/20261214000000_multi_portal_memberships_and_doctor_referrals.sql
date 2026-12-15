create table public.portal_memberships (
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('doctor', 'lab', 'pharmacy')),
  organization_id uuid references public.organizations (id),
  display_name text not null default '',
  license_number text,
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'active', 'suspended')),
  referred_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, role),
  check ((role = 'doctor' and organization_id is null and license_number is not null
      and length(btrim(license_number)) between 1 and 100)
    or (role <> 'doctor' and organization_id is not null and license_number is null))
);

insert into public.portal_memberships (
  user_id, role, organization_id, display_name, license_number, verification_status, created_at
)
select id, role, organization_id, display_name, license_number, verification_status, created_at
from public.profiles
on conflict (user_id, role) do nothing;

alter table public.admin_audit_log
  drop constraint if exists admin_audit_log_action_check,
  add constraint admin_audit_log_action_check
  check (action in (
    'tier_created', 'tier_updated', 'team_member_added', 'team_tier_changed',
    'team_member_removed', 'doctor_approved', 'ownership_transferred',
    'partner_site_updated', 'partner_user_invited', 'partner_user_updated',
    'clinical_account_deleted', 'clinical_access_removed'
  ));

create unique index portal_memberships_doctor_license_unique_idx
  on public.portal_memberships (upper(btrim(license_number)))
  where role = 'doctor' and license_number is not null;
create index portal_memberships_role_org_status_idx
  on public.portal_memberships (role, organization_id, verification_status);

alter table public.portal_memberships enable row level security;
revoke all on public.portal_memberships from public, anon, authenticated;
grant select on public.portal_memberships to authenticated;
create policy "Users may read their own portal memberships"
on public.portal_memberships for select to authenticated
using (user_id = (select auth.uid()));

create table public.doctor_referral_codes (
  code uuid primary key default gen_random_uuid(),
  doctor_id uuid not null unique references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.doctor_referral_codes enable row level security;
revoke all on public.doctor_referral_codes from public, anon, authenticated;

create function public.requested_portal_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when header.client_info ~ '^roseheal-portal/(doctor|lab|pharmacy)$'
      then substring(header.client_info from length('roseheal-portal/') + 1)
    else null
  end
  from (
    select coalesce(
      nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-client-info',
      ''
    ) as client_info
  ) header
$$;

create or replace function public.current_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.role
  from public.portal_memberships m
  where m.user_id = (select auth.uid())
    and m.role = public.requested_portal_role()
$$;

create or replace function public.current_organization_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.organization_id
  from public.portal_memberships m
  where m.user_id = (select auth.uid())
    and m.role = public.current_role()
    and m.role in ('lab', 'pharmacy')
$$;

create or replace function public.is_active_doctor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_role() = 'doctor'
    and exists (
      select 1
      from public.portal_memberships m
      join public.profiles p on p.id = m.user_id
      where m.user_id = (select auth.uid())
        and m.role = 'doctor'
        and m.verification_status = 'active'
        and (coalesce(p.security_method not in ('authenticator', 'both'), true)
          or (select auth.jwt()->>'aal') = 'aal2')
    )
$$;

create or replace function public.has_active_role(required_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_role() = required_role
    and exists (
      select 1
      from public.portal_memberships m
      join public.organizations o on o.id = m.organization_id and o.active
      join public.profiles p on p.id = m.user_id
      where m.user_id = (select auth.uid())
        and m.role = required_role
        and m.role in ('lab', 'pharmacy')
        and m.verification_status = 'active'
        and (coalesce(p.security_method not in ('authenticator', 'both'), true)
          or (select auth.jwt()->>'aal') = 'aal2')
    )
$$;

create or replace function public.my_available_portals()
returns table (portal_key text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.role
  from public.portal_memberships m
  where m.user_id = (select auth.uid())
    and m.verification_status <> 'suspended'
  union
  select 'admin'
  where exists (
    select 1 from public.admin_memberships m
    where m.user_id = (select auth.uid())
  )
$$;

create function public.my_portal_profile(p_role text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.user_id,
    'role', m.role,
    'organization_id', m.organization_id,
    'organization_name', o.name,
    'display_name', coalesce(nullif(m.display_name, ''), p.display_name),
    'license_number', m.license_number,
    'contact_email', coalesce(p.contact_email, u.email),
    'verification_status', m.verification_status,
    'security_method', p.security_method,
    'security_setup_complete', p.security_setup_complete,
    'created_at', m.created_at,
    'avatar_path', p.avatar_path
  )
  from public.portal_memberships m
  join public.profiles p on p.id = m.user_id
  join auth.users u on u.id = m.user_id
  left join public.organizations o on o.id = m.organization_id
  where m.user_id = (select auth.uid())
    and m.role = p_role
    and p_role = public.requested_portal_role()
$$;

create function public.update_my_portal_profile(p_display_name text, p_avatar_path text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_role text := public.current_role();
begin
  if selected_role is null then
    raise exception 'An authorized portal membership is required';
  end if;
  if p_display_name is null or length(btrim(p_display_name)) not between 1 and 100 then
    raise exception 'Display names must be between 1 and 100 characters';
  end if;
  if selected_role = 'doctor' and p_avatar_path is not null
    and p_avatar_path not like 'doctor/' || (select auth.uid())::text || '/%' then
    raise exception 'The selected profile photo does not belong to this account';
  end if;

  update public.portal_memberships
  set display_name = btrim(p_display_name), updated_at = now()
  where user_id = (select auth.uid()) and role = selected_role;
  if not found then
    raise exception 'The selected portal membership is unavailable';
  end if;

  if selected_role = 'doctor' or exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = selected_role
  ) then
    update public.profiles
    set display_name = btrim(p_display_name),
        avatar_path = case when selected_role = 'doctor' then p_avatar_path else avatar_path end
    where id = (select auth.uid());
  end if;
end;
$$;

create or replace function public.complete_security_setup(p_method text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  password_hash text;
  setup_complete boolean;
  saved_method text;
  account_status text;
begin
  if p_method is null then
    raise exception 'Choose a supported security method';
  end if;
  if p_method not in ('password', 'authenticator', 'both') then
    raise exception 'Choose a supported security method';
  end if;
  select p.security_setup_complete, p.security_method, m.verification_status
  into setup_complete, saved_method, account_status
  from public.profiles p
  join public.portal_memberships m on m.user_id = p.id
  where p.id = (select auth.uid())
    and m.role = public.current_role();
  if not found or account_status = 'suspended' then
    raise exception 'Account is unavailable for security setup';
  end if;
  if setup_complete then
    if saved_method = p_method then return; end if;
    raise exception 'Security settings have already been completed';
  end if;
  if p_method in ('password', 'both') then
    select encrypted_password into password_hash
    from auth.users where id = (select auth.uid());
    if coalesce(password_hash, '') = '' then
      raise exception 'Set and verify your password before completing security setup';
    end if;
  end if;
  if p_method in ('authenticator', 'both')
    and coalesce((select auth.jwt()->>'aal'), '') <> 'aal2' then
    raise exception 'Verify your authenticator before completing security setup';
  end if;
  update public.profiles
  set security_method = p_method, security_setup_complete = true
  where id = (select auth.uid());
end;
$$;

create or replace function public.set_optional_security_method(p_method text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_method text;
  account_status text;
  password_hash text;
begin
  if p_method is not null and p_method not in ('password', 'authenticator', 'both') then
    raise exception 'Choose a supported security method';
  end if;
  select p.security_method, m.verification_status
  into current_method, account_status
  from public.profiles p
  join public.portal_memberships m on m.user_id = p.id
  where p.id = (select auth.uid())
    and m.role = public.current_role();
  if not found or account_status <> 'active' then
    raise exception 'An active account is required to change security settings';
  end if;
  if current_method in ('authenticator', 'both')
    and (p_method is null or p_method not in ('authenticator', 'both'))
    and coalesce((select auth.jwt()->>'aal'), '') <> 'aal2' then
    raise exception 'Verify your authenticator before disabling multi-factor protection';
  end if;
  if p_method in ('authenticator', 'both')
    and coalesce((select auth.jwt()->>'aal'), '') <> 'aal2' then
    raise exception 'Verify your authenticator before enabling multi-factor protection';
  end if;
  if p_method in ('password', 'both') then
    select encrypted_password into password_hash
    from auth.users where id = (select auth.uid());
    if coalesce(password_hash, '') = '' then
      raise exception 'Set a password through your sign-in provider before selecting password protection';
    end if;
  end if;
  update public.profiles
  set security_method = p_method,
      security_setup_complete = p_method is not null
  where id = (select auth.uid());
end;
$$;

create function public.get_my_doctor_referral_code()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  referral_code uuid;
begin
  if not public.is_active_doctor() then
    raise exception 'Only an active, approved doctor can invite another doctor';
  end if;

  insert into public.doctor_referral_codes (doctor_id)
  values ((select auth.uid()))
  on conflict (doctor_id) do update set doctor_id = excluded.doctor_id
  returning code into referral_code;
  return referral_code;
end;
$$;

drop function public.register_doctor(text);
create function public.register_doctor(p_license_number text, p_referral_code uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  application_email text;
  doctor_name text;
  referring_doctor uuid;
  current_display_name text;
begin
  if (select auth.uid()) is null
    or public.requested_portal_role() <> 'doctor' then
    raise exception 'Sign in to the doctor portal before submitting an application';
  end if;
  if p_license_number is null or length(btrim(p_license_number)) not between 1 and 100 then
    raise exception 'Enter a valid professional registration number';
  end if;

  select u.email,
    btrim(left(coalesce(
      nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
      nullif(btrim(u.raw_user_meta_data->>'name'), ''),
      u.email
    ), 100))
  into application_email, doctor_name
  from auth.users u
  where u.id = (select auth.uid())
    and u.email_confirmed_at is not null;
  if not found then
    raise exception 'Verify your email before submitting a doctor application';
  end if;

  if exists (
    select 1 from public.portal_memberships m
    where m.user_id = (select auth.uid()) and m.role = 'doctor'
  ) then
    raise exception 'A doctor application already exists for this account';
  end if;

  if p_referral_code is not null then
    select c.doctor_id into referring_doctor
    from public.doctor_referral_codes c
    join public.portal_memberships m
      on m.user_id = c.doctor_id
      and m.role = 'doctor'
      and m.verification_status = 'active'
    where c.code = p_referral_code;
    if referring_doctor is null or referring_doctor = (select auth.uid()) then
      raise exception 'This doctor referral link is invalid or inactive';
    end if;
  end if;

  select display_name into current_display_name
  from public.profiles where id = (select auth.uid()) for update;
  if found then
    update public.profiles
    set role = 'doctor',
        organization_id = null,
        license_number = upper(btrim(p_license_number)),
        contact_email = application_email,
        verification_status = 'pending',
        display_name = coalesce(nullif(current_display_name, ''), doctor_name)
    where id = (select auth.uid());
  else
    insert into public.profiles (
      id, role, display_name, license_number, contact_email, verification_status
    )
    values (
      (select auth.uid()), 'doctor', doctor_name, upper(btrim(p_license_number)),
      application_email, 'pending'
    );
  end if;

  insert into public.portal_memberships (
    user_id, role, display_name, license_number, verification_status, referred_by
  )
  values (
    (select auth.uid()), 'doctor', coalesce(nullif(current_display_name, ''), doctor_name),
    upper(btrim(p_license_number)), 'pending', referring_doctor
  );
end;
$$;

revoke all on function public.requested_portal_role() from public, anon;
revoke all on function public.current_role() from public, anon;
revoke all on function public.current_organization_id() from public, anon;
revoke all on function public.is_active_doctor() from public, anon;
revoke all on function public.has_active_role(text) from public, anon;
revoke all on function public.my_available_portals() from public, anon;
revoke all on function public.my_portal_profile(text) from public, anon;
revoke all on function public.update_my_portal_profile(text, text) from public, anon;
revoke all on function public.get_my_doctor_referral_code() from public, anon;
revoke all on function public.register_doctor(text, uuid) from public, anon;
revoke all on function public.register_doctor_without_verification() from public, anon, authenticated;
grant execute on function public.current_role() to authenticated;
grant execute on function public.current_organization_id() to authenticated;
grant execute on function public.is_active_doctor() to authenticated;
grant execute on function public.has_active_role(text) to authenticated;
grant execute on function public.my_available_portals() to authenticated;
grant execute on function public.my_portal_profile(text) to authenticated;
grant execute on function public.update_my_portal_profile(text, text) to authenticated;
grant execute on function public.get_my_doctor_referral_code() to authenticated;
grant execute on function public.register_doctor(text, uuid) to authenticated;

drop trigger if exists admin_memberships_prevent_clinical_profile on public.admin_memberships;
drop trigger if exists profiles_prevent_admin_membership on public.profiles;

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

  select t.preset into target_preset
  from public.admin_tiers t where t.id = p_tier_id;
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
  on conflict (user_id) do update
  set tier_id = excluded.tier_id, invited_by = excluded.invited_by;
  perform public.write_admin_audit(
    case when existing_preset is null then 'team_member_added' else 'team_tier_changed' end,
    p_user_id,
    jsonb_build_object('tier_preset', target_preset)
  );
end;
$$;

create or replace function public.admin_provision_partner(p_user_id uuid, p_role text, p_display_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_organization_id uuid;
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
  if exists (
    select 1 from public.portal_memberships m
    where m.user_id = p_user_id and m.role = p_role
  ) then
    raise exception 'This account already has access to that partner workspace';
  end if;

  select id, active into target_organization_id, organization_active
  from public.organizations where role = p_role;
  if target_organization_id is null then
    raise exception 'The selected partner organization is not configured';
  end if;

  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    insert into public.profiles (id, role, organization_id, display_name, verification_status)
    values (
      p_user_id, p_role, target_organization_id, btrim(p_display_name),
      case when organization_active then 'active' else 'pending' end
    );
  else
    update public.profiles
    set display_name = case when display_name = '' then btrim(p_display_name) else display_name end
    where id = p_user_id;
  end if;

  insert into public.portal_memberships (
    user_id, role, organization_id, display_name, verification_status
  )
  values (
    p_user_id, p_role, target_organization_id, btrim(p_display_name),
    case when organization_active then 'active' else 'pending' end
  );
  perform public.write_admin_audit(
    'partner_user_invited',
    p_user_id,
    jsonb_build_object('role', p_role, 'organization_id', target_organization_id, 'organization_active', organization_active)
  );
end;
$$;

create or replace function public.admin_update_partner_site(p_organization_id uuid, p_name text, p_active boolean)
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

  update public.portal_memberships
  set verification_status = case when p_active then 'active' else 'pending' end,
      updated_at = now()
  where organization_id = p_organization_id
    and role in ('lab', 'pharmacy')
    and verification_status = case when p_active then 'pending' else 'active' end;

  update public.profiles p
  set verification_status = case when p_active then 'active' else 'pending' end
  from public.portal_memberships m
  where m.user_id = p.id
    and m.organization_id = p_organization_id
    and m.role = p.role
    and p.role in ('lab', 'pharmacy')
    and p.verification_status = case when p_active then 'pending' else 'active' end;

  perform public.write_admin_audit(
    'partner_site_updated',
    null,
    jsonb_build_object('organization_id', p_organization_id, 'name', btrim(p_name), 'active', p_active)
  );
end;
$$;

create or replace function public.admin_list_partner_users()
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
  select m.user_id, u.email::text, m.display_name, m.role, m.verification_status,
         m.organization_id, o.name, m.created_at, u.last_sign_in_at
  from public.portal_memberships m
  join auth.users u on u.id = m.user_id
  join public.organizations o on o.id = m.organization_id
  where m.role in ('lab', 'pharmacy')
  order by o.name, m.display_name, u.email;
end;
$$;

drop function public.admin_update_partner_user(uuid, text, text);
create function public.admin_update_partner_user(
  p_user_id uuid,
  p_display_name text,
  p_verification_status text,
  p_role text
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
  if p_verification_status not in ('active', 'suspended') then
    raise exception 'Choose active or suspended partner access';
  end if;

  select m.role, m.organization_id into target_role, target_organization_id
  from public.portal_memberships m
  where m.user_id = p_user_id and m.role = p_role and m.role in ('lab', 'pharmacy')
  for update;
  if target_role is null then
    raise exception 'The selected account is not a partner user';
  end if;
  if p_verification_status = 'active' and not exists (
    select 1 from public.organizations o
    where o.id = target_organization_id and o.active
  ) then
    raise exception 'Activate the partner organization before activating its staff';
  end if;

  update public.portal_memberships
  set display_name = btrim(p_display_name),
      verification_status = p_verification_status,
      updated_at = now()
  where user_id = p_user_id and role = target_role;
  update public.profiles
  set display_name = btrim(p_display_name),
      verification_status = p_verification_status
  where id = p_user_id
    and role = target_role
    and organization_id = target_organization_id;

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

create or replace function public.admin_dashboard_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('view_dashboard') then
    raise exception 'Administrator dashboard access is required';
  end if;
  return jsonb_build_object(
    'pending_doctors', (select count(*) from public.portal_memberships where role = 'doctor' and verification_status = 'pending'),
    'active_doctors', (select count(*) from public.portal_memberships where role = 'doctor' and verification_status = 'active'),
    'suspended_accounts', (select count(distinct user_id) from public.portal_memberships where verification_status = 'suspended'),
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
  );
end;
$$;

create or replace function public.admin_list_unprovisioned_accounts()
returns table (
  user_id uuid,
  email text,
  provider text,
  email_verified boolean,
  last_sign_in_at timestamptz,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Owner access is required';
  end if;
  return query
  select u.id, u.email::text, coalesce(u.raw_app_meta_data->>'provider', 'email'),
         u.email_confirmed_at is not null, u.last_sign_in_at, u.created_at
  from auth.users u
  where not exists (select 1 from public.portal_memberships m where m.user_id = u.id)
    and not exists (select 1 from public.admin_memberships m where m.user_id = u.id)
  order by u.created_at desc;
end;
$$;

create or replace function public.admin_list_clinical_accounts()
returns table (
  user_id uuid,
  role text,
  display_name text,
  email text,
  provider text,
  verification_status text,
  organization_name text,
  last_sign_in_at timestamptz,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Owner access is required';
  end if;
  return query
  select m.user_id, m.role, m.display_name, u.email::text,
         coalesce(u.raw_app_meta_data->>'provider', 'email'), m.verification_status,
         o.name, u.last_sign_in_at, m.created_at
  from public.portal_memberships m
  join auth.users u on u.id = m.user_id
  left join public.organizations o on o.id = m.organization_id
  order by m.created_at desc, m.role;
end;
$$;

create or replace function public.admin_update_doctor_account(
  p_doctor_id uuid,
  p_verification_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Owner access is required';
  end if;
  if p_verification_status not in ('active', 'suspended') then
    raise exception 'Choose active or suspended doctor access';
  end if;
  if not exists (
    select 1 from public.portal_memberships m
    where m.user_id = p_doctor_id and m.role = 'doctor'
  ) then
    raise exception 'The selected account is not a doctor';
  end if;

  update public.portal_memberships
  set verification_status = p_verification_status, updated_at = now()
  where user_id = p_doctor_id and role = 'doctor';
  update public.profiles
  set verification_status = p_verification_status
  where id = p_doctor_id and role = 'doctor';
  perform public.write_admin_audit(
    'partner_user_updated',
    p_doctor_id,
    jsonb_build_object('role', 'doctor', 'verification_status', p_verification_status)
  );
end;
$$;

create or replace function public.admin_validate_clinical_account_delete(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_role text;
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Owner access is required';
  end if;
  if exists (select 1 from public.admin_memberships m where m.user_id = p_user_id) then
    raise exception 'Remove this account from the administrator team before deleting its clinical access';
  end if;

  select m.role into target_role
  from public.portal_memberships m
  where m.user_id = p_user_id
  order by case m.role when 'doctor' then 0 when 'lab' then 1 else 2 end
  limit 1
  for update;
  if target_role is null then
    raise exception 'Only doctor and partner accounts can be deleted';
  end if;
  perform public.write_admin_audit(
    'clinical_account_deleted',
    p_user_id,
    jsonb_build_object('role', target_role)
  );
  return target_role;
end;
$$;

create function public.admin_remove_clinical_access(p_user_id uuid, p_role text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  remaining_membership public.portal_memberships%rowtype;
  has_other_portal boolean := false;
begin
  if not public.admin_has_capability('manage_team') then
    raise exception 'Owner access is required';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'You cannot remove your own clinical access';
  end if;
  if p_role not in ('doctor', 'lab', 'pharmacy') then
    raise exception 'Choose a supported clinical workspace';
  end if;
  select * into remaining_membership
  from public.portal_memberships m
  where m.user_id = p_user_id and m.role = p_role
  for update;
  if not found then
    raise exception 'The selected workspace access does not exist';
  end if;

  delete from public.portal_memberships
  where user_id = p_user_id and role = p_role;

  select * into remaining_membership
  from public.portal_memberships m
  where m.user_id = p_user_id
  order by case m.role when 'doctor' then 0 when 'lab' then 1 else 2 end
  limit 1;

  if found then
    has_other_portal := true;
    update public.profiles
    set role = remaining_membership.role,
        organization_id = remaining_membership.organization_id,
        license_number = remaining_membership.license_number,
        verification_status = remaining_membership.verification_status,
        display_name = remaining_membership.display_name
    where id = p_user_id;
  else
    has_other_portal := exists (
      select 1 from public.admin_memberships m where m.user_id = p_user_id
    );
    update public.profiles
    set verification_status = 'suspended'
    where id = p_user_id;
  end if;

  perform public.write_admin_audit(
    'clinical_access_removed',
    p_user_id,
    jsonb_build_object('role', p_role, 'auth_account_deleted', false, 'other_portal_access_retained', has_other_portal)
  );
  return has_other_portal;
end;
$$;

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
  update public.portal_memberships
  set verification_status = 'active', updated_at = now()
  where user_id = p_doctor_id
    and role = 'doctor'
    and verification_status = 'pending';
  if not found then
    raise exception 'No pending doctor application was found';
  end if;
  update public.profiles
  set verification_status = 'active'
  where id = p_doctor_id and role = 'doctor';
  perform public.write_admin_audit('doctor_approved', p_doctor_id, '{}'::jsonb);
end;
$$;

create or replace function public.create_partner_access_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role in ('lab', 'pharmacy')
    and (tg_op = 'INSERT' or old.verification_status is distinct from new.verification_status) then
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (
      new.user_id,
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
drop trigger if exists partner_access_notification on public.profiles;
create trigger portal_membership_access_notification
after insert or update of verification_status on public.portal_memberships
for each row execute function public.create_partner_access_notification();

create or replace function public.create_lab_request_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recipient record;
begin
  for recipient in
    select m.user_id
    from public.portal_memberships m
    where m.organization_id = new.lab_organization_id
      and m.role = 'lab'
      and m.verification_status = 'active'
  loop
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (recipient.user_id, 'lab_request', 'New diagnostic request',
      'A doctor sent a diagnostic request. Sign in to review it.', '/partners?role=lab');
  end loop;
  return new;
end;
$$;

create or replace function public.create_prescription_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  doctor_id uuid;
  recipient record;
begin
  select c.doctor_id into doctor_id
  from public.cases c where c.id = new.case_id;
  for recipient in
    select m.user_id
    from public.portal_memberships m
    where m.organization_id = new.pharmacy_organization_id
      and m.role = 'pharmacy'
      and m.verification_status = 'active'
  loop
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (recipient.user_id, 'prescription', 'New prescription',
      'A doctor sent a prescription. Sign in to review it.', '/partners?role=pharmacy');
  end loop;
  return new;
end;
$$;

create or replace function public.record_partner_activity()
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
  actor_role := public.current_role();
  actor_organization_id := public.current_organization_id();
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

create or replace function public.create_message_notification()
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
      select m.user_id
      from public.portal_memberships m
      where m.organization_id = pharmacy_id
        and m.role = 'pharmacy'
        and m.verification_status = 'active'
    loop
      insert into public.user_notifications (user_id, event_type, title, body, href)
      values (recipient.user_id, 'message', 'New secure message',
        'A care-team member sent you a message. Sign in to view it.', '/partners?role=pharmacy');
    end loop;
  else
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (doctor_id, 'message', 'New secure message',
      'A care-team member sent you a message. Sign in to view it.', '/doctors');
  end if;
  return new;
end;
$$;

revoke all on function public.admin_assign_tier(uuid, uuid) from public, anon;
revoke all on function public.admin_provision_partner(uuid, text, text) from public, anon;
revoke all on function public.admin_update_partner_site(uuid, text, boolean) from public, anon;
revoke all on function public.admin_list_partner_users() from public, anon;
revoke all on function public.admin_update_partner_user(uuid, text, text, text) from public, anon;
revoke all on function public.admin_dashboard_summary() from public, anon;
revoke all on function public.admin_list_unprovisioned_accounts() from public, anon, authenticated;
revoke all on function public.admin_list_clinical_accounts() from public, anon, authenticated;
revoke all on function public.admin_update_doctor_account(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_validate_clinical_account_delete(uuid) from public, anon, authenticated;
revoke all on function public.admin_remove_clinical_access(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_approve_doctor(uuid) from public, anon;
grant execute on function public.admin_assign_tier(uuid, uuid) to authenticated;
grant execute on function public.admin_provision_partner(uuid, text, text) to authenticated;
grant execute on function public.admin_update_partner_site(uuid, text, boolean) to authenticated;
grant execute on function public.admin_list_partner_users() to authenticated;
grant execute on function public.admin_update_partner_user(uuid, text, text, text) to authenticated;
grant execute on function public.admin_dashboard_summary() to authenticated;
grant execute on function public.admin_list_unprovisioned_accounts() to authenticated;
grant execute on function public.admin_list_clinical_accounts() to authenticated;
grant execute on function public.admin_update_doctor_account(uuid, text) to authenticated;
grant execute on function public.admin_remove_clinical_access(uuid, text) to authenticated;
grant execute on function public.admin_approve_doctor(uuid) to authenticated;

do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'portal_memberships'
  ) then
    return;
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.portal_memberships;
  end if;
end;
$$;
