alter table public.partner_messages
  add column if not exists attachments jsonb not null default '[]'::jsonb;

alter table public.partner_messages
  drop constraint if exists partner_messages_body_check,
  add constraint partner_messages_body_check check (
    length(btrim(body)) between 1 and 4000
    or (
      length(btrim(body)) = 0
      and jsonb_typeof(attachments) = 'array'
      and jsonb_array_length(attachments) > 0
    )
  ),
  add constraint partner_messages_attachments_check check (
    case
      when jsonb_typeof(attachments) = 'array' then jsonb_array_length(attachments) <= 8
      else false
    end
  );

alter table public.messages
  add column if not exists attachments jsonb not null default '[]'::jsonb;

alter table public.messages
  drop constraint if exists messages_body_check,
  add constraint messages_body_check check (
    length(body) between 1 and 4000
    or (
      length(btrim(body)) = 0
      and jsonb_typeof(attachments) = 'array'
      and jsonb_array_length(attachments) > 0
    )
  ),
  add constraint messages_attachments_check check (
    case
      when jsonb_typeof(attachments) = 'array' then jsonb_array_length(attachments) <= 8
      else false
    end
  );

create or replace function public.can_access_private_chat_target(p_target_id uuid, p_target_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    exists (
      select 1
      from public.partner_conversations c
      where p_target_type = 'partner'
        and c.id = p_target_id
        and (
          (
            c.conversation_type = 'doctor_partner'
            and c.doctor_id = (select auth.uid())
            and public.is_active_doctor()
          )
          or (
            c.conversation_type = 'doctor_partner'
            and c.organization_id = public.current_organization_id()
            and public.has_active_role(
              (select o.role from public.organizations o where o.id = c.organization_id)
            )
          )
          or (
            c.conversation_type = 'partner_partner'
            and (
              c.organization_id = public.current_organization_id()
              or c.counterpart_organization_id = public.current_organization_id()
            )
            and public.has_active_role(
              (select o.role from public.organizations o where o.id = public.current_organization_id())
            )
          )
          or (
            c.conversation_type = 'support'
            and c.owner_user_id = (select auth.uid())
            and (
              public.is_active_doctor()
              or public.has_active_role('lab')
              or public.has_active_role('pharmacy')
            )
          )
          or (
            c.conversation_type = 'support'
            and public.admin_has_capability('manage_support')
          )
        )
    )
    or exists (
      select 1
      from public.prescriptions rx
      where p_target_type = 'prescription'
        and rx.id = p_target_id
        and (
          (public.is_active_doctor() and rx.doctor_id = (select auth.uid()))
          or (
            public.has_active_role('pharmacy')
            and rx.pharmacy_organization_id = public.current_organization_id()
          )
        )
    );
$$;

revoke all on function public.can_access_private_chat_target(uuid, text) from public, anon;
grant execute on function public.can_access_private_chat_target(uuid, text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-files', 'chat-files', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Participants send messages as themselves" on public.messages;
create policy "Participants send messages as themselves"
on public.messages for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and exists (
    select 1
    from public.prescriptions rx
    where rx.id = prescription_id
      and (
        (public.is_active_doctor() and rx.doctor_id = (select auth.uid()))
        or (
          public.has_active_role('pharmacy')
          and rx.pharmacy_organization_id = public.current_organization_id()
        )
      )
  )
  and case
    when jsonb_typeof(attachments) = 'array' then
      jsonb_array_length(attachments) <= 8
      and not exists (
        select 1
        from jsonb_array_elements(attachments) attachment
        where jsonb_typeof(attachment.value) <> 'object'
          or nullif(btrim(attachment.value->>'name'), '') is null
          or length(attachment.value->>'name') > 255
          or attachment.value->>'content_type' is null
          or attachment.value->>'content_type' not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
          or coalesce(attachment.value->>'object_path', '') not like
            (select auth.uid())::text || '/prescription/' || prescription_id::text || '/%'
          or not (coalesce(attachment.value->>'byte_size', '') ~ '^[0-9]+$')
          or case
            when coalesce(attachment.value->>'byte_size', '') ~ '^[0-9]+$'
              then (attachment.value->>'byte_size')::bigint not between 1 and 10485760
            else true
          end
      )
    else false
  end
);

create policy "Participants upload private chat files"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'chat-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and case
    when (storage.foldername(name))[2] in ('partner', 'prescription')
      and (storage.foldername(name))[3] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then public.can_access_private_chat_target(((storage.foldername(name))[3])::uuid, (storage.foldername(name))[2])
    else false
  end
);

create policy "Participants read private chat files"
on storage.objects for select to authenticated
using (
  bucket_id = 'chat-files'
  and (
    exists (
      select 1
      from public.partner_messages pm
      where pm.attachments @> jsonb_build_array(jsonb_build_object('object_path', storage.objects.name))
        and public.can_access_private_chat_target(pm.conversation_id, 'partner')
    )
    or exists (
      select 1
      from public.messages m
      where m.attachments @> jsonb_build_array(jsonb_build_object('object_path', storage.objects.name))
        and public.can_access_private_chat_target(m.prescription_id, 'prescription')
    )
  )
);

