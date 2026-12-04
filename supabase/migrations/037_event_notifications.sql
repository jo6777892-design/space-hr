-- 037: event notifications that reach the phone (every row in notifications is pushed by trg_notification_push):
--   * shift reminders: 15 min before the shift, "you're late" after the grace period, "shift is over, punch out"
--   * bonus / deduction added to payroll
--   * employee of the month (1st of every month)
-- Attendance violations (late warnings, deductions) already notify the employee from notify_attendance_violation().

-- ---------------------------------------------------------------- send each reminder once
create table if not exists public.notification_events (
  employee_id uuid not null references public.employees(id) on delete cascade,
  ref_date date not null,
  kind text not null,
  created_at timestamptz not null default now(),
  primary key (employee_id, ref_date, kind)
);
alter table public.notification_events enable row level security;
revoke all on public.notification_events from public, anon, authenticated;

create or replace function public.notify_employee_once(
  p_employee uuid, p_ref date, p_kind text, p_title text, p_body text)
returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid; v_profile uuid; v_rows int;
begin
  select company_id, profile_id into v_company, v_profile from public.employees where id = p_employee;
  if v_profile is null then return false; end if;
  insert into public.notification_events (employee_id, ref_date, kind) values (p_employee, p_ref, p_kind)
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return false; end if;
  perform public.notify_profiles(v_company, array[v_profile], p_title, p_body);
  return true;
end $$;
revoke all on function public.notify_employee_once(uuid, date, text, text, text) from public, anon, authenticated;

create or replace function public.fmt_time_ar(p_at timestamptz, p_tz text)
returns text
language sql immutable set search_path = public, pg_temp as $$
  select to_char(p_at at time zone p_tz, 'FMHH12:MI') || case when extract(hour from p_at at time zone p_tz) < 12 then ' ص' else ' م' end;
$$;

-- ---------------------------------------------------------------- shift reminders (cron, every 5 minutes)
create or replace function public.send_shift_reminders()
returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r record; v_plan record; v_in timestamptz; v_out timestamptz; v_status text; v_d date; v_today date;
  v_now timestamptz := now(); v_sent int := 0; v_grace int; v_mins int;
begin
  for r in
    select e.id, coalesce(c.timezone, 'Africa/Cairo') as tz
      from public.employees e join public.companies c on c.id = e.company_id
     where e.is_active and e.profile_id is not null
       and coalesce(c.status::text, 'active') in ('active', 'trial')
       and not coalesce(c.is_platform_owner_company, false)
  loop
    v_today := (v_now at time zone r.tz)::date;
    foreach v_d in array array[v_today, v_today - 1] loop
      begin
        select * into v_plan from public.employee_day_plan(r.id, v_d);
        continue when not coalesce(v_plan.is_working, false) or v_plan.shift_start is null;
        continue when v_now < v_plan.shift_start - interval '16 minutes'
                   or v_now > coalesce(v_plan.shift_end, v_plan.shift_start + interval '12 hours') + interval '40 minutes';
        continue when exists (select 1 from public.leave_requests l
                               where l.employee_id = r.id and l.status = 'approved' and v_d between l.start_date and l.end_date);

        v_in := null; v_out := null; v_status := null;
        select check_in, check_out, status::text into v_in, v_out, v_status
          from public.attendance_logs where employee_id = r.id and work_date = v_d;
        continue when coalesce(v_status, '') = 'leave';

        v_grace := greatest(coalesce(v_plan.grace_minutes, 0), 5);

        if v_in is null and v_now >= v_plan.shift_start - interval '15 minutes' and v_now < v_plan.shift_start then
          v_mins := greatest(1, ceil(extract(epoch from (v_plan.shift_start - v_now)) / 60)::int);
          if public.notify_employee_once(r.id, v_d, 'pre_start',
               '⏰ شيفتك هيبدأ كمان ' || v_mins || ' دقيقة',
               'شيفتك بيبدأ الساعة ' || public.fmt_time_ar(v_plan.shift_start, r.tz)
               || '. اوصل وابصم حضور في الميعاد عشان متتسجلش متأخر.') then
            v_sent := v_sent + 1;
          end if;

        elsif v_in is null and v_now >= v_plan.shift_start + make_interval(mins => v_grace)
              and v_now < v_plan.shift_start + interval '2 hours' then
          v_mins := floor(extract(epoch from (v_now - v_plan.shift_start)) / 60)::int;
          if public.notify_employee_once(r.id, v_d, 'late_alert',
               '⚠️ إنت متأخر ' || v_mins || ' دقيقة',
               'شيفتك بدأ الساعة ' || public.fmt_time_ar(v_plan.shift_start, r.tz)
               || ' ولسه مبصمتش حضور. ابصم أول ما توصل، والتأخير ممكن يتسجل عليك إنذار أو خصم.') then
            v_sent := v_sent + 1;
          end if;
        end if;

        if v_plan.shift_end is not null and v_in is not null and v_out is null
           and v_now >= v_plan.shift_end and v_now < v_plan.shift_end + interval '35 minutes' then
          if public.notify_employee_once(r.id, v_d, 'shift_end',
               '🏁 معاد شيفتك خلص',
               'شيفتك خلص الساعة ' || public.fmt_time_ar(v_plan.shift_end, r.tz)
               || '. متنساش تبصم انصراف قبل ما تمشي.') then
            v_sent := v_sent + 1;
          end if;
        end if;
      exception when others then
        raise warning 'shift reminder failed for %: %', r.id, sqlerrm;
      end;
    end loop;
  end loop;

  delete from public.notification_events where created_at < now() - interval '60 days';
  return v_sent;
