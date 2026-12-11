alter table public.doctor_earning_rules
add column if not exists minimum_reserve_usd numeric(12,2) not null default 1,
add column if not exists usd_ngn_rate numeric(12,2) not null default 1600,
add column if not exists payout_safety_buffer_ngn bigint not null default 0;

alter table public.doctor_earning_rules
drop constraint if exists doctor_earning_rules_minimum_reserve_usd_check,
drop constraint if exists doctor_earning_rules_usd_ngn_rate_check,
drop constraint if exists doctor_earning_rules_payout_safety_buffer_ngn_check;

alter table public.doctor_earning_rules
add constraint doctor_earning_rules_minimum_reserve_usd_check
check (minimum_reserve_usd >= 0),
add constraint doctor_earning_rules_usd_ngn_rate_check
check (usd_ngn_rate > 0),
add constraint doctor_earning_rules_payout_safety_buffer_ngn_check
check (payout_safety_buffer_ngn >= 0);

alter table public.doctor_spending_records
add column if not exists settlement_status text not null default 'posted'
check (settlement_status in ('pending', 'posted')),
add column if not exists settlement_date date not null default current_date;

create table public.doctor_broadcasts (
  id uuid primary key default gen_random_uuid(),
  subject text not null check (length(subject) between 1 and 100),
  body text not null check (length(body) between 1 and 220),
  recipient_count integer not null default 0 check (recipient_count >= 0),
  email_queued_count integer not null default 0 check (email_queued_count >= 0),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.doctor_daily_reports (
  doctor_id uuid not null references public.profiles (id) on delete cascade,
  report_date date not null,
  lab_referrals integer not null default 0,
  pharmacy_referrals integer not null default 0,
  lab_earnings_ngn bigint not null default 0,
  pharmacy_earnings_ngn bigint not null default 0,
  available_wallet_ngn bigint not null default 0,
  notification_id uuid references public.user_notifications (id),
  created_at timestamptz not null default now(),
  primary key (doctor_id, report_date)
);

alter table public.doctor_broadcasts enable row level security;
alter table public.doctor_daily_reports enable row level security;

grant select on public.doctor_daily_reports to authenticated;

create policy "Doctors see their own daily reports"
on public.doctor_daily_reports for select to authenticated
using (doctor_id = (select auth.uid()));

alter table public.notification_deliveries
add column if not exists force_email boolean not null default false;

alter table public.user_notifications
drop constraint if exists user_notifications_event_type_check;

alter table public.user_notifications
add constraint user_notifications_event_type_check
check (event_type in (
  'message', 'lab_request', 'lab_status', 'prescription', 'prescription_status',
  'doctor_verified', 'admin_access', 'partner_access', 'doctor_earning', 'doctor_broadcast'
));

create or replace function public.cancel_disabled_notification_deliveries()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.email_enabled then
    update public.notification_deliveries
    set status = 'failed',
        last_error = 'Recipient disabled email notifications.',
        updated_at = now()
    where user_id = new.user_id
      and channel = 'email'
      and force_email = false
      and status in ('pending', 'retry');
  end if;
  if not new.push_enabled then
    update public.notification_deliveries
    set status = 'failed',
        last_error = 'Recipient disabled push notifications.',
        updated_at = now()
    where user_id = new.user_id
      and channel = 'push'
      and status in ('pending', 'retry');
  end if;
  return new;
end if;
$$;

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
  update public.notification_deliveries
  set status = case when attempts >= 5 then 'failed' else 'retry' end,
      next_attempt_at = now(),
      last_error = 'A previous notification worker attempt timed out.',
      updated_at = now()
  where status = 'processing'
    and updated_at < now() - interval '15 minutes';
  return query
  with candidates as (
    select d.id
    from public.notification_deliveries d
    where d.status in ('pending', 'retry')
      and d.attempts < 5
      and d.next_attempt_at <= now()
      and (
        (d.channel = 'email' and d.force_email)
        or exists (
          select 1
          from public.notification_preferences p
          where p.user_id = d.user_id
            and ((d.channel = 'email' and p.email_enabled) or (d.channel = 'push' and p.push_enabled))
        )
      )
      and exists (
        select 1 from public.user_notifications n
        where n.id = d.notification_id and n.created_at > now() - interval '7 days'
      )
    order by d.next_attempt_at, d.id
    limit greatest(1, least(coalesce(p_limit, 50), 100))
    for update skip locked
  ),
  claimed as (
    update public.notification_deliveries d
    set status = 'processing', attempts = d.attempts + 1, updated_at = now()
    from candidates c
    where d.id = c.id
    returning d.id, d.notification_id, d.user_id, d.channel, d.attempts
  )
  select c.id, n.id, c.user_id, c.channel, n.title, n.body, n.href, u.email::text, c.attempts
  from claimed c
  join public.user_notifications n on n.id = c.notification_id
  join auth.users u on u.id = c.user_id;
end if;
$$;

create or replace function public.record_doctor_spend(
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
    doctor_id, source_type, source_id, amount_ngn, percentage, earning_ngn,
    settlement_status, settlement_date
  ) values (
    target_doctor, p_source_type, p_source_id, p_amount_ngn, earning_percentage, earning_amount,
    'pending', current_date
  );
end;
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
begin
  if target_doctor is null or not public.is_active_doctor() then
    raise exception 'Active doctor access is required';
  end if;

  select * into rule
  from public.doctor_earning_rules
  where id = true;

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

  select abs(coalesce(sum(amount_ngn) filter (where kind = 'withdrawal' and status = 'posted'), 0))::bigint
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
    'transactions', transactions
  );
