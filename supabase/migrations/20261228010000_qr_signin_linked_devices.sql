create table public.qr_signin_requests (
  id uuid primary key default gen_random_uuid(),
  approval_secret_hash text not null unique check (approval_secret_hash ~ '^[0-9a-f]{64}$'),
  poll_secret_hash text not null unique check (poll_secret_hash ~ '^[0-9a-f]{64}$'),
  role text not null check (role in ('doctor', 'lab', 'pharmacy', 'admin')),
  device_name text not null check (length(btrim(device_name)) between 1 and 100),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '3 minutes'),
  approved_user_id uuid references auth.users (id) on delete cascade,
  approved_at timestamptz,
  consumed_at timestamptz,
  check ((approved_user_id is null) = (approved_at is null))
);

create index qr_signin_requests_expiry_idx
  on public.qr_signin_requests (expires_at);

alter table public.qr_signin_requests enable row level security;
revoke all on public.qr_signin_requests from public, anon, authenticated;

create table public.account_linked_devices (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('doctor', 'lab', 'pharmacy', 'admin')),
  device_name text not null check (length(btrim(device_name)) between 1 and 100),
  linked_at timestamptz not null default now(),
  last_seen_at timestamptz,
  session_id uuid,
  revoked_at timestamptz
);

create index account_linked_devices_user_idx
  on public.account_linked_devices (user_id, linked_at desc);
create unique index account_linked_devices_session_unique_idx
  on public.account_linked_devices (session_id)
  where session_id is not null;

alter table public.account_linked_devices enable row level security;
revoke all on public.account_linked_devices from public, anon, authenticated;
grant select on public.account_linked_devices to authenticated;

create policy "Users may read their own linked devices"
on public.account_linked_devices for select to authenticated
using (user_id = (select auth.uid()));