end $$;
revoke all on function public.send_shift_reminders() from public, anon, authenticated;

-- ---------------------------------------------------------------- bonus / deduction added
create or replace function public.trg_payroll_adjustment_notify()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_profile uuid; v_amount text; v_title text; v_body text;
begin
  select profile_id into v_profile from public.employees where id = new.employee_id;
  if v_profile is null or v_profile = auth.uid() then return new; end if;
  v_amount := to_char(abs(new.amount), 'FM999,999,990.##') || ' ج.م';
  if new.adjustment_type::text = 'bonus' then
    v_title := '🎉 نزلت لك مكافأة ' || v_amount;
    v_body := 'تمت إضافة مكافأة بقيمة ' || v_amount || ' على راتبك';
  elsif new.adjustment_type::text = 'penalty' then
    v_title := 'تم تسجيل جزاء ' || v_amount;
    v_body := 'تم تسجيل جزاء بقيمة ' || v_amount || ' على راتبك';
  else
    v_title := 'تم تسجيل خصم ' || v_amount;
    v_body := 'تم تسجيل خصم بقيمة ' || v_amount || ' من راتبك';
  end if;
  v_body := v_body || coalesce(' (' || to_char(new.effective_date, 'YYYY-MM') || ')', '')
    || coalesce(' — السبب: ' || nullif(trim(new.reason), ''), '') || '.';
  perform public.notify_profiles(new.company_id, array[v_profile], v_title, v_body);
  return new;
exception when others then
  raise warning 'payroll adjustment notification failed: %', sqlerrm;
  return new;
end $$;
revoke all on function public.trg_payroll_adjustment_notify() from public, anon, authenticated;

drop trigger if exists trg_payroll_adjustment_notify on public.payroll_adjustments;
create trigger trg_payroll_adjustment_notify
after insert on public.payroll_adjustments
for each row execute function public.trg_payroll_adjustment_notify();

