alter table public.admin_audit_log
  drop constraint if exists admin_audit_log_action_check,
  add constraint admin_audit_log_action_check
  check (action in (
    'tier_created', 'tier_updated', 'team_member_added', 'team_tier_changed',
    'team_member_removed', 'doctor_approved', 'ownership_transferred',
    'partner_site_updated', 'partner_user_invited', 'partner_user_updated',
    'clinical_account_deleted'
  ));

create function public.admin_list_unprovisioned_accounts()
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
  select u.id,
    u.email::text,
    coalesce(u.raw_app_meta_data->>'provider', 'email'),
    u.email_confirmed_at is not null,
    u.last_sign_in_at,
    u.created_at
  from auth.users u
  where not exists (
    select 1 from public.profiles p where p.id = u.id
  )
  and not exists (
    select 1 from public.admin_memberships m where m.user_id = u.id
  )
  order by u.created_at desc;
end;
$$;

create function public.admin_list_clinical_accounts()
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
  select p.id,
    p.role,
    p.display_name,
    u.email::text,
    coalesce(u.raw_app_meta_data->>'provider', 'email'),
    p.verification_status,
    o.name,
    u.last_sign_in_at,
    p.created_at
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.organizations o on o.id = p.organization_id
  where p.role in ('doctor', 'lab', 'pharmacy')
  order by p.created_at desc;
end;
$$;

create function public.admin_update_doctor_account(
  p_doctor_id uuid,
  p_verification_status text
)
returns void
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
  if p_verification_status not in ('active', 'suspended') then
    raise exception 'Choose active or suspended doctor access';
  end if;

  select role into target_role
  from public.profiles
  where id = p_doctor_id
  for update;

  if target_role is distinct from 'doctor' then
    raise exception 'The selected account is not a doctor';
  end if;

  update public.profiles
  set verification_status = p_verification_status
  where id = p_doctor_id
    and role = 'doctor';

  perform public.write_admin_audit(
    'partner_user_updated',
    p_doctor_id,
    jsonb_build_object(
      'role', 'doctor',
      'verification_status', p_verification_status
    )
  );
end;
$$;

create function public.admin_validate_clinical_account_delete(p_user_id uuid)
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

  select role into target_role
  from public.profiles
  where id = p_user_id
  for update;

  if target_role not in ('doctor', 'lab', 'pharmacy') then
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

revoke all on function public.admin_list_unprovisioned_accounts() from public, anon, authenticated;
revoke all on function public.admin_list_clinical_accounts() from public, anon, authenticated;
revoke all on function public.admin_update_doctor_account(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_validate_clinical_account_delete(uuid) from public, anon, authenticated;
grant execute on function public.admin_list_unprovisioned_accounts() to authenticated;
grant execute on function public.admin_list_clinical_accounts() to authenticated;
grant execute on function public.admin_update_doctor_account(uuid, text) to authenticated;
grant execute on function public.admin_validate_clinical_account_delete(uuid) to authenticated;
