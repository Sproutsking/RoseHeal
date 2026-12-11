create table public.doctor_earning_rules (
  id boolean primary key default true check (id),
  lab_percentage integer not null default 5 check (lab_percentage between 0 and 100),
  pharmacy_percentage integer not null default 5 check (pharmacy_percentage between 0 and 100),
  updated_at timestamptz not null default now()
);

insert into public.doctor_earning_rules (id, lab_percentage, pharmacy_percentage)
values (true, 5, 5);

create table public.doctor_spending_records (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.profiles (id) on delete cascade,
  source_type text not null check (source_type in ('lab', 'pharmacy')),
  source_id uuid not null,
  amount_ngn bigint not null check (amount_ngn > 0),
  percentage integer not null check (percentage between 0 and 100),
  earning_ngn bigint not null check (earning_ngn >= 0),
  created_at timestamptz not null default now(),
  unique (source_type, source_id)
);

create table public.doctor_wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.profiles (id) on delete cascade,
  amount_ngn bigint not null,
  kind text not null check (kind in ('earning', 'withdrawal_hold', 'withdrawal', 'withdrawal_reversal')),
  status text not null check (status in ('posted', 'pending', 'failed')),
  source_type text check (source_type in ('lab', 'pharmacy')),
  source_id uuid,
  reference text not null unique,
  description text not null,
  created_at timestamptz not null default now()
);

create table public.doctor_withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.profiles (id) on delete cascade,
  amount_ngn bigint not null check (amount_ngn > 0),
  status text not null default 'pending'
    check (status in ('pending', 'completed', 'failed', 'reversed')),
  reference text not null unique,
  bank_code text not null,
  account_number_last4 text not null,
  paystack_recipient_code text not null,
  paystack_transfer_code text,
  otp_required boolean not null default false,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index doctor_spending_records_doctor_created_idx
on public.doctor_spending_records (doctor_id, created_at desc);
create index doctor_wallet_ledger_doctor_created_idx
on public.doctor_wallet_ledger (doctor_id, created_at desc);
create index doctor_withdrawal_requests_doctor_created_idx
on public.doctor_withdrawal_requests (doctor_id, created_at desc);

alter table public.doctor_earning_rules enable row level security;
alter table public.doctor_spending_records enable row level security;
alter table public.doctor_wallet_ledger enable row level security;
alter table public.doctor_withdrawal_requests enable row level security;

create policy "Doctors see their own spending records"
on public.doctor_spending_records for select to authenticated
using (doctor_id = (select auth.uid()));

create policy "Doctors see their own wallet ledger"
on public.doctor_wallet_ledger for select to authenticated
using (doctor_id = (select auth.uid()));

create policy "Doctors see their own withdrawal requests"
on public.doctor_withdrawal_requests for select to authenticated
using (doctor_id = (select auth.uid()));

