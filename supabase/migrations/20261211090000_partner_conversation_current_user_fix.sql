grant select on public.partner_conversations to anon;
grant select on public.partner_messages to anon;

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
  end if;

  insert into public.partner_conversations (
    owner_user_id, conversation_type, support_key
  ) values (
    current_user_id, 'support', 'roseheal-support'
  )
  on conflict do nothing;
end;
$$;

create or replace function public.send_partner_message(p_conversation_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  message_id uuid;
  target_conversation public.partner_conversations;
  current_user_id uuid := (select auth.uid());
  current_org uuid := public.current_organization_id();
begin
  if p_conversation_id is null
    or nullif(btrim(p_body), '') is null
    or length(btrim(p_body)) > 4000 then
    raise exception 'Message details are invalid';
  end if;

  select * into target_conversation
  from public.partner_conversations
  where id = p_conversation_id
    and (
      (conversation_type = 'doctor_partner'
        and (doctor_id = current_user_id or organization_id = current_org))
      or
      (conversation_type = 'partner_partner'
        and (organization_id = current_org or counterpart_organization_id = current_org))
      or
      (conversation_type = 'support'
        and owner_user_id = current_user_id)
    )
  for update;

  if not found then
    raise exception 'Conversation is not available';
  end if;

  if target_conversation.conversation_type = 'support' then
    if not (public.is_active_doctor() or public.has_active_role('lab') or public.has_active_role('pharmacy')) then
      raise exception 'Active account access is required';
    end if;
  elsif target_conversation.conversation_type = 'doctor_partner'
    and target_conversation.doctor_id = current_user_id then
    if not public.is_active_doctor() then
      raise exception 'Active doctor access is required';
    end if;
  elsif target_conversation.conversation_type = 'partner_partner'
    or target_conversation.conversation_type = 'doctor_partner' then
    if not public.has_active_role(
      (select role from public.organizations where id = current_org)
    ) then
      raise exception 'Active partner access is required';
    end if;
  end if;

  insert into public.partner_messages (conversation_id, sender_id, body)
  values (p_conversation_id, current_user_id, btrim(p_body))
  returning id into message_id;

  update public.partner_conversations
  set updated_at = now()
  where id = p_conversation_id;

  return message_id;
end;
$$;

revoke all on function public.ensure_doctor_partner_conversations() from public, anon, authenticated;
revoke all on function public.send_partner_message(uuid, text) from public, anon, authenticated;
grant execute on function public.ensure_doctor_partner_conversations() to authenticated;
grant execute on function public.send_partner_message(uuid, text) to authenticated;