-- ---------------------------------------------------------------- employee of the month
-- Same ranking as 034, for a given company (cron has no signed-in user).
create or replace function public.employee_of_month_for(p_company uuid, p_year int default null, p_month int default null)
returns table (employee_id uuid, full_name text, job_title text, branch_name text,
               present_days int, late_days int, absent_days int, score numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_tz text; v_from date; v_to date;
begin
  if p_company is null then return; end if;
  select coalesce(timezone, 'Africa/Cairo') into v_tz from public.companies where id = p_company;
  if p_year is null or p_month is null then
    v_from := (date_trunc('month', (now() at time zone v_tz)) - interval '1 month')::date;
  else
    v_from := make_date(p_year, p_month, 1);
  end if;
  v_to := (v_from + interval '1 month')::date;

  return query
  with s as (
    select a.employee_id,
           count(*) filter (where a.status = 'present')::int as present_days,
           count(*) filter (where a.status = 'late')::int as late_days,
           count(*) filter (where a.status = 'absent')::int as absent_days,
           count(*) filter (where a.status = 'missing_punch')::int as missing_days,
           coalesce(sum(a.late_minutes), 0)::numeric as late_minutes
      from public.attendance_logs a
     where a.company_id = p_company and a.work_date >= v_from and a.work_date < v_to
     group by a.employee_id
  ), b as (
    select bs.employee_id, coalesce(avg(bs.score), 0)::numeric as bonus_avg
      from public.bonus_scores bs
     where bs.company_id = p_company
       and bs.period_year = extract(year from v_from)::int and bs.period_month = extract(month from v_from)::int
     group by bs.employee_id
  )
  select e.id, e.full_name, e.job_title, br.name,
         s.present_days, s.late_days, s.absent_days,
         round(s.present_days * 3 + s.late_days * 1 - s.absent_days * 4 - s.missing_days * 2
               - least(s.late_minutes / 30, 10) + coalesce(b.bonus_avg, 0) / 10, 1) as score
    from s
    join public.employees e on e.id = s.employee_id and e.is_active
    left join public.branches br on br.id = e.branch_id
    left join b on b.employee_id = s.employee_id
   where s.present_days + s.late_days > 0
   order by score desc, s.late_minutes asc, e.full_name
   limit 3;
end $$;
revoke all on function public.employee_of_month_for(uuid, int, int) from public, anon, authenticated;

create or replace function public.employee_of_month(p_year int default null, p_month int default null)
returns table (employee_id uuid, full_name text, job_title text, branch_name text,
               present_days int, late_days int, absent_days int, score numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select * from public.employee_of_month_for(public.current_company_id(), p_year, p_month);
$$;
revoke all on function public.employee_of_month(int, int) from public, anon;
grant execute on function public.employee_of_month(int, int) to authenticated;

create or replace function public.announce_employee_of_month()
returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare c record; w record; v_month date; v_label text; v_winner uuid; v_others uuid[]; v_rows int; v_sent int := 0;
begin
  for c in select id, coalesce(timezone, 'Africa/Cairo') tz from public.companies
            where not coalesce(is_platform_owner_company, false) and coalesce(status::text, 'active') in ('active', 'trial')
  loop
    v_month := (date_trunc('month', (now() at time zone c.tz)) - interval '1 month')::date;
    select * into w from public.employee_of_month_for(c.id) limit 1;
    continue when w.employee_id is null;
    -- once per company and month, even when the winner has no app account
    insert into public.notification_events (employee_id, ref_date, kind) values (w.employee_id, v_month, 'employee_of_month')
    on conflict do nothing;
    get diagnostics v_rows = row_count;
    continue when v_rows = 0;
    v_label := to_char(v_month, 'MM/YYYY');
    select profile_id into v_winner from public.employees where id = w.employee_id;
    if v_winner is not null then
      perform public.notify_profiles(c.id, array[v_winner], '🏆 مبروك! إنت موظف الشهر',
        'إنت موظف شهر ' || v_label || ' — ' || w.present_days || ' يوم حضور في الميعاد. شكراً على مجهودك، كمّل كده!');
    end if;
    select coalesce(array_agg(p.id), '{}') into v_others from public.profiles p
     where p.company_id = c.id and p.id is distinct from v_winner;
    perform public.notify_profiles(c.id, v_others, '🏆 موظف الشهر: ' || w.full_name,
      w.full_name || coalesce(' (' || w.branch_name || ')', '') || ' هو موظف شهر ' || v_label || '. ألف مبروك!');
    v_sent := v_sent + 1;
  end loop;
  return v_sent;
end $$;
revoke all on function public.announce_employee_of_month() from public, anon, authenticated;

-- ---------------------------------------------------------------- schedules
do $$
begin
  if exists (select 1 from cron.job where jobname = 'space-hr-shift-reminders') then
    perform cron.unschedule('space-hr-shift-reminders');
  end if;
  perform cron.schedule('space-hr-shift-reminders', '*/5 * * * *', 'select public.send_shift_reminders()');
  if exists (select 1 from cron.job where jobname = 'space-hr-employee-of-month') then
    perform cron.unschedule('space-hr-employee-of-month');
  end if;
  -- 07:00 UTC on the 1st = 09:00 Cairo
  perform cron.schedule('space-hr-employee-of-month', '0 7 1 * *', 'select public.announce_employee_of_month()');
end $$;
