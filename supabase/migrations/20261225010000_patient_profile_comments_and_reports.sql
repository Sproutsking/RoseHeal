create table public.doctor_patient_comments (
  id uuid primary key default gen_random_uuid(),
  doctor_patient_id uuid not null,
  doctor_id uuid not null,
  body text not null check (length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now(),
  foreign key (doctor_patient_id, doctor_id)
    references public.doctor_patients (id, doctor_id) on delete cascade
);

create index doctor_patient_comments_patient_created_idx
  on public.doctor_patient_comments (doctor_patient_id, created_at desc);

alter table public.doctor_patient_comments enable row level security;
revoke all on public.doctor_patient_comments from public, anon, authenticated;
grant select on public.doctor_patient_comments to authenticated;

create policy "Doctors read comments on their own patient profiles"
on public.doctor_patient_comments for select to authenticated
using (
  public.is_active_doctor()
  and doctor_id = (select auth.uid())
);

create function public.add_doctor_patient_comment(
  p_patient_id uuid,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  comment_id uuid;
begin
  if not public.is_active_doctor()
    or nullif(btrim(p_body), '') is null
    or length(btrim(p_body)) > 4000 then
    raise exception 'Patient comment must contain 1 to 4000 characters';
  end if;

  if not exists (
    select 1
    from public.doctor_patients dp
    where dp.id = p_patient_id
      and dp.doctor_id = (select auth.uid())
  ) then
    raise exception 'Patient profile is not in your registry';
  end if;

  insert into public.doctor_patient_comments (
    doctor_patient_id, doctor_id, body
  )
  values (
    p_patient_id, (select auth.uid()), btrim(p_body)
  )
  returning id into comment_id;

  return comment_id;
end;
$$;

revoke all on function public.add_doctor_patient_comment(uuid, text) from public, anon;
grant execute on function public.add_doctor_patient_comment(uuid, text) to authenticated;

create table public.doctor_patient_reports (
  id uuid primary key,
  doctor_patient_id uuid not null,
  doctor_id uuid not null,
  title text not null check (length(btrim(title)) between 1 and 160),
  note text not null default '' check (length(note) <= 10000),
  report_date date not null default current_date,
  object_path text unique,
  attachment_name text,
  content_type text,
  byte_size bigint,
  created_at timestamptz not null default now(),
  foreign key (doctor_patient_id, doctor_id)
    references public.doctor_patients (id, doctor_id) on delete cascade,
  check (
    (object_path is null and attachment_name is null and content_type is null and byte_size is null)
    or
    (object_path is not null and attachment_name is not null and content_type is not null and byte_size is not null)
  ),
  check (object_path is not null or length(btrim(note)) > 0),
  check (attachment_name is null or length(attachment_name) between 1 and 255),
  check (content_type is null or content_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  check (byte_size is null or byte_size between 1 and 10485760),
  check (
    object_path is null
    or object_path like doctor_id::text || '/' || doctor_patient_id::text || '/' || id::text || '/%'
  )
);

create index doctor_patient_reports_patient_date_idx
  on public.doctor_patient_reports (doctor_patient_id, report_date desc, created_at desc);

alter table public.doctor_patient_reports enable row level security;
revoke all on public.doctor_patient_reports from public, anon, authenticated;
grant select on public.doctor_patient_reports to authenticated;

create policy "Doctors read reports on their own patient profiles"
on public.doctor_patient_reports for select to authenticated
using (
  public.is_active_doctor()
  and doctor_id = (select auth.uid())
);

create function public.add_doctor_patient_report(
  p_report_id uuid,
  p_patient_id uuid,
  p_title text,
  p_note text,
  p_report_date date,
  p_object_path text default null,
  p_attachment_name text default null,
  p_content_type text default null,
  p_byte_size bigint default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
begin
  if not public.is_active_doctor()
    or p_report_id is null
    or nullif(btrim(p_title), '') is null
    or length(btrim(p_title)) > 160
    or length(coalesce(p_note, '')) > 10000
    or p_report_date is null
    or p_report_date > current_date
    or (nullif(btrim(coalesce(p_note, '')), '') is null and p_object_path is null) then
    raise exception 'Patient report details are invalid';
  end if;

  if not exists (
    select 1
    from public.doctor_patients dp
    where dp.id = p_patient_id
      and dp.doctor_id = (select auth.uid())
  ) then
    raise exception 'Patient profile is not in your registry';
  end if;

  if p_object_path is not null and (
    p_attachment_name is null
    or length(p_attachment_name) not between 1 and 255
    or p_content_type is null
    or p_content_type not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
    or p_byte_size is null
    or p_byte_size not between 1 and 10485760
    or p_object_path not like (select auth.uid())::text || '/' || p_patient_id::text || '/' || p_report_id::text || '/%'
    or not exists (
      select 1
      from storage.objects so
      where so.bucket_id = 'patient-reports'
        and so.name = p_object_path
    )
  ) then
    raise exception 'Patient report attachment is invalid';
  end if;

  if p_object_path is null and (
    p_attachment_name is not null
    or p_content_type is not null
    or p_byte_size is not null
  ) then
    raise exception 'Patient report attachment details are incomplete';
  end if;

  insert into public.doctor_patient_reports (
    id, doctor_patient_id, doctor_id, title, note, report_date,
    object_path, attachment_name, content_type, byte_size
  )
  values (
    p_report_id, p_patient_id, (select auth.uid()), btrim(p_title),
    btrim(coalesce(p_note, '')), p_report_date,
    p_object_path, p_attachment_name, p_content_type, p_byte_size
  );

  return p_report_id;
end;
$$;

revoke all on function public.add_doctor_patient_report(uuid, uuid, text, text, date, text, text, text, bigint) from public, anon;
grant execute on function public.add_doctor_patient_report(uuid, uuid, text, text, date, text, text, text, bigint) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'patient-reports',
  'patient-reports',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "Doctors upload files for their own patient reports"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'patient-reports'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.is_active_doctor()
  and exists (
    select 1
    from public.doctor_patients dp
    where dp.id::text = (storage.foldername(name))[2]
      and dp.doctor_id = (select auth.uid())
  )
);

create policy "Doctors read files for their own patient reports"
on storage.objects for select to authenticated
using (
  bucket_id = 'patient-reports'
  and public.is_active_doctor()
  and exists (
    select 1
    from public.doctor_patient_reports dpr
    where dpr.object_path = storage.objects.name
      and dpr.doctor_patient_id::text = (storage.foldername(name))[2]
      and dpr.doctor_id = (select auth.uid())
  )
);

create policy "Doctors clean up unlinked patient report files"
on storage.objects for delete to authenticated
using (
  bucket_id = 'patient-reports'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.is_active_doctor()
  and not exists (
    select 1
    from public.doctor_patient_reports dpr
    where dpr.object_path = storage.objects.name
      and dpr.doctor_id = (select auth.uid())
  )
);
