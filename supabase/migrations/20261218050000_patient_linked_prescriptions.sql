alter table public.prescriptions
  add column doctor_id uuid,
  add column doctor_patient_id uuid;

update public.prescriptions rx
set doctor_id = c.doctor_id,
    doctor_patient_id = c.doctor_patient_id
from public.cases c
where c.id = rx.case_id;

alter table public.prescriptions
  alter column case_id drop not null,
  alter column doctor_id set not null,
  add constraint prescriptions_doctor_fk
    foreign key (doctor_id) references public.profiles (id),
  add constraint prescriptions_doctor_patient_owner_fk
    foreign key (doctor_patient_id, doctor_id)
    references public.doctor_patients (id, doctor_id),
  add constraint prescriptions_case_or_patient_check
    check (case_id is not null or doctor_patient_id is not null);

create index prescriptions_doctor_patient_created_idx
  on public.prescriptions (doctor_id, doctor_patient_id, created_at desc);

drop policy if exists "Case participants read prescriptions" on public.prescriptions;
create policy "Case participants read prescriptions"
on public.prescriptions for select to authenticated using (
  (public.is_active_doctor() and doctor_id = (select auth.uid()))
  or (public.has_active_role('pharmacy') and pharmacy_organization_id = public.current_organization_id())
);

drop policy if exists "Active doctors create prescriptions for active pharmacies" on public.prescriptions;
create policy "Active doctors create prescriptions for active pharmacies"
on public.prescriptions for insert to authenticated with check (
  public.is_active_doctor()
  and doctor_id = (select auth.uid())
  and (
    (
      doctor_patient_id is null and case_id is not null
      and exists (
        select 1 from public.cases c
        where c.id = case_id and c.doctor_id = (select auth.uid())
      )
    )
    or (
      doctor_patient_id is not null
      and exists (
        select 1 from public.doctor_patients dp
        where dp.id = doctor_patient_id and dp.doctor_id = (select auth.uid())
      )
      and (
        case_id is null
        or exists (
          select 1 from public.cases c
          where c.id = case_id
            and c.doctor_id = (select auth.uid())
            and c.doctor_patient_id = doctor_patient_id
        )
      )
    )
  )
  and exists (
    select 1 from public.organizations o
    where o.id = pharmacy_organization_id and o.role = 'pharmacy' and o.active
  )
);

drop policy if exists "Case participants read prescription items" on public.prescription_items;
create policy "Case participants read prescription items"
on public.prescription_items for select to authenticated using (
  exists (
    select 1 from public.prescriptions rx
    where rx.id = prescription_id and (
      (public.is_active_doctor() and rx.doctor_id = (select auth.uid()))
      or (public.has_active_role('pharmacy') and rx.pharmacy_organization_id = public.current_organization_id())
    )
  )
);

drop policy if exists "Doctors create prescription items" on public.prescription_items;
create policy "Doctors create prescription items"
on public.prescription_items for insert to authenticated with check (
  public.is_active_doctor() and exists (
    select 1 from public.prescriptions rx
    where rx.id = prescription_id and rx.doctor_id = (select auth.uid())
  )
);

drop policy if exists "Prescription participants read messages" on public.messages;
create policy "Prescription participants read messages"
on public.messages for select to authenticated using (
  exists (
    select 1 from public.prescriptions rx
    where rx.id = prescription_id and (
      (public.is_active_doctor() and rx.doctor_id = (select auth.uid()))
      or (public.has_active_role('pharmacy') and rx.pharmacy_organization_id = public.current_organization_id())
    )
  )
);

drop policy if exists "Participants send messages as themselves" on public.messages;
create policy "Participants send messages as themselves"
on public.messages for insert to authenticated with check (
  sender_id = (select auth.uid()) and exists (
    select 1 from public.prescriptions rx
    where rx.id = prescription_id and (
      (public.is_active_doctor() and rx.doctor_id = (select auth.uid()))
      or (public.has_active_role('pharmacy') and rx.pharmacy_organization_id = public.current_organization_id())
    )
  )
);

drop policy if exists "Case participants read attachment metadata" on public.attachments;
create policy "Case participants read attachment metadata"
on public.attachments for select to authenticated using (
  (case_id is not null and public.can_access_case(case_id))
  or (prescription_id is not null and exists (
    select 1 from public.prescriptions rx
    where rx.id = prescription_id and (
      (public.is_active_doctor() and rx.doctor_id = (select auth.uid()))
      or (public.has_active_role('pharmacy') and rx.pharmacy_organization_id = public.current_organization_id())
    )
  ))
);

