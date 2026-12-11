create policy "Partners see doctor names in their conversations"
on public.profiles for select to authenticated
using (
  role = 'doctor'
  and exists (
    select 1
    from public.partner_conversations c
    where c.doctor_id = profiles.id
      and c.organization_id = public.current_organization_id()
  )
);
