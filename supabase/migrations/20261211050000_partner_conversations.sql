create table public.partner_conversations (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.profiles (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (doctor_id, organization_id)
);

create table public.partner_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.partner_conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);

create index partner_conversations_doctor_updated_idx
on public.partner_conversations (doctor_id, updated_at desc);
create index partner_conversations_org_updated_idx
on public.partner_conversations (organization_id, updated_at desc);
create index partner_messages_conversation_created_idx
on public.partner_messages (conversation_id, created_at);

alter table public.partner_conversations enable row level security;
alter table public.partner_messages enable row level security;

grant select on public.partner_conversations to authenticated;
grant select on public.partner_messages to authenticated;

create policy "Doctor and partner users read their conversations"
on public.partner_conversations for select to authenticated
using (
  doctor_id = (select auth.uid())
  or organization_id = public.current_organization_id()
);

create policy "Doctor and partner users read conversation messages"
on public.partner_messages for select to authenticated
using (
  exists (
    select 1
    from public.partner_conversations c
    where c.id = conversation_id
      and (
        c.doctor_id = (select auth.uid())
        or c.organization_id = public.current_organization_id()
      )
  )
);

create function public.ensure_doctor_partner_conversations()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_active_doctor() then
    raise exception 'Active doctor access is required';
  end if;

  insert into public.partner_conversations (doctor_id, organization_id)
  select (select auth.uid()), o.id
  from public.organizations o
  where o.role in ('lab', 'pharmacy')
    and o.active
  on conflict (doctor_id, organization_id) do nothing;
end;
$$;

create function public.send_partner_message(p_conversation_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  message_id uuid;
  target_conversation public.partner_conversations;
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
      doctor_id = (select auth.uid())
      or organization_id = public.current_organization_id()
    )
  for update;

  if not found then
    raise exception 'Conversation is not available';
  end if;

  if target_conversation.doctor_id = (select auth.uid()) then
    if not public.is_active_doctor() then
      raise exception 'Active doctor access is required';
    end if;
  else
    if not public.has_active_role(
      (select role from public.organizations where id = target_conversation.organization_id)
    ) then
      raise exception 'Active partner access is required';
    end if;
  end if;

  insert into public.partner_messages (conversation_id, sender_id, body)
  values (p_conversation_id, (select auth.uid()), btrim(p_body))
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