end;
$$;

create or replace function public.doctor_dashboard_summary()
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
    'lab_spend_ngn', (select coalesce(sum(amount_ngn) filter (where source_type = 'lab'), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted'),
    'pharmacy_spend_ngn', (select coalesce(sum(amount_ngn) filter (where source_type = 'pharmacy'), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted'),
    'lab_earnings_ngn', (select coalesce(sum(earning_ngn) filter (where source_type = 'lab'), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted'),
    'pharmacy_earnings_ngn', (select coalesce(sum(earning_ngn) filter (where source_type = 'pharmacy'), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted'),
    'earnings_this_month_ngn', (select coalesce(sum(earning_ngn) filter (where created_at >= date_trunc('month', now())), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted'),
    'today_lab_referrals', (select count(*) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted' and settlement_date = current_date and source_type = 'lab'),
    'today_pharmacy_referrals', (select count(*) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted' and settlement_date = current_date and source_type = 'pharmacy'),
    'today_earnings_ngn', (select coalesce(sum(earning_ngn), 0) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted' and settlement_date = current_date),
    'lab_referrals_total', (select count(*) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted' and source_type = 'lab'),
    'pharmacy_referrals_total', (select count(*) from public.doctor_spending_records where doctor_id = target_doctor and settlement_status = 'posted' and source_type = 'pharmacy'),
    'recent_days', (
      select coalesce(jsonb_agg(to_jsonb(day_row) order by day_row.settlement_date desc), '[]'::jsonb)
      from (
        select settlement_date,
          count(*) filter (where source_type = 'lab') as lab_referrals,
          count(*) filter (where source_type = 'pharmacy') as pharmacy_referrals,
          coalesce(sum(earning_ngn), 0)::bigint as earnings_ngn
        from public.doctor_spending_records
        where doctor_id = target_doctor
          and settlement_status = 'posted'
          and settlement_date >= current_date - 13
        group by settlement_date
        order by settlement_date desc
      ) day_row
    )
  )
  into summary
  from public.cases c
  where c.doctor_id = target_doctor;

  select public.doctor_wallet_summary() into wallet;

  return summary || jsonb_build_object(
    'wallet_available_ngn', wallet->'available_ngn',
    'minimum_reserve_ngn', wallet->'minimum_reserve_ngn',
    'minimum_reserve_usd', wallet->'minimum_reserve_usd',
    'usd_ngn_rate', wallet->'usd_ngn_rate',
    'max_withdrawable_ngn', wallet->'max_withdrawable_ngn',
    'lab_percentage', wallet->'lab_percentage',
    'pharmacy_percentage', wallet->'pharmacy_percentage',
    'recent_earnings', (
      select coalesce(jsonb_agg(to_jsonb(earning_row) order by earning_row.created_at desc), '[]'::jsonb)
      from (
        select source_type, amount_ngn, earning_ngn, percentage, created_at
        from public.doctor_spending_records
        where doctor_id = target_doctor
          and settlement_status = 'posted'
        order by created_at desc
        limit 8
      ) earning_row
    )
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

create or replace function public.admin_update_doctor_wallet_settings(
  p_lab_percentage integer,
  p_pharmacy_percentage integer,
  p_minimum_reserve_usd numeric,
  p_usd_ngn_rate numeric,
  p_payout_safety_buffer_ngn bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_capability('manage_tiers') then
    raise exception 'Owner access is required';
  end if;
  if p_lab_percentage not between 0 and 100
    or p_pharmacy_percentage not between 0 and 100
    or p_minimum_reserve_usd < 0
    or p_usd_ngn_rate <= 0
    or p_payout_safety_buffer_ngn < 0 then
    raise exception 'Doctor wallet settings are invalid';
  end if;
  update public.doctor_earning_rules
  set lab_percentage = p_lab_percentage,
      pharmacy_percentage = p_pharmacy_percentage,
      minimum_reserve_usd = p_minimum_reserve_usd,
      usd_ngn_rate = p_usd_ngn_rate,
      payout_safety_buffer_ngn = p_payout_safety_buffer_ngn,
      updated_at = now()
  where id = true;
end;
$$;

create or replace function public.admin_post_doctor_earnings(p_settlement_date date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  posted_count integer := 0;
  posted_amount bigint := 0;
  record_row public.doctor_spending_records;
begin
  if not public.admin_has_capability('manage_tiers') then
    raise exception 'Owner access is required';
  end if;

  for record_row in
    select *
    from public.doctor_spending_records
    where settlement_date = p_settlement_date
      and settlement_status = 'pending'
    for update
  loop
    insert into public.doctor_wallet_ledger (
      doctor_id, amount_ngn, kind, status, source_type, source_id, reference, description
    ) values (
      record_row.doctor_id,
      record_row.earning_ngn,
      'earning',
      'posted',
      record_row.source_type,
      record_row.source_id,
      format('earning:%s:%s', record_row.source_type, record_row.source_id),
      format('%s patient spend earning', initcap(record_row.source_type))
    );

    update public.doctor_spending_records
    set settlement_status = 'posted'
    where id = record_row.id;

    posted_count := posted_count + 1;
    posted_amount := posted_amount + record_row.earning_ngn;
  end loop;

  return jsonb_build_object(
    'settlement_date', p_settlement_date,
    'posted_count', posted_count,
    'posted_amount_ngn', posted_amount
  );
end;
$$;

create or replace function public.admin_doctor_wallet_overview(p_settlement_date date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings record;
  pending_records jsonb;
  broadcasts jsonb;
  pending_count integer;
  pending_amount bigint;
  posted_count integer;
  posted_amount bigint;
  doctor_liabilities bigint;
  available_doctor_liabilities bigint;
  reserve_ngn bigint;
begin
  if not public.admin_has_capability('manage_tiers') then
    raise exception 'Owner access is required';
  end if;

  select * into settings
  from public.doctor_earning_rules
  where id = true;

  reserve_ngn := round(settings.minimum_reserve_usd * settings.usd_ngn_rate)::bigint;

  select count(*), coalesce(sum(earning_ngn), 0)::bigint
  into pending_count, pending_amount
  from public.doctor_spending_records
  where settlement_date = p_settlement_date
    and settlement_status = 'pending';

  select count(*), coalesce(sum(earning_ngn), 0)::bigint
  into posted_count, posted_amount
  from public.doctor_spending_records
  where settlement_date = p_settlement_date
    and settlement_status = 'posted';

  select coalesce(sum(amount_ngn) filter (where status in ('posted', 'pending')), 0)::bigint
  into doctor_liabilities
  from public.doctor_wallet_ledger;

  select coalesce(sum(greatest(balance_ngn - reserve_ngn, 0)), 0)::bigint
  into available_doctor_liabilities
  from (
    select doctor_id, coalesce(sum(amount_ngn) filter (where status in ('posted', 'pending')), 0)::bigint as balance_ngn
    from public.doctor_wallet_ledger
    group by doctor_id
  ) balances;

  select coalesce(jsonb_agg(to_jsonb(record_row) order by record_row.created_at desc), '[]'::jsonb)
  into pending_records
  from (
    select r.id, r.doctor_id, p.display_name, p.contact_email,
      r.source_type, r.amount_ngn, r.percentage, r.earning_ngn, r.created_at
    from public.doctor_spending_records r
    join public.profiles p on p.id = r.doctor_id
    where r.settlement_date = p_settlement_date
      and r.settlement_status = 'pending'
    order by r.created_at desc
  ) record_row;

  select coalesce(jsonb_agg(to_jsonb(broadcast_row) order by broadcast_row.created_at desc), '[]'::jsonb)
  into broadcasts
  from (
    select subject, body, recipient_count, email_queued_count, created_at
    from public.doctor_broadcasts
    order by created_at desc
    limit 20
  ) broadcast_row;

  return jsonb_build_object(
    'settings', jsonb_build_object(
      'lab_percentage', settings.lab_percentage,
      'pharmacy_percentage', settings.pharmacy_percentage,
      'minimum_reserve_usd', settings.minimum_reserve_usd,
      'minimum_reserve_ngn', reserve_ngn,
      'usd_ngn_rate', settings.usd_ngn_rate,
      'payout_safety_buffer_ngn', settings.payout_safety_buffer_ngn
    ),
    'settlement', jsonb_build_object(
      'date', p_settlement_date,
      'pending_count', pending_count,
      'pending_amount_ngn', pending_amount,
      'posted_count', posted_count,
      'posted_amount_ngn', posted_amount,
      'pending_records', pending_records
    ),
    'treasury', jsonb_build_object(
      'doctor_liabilities_ngn', doctor_liabilities,
      'available_doctor_liabilities_ngn', available_doctor_liabilities,
      'minimum_reserve_ngn', reserve_ngn,
      'payout_safety_buffer_ngn', settings.payout_safety_buffer_ngn
    ),
    'broadcasts', broadcasts
  );
end;
$$;

create or replace function public.admin_broadcast_doctors(p_subject text, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  broadcast_id uuid;
  recipient_count integer := 0;
  email_count integer := 0;
  doctor_row record;
  notification_id uuid;
begin
  if not public.admin_has_capability('manage_tiers') then
    raise exception 'Owner access is required';
  end if;
  if nullif(trim(p_subject), '') is null or length(trim(p_subject)) > 100
    or nullif(trim(p_body), '') is null or length(trim(p_body)) > 220 then
    raise exception 'Broadcast subject and message are invalid';
  end if;

  insert into public.doctor_broadcasts (
    subject, body, created_by
  ) values (
    trim(p_subject), trim(p_body), (select auth.uid())
  ) returning id into broadcast_id;

  for doctor_row in
    select p.id, u.email
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role = 'doctor'
      and p.verification_status = 'active'
  loop
    insert into public.user_notifications (
      user_id, event_type, title, body, href
    ) values (
      doctor_row.id, 'doctor_broadcast', trim(p_subject), trim(p_body), '/doctors'
    ) returning id into notification_id;

    recipient_count := recipient_count + 1;
    if doctor_row.email is not null then
      insert into public.notification_deliveries (
        notification_id, user_id, channel, force_email
      ) values (
        notification_id, doctor_row.id, 'email', true
      )
      on conflict (notification_id, channel)
      do update set force_email = true;
      email_count := email_count + 1;
    end;
  end loop;

  update public.doctor_broadcasts
  set recipient_count = recipient_count,
      email_queued_count = email_count
  where id = broadcast_id;

  return broadcast_id;
end;
$$;

create or replace function public.create_doctor_daily_reports(p_day date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doctor_row record;
  report_id uuid;
  notification_id uuid;
  lab_count integer;
  pharmacy_count integer;
  lab_amount bigint;
  pharmacy_amount bigint;
  available bigint;
  report_body text;
  created_count integer := 0;
begin
  for doctor_row in
    select p.id, u.email
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role = 'doctor'
      and p.verification_status = 'active'
  loop
    select count(*) filter (where source_type = 'lab'),
      count(*) filter (where source_type = 'pharmacy'),
      coalesce(sum(earning_ngn) filter (where source_type = 'lab'), 0)::bigint,
      coalesce(sum(earning_ngn) filter (where source_type = 'pharmacy'), 0)::bigint
    into lab_count, pharmacy_count, lab_amount, pharmacy_amount
    from public.doctor_spending_records
    where doctor_id = doctor_row.id
      and settlement_date = p_day
      and settlement_status = 'posted';

    select coalesce(sum(amount_ngn) filter (where status in ('posted', 'pending')), 0)::bigint
    into available
    from public.doctor_wallet_ledger
    where doctor_id = doctor_row.id;

    insert into public.doctor_daily_reports (
      doctor_id, report_date, lab_referrals, pharmacy_referrals,
      lab_earnings_ngn, pharmacy_earnings_ngn, available_wallet_ngn
    ) values (
      doctor_row.id, p_day, lab_count, pharmacy_count,
      lab_amount, pharmacy_amount, available
    )
    on conflict (doctor_id, report_date) do nothing
    returning doctor_id into report_id;

    if report_id is null then
      continue;
    end if;

    if lab_count + pharmacy_count = 0 then
      report_body := format(
        'No earnings recorded today. 0 lab referrals and 0 pharmacy referrals. Available wallet: %s.',
        '₦' || available::text
      );
    else
      report_body := format(
        'Daily report: %s lab referrals, %s pharmacy referrals. Earned %s today. Available wallet: %s.',
        lab_count, pharmacy_count,
        '₦' || (lab_amount + pharmacy_amount)::text,
        '₦' || available::text
      );
    end if;

    insert into public.user_notifications (
      user_id, event_type, title, body, href
    ) values (
      doctor_row.id,
      'doctor_earning',
      'Your daily doctor report',
      left(report_body, 220),
      '/doctors'
    ) returning id into notification_id;

    update public.doctor_daily_reports
    set notification_id = notification_id
    where doctor_id = doctor_row.id and report_date = p_day;

    if doctor_row.email is not null then
      insert into public.notification_deliveries (
        notification_id, user_id, channel, force_email
      ) values (
        notification_id, doctor_row.id, 'email', true
      )
      on conflict (notification_id, channel)
      do update set force_email = true;
    end if;
    created_count := created_count + 1;
  end loop;

  return jsonb_build_object('report_date', p_day, 'created_count', created_count);
end;
$$;

revoke all on function public.admin_update_doctor_wallet_settings(integer, integer, numeric, numeric, bigint) from public, anon, authenticated;
revoke all on function public.admin_post_doctor_earnings(date) from public, anon, authenticated;
revoke all on function public.admin_doctor_wallet_overview(date) from public, anon, authenticated;
revoke all on function public.admin_broadcast_doctors(text, text) from public, anon, authenticated;
revoke all on function public.create_doctor_daily_reports(date) from public, anon, authenticated;
grant execute on function public.admin_update_doctor_wallet_settings(integer, integer, numeric, numeric, bigint) to authenticated;
grant execute on function public.admin_post_doctor_earnings(date) to authenticated;
grant execute on function public.admin_doctor_wallet_overview(date) to authenticated;
grant execute on function public.admin_broadcast_doctors(text, text) to authenticated;
grant execute on function public.create_doctor_daily_reports(date) to service_role;
grant execute on function public.create_doctor_daily_reports(date) to postgres;

create extension if not exists pg_cron;
select cron.schedule(
  'roseheal-daily-doctor-reports',
  '0 23 * * *',
  'select public.create_doctor_daily_reports(current_date);'
);
