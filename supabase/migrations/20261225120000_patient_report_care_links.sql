alter table public.doctor_patient_reports
  add column parent_lab_request_id uuid references public.lab_requests (id) on delete set null,
  add column parent_prescription_id uuid references public.prescriptions (id) on delete set null,
  add constraint doctor_patient_reports_single_care_parent
    check (parent_lab_request_id is null or parent_prescription_id is null);

create index doctor_patient_reports_lab_parent_idx
  on public.doctor_patient_reports (parent_lab_request_id)
  where parent_lab_request_id is not null;

create index doctor_patient_reports_prescription_parent_idx
  on public.doctor_patient_reports (parent_prescription_id)
  where parent_prescription_id is not null;

create function public.add_doctor_patient_report_to_event(
  p_report_id uuid,
  p_patient_id uuid,
  p_title text,
  p_note text,
  p_report_date date,
  p_object_path text default null,
  p_attachment_name text default null,
  p_content_type text default null,
  p_byte_size bigint default null,
  p_lab_request_id uuid default null,
  p_prescription_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  report_id uuid;
begin
  if p_lab_request_id is not null and p_prescription_id is not null then
    raise exception 'A report can be linked to only one care event';
  end if;

  if p_lab_request_id is not null and not exists (
    select 1
    from public.lab_requests lr
    join public.cases c on c.id = lr.case_id
    where lr.id = p_lab_request_id
      and c.doctor_id = (select auth.uid())
      and c.doctor_patient_id = p_patient_id
  ) then
    raise exception 'Laboratory event is not part of this patient profile';
  end if;

  if p_prescription_id is not null and not exists (
    select 1
    from public.prescriptions rx
    where rx.id = p_prescription_id
      and rx.doctor_id = (select auth.uid())
      and rx.doctor_patient_id = p_patient_id
  ) then
    raise exception 'Prescription is not part of this patient profile';
  end if;

  report_id := public.add_doctor_patient_report(
    p_report_id,
    p_patient_id,
    p_title,
    p_note,
    p_report_date,
    p_object_path,
    p_attachment_name,
    p_content_type,
    p_byte_size
  );

  update public.doctor_patient_reports
  set parent_lab_request_id = p_lab_request_id,
      parent_prescription_id = p_prescription_id
  where id = report_id
    and doctor_id = (select auth.uid());

  if not found then
    raise exception 'Patient report could not be linked to its care event';
  end if;

  return report_id;
end;
$$;

revoke all on function public.add_doctor_patient_report_to_event(uuid, uuid, text, text, date, text, text, text, bigint, uuid, uuid) from public, anon;
grant execute on function public.add_doctor_patient_report_to_event(uuid, uuid, text, text, date, text, text, text, bigint, uuid, uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'doctor_patient_reports'
    ) then
    alter publication supabase_realtime add table public.doctor_patient_reports;
  end if;
end;
$$;
