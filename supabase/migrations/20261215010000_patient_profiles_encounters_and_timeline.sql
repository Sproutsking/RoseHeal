alter table public.cases
  add column encounter_title text not null default 'Laboratory visit',
  add column encounter_type text not null default 'lab_visit'
    check (encounter_type in ('consultation', 'follow_up', 'treatment', 'procedure', 'lab_visit', 'other')),
  add column encounter_date timestamptz not null default now();

update public.cases
set encounter_title = case
  when exists (select 1 from public.lab_requests lr where lr.case_id = cases.id)
    then 'Laboratory visit'
  else 'Clinical encounter'
end;

create index cases_patient_encounter_date_idx
  on public.cases (doctor_patient_id, encounter_date desc)
  where doctor_patient_id is not null;

create table public.care_timeline_entries (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  prescription_id uuid references public.prescriptions (id) on delete cascade,
  actor_user_id uuid not null,
  actor_role text not null check (actor_role in ('doctor', 'lab', 'pharmacy')),
  checkpoint_entry_id uuid references public.care_timeline_entries (id),
  stage text not null check (stage in (
    'encounter_opened',
    'case_update',
    'lab_sent',
    'lab_verified',
    'lab_processing',
    'lab_ready',
    'prescription_sent',
    'prescription_accepted',
    'prescription_substitute',
    'prescription_dispensed'
  )),
  note text not null check (length(btrim(note)) between 1 and 2000),
  created_at timestamptz not null default now(),
  unique (id, case_id)
);

create index care_timeline_entries_case_time_idx
  on public.care_timeline_entries (case_id, created_at desc);
create index care_timeline_entries_prescription_time_idx
  on public.care_timeline_entries (prescription_id, created_at desc)
  where prescription_id is not null;
alter table public.care_timeline_entries enable row level security;

