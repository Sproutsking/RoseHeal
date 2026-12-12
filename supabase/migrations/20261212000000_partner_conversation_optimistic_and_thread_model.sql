alter table public.partner_messages
add column if not exists edited_at timestamptz;

create or replace function public.ensure_doctor_partner_conversations()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  current_org uuid := public.current_organization_id();
begin
  if current_user_id is null then
    raise exception 'Sign in before opening conversations';
  end if;

  if public.is_active_doctor() then
    insert into public.partner_conversations (
      doctor_id, organization_id, conversation_type
    )
    select current_user_id, o.id, 'doctor_partner'
    from public.organizations o
    where o.role in ('lab', 'pharmacy')
      and o.active
    on conflict do nothing;
  elsif current_org is not null and public.has_active_role(
    (select role from public.organizations where id = current_org)
  ) then
    insert into public.partner_conversations (
      organization_id, counterpart_organization_id, conversation_type
    )
    select current_org, o.id, 'partner_partner'
    from public.organizations o
    where o.role in ('lab', 'pharmacy')
      and o.active
      and o.id <> current_org
    on conflict do nothing;

    insert into public.partner_conversations (
      doctor_id, organization_id, conversation_type
    )
    select p.id, current_org, 'doctor_partner'
    from public.profiles p
    where p.role = 'doctor'
      and p.verification_status = 'active'
    on conflict do nothing;
  end if;

  insert into public.partner_conversations (
    owner_user_id, conversation_type, support_key
  ) values (
    current_user_id, 'support', 'roseheal-support'
  )
  on conflict do nothing;
end;
$$;

create function public.update_partner_message(p_message_id uuid, p_body text)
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
    and sender_id = current_user_id;

  if not found then
    raise exception 'Only the sender can edit this message';
  end if;
end;
$$;

create function public.delete_partner_message(p_message_id uuid)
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
    and sender_id = current_user_id;

  if not found then
    raise exception 'Only the sender can delete this message';
  end if;
end;
$$;

revoke all on function public.update_partner_message(uuid, text) from public, anon, authenticated;
revoke all on function public.delete_partner_message(uuid) from public, anon, authenticated;
grant execute on function public.update_partner_message(uuid, text) to authenticated;
grant execute on function public.delete_partner_message(uuid) to authenticated;