drop policy if exists "Doctors attach files to their cases" on public.attachments;
create policy "Doctors attach files to their cases"
on public.attachments for insert to authenticated with check (
  public.is_active_doctor()
  and (
    (case_id is not null and exists (
      select 1 from public.cases c
      where c.id = case_id and c.doctor_id = (select auth.uid())
    ))
    or (prescription_id is not null and exists (
      select 1 from public.prescriptions rx
      where rx.id = prescription_id and rx.doctor_id = (select auth.uid())
    ))
  )
);

create or replace function public.create_prescription(
  p_case_id uuid,
  p_pharmacy_id uuid,
  p_interim boolean,
  p_items jsonb
)
returns uuid language plpgsql set search_path = ''
as $$
declare
  target_case public.cases;
  created_prescription public.prescriptions;
begin
  select * into target_case
  from public.cases c
  where c.id = p_case_id and c.doctor_id = (select auth.uid());

  if not public.is_active_doctor()
    or target_case.id is null
    or not exists (
      select 1 from public.organizations o
      where o.id = p_pharmacy_id and o.role = 'pharmacy' and o.active
    )
    or p_items is null
    or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Prescription details are invalid or the account is not authorized';
  end if;
  if jsonb_array_length(p_items) = 0 or exists (
    select 1 from jsonb_array_elements(p_items) as items(item)
    where coalesce(jsonb_typeof(item->'drug'), '') <> 'string'
      or coalesce(jsonb_typeof(item->'instructions'), '') <> 'string'
      or nullif(trim(item->>'drug'), '') is null
      or nullif(trim(item->>'instructions'), '') is null
  ) then
    raise exception 'Prescription must contain complete medicines and instructions';
  end if;

  insert into public.prescriptions (
    case_id, doctor_id, doctor_patient_id, pharmacy_organization_id, interim
  ) values (
    p_case_id, target_case.doctor_id, target_case.doctor_patient_id, p_pharmacy_id, p_interim
  )
  returning * into created_prescription;

  insert into public.prescription_items (prescription_id, drug, instructions)
  select created_prescription.id, item->>'drug', item->>'instructions'
  from jsonb_array_elements(p_items) as items(item);

  return created_prescription.id;
end;
$$;

create function public.create_patient_prescription(
  p_patient_id uuid,
  p_case_id uuid,
  p_pharmacy_id uuid,
  p_interim boolean,
  p_items jsonb
)
returns uuid language plpgsql set search_path = ''
as $$
declare
  created_prescription public.prescriptions;
begin
  if not public.is_active_doctor()
    or not exists (
      select 1 from public.doctor_patients dp
      where dp.id = p_patient_id and dp.doctor_id = (select auth.uid())
    )
    or (
      p_case_id is not null and not exists (
        select 1 from public.cases c
        where c.id = p_case_id
          and c.doctor_id = (select auth.uid())
          and c.doctor_patient_id = p_patient_id
      )
    )
    or not exists (
      select 1 from public.organizations o
      where o.id = p_pharmacy_id and o.role = 'pharmacy' and o.active
    )
    or p_interim is null
    or p_items is null
    or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Prescription details are invalid or the account is not authorized';
  end if;
  if jsonb_array_length(p_items) = 0 or exists (
    select 1 from jsonb_array_elements(p_items) as items(item)
    where coalesce(jsonb_typeof(item->'drug'), '') <> 'string'
      or coalesce(jsonb_typeof(item->'instructions'), '') <> 'string'
      or nullif(trim(item->>'drug'), '') is null
      or nullif(trim(item->>'instructions'), '') is null
  ) then
    raise exception 'Prescription must contain complete medicines and instructions';
  end if;

  insert into public.prescriptions (
    case_id, doctor_id, doctor_patient_id, pharmacy_organization_id, interim
  ) values (
    p_case_id, (select auth.uid()), p_patient_id, p_pharmacy_id, p_interim
  )
  returning * into created_prescription;

  insert into public.prescription_items (prescription_id, drug, instructions)
  select created_prescription.id, item->>'drug', item->>'instructions'
  from jsonb_array_elements(p_items) as items(item);

  return created_prescription.id;
end;
$$;

revoke execute on function public.create_prescription(uuid, uuid, boolean, jsonb) from public, anon;
grant execute on function public.create_prescription(uuid, uuid, boolean, jsonb) to authenticated;
revoke execute on function public.create_patient_prescription(uuid, uuid, uuid, boolean, jsonb) from public, anon;
grant execute on function public.create_patient_prescription(uuid, uuid, uuid, boolean, jsonb) to authenticated;

