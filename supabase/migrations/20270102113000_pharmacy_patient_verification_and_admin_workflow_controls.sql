alter table public.admin_audit_log
  drop constraint if exists admin_audit_log_action_check,
  add constraint admin_audit_log_action_check check (action in (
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
    'support_reply_sent',
    'workflow_request_deleted'
  ));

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
      'manage_doctor_operations',
      'manage_workflows'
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
          'view_dashboard', 'review_doctors', 'view_activity', 'manage_team',
          'manage_tiers', 'manage_support', 'manage_partner_access',
          'manage_doctor_operations', 'manage_workflows'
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
      'can_manage_doctor_operations', public.admin_has_capability('manage_doctor_operations'),
      'can_manage_workflows', public.admin_has_capability('manage_workflows'),
      'can_delete_workflows', public.current_admin_preset() = 'owner'
        and public.admin_has_capability('manage_tiers')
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
        'view_dashboard', 'review_doctors', 'view_activity', 'manage_support',
        'manage_partner_access', 'manage_doctor_operations', 'manage_workflows'
      )
    ) then
    raise exception 'Non-owner tiers may include dashboard, review, activity, support, partner access, doctor operations, and workflow management capabilities only';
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

alter table public.prescriptions
  add column if not exists patient_verified_at timestamptz;

create table public.pharmacy_prescription_secrets (
  prescription_id uuid primary key references public.prescriptions(id) on delete cascade,
  patient_code text not null unique check (patient_code ~ '^PH-[A-F0-9]{12}$'),
  created_at timestamptz not null default now()
);

insert into public.pharmacy_prescription_secrets (prescription_id, patient_code)
select rx.id, 'PH-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
from public.prescriptions rx
on conflict (prescription_id) do nothing;

alter table public.pharmacy_prescription_secrets enable row level security;
revoke all on public.pharmacy_prescription_secrets from public, anon, authenticated;

create or replace function public.create_pharmacy_prescription_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.pharmacy_prescription_secrets (prescription_id, patient_code)
  values (
    new.id,
    'PH-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
  );
  return new;
end;
$$;

create trigger create_pharmacy_prescription_secret
after insert on public.prescriptions
for each row execute function public.create_pharmacy_prescription_secret();
revoke all on function public.create_pharmacy_prescription_secret() from public, anon, authenticated;

create or replace function public.doctor_pharmacy_patient_codes()
returns table (prescription_id uuid, patient_code text)
language sql
stable
security definer
set search_path = ''
as $$
  select rx.id, secret.patient_code
  from public.prescriptions rx
  join public.pharmacy_prescription_secrets secret on secret.prescription_id = rx.id
  where public.is_active_doctor()
    and rx.doctor_id = (select auth.uid())
    and rx.status not in ('cancelled', 'rejected')
$$;

