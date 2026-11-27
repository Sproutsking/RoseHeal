create extension if not exists pgcrypto;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  role text not null check (role in ('lab', 'pharmacy')),
  active boolean not null default false,
  created_at timestamptz not null default now()
);

insert into public.organizations (slug, name, role)
values
  ('fastgate-gwarinpa', 'Fastgate Diagnostic Laboratory', 'lab'),
  ('albany-gwarinpa', 'Albany Pharmacy', 'pharmacy')
on conflict (slug) do nothing;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('doctor', 'lab', 'pharmacy')),
  organization_id uuid references public.organizations (id),
  display_name text not null default '',
  license_number text,
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'active', 'suspended')),
  security_method text check (security_method in ('password', 'authenticator', 'both')),
  security_setup_complete boolean not null default false,
  created_at timestamptz not null default now(),
  check ((role = 'doctor' and organization_id is null) or (role <> 'doctor' and organization_id is not null)),
  check ((role = 'doctor' and license_number is not null) or (role <> 'doctor' and license_number is null)),
  check (role <> 'doctor' or length(btrim(license_number)) between 1 and 100),
  check (not security_setup_complete or security_method is not null)
);

create unique index profiles_license_number_unique_idx
on public.profiles (upper(btrim(license_number)))
where license_number is not null;

create table public.cases (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.profiles (id),
  patient_name text not null,
  patient_age integer check (patient_age between 0 and 130),
  clinical_notes text not null default '',
  urgent boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.lab_requests (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null unique references public.cases (id) on delete cascade,
  lab_organization_id uuid not null references public.organizations (id),
  request_code text not null unique,
  tests text[] not null check (cardinality(tests) > 0),
  status text not null default 'sent'
    check (status in ('sent', 'verified', 'processing', 'ready')),
  created_at timestamptz not null default now()
);

create table public.lab_request_secrets (
  lab_request_id uuid primary key references public.lab_requests (id) on delete cascade,
  doctor_id uuid not null references public.profiles (id),
  patient_code text not null
);

create table public.lab_results (
  id uuid primary key default gen_random_uuid(),
  lab_request_id uuid not null references public.lab_requests (id) on delete cascade,
  test_name text not null,
  value text not null,
  created_at timestamptz not null default now(),
  unique (lab_request_id, test_name)
);

create table public.prescriptions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  pharmacy_organization_id uuid not null references public.organizations (id),
  interim boolean not null default false,
  status text not null default 'sent'
    check (status in ('sent', 'accepted', 'substitute', 'dispensed')),
  note text not null default '',
  created_at timestamptz not null default now()
);

create table public.prescription_items (
  id uuid primary key default gen_random_uuid(),
  prescription_id uuid not null references public.prescriptions (id) on delete cascade,
  drug text not null,
  instructions text not null
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  prescription_id uuid not null references public.prescriptions (id) on delete cascade,
  sender_id uuid not null references public.profiles (id),
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.cases (id) on delete cascade,
  prescription_id uuid references public.prescriptions (id) on delete cascade,
  name text not null,
  object_path text,
  shared_url text,
  content_type text,
  byte_size bigint check (byte_size is null or byte_size between 0 and 10485760),
  created_at timestamptz not null default now(),
  check ((case_id is not null)::integer + (prescription_id is not null)::integer = 1),
  check ((object_path is not null)::integer + (shared_url is not null)::integer = 1),
  check (shared_url is null or shared_url ~ '^https://')
);

create table public.lab_catalogue (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  test_name text not null,
  price_ngn integer not null default 0 check (price_ngn >= 0),
  turnaround_hours integer not null default 1 check (turnaround_hours > 0),
  active boolean not null default true,
  unique (organization_id, test_name)
);

create table public.pharmacy_stock (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  drug text not null,
  quantity integer not null default 0 check (quantity >= 0),
  unique (organization_id, drug)
);

grant select, insert on public.cases to authenticated;
grant select, insert on public.lab_requests to authenticated;
grant select, insert on public.lab_request_secrets to authenticated;
grant select on public.lab_results to authenticated;
grant select, insert on public.prescriptions to authenticated;
grant select, insert on public.prescription_items to authenticated;
grant select, insert on public.messages to authenticated;
grant select, insert on public.attachments to authenticated;
grant select, insert, update, delete on public.lab_catalogue to authenticated;
grant select, insert, update on public.pharmacy_stock to authenticated;

