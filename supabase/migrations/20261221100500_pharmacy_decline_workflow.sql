alter table public.prescriptions
  drop constraint if exists prescriptions_status_check,
  add constraint prescriptions_status_check
    check (status in ('sent', 'accepted', 'substitute', 'rejected', 'dispensed'));

create or replace function public.update_prescription_status(
  p_prescription_id uuid,
  p_status text,
  p_note text default ''
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_status text;
begin
  if not public.has_active_role('pharmacy') then
    raise exception 'Pharmacy account is not active';
  end if;
  if p_status = 'rejected' and nullif(btrim(p_note), '') is null then
    raise exception 'Provide a reason when declining a prescription';
  end if;
  if p_status = 'rejected' and length(btrim(p_note)) > 500 then
    raise exception 'The decline reason must be 500 characters or fewer';
  end if;

  select status into current_status
  from public.prescriptions
  where id = p_prescription_id
    and pharmacy_organization_id = public.current_organization_id()
  for update;
  if not found then
    raise exception 'Prescription is not assigned to this pharmacy';
  end if;

  if (p_status = 'substitute' and current_status = 'sent' and length(btrim(p_note)) > 0)
    or (p_status = 'accepted' and current_status = 'sent')
    or (p_status = 'rejected' and current_status = 'sent')
    or (p_status = 'dispensed' and current_status = 'accepted') then
    update public.prescriptions
    set status = p_status,
        note = case when p_status in ('substitute', 'rejected') then btrim(p_note) else note end
    where id = p_prescription_id;
    if p_status = 'substitute' then
      insert into public.messages (prescription_id, sender_id, body)
      values (p_prescription_id, (select auth.uid()), 'Proposed substitute: ' || btrim(p_note));
    elsif p_status = 'rejected' then
      insert into public.messages (prescription_id, sender_id, body)
      values (p_prescription_id, (select auth.uid()), 'Prescription declined: ' || btrim(p_note));
    end if;
  else
    raise exception 'Prescription status transition is not allowed';
  end if;
end;
$$;
