create or replace function public.register_doctor_skip_license(p_referral_code uuid default null)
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
  existing_status text;
begin
  if (select auth.uid()) is null
    or public.requested_portal_role() <> 'doctor' then
    raise exception 'Sign in to the doctor portal before continuing';
  end if;

  select u.email,
    btrim(left(coalesce(
      nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
      nullif(btrim(u.raw_user_meta_data->>'name'), ''),
      nullif(btrim(u.email), ''),
      'Doctor'
    ), 100))
  into application_email, doctor_name
  from auth.users u
  where u.id = (select auth.uid());
  if not found then
    raise exception 'The signed-in account could not be found';
  end if;

  select m.verification_status, m.display_name
  into existing_status, current_display_name
  from public.portal_memberships m
  where m.user_id = (select auth.uid())
    and m.role = 'doctor'
  for update;

  if found then
    if existing_status = 'suspended' then
      raise exception 'This doctor account is suspended';
    end if;
    update public.portal_memberships
    set verification_status = 'active',
        display_name = coalesce(nullif(current_display_name, ''), doctor_name),
        updated_at = now()
    where user_id = (select auth.uid())
      and role = 'doctor';
    update public.profiles
    set role = 'doctor',
        organization_id = null,
        contact_email = coalesce(application_email, contact_email),
        verification_status = 'active',
        display_name = coalesce(nullif(display_name, ''), doctor_name)
    where id = (select auth.uid());
    return;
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
        contact_email = coalesce(application_email, contact_email),
        verification_status = 'active',
        display_name = coalesce(nullif(current_display_name, ''), doctor_name)
    where id = (select auth.uid());
  else
    insert into public.profiles (id, role, display_name, license_number, contact_email, verification_status)
    values ((select auth.uid()), 'doctor', doctor_name, null, application_email, 'active');
  end if;

  insert into public.portal_memberships (
    user_id, role, display_name, license_number, verification_status, referred_by
  )
  values (
    (select auth.uid()), 'doctor', coalesce(nullif(current_display_name, ''), doctor_name),
    null, 'active', referring_doctor
  );
end;
$$;

create or replace function public.register_doctor(
  p_license_number text,
  p_referral_code uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_license_number is null or length(btrim(p_license_number)) not between 1 and 100 then
    raise exception 'Enter a valid professional registration number';
  end if;

  perform public.register_doctor_skip_license(p_referral_code);

  update public.portal_memberships
  set license_number = upper(btrim(p_license_number)),
      verification_status = 'active',
      updated_at = now()
  where user_id = (select auth.uid())
    and role = 'doctor'
    and verification_status <> 'suspended';
  if not found then
    raise exception 'Doctor account is unavailable';
  end if;

  update public.profiles
  set license_number = upper(btrim(p_license_number)),
      verification_status = 'active'
  where id = (select auth.uid())
    and role = 'doctor'
    and verification_status <> 'suspended';
end;
$$;

create table public.care_workflow_events (
  id uuid primary key default gen_random_uuid(),
  lab_request_id uuid references public.lab_requests (id) on delete cascade,
  prescription_id uuid references public.prescriptions (id) on delete cascade,
  event_type text not null check (event_type in (
    'request_created', 'prescription_created', 'status_changed', 'baseline'
  )),
  status text not null,
  detail text check (detail is null or length(detail) <= 500),
  actor_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check ((lab_request_id is not null)::integer + (prescription_id is not null)::integer = 1)
);

create index care_workflow_events_lab_created_idx
  on public.care_workflow_events (lab_request_id, created_at);
create index care_workflow_events_prescription_created_idx
  on public.care_workflow_events (prescription_id, created_at);

alter table public.care_workflow_events enable row level security;
revoke all on public.care_workflow_events from public, anon;
grant select on public.care_workflow_events to authenticated;

create policy "Care participants read workflow history"
on public.care_workflow_events for select to authenticated
using (
  (
    lab_request_id is not null
    and exists (
      select 1
      from public.lab_requests lr
      join public.cases c on c.id = lr.case_id
      where lr.id = care_workflow_events.lab_request_id
        and (
          (public.is_active_doctor() and c.doctor_id = (select auth.uid()))
          or (
            public.has_active_role('lab')
            and lr.lab_organization_id = public.current_organization_id()
          )
        )
    )
  )
  or (
    prescription_id is not null
    and exists (
      select 1
      from public.prescriptions rx
      where rx.id = care_workflow_events.prescription_id
        and (
          (public.is_active_doctor() and rx.doctor_id = (select auth.uid()))
          or (
            public.has_active_role('pharmacy')
            and rx.pharmacy_organization_id = public.current_organization_id()
          )
        )
    )
  )
);

create function public.record_lab_request_workflow_event()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.care_workflow_events (
      lab_request_id, event_type, status, actor_id, created_at
    ) values (
      new.id, 'request_created', new.status, (select auth.uid()), new.created_at
    );
  elsif old.status is distinct from new.status then
    insert into public.care_workflow_events (
      lab_request_id, event_type, status, detail, actor_id
    ) values (
      new.id,
      'status_changed',
      new.status,
      case when new.status = 'rejected' then new.rejection_reason else null end,
      (select auth.uid())
    );
  end if;
  return new;
end;
$$;

create trigger lab_requests_record_workflow_event
after insert or update of status on public.lab_requests
for each row execute function public.record_lab_request_workflow_event();

create function public.record_prescription_workflow_event()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.care_workflow_events (
      prescription_id, event_type, status, actor_id, created_at
    ) values (
      new.id, 'prescription_created', new.status, (select auth.uid()), new.created_at
    );
  elsif old.status is distinct from new.status then
    insert into public.care_workflow_events (
      prescription_id, event_type, status, detail, actor_id
    ) values (
      new.id,
      'status_changed',
      new.status,
      case when new.status in ('rejected', 'substitute') then new.note else null end,
      (select auth.uid())
    );
  end if;
  return new;
end;
$$;

create trigger prescriptions_record_workflow_event
after insert or update of status on public.prescriptions
for each row execute function public.record_prescription_workflow_event();

insert into public.care_workflow_events (
  lab_request_id, event_type, status, detail, created_at
)
select lr.id, 'baseline', lr.status,
  'Tracking history begins. Earlier status changes are not available.',
  now()
from public.lab_requests lr;

insert into public.care_workflow_events (
  prescription_id, event_type, status, detail, created_at
)
select rx.id, 'baseline', rx.status,
  'Tracking history begins. Earlier status changes are not available.',
  now()
from public.prescriptions rx;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'care_workflow_events'
    ) then
    alter publication supabase_realtime add table public.care_workflow_events;
  end if;
end;
$$;

revoke all on function public.record_lab_request_workflow_event() from public, anon, authenticated;
revoke all on function public.record_prescription_workflow_event() from public, anon, authenticated;