create policy "Participants remove their private chat uploads"
on storage.objects for delete to authenticated
using (
  bucket_id = 'chat-files'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and case
    when (storage.foldername(name))[2] in ('partner', 'prescription')
      and (storage.foldername(name))[3] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then public.can_access_private_chat_target(((storage.foldername(name))[3])::uuid, (storage.foldername(name))[2])
    else false
  end
);

drop function if exists public.send_partner_message(uuid, text);

create function public.send_partner_message(
  p_conversation_id uuid,
  p_body text,
  p_attachments jsonb
)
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
  clean_body text := btrim(coalesce(p_body, ''));
  clean_attachments jsonb;
begin
  if p_conversation_id is null
    or length(clean_body) > 4000 then
    raise exception 'Message details are invalid';
  end if;
  if jsonb_typeof(coalesce(p_attachments, '[]'::jsonb)) <> 'array' then
    raise exception 'Message details are invalid';
  end if;
  if jsonb_array_length(coalesce(p_attachments, '[]'::jsonb)) > 8 then
    raise exception 'Message details are invalid';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) attachment
    where jsonb_typeof(attachment.value) <> 'object'
      or nullif(btrim(attachment.value->>'name'), '') is null
      or length(attachment.value->>'name') > 255
      or attachment.value->>'content_type' is null
      or attachment.value->>'content_type' not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
      or coalesce(attachment.value->>'object_path', '') not like current_user_id::text || '/partner/' || p_conversation_id::text || '/%'
      or not (coalesce(attachment.value->>'byte_size', '') ~ '^[0-9]+$')
      or case
        when coalesce(attachment.value->>'byte_size', '') ~ '^[0-9]+$'
          then (attachment.value->>'byte_size')::bigint not between 1 and 10485760
        else true
      end
      or not exists (
        select 1 from storage.objects object
        where object.bucket_id = 'chat-files'
          and object.name = attachment.value->>'object_path'
      )
  ) then
    raise exception 'One or more attachments are invalid';
  end if;

  if (
    select count(distinct attachment.value->>'object_path')
    from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) attachment
  ) <> jsonb_array_length(coalesce(p_attachments, '[]'::jsonb)) then
    raise exception 'Duplicate attachments are not allowed';
  end if;

  select coalesce(
    jsonb_agg(jsonb_build_object(
      'id', gen_random_uuid(),
      'name', attachment.value->>'name',
      'object_path', attachment.value->>'object_path',
      'content_type', attachment.value->>'content_type',
      'byte_size', (attachment.value->>'byte_size')::bigint
    )),
    '[]'::jsonb
  )
  into clean_attachments
  from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) attachment;

  if clean_body = '' and jsonb_array_length(clean_attachments) = 0 then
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

  insert into public.partner_messages (conversation_id, sender_id, body, attachments)
  values (p_conversation_id, current_user_id, clean_body, clean_attachments)
  returning id into message_id;

  update public.partner_conversations
  set updated_at = now()
  where id = p_conversation_id;

  return message_id;
end;
$$;

