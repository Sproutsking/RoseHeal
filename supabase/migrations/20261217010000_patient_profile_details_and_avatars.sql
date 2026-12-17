alter table public.doctor_patients
  add column location text,
  add column avatar_style text not null default 'initials',
  add column avatar_path text;

alter table public.doctor_patients
  add constraint doctor_patients_location_length
    check (location is null or length(btrim(location)) between 1 and 160),
  add constraint doctor_patients_avatar_style
    check (avatar_style in ('initials', 'male', 'female')),
  add constraint doctor_patients_avatar_path_owner
    check (avatar_path is null or avatar_path like doctor_id::text || '/' || id::text || '/%');

create function public.register_doctor_patient_profile(
  p_display_name text,
  p_patient_age integer default null,
  p_patient_code text default null,
  p_location text default null,
  p_avatar_style text default 'initials'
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
    or (p_patient_age is not null and p_patient_age not between 0 and 130)
    or (nullif(btrim(p_location), '') is not null and length(btrim(p_location)) > 160)
    or p_avatar_style is null
    or p_avatar_style not in ('initials', 'male', 'female') then
    raise exception 'Patient profile details are invalid';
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
      doctor_id, patient_identity_id, display_name, patient_age, location, avatar_style
    ) values (
      (select auth.uid()),
      identity_id,
      btrim(p_display_name),
      p_patient_age,
      nullif(btrim(p_location), ''),
      p_avatar_style
    )
    returning * into patient_profile;
  end if;

  return jsonb_build_object(
    'id', patient_profile.id,
    'patient_code', identity_code,
    'display_name', patient_profile.display_name,
    'patient_age', patient_profile.patient_age,
    'location', patient_profile.location,
    'avatar_style', patient_profile.avatar_style,
    'avatar_path', patient_profile.avatar_path
  );
end;
$$;

create function public.update_doctor_patient_profile(
  p_patient_id uuid,
  p_display_name text,
  p_patient_age integer,
  p_location text,
  p_avatar_style text,
  p_avatar_path text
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
    or (p_patient_age is not null and p_patient_age not between 0 and 130)
    or (nullif(btrim(p_location), '') is not null and length(btrim(p_location)) > 160)
    or p_avatar_style is null
    or p_avatar_style not in ('initials', 'male', 'female') then
    raise exception 'Patient profile details are invalid';
  end if;

  if p_avatar_path is not null and (
    p_avatar_path not like (select auth.uid())::text || '/' || p_patient_id::text || '/%'
    or not exists (
      select 1 from storage.objects so
      where so.bucket_id = 'patient-avatars'
        and so.name = p_avatar_path
    )
  ) then
    raise exception 'The selected patient photo is invalid';
  end if;

  update public.doctor_patients
  set display_name = btrim(p_display_name),
      patient_age = p_patient_age,
      location = nullif(btrim(p_location), ''),
      avatar_style = p_avatar_style,
      avatar_path = p_avatar_path,
      updated_at = now()
  where id = p_patient_id
    and doctor_id = (select auth.uid());

  if not found then
    raise exception 'Patient profile is not in your registry';
  end if;
end;
$$;

revoke all on function public.register_doctor_patient_profile(text, integer, text, text, text) from public, anon;
revoke all on function public.update_doctor_patient_profile(uuid, text, integer, text, text, text) from public, anon;
grant execute on function public.register_doctor_patient_profile(text, integer, text, text, text) to authenticated;
grant execute on function public.update_doctor_patient_profile(uuid, text, integer, text, text, text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('patient-avatars', 'patient-avatars', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "Doctors upload their own patient avatars"
on storage.objects for insert to authenticated with check (
  bucket_id = 'patient-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.is_active_doctor()
  and exists (
    select 1 from public.doctor_patients dp
    where dp.id::text = (storage.foldername(name))[2]
      and dp.doctor_id = (select auth.uid())
  )
);

create policy "Doctors read their own patient avatars"
on storage.objects for select to authenticated using (
  bucket_id = 'patient-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.is_active_doctor()
  and exists (
    select 1 from public.doctor_patients dp
    where dp.id::text = (storage.foldername(name))[2]
      and dp.doctor_id = (select auth.uid())
  )
);

create policy "Doctors update their own patient avatars"
on storage.objects for update to authenticated
using (
  bucket_id = 'patient-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.is_active_doctor()
  and exists (
    select 1 from public.doctor_patients dp
    where dp.id::text = (storage.foldername(name))[2]
      and dp.doctor_id = (select auth.uid())
  )
)
with check (
  bucket_id = 'patient-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.is_active_doctor()
  and exists (
    select 1 from public.doctor_patients dp
    where dp.id::text = (storage.foldername(name))[2]
      and dp.doctor_id = (select auth.uid())
  )
);

create policy "Doctors delete their own patient avatars"
on storage.objects for delete to authenticated using (
  bucket_id = 'patient-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.is_active_doctor()
  and exists (
    select 1 from public.doctor_patients dp
    where dp.id::text = (storage.foldername(name))[2]
      and dp.doctor_id = (select auth.uid())
  )
);