create index cases_doctor_id_idx on public.cases (doctor_id, created_at desc);
create index lab_requests_lab_status_idx on public.lab_requests (lab_organization_id, status);
create index prescriptions_pharmacy_status_idx on public.prescriptions (pharmacy_organization_id, status);
create index messages_prescription_time_idx on public.messages (prescription_id, created_at);

create function public.current_role()
returns text language sql stable security definer set search_path = ''
as $$ select role from public.profiles where id = (select auth.uid()) $$;

create function public.current_organization_id()
returns uuid language sql stable security definer set search_path = ''
as $$ select organization_id from public.profiles where id = (select auth.uid()) $$;

create function public.is_active_doctor()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (
  select 1 from public.profiles
  where id = (select auth.uid()) and role = 'doctor'
    and verification_status = 'active' and security_setup_complete
    and (security_method not in ('authenticator', 'both') or (select auth.jwt()->>'aal') = 'aal2')
) $$;

create function public.has_active_role(required_role text)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (
  select 1 from public.profiles p
  join public.organizations o on o.id = p.organization_id and o.active
  where p.id = (select auth.uid()) and p.role = required_role
    and p.verification_status = 'active' and p.security_setup_complete
    and (p.security_method not in ('authenticator', 'both') or (select auth.jwt()->>'aal') = 'aal2')
) $$;

