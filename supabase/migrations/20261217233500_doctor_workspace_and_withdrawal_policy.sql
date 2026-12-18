alter table public.doctor_earning_rules
  add column require_verified_mcdn_for_withdrawals boolean not null default true;

alter table public.admin_audit_log
  drop constraint if exists admin_audit_log_action_check,
  add constraint admin_audit_log_action_check
  check (action in (
    'tier_created', 'tier_updated', 'team_member_added', 'team_tier_changed',
    'team_member_removed', 'doctor_approved', 'ownership_transferred',
    'partner_site_updated', 'partner_user_invited', 'partner_user_updated',
    'clinical_account_deleted', 'clinical_access_removed',
    'doctor_withdrawal_policy_updated'
  ));

create or replace function public.is_active_doctor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_role() = 'doctor'
    and exists (
      select 1
      from public.portal_memberships m
      join public.profiles p on p.id = m.user_id
      where m.user_id = (select auth.uid())
        and m.role = 'doctor'
        and m.verification_status in ('pending', 'active')
        and (coalesce(p.security_method not in ('authenticator', 'both'), true)
          or (select auth.jwt()->>'aal') = 'aal2')
    )
$$;

create or replace function public.doctor_wallet_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_doctor uuid := (select auth.uid());
  available bigint;
  pending bigint;
  earned bigint;
  withdrawn bigint;
  minimum_reserve bigint;
  max_withdrawable bigint;
  rule record;
  transactions jsonb;
  mcdn_submitted boolean;
  mcdn_verified boolean;
begin
  if target_doctor is null or not public.is_active_doctor() then
    raise exception 'Doctor workspace access is required';
  end if;

  select m.license_number is not null,
    m.verification_status = 'active' and m.license_number is not null
  into mcdn_submitted, mcdn_verified
  from public.portal_memberships m
  where m.user_id = target_doctor
    and m.role = 'doctor';
  if not found then
    raise exception 'Doctor membership is unavailable';
  end if;

  select * into rule
  from public.doctor_earning_rules
  where id = true;
  if not found then
    raise exception 'Doctor wallet settings are unavailable';
  end if;

  minimum_reserve := round(rule.minimum_reserve_usd * rule.usd_ngn_rate)::bigint;

  select coalesce(sum(amount_ngn) filter (where status in ('posted', 'pending')), 0)::bigint
  into available
  from public.doctor_wallet_ledger
  where doctor_id = target_doctor;

  select abs(coalesce(sum(amount_ngn) filter (where status = 'pending'), 0))::bigint
  into pending
  from public.doctor_wallet_ledger
  where doctor_id = target_doctor
    and kind = 'withdrawal_hold';

  select coalesce(sum(amount_ngn) filter (where kind = 'earning' and status = 'posted'), 0)::bigint
  into earned
  from public.doctor_wallet_ledger
  where doctor_id = target_doctor;

  select coalesce(sum(amount_ngn) filter (where kind = 'withdrawal' and status = 'posted'), 0)::bigint
  into withdrawn
  from public.doctor_wallet_ledger
  where doctor_id = target_doctor;

  max_withdrawable := greatest(available - minimum_reserve, 0);

  select coalesce(jsonb_agg(to_jsonb(transaction_row) order by transaction_row.created_at desc), '[]'::jsonb)
  into transactions
  from (
    select kind, amount_ngn, status, description, created_at
    from public.doctor_wallet_ledger
    where doctor_id = target_doctor
    order by created_at desc
    limit 50
  ) transaction_row;

  return jsonb_build_object(
    'available_ngn', available,
    'pending_ngn', pending,
    'earned_ngn', earned,
    'withdrawn_ngn', withdrawn,
    'minimum_reserve_usd', rule.minimum_reserve_usd,
    'minimum_reserve_ngn', minimum_reserve,
    'usd_ngn_rate', rule.usd_ngn_rate,
    'max_withdrawable_ngn', max_withdrawable,
    'lab_percentage', rule.lab_percentage,
    'pharmacy_percentage', rule.pharmacy_percentage,
    'withdrawal_requires_verified_mcdn', rule.require_verified_mcdn_for_withdrawals,
    'doctor_mcdn_submitted', mcdn_submitted,
    'doctor_mcdn_verified', mcdn_verified,
    'can_withdraw', not rule.require_verified_mcdn_for_withdrawals or mcdn_verified,
    'transactions', transactions
  );
end;
$$;