revoke all on function public.send_partner_message(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.send_partner_message(uuid, text, jsonb) to authenticated;

drop function if exists public.admin_list_support_messages(uuid, integer);

create function public.admin_list_support_messages(
  p_conversation_id uuid,
  p_limit integer default 100
)
returns table (
  message_id uuid,
  sender_id uuid,
  sender_name text,
  is_admin boolean,
  body text,
  created_at timestamptz,
  edited_at timestamptz,
  attachments jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_support') then
    raise exception 'Support inbox access is required';
  end if;
  if not exists (
    select 1
    from public.partner_conversations c
    where c.id = p_conversation_id
      and c.conversation_type = 'support'
      and exists (
        select 1
        from public.portal_memberships supported_user
        where supported_user.user_id = c.owner_user_id
          and supported_user.role in ('doctor', 'lab', 'pharmacy')
      )
  ) then
    raise exception 'The support conversation is not available';
  end if;

  return query
  select message.id,
         message.sender_id,
         coalesce(
           nullif(btrim(admin_profile.display_name), ''),
           nullif(btrim(partner_profile.display_name), ''),
           nullif(sender.raw_user_meta_data->>'full_name', ''),
           sender.email,
           case when admin_member.user_id is not null then 'RoseHeal Support' else 'Partner' end
         )::text,
         admin_member.user_id is not null,
         message.body,
         message.created_at,
         message.edited_at,
         message.attachments
  from (
    select m.*
    from public.partner_messages m
    where m.conversation_id = p_conversation_id
    order by m.created_at desc
    limit greatest(1, least(coalesce(p_limit, 100), 200))
  ) message
  left join auth.users sender on sender.id = message.sender_id
  left join public.admin_memberships admin_member on admin_member.user_id = message.sender_id
  left join public.admin_profiles admin_profile on admin_profile.user_id = message.sender_id
  left join public.profiles partner_profile on partner_profile.id = message.sender_id
  order by message.created_at asc;
end;
$$;

revoke all on function public.admin_list_support_messages(uuid, integer) from public, anon;
grant execute on function public.admin_list_support_messages(uuid, integer) to authenticated;

drop function if exists public.admin_send_support_message(uuid, text);

create function public.admin_send_support_message(
  p_conversation_id uuid,
  p_body text,
  p_attachments jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_owner_id uuid;
  target_role text;
  message_id uuid;
  read_through timestamptz;
  notification_href text;
  current_user_id uuid := (select auth.uid());
  clean_body text := btrim(coalesce(p_body, ''));
  clean_attachments jsonb;
begin
  if not public.admin_has_capability('manage_support') then
    raise exception 'Support inbox access is required';
  end if;
  if p_conversation_id is null
    or length(clean_body) > 4000 then
    raise exception 'Message details are invalid';
  end if;
  if jsonb_typeof(coalesce(p_attachments, '[]'::jsonb)) <> 'array' then
    raise exception 'Message details are invalid';
  end if;
  if jsonb_array_length(coalesce(p_attachments, '[]'::jsonb)) > 8 then
    raise exception 'Message details are invalid';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) attachment
    where jsonb_typeof(attachment.value) <> 'object'
      or nullif(btrim(attachment.value->>'name'), '') is null
      or length(attachment.value->>'name') > 255
      or attachment.value->>'content_type' is null
      or attachment.value->>'content_type' not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
      or coalesce(attachment.value->>'object_path', '') not like current_user_id::text || '/partner/' || p_conversation_id::text || '/%'
      or not (coalesce(attachment.value->>'byte_size', '') ~ '^[0-9]+$')
      or case
        when coalesce(attachment.value->>'byte_size', '') ~ '^[0-9]+$'
          then (attachment.value->>'byte_size')::bigint not between 1 and 10485760
        else true
      end
      or not exists (
        select 1
        from storage.objects object
        where object.bucket_id = 'chat-files'
          and object.name = attachment.value->>'object_path'
      )
  ) then
    raise exception 'One or more attachments are invalid';
  end if;

  if (
    select count(distinct attachment.value->>'object_path')
    from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) attachment
  ) <> jsonb_array_length(coalesce(p_attachments, '[]'::jsonb)) then
    raise exception 'Duplicate attachments are not allowed';
  end if;

  select coalesce(
    jsonb_agg(jsonb_build_object(
      'id', gen_random_uuid(),
      'name', attachment.value->>'name',
      'object_path', attachment.value->>'object_path',
      'content_type', attachment.value->>'content_type',
      'byte_size', (attachment.value->>'byte_size')::bigint
    )),
    '[]'::jsonb
  )
  into clean_attachments
  from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) attachment;

  if clean_body = '' and jsonb_array_length(clean_attachments) = 0 then
    raise exception 'Message details are invalid';
  end if;

  select c.owner_user_id into target_owner_id
  from public.partner_conversations c
  where c.id = p_conversation_id
    and c.conversation_type = 'support'
  for update;
  if target_owner_id is null then
    raise exception 'The support conversation is not available';
  end if;

  select membership.role into target_role
  from public.portal_memberships membership
  where membership.user_id = target_owner_id
    and membership.role in ('doctor', 'lab', 'pharmacy')
  order by case membership.role when 'doctor' then 0 when 'lab' then 1 else 2 end,
           membership.created_at desc
  limit 1;
  if target_role is null then
    raise exception 'The support user has no clinical or partner workspace';
  end if;
  notification_href := case target_role
    when 'doctor' then '/doctors'
    when 'lab' then '/partners?role=lab'
    when 'pharmacy' then '/partners?role=pharmacy'
  end;

  insert into public.partner_messages (conversation_id, sender_id, body, attachments)
  values (p_conversation_id, current_user_id, clean_body, clean_attachments)
  returning id into message_id;

  update public.partner_conversations
  set updated_at = now()
  where id = p_conversation_id;

  select created_at into read_through
  from public.partner_messages
  where id = message_id;
  insert into public.admin_support_thread_reads (conversation_id, admin_id, last_read_at)
  values (p_conversation_id, current_user_id, read_through)
  on conflict (conversation_id, admin_id)
  do update set last_read_at = greatest(
    public.admin_support_thread_reads.last_read_at,
    excluded.last_read_at
  );

  insert into public.user_notifications (user_id, event_type, title, body, href)
  values (
    target_owner_id,
    'message',
    'New reply from RoseHeal Support',
    'RoseHeal Support replied to your message.',
    notification_href
  );

  perform public.write_admin_audit(
    'support_reply_sent',
    target_owner_id,
    jsonb_build_object('conversation_id', p_conversation_id)
  );

  return message_id;
end;
$$;

revoke all on function public.admin_send_support_message(uuid, text, jsonb) from public, anon;
grant execute on function public.admin_send_support_message(uuid, text, jsonb) to authenticated;
