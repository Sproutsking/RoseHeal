create or replace function public.is_active_doctor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'doctor'
      and verification_status = 'active'
      and (
        coalesce(security_method not in ('authenticator', 'both'), true)
        or (select auth.jwt()->>'aal') = 'aal2'
      )
  )
$$;

create or replace function public.has_active_role(required_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.organizations o on o.id = p.organization_id and o.active
    where p.id = (select auth.uid())
      and p.role = required_role
      and p.verification_status = 'active'
      and (
        coalesce(p.security_method not in ('authenticator', 'both'), true)
        or (select auth.jwt()->>'aal') = 'aal2'
      )
  )
$$;

create or replace function public.set_optional_security_method(p_method text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_method text;
  account_status text;
  password_hash text;
begin
  if p_method is not null and p_method not in ('password', 'authenticator', 'both') then
    raise exception 'Choose a supported security method';
  end if;

  select security_method, verification_status
  into current_method, account_status
  from public.profiles
  where id = (select auth.uid());
  if not found or account_status <> 'active' then
    raise exception 'An active account is required to change security settings';
  end if;

  if current_method in ('authenticator', 'both')
    and (p_method is null or p_method not in ('authenticator', 'both'))
    and coalesce((select auth.jwt()->>'aal'), '') <> 'aal2' then
    raise exception 'Verify your authenticator before disabling multi-factor protection';
  end if;

  if p_method in ('authenticator', 'both')
    and coalesce((select auth.jwt()->>'aal'), '') <> 'aal2' then
    raise exception 'Verify your authenticator before enabling multi-factor protection';
  end if;

  if p_method in ('password', 'both') then
    select encrypted_password into password_hash
    from auth.users
    where id = (select auth.uid());
    if coalesce(password_hash, '') = '' then
      raise exception 'Set a password through your sign-in provider before selecting password protection';
    end if;
  end if;

  update public.profiles
  set security_method = p_method,
      security_setup_complete = p_method is not null
  where id = (select auth.uid());
end;
$$;

revoke all on function public.set_optional_security_method(text) from public, anon;
grant execute on function public.set_optional_security_method(text) to authenticated;
