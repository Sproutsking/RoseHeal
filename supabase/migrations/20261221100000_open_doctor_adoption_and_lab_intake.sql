alter table public.portal_memberships
  drop constraint if exists portal_memberships_doctor_license_check,
  add constraint portal_memberships_doctor_license_check
    check (
      (role = 'doctor' and organization_id is null and (
        license_number is null
        or length(btrim(license_number)) between 1 and 100
      ))
      or (role <> 'doctor' and organization_id is not null and license_number is null)
    );

alter table public.lab_requests
  drop constraint if exists lab_requests_status_check,
  add constraint lab_requests_status_check
    check (status in ('sent', 'accepted', 'rejected', 'verified', 'processing', 'ready')),
  add column if not exists rejection_reason text;

create or replace function public.can_access_case(target_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (public.is_active_doctor() and exists (
    select 1 from public.cases c
    where c.id = target_case_id and c.doctor_id = (select auth.uid())
  ))
  or (public.has_active_role('lab') and exists (
    select 1 from public.lab_requests lr
    where lr.case_id = target_case_id
      and lr.lab_organization_id = public.current_organization_id()
  ))
$$;

create or replace function public.admin_approve_doctor(p_doctor_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  submitted_license text;
begin
  if not public.admin_has_capability('review_doctors') then
    raise exception 'Doctor review access is required';
  end if;

  select m.license_number into submitted_license
  from public.portal_memberships m
  where m.user_id = p_doctor_id
    and m.role = 'doctor'
    and m.verification_status = 'pending'
  for update;
  if not found then
    raise exception 'No pending doctor application was found';
  end if;

  update public.portal_memberships
  set verification_status = 'active', updated_at = now()
  where user_id = p_doctor_id
    and role = 'doctor'
    and verification_status = 'pending';
  update public.profiles
  set verification_status = 'active',
      license_number = submitted_license
  where id = p_doctor_id
    and role = 'doctor';
  perform public.write_admin_audit('doctor_approved', p_doctor_id, jsonb_build_object('license_submitted', submitted_license is not null));
end;
$$;

create or replace function public.review_lab_request(p_request_id uuid, p_accept boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_active_role('lab') then
    raise exception 'Lab account is not active';
  end if;
  if not p_accept and nullif(btrim(p_reason), '') is null then
    raise exception 'Provide a reason when declining a lab request';
  end if;
  if p_reason is not null and length(btrim(p_reason)) > 500 then
    raise exception 'The response reason must be 500 characters or fewer';
  end if;

  update public.lab_requests
  set status = case when p_accept then 'accepted' else 'rejected' end,
      rejection_reason = case when p_accept then null else btrim(p_reason) end
  where id = p_request_id
    and lab_organization_id = public.current_organization_id()
    and status = 'sent';
  if not found then
    raise exception 'This request is not awaiting a laboratory response';
  end if;
end;
$$;

create or replace function public.verify_lab_request(request_code text, patient_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_active_role('lab') then
    raise exception 'Lab account is not active';
  end if;

  update public.lab_requests lr
  set status = 'verified'
  from public.lab_request_secrets secret
  where lr.id = secret.lab_request_id
    and lr.request_code = verify_lab_request.request_code
    and secret.patient_code = verify_lab_request.patient_code
    and lr.lab_organization_id = public.current_organization_id()
    and lr.status in ('sent', 'accepted');
  if not found then
    raise exception 'Codes do not match or request is no longer awaiting verification';
  end if;
end;
$$;

revoke all on function public.review_lab_request(uuid, boolean, text) from public, anon;
grant execute on function public.review_lab_request(uuid, boolean, text) to authenticated;