create function public.create_doctor_encounter(
  p_patient_id uuid,
  p_title text,
  p_type text,
  p_clinical_notes text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  patient public.doctor_patients;
  encounter_id uuid;
begin
  if not public.is_active_doctor() then
    raise exception 'An active doctor account is required to create an encounter';
  end if;
  if nullif(btrim(p_title), '') is null or length(btrim(p_title)) > 160 then
    raise exception 'Enter an encounter title of 1 to 160 characters';
  end if;
  if p_type is null or p_type not in ('consultation', 'follow_up', 'treatment', 'procedure', 'other') then
    raise exception 'Choose a supported encounter type';
  end if;
  if length(btrim(coalesce(p_clinical_notes, ''))) > 10000 then
    raise exception 'Encounter notes must be 10000 characters or fewer';
  end if;

  select dp.* into patient
  from public.doctor_patients dp
  where dp.id = p_patient_id
    and dp.doctor_id = (select auth.uid());
  if not found then
    raise exception 'Patient profile is not in your registry';
  end if;

  insert into public.cases (
    doctor_id, doctor_patient_id, patient_name, patient_age, clinical_notes,
    encounter_title, encounter_type, encounter_date
  )
  values (
    (select auth.uid()), patient.id, patient.display_name, patient.patient_age,
    btrim(coalesce(p_clinical_notes, '')), btrim(p_title), p_type, now()
  )
  returning id into encounter_id;

  insert into public.care_timeline_entries (
    case_id, actor_user_id, actor_role, stage, note
  )
  values (
    encounter_id, (select auth.uid()), 'doctor', 'encounter_opened',
    'Encounter opened: ' || btrim(p_title)
  );

  return encounter_id;
end;
$$;

create function public.create_lab_request_for_encounter(
  p_case_id uuid,
  p_lab_id uuid,
  p_request_code text,
  p_verification_code text,
  p_requested_tests text[],
  p_is_urgent boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_request public.lab_requests;
begin
  if not public.is_active_doctor()
    or not exists (
      select 1 from public.cases c
      where c.id = p_case_id and c.doctor_id = (select auth.uid())
    ) then
    raise exception 'Encounter is unavailable to this doctor';
  end if;
  if not exists (
    select 1 from public.organizations o
    where o.id = p_lab_id and o.role = 'lab' and o.active
  ) then
    raise exception 'The selected laboratory is unavailable';
  end if;
  if nullif(btrim(p_request_code), '') is null
    or nullif(btrim(p_verification_code), '') is null
    or p_requested_tests is null
    or cardinality(p_requested_tests) = 0
    or exists (
      select 1 from unnest(p_requested_tests) as requested(test_name)
      where nullif(btrim(requested.test_name), '') is null
    )
    or cardinality(p_requested_tests) <> (
      select count(distinct requested.test_name)
      from unnest(p_requested_tests) as requested(test_name)
    ) then
    raise exception 'Lab request details are invalid';
  end if;
  if exists (
    select 1 from unnest(p_requested_tests) as requested(test_name)
    where not exists (
      select 1 from public.lab_catalogue catalogue
      where catalogue.organization_id = p_lab_id
        and catalogue.test_name = requested.test_name
        and catalogue.active
    )
  ) then
    raise exception 'One or more requested tests are not offered by this lab';
  end if;
  if exists (select 1 from public.lab_requests lr where lr.case_id = p_case_id) then
    raise exception 'This encounter already has a laboratory request';
  end if;

  update public.cases
  set urgent = coalesce(p_is_urgent, false)
  where id = p_case_id;

  insert into public.lab_requests (case_id, lab_organization_id, request_code, tests)
  values (p_case_id, p_lab_id, btrim(p_request_code), p_requested_tests)
  returning * into created_request;

  insert into public.lab_request_secrets (lab_request_id, doctor_id, patient_code)
  values (created_request.id, (select auth.uid()), upper(btrim(p_verification_code)));

  return jsonb_build_object(
    'case_id', created_request.case_id,
    'request_id', created_request.id
  );
end;
$$;

create table public.doctor_patient_history (
  id uuid primary key default gen_random_uuid(),
  doctor_patient_id uuid not null,
  doctor_id uuid not null,
  category text not null check (category in (
    'conditions', 'allergies', 'current_medications', 'medical_surgical_history'
  )),
  entry text not null check (length(btrim(entry)) between 1 and 4000),
  source_type text not null check (source_type in (
    'doctor_assessed', 'patient_reported', 'external_record'
  )),
  source_details text not null default '' check (length(source_details) <= 500),
  recorded_on date not null default current_date,
  created_by uuid not null,
  supersedes_id uuid references public.doctor_patient_history (id),
  created_at timestamptz not null default now(),
  foreign key (doctor_patient_id, doctor_id)
    references public.doctor_patients (id, doctor_id) on delete cascade,
  unique (supersedes_id)
);

create index doctor_patient_history_owner_category_date_idx
  on public.doctor_patient_history (doctor_patient_id, category, recorded_on desc);

alter table public.doctor_patient_history enable row level security;
revoke all on public.doctor_patient_history from public, anon;
grant select on public.doctor_patient_history to authenticated;

create policy "Doctors read history for their own patient profiles"
on public.doctor_patient_history for select to authenticated
using (
  public.is_active_doctor()
  and doctor_id = (select auth.uid())
);

create function public.add_doctor_patient_history(
  p_patient_id uuid,
  p_category text,
  p_entry text,
  p_source_type text,
  p_source_details text default '',
  p_recorded_on date default current_date,
  p_supersedes_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  history_id uuid;
begin
  if not public.is_active_doctor() then
    raise exception 'An active doctor account is required to update patient history';
  end if;
  if p_category not in ('conditions', 'allergies', 'current_medications', 'medical_surgical_history')
    or nullif(btrim(p_entry), '') is null
    or length(btrim(p_entry)) > 4000
    or p_source_type not in ('doctor_assessed', 'patient_reported', 'external_record')
    or length(btrim(coalesce(p_source_details, ''))) > 500
    or p_recorded_on is null
    or p_recorded_on > current_date then
    raise exception 'Patient history entry is invalid';
  end if;
  if not exists (
    select 1 from public.doctor_patients dp
    where dp.id = p_patient_id and dp.doctor_id = (select auth.uid())
  ) then
    raise exception 'Patient profile is not in your registry';
  end if;
  if p_supersedes_id is not null and not exists (
    select 1 from public.doctor_patient_history previous
    where previous.id = p_supersedes_id
      and previous.doctor_patient_id = p_patient_id
      and previous.doctor_id = (select auth.uid())
      and previous.category = p_category
      and not exists (
        select 1 from public.doctor_patient_history successor
        where successor.supersedes_id = previous.id
      )
  ) then
    raise exception 'Only a current history entry in this patient profile can be corrected';
  end if;

  insert into public.doctor_patient_history (
    doctor_patient_id, doctor_id, category, entry, source_type,
    source_details, recorded_on, created_by, supersedes_id
  )
  values (
    p_patient_id, (select auth.uid()), p_category, btrim(p_entry),
    p_source_type, btrim(coalesce(p_source_details, '')), p_recorded_on,
    (select auth.uid()), p_supersedes_id
  )
  returning id into history_id;

  return history_id;
end;
$$;

create table public.care_timeline_attachments (
  id uuid primary key default gen_random_uuid(),
  timeline_entry_id uuid not null,
  case_id uuid not null,
  uploaded_by uuid not null,
  name text not null check (length(name) between 1 and 255),
  object_path text not null unique,
  content_type text not null check (content_type in (
    'image/jpeg', 'image/png', 'image/webp', 'application/pdf'
  )),
  byte_size bigint not null check (byte_size between 1 and 10485760),
  created_at timestamptz not null default now(),
  foreign key (timeline_entry_id, case_id)
    references public.care_timeline_entries (id, case_id) on delete cascade
);

alter table public.care_timeline_attachments enable row level security;

create function public.can_access_care_timeline_entry(p_entry_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.care_timeline_entries e
    join public.cases c on c.id = e.case_id
    where e.id = p_entry_id
      and (
        (
          public.current_role() = 'doctor'
          and public.is_active_doctor()
          and c.doctor_id = (select auth.uid())
        )
        or (
          public.current_role() = 'lab'
          and e.prescription_id is null
          and public.has_active_role('lab')
          and exists (
            select 1 from public.lab_requests lr
            where lr.case_id = e.case_id
              and lr.lab_organization_id = public.current_organization_id()
              and lr.status <> 'sent'
          )
        )
        or (
          public.current_role() = 'pharmacy'
          and e.prescription_id is not null
          and public.has_active_role('pharmacy')
          and exists (
            select 1 from public.prescriptions rx
            where rx.id = e.prescription_id
              and rx.case_id = e.case_id
              and rx.pharmacy_organization_id = public.current_organization_id()
          )
        )
      )
  )
$$;

create function public.create_care_timeline_entry(
  p_case_id uuid,
  p_prescription_id uuid default null,
  p_note text default '',
  p_checkpoint_entry_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  actor_role text := public.current_role();
  request_status text;
  prescription_status text;
  checkpoint_stage text;
  target_stage text;
  entry_id uuid;
begin
  if actor_id is null then
    raise exception 'Sign in to add a care progress update';
  end if;
  if nullif(btrim(p_note), '') is null or length(btrim(p_note)) > 2000 then
    raise exception 'Enter a progress note of 1 to 2000 characters';
  end if;
  if not exists (select 1 from public.cases c where c.id = p_case_id) then
    raise exception 'The selected care record is unavailable';
  end if;
  if p_checkpoint_entry_id is not null then
    select e.stage into checkpoint_stage
    from public.care_timeline_entries e
    where e.id = p_checkpoint_entry_id
      and e.case_id = p_case_id
      and e.prescription_id is not distinct from p_prescription_id;
    if not found or not public.can_access_care_timeline_entry(p_checkpoint_entry_id) then
      raise exception 'The selected checkpoint is unavailable';
    end if;
  end if;

  if actor_role = 'doctor' then
    if not public.is_active_doctor() or not exists (
      select 1 from public.cases c
      where c.id = p_case_id and c.doctor_id = actor_id
    ) then
      raise exception 'You can only update your own active patient encounters';
    end if;
  elsif actor_role = 'lab' then
    if p_prescription_id is not null
      or not public.has_active_role('lab')
      or not exists (
        select 1 from public.lab_requests lr
        where lr.case_id = p_case_id
          and lr.lab_organization_id = public.current_organization_id()
          and lr.status <> 'sent'
      ) then
      raise exception 'This request is not available to your active laboratory';
    end if;
  elsif actor_role = 'pharmacy' then
    if p_prescription_id is null or not public.has_active_role('pharmacy')
      or not exists (
        select 1 from public.prescriptions rx
        where rx.id = p_prescription_id
          and rx.case_id = p_case_id
          and rx.pharmacy_organization_id = public.current_organization_id()
      ) then
      raise exception 'This prescription is not assigned to your active pharmacy';
    end if;
  else
    raise exception 'This account cannot add care progress updates';
  end if;

  if checkpoint_stage is not null then
    target_stage := checkpoint_stage;
  elsif p_prescription_id is not null then
    select rx.status into prescription_status
    from public.prescriptions rx
    where rx.id = p_prescription_id and rx.case_id = p_case_id;
    if not found then
      raise exception 'The selected prescription does not belong to this encounter';
    end if;
    target_stage := 'prescription_' || prescription_status;
  else
    select lr.status into request_status
    from public.lab_requests lr
    where lr.case_id = p_case_id;
    target_stage := case
      when request_status is null then 'case_update'
      else 'lab_' || request_status
    end;
  end if;

  insert into public.care_timeline_entries (
    case_id, prescription_id, actor_user_id, actor_role,
    checkpoint_entry_id, stage, note
  )
  values (
    p_case_id, p_prescription_id, actor_id, actor_role,
    p_checkpoint_entry_id, target_stage,
    btrim(p_note)
  )
  returning id into entry_id;

  return entry_id;
end;
$$;

alter table public.partner_messages
  add column care_timeline_entry_id uuid
  references public.care_timeline_entries (id) on delete cascade;
create index partner_messages_timeline_entry_idx
  on public.partner_messages (care_timeline_entry_id)
  where care_timeline_entry_id is not null;

create function public.publish_care_timeline_dm_card()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_doctor_id uuid;
  target_organization_id uuid;
  target_conversation_id uuid;
begin
  select c.doctor_id into target_doctor_id
  from public.cases c
  where c.id = new.case_id;

  if new.prescription_id is not null then
    select rx.pharmacy_organization_id into target_organization_id
    from public.prescriptions rx
    where rx.id = new.prescription_id and rx.case_id = new.case_id;
  else
    select lr.lab_organization_id into target_organization_id
    from public.lab_requests lr
    where lr.case_id = new.case_id
      and lr.status <> 'sent';
  end if;

  if target_doctor_id is null or target_organization_id is null then
    return new;
  end if;

  select pc.id into target_conversation_id
  from public.partner_conversations pc
  where pc.conversation_type = 'doctor_partner'
    and pc.doctor_id = target_doctor_id
    and pc.organization_id = target_organization_id;

  if target_conversation_id is null then
    return new;
  end if;

  insert into public.partner_messages (
    conversation_id, sender_id, body, care_timeline_entry_id
  )
  values (
    target_conversation_id, new.actor_user_id,
    'A care update was added at the ' || replace(new.stage, '_', ' ') || ' checkpoint.',
    new.id
  );

  update public.partner_conversations
  set updated_at = now()
  where id = target_conversation_id;

  return new;
end;
$$;

create trigger care_timeline_dm_card
after insert on public.care_timeline_entries
for each row execute function public.publish_care_timeline_dm_card();

create function public.record_care_workflow_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_case_id uuid;
  target_prescription_id uuid;
  event_stage text;
  event_role text;
  event_note text;
begin
  if tg_table_name = 'lab_requests' then
    target_case_id := new.case_id;
    if tg_op = 'UPDATE' and old.status is not distinct from new.status then
      return new;
    end if;
    event_stage := 'lab_' || new.status;
    event_role := case when tg_op = 'INSERT' then 'doctor' else coalesce(public.current_role(), 'lab') end;
    event_note := case new.status
      when 'sent' then 'Laboratory request sent.'
      when 'verified' then 'Laboratory request verified.'
      when 'processing' then 'Laboratory processing started.'
      when 'ready' then 'Laboratory results released.'
    end;
  elsif tg_table_name = 'prescriptions' then
    target_case_id := new.case_id;
    target_prescription_id := new.id;
    if tg_op = 'UPDATE' and old.status is not distinct from new.status then
      return new;
    end if;
    event_stage := 'prescription_' || new.status;
    event_role := case when tg_op = 'INSERT' then 'doctor' else coalesce(public.current_role(), 'pharmacy') end;
    event_note := case new.status
      when 'sent' then 'Prescription sent to pharmacy.'
      when 'accepted' then 'Pharmacy accepted the prescription.'
      when 'substitute' then 'Pharmacy proposed an alternative.'
      when 'dispensed' then 'Pharmacy marked the prescription dispensed.'
    end;
  else
    return new;
  end if;

  if event_stage is null or event_role not in ('doctor', 'lab', 'pharmacy') then
    raise exception 'Could not attribute the care workflow status change';
  end if;

  insert into public.care_timeline_entries (
    case_id, prescription_id, actor_user_id, actor_role, stage, note
  )
  values (
    target_case_id, target_prescription_id, (select auth.uid()),
    event_role, event_stage, event_note
  );

  return new;
end;
$$;

create trigger care_timeline_lab_request_created
after insert on public.lab_requests
for each row execute function public.record_care_workflow_status();
create trigger care_timeline_lab_request_status
after update of status on public.lab_requests
for each row execute function public.record_care_workflow_status();
create trigger care_timeline_prescription_created
after insert on public.prescriptions
for each row execute function public.record_care_workflow_status();
create trigger care_timeline_prescription_status
after update of status on public.prescriptions
for each row execute function public.record_care_workflow_status();

create index care_timeline_attachments_entry_idx
  on public.care_timeline_attachments (timeline_entry_id, created_at);

alter table public.care_timeline_attachments enable row level security;
revoke all on public.care_timeline_entries from public, anon;
revoke all on public.care_timeline_attachments from public, anon;
grant select on public.care_timeline_entries to authenticated;
grant select, insert on public.care_timeline_attachments to authenticated;

create policy "Care participants read their timeline entries"
on public.care_timeline_entries for select to authenticated
using (public.can_access_care_timeline_entry(id));

create policy "Care participants read timeline attachments"
on public.care_timeline_attachments for select to authenticated
using (public.can_access_care_timeline_entry(timeline_entry_id));

create policy "Care participants attach files to their timeline entries"
on public.care_timeline_attachments for insert to authenticated
with check (
  uploaded_by = (select auth.uid())
  and (storage.foldername(object_path))[1] = (select auth.uid())::text
  and (storage.foldername(object_path))[2] = case_id::text
  and (storage.foldername(object_path))[3] = timeline_entry_id::text
  and (storage.foldername(object_path))[4] is not null
  and public.can_access_care_timeline_entry(timeline_entry_id)
);

create policy "Care participants upload files to their timeline entries"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'care-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1
    from public.care_timeline_entries e
    where e.id::text = (storage.foldername(name))[3]
      and e.case_id::text = (storage.foldername(name))[2]
      and e.actor_user_id = (select auth.uid())
      and public.can_access_care_timeline_entry(e.id)
  )
);

create policy "Care participants read timeline evidence files"
on storage.objects for select to authenticated
using (
  bucket_id = 'care-files'
  and exists (
    select 1
    from public.care_timeline_attachments a
    where a.object_path = name
      and public.can_access_care_timeline_entry(a.timeline_entry_id)
  )
);

create or replace function public.update_partner_message(p_message_id uuid, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
begin
  if p_message_id is null
    or nullif(btrim(p_body), '') is null
    or length(btrim(p_body)) > 4000 then
    raise exception 'Message details are invalid';
  end if;

  update public.partner_messages
  set body = btrim(p_body),
      edited_at = now()
  where id = p_message_id
    and sender_id = current_user_id
    and care_timeline_entry_id is null;

  if not found then
    raise exception 'Only ordinary messages sent by you can be edited';
  end if;
end;
$$;

create or replace function public.delete_partner_message(p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
begin
  if p_message_id is null then
    raise exception 'Message ID is required';
  end if;

  delete from public.partner_messages
  where id = p_message_id
    and sender_id = current_user_id
    and care_timeline_entry_id is null;

  if not found then
    raise exception 'Only ordinary messages sent by you can be deleted';
  end if;
end;
$$;

revoke all on function public.create_doctor_encounter(uuid, text, text, text) from public, anon;
revoke all on function public.create_lab_request_for_encounter(uuid, uuid, text, text, text[], boolean) from public, anon;
revoke all on function public.add_doctor_patient_history(uuid, text, text, text, text, date, uuid) from public, anon;
revoke all on function public.can_access_care_timeline_entry(uuid) from public, anon;
revoke all on function public.create_care_timeline_entry(uuid, uuid, text, uuid) from public, anon;
revoke all on function public.publish_care_timeline_dm_card() from public, anon, authenticated;
revoke all on function public.record_care_workflow_status() from public, anon, authenticated;
grant execute on function public.create_doctor_encounter(uuid, text, text, text) to authenticated;
grant execute on function public.create_lab_request_for_encounter(uuid, uuid, text, text, text[], boolean) to authenticated;
grant execute on function public.add_doctor_patient_history(uuid, text, text, text, text, date, uuid) to authenticated;
grant execute on function public.can_access_care_timeline_entry(uuid) to authenticated;
grant execute on function public.create_care_timeline_entry(uuid, uuid, text, uuid) to authenticated;

do $$
declare
  table_name text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach table_name in array array[
      'cases', 'doctor_patient_history', 'care_timeline_entries',
      'care_timeline_attachments', 'partner_messages'
    ] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = table_name
      ) then
        execute format('alter publication supabase_realtime add table public.%I', table_name);
      end if;
    end loop;
  end if;
end;
$$;
