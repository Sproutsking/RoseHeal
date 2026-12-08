create or replace function public.my_available_portals()
returns table (portal_key text)
language sql
stable
security definer
set search_path = ''
as $$
  select case p.role
      when 'doctor' then 'doctor'
      when 'lab' then 'lab'
      when 'pharmacy' then 'pharmacy'
    end
  from public.profiles p
  where p.id = (select auth.uid())

  union

  select 'admin'
  where exists (
    select 1
    from public.admin_memberships m
    where m.user_id = (select auth.uid())
  )
$$;

revoke all on function public.my_available_portals() from public, anon;
grant execute on function public.my_available_portals() to authenticated;
