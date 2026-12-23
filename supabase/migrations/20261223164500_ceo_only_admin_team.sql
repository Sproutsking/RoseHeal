do $$
declare
  owner_count integer;
begin
  select count(*)
  into owner_count
  from public.admin_memberships m
  join public.admin_tiers t on t.id = m.tier_id
  where t.preset = 'owner';

  if owner_count <> 1 then
    raise exception 'CEO protection requires exactly one existing owner-tier administrator; reconcile owner accounts before applying this migration';
  end if;
end;
$$;

create table public.admin_platform_control (
  singleton boolean primary key default true check (singleton),
  ceo_user_id uuid not null references auth.users (id) on delete restrict,
  updated_at timestamptz not null default now()
);

alter table public.admin_platform_control enable row level security;
revoke all on table public.admin_platform_control from public, anon, authenticated;

insert into public.admin_platform_control (singleton, ceo_user_id)
select true, m.user_id
from public.admin_memberships m
join public.admin_tiers t on t.id = m.tier_id
where t.preset = 'owner';

create function public.sync_admin_platform_ceo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_count integer;
  sole_owner_id uuid;
begin
  select count(*)
  into owner_count
  from public.admin_memberships m
  join public.admin_tiers t on t.id = m.tier_id
  where t.preset = 'owner';

  if owner_count = 1 then
    select m.user_id
    into sole_owner_id
    from public.admin_memberships m
    join public.admin_tiers t on t.id = m.tier_id
    where t.preset = 'owner';

    update public.admin_platform_control
    set ceo_user_id = sole_owner_id,
        updated_at = now()
    where singleton
      and ceo_user_id is distinct from sole_owner_id;
  end if;
  return null;
end;
$$;

revoke all on function public.sync_admin_platform_ceo() from public, anon, authenticated;

create trigger sync_admin_platform_ceo
after insert or update or delete on public.admin_memberships
for each statement execute function public.sync_admin_platform_ceo();

create or replace function public.admin_has_capability(p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal' = 'aal2', false)
    and case
      when public.current_admin_preset() = 'owner' then
        exists (
          select 1
          from public.admin_platform_control control
          where control.singleton
            and control.ceo_user_id = (select auth.uid())
        )
        and p_capability in (
          'view_dashboard',
          'review_doctors',
          'view_activity',
          'manage_team',
          'manage_tiers',
          'manage_support',
          'manage_partner_access',
          'manage_doctor_operations'
        )
      when p_capability in ('manage_team', 'manage_tiers') then false
      else exists (
        select 1
        from public.admin_memberships m
        join public.admin_tiers t on t.id = m.tier_id
        where m.user_id = (select auth.uid())
          and p_capability = any(t.capabilities)
      )
    end
$$;

create or replace function public.admin_get_context()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when public.current_admin_preset() is null then null
    when public.current_admin_preset() = 'owner'
      and not exists (
        select 1
        from public.admin_platform_control control
        where control.singleton
          and control.ceo_user_id = (select auth.uid())
      ) then null
    else jsonb_build_object(
      'tier_name', (select t.name
        from public.admin_memberships m
        join public.admin_tiers t on t.id = m.tier_id
        where m.user_id = (select auth.uid())),
      'preset', public.current_admin_preset(),
      'mfa_required', coalesce(auth.jwt() ->> 'aal', '') <> 'aal2',
      'can_view_dashboard', public.admin_has_capability('view_dashboard'),
      'can_review_doctors', public.admin_has_capability('review_doctors'),
      'can_view_activity', public.admin_has_capability('view_activity'),
      'can_manage_team', public.admin_has_capability('manage_team'),
      'can_manage_tiers', public.current_admin_preset() = 'owner'
        and public.admin_has_capability('manage_tiers'),
      'can_manage_support', public.admin_has_capability('manage_support'),
      'can_manage_partner_access', public.admin_has_capability('manage_partner_access'),
      'can_manage_doctor_operations', public.admin_has_capability('manage_doctor_operations')
    )
  end
$$;
