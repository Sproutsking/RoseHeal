alter table public.admin_tiers
  drop constraint if exists admin_tiers_capabilities_valid,
  add constraint admin_tiers_capabilities_valid check (
    capabilities <@ array[
      'view_dashboard',
      'review_doctors',
      'view_activity',
      'manage_team',
      'manage_tiers',
      'manage_support',
      'manage_partner_access',
      'manage_doctor_operations'
    ]::text[]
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
        p_capability in (
          'view_dashboard',
          'review_doctors',
          'view_activity',
          'manage_team',
          'manage_tiers',
          'manage_support',
          'manage_partner_access',
          'manage_doctor_operations'
        )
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
      'can_manage_tiers', public.current_admin_preset() = 'owner'
        and public.admin_has_capability('manage_tiers'),
      'can_manage_support', public.admin_has_capability('manage_support'),
      'can_manage_partner_access', public.admin_has_capability('manage_partner_access'),
      'can_manage_doctor_operations', public.admin_has_capability('manage_doctor_operations')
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
  current_preset text;
begin
  if not public.admin_has_capability('manage_tiers')
    or public.current_admin_preset() <> 'owner' then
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
      where capability not in (
        'view_dashboard',
        'review_doctors',
        'view_activity',
        'manage_support',
        'manage_partner_access',
        'manage_doctor_operations'
      )
    ) then
    raise exception 'Non-owner tiers may include dashboard, review, activity, support, partner access, and doctor operations capabilities only';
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