create or replace function public.verify_pharmacy_patient(
  p_prescription_id uuid,
  p_patient_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_active_role('pharmacy') then
    raise exception 'Pharmacy account is not active';
  end if;
  update public.prescriptions rx
  set patient_verified_at = now()
  where rx.id = p_prescription_id
    and rx.pharmacy_organization_id = public.current_organization_id()
    and rx.status in ('accepted', 'processing')
    and exists (
      select 1 from public.pharmacy_prescription_secrets secret
      where secret.prescription_id = rx.id
        and secret.patient_code = upper(btrim(p_patient_code))
    );
  if not found then
    raise exception 'Patient code is incorrect or this prescription is not ready for verification';
  end if;
end;
$$;

create or replace function public.update_prescription_status(
  p_prescription_id uuid,
  p_status text,
  p_note text default ''
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_status text;
  patient_verified boolean;
begin
  if not public.has_active_role('pharmacy') then
    raise exception 'Pharmacy account is not active';
  end if;
  if p_status = 'rejected' and nullif(btrim(p_note), '') is null then
    raise exception 'Provide a reason when declining a prescription';
  end if;
  if p_status = 'rejected' and length(btrim(p_note)) > 500 then
    raise exception 'The decline reason must be 500 characters or fewer';
  end if;

  select rx.status, rx.patient_verified_at is not null
  into current_status, patient_verified
  from public.prescriptions rx
  where rx.id = p_prescription_id
    and rx.pharmacy_organization_id = public.current_organization_id()
  for update;
  if not found then
    raise exception 'Prescription is not assigned to this pharmacy';
  end if;

  if (p_status = 'substitute' and current_status = 'sent' and length(btrim(p_note)) > 0)
    or (p_status = 'accepted' and current_status = 'sent')
    or (p_status = 'rejected' and current_status = 'sent')
    or (p_status = 'processing' and current_status = 'accepted' and patient_verified)
    or (p_status = 'dispensed' and current_status = 'processing' and patient_verified) then
    update public.prescriptions
    set status = p_status,
        note = case when p_status in ('substitute', 'rejected') then btrim(p_note) else note end
    where id = p_prescription_id;
    if p_status = 'substitute' then
      insert into public.messages (prescription_id, sender_id, body)
      values (p_prescription_id, (select auth.uid()), 'Proposed substitute: ' || btrim(p_note));
    elsif p_status = 'rejected' then
      insert into public.messages (prescription_id, sender_id, body)
      values (p_prescription_id, (select auth.uid()), 'Prescription declined: ' || btrim(p_note));
    end if;
  else
    raise exception 'Prescription status transition is not allowed or patient verification is required';
  end if;
end;
$$;

create or replace function public.admin_workflow_inspector()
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
    'cases', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'patient_name', c.patient_name, 'status', c.status,
        'urgent', c.urgent, 'created_at', c.created_at, 'clinical_notes', c.clinical_notes
      ) order by c.created_at desc)
      from public.cases c
    ), '[]'::jsonb),
    'lab_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', lr.id, 'request_code', lr.request_code, 'status', lr.status,
        'tests', lr.tests, 'lab_id', lr.lab_id, 'case_id', lr.case_id,
        'patient_name', c.patient_name, 'doctor_name', doctor.display_name,
        'doctor_email', doctor.contact_email, 'created_at', lr.created_at
      ) order by lr.created_at desc)
      from public.lab_requests lr
      join public.cases c on c.id = lr.case_id
      left join public.profiles doctor on doctor.id = c.doctor_id
    ), '[]'::jsonb),
    'prescriptions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', rx.id, 'status', rx.status, 'interim', rx.interim,
        'pharmacy_organization_id', rx.pharmacy_organization_id,
        'case_id', rx.case_id, 'doctor_patient_id', rx.doctor_patient_id,
        'patient_name', coalesce(dp.display_name, c.patient_name, 'Patient'),
        'doctor_name', doctor.display_name, 'doctor_email', doctor.contact_email,
        'note', rx.note, 'created_at', rx.created_at,
        'items', coalesce((
          select jsonb_agg(jsonb_build_object('drug', ri.drug, 'instructions', ri.instructions) order by ri.id)
          from public.prescription_items ri where ri.prescription_id = rx.id
        ), '[]'::jsonb)
      ) order by rx.created_at desc)
      from public.prescriptions rx
      left join public.doctor_patients dp on dp.id = rx.doctor_patient_id
      left join public.cases c on c.id = rx.case_id
      left join public.profiles doctor on doctor.id = rx.doctor_id
    ), '[]'::jsonb),
    'doctor_accounts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pm.user_id, 'display_name', p.display_name, 'email', p.contact_email,
        'license_number', p.license_number, 'verification_status', pm.verification_status,
        'created_at', pm.created_at
      ) order by pm.created_at desc)
      from public.portal_memberships pm
      join public.profiles p on p.id = pm.user_id
      where pm.role = 'doctor'
    ), '[]'::jsonb),
    'partner_accounts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'name', o.name, 'role', o.role, 'active', o.active,
        'slug', o.slug, 'created_at', o.created_at
      ) order by o.created_at desc)
      from public.organizations o where o.role in ('lab', 'pharmacy')
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_delete_workflow_request(p_kind text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_status text;
  doctor_id uuid;
begin
  if not public.admin_has_capability('manage_tiers')
    or public.current_admin_preset() <> 'owner' then
    raise exception 'Only the CEO can delete workflow requests';
  end if;

  if p_kind = 'pharmacy' then
    select rx.status, rx.doctor_id into request_status, doctor_id
    from public.prescriptions rx where rx.id = p_request_id for update;
    if not found then raise exception 'Prescription was not found'; end if;
    if request_status not in ('cancelled', 'rejected') then
      raise exception 'Only cancelled or declined prescriptions can be deleted';
    end if;
    perform public.write_admin_audit(
      'workflow_request_deleted', doctor_id,
      jsonb_build_object('kind', p_kind, 'request_id', p_request_id, 'status', request_status)
    );
    delete from public.prescriptions where id = p_request_id;
  elsif p_kind = 'lab' then
    select lr.status, c.doctor_id into request_status, doctor_id
    from public.lab_requests lr join public.cases c on c.id = lr.case_id
    where lr.id = p_request_id for update of lr;
    if not found then raise exception 'Lab request was not found'; end if;
    if request_status not in ('cancelled', 'rejected') then
      raise exception 'Only cancelled or declined lab requests can be deleted';
    end if;
    perform public.write_admin_audit(
      'workflow_request_deleted', doctor_id,
      jsonb_build_object('kind', p_kind, 'request_id', p_request_id, 'status', request_status)
    );
    delete from public.lab_requests where id = p_request_id;
  else
    raise exception 'Choose a pharmacy prescription or lab request';
  end if;
end;
$$;

create or replace function public.admin_delete_cancelled_pharmacy_requests()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_row record;
  deleted_count integer := 0;
begin
  if not public.admin_has_capability('manage_tiers')
    or public.current_admin_preset() <> 'owner' then
    raise exception 'Only the CEO can delete cancelled pharmacy requests';
  end if;
  for request_row in
    select id, doctor_id from public.prescriptions where status = 'cancelled' for update
  loop
    perform public.write_admin_audit(
      'workflow_request_deleted', request_row.doctor_id,
      jsonb_build_object('kind', 'pharmacy', 'request_id', request_row.id, 'status', 'cancelled', 'bulk', true)
    );
    delete from public.prescriptions where id = request_row.id;
    deleted_count := deleted_count + 1;
  end loop;
  return deleted_count;
end;
$$;

revoke all on function public.doctor_pharmacy_patient_codes() from public, anon;
grant execute on function public.doctor_pharmacy_patient_codes() to authenticated;
revoke all on function public.verify_pharmacy_patient(uuid, text) from public, anon;
grant execute on function public.verify_pharmacy_patient(uuid, text) to authenticated;
revoke all on function public.admin_delete_workflow_request(text, uuid) from public, anon;
grant execute on function public.admin_delete_workflow_request(text, uuid) to authenticated;
revoke all on function public.admin_delete_cancelled_pharmacy_requests() from public, anon;
grant execute on function public.admin_delete_cancelled_pharmacy_requests() to authenticated;
revoke all on function public.admin_workflow_inspector() from public, anon;
grant execute on function public.admin_workflow_inspector() to authenticated;