create or replace function public.reserve_doctor_withdrawal(
  p_doctor_id uuid,
  p_amount_ngn bigint,
  p_reference text,
  p_bank_code text,
  p_account_number_last4 text,
  p_paystack_recipient_code text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing_request public.doctor_withdrawal_requests;
  available bigint;
  minimum_reserve bigint;
  request_id uuid;
  require_verified_mcdn boolean;
begin
  if p_doctor_id is null or p_amount_ngn is null or p_amount_ngn <= 0
    or nullif(trim(p_reference), '') is null
    or nullif(trim(p_bank_code), '') is null
    or nullif(trim(p_account_number_last4), '') is null
    or nullif(trim(p_paystack_recipient_code), '') is null then
    raise exception 'Withdrawal details are invalid';
  end if;

  select * into existing_request
  from public.doctor_withdrawal_requests
  where reference = p_reference;

  if found then
    if existing_request.doctor_id <> p_doctor_id
      or existing_request.amount_ngn <> p_amount_ngn
      or existing_request.bank_code <> p_bank_code
      or existing_request.account_number_last4 <> p_account_number_last4
      or existing_request.paystack_recipient_code <> p_paystack_recipient_code
      or existing_request.status <> 'pending' then
      raise exception 'This withdrawal reference cannot be reused';
    end if;
    return existing_request.id;
  end if;

  select require_verified_mcdn_for_withdrawals into require_verified_mcdn
  from public.doctor_earning_rules
  where id = true;
  if require_verified_mcdn is null then
    raise exception 'Doctor withdrawal settings are unavailable';
  end if;
  if require_verified_mcdn and not exists (
    select 1
    from public.portal_memberships m
    where m.user_id = p_doctor_id
      and m.role = 'doctor'
      and m.verification_status = 'active'
      and m.license_number is not null
      and length(btrim(m.license_number)) between 1 and 100
  ) then
    raise exception 'Admin approval of your MDCN registration is required to withdraw';
  end if;

  select coalesce(sum(amount_ngn) filter (where status in ('posted', 'pending')), 0)::bigint
  into available
  from public.doctor_wallet_ledger
  where doctor_id = p_doctor_id;

  select round(minimum_reserve_usd * usd_ngn_rate)::bigint
  into minimum_reserve
  from public.doctor_earning_rules
  where id = true;

  if available < p_amount_ngn + minimum_reserve then
    raise exception 'The withdrawal leaves less than the required $1 standby reserve';
  end if;

  insert into public.doctor_withdrawal_requests (
    doctor_id, amount_ngn, reference, bank_code, account_number_last4, paystack_recipient_code
  ) values (
    p_doctor_id, p_amount_ngn, p_reference, p_bank_code, p_account_number_last4, p_paystack_recipient_code
  ) returning id into request_id;

  insert into public.doctor_wallet_ledger (
    doctor_id, amount_ngn, kind, status, reference, description
  ) values (
    p_doctor_id,
    -p_amount_ngn,
    'withdrawal_hold',
    'pending',
    p_reference,
    'Paystack withdrawal pending'
  );

  return request_id;
end;
$$;

create function public.admin_get_mcdn_withdrawal_requirement()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  requirement boolean;
begin
  if not public.admin_has_capability('manage_tiers') then
    raise exception 'Owner access is required';
  end if;
  select require_verified_mcdn_for_withdrawals into requirement
  from public.doctor_earning_rules
  where id = true;
  if not found then
    raise exception 'Doctor wallet settings are unavailable';
  end if;
  return requirement;
end;
$$;

create function public.admin_set_mcdn_withdrawal_requirement(p_required boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous_requirement boolean;
begin
  if not public.admin_has_capability('manage_tiers') then
    raise exception 'Owner access is required';
  end if;
  if p_required is null then
    raise exception 'Choose whether MDCN approval is required for withdrawals';
  end if;

  select require_verified_mcdn_for_withdrawals into previous_requirement
  from public.doctor_earning_rules
  where id = true
  for update;
  if not found then
    raise exception 'Doctor wallet settings are unavailable';
  end if;

  update public.doctor_earning_rules
  set require_verified_mcdn_for_withdrawals = p_required,
      updated_at = now()
  where id = true;

  if previous_requirement is distinct from p_required then
    perform public.write_admin_audit(
      'doctor_withdrawal_policy_updated',
      null,
      jsonb_build_object('require_verified_mcdn_for_withdrawals', p_required)
    );
  end if;
end;
$$;

revoke all on function public.admin_get_mcdn_withdrawal_requirement() from public, anon, authenticated;
revoke all on function public.admin_set_mcdn_withdrawal_requirement(boolean) from public, anon, authenticated;
grant execute on function public.admin_get_mcdn_withdrawal_requirement() to authenticated;
grant execute on function public.admin_set_mcdn_withdrawal_requirement(boolean) to authenticated;
