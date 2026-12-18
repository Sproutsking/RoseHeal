create table public.partner_access_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('lab', 'pharmacy')),
  organization_id uuid not null references public.organizations (id),
  display_name text not null check (length(btrim(display_name)) between 1 and 100),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  unique (user_id, role)
);

alter table public.partner_access_requests enable row level security;
revoke all on public.partner_access_requests from public, anon, authenticated;
create index partner_access_requests_pending_idx
  on public.partner_access_requests (requested_at)
  where status = 'pending';

create function public.partner_access_request_status(p_role text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  request_status jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in before checking partner access';
  end if;
  if p_role is null or p_role not in ('lab', 'pharmacy') then
    raise exception 'Choose a supported partner workspace';
  end if;

  select jsonb_build_object('status', r.status, 'requested_at', r.requested_at)
  into request_status
  from public.partner_access_requests r
  where r.user_id = (select auth.uid())
    and r.role = p_role;

  return request_status;
end;
$$;

create function public.request_partner_access(p_role text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  requester_email text;
  requester_name text;
  target_organization_id uuid;
  request_id uuid;
  admin record;
  admin_notified boolean := false;
begin
  if actor_id is null then
    raise exception 'Sign in before requesting partner access';
  end if;
  if p_role is null or p_role not in ('lab', 'pharmacy') then
    raise exception 'Choose a supported partner workspace';
  end if;

  select u.email::text,
         coalesce(
           nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
           nullif(btrim(u.raw_user_meta_data->>'name'), ''),
           split_part(u.email::text, '@', 1)
         )
  into requester_email, requester_name
  from auth.users u
  where u.id = actor_id;
  if requester_email is null then
    raise exception 'A valid account email is required to request partner access';
  end if;
  if exists (
    select 1
    from public.portal_memberships m
    where m.user_id = actor_id
      and m.role = p_role
  ) then
    raise exception 'This account already has a partner workspace membership';
  end if;

  select o.id
  into target_organization_id
  from public.organizations o
  where o.slug = case p_role
    when 'lab' then 'fastgate-gwarinpa'
    else 'albany-gwarinpa'
  end
    and o.role = p_role;
  if target_organization_id is null then
    raise exception 'The selected partner organization is not configured';
  end if;

  insert into public.partner_access_requests (
    user_id, role, organization_id, display_name
  )
  values (actor_id, p_role, target_organization_id, requester_name)
  on conflict (user_id, role) do update
    set organization_id = excluded.organization_id,
        display_name = excluded.display_name,
        status = 'pending',
        requested_at = now(),
        reviewed_by = null,
        reviewed_at = null
    where public.partner_access_requests.status <> 'pending'
  returning id into request_id;

  if request_id is null then
    return jsonb_build_object('status', 'pending');
  end if;

  for admin in
    select distinct m.user_id
    from public.admin_memberships m
    join public.admin_tiers t on t.id = m.tier_id
    where t.preset = 'owner'
      or 'manage_partner_access' = any(t.capabilities)
  loop
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (
      admin.user_id,
      'partner_access',
      'Partner access requested',
      left(format('%s (%s) requested %s access.', requester_name, requester_email, p_role), 220),
      '/admin'
    );
    admin_notified := true;
  end loop;

  if not admin_notified then
    raise exception 'No administrator is available to receive partner access requests';
  end if;

  return jsonb_build_object('status', 'pending');
end;
$$;

create function public.admin_list_partner_access_requests()
returns table (
  request_id uuid,
  user_id uuid,
  email text,
  display_name text,
  role text,
  organization_name text,
  requested_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_partner_access') then
    raise exception 'Partner access management is required';
  end if;

  return query
  select r.id, r.user_id, u.email::text, r.display_name, r.role, o.name, r.requested_at
  from public.partner_access_requests r
  join auth.users u on u.id = r.user_id
  join public.organizations o on o.id = r.organization_id
  where r.status = 'pending'
  order by r.requested_at asc;
end;
$$;

create function public.admin_review_partner_access_request(
  p_request_id uuid,
  p_approve boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  access_request public.partner_access_requests;
begin
  if not public.admin_has_capability('manage_partner_access') then
    raise exception 'Partner access management is required';
  end if;
  if p_approve is null then
    raise exception 'Choose whether to approve or decline this request';
  end if;

  select r.*
  into access_request
  from public.partner_access_requests r
  where r.id = p_request_id
  for update;
  if not found or access_request.status <> 'pending' then
    raise exception 'This partner access request is no longer pending';
  end if;

  if p_approve then
    if not exists (
      select 1
      from public.portal_memberships m
      where m.user_id = access_request.user_id
        and m.role = access_request.role
    ) then
      perform public.admin_provision_partner(
        access_request.user_id,
        access_request.role,
        access_request.display_name
      );
    end if;
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (
      access_request.user_id,
      'partner_access',
      'Partner access approved',
      'Your partner workspace access is ready. Refresh the page to continue.',
      case when access_request.role = 'lab' then '/partners?role=lab' else '/partners?role=pharmacy' end
    );
  else
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (
      access_request.user_id,
      'partner_access',
      'Partner access request declined',
      'Your partner workspace request was not approved. Contact RoseHeal Support for assistance.',
      case when access_request.role = 'lab' then '/partners?role=lab' else '/partners?role=pharmacy' end
    );
  end if;

  update public.partner_access_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      reviewed_by = (select auth.uid()),
      reviewed_at = now()
  where id = access_request.id;

  perform public.write_admin_audit(
    'partner_user_updated',
    access_request.user_id,
    jsonb_build_object(
      'source', 'partner_access_request',
      'request_id', access_request.id,
      'role', access_request.role,
      'status', case when p_approve then 'approved' else 'rejected' end
    )
  );
end;
$$;

revoke all on function public.partner_access_request_status(text) from public, anon;
revoke all on function public.request_partner_access(text) from public, anon;
revoke all on function public.admin_list_partner_access_requests() from public, anon;
revoke all on function public.admin_review_partner_access_request(uuid, boolean) from public, anon;
grant execute on function public.partner_access_request_status(text) to authenticated;
grant execute on function public.request_partner_access(text) to authenticated;
grant execute on function public.admin_list_partner_access_requests() to authenticated;
grant execute on function public.admin_review_partner_access_request(uuid, boolean) to authenticated;
