do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.profiles'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%license_number%'
  loop
    execute format('alter table public.profiles drop constraint %I', constraint_name);
  end loop;
end;
$$;

alter table public.profiles
add constraint profiles_doctor_license_number_check
check (
  (role = 'doctor' and (
    license_number is null
    or length(btrim(license_number)) between 1 and 100
  ))
  or (role <> 'doctor' and license_number is null)
);

create function public.register_doctor_without_verification()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  application_email text;
  doctor_name text;
  existing_role text;
  existing_status text;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in before registering as a doctor';
  end if;

  select u.email,
    coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', u.email)
  into application_email, doctor_name
  from auth.users u
  where u.id = (select auth.uid())
    and u.email_confirmed_at is not null;

  if not found then
    raise exception 'Verify your email before registering as a doctor';
  end if;

  select role, verification_status
  into existing_role, existing_status
  from public.profiles
  where id = (select auth.uid());

  if found then
    if existing_role <> 'doctor' then
      raise exception 'This account already has a different profile';
    end if;
    if existing_status = 'pending' then
      update public.profiles
      set verification_status = 'active'
      where id = (select auth.uid())
        and role = 'doctor'
        and verification_status = 'pending';
    end if;
    return;
  end if;

  insert into public.profiles (id, role, display_name, contact_email, verification_status)
  values (
    (select auth.uid()),
    'doctor',
    doctor_name,
    application_email,
    'active'
  );
end;
$$;

revoke all on function public.register_doctor_without_verification() from public, anon;
grant execute on function public.register_doctor_without_verification() to authenticated;