create function public.can_access_case(target_case_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.is_active_doctor() and exists (
    select 1 from public.cases c where c.id = target_case_id and c.doctor_id = (select auth.uid())
  )
  or public.has_active_role('lab') and exists (
    select 1 from public.lab_requests lr
    where lr.case_id = target_case_id and lr.lab_organization_id = public.current_organization_id()
      and lr.status <> 'sent'
  )
$$;

create function public.complete_security_setup(p_method text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  password_hash text;
  setup_complete boolean;
  saved_method text;
begin
  if p_method not in ('password', 'authenticator', 'both') then
    raise exception 'Choose a supported security method';
  end if;

  select security_setup_complete, security_method
  into setup_complete, saved_method
  from public.profiles
  where id = (select auth.uid())
    and verification_status <> 'suspended';
  if not found then
    raise exception 'Account is unavailable for security setup';
  end if;
  if setup_complete then
    if saved_method = p_method then
      return;
    end if;
    raise exception 'Security settings have already been completed';
  end if;

  if p_method in ('password', 'both') then
    select encrypted_password into password_hash
    from auth.users
    where id = (select auth.uid());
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
  where id = (select auth.uid())
    and verification_status <> 'suspended';
  if not found then
    raise exception 'Account is unavailable for security setup';
  end if;
end;
$$;

alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.cases enable row level security;
alter table public.lab_requests enable row level security;
alter table public.lab_request_secrets enable row level security;
alter table public.lab_results enable row level security;
alter table public.prescriptions enable row level security;
alter table public.prescription_items enable row level security;
alter table public.messages enable row level security;
alter table public.attachments enable row level security;
alter table public.lab_catalogue enable row level security;
alter table public.pharmacy_stock enable row level security;

create policy "Only the ordering doctor may read the patient code"
on public.lab_request_secrets for select to authenticated using (
  public.is_active_doctor() and doctor_id = (select auth.uid())
);
create policy "Doctors create their own patient codes"
on public.lab_request_secrets for insert to authenticated with check (
  public.is_active_doctor() and doctor_id = (select auth.uid())
  and exists (
    select 1 from public.lab_requests lr join public.cases c on c.id = lr.case_id
    where lr.id = lab_request_id and c.doctor_id = (select auth.uid())
  )
);

grant select on public.organizations to authenticated;
grant select on public.profiles to authenticated;
grant insert (id, role, display_name, license_number) on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

create policy "Profiles are visible to their owner"
on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "Doctors may create pending profiles only"
on public.profiles for insert to authenticated
with check (
  id = (select auth.uid()) and role = 'doctor'
  and verification_status = 'pending' and organization_id is null
  and license_number is not null
);
create policy "Users may update their own allowed profile fields"
on public.profiles for update to authenticated using (id = (select auth.uid()))
with check (id = (select auth.uid()));
create policy "Users may see active partners or their organization"
on public.organizations for select to authenticated
using (
  active or id = public.current_organization_id()
  or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'doctor')
);

create policy "Case participants may read cases"
on public.cases for select to authenticated using (public.can_access_case(id));
create policy "Active doctors create their cases"
on public.cases for insert to authenticated with check (
  public.is_active_doctor() and doctor_id = (select auth.uid())
);
create policy "Doctors may update their own cases"
on public.cases for update to authenticated using (
  public.is_active_doctor() and doctor_id = (select auth.uid())
) with check (public.is_active_doctor() and doctor_id = (select auth.uid()));

create policy "Assigned doctors and labs may read requests"
on public.lab_requests for select to authenticated using (public.can_access_case(case_id));
create policy "Active doctors create lab requests for active labs"
on public.lab_requests for insert to authenticated with check (
  public.is_active_doctor()
  and exists (select 1 from public.cases c where c.id = case_id and c.doctor_id = (select auth.uid()))
  and exists (select 1 from public.organizations o where o.id = lab_organization_id and o.role = 'lab' and o.active)
);
create policy "Assigned labs update request workflow"
on public.lab_requests for update to authenticated using (
  public.has_active_role('lab') and lab_organization_id = public.current_organization_id()
) with check (
  public.has_active_role('lab') and lab_organization_id = public.current_organization_id()
);

create policy "Case participants read lab results"
on public.lab_results for select to authenticated using (
  exists (select 1 from public.lab_requests lr where lr.id = lab_request_id and public.can_access_case(lr.case_id))
);
create policy "Assigned labs manage results"
on public.lab_results for all to authenticated using (
  public.has_active_role('lab') and exists (
    select 1 from public.lab_requests lr where lr.id = lab_request_id
      and lr.lab_organization_id = public.current_organization_id()
  )
) with check (
  public.has_active_role('lab') and exists (
    select 1 from public.lab_requests lr where lr.id = lab_request_id
      and lr.lab_organization_id = public.current_organization_id()
  )
);

create policy "Case participants read prescriptions"
on public.prescriptions for select to authenticated using (
  (public.is_active_doctor() and exists (
    select 1 from public.cases c where c.id = case_id and c.doctor_id = (select auth.uid())
  ))
  or (public.has_active_role('pharmacy') and pharmacy_organization_id = public.current_organization_id())
);
create policy "Active doctors create prescriptions for active pharmacies"
on public.prescriptions for insert to authenticated with check (
  public.is_active_doctor()
  and exists (select 1 from public.cases c where c.id = case_id and c.doctor_id = (select auth.uid()))
  and exists (select 1 from public.organizations o where o.id = pharmacy_organization_id and o.role = 'pharmacy' and o.active)
);
create policy "Assigned pharmacies update prescription workflow"
on public.prescriptions for update to authenticated using (
  public.has_active_role('pharmacy') and pharmacy_organization_id = public.current_organization_id()
) with check (
  public.has_active_role('pharmacy') and pharmacy_organization_id = public.current_organization_id()
);

create policy "Case participants read prescription items"
on public.prescription_items for select to authenticated using (
  exists (select 1 from public.prescriptions rx where rx.id = prescription_id and (
    (public.is_active_doctor() and exists (
      select 1 from public.cases c where c.id = rx.case_id and c.doctor_id = (select auth.uid())
    ))
    or (public.has_active_role('pharmacy') and rx.pharmacy_organization_id = public.current_organization_id())
  ))
);
create policy "Doctors create prescription items"
on public.prescription_items for insert to authenticated with check (
  public.is_active_doctor() and exists (
    select 1 from public.prescriptions rx join public.cases c on c.id = rx.case_id
    where rx.id = prescription_id and c.doctor_id = (select auth.uid())
  )
);

create policy "Prescription participants read messages"
on public.messages for select to authenticated using (
  exists (select 1 from public.prescriptions rx where rx.id = prescription_id and (
    (public.is_active_doctor() and exists (
      select 1 from public.cases c where c.id = rx.case_id and c.doctor_id = (select auth.uid())
    ))
    or (public.has_active_role('pharmacy') and rx.pharmacy_organization_id = public.current_organization_id())
  ))
);
create policy "Participants send messages as themselves"
on public.messages for insert to authenticated with check (
  sender_id = (select auth.uid()) and exists (
    select 1 from public.prescriptions rx
    where rx.id = prescription_id and (
      (public.is_active_doctor() and exists (
        select 1 from public.cases c where c.id = rx.case_id and c.doctor_id = (select auth.uid())
      ))
      or (public.has_active_role('pharmacy') and rx.pharmacy_organization_id = public.current_organization_id())
    )
  )
);

create policy "Case participants read attachment metadata"
on public.attachments for select to authenticated using (
  (case_id is not null and public.can_access_case(case_id))
  or (prescription_id is not null and exists (
    select 1 from public.prescriptions rx
    where rx.id = prescription_id and (
      (public.is_active_doctor() and exists (
        select 1 from public.cases c where c.id = rx.case_id and c.doctor_id = (select auth.uid())
      ))
      or (public.has_active_role('pharmacy') and rx.pharmacy_organization_id = public.current_organization_id())
    )
  ))
);
create policy "Doctors attach files to their cases"
on public.attachments for insert to authenticated with check (
  public.is_active_doctor()
  and (
    (case_id is not null and exists (select 1 from public.cases c where c.id = case_id and c.doctor_id = (select auth.uid())))
    or (prescription_id is not null and exists (
      select 1 from public.prescriptions rx join public.cases c on c.id = rx.case_id
      where rx.id = prescription_id and c.doctor_id = (select auth.uid())
    ))
  )
);

create policy "Active labs read their catalogue"
on public.lab_catalogue for select to authenticated using (
  organization_id = public.current_organization_id() and public.has_active_role('lab')
);
create policy "Active labs manage their catalogue"
on public.lab_catalogue for all to authenticated using (
  organization_id = public.current_organization_id() and public.has_active_role('lab')
) with check (
  organization_id = public.current_organization_id() and public.has_active_role('lab')
);
create policy "Active doctors and assigned labs read the lab catalogue"
on public.lab_catalogue for select to authenticated using (
  active and public.is_active_doctor()
  and exists (
    select 1 from public.organizations o
    where o.id = organization_id and o.active and o.role = 'lab'
  )
);

create policy "Active pharmacies manage their stock"
on public.pharmacy_stock for all to authenticated using (
  organization_id = public.current_organization_id() and public.has_active_role('pharmacy')
) with check (
  organization_id = public.current_organization_id() and public.has_active_role('pharmacy')
);

create function public.create_lab_request(
  patient_name text,
  patient_age integer,
  clinical_notes text,
  is_urgent boolean,
  lab_id uuid,
  request_code text,
  patient_code text,
  requested_tests text[]
)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  created_case public.cases;
  created_request public.lab_requests;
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
    )
    or cardinality(requested_tests) <> (
      select count(distinct requested.test_name)
      from unnest(requested_tests) as requested(test_name)
    ) then
    raise exception 'Lab request details are invalid';
  end if;
  if exists (
    select 1 from unnest(requested_tests) as requested(test_name)
    where not exists (
      select 1 from public.lab_catalogue catalogue
      where catalogue.organization_id = lab_id
        and catalogue.test_name = requested.test_name
        and catalogue.active
    )
  ) then
    raise exception 'One or more requested tests are not offered by this lab';
  end if;

  insert into public.cases (doctor_id, patient_name, patient_age, clinical_notes, urgent)
  values ((select auth.uid()), patient_name, patient_age, clinical_notes, is_urgent)
  returning * into created_case;

  insert into public.lab_requests (case_id, lab_organization_id, request_code, tests)
  values (created_case.id, lab_id, request_code, requested_tests)
  returning * into created_request;

  insert into public.lab_request_secrets (lab_request_id, doctor_id, patient_code)
  values (created_request.id, (select auth.uid()), patient_code);

  return jsonb_build_object('case_id', created_case.id, 'request_id', created_request.id);
