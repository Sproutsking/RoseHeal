create or replace function public.create_lab_request(
  patient_name text,
  patient_age integer,
  clinical_notes text,
  is_urgent boolean,
  lab_id uuid,
  request_code text,
  patient_code text,
  requested_tests text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_case public.cases;
  created_request public.lab_requests;
  normalized_tests text[];
begin
  if not public.is_active_doctor() then
    raise exception 'Doctor account is not active';
  end if;
  if nullif(trim(patient_name), '') is null
    or nullif(trim(request_code), '') is null
    or nullif(trim(patient_code), '') is null
    or requested_tests is null
    or cardinality(requested_tests) = 0
    or exists (
      select 1
      from unnest(requested_tests) as requested(test_name)
      where nullif(trim(requested.test_name), '') is null
        or length(btrim(requested.test_name)) > 120
    )
    or exists (
      select lower(btrim(requested.test_name))
      from unnest(requested_tests) as requested(test_name)
      group by lower(btrim(requested.test_name))
      having count(*) > 1
    ) then
    raise exception 'Lab request details are invalid';
  end if;
  if not exists (
    select 1
    from public.organizations organization
    where organization.id = lab_id
      and organization.role = 'lab'
      and organization.active
  ) then
    raise exception 'The selected laboratory is not available';
  end if;

  select array_agg(btrim(requested.test_name) order by requested.position)
  into normalized_tests
  from unnest(requested_tests) with ordinality as requested(test_name, position);

  insert into public.cases (doctor_id, patient_name, patient_age, clinical_notes, urgent)
  values ((select auth.uid()), patient_name, patient_age, clinical_notes, is_urgent)
  returning * into created_case;

  insert into public.lab_requests (case_id, lab_organization_id, request_code, tests)
  values (created_case.id, lab_id, request_code, normalized_tests)
  returning * into created_request;

  insert into public.lab_request_secrets (lab_request_id, doctor_id, patient_code)
  values (created_request.id, (select auth.uid()), patient_code);

  return jsonb_build_object('case_id', created_case.id, 'request_id', created_request.id);
end;
$$;

create or replace function public.create_lab_request_for_patient(
  p_patient_id uuid,
  p_clinical_notes text,
  p_is_urgent boolean,
  p_lab_id uuid,
  p_request_code text,
  p_verification_code text,
  p_requested_tests text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  patient_profile public.doctor_patients;
  created_request jsonb;
begin
  if not public.is_active_doctor() then
    raise exception 'Doctor account is not active';
  end if;

  select dp.* into patient_profile
  from public.doctor_patients dp
  where dp.id = p_patient_id
    and dp.doctor_id = (select auth.uid());
  if not found then
    raise exception 'Patient profile is not in your registry';
  end if;

  created_request := public.create_lab_request(
    patient_profile.display_name,
    patient_profile.patient_age,
    p_clinical_notes,
    p_is_urgent,
    p_lab_id,
    p_request_code,
    p_verification_code,
    p_requested_tests
  );

  update public.cases
  set doctor_patient_id = patient_profile.id
  where id = (created_request->>'case_id')::uuid
    and doctor_id = (select auth.uid());

  if not found then
    raise exception 'Could not link the lab request to its patient profile';
  end if;

  return created_request;
end;
$$;