create function public.record_doctor_spend(
  p_source_type text,
  p_source_id uuid,
  p_amount_ngn bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_doctor uuid;
  earning_percentage integer;
  earning_amount bigint;
begin
  if p_source_type not in ('lab', 'pharmacy')
    or p_source_id is null
    or p_amount_ngn is null
    or p_amount_ngn <= 0 then
    raise exception 'Patient spend details are invalid';
  end if;

  if p_source_type = 'lab' then
    if not public.has_active_role('lab') then
      raise exception 'Lab account is not active';
    end if;
    select c.doctor_id into target_doctor
    from public.lab_requests lr
    join public.cases c on c.id = lr.case_id
    where lr.id = p_source_id
      and lr.lab_organization_id = public.current_organization_id()
      and lr.status = 'ready';
  else
    if not public.has_active_role('pharmacy') then
      raise exception 'Pharmacy account is not active';
    end if;
    select c.doctor_id into target_doctor
    from public.prescriptions rx
    join public.cases c on c.id = rx.case_id
    where rx.id = p_source_id
      and rx.pharmacy_organization_id = public.current_organization_id()
      and rx.status = 'dispensed';
  end if;

  if target_doctor is null then
    raise exception 'The completed service could not be linked to a doctor';
  end if;

  select case
    when p_source_type = 'lab' then lab_percentage
    else pharmacy_percentage
  end into earning_percentage
  from public.doctor_earning_rules
  where id = true;

  earning_amount := round(p_amount_ngn * earning_percentage / 100.0)::bigint;

  insert into public.doctor_spending_records (
    doctor_id, source_type, source_id, amount_ngn, percentage, earning_ngn
  ) values (
    target_doctor, p_source_type, p_source_id, p_amount_ngn, earning_percentage, earning_amount
  );

  insert into public.doctor_wallet_ledger (
    doctor_id, amount_ngn, kind, status, source_type, source_id, reference, description
  ) values (
    target_doctor,
    earning_amount,
    'earning',
    'posted',
    p_source_type,
    p_source_id,
    format('earning:%s:%s', p_source_type, p_source_id),
    format('%s patient spend earning', initcap(p_source_type))
  );
end;
$$;

create function public.release_lab_results_with_spend(
  request_id uuid,
  result_rows jsonb,
  p_amount_ngn bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_amount_ngn is null or p_amount_ngn <= 0 then
    raise exception 'Enter the patient spend amount';
  end if;
  perform public.release_lab_results(request_id, result_rows);
  perform public.record_doctor_spend('lab', request_id, p_amount_ngn);
end;
$$;

create function public.update_prescription_status_with_spend(
  p_prescription_id uuid,
  p_status text,
  p_note text,
  p_amount_ngn bigint default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.update_prescription_status(p_prescription_id, p_status, p_note);
  if p_status = 'dispensed' then
    if p_amount_ngn is null or p_amount_ngn <= 0 then
      raise exception 'Enter the patient spend amount';
    end if;
    perform public.record_doctor_spend('pharmacy', p_prescription_id, p_amount_ngn);
  end if;
end;
$$;

create function public.doctor_wallet_summary()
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
  transactions jsonb;
begin
  if target_doctor is null or not public.is_active_doctor() then
    raise exception 'Active doctor access is required';
  end if;

  select coalesce(sum(amount_ngn) filter (where status = 'posted'), 0)::bigint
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

  select abs(coalesce(sum(amount_ngn) filter (where kind = 'withdrawal' and status = 'posted'), 0))::bigint
  into withdrawn
  from public.doctor_wallet_ledger
  where doctor_id = target_doctor;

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
    'transactions', transactions
  );
end;
$$;

create function public.doctor_dashboard_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_doctor uuid := (select auth.uid());
  summary jsonb;
  wallet jsonb;
begin
  if target_doctor is null or not public.is_active_doctor() then
    raise exception 'Active doctor access is required';
  end if;

  select jsonb_build_object(
    'cases_total', count(*),
    'cases_this_month', count(*) filter (where c.created_at >= date_trunc('month', now())),
    'active_cases', count(*) filter (where exists (
      select 1 from public.lab_requests lr
      where lr.case_id = c.id and lr.status <> 'ready'
    )),
    'completed_cases', count(*) filter (where exists (
      select 1 from public.lab_requests lr
      where lr.case_id = c.id and lr.status = 'ready'
    )),
    'prescriptions_total', (select count(*) from public.prescriptions rx join public.cases c on c.id = rx.case_id where c.doctor_id = target_doctor),
    'dispensed_prescriptions', (select count(*) from public.prescriptions rx join public.cases c on c.id = rx.case_id where c.doctor_id = target_doctor and rx.status = 'dispensed'),
    'patient_profiles', (select count(*) from public.doctor_patients dp where dp.doctor_id = target_doctor),
    'lab_spend_ngn', (select coalesce(sum(amount_ngn) filter (where source_type = 'lab'), 0) from public.doctor_spending_records where doctor_id = target_doctor),
    'pharmacy_spend_ngn', (select coalesce(sum(amount_ngn) filter (where source_type = 'pharmacy'), 0) from public.doctor_spending_records where doctor_id = target_doctor),
    'lab_earnings_ngn', (select coalesce(sum(earning_ngn) filter (where source_type = 'lab'), 0) from public.doctor_spending_records where doctor_id = target_doctor),
    'pharmacy_earnings_ngn', (select coalesce(sum(earning_ngn) filter (where source_type = 'pharmacy'), 0) from public.doctor_spending_records where doctor_id = target_doctor),
    'earnings_this_month_ngn', (select coalesce(sum(earning_ngn) filter (where created_at >= date_trunc('month', now())), 0) from public.doctor_spending_records where doctor_id = target_doctor)
  )
  into summary
  from public.cases c
  where c.doctor_id = target_doctor;

  select public.doctor_wallet_summary() into wallet;

  return summary || jsonb_build_object(
    'wallet_available_ngn', wallet->'available_ngn',
    'lab_percentage', (select lab_percentage from public.doctor_earning_rules where id = true),
    'pharmacy_percentage', (select pharmacy_percentage from public.doctor_earning_rules where id = true),
    'recent_earnings', (
      select coalesce(jsonb_agg(to_jsonb(earning_row) order by earning_row.created_at desc), '[]'::jsonb)
      from (
        select source_type, amount_ngn, earning_ngn, percentage, created_at
        from public.doctor_spending_records
        where doctor_id = target_doctor
        order by created_at desc
        limit 8
      ) earning_row
    )
  );
end;
$$;

create function public.reserve_doctor_withdrawal(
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
  request_id uuid;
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

  select coalesce(sum(amount_ngn) filter (where status = 'posted'), 0)::bigint
  into available
  from public.doctor_wallet_ledger
  where doctor_id = p_doctor_id;

  if available < p_amount_ngn then
    raise exception 'The withdrawal amount exceeds your available balance';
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

create function public.reverse_doctor_withdrawal(
  p_reference text,
  p_failure_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_doctor uuid;
  target_amount bigint;
begin
  select doctor_id, amount_ngn
  into target_doctor, target_amount
  from public.doctor_withdrawal_requests
  where reference = p_reference
    and status = 'completed';

  if not found then
    raise exception 'Completed withdrawal was not found';
  end if;

  update public.doctor_withdrawal_requests
  set status = 'reversed',
      failure_reason = left(p_failure_reason, 500),
      updated_at = now()
  where reference = p_reference;

  update public.doctor_wallet_ledger
  set status = 'failed'
  where reference = p_reference
    and kind = 'withdrawal'
    and status = 'posted';

  insert into public.doctor_wallet_ledger (
    doctor_id, amount_ngn, kind, status, reference, description
  ) values (
    target_doctor,
    target_amount,
    'withdrawal_reversal',
    'posted',
    format('reversal:%s', p_reference),
    'Paystack reversed the transfer; funds returned'
  );
end;
$$;

create function public.complete_doctor_withdrawal(
  p_reference text,
  p_paystack_transfer_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.doctor_withdrawal_requests
  set status = 'completed',
      paystack_transfer_code = p_paystack_transfer_code,
      otp_required = false,
      updated_at = now()
  where reference = p_reference
    and status = 'pending';

  if not found then
    raise exception 'Pending withdrawal was not found';
  end if;

  update public.doctor_wallet_ledger
  set kind = 'withdrawal',
      status = 'posted'
  where reference = p_reference
    and kind = 'withdrawal_hold'
    and status = 'pending';

  if not found then
    raise exception 'Pending withdrawal ledger entry was not found';
  end if;
end;
$$;

create function public.mark_doctor_withdrawal_pending(
  p_reference text,
  p_paystack_transfer_code text,
  p_otp_required boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.doctor_withdrawal_requests
  set paystack_transfer_code = p_paystack_transfer_code,
      otp_required = p_otp_required,
      updated_at = now()
  where reference = p_reference
    and status = 'pending';

  if not found then
    raise exception 'Pending withdrawal was not found';
  end if;
end;
$$;

create function public.fail_doctor_withdrawal(
  p_reference text,
  p_failure_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_doctor uuid;
  target_amount bigint;
begin
  select doctor_id, amount_ngn
  into target_doctor, target_amount
  from public.doctor_withdrawal_requests
  where reference = p_reference
    and status = 'pending';

  if not found then
    raise exception 'Pending withdrawal was not found';
  end if;

  update public.doctor_withdrawal_requests
  set status = 'failed',
      failure_reason = left(p_failure_reason, 500),
      updated_at = now()
  where reference = p_reference;

  update public.doctor_wallet_ledger
  set status = 'failed'
  where reference = p_reference
    and kind = 'withdrawal_hold'
    and status = 'pending';

  insert into public.doctor_wallet_ledger (
    doctor_id, amount_ngn, kind, status, reference, description
  ) values (
    target_doctor,
    target_amount,
    'withdrawal_reversal',
    'posted',
    format('reversal:%s', p_reference),
    'Withdrawal failed; funds returned'
  );
end;
$$;

revoke all on function public.record_doctor_spend(text, uuid, bigint) from public, anon, authenticated;
revoke all on function public.reserve_doctor_withdrawal(uuid, bigint, text, text, text, text) from public, anon, authenticated;
revoke all on function public.complete_doctor_withdrawal(text, text) from public, anon, authenticated;
revoke all on function public.mark_doctor_withdrawal_pending(text, text, boolean) from public, anon, authenticated;
revoke all on function public.fail_doctor_withdrawal(text, text) from public, anon, authenticated;
revoke all on function public.reverse_doctor_withdrawal(text, text) from public, anon, authenticated;
grant execute on function public.reserve_doctor_withdrawal(uuid, bigint, text, text, text, text) to service_role;
grant execute on function public.complete_doctor_withdrawal(text, text) to service_role;
grant execute on function public.mark_doctor_withdrawal_pending(text, text, boolean) to service_role;
grant execute on function public.fail_doctor_withdrawal(text, text) to service_role;
grant execute on function public.reverse_doctor_withdrawal(text, text) to service_role;

revoke all on function public.release_lab_results_with_spend(uuid, jsonb, bigint) from public, anon;
revoke all on function public.update_prescription_status_with_spend(uuid, text, text, bigint) from public, anon;
revoke all on function public.doctor_wallet_summary() from public, anon;
revoke all on function public.doctor_dashboard_summary() from public, anon;
grant execute on function public.release_lab_results_with_spend(uuid, jsonb, bigint) to authenticated;
grant execute on function public.update_prescription_status_with_spend(uuid, text, text, bigint) to authenticated;
grant execute on function public.doctor_wallet_summary() to authenticated;
grant execute on function public.doctor_dashboard_summary() to authenticated;