end;
$$;

create function public.verify_lab_request(request_code text, patient_code text)
returns void language plpgsql security definer set search_path = ''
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
    and lr.status = 'sent';

  if not found then
    raise exception 'Codes do not match or request is no longer awaiting verification';
  end if;
end;
$$;

create function public.create_prescription(
  p_case_id uuid,
  p_pharmacy_id uuid,
  p_interim boolean,
  p_items jsonb
)
returns uuid language plpgsql set search_path = ''
as $$
declare
  created_prescription public.prescriptions;
begin
  if not public.is_active_doctor()
    or not exists (select 1 from public.cases c where c.id = p_case_id and c.doctor_id = (select auth.uid()))
    or not exists (
      select 1 from public.organizations o
      where o.id = p_pharmacy_id and o.role = 'pharmacy' and o.active
    )
    or p_items is null
    or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Prescription details are invalid or the account is not authorized';
  end if;
  if jsonb_array_length(p_items) = 0 or exists (
    select 1 from jsonb_array_elements(p_items) as items(item)
    where coalesce(jsonb_typeof(item->'drug'), '') <> 'string'
      or coalesce(jsonb_typeof(item->'instructions'), '') <> 'string'
      or nullif(trim(item->>'drug'), '') is null
      or nullif(trim(item->>'instructions'), '') is null
  ) then
    raise exception 'Prescription must contain complete medicines and instructions';
  end if;

  insert into public.prescriptions (case_id, pharmacy_organization_id, interim)
  values (p_case_id, p_pharmacy_id, p_interim)
  returning * into created_prescription;

  insert into public.prescription_items (prescription_id, drug, instructions)
  select created_prescription.id, item->>'drug', item->>'instructions'
  from jsonb_array_elements(p_items) as items(item);

  return created_prescription.id;