create or replace function public.admin_list_partner_sites()
returns table (id uuid, slug text, name text, role text, active boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_partner_access') then
    raise exception 'Partner access management is required';
  end if;
  return query
  select o.id, o.slug, o.name, o.role, o.active
  from public.organizations o
  order by o.role, o.name;
end;
$$;

create or replace function public.admin_update_partner_site(p_organization_id uuid, p_name text, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_partner_access') then
    raise exception 'Partner access management is required';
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
  if not public.admin_has_capability('manage_partner_access') then
    raise exception 'Partner access management is required to invite partner users';
  end if;
  if p_role is null or p_role not in ('lab', 'pharmacy') then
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
  if not public.admin_has_capability('manage_partner_access') then
    raise exception 'Partner access management is required';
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

create or replace function public.admin_update_partner_user(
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
  if not public.admin_has_capability('manage_partner_access') then
    raise exception 'Partner access management is required';
  end if;
  if p_display_name is null or length(btrim(p_display_name)) not between 1 and 100 then
    raise exception 'Partner display names must be between 1 and 100 characters';
  end if;
  if p_verification_status is null or p_verification_status not in ('active', 'suspended') then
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
  if not public.admin_has_capability('manage_partner_access') then
    raise exception 'Partner access management is required';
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

create or replace function public.admin_partner_activity(p_limit integer default 50)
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
  if not public.admin_has_capability('manage_partner_access') then
    raise exception 'Partner access management is required to view partner activity';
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

create or replace function public.admin_remove_clinical_access(p_user_id uuid, p_role text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  remaining_membership public.portal_memberships%rowtype;
  has_other_portal boolean := false;
begin
  if p_role is null or p_role not in ('doctor', 'lab', 'pharmacy') then
    raise exception 'Choose a supported clinical workspace';
  end if;
  if p_role = 'doctor' and not public.admin_has_capability('manage_team') then
    raise exception 'Owner access is required to remove doctor workspace access';
  end if;
  if p_role in ('lab', 'pharmacy') and not public.admin_has_capability('manage_partner_access') then
    raise exception 'Partner access management is required to remove partner workspace access';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'You cannot remove your own clinical access';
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

create or replace function public.admin_get_mcdn_withdrawal_requirement()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  requirement boolean;
begin
  if not public.admin_has_capability('manage_doctor_operations') then
    raise exception 'Doctor operations access is required';
  end if;
  select require_verified_mcdn_for_withdrawals into requirement
  from public.doctor_earning_rules
  where id = true;
  if requirement is null then
    raise exception 'Doctor withdrawal settings are unavailable';
  end if;
  return requirement;
end;
$$;

create or replace function public.admin_set_mcdn_withdrawal_requirement(p_required boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_doctor_operations') then
    raise exception 'Doctor operations access is required';
  end if;
  if p_required is null then
    raise exception 'Choose whether doctor withdrawals require verified MDCN registration';
  end if;
  update public.doctor_earning_rules
  set require_verified_mcdn_for_withdrawals = p_required,
      updated_at = now()
  where id = true;
  if not found then
    raise exception 'Doctor withdrawal settings are unavailable';
  end if;
  perform public.write_admin_audit(
    'doctor_withdrawal_policy_updated',
    null,
    jsonb_build_object('required', p_required)
  );
end;
$$;

create or replace function public.admin_update_doctor_wallet_settings(
  p_lab_percentage integer,
  p_pharmacy_percentage integer,
  p_minimum_reserve_usd numeric,
  p_usd_ngn_rate numeric,
  p_payout_safety_buffer_ngn bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_doctor_operations') then
    raise exception 'Doctor operations access is required';
  end if;
  if p_lab_percentage not between 0 and 100
    or p_pharmacy_percentage not between 0 and 100
    or p_minimum_reserve_usd < 0
    or p_usd_ngn_rate <= 0
    or p_payout_safety_buffer_ngn < 0 then
    raise exception 'Doctor wallet settings are invalid';
  end if;
  update public.doctor_earning_rules
  set lab_percentage = p_lab_percentage,
      pharmacy_percentage = p_pharmacy_percentage,
      minimum_reserve_usd = p_minimum_reserve_usd,
      usd_ngn_rate = p_usd_ngn_rate,
      payout_safety_buffer_ngn = p_payout_safety_buffer_ngn,
      updated_at = now()
  where id = true;
end;
$$;

create or replace function public.admin_post_doctor_earnings(p_settlement_date date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  posted_count integer := 0;
  posted_amount bigint := 0;
  record_row public.doctor_spending_records;
begin
  if not public.admin_has_capability('manage_doctor_operations') then
    raise exception 'Doctor operations access is required';
  end if;

  for record_row in
    select *
    from public.doctor_spending_records
    where settlement_date = p_settlement_date
      and settlement_status = 'pending'
    for update
  loop
    insert into public.doctor_wallet_ledger (
      doctor_id, amount_ngn, kind, status, source_type, source_id, reference, description
    ) values (
      record_row.doctor_id,
      record_row.earning_ngn,
      'earning',
      'posted',
      record_row.source_type,
      record_row.source_id,
      format('earning:%s:%s', record_row.source_type, record_row.source_id),
      format('%s patient spend earning', initcap(record_row.source_type))
    );

    update public.doctor_spending_records
    set settlement_status = 'posted'
    where id = record_row.id;

    posted_count := posted_count + 1;
    posted_amount := posted_amount + record_row.earning_ngn;
  end loop;

  return jsonb_build_object(
    'settlement_date', p_settlement_date,
    'posted_count', posted_count,
    'posted_amount_ngn', posted_amount
  );
end;
$$;

create or replace function public.admin_doctor_wallet_overview(p_settlement_date date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings record;
  pending_records jsonb;
  broadcasts jsonb;
  pending_count integer;
  pending_amount bigint;
  posted_count integer;
  posted_amount bigint;
  doctor_liabilities bigint;
  available_doctor_liabilities bigint;
  reserve_ngn bigint;
begin
  if not public.admin_has_capability('manage_doctor_operations') then
    raise exception 'Doctor operations access is required';
  end if;

  select * into settings
  from public.doctor_earning_rules
  where id = true;
  if not found then
    raise exception 'Doctor wallet settings are unavailable';
  end if;

  reserve_ngn := round(settings.minimum_reserve_usd * settings.usd_ngn_rate)::bigint;

  select count(*), coalesce(sum(earning_ngn), 0)::bigint
  into pending_count, pending_amount
  from public.doctor_spending_records
  where settlement_date = p_settlement_date
    and settlement_status = 'pending';

  select count(*), coalesce(sum(earning_ngn), 0)::bigint
  into posted_count, posted_amount
  from public.doctor_spending_records
  where settlement_date = p_settlement_date
    and settlement_status = 'posted';

  select coalesce(sum(amount_ngn) filter (where status in ('posted', 'pending')), 0)::bigint
  into doctor_liabilities
  from public.doctor_wallet_ledger;

  select coalesce(sum(greatest(balance_ngn - reserve_ngn, 0)), 0)::bigint
  into available_doctor_liabilities
  from (
    select doctor_id, coalesce(sum(amount_ngn) filter (where status in ('posted', 'pending')), 0)::bigint as balance_ngn
    from public.doctor_wallet_ledger
    group by doctor_id
  ) balances;

  select coalesce(jsonb_agg(to_jsonb(record_row) order by record_row.created_at desc), '[]'::jsonb)
  into pending_records
  from (
    select r.id, r.doctor_id, p.display_name, p.contact_email,
      r.source_type, r.amount_ngn, r.percentage, r.earning_ngn, r.created_at
    from public.doctor_spending_records r
    join public.profiles p on p.id = r.doctor_id
    where r.settlement_date = p_settlement_date
      and r.settlement_status = 'pending'
    order by r.created_at desc
  ) record_row;

  select coalesce(jsonb_agg(to_jsonb(broadcast_row) order by broadcast_row.created_at desc), '[]'::jsonb)
  into broadcasts
  from (
    select subject, body, recipient_count, email_queued_count, created_at
    from public.doctor_broadcasts
    order by created_at desc
    limit 20
  ) broadcast_row;

  return jsonb_build_object(
    'settings', jsonb_build_object(
      'lab_percentage', settings.lab_percentage,
      'pharmacy_percentage', settings.pharmacy_percentage,
      'minimum_reserve_usd', settings.minimum_reserve_usd,
      'minimum_reserve_ngn', reserve_ngn,
      'usd_ngn_rate', settings.usd_ngn_rate,
      'payout_safety_buffer_ngn', settings.payout_safety_buffer_ngn
    ),
    'settlement', jsonb_build_object(
      'date', p_settlement_date,
      'pending_count', pending_count,
      'pending_amount_ngn', pending_amount,
      'posted_count', posted_count,
      'posted_amount_ngn', posted_amount,
      'pending_records', pending_records
    ),
    'treasury', jsonb_build_object(
      'doctor_liabilities_ngn', doctor_liabilities,
      'available_doctor_liabilities_ngn', available_doctor_liabilities,
      'minimum_reserve_ngn', reserve_ngn,
      'payout_safety_buffer_ngn', settings.payout_safety_buffer_ngn
    ),
    'broadcasts', broadcasts
  );
end;
$$;

create or replace function public.admin_broadcast_doctors(p_subject text, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  broadcast_id uuid;
  recipient_count integer := 0;
  email_count integer := 0;
  doctor_row record;
  notification_id uuid;
begin
  if not public.admin_has_capability('manage_doctor_operations') then
    raise exception 'Doctor operations access is required';
  end if;
  if nullif(trim(p_subject), '') is null or length(trim(p_subject)) > 100
    or nullif(trim(p_body), '') is null or length(trim(p_body)) > 220 then
    raise exception 'Broadcast subject and message are invalid';
  end if;

  insert into public.doctor_broadcasts (subject, body, created_by)
  values (trim(p_subject), trim(p_body), (select auth.uid()))
  returning id into broadcast_id;

  for doctor_row in
    select p.id, u.email
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role = 'doctor'
      and p.verification_status = 'active'
  loop
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (doctor_row.id, 'doctor_broadcast', trim(p_subject), trim(p_body), '/doctors')
    returning id into notification_id;

    recipient_count := recipient_count + 1;
    if doctor_row.email is not null then
      insert into public.notification_deliveries (notification_id, user_id, channel, force_email)
      values (notification_id, doctor_row.id, 'email', true)
      on conflict (notification_id, channel)
      do update set force_email = true;
      email_count := email_count + 1;
    end if;
  end loop;

  update public.doctor_broadcasts
  set recipient_count = recipient_count,
      email_queued_count = email_count
  where id = broadcast_id;

  return broadcast_id;
end;
$$;

create table if not exists public.admin_support_thread_reads (
  conversation_id uuid not null references public.partner_conversations(id) on delete cascade,
  admin_id uuid not null references public.admin_memberships(user_id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (conversation_id, admin_id)
);

alter table public.admin_support_thread_reads enable row level security;
revoke all on table public.admin_support_thread_reads from public, anon, authenticated;

drop policy if exists "Support administrators read support conversations" on public.partner_conversations;
create policy "Support administrators read support conversations"
on public.partner_conversations for select to authenticated
using (
  conversation_type = 'support'
  and public.admin_has_capability('manage_support')
);

drop policy if exists "Support administrators read support messages" on public.partner_messages;
create policy "Support administrators read support messages"
on public.partner_messages for select to authenticated
using (
  exists (
    select 1
    from public.partner_conversations c
    where c.id = conversation_id
      and c.conversation_type = 'support'
      and public.admin_has_capability('manage_support')
  )
);

create or replace function public.admin_list_support_conversations(p_limit integer default 100)
returns table (
  conversation_id uuid,
  owner_user_id uuid,
  owner_name text,
  owner_email text,
  partner_role text,
  organization_name text,
  latest_message text,
  latest_message_at timestamptz,
  unread_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_support') then
    raise exception 'Support inbox access is required';
  end if;

  return query
  select c.id,
         c.owner_user_id,
         coalesce(
           nullif(btrim(p.display_name), ''),
           nullif(btrim(membership.display_name), ''),
           nullif(u.raw_user_meta_data->>'full_name', ''),
           u.email,
           'Partner'
         )::text,
         u.email::text,
         membership.role,
         membership.organization_name,
         latest.body,
         latest.created_at,
         (
           select count(*)
           from public.partner_messages unread
           where unread.conversation_id = c.id
             and (thread_read.last_read_at is null or unread.created_at > thread_read.last_read_at)
             and not exists (
               select 1 from public.admin_memberships admin_sender
               where admin_sender.user_id = unread.sender_id
             )
         )
  from public.partner_conversations c
  join auth.users u on u.id = c.owner_user_id
  left join public.profiles p on p.id = c.owner_user_id
  left join lateral (
    select portal.role, portal.display_name, organization.name as organization_name
    from public.portal_memberships portal
    left join public.organizations organization on organization.id = portal.organization_id
    where portal.user_id = c.owner_user_id
    order by case portal.role when 'doctor' then 0 when 'lab' then 1 when 'pharmacy' then 2 else 3 end,
             portal.created_at desc
    limit 1
  ) membership on true
  left join lateral (
    select message.body, message.created_at
    from public.partner_messages message
    where message.conversation_id = c.id
    order by message.created_at desc
    limit 1
  ) latest on true
  left join public.admin_support_thread_reads thread_read
    on thread_read.conversation_id = c.id
    and thread_read.admin_id = (select auth.uid())
  where c.conversation_type = 'support'
    and exists (
      select 1
      from public.portal_memberships supported_user
      where supported_user.user_id = c.owner_user_id
        and supported_user.role in ('doctor', 'lab', 'pharmacy')
    )
  order by coalesce(latest.created_at, c.updated_at) desc
  limit greatest(1, least(coalesce(p_limit, 100), 200));
end;
$$;

create or replace function public.admin_list_support_messages(
  p_conversation_id uuid,
  p_limit integer default 100
)
returns table (
  message_id uuid,
  sender_id uuid,
  sender_name text,
  is_admin boolean,
  body text,
  created_at timestamptz,
  edited_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_support') then
    raise exception 'Support inbox access is required';
  end if;
  if not exists (
    select 1
    from public.partner_conversations c
    where c.id = p_conversation_id and c.conversation_type = 'support'
      and exists (
        select 1
        from public.portal_memberships supported_user
        where supported_user.user_id = c.owner_user_id
          and supported_user.role in ('doctor', 'lab', 'pharmacy')
      )
  ) then
    raise exception 'The support conversation is not available';
  end if;

  return query
  select message.id,
         message.sender_id,
         coalesce(
           nullif(btrim(admin_profile.display_name), ''),
           nullif(btrim(partner_profile.display_name), ''),
           nullif(sender.raw_user_meta_data->>'full_name', ''),
           sender.email,
           case when admin_member.user_id is not null then 'RoseHeal Support' else 'Partner' end
         )::text,
         admin_member.user_id is not null,
         message.body,
         message.created_at,
         message.edited_at
  from (
    select m.*
    from public.partner_messages m
    where m.conversation_id = p_conversation_id
    order by m.created_at desc
    limit greatest(1, least(coalesce(p_limit, 100), 200))
  ) message
  left join auth.users sender on sender.id = message.sender_id
  left join public.admin_memberships admin_member on admin_member.user_id = message.sender_id
  left join public.admin_profiles admin_profile on admin_profile.user_id = message.sender_id
  left join public.profiles partner_profile on partner_profile.id = message.sender_id
  order by message.created_at asc;
end;
$$;

create or replace function public.admin_mark_support_read(
  p_conversation_id uuid,
  p_read_through timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_support') then
    raise exception 'Support inbox access is required';
  end if;
  if p_read_through is null or not exists (
    select 1
    from public.partner_conversations c
    where c.id = p_conversation_id and c.conversation_type = 'support'
      and exists (
        select 1
        from public.portal_memberships supported_user
        where supported_user.user_id = c.owner_user_id
          and supported_user.role in ('doctor', 'lab', 'pharmacy')
      )
  ) then
    raise exception 'The support conversation is not available';
  end if;

  insert into public.admin_support_thread_reads (conversation_id, admin_id, last_read_at)
  values (p_conversation_id, (select auth.uid()), p_read_through)
  on conflict (conversation_id, admin_id)
  do update set last_read_at = greatest(
    public.admin_support_thread_reads.last_read_at,
    excluded.last_read_at
  );
end;
$$;

create or replace function public.admin_send_support_message(
  p_conversation_id uuid,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_owner_id uuid;
  target_role text;
  message_id uuid;
  read_through timestamptz;
  notification_href text;
begin
  if not public.admin_has_capability('manage_support') then
    raise exception 'Support inbox access is required';
  end if;
  if p_conversation_id is null
    or nullif(btrim(p_body), '') is null
    or length(btrim(p_body)) > 4000 then
    raise exception 'Message details are invalid';
  end if;

  select c.owner_user_id into target_owner_id
  from public.partner_conversations c
  where c.id = p_conversation_id
    and c.conversation_type = 'support'
  for update;
  if target_owner_id is null then
    raise exception 'The support conversation is not available';
  end if;

  select membership.role into target_role
  from public.portal_memberships membership
  where membership.user_id = target_owner_id
    and membership.role in ('doctor', 'lab', 'pharmacy')
  order by case membership.role when 'doctor' then 0 when 'lab' then 1 else 2 end,
           membership.created_at desc
  limit 1;
  if target_role is null then
    raise exception 'The support user has no clinical or partner workspace';
  end if;
  notification_href := case target_role
    when 'doctor' then '/doctors'
    when 'lab' then '/partners?role=lab'
    when 'pharmacy' then '/partners?role=pharmacy'
  end;

  insert into public.partner_messages (conversation_id, sender_id, body)
  values (p_conversation_id, (select auth.uid()), btrim(p_body))
  returning id into message_id;

  update public.partner_conversations
  set updated_at = now()
  where id = p_conversation_id;

  select created_at into read_through
  from public.partner_messages
  where id = message_id;
  insert into public.admin_support_thread_reads (conversation_id, admin_id, last_read_at)
  values (p_conversation_id, (select auth.uid()), read_through)
  on conflict (conversation_id, admin_id)
  do update set last_read_at = greatest(
    public.admin_support_thread_reads.last_read_at,
    excluded.last_read_at
  );

  insert into public.user_notifications (user_id, event_type, title, body, href)
  values (
    target_owner_id,
    'message',
    'New reply from RoseHeal Support',
    'RoseHeal Support replied to your message.',
    notification_href
  );

  perform public.write_admin_audit(
    'support_reply_sent',
    target_owner_id,
    jsonb_build_object('conversation_id', p_conversation_id)
  );

  return message_id;
end;
$$;

alter table public.admin_audit_log
  drop constraint if exists admin_audit_log_action_check,
  add constraint admin_audit_log_action_check
    check (action in (
      'tier_created',
      'tier_updated',
      'team_member_added',
      'team_tier_changed',
      'team_member_removed',
      'doctor_approved',
      'ownership_transferred',
      'partner_site_updated',
      'partner_user_invited',
      'partner_user_updated',
      'clinical_account_deleted',
      'clinical_access_removed',
      'doctor_withdrawal_policy_updated',
      'support_reply_sent'
    ));

revoke all on function public.admin_list_support_conversations(integer) from public, anon;
revoke all on function public.admin_list_support_messages(uuid, integer) from public, anon;
revoke all on function public.admin_mark_support_read(uuid, timestamptz) from public, anon;
revoke all on function public.admin_send_support_message(uuid, text) from public, anon;
grant execute on function public.admin_list_support_conversations(integer) to authenticated;
grant execute on function public.admin_list_support_messages(uuid, integer) to authenticated;
grant execute on function public.admin_mark_support_read(uuid, timestamptz) to authenticated;
grant execute on function public.admin_send_support_message(uuid, text) to authenticated;

revoke all on function public.admin_list_partner_sites() from public, anon;
revoke all on function public.admin_update_partner_site(uuid, text, boolean) from public, anon;
revoke all on function public.admin_provision_partner(uuid, text, text) from public, anon;
revoke all on function public.admin_list_partner_users() from public, anon;
revoke all on function public.admin_update_partner_user(uuid, text, text, text) from public, anon;
revoke all on function public.admin_list_unprovisioned_accounts() from public, anon;
revoke all on function public.admin_partner_activity(integer) from public, anon;
revoke all on function public.admin_remove_clinical_access(uuid, text) from public, anon;
revoke all on function public.admin_get_mcdn_withdrawal_requirement() from public, anon;
revoke all on function public.admin_set_mcdn_withdrawal_requirement(boolean) from public, anon;
revoke all on function public.admin_update_doctor_wallet_settings(integer, integer, numeric, numeric, bigint) from public, anon;
revoke all on function public.admin_post_doctor_earnings(date) from public, anon;
revoke all on function public.admin_doctor_wallet_overview(date) from public, anon;
revoke all on function public.admin_broadcast_doctors(text, text) from public, anon;
grant execute on function public.admin_list_partner_sites() to authenticated;
grant execute on function public.admin_update_partner_site(uuid, text, boolean) to authenticated;
grant execute on function public.admin_provision_partner(uuid, text, text) to authenticated;
grant execute on function public.admin_list_partner_users() to authenticated;
grant execute on function public.admin_update_partner_user(uuid, text, text, text) to authenticated;
grant execute on function public.admin_list_unprovisioned_accounts() to authenticated;
grant execute on function public.admin_partner_activity(integer) to authenticated;
grant execute on function public.admin_remove_clinical_access(uuid, text) to authenticated;
grant execute on function public.admin_get_mcdn_withdrawal_requirement() to authenticated;
grant execute on function public.admin_set_mcdn_withdrawal_requirement(boolean) to authenticated;
grant execute on function public.admin_update_doctor_wallet_settings(integer, integer, numeric, numeric, bigint) to authenticated;
grant execute on function public.admin_post_doctor_earnings(date) to authenticated;
grant execute on function public.admin_doctor_wallet_overview(date) to authenticated;
grant execute on function public.admin_broadcast_doctors(text, text) to authenticated;
