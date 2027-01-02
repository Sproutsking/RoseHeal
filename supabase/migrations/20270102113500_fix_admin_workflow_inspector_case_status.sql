create or replace function public.admin_workflow_inspector()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('view_dashboard') then
    raise exception 'Administrator dashboard access is required';
  end if;

  return jsonb_build_object(
    'cases', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'patient_name', c.patient_name, 'status', 'In progress',
        'urgent', c.urgent, 'created_at', c.created_at, 'clinical_notes', c.clinical_notes
      ) order by c.created_at desc)
      from public.cases c
    ), '[]'::jsonb),
    'lab_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', lr.id, 'request_code', lr.request_code, 'status', lr.status,
        'tests', lr.tests, 'lab_id', lr.lab_id, 'case_id', lr.case_id,
        'patient_name', c.patient_name, 'doctor_name', doctor.display_name,
        'doctor_email', doctor.contact_email, 'created_at', lr.created_at
      ) order by lr.created_at desc)
      from public.lab_requests lr
      join public.cases c on c.id = lr.case_id
      left join public.profiles doctor on doctor.id = c.doctor_id
    ), '[]'::jsonb),
    'prescriptions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', rx.id, 'status', rx.status, 'interim', rx.interim,
        'pharmacy_organization_id', rx.pharmacy_organization_id,
        'case_id', rx.case_id, 'doctor_patient_id', rx.doctor_patient_id,
        'patient_name', coalesce(dp.display_name, c.patient_name, 'Patient'),
        'doctor_name', doctor.display_name, 'doctor_email', doctor.contact_email,
        'note', rx.note, 'created_at', rx.created_at,
        'items', coalesce((
          select jsonb_agg(jsonb_build_object('drug', ri.drug, 'instructions', ri.instructions) order by ri.id)
          from public.prescription_items ri where ri.prescription_id = rx.id
        ), '[]'::jsonb)
      ) order by rx.created_at desc)
      from public.prescriptions rx
      left join public.doctor_patients dp on dp.id = rx.doctor_patient_id
      left join public.cases c on c.id = rx.case_id
      left join public.profiles doctor on doctor.id = rx.doctor_id
    ), '[]'::jsonb),
    'doctor_accounts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pm.user_id, 'display_name', p.display_name, 'email', p.contact_email,
        'license_number', p.license_number, 'verification_status', pm.verification_status,
        'created_at', pm.created_at
      ) order by pm.created_at desc)
      from public.portal_memberships pm
      join public.profiles p on p.id = pm.user_id
      where pm.role = 'doctor'
    ), '[]'::jsonb),
    'partner_accounts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'name', o.name, 'role', o.role, 'active', o.active,
        'slug', o.slug, 'created_at', o.created_at
      ) order by o.created_at desc)
      from public.organizations o where o.role in ('lab', 'pharmacy')
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_workflow_inspector() from public, anon;
grant execute on function public.admin_workflow_inspector() to authenticated;
