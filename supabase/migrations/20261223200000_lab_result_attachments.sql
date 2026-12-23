drop policy if exists "Case participants read attachment metadata" on public.attachments;
create policy "Case participants read attachment metadata"
on public.attachments for select to authenticated using (
  (attachments.case_id is not null and (
    public.can_access_case(attachments.case_id)
    or (
      public.has_active_role('lab')
      and exists (
        select 1 from public.lab_requests lr
        where lr.case_id = attachments.case_id
          and lr.lab_organization_id = public.current_organization_id()
      )
    )
  ))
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
  (
    public.is_active_doctor()
    and (
      (attachments.case_id is not null and exists (
        select 1 from public.cases c
        where c.id = attachments.case_id and c.doctor_id = (select auth.uid())
      ))
      or (prescription_id is not null and exists (
        select 1 from public.prescriptions rx
        where rx.id = prescription_id and rx.doctor_id = (select auth.uid())
      ))
    )
  )
  or (
    public.has_active_role('lab')
    and attachments.case_id is not null
    and exists (
      select 1 from public.lab_requests lr
      where lr.case_id = attachments.case_id
        and lr.lab_organization_id = public.current_organization_id()
        and lr.status in ('processing', 'ready')
    )
  )
);

drop policy if exists "Doctors upload files to their own cases" on storage.objects;
create policy "Doctors upload files to their own cases"
on storage.objects for insert to authenticated with check (
  bucket_id = 'care-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and (
    (
      public.is_active_doctor()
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
    )
    or (
      public.has_active_role('lab')
      and exists (
        select 1 from public.lab_requests lr
        where lr.case_id::text = (storage.foldername(name))[2]
          and lr.lab_organization_id = public.current_organization_id()
          and lr.status in ('processing', 'ready')
      )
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
        (a.case_id is not null and (
          public.can_access_case(a.case_id)
          or (
            public.has_active_role('lab')
            and exists (
              select 1 from public.lab_requests lr
              where lr.case_id = a.case_id
                and lr.lab_organization_id = public.current_organization_id()
            )
          )
        ))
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