create or replace function public.pharmacy_workspace()
returns table (
  prescription_id uuid,
  case_id uuid,
  patient_name text,
  interim boolean,
  status text,
  note text,
  created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select rx.id, rx.case_id, coalesce(dp.display_name, c.patient_name), rx.interim, rx.status, rx.note, rx.created_at
  from public.prescriptions rx
  left join public.cases c on c.id = rx.case_id
  left join public.doctor_patients dp on dp.id = rx.doctor_patient_id
  where public.has_active_role('pharmacy')
    and rx.pharmacy_organization_id = public.current_organization_id()
  order by rx.created_at desc
$$;

create or replace function public.approve_prescription_substitute(p_prescription_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_active_doctor() then
    raise exception 'Doctor account is not active';
  end if;

  update public.prescriptions rx
  set status = 'accepted'
  where rx.id = p_prescription_id
    and rx.doctor_id = (select auth.uid())
    and rx.status = 'substitute';

  if not found then
    raise exception 'No proposed substitute is awaiting approval';
  end if;
end;
$$;

create or replace function public.create_prescription_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recipient record;
begin
  for recipient in
    select m.user_id
    from public.portal_memberships m
    where m.organization_id = new.pharmacy_organization_id
      and m.role = 'pharmacy'
      and m.verification_status = 'active'
  loop
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (recipient.user_id, 'prescription', 'New prescription',
      'A doctor sent a prescription. Sign in to review it.', '/partners?role=pharmacy');
  end loop;
  return new;
end;
$$;

create or replace function public.create_prescription_status_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status is not distinct from new.status then return new; end if;
  insert into public.user_notifications (user_id, event_type, title, body, href)
  values (new.doctor_id, 'prescription_status', 'Prescription updated',
    'A prescription has a new status. Sign in to review it.', '/doctors');
  return new;
end;
$$;

create or replace function public.create_message_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  doctor_id uuid;
  pharmacy_id uuid;
  recipient record;
begin
  select rx.doctor_id, rx.pharmacy_organization_id
  into doctor_id, pharmacy_id
  from public.prescriptions rx
  where rx.id = new.prescription_id;

  if new.sender_id = doctor_id then
    for recipient in
      select m.user_id
      from public.portal_memberships m
      where m.organization_id = pharmacy_id
        and m.role = 'pharmacy'
        and m.verification_status = 'active'
    loop
      insert into public.user_notifications (user_id, event_type, title, body, href)
      values (recipient.user_id, 'message', 'New secure message',
        'A care-team member sent you a message. Sign in to view it.', '/partners?role=pharmacy');
    end loop;
  else
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (doctor_id, 'message', 'New secure message',
      'A care-team member sent you a message. Sign in to view it.', '/doctors');
  end if;
  return new;
end;
$$;

create or replace function public.record_doctor_spend(
  p_source_type text,
  p_source_id uuid,
  p_amount_ngn bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_doctor uuid;
  earning_percentage integer;
  earning_amount bigint;
begin
  if p_source_type not in ('lab', 'pharmacy')
    or p_source_id is null
    or p_amount_ngn is null
    or p_amount_ngn <= 0 then
    raise exception 'Patient spend details are invalid';
  end if;

  if p_source_type = 'lab' then
    if not public.has_active_role('lab') then
      raise exception 'Lab account is not active';
    end if;
    select c.doctor_id into target_doctor
    from public.lab_requests lr
    join public.cases c on c.id = lr.case_id
    where lr.id = p_source_id
      and lr.lab_organization_id = public.current_organization_id()
      and lr.status = 'ready';
  else
    if not public.has_active_role('pharmacy') then
      raise exception 'Pharmacy account is not active';
    end if;
    select rx.doctor_id into target_doctor
    from public.prescriptions rx
    where rx.id = p_source_id
      and rx.pharmacy_organization_id = public.current_organization_id()
      and rx.status = 'dispensed';
  end if;

  if target_doctor is null then
    raise exception 'The completed service could not be linked to a doctor';
  end if;

  select case
    when p_source_type = 'lab' then lab_percentage
    else pharmacy_percentage
  end into earning_percentage
  from public.doctor_earning_rules
  where id = true;

  earning_amount := round(p_amount_ngn * earning_percentage / 100.0)::bigint;

  insert into public.doctor_spending_records (
    doctor_id, source_type, source_id, amount_ngn, percentage, earning_ngn,
    settlement_status, settlement_date
  ) values (
    target_doctor, p_source_type, p_source_id, p_amount_ngn, earning_percentage, earning_amount,
    'pending', current_date
  );
end;
$$;

create or replace function public.doctor_dashboard_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_doctor uuid := (select auth.uid());
  summary jsonb;
  wallet jsonb;
begin
  if target_doctor is null or not public.is_active_doctor() then
    raise exception 'Active doctor access is required';
  end if;

  select jsonb_build_object(
    'cases_total', (select count(*) from public.cases c where c.doctor_id = target_doctor),
    'cases_this_month', (select count(*) from public.cases c where c.doctor_id = target_doctor and c.created_at >= date_trunc('month', now())),
    'active_cases', (select count(*) from public.cases c where c.doctor_id = target_doctor and exists (
      select 1 from public.lab_requests lr where lr.case_id = c.id and lr.status <> 'ready'
    )),
    'completed_cases', (select count(*) from public.cases c where c.doctor_id = target_doctor and exists (
      select 1 from public.lab_requests lr where lr.case_id = c.id and lr.status = 'ready'
    )),
    'prescriptions_total', (select count(*) from public.prescriptions rx where rx.doctor_id = target_doctor),
    'dispensed_prescriptions', (select count(*) from public.prescriptions rx where rx.doctor_id = target_doctor and rx.status = 'dispensed'),
    'patient_profiles', (select count(*) from public.doctor_patients dp where dp.doctor_id = target_doctor),
    'lab_spend_ngn', (select coalesce(sum(amount_ngn) filter (where source_type = 'lab'), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted'),
    'pharmacy_spend_ngn', (select coalesce(sum(amount_ngn) filter (where source_type = 'pharmacy'), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted'),
    'lab_earnings_ngn', (select coalesce(sum(earning_ngn) filter (where source_type = 'lab'), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted'),
    'pharmacy_earnings_ngn', (select coalesce(sum(earning_ngn) filter (where source_type = 'pharmacy'), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted'),
    'earnings_this_month_ngn', (select coalesce(sum(earning_ngn) filter (where created_at >= date_trunc('month', now())), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted'),
    'today_lab_referrals', (select count(*) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted' and settlement_date = current_date and source_type = 'lab'),
    'today_pharmacy_referrals', (select count(*) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted' and settlement_date = current_date and source_type = 'pharmacy'),
    'today_earnings_ngn', (select coalesce(sum(earning_ngn), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted' and settlement_date = current_date),
    'lab_referrals_total', (select count(*) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted' and source_type = 'lab'),
    'pharmacy_referrals_total', (select count(*) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted' and source_type = 'pharmacy'),
    'recent_days', (
      select coalesce(jsonb_agg(to_jsonb(day_row) order by day_row.settlement_date desc), '[]'::jsonb)
      from (
        select settlement_date,
          count(*) filter (where source_type = 'lab') as lab_referrals,
          count(*) filter (where source_type = 'pharmacy') as pharmacy_referrals,
          coalesce(sum(earning_ngn), 0)::bigint as earnings_ngn
        from public.doctor_spending_records
        where doctor_id = target_doctor
          and settlement_status = 'posted'
          and settlement_date >= current_date - 13
        group by settlement_date
        order by settlement_date desc
      ) day_row
    )
  ) into summary;

  select public.doctor_wallet_summary() into wallet;

  return summary || jsonb_build_object(
    'wallet_available_ngn', wallet->'available_ngn',
    'minimum_reserve_ngn', wallet->'minimum_reserve_ngn',
    'minimum_reserve_usd', wallet->'minimum_reserve_usd',
    'usd_ngn_rate', wallet->'usd_ngn_rate',
    'max_withdrawable_ngn', wallet->'max_withdrawable_ngn',
    'lab_percentage', wallet->'lab_percentage',
    'pharmacy_percentage', wallet->'pharmacy_percentage',
    'recent_earnings', (
      select coalesce(jsonb_agg(to_jsonb(earning_row) order by earning_row.created_at desc), '[]'::jsonb)
      from (
        select source_type, amount_ngn, earning_ngn, percentage, created_at
        from public.doctor_spending_records
        where doctor_id = target_doctor
          and settlement_status = 'posted'
        order by created_at desc
        limit 8
      ) earning_row
    )
  );
end;
$$;

drop policy if exists "Doctors upload files to their own cases" on storage.objects;
create policy "Doctors upload files to their own cases"
on storage.objects for insert to authenticated with check (
  bucket_id = 'care-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.is_active_doctor()
  and (
    exists (
      select 1 from public.cases c
      where c.id::text = (storage.foldername(name))[2]
        and c.doctor_id = (select auth.uid())
    )
    or exists (
      select 1 from public.prescriptions rx
      where rx.id::text = (storage.foldername(name))[2]
        and rx.doctor_id = (select auth.uid())
    )
  )
);

drop policy if exists "Case participants read attached files" on storage.objects;
create policy "Case participants read attached files"
on storage.objects for select to authenticated using (
  bucket_id = 'care-files'
  and exists (
    select 1 from public.attachments a
    where a.object_path = name
      and (
        (a.case_id is not null and public.can_access_case(a.case_id))
        or (a.prescription_id is not null and exists (
          select 1 from public.prescriptions rx
          where rx.id = a.prescription_id and (
            (public.is_active_doctor() and rx.doctor_id = (select auth.uid()))
            or (public.has_active_role('pharmacy') and rx.pharmacy_organization_id = public.current_organization_id())
          )
        ))
      )
  )
);
