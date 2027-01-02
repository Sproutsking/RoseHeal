create or replace function public.admin_broadcast_doctors(p_subject text, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  broadcast_id uuid;
  recipient_total integer := 0;
  email_total integer := 0;
  doctor_row record;
  created_notification_id uuid;
begin
  if not public.admin_has_capability('manage_doctor_operations') then
    raise exception 'Doctor operations access is required';
  end if;
  if nullif(trim(p_subject), '') is null or length(trim(p_subject)) > 100
    or nullif(trim(p_body), '') is null or length(trim(p_body)) > 220 then
    raise exception 'Broadcast subject and message are invalid';
  end if;

  insert into public.doctor_broadcasts (subject, body, created_by)
  values (trim(p_subject), trim(p_body), (select auth.uid()))
  returning id into broadcast_id;

  for doctor_row in
    select p.id, u.email
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role = 'doctor'
      and p.verification_status = 'active'
  loop
    insert into public.user_notifications (user_id, event_type, title, body, href)
    values (doctor_row.id, 'doctor_broadcast', trim(p_subject), trim(p_body), '/doctors')
    returning id into created_notification_id;

    recipient_total := recipient_total + 1;
    if doctor_row.email is not null then
      insert into public.notification_deliveries (notification_id, user_id, channel, force_email)
      values (created_notification_id, doctor_row.id, 'email', true)
      on conflict (notification_id, channel)
      do update set force_email = true;
      email_total := email_total + 1;
    end if;
  end loop;

  update public.doctor_broadcasts
  set recipient_count = recipient_total,
      email_queued_count = email_total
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
  created_notification_id uuid;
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
    ) returning id into created_notification_id;

    update public.doctor_daily_reports
    set notification_id = created_notification_id
    where doctor_id = doctor_row.id and report_date = p_day;

    if doctor_row.email is not null then
      insert into public.notification_deliveries (
        notification_id, user_id, channel, force_email
      ) values (
        created_notification_id, doctor_row.id, 'email', true
      )
      on conflict (notification_id, channel)
      do update set force_email = true;
    end if;
    created_count := created_count + 1;
  end loop;

  return jsonb_build_object('report_date', p_day, 'created_count', created_count);
end;
$$;

revoke all on function public.admin_broadcast_doctors(text, text) from public, anon, authenticated;
grant execute on function public.admin_broadcast_doctors(text, text) to authenticated;
revoke all on function public.create_doctor_daily_reports(date) from public, anon, authenticated;
grant execute on function public.create_doctor_daily_reports(date) to service_role;
grant execute on function public.create_doctor_daily_reports(date) to postgres;
