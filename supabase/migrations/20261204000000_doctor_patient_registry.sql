create table public.patient_identities (
  id uuid primary key default gen_random_uuid(),
  patient_code text not null unique
    check (patient_code ~ '^RH-[0-9A-F]{16}$'),
  created_at timestamptz not null default now()
);

create table public.doctor_patients (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.profiles (id) on delete cascade,
  patient_identity_id uuid not null references public.patient_identities (id),
  display_name text not null check (length(btrim(display_name)) between 1 and 160),
  patient_age integer check (patient_age between 0 and 130),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (doctor_id, patient_identity_id),
  unique (id, doctor_id)
);

alter table public.patient_identities enable row level security;
alter table public.doctor_patients enable row level security;

grant select on public.patient_identities to authenticated;
grant select on public.doctor_patients to authenticated;

create policy "Doctors read identities in their own registry"
on public.patient_identities for select to authenticated using (
  public.is_active_doctor()
  and exists (
    select 1 from public.doctor_patients dp
    where dp.patient_identity_id = patient_identities.id
      and dp.doctor_id = (select auth.uid())
  )
);

create policy "Doctors read their own patient profiles"
on public.doctor_patients for select to authenticated using (
  public.is_active_doctor() and doctor_id = (select auth.uid())
);

create index doctor_patients_owner_updated_idx
on public.doctor_patients (doctor_id, updated_at desc);

alter table public.cases
  add column doctor_patient_id uuid;

alter table public.cases
  add constraint cases_doctor_patient_owner_fk
  foreign key (doctor_patient_id, doctor_id)
  references public.doctor_patients (id, doctor_id);

create index cases_patient_timeline_idx
on public.cases (doctor_patient_id, created_at desc)
where doctor_patient_id is not null;

grant update (doctor_patient_id) on public.cases to authenticated;

create function public.register_doctor_patient(
  p_display_name text,
  p_patient_age integer default null,
  p_patient_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  identity_id uuid;
  identity_code text;
  patient_profile public.doctor_patients;
begin
  if not public.is_active_doctor() then
    raise exception 'Doctor account is not active';
  end if;
  if nullif(btrim(p_display_name), '') is null
    or length(btrim(p_display_name)) > 160
    or (p_patient_age is not null and p_patient_age not between 0 and 130) then
    raise exception 'Patient name or age is invalid';
  end if;

  if nullif(btrim(p_patient_code), '') is null then
    loop
      identity_code := 'RH-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
      insert into public.patient_identities (patient_code)
      values (identity_code)
      on conflict (patient_code) do nothing
      returning id into identity_id;
      exit when identity_id is not null;
    end loop;
  else
    identity_code := upper(btrim(p_patient_code));
    if identity_code !~ '^RH-[0-9A-F]{16}$' then
      raise exception 'Enter a valid RoseHeal patient card ID';
    end if;
    select pi.id into identity_id
    from public.patient_identities pi
    where pi.patient_code = identity_code;
    if not found then
      raise exception 'No RoseHeal patient card matches that ID';
    end if;
  end if;

  select dp.* into patient_profile
  from public.doctor_patients dp
  where dp.doctor_id = (select auth.uid())
    and dp.patient_identity_id = identity_id;

  if not found then
    insert into public.doctor_patients (
      doctor_id, patient_identity_id, display_name, patient_age
    ) values (
      (select auth.uid()), identity_id, btrim(p_display_name), p_patient_age
    )
    returning * into patient_profile;
  end if;

  return jsonb_build_object(
    'id', patient_profile.id,
    'patient_code', identity_code,
    'display_name', patient_profile.display_name,
    'patient_age', patient_profile.patient_age
  );
end;
$$;

create function public.update_doctor_patient(
  p_patient_id uuid,
  p_display_name text,
  p_patient_age integer default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_active_doctor()
    or nullif(btrim(p_display_name), '') is null
    or length(btrim(p_display_name)) > 160
    or (p_patient_age is not null and p_patient_age not between 0 and 130) then
    raise exception 'Patient name or age is invalid';
  end if;

  update public.doctor_patients
  set display_name = btrim(p_display_name),
      patient_age = p_patient_age,
      updated_at = now()
  where id = p_patient_id
    and doctor_id = (select auth.uid());

  if not found then
    raise exception 'Patient profile is not in your registry';
  end if;
end;
$$;

create function public.create_lab_request_for_patient(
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

create function public.link_doctor_case_to_patient(
  p_case_id uuid,
  p_patient_id uuid
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not public.is_active_doctor() then
    raise exception 'Doctor account is not active';
  end if;
  if not exists (
    select 1 from public.doctor_patients dp
    where dp.id = p_patient_id and dp.doctor_id = (select auth.uid())
  ) then
    raise exception 'Patient profile is not in your registry';
  end if;

  update public.cases
  set doctor_patient_id = p_patient_id
  where id = p_case_id
    and doctor_id = (select auth.uid())
    and doctor_patient_id is null;

  if not found then
    raise exception 'Case is unavailable or already linked to a patient profile';
  end if;
end;
$$;

revoke all on function public.register_doctor_patient(text, integer, text) from public, anon;
revoke all on function public.update_doctor_patient(uuid, text, integer) from public, anon;
revoke all on function public.create_lab_request_for_patient(uuid, text, boolean, uuid, text, text, text[]) from public, anon;
revoke all on function public.link_doctor_case_to_patient(uuid, uuid) from public, anon;

grant execute on function public.register_doctor_patient(text, integer, text) to authenticated;
grant execute on function public.update_doctor_patient(uuid, text, integer) to authenticated;
grant execute on function public.create_lab_request_for_patient(uuid, text, boolean, uuid, text, text, text[]) to authenticated;
grant execute on function public.link_doctor_case_to_patient(uuid, uuid) to authenticated;
