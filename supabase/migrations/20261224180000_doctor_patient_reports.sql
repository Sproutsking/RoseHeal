create table public.doctor_patient_reports (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.profiles (id) on delete cascade,
  doctor_patient_id uuid not null,
  parent_lab_request_id uuid references public.lab_requests (id) on delete cascade,
  parent_prescription_id uuid references public.prescriptions (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 160),
  body text not null check (length(btrim(body)) between 1 and 3000),
  created_at timestamptz not null default now(),
  foreign key (doctor_patient_id, doctor_id)
    references public.doctor_patients (id, doctor_id) on delete cascade,
  check (
    (parent_lab_request_id is not null)::integer
    + (parent_prescription_id is not null)::integer <= 1
  )
);

create index doctor_patient_reports_timeline_idx
  on public.doctor_patient_reports (doctor_id, doctor_patient_id, created_at desc);

alter table public.doctor_patient_reports enable row level security;
revoke all on public.doctor_patient_reports from public, anon;
grant select on public.doctor_patient_reports to authenticated;

create policy "Doctors read their own patient reports"
on public.doctor_patient_reports for select to authenticated
using (public.is_active_doctor() and doctor_id = (select auth.uid()));

create function public.create_doctor_patient_report(
  p_patient_id uuid,
  p_title text,
  p_body text,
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
  if not public.is_active_doctor() then
    raise exception 'Only an active doctor can add a patient report';
  end if;
  if nullif(btrim(p_title), '') is null
    or length(btrim(p_title)) > 160
    or nullif(btrim(p_body), '') is null
    or length(btrim(p_body)) > 3000 then
    raise exception 'Enter a report title and a comment of up to 3000 characters';
  end if;
  if p_lab_request_id is not null and p_prescription_id is not null then
    raise exception 'A report can be linked to only one care event';
  end if;
  if not exists (
    select 1 from public.doctor_patients dp
    where dp.id = p_patient_id and dp.doctor_id = (select auth.uid())
  ) then
    raise exception 'Patient profile is not in your registry';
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
    select 1 from public.prescriptions rx
    where rx.id = p_prescription_id
      and rx.doctor_id = (select auth.uid())
      and rx.doctor_patient_id = p_patient_id
  ) then
    raise exception 'Prescription is not part of this patient profile';
  end if;

  insert into public.doctor_patient_reports (
    doctor_id, doctor_patient_id, parent_lab_request_id, parent_prescription_id, title, body
  ) values (
    (select auth.uid()), p_patient_id, p_lab_request_id, p_prescription_id, btrim(p_title), btrim(p_body)
  )
  returning id into report_id;

  return report_id;
end;
$$;

revoke all on function public.create_doctor_patient_report(uuid, text, text, uuid, uuid) from public, anon;
grant execute on function public.create_doctor_patient_report(uuid, text, text, uuid, uuid) to authenticated;

do $$
begin
  if exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) and not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'doctor_patient_reports'
  ) then
    alter publication supabase_realtime add table public.doctor_patient_reports;
  end if;
end;
$$;
