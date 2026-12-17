alter table public.portal_memberships
  drop constraint if exists portal_memberships_check,
  add constraint portal_memberships_doctor_license_check
  check (
    (
      role = 'doctor'
      and organization_id is null
      and (
        (license_number is null and verification_status in ('pending', 'suspended'))
        or (
          license_number is not null
          and length(btrim(license_number)) between 1 and 100
        )
      )
    )
    or (
      role <> 'doctor'
      and organization_id is not null
      and license_number is null
    )
  );

create or replace function public.register_doctor(
  p_license_number text,
  p_referral_code uuid default null
)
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
  existing_license text;
  existing_status text;
  existing_referrer uuid;
  has_existing_membership boolean;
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

  select m.license_number, m.verification_status, m.referred_by
  into existing_license, existing_status, existing_referrer
  from public.portal_memberships m
  where m.user_id = (select auth.uid())
    and m.role = 'doctor'
  for update;
  has_existing_membership := found;
  if has_existing_membership and (
    existing_status <> 'pending'
    or existing_license is not null
  ) then
    raise exception 'A doctor application already exists for this account';
  end if;

  if has_existing_membership then
    referring_doctor := existing_referrer;
  elsif p_referral_code is not null then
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
  from public.profiles
  where id = (select auth.uid())
  for update;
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

  if has_existing_membership then
    update public.portal_memberships
    set display_name = coalesce(nullif(current_display_name, ''), doctor_name),
        license_number = upper(btrim(p_license_number)),
        updated_at = now()
    where user_id = (select auth.uid())
      and role = 'doctor';
  else
    insert into public.portal_memberships (
      user_id, role, display_name, license_number, verification_status, referred_by
    )
    values (
      (select auth.uid()), 'doctor', coalesce(nullif(current_display_name, ''), doctor_name),
      upper(btrim(p_license_number)), 'pending', referring_doctor
    );
  end if;
end;
$$;

create function public.register_doctor_skip_license(p_referral_code uuid default null)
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
    raise exception 'Sign in to the doctor portal before continuing';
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
    raise exception 'Verify your email before continuing';
  end if;

  if exists (
    select 1 from public.portal_memberships m
    where m.user_id = (select auth.uid())
      and m.role = 'doctor'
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
  from public.profiles
  where id = (select auth.uid())
  for update;
  if found then
    update public.profiles
    set role = 'doctor',
        organization_id = null,
        license_number = null,
        contact_email = application_email,
        verification_status = 'pending',
        display_name = coalesce(nullif(current_display_name, ''), doctor_name)
    where id = (select auth.uid());
  else
    insert into public.profiles (
      id, role, display_name, license_number, contact_email, verification_status
    )
    values (
      (select auth.uid()), 'doctor', doctor_name, null, application_email, 'pending'
    );
  end if;

  insert into public.portal_memberships (
    user_id, role, display_name, license_number, verification_status, referred_by
  )
  values (
    (select auth.uid()), 'doctor', coalesce(nullif(current_display_name, ''), doctor_name),
    null, 'pending', referring_doctor
  );
end;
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
  if submitted_license is null or length(btrim(submitted_license)) not between 1 and 100 then
    raise exception 'The doctor must submit a professional registration number before approval';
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
  perform public.write_admin_audit('doctor_approved', p_doctor_id, '{}'::jsonb);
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
    and new.role = 'doctor'
    and new.license_number is not null
    and length(btrim(new.license_number)) between 1 and 100 then
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (
      new.id,
      'doctor_verified',
      'Doctor verification completed',
      'Your doctor application has been approved. Your workspace is now available.',
      '/doctors'
    );
  end if;
  return new;
end;
$$;

revoke all on function public.register_doctor(text, uuid) from public, anon;
revoke all on function public.register_doctor_skip_license(uuid) from public, anon;
grant execute on function public.register_doctor(text, uuid) to authenticated;
grant execute on function public.register_doctor_skip_license(uuid) to authenticated;
