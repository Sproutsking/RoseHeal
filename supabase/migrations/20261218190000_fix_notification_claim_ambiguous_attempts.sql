create or replace function public.notification_claim_deliveries(p_limit integer default 50)
returns table (
  delivery_id uuid,
  notification_id uuid,
  user_id uuid,
  channel text,
  title text,
  body text,
  href text,
  email text,
  attempts integer
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role is required';
  end if;

  update public.notification_deliveries as d
  set status = case when d.attempts >= 5 then 'failed' else 'retry' end,
      next_attempt_at = now(),
      last_error = 'A previous notification worker attempt timed out.',
      updated_at = now()
  where d.status = 'processing'
    and d.updated_at < now() - interval '15 minutes';

  return query
  with candidates as (
    select d.id
    from public.notification_deliveries as d
    where d.status in ('pending', 'retry')
      and d.attempts < 5
      and d.next_attempt_at <= now()
      and (
        (d.channel = 'email' and d.force_email)
        or exists (
          select 1
          from public.notification_preferences as p
          where p.user_id = d.user_id
            and ((d.channel = 'email' and p.email_enabled) or (d.channel = 'push' and p.push_enabled))
        )
      )
      and exists (
        select 1
        from public.user_notifications as n
        where n.id = d.notification_id
          and n.created_at > now() - interval '7 days'
      )
    order by d.next_attempt_at, d.id
    limit greatest(1, least(coalesce(p_limit, 50), 100))
    for update skip locked
  ),
  claimed as (
    update public.notification_deliveries as d
    set status = 'processing',
        attempts = d.attempts + 1,
        updated_at = now()
    from candidates as c
    where d.id = c.id
    returning d.id, d.notification_id, d.user_id, d.channel, d.attempts
  )
  select c.id, n.id, c.user_id, c.channel, n.title, n.body, n.href, u.email::text, c.attempts
  from claimed as c
  join public.user_notifications as n on n.id = c.notification_id
  join auth.users as u on u.id = c.user_id;
end;
$$;

revoke all on function public.notification_claim_deliveries(integer) from public, anon, authenticated;
grant execute on function public.notification_claim_deliveries(integer) to service_role;
