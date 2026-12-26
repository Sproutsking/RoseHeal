alter table public.lab_requests
  drop constraint if exists lab_requests_status_check,
  add constraint lab_requests_status_check
    check (status in ('sent', 'accepted', 'rejected', 'verified', 'processing', 'ready', 'cancelled')),
  add column if not exists cancellation_reason text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references auth.users (id) on delete set null,
  add constraint lab_requests_cancellation_reason_check
    check (cancellation_reason is null or length(btrim(cancellation_reason)) between 1 and 500);

alter table public.prescriptions
  drop constraint if exists prescriptions_status_check,
  add constraint prescriptions_status_check
    check (status in ('sent', 'accepted', 'processing', 'substitute', 'rejected', 'dispensed', 'cancelled')),
  add column if not exists cancellation_reason text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references auth.users (id) on delete set null,
  add constraint prescriptions_cancellation_reason_check
    check (cancellation_reason is null or length(btrim(cancellation_reason)) between 1 and 500);

create or replace function public.record_lab_request_workflow_event()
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
      case
        when new.status = 'cancelled' then new.cancellation_reason
        when new.status = 'rejected' then new.rejection_reason
        else null
      end,
      (select auth.uid())
    );
  end if;
  return new;
end;
$$;

create or replace function public.record_prescription_workflow_event()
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
      case
        when new.status = 'cancelled' then new.cancellation_reason
        when new.status in ('rejected', 'substitute') then new.note
        else null
      end,
      (select auth.uid())
    );
  end if;
  return new;
end;
$$;

create or replace function public.cancel_doctor_care_request(
  p_request_kind text,
  p_request_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_active_doctor() then
    raise exception 'Only an active doctor can cancel care requests';
  end if;
  if p_request_kind is null or p_request_kind not in ('lab', 'prescription') then
    raise exception 'Choose a valid request type';
  end if;
  if nullif(btrim(p_reason), '') is null or length(btrim(p_reason)) > 500 then
    raise exception 'A cancellation reason of 1 to 500 characters is required';
  end if;

  if p_request_kind = 'lab' then
    update public.lab_requests lr
    set status = 'cancelled',
        cancellation_reason = btrim(p_reason),
        cancelled_at = now(),
        cancelled_by = (select auth.uid())
    from public.cases c
    where lr.id = p_request_id
      and c.id = lr.case_id
      and c.doctor_id = (select auth.uid())
      and lr.status in ('sent', 'accepted', 'verified');
  else
    update public.prescriptions rx
    set status = 'cancelled',
        cancellation_reason = btrim(p_reason),
        cancelled_at = now(),
        cancelled_by = (select auth.uid())
    where rx.id = p_request_id
      and rx.doctor_id = (select auth.uid())
      and rx.status in ('sent', 'accepted', 'substitute');
  end if;

  if not found then
    raise exception 'This request is not available for cancellation';
  end if;
end;
$$;

revoke all on function public.cancel_doctor_care_request(text, uuid, text) from public, anon;
grant execute on function public.cancel_doctor_care_request(text, uuid, text) to authenticated;

create or replace function public.create_lab_status_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  doctor_id uuid;
  recipient record;
begin
  if old.status is not distinct from new.status then return new; end if;
  if new.status = 'cancelled' then
    for recipient in
      select m.user_id
      from public.portal_memberships m
      where m.organization_id = new.lab_organization_id
        and m.role = 'lab'
        and m.verification_status = 'active'
    loop
      insert into public.user_notifications (user_id, event_type, title, body, href)
      values (
        recipient.user_id,
        'lab_status',
        'Lab request cancelled',
        'The doctor cancelled this request. Reason: ' || new.cancellation_reason,
        '/partners?role=lab'
      );
    end loop;
  else
    select c.doctor_id into doctor_id
    from public.cases c where c.id = new.case_id;
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (doctor_id, 'lab_status', 'Diagnostic request updated', 'A diagnostic request has a new status. Sign in to review it.', '/doctors');
  end if;
  return new;
end;
$$;

create or replace function public.create_prescription_status_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  doctor_id uuid;
  recipient record;
begin
  if old.status is not distinct from new.status then return new; end if;
  if new.status = 'cancelled' then
    for recipient in
      select m.user_id
      from public.portal_memberships m
      where m.organization_id = new.pharmacy_organization_id
        and m.role = 'pharmacy'
        and m.verification_status = 'active'
    loop
      insert into public.user_notifications (user_id, event_type, title, body, href)
      values (
        recipient.user_id,
        'prescription_status',
        'Prescription cancelled',
        'The doctor cancelled this prescription. Reason: ' || new.cancellation_reason,
        '/partners?role=pharmacy'
      );
    end loop;
  else
    select c.doctor_id into doctor_id
    from public.cases c where c.id = new.case_id;
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (doctor_id, 'prescription_status', 'Prescription updated', 'A prescription has a new status. Sign in to review it.', '/doctors');
  end if;
  return new;
end;
$$;