create function public.create_qr_signin_request(
  p_approval_secret_hash text,
  p_poll_secret_hash text,
  p_role text,
  p_device_name text
)
returns table (pairing_id uuid, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_approval_secret_hash is null or p_approval_secret_hash !~ '^[0-9a-f]{64}$'
    or p_poll_secret_hash is null or p_poll_secret_hash !~ '^[0-9a-f]{64}$'
    or p_role not in ('doctor', 'lab', 'pharmacy', 'admin')
    or p_device_name is null or length(btrim(p_device_name)) not between 1 and 100 then
    raise exception 'QR sign-in request details are invalid';
  end if;

  delete from public.qr_signin_requests request
  where request.expires_at < now() - interval '1 day';

  delete from public.account_linked_devices device
  where device.session_id is null
    and device.revoked_at is null
    and device.linked_at < now() - interval '1 day';

  return query
  insert into public.qr_signin_requests (approval_secret_hash, poll_secret_hash, role, device_name)
  values (p_approval_secret_hash, p_poll_secret_hash, p_role, btrim(p_device_name))
  returning id, qr_signin_requests.expires_at;
end;
$$;

create function public.get_qr_signin_request_details(
  p_pairing_id uuid,
  p_approval_secret_hash text
)
returns table (role text, device_name text, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select request.role, request.device_name, request.expires_at
  from public.qr_signin_requests request
  where request.id = p_pairing_id
    and request.approval_secret_hash = p_approval_secret_hash
    and request.expires_at > now()
    and request.approved_user_id is null
    and request.consumed_at is null
$$;

create function public.approve_qr_signin_request(
  p_pairing_id uuid,
  p_approval_secret_hash text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  pairing public.qr_signin_requests%rowtype;
  membership_status text;
  security_method text;
  organization_active boolean;
begin
  if (select auth.uid()) is null
    or p_pairing_id is null
    or p_approval_secret_hash is null
    or p_approval_secret_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'QR sign-in approval is invalid';
  end if;

  select * into pairing
  from public.qr_signin_requests request
  where request.id = p_pairing_id
    and request.approval_secret_hash = p_approval_secret_hash
    and request.expires_at > now()
    and request.approved_user_id is null
    and request.consumed_at is null
  for update;

  if not found then
    raise exception 'This QR sign-in request is expired or has already been used';
  end if;

  if pairing.role = 'admin' then
    if not exists (
      select 1
      from public.admin_memberships membership
      where membership.user_id = (select auth.uid())
    ) then
      raise exception 'This account does not have administrator access';
    end if;
    if coalesce((select auth.jwt()->>'aal'), '') <> 'aal2' then
      raise exception 'Verify your authenticator before approving administrator sign-in';
    end if;
  else
    select membership.verification_status, profile.security_method,
      (pairing.role = 'doctor' or organization.active)
    into membership_status, security_method, organization_active
    from public.portal_memberships membership
    join public.profiles profile on profile.id = membership.user_id
    left join public.organizations organization on organization.id = membership.organization_id
    where membership.user_id = (select auth.uid())
      and membership.role = pairing.role;

    if not found or membership_status = 'suspended'
      or (pairing.role <> 'doctor' and (membership_status <> 'active' or organization_active is distinct from true)) then
      raise exception 'This account cannot access the requested workspace';
    end if;

    if security_method in ('authenticator', 'both')
      and coalesce((select auth.jwt()->>'aal'), '') <> 'aal2' then
      raise exception 'Verify your authenticator before approving this sign-in';
    end if;
  end if;

  insert into public.account_linked_devices (id, user_id, role, device_name)
  values (pairing.id, (select auth.uid()), pairing.role, pairing.device_name);

  update public.qr_signin_requests
  set approved_user_id = (select auth.uid()), approved_at = now()
  where id = pairing.id;

  return pairing.id;
end;
$$;

create function public.cancel_qr_signin_request(
  p_pairing_id uuid,
  p_poll_secret_hash text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  pairing_user_id uuid;
begin
  if p_pairing_id is null or p_poll_secret_hash is null
    or p_poll_secret_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'QR sign-in cancellation is invalid';
  end if;

  update public.qr_signin_requests request
  set consumed_at = coalesce(request.consumed_at, now())
  where request.id = p_pairing_id
    and request.poll_secret_hash = p_poll_secret_hash
    and request.expires_at > now()
  returning request.approved_user_id into pairing_user_id;

  if not found then
    return;
  end if;

  if pairing_user_id is not null then
    update public.account_linked_devices device
    set revoked_at = coalesce(device.revoked_at, now())
    where device.id = p_pairing_id
      and device.user_id = pairing_user_id;
  end if;
end;
$$;

create function public.claim_qr_signin_request(
  p_pairing_id uuid,
  p_poll_secret_hash text
)
returns table (claim_status text, user_id uuid, portal_role text, device_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  pairing public.qr_signin_requests%rowtype;
  device public.account_linked_devices%rowtype;
begin
  select * into pairing
  from public.qr_signin_requests request
  where request.id = p_pairing_id
  for update;

  if not found or p_poll_secret_hash is null or pairing.poll_secret_hash <> p_poll_secret_hash then
    return query select 'invalid'::text, null::uuid, null::text, null::uuid;
    return;
  end if;
  if pairing.expires_at <= now() then
    return query select 'expired'::text, null::uuid, null::text, null::uuid;
    return;
  end if;
  if pairing.approved_user_id is null then
    return query select 'pending'::text, null::uuid, null::text, null::uuid;
    return;
  end if;
  if pairing.consumed_at is not null then
    return query select 'used'::text, null::uuid, null::text, null::uuid;
    return;
  end if;

  select * into device
  from public.account_linked_devices linked
  where linked.id = pairing.id
    and linked.user_id = pairing.approved_user_id
  for update;

  if not found or device.revoked_at is not null then
    return query select 'revoked'::text, null::uuid, null::text, null::uuid;
    return;
  end if;

  update public.qr_signin_requests request
  set consumed_at = now()
  where request.id = pairing.id;

  return query select 'approved'::text, pairing.approved_user_id, pairing.role, pairing.id;
end;
$$;

create function public.register_qr_linked_device_session(p_device_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  token_session_id uuid;
begin
  if (select auth.uid()) is null or p_device_id is null then
    raise exception 'Linked device registration is invalid';
  end if;

  token_session_id := nullif((select auth.jwt()->>'session_id'), '')::uuid;
  if token_session_id is null then
    raise exception 'The authenticated session could not be identified';
  end if;

  perform 1
  from public.qr_signin_requests request
  where request.id = p_device_id
  for update;

  update public.account_linked_devices device
  set session_id = token_session_id, last_seen_at = now()
  where device.id = p_device_id
    and device.user_id = (select auth.uid())
    and device.revoked_at is null
    and exists (
      select 1
      from public.qr_signin_requests request
      where request.id = device.id
        and request.approved_user_id = device.user_id
        and request.consumed_at is not null
    );

  if not found then
    raise exception 'This linked-device request is no longer available';
  end if;
end;
$$;

create function public.list_my_linked_devices()
returns table (
  device_id uuid,
  portal_role text,
  device_name text,
  linked_at timestamptz,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  is_current boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select device.id, device.role, device.device_name, device.linked_at,
    device.last_seen_at, device.revoked_at,
    device.session_id = (select nullif(auth.jwt()->>'session_id', '')::uuid)
  from public.account_linked_devices device
  where device.user_id = (select auth.uid())
    and (
      device.session_id is not null
      or device.revoked_at is not null
      or exists (
        select 1
        from public.qr_signin_requests request
        where request.id = device.id
          and request.expires_at > now()
      )
    )
  order by device.linked_at desc
$$;

create function public.revoke_my_linked_device(p_device_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  linked_session_id uuid;
begin
  if (select auth.uid()) is null or p_device_id is null then
    raise exception 'Linked device is invalid';
  end if;

  perform 1
  from public.qr_signin_requests request
  where request.id = p_device_id
  for update;

  update public.account_linked_devices device
  set revoked_at = coalesce(device.revoked_at, now())
  where device.id = p_device_id
    and device.user_id = (select auth.uid())
  returning device.session_id into linked_session_id;

  if not found then
    raise exception 'This linked device was not found';
  end if;

  if linked_session_id is not null then
    delete from auth.sessions session
    where session.id = linked_session_id
      and session.user_id = (select auth.uid());
  end if;
end;
$$;

create function public.is_my_qr_linked_device_active(p_device_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.account_linked_devices device
    where device.id = p_device_id
      and device.user_id = (select auth.uid())
      and device.session_id = (select nullif(auth.jwt()->>'session_id', '')::uuid)
      and device.revoked_at is null
  )
$$;

revoke all on function public.create_qr_signin_request(text, text, text, text) from public;
revoke all on function public.get_qr_signin_request_details(uuid, text) from public, anon;
revoke all on function public.approve_qr_signin_request(uuid, text) from public, anon;
revoke all on function public.cancel_qr_signin_request(uuid, text) from public;
revoke all on function public.claim_qr_signin_request(uuid, text) from public, anon, authenticated;
revoke all on function public.register_qr_linked_device_session(uuid) from public, anon;
revoke all on function public.list_my_linked_devices() from public, anon;
revoke all on function public.revoke_my_linked_device(uuid) from public, anon;
revoke all on function public.is_my_qr_linked_device_active(uuid) from public, anon;

grant execute on function public.create_qr_signin_request(text, text, text, text) to anon, authenticated;
grant execute on function public.get_qr_signin_request_details(uuid, text) to authenticated;
grant execute on function public.approve_qr_signin_request(uuid, text) to authenticated;
grant execute on function public.cancel_qr_signin_request(uuid, text) to anon, authenticated;
grant execute on function public.claim_qr_signin_request(uuid, text) to service_role;
grant execute on function public.register_qr_linked_device_session(uuid) to authenticated;
grant execute on function public.list_my_linked_devices() to authenticated;
grant execute on function public.revoke_my_linked_device(uuid) to authenticated;
grant execute on function public.is_my_qr_linked_device_active(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'account_linked_devices'
    ) then
    alter publication supabase_realtime add table public.account_linked_devices;
  end if;
end;
$$;