end;
$$;

create function public.advance_lab_request(p_request_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.has_active_role('lab') then
    raise exception 'Lab account is not active';
  end if;

  update public.lab_requests
  set status = 'processing'
  where id = p_request_id
    and lab_organization_id = public.current_organization_id()
    and status = 'verified';

  if not found then
    raise exception 'Request is not ready to be processed';
  end if;
end;
$$;

create function public.release_lab_results(request_id uuid, result_rows jsonb)
returns void language plpgsql security definer set search_path = ''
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
    and lab_organization_id = public.current_organization_id()
    and status = 'processing'
  for update;

  if not found then
    raise exception 'Request is not in this lab''s processing queue';
  end if;
  if result_rows is null or jsonb_typeof(result_rows) <> 'array'
    or jsonb_array_length(result_rows) <> cardinality(target_request.tests)
    or exists (
      select 1 from jsonb_array_elements(result_rows) as items(entry)
      where nullif(trim(entry->>'value'), '') is null
        or not ((entry->>'test_name') = any(target_request.tests))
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

create function public.update_prescription_status(
  p_prescription_id uuid,
  p_status text,
  p_note text default ''
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  current_status text;
begin
  if not public.has_active_role('pharmacy') then
    raise exception 'Pharmacy account is not active';
  end if;

  select status into current_status
  from public.prescriptions
  where id = p_prescription_id
    and pharmacy_organization_id = public.current_organization_id()
  for update;
  if not found then
    raise exception 'Prescription is not assigned to this pharmacy';
  end if;

  if (p_status = 'substitute' and current_status = 'sent' and length(trim(p_note)) > 0)
    or (p_status = 'accepted' and current_status = 'sent')
    or (p_status = 'dispensed' and current_status = 'accepted') then
    update public.prescriptions
    set status = p_status,
        note = case when p_status = 'substitute' then trim(p_note) else note end
    where id = p_prescription_id;
    if p_status = 'substitute' then
      insert into public.messages (prescription_id, sender_id, body)
      values (p_prescription_id, (select auth.uid()), 'Proposed substitute: ' || trim(p_note));
    end if;
  else
    raise exception 'Prescription status transition is not allowed';
  end if;
end;
$$;

create function public.approve_prescription_substitute(p_prescription_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_active_doctor() then
    raise exception 'Doctor account is not active';
  end if;

  update public.prescriptions rx
  set status = 'accepted'
  from public.cases c
  where rx.id = p_prescription_id
    and rx.case_id = c.id
    and c.doctor_id = (select auth.uid())
    and rx.status = 'substitute';

  if not found then
    raise exception 'No proposed substitute is awaiting approval';
  end if;
end;
$$;

create function public.adjust_pharmacy_stock(drug_name text, quantity_delta integer)
returns void language plpgsql set search_path = ''
as $$
begin
  if not public.has_active_role('pharmacy') then
    raise exception 'Pharmacy account is not active';
  end if;

  update public.pharmacy_stock
  set quantity = greatest(0, quantity + quantity_delta)
  where organization_id = public.current_organization_id()
    and drug = drug_name;

  if not found then
    raise exception 'Drug is not in this pharmacy''s stock';
  end if;
end;
$$;

revoke execute on function public.current_role() from public, anon;
revoke execute on function public.current_organization_id() from public, anon;
revoke execute on function public.is_active_doctor() from public, anon;
revoke execute on function public.has_active_role(text) from public, anon;
revoke execute on function public.can_access_case(uuid) from public, anon;
revoke execute on function public.complete_security_setup(text) from public, anon;
revoke execute on function public.create_lab_request(text, integer, text, boolean, uuid, text, text, text[]) from public, anon;
revoke execute on function public.verify_lab_request(text, text) from public, anon;
revoke execute on function public.create_prescription(uuid, uuid, boolean, jsonb) from public, anon;
revoke execute on function public.advance_lab_request(uuid) from public, anon;
revoke execute on function public.release_lab_results(uuid, jsonb) from public, anon;
revoke execute on function public.update_prescription_status(uuid, text, text) from public, anon;
revoke execute on function public.approve_prescription_substitute(uuid) from public, anon;
revoke execute on function public.adjust_pharmacy_stock(text, integer) from public, anon;
grant execute on function public.current_role() to authenticated;
grant execute on function public.current_organization_id() to authenticated;
grant execute on function public.is_active_doctor() to authenticated;
grant execute on function public.has_active_role(text) to authenticated;
grant execute on function public.can_access_case(uuid) to authenticated;
grant execute on function public.complete_security_setup(text) to authenticated;
grant execute on function public.create_lab_request(text, integer, text, boolean, uuid, text, text, text[]) to authenticated;
grant execute on function public.verify_lab_request(text, text) to authenticated;
grant execute on function public.create_prescription(uuid, uuid, boolean, jsonb) to authenticated;
grant execute on function public.advance_lab_request(uuid) to authenticated;
grant execute on function public.release_lab_results(uuid, jsonb) to authenticated;
grant execute on function public.update_prescription_status(uuid, text, text) to authenticated;
grant execute on function public.approve_prescription_substitute(uuid) to authenticated;
grant execute on function public.adjust_pharmacy_stock(text, integer) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('care-files', 'care-files', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 10485760;

create policy "Doctors upload files to their own cases"
on storage.objects for insert to authenticated with check (
  bucket_id = 'care-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.is_active_doctor()
  and exists (
    select 1 from public.cases c
    where c.id::text = (storage.foldername(name))[2]
      and c.doctor_id = (select auth.uid())
  )
);
create policy "Case participants read attached files"
on storage.objects for select to authenticated using (
  bucket_id = 'care-files'
  and exists (
    select 1 from public.attachments a
    where a.object_path = name
      and (
        (a.case_id is not null and public.can_access_case(a.case_id))
        or (a.prescription_id is not null and exists (
          select 1 from public.prescriptions rx
          where rx.id = a.prescription_id and (
            (public.is_active_doctor() and exists (
              select 1 from public.cases c where c.id = rx.case_id and c.doctor_id = (select auth.uid())
            ))
            or (public.has_active_role('pharmacy') and rx.pharmacy_organization_id = public.current_organization_id())
          )
        ))
      )
  )
);

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    execute 'create publication supabase_realtime';
  end if;
end;
$$;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'cases', 'lab_requests', 'lab_results', 'prescriptions',
    'prescription_items', 'messages', 'attachments', 'lab_catalogue',
    'pharmacy_stock'
  ] loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = table_name
    ) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end;
$$;

create function public.pharmacy_workspace()
returns table (
  prescription_id uuid,
  case_id uuid,
  patient_name text,
  interim boolean,
  status text,
  note text,
  created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select rx.id, rx.case_id, c.patient_name, rx.interim, rx.status, rx.note, rx.created_at
  from public.prescriptions rx
  join public.cases c on c.id = rx.case_id
  where public.has_active_role('pharmacy')
    and rx.pharmacy_organization_id = public.current_organization_id()
  order by rx.created_at desc
$$;

revoke execute on function public.pharmacy_workspace() from public, anon;
grant execute on function public.pharmacy_workspace() to authenticated;
