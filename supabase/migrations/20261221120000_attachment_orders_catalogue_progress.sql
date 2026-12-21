alter table public.pharmacy_stock
  drop constraint if exists pharmacy_stock_organization_id_drug_key,
  add constraint pharmacy_stock_organization_drug_strength_key
    unique (organization_id, drug, strength);

alter table public.lab_requests
  drop constraint if exists lab_requests_tests_check;

alter table public.prescriptions
  drop constraint if exists prescriptions_status_check,
  add constraint prescriptions_status_check
    check (status in ('sent', 'accepted', 'processing', 'substitute', 'rejected', 'dispensed'));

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
    or (
      cardinality(requested_tests) = 0
      and nullif(btrim(clinical_notes), '') is null
    )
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

  select coalesce(array_agg(btrim(requested.test_name) order by requested.position), '{}'::text[])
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

create or replace function public.release_lab_results(request_id uuid, result_rows jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_request public.lab_requests;
begin
  if not public.has_active_role('lab') then
    raise exception 'Lab account is not active';
  end if;

  select * into target_request
  from public.lab_requests lr
  where lr.id = release_lab_results.request_id
    and lr.lab_organization_id = public.current_organization_id()
    and lr.status = 'processing'
  for update;

  if not found then
    raise exception 'Request is not in this lab''s processing queue';
  end if;
  if result_rows is null or jsonb_typeof(result_rows) <> 'array' then
    raise exception 'Results must be submitted as a list';
  end if;
  if jsonb_array_length(result_rows) = 0
    or exists (
      select 1 from jsonb_array_elements(result_rows) as items(entry)
      where nullif(btrim(entry->>'test_name'), '') is null
        or length(btrim(entry->>'test_name')) > 120
        or nullif(btrim(entry->>'value'), '') is null
    )
    or exists (
      select lower(btrim(entry->>'test_name'))
      from jsonb_array_elements(result_rows) as items(entry)
      group by lower(btrim(entry->>'test_name'))
      having count(*) > 1
    )
    or (
      cardinality(target_request.tests) > 0
      and (
        jsonb_array_length(result_rows) <> cardinality(target_request.tests)
        or exists (
          select 1 from jsonb_array_elements(result_rows) as items(entry)
          where not ((entry->>'test_name') = any(target_request.tests))
        )
        or exists (
          select 1 from unnest(target_request.tests) as requested(test_name)
          where not exists (
            select 1 from jsonb_array_elements(result_rows) as items(entry)
            where entry->>'test_name' = requested.test_name
          )
        )
      )
    ) then
    raise exception 'Enter one result for every requested test before releasing';
  end if;

  insert into public.lab_results (lab_request_id, test_name, value)
  select release_lab_results.request_id, entry->>'test_name', entry->>'value'
  from jsonb_array_elements(result_rows) as items(entry);

  update public.lab_requests
  set status = 'ready'
  where id = release_lab_results.request_id;
end;
$$;

create or replace function public.create_patient_prescription(
  p_patient_id uuid,
  p_case_id uuid,
  p_pharmacy_id uuid,
  p_interim boolean,
  p_items jsonb
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  created_prescription public.prescriptions;
begin
  if not public.is_active_doctor()
    or not exists (
      select 1 from public.doctor_patients dp
      where dp.id = p_patient_id and dp.doctor_id = (select auth.uid())
    )
    or (
      p_case_id is not null and not exists (
        select 1 from public.cases c
        where c.id = p_case_id
          and c.doctor_id = (select auth.uid())
          and c.doctor_patient_id = p_patient_id
      )
    )
    or not exists (
      select 1 from public.organizations o
      where o.id = p_pharmacy_id and o.role = 'pharmacy' and o.active
    )
    or p_interim is null
    or p_items is null
    or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Prescription details are invalid or the account is not authorized';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as items(item)
    where coalesce(jsonb_typeof(item->'drug'), '') <> 'string'
      or coalesce(jsonb_typeof(item->'instructions'), '') <> 'string'
      or nullif(trim(item->>'drug'), '') is null
      or nullif(trim(item->>'instructions'), '') is null
  ) then
    raise exception 'Prescription must contain complete medicines and instructions';
  end if;

  insert into public.prescriptions (
    case_id, doctor_id, doctor_patient_id, pharmacy_organization_id, interim
  ) values (
    p_case_id,
    (select auth.uid()),
    p_patient_id,
    p_pharmacy_id,
    p_interim
  )
  returning * into created_prescription;

  insert into public.prescription_items (prescription_id, drug, instructions)
  select created_prescription.id, item->>'drug', item->>'instructions'
  from jsonb_array_elements(p_items) as items(item);

  return created_prescription.id;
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

  select status into current_status
  from public.prescriptions
  where id = p_prescription_id
    and pharmacy_organization_id = public.current_organization_id()
  for update;
  if not found then
    raise exception 'Prescription is not assigned to this pharmacy';
  end if;

  if (p_status = 'substitute' and current_status = 'sent' and length(btrim(p_note)) > 0)
    or (p_status = 'accepted' and current_status = 'sent')
    or (p_status = 'rejected' and current_status = 'sent')
    or (p_status = 'processing' and current_status = 'accepted')
    or (p_status = 'dispensed' and current_status in ('accepted', 'processing')) then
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
    raise exception 'Prescription status transition is not allowed';
  end if;
end;
$$;

create function public.adjust_pharmacy_stock_item(p_stock_id uuid, quantity_delta integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_active_role('pharmacy') then
    raise exception 'Pharmacy account is not active';
  end if;
  if quantity_delta not in (-1, 1) then
    raise exception 'Stock can only be adjusted by one unit at a time';
  end if;

  update public.pharmacy_stock
  set quantity = greatest(0, quantity + quantity_delta)
  where id = p_stock_id
    and organization_id = public.current_organization_id();
  if not found then
    raise exception 'Medicine strength is not in this pharmacy''s stock';
  end if;
end;
$$;

create or replace function public.create_doctor_verified_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.verification_status = 'pending'
    and new.verification_status = 'active'
    and new.role = 'doctor' then
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (
      new.id,
      'doctor_verified',
      'Credential review recorded',
      'Your optional credential review is complete. Your workspace access was already available and is unchanged.',
      '/doctors'
    );
  end if;
  return new;
end;
$$;

revoke all on function public.adjust_pharmacy_stock_item(uuid, integer) from public, anon;
grant execute on function public.adjust_pharmacy_stock_item(uuid, integer) to authenticated;
