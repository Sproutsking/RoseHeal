alter table public.profiles
  add column if not exists contact_email text;

update public.profiles p
set contact_email = u.email
from auth.users u
where p.id = u.id
  and p.role = 'doctor'
  and p.contact_email is null;

revoke insert (id, role, display_name, license_number) on public.profiles from authenticated;
revoke insert (contact_email) on public.profiles from authenticated;

drop policy if exists "Doctors may create pending profiles only" on public.profiles;
create policy "Doctors may create pending profiles only"
on public.profiles for insert to authenticated
with check (
  id = (select auth.uid())
  and role = 'doctor'
  and verification_status = 'pending'
  and organization_id is null
  and license_number is not null
  and contact_email is not null
  and lower(contact_email) = lower((select auth.jwt()->>'email'))
);

create policy "Admins may review pending doctor profiles"
on public.profiles for select to authenticated
using (
  role = 'doctor'
  and verification_status = 'pending'
  and (select auth.jwt()->'app_metadata'->>'carelink_role') = 'admin'
);

create function public.register_doctor(p_license_number text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  application_email text;
  doctor_name text;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in before submitting a doctor application';
  end if;

  select u.email,
    coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', u.email)
  into application_email, doctor_name
  from auth.users u
  where u.id = (select auth.uid())
    and u.email_confirmed_at is not null;

  if not found then
    raise exception 'Verify your email before submitting a doctor application';
  end if;

  insert into public.profiles (id, role, display_name, license_number, contact_email, verification_status)
  values (
    (select auth.uid()),
    'doctor',
    doctor_name,
    upper(btrim(p_license_number)),
    application_email,
    'pending'
  );
end;
$$;

revoke all on function public.register_doctor(text) from public, anon;
grant execute on function public.register_doctor(text) to authenticated;

create function public.admin_approve_doctor(p_doctor_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt()->'app_metadata'->>'carelink_role') is distinct from 'admin' then
    raise exception 'Administrator access is required';
  end if;

  update public.profiles
  set verification_status = 'active'
  where id = p_doctor_id
    and role = 'doctor'
    and verification_status = 'pending';

  if not found then
    raise exception 'No pending doctor application was found';
  end if;
end;
$$;

revoke all on function public.admin_approve_doctor(uuid) from public, anon;
grant execute on function public.admin_approve_doctor(uuid) to authenticated;
