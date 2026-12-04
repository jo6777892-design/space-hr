-- 029: Overtime (manager approval) + branch check-in location (geofence) with change limit
--
-- Overtime
--   * An employee still checked in more than overtime_threshold_minutes (30) after the scheduled
--     shift end gets an overtime request; branch managers + HR are notified while it is happening.
--   * Payable minutes = minutes after the shift end beyond the first 30 minutes, capped at overtime_max_hours.
--   * Paid at the base hourly rate x overtime_rate (1.0) only when a manager/HR approves.
--   * Arriving early never adds paid time: worked time counts from the shift start (028).
--
-- Branch location
--   * Check-in and check-out are only accepted within the branch radius (default 20 m).
--   * HR, the accountant, and the branch manager can set the location; each branch may be set 3 times.
--     From the 4th change on, the change becomes a request the platform owner approves or rejects.

-- ---------------------------------------------------------------- policy columns
alter table public.payroll_policies
  add column if not exists overtime_enabled boolean not null default true,
  add column if not exists overtime_threshold_minutes integer not null default 30 check (overtime_threshold_minutes between 0 and 240),
  add column if not exists overtime_rate numeric(4,2) not null default 1 check (overtime_rate between 0 and 5),
  add column if not exists overtime_max_hours numeric(4,2) not null default 6 check (overtime_max_hours between 0 and 16);
grant update (overtime_enabled, overtime_threshold_minutes, overtime_rate, overtime_max_hours) on public.payroll_policies to authenticated;
grant insert (overtime_enabled, overtime_threshold_minutes, overtime_rate, overtime_max_hours) on public.payroll_policies to authenticated;

-- ---------------------------------------------------------------- overtime requests
create table if not exists public.overtime_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  shift_end timestamptz not null,
  check_out timestamptz,
  total_minutes integer not null default 0,     -- minutes after the shift end
  payable_minutes integer not null default 0,   -- after the threshold, capped
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'void')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_notes text check (review_notes is null or char_length(review_notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, work_date)
);
create index if not exists overtime_requests_company_idx on public.overtime_requests (company_id, work_date desc);

alter table public.overtime_requests enable row level security;
drop policy if exists overtime_requests_select_scoped on public.overtime_requests;
create policy overtime_requests_select_scoped on public.overtime_requests
  for select to authenticated using (
    company_id = public.current_company_id()
    and (
      public.current_app_role() in ('hr', 'accountant')
      or employee_id = public.current_employee_id()
      or (
        public.current_app_role() = 'manager'
        and exists (
          select 1 from public.employees e
          where e.id = overtime_requests.employee_id
            and (public.current_branch_id() is null or e.branch_id is null or e.branch_id = public.current_branch_id())
        )
      )
    )
  );
revoke all on public.overtime_requests from anon, authenticated;
grant select on public.overtime_requests to authenticated;

-- notify HR + branch managers (and optionally accountants) of an employee
create or replace function public.notify_employee_supervisors(p_employee uuid, p_title text, p_body text, p_include_accountants boolean default false)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid; v_branch uuid; v_profile uuid; v_ids uuid[];
begin
  select company_id, branch_id, profile_id into v_company, v_branch, v_profile from public.employees where id = p_employee;
  if v_company is null then return; end if;
  select coalesce(array_agg(p.id), '{}') into v_ids
  from public.profiles p
  where p.company_id = v_company and p.id is distinct from v_profile
    and (p.role = 'hr'
         or (p.role = 'manager' and (p.branch_id is null or v_branch is null or p.branch_id = v_branch))
         or (p_include_accountants and p.role = 'accountant'));
  perform public.notify_profiles(v_company, v_ids, p_title, p_body);
end $$;
revoke all on function public.notify_employee_supervisors(uuid, text, text, boolean) from public, anon, authenticated;

-- create / refresh the overtime request of one employee-day
create or replace function public.evaluate_overtime(p_employee uuid, p_date date)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_emp record; v_pol public.payroll_policies; v_plan record; v_log public.attendance_logs;
  v_req public.overtime_requests; v_until timestamptz; v_total integer; v_payable integer; v_cap integer;
begin
  select e.id, e.company_id, e.full_name, e.profile_id, e.is_active into v_emp from public.employees e where e.id = p_employee;
  if not found then return; end if;
  v_pol := public.company_payroll_policy(v_emp.company_id);
  select * into v_req from public.overtime_requests where employee_id = p_employee and work_date = p_date for update;
  select * into v_plan from public.employee_day_plan(p_employee, p_date);
  select * into v_log from public.attendance_logs where employee_id = p_employee and work_date = p_date;

  if not v_pol.overtime_enabled or not v_emp.is_active or not coalesce(v_plan.is_working, false)
     or v_plan.shift_end is null or v_log.check_in is null then
    if v_req.id is not null and v_req.status = 'pending' then
      update public.overtime_requests set status = 'void', updated_at = now() where id = v_req.id;
    end if;
    return;
  end if;

  v_until := coalesce(v_log.check_out, now());
  v_total := greatest(0, floor(extract(epoch from (v_until - v_plan.shift_end)) / 60)::integer);
  v_cap := (v_pol.overtime_max_hours * 60)::integer;
  v_payable := least(greatest(0, v_total - v_pol.overtime_threshold_minutes), v_cap);

  if v_total <= v_pol.overtime_threshold_minutes then
    -- left within the threshold: no overtime
    if v_req.id is not null and v_req.status = 'pending' and v_log.check_out is not null then
      update public.overtime_requests set status = 'void', check_out = v_log.check_out, total_minutes = v_total,
        payable_minutes = 0, updated_at = now() where id = v_req.id;
    end if;
    return;
  end if;

  if v_req.id is null then
    insert into public.overtime_requests (company_id, employee_id, work_date, shift_end, check_out, total_minutes, payable_minutes)
    values (v_emp.company_id, p_employee, p_date, v_plan.shift_end, v_log.check_out, v_total, v_payable)
    on conflict (employee_id, work_date) do nothing;
    perform public.notify_employee_supervisors(
      p_employee,
      'عمل إضافي يحتاج موافقتك: ' || v_emp.full_name,
      case when v_log.check_out is null
        then v_emp.full_name || ' ما زال يعمل بعد نهاية الشيفت (انتهى الساعة '
             || to_char(v_plan.shift_end at time zone coalesce((select timezone from public.companies where id = v_emp.company_id), 'Africa/Cairo'), 'HH24:MI')
             || '). وافق أو ارفض احتساب الإضافي من صفحة الحضور.'
        else v_emp.full_name || ' عمل ' || v_total || ' دقيقة بعد نهاية الشيفت يوم ' || to_char(p_date, 'YYYY-MM-DD')
             || '. الإضافي المحتسب عند الموافقة: ' || v_payable || ' دقيقة.'
      end);
    if v_emp.profile_id is not null then
      perform public.notify_profiles(v_emp.company_id, array[v_emp.profile_id], 'تم تسجيل عمل إضافي',
        'تم تسجيل وجودك بعد نهاية الشيفت يوم ' || to_char(p_date, 'YYYY-MM-DD')
        || '. يُحتسب الإضافي بعد أول ' || v_pol.overtime_threshold_minutes || ' دقيقة وبعد موافقة المدير.');
    end if;
  elsif v_req.status in ('pending', 'approved', 'void') then
    update public.overtime_requests
    set check_out = v_log.check_out, total_minutes = v_total, payable_minutes = v_payable, shift_end = v_plan.shift_end,
        status = case when v_req.status = 'void' then 'pending' else v_req.status end, updated_at = now()
    where id = v_req.id;
  end if;
end $$;
revoke all on function public.evaluate_overtime(uuid, date) from public, anon, authenticated;

-- scan open check-ins (cron, every 5 minutes)
create or replace function public.run_overtime_scan()
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record;
begin
  for r in
    select a.employee_id, a.work_date
    from public.attendance_logs a
    join public.companies c on c.id = a.company_id and c.status in ('active', 'trial')
    where a.check_in is not null and a.check_out is null
      and a.work_date >= (now() at time zone coalesce(c.timezone, 'Africa/Cairo'))::date - 1
  loop
    begin
      perform public.evaluate_overtime(r.employee_id, r.work_date);
    exception when others then
      raise warning 'overtime scan failed for %: %', r.employee_id, sqlerrm;
    end;
  end loop;
end $$;
revoke all on function public.run_overtime_scan() from public, anon, authenticated;

-- approve / reject (HR or the employee's branch manager)
create or replace function public.review_overtime(p_request_id uuid, p_decision text, p_notes text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v record; v_role public.app_role := public.current_app_role();
begin
  if p_decision not in ('approved', 'rejected') then raise exception 'Invalid decision.'; end if;
  select o.*, e.branch_id, e.full_name, e.profile_id into v
  from public.overtime_requests o join public.employees e on e.id = o.employee_id
  where o.id = p_request_id and o.company_id = public.current_company_id()
  for update of o;
  if not found then raise exception 'Overtime request not found.'; end if;
  if v.employee_id = public.current_employee_id() then raise exception 'You cannot review your own overtime.'; end if;
  if not (v_role = 'hr' or (v_role = 'manager' and (public.current_branch_id() is null or v.branch_id is null or v.branch_id = public.current_branch_id()))) then
    raise exception 'Not allowed.';
  end if;
  if v.status not in ('pending', 'approved', 'rejected') then raise exception 'This request is no longer open.'; end if;

  update public.overtime_requests
  set status = p_decision, reviewed_by = auth.uid(), reviewed_at = now(),
      review_notes = nullif(left(trim(coalesce(p_notes, '')), 500), ''), updated_at = now()
  where id = p_request_id;

  if v.profile_id is not null then
    perform public.notify_profiles(v.company_id, array[v.profile_id],
      case when p_decision = 'approved' then 'تمت الموافقة على العمل الإضافي' else 'تم رفض احتساب العمل الإضافي' end,
      'العمل الإضافي يوم ' || to_char(v.work_date, 'YYYY-MM-DD')
      || case when p_decision = 'approved' then ' — سيُضاف للراتب بسعر الساعة الأساسي.' else '.' end
      || coalesce(' ملاحظة: ' || nullif(trim(coalesce(p_notes, '')), ''), ''));
  end if;
  if p_decision = 'approved' then
    perform public.notify_profiles(v.company_id,
      (select coalesce(array_agg(p.id), '{}') from public.profiles p where p.company_id = v.company_id and p.role = 'accountant'),
      'عمل إضافي معتمد: ' || v.full_name,
      'يوم ' || to_char(v.work_date, 'YYYY-MM-DD') || ' — يُحتسب في مسير الرواتب.');
  end if;
end $$;
revoke all on function public.review_overtime(uuid, text, text) from public, anon;
grant execute on function public.review_overtime(uuid, text, text) to authenticated;

-- attendance trigger: violations (028) + overtime
create or replace function public.trg_attendance_evaluate()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  begin
    perform public.evaluate_employee_day(new.employee_id, new.work_date);
    perform public.evaluate_overtime(new.employee_id, new.work_date);
    if tg_op = 'UPDATE' and (old.employee_id <> new.employee_id or old.work_date <> new.work_date) then
      perform public.evaluate_employee_day(old.employee_id, old.work_date);
      perform public.evaluate_overtime(old.employee_id, old.work_date);
    end if;
  exception when others then
    raise warning 'attendance evaluation failed: %', sqlerrm;
  end;
  return null;
end $$;

-- missing punch must not fire while overtime can still be running
create or replace function public.evaluate_employee_day(p_employee uuid, p_date date)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_emp record; v_pol public.payroll_policies; v_plan record; v_log public.attendance_logs;
  v_on_leave boolean; v_now timestamptz := now(); v_tz text; v_day_end timestamptz; v_punch_grace interval;
  v_raw_late integer := 0; v_late boolean := false; v_missing boolean := false; v_absent boolean := false;
begin
  select e.id, e.company_id, e.hire_date, e.is_active, coalesce(c.timezone, 'Africa/Cairo') as tz, c.status as company_status
    into v_emp
  from public.employees e join public.companies c on c.id = e.company_id
  where e.id = p_employee;
  if not found then return; end if;

  v_pol := public.company_payroll_policy(v_emp.company_id);

  if not v_pol.violations_enabled or not v_emp.is_active or p_date < v_emp.hire_date
     or v_emp.company_status not in ('active', 'trial') then
    perform public.set_attendance_violation(v_emp.company_id, p_employee, p_date, t, false, null)
    from unnest(array['late', 'missing_punch', 'absence']) as t;
    return;
  end if;

  v_tz := v_emp.tz;
  select * into v_plan from public.employee_day_plan(p_employee, p_date);
  select * into v_log from public.attendance_logs where employee_id = p_employee and work_date = p_date;

  v_on_leave := coalesce(v_log.status::text, '') = 'leave'
    or exists (select 1 from public.leave_requests l
               where l.employee_id = p_employee and l.status = 'approved'
                 and p_date between l.start_date and l.end_date);

  v_day_end := coalesce(v_plan.shift_end, ((p_date + 1)::timestamp) at time zone v_tz);
  v_punch_grace := case when v_pol.overtime_enabled
                        then greatest(interval '2 hours', make_interval(mins => (v_pol.overtime_threshold_minutes + v_pol.overtime_max_hours * 60)::integer))
                        else interval '2 hours' end;

  if coalesce(v_plan.is_working, false) and not v_on_leave then
    if v_plan.shift_start is not null and v_log.check_in is not null then
      v_raw_late := greatest(0, floor(extract(epoch from (v_log.check_in - v_plan.shift_start)) / 60)::integer);
      v_late := v_raw_late > v_pol.late_threshold_minutes;
    end if;

    v_missing := v_log.id is not null and (
      v_log.status::text = 'missing_punch'
      or (v_log.check_in is not null and v_log.check_out is null and v_now > v_day_end + v_punch_grace)
    );

    v_absent := v_plan.shift_id is not null and v_now > v_day_end
      and (v_log.id is null or (v_log.check_in is null and v_log.status::text = 'absent'));
  end if;

  perform public.set_attendance_violation(v_emp.company_id, p_employee, p_date, 'late', v_late,
                                          case when v_late then v_raw_late end);
  perform public.set_attendance_violation(v_emp.company_id, p_employee, p_date, 'missing_punch', v_missing, null);
  perform public.set_attendance_violation(v_emp.company_id, p_employee, p_date, 'absence', v_absent, null);
end $$;
revoke all on function public.evaluate_employee_day(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------- payroll: overtime
alter table public.payroll_items
  add column if not exists overtime_hours numeric(8,2) not null default 0,
  add column if not exists overtime_amount numeric(12,2) not null default 0;

drop function if exists public.generate_payroll_run(integer, integer);
drop function if exists public.calculate_payroll(integer, integer, uuid);

create function public.calculate_payroll(p_year integer, p_month integer, p_employee uuid default null)
returns table (
  employee_id uuid, full_name text, employee_code text,
  base_salary numeric, working_days integer, daily_rate numeric, hourly_rate numeric,
  scheduled_hours numeric, worked_hours numeric, short_hours numeric, short_hours_deduction numeric,
  leave_days integer, absence_days integer, absence_deduction numeric,
  warnings_count integer, violation_deduction_days numeric, violation_deduction numeric,
  not_employed_days integer, not_employed_deduction numeric,
  overtime_hours numeric, overtime_pending_hours numeric, overtime_amount numeric,
  bonuses numeric, penalties numeric, manual_deductions numeric,
  total_deductions numeric, net_salary numeric
)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_company uuid := public.current_company_id(); v_role public.app_role := public.current_app_role();
  v_only uuid := p_employee; v_first date; v_last date; v_today date; v_tz text; v_pol public.payroll_policies;
  e record; d date; v_plan record; v_log public.attendance_logs; v_leave boolean;
  v_wd integer; v_att integer; v_sched_min numeric; v_worked_min numeric; v_short_frac numeric; v_leave_days integer; v_pre integer;
  v_eff_start timestamptz; v_eff_end timestamptz; v_w numeric;
  v_base numeric; v_daily numeric; v_hourly numeric;
  v_abs integer; v_abs_days numeric; v_warn integer; v_viol_days numeric;
  v_ot_min numeric; v_ot_pending numeric; v_ot_amount numeric;
  v_bon numeric; v_pen numeric; v_ded numeric; v_short_ded numeric; v_total numeric;
begin
  if v_company is null then raise exception 'Not allowed.'; end if;
  if p_month not between 1 and 12 or p_year not between 2000 and 2100 then raise exception 'Invalid period.'; end if;
  if v_role not in ('hr', 'accountant') then
    v_only := public.current_employee_id();
    if v_only is null then raise exception 'Not allowed.'; end if;
  end if;

  select coalesce(c.timezone, 'Africa/Cairo') into v_tz from public.companies c where c.id = v_company;
  v_today := (now() at time zone v_tz)::date;
  v_first := make_date(p_year, p_month, 1);
  v_last := (v_first + interval '1 month' - interval '1 day')::date;
  v_pol := public.company_payroll_policy(v_company);

  for e in
    select em.id, em.full_name, em.employee_code, em.hire_date, coalesce(ec.base_salary, 0) as base
    from public.employees em
    left join public.employee_compensation ec on ec.employee_id = em.id
    where em.company_id = v_company
      and (v_only is null or em.id = v_only)
      and (em.is_active or v_only is not null)
      and em.hire_date <= v_last
    order by em.full_name
  loop
    v_wd := 0; v_att := 0; v_sched_min := 0; v_worked_min := 0; v_short_frac := 0; v_leave_days := 0; v_pre := 0;

    for d in select generate_series(v_first, v_last, interval '1 day')::date loop
      select * into v_plan from public.employee_day_plan(e.id, d);
      if not coalesce(v_plan.is_working, false) then continue; end if;
      v_wd := v_wd + 1;
      if d < e.hire_date then v_pre := v_pre + 1; continue; end if;
      if d > v_today then continue; end if;

      select * into v_log from public.attendance_logs al where al.employee_id = e.id and al.work_date = d;
      v_leave := coalesce(v_log.status::text, '') = 'leave'
        or exists (select 1 from public.leave_requests l
                   where l.employee_id = e.id and l.status = 'approved' and d between l.start_date and l.end_date);
      if v_leave then v_leave_days := v_leave_days + 1; continue; end if;

      if v_log.check_in is null then continue; end if;

      v_att := v_att + 1;
      v_sched_min := v_sched_min + v_plan.shift_minutes;
      if v_plan.shift_start is null then
        v_worked_min := v_worked_min + v_plan.shift_minutes;
        continue;
      end if;

      v_eff_start := case when v_log.check_in <= v_plan.shift_start + make_interval(mins => v_plan.grace_minutes)
                          then v_plan.shift_start else v_log.check_in end;
      v_eff_end := case when v_log.check_out is null then v_plan.shift_end
                        else least(v_log.check_out, v_plan.shift_end) end;
      v_w := greatest(0, least(v_plan.shift_minutes, extract(epoch from (v_eff_end - v_eff_start)) / 60));
      v_worked_min := v_worked_min + v_w;
      v_short_frac := v_short_frac + (v_plan.shift_minutes - v_w) / v_plan.shift_minutes;
    end loop;

    v_base := e.base;
    v_daily := case when v_wd > 0 then v_base / v_wd else v_base / 30 end;
    v_hourly := case when v_att > 0 and v_sched_min > 0 then v_daily / (v_sched_min / v_att / 60.0)
                     else v_daily / 8 end;

    select count(*) filter (where av.violation_type = 'absence'),
           coalesce(sum(av.deduction_days) filter (where av.violation_type = 'absence'), 0),
           count(*) filter (where av.action = 'warning'),
           coalesce(sum(av.deduction_days) filter (where av.violation_type <> 'absence'), 0)
      into v_abs, v_abs_days, v_warn, v_viol_days
    from public.attendance_violations av
    where av.employee_id = e.id and av.status = 'active' and av.work_date between v_first and v_last;

    select coalesce(sum(o.payable_minutes) filter (where o.status = 'approved'), 0),
           coalesce(sum(o.payable_minutes) filter (where o.status = 'pending'), 0)
      into v_ot_min, v_ot_pending
    from public.overtime_requests o
    where o.employee_id = e.id and o.work_date between v_first and v_last;
    v_ot_amount := round(v_ot_min / 60.0 * v_hourly * v_pol.overtime_rate, 2);

    select coalesce(sum(pa.amount) filter (where pa.adjustment_type = 'bonus'), 0),
           coalesce(sum(pa.amount) filter (where pa.adjustment_type = 'penalty'), 0),
           coalesce(sum(pa.amount) filter (where pa.adjustment_type = 'deduction'), 0)
      into v_bon, v_pen, v_ded
    from public.payroll_adjustments pa
    where pa.employee_id = e.id and pa.effective_date between v_first and v_last;

    v_short_ded := case when v_pol.deduct_short_hours then round(v_short_frac * v_daily, 2) else 0 end;
    v_total := v_short_ded + round(v_abs_days * v_daily, 2) + round(v_viol_days * v_daily, 2)
               + round(v_pre * v_daily, 2) + v_ded;

    employee_id := e.id; full_name := e.full_name; employee_code := e.employee_code;
    base_salary := round(v_base, 2); working_days := v_wd;
    daily_rate := round(v_daily, 2); hourly_rate := round(v_hourly, 2);
    scheduled_hours := round(v_sched_min / 60.0, 2); worked_hours := round(v_worked_min / 60.0, 2);
    short_hours := round((v_sched_min - v_worked_min) / 60.0, 2); short_hours_deduction := v_short_ded;
    leave_days := v_leave_days; absence_days := v_abs; absence_deduction := round(v_abs_days * v_daily, 2);
    warnings_count := v_warn; violation_deduction_days := v_viol_days; violation_deduction := round(v_viol_days * v_daily, 2);
    not_employed_days := v_pre; not_employed_deduction := round(v_pre * v_daily, 2);
    overtime_hours := round(v_ot_min / 60.0, 2); overtime_pending_hours := round(v_ot_pending / 60.0, 2);
    overtime_amount := v_ot_amount;
    bonuses := v_bon; penalties := v_pen; manual_deductions := v_ded;
    total_deductions := round(v_total, 2);
    net_salary := greatest(0, round(v_base + v_bon + v_ot_amount - v_pen - v_total, 2));
    return next;
  end loop;
end $$;
revoke all on function public.calculate_payroll(integer, integer, uuid) from public, anon;
grant execute on function public.calculate_payroll(integer, integer, uuid) to authenticated;

create function public.generate_payroll_run(p_year integer, p_month integer)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id(); v_run public.payroll_runs; r record;
begin
  if v_company is null or public.current_app_role() not in ('hr', 'accountant') then raise exception 'Not allowed.'; end if;

  select * into v_run from public.payroll_runs
  where company_id = v_company and period_year = p_year and period_month = p_month for update;
  if found and v_run.status <> 'draft' then
    raise exception 'This payroll run is already %; it can no longer be recalculated.', v_run.status;
  end if;
  if not found then
    insert into public.payroll_runs (company_id, period_year, period_month, created_by)
    values (v_company, p_year, p_month, auth.uid()) returning * into v_run;
  end if;

  delete from public.payroll_items pi
  where pi.payroll_run_id = v_run.id
    and not exists (select 1 from public.employees em where em.id = pi.employee_id and em.is_active);

  for r in select * from public.calculate_payroll(p_year, p_month, null) loop
    insert into public.payroll_items (company_id, payroll_run_id, employee_id, base_salary, total_bonuses,
      total_penalties, total_deductions, net_salary, working_days, worked_hours, scheduled_hours, absence_days,
      attendance_deduction, violation_deduction, overtime_hours, overtime_amount, details, notes)
    values (v_company, v_run.id, r.employee_id, r.base_salary, r.bonuses + r.overtime_amount, r.penalties, r.total_deductions, r.net_salary,
      r.working_days, r.worked_hours, r.scheduled_hours, r.absence_days,
      r.short_hours_deduction + r.not_employed_deduction, r.absence_deduction + r.violation_deduction,
      r.overtime_hours, r.overtime_amount, to_jsonb(r), 'auto')
    on conflict (payroll_run_id, employee_id) do update set
      base_salary = excluded.base_salary, total_bonuses = excluded.total_bonuses,
      total_penalties = excluded.total_penalties, total_deductions = excluded.total_deductions,
      net_salary = excluded.net_salary, working_days = excluded.working_days, worked_hours = excluded.worked_hours,
      scheduled_hours = excluded.scheduled_hours, absence_days = excluded.absence_days,
      attendance_deduction = excluded.attendance_deduction, violation_deduction = excluded.violation_deduction,
      overtime_hours = excluded.overtime_hours, overtime_amount = excluded.overtime_amount,
      details = excluded.details, notes = excluded.notes;
  end loop;
  return v_run.id;
end $$;
revoke all on function public.generate_payroll_run(integer, integer) from public, anon;
grant execute on function public.generate_payroll_run(integer, integer) to authenticated;

-- ---------------------------------------------------------------- branch location
alter table public.branches alter column geofence_radius_m set default 20;

-- location columns can only change through set_branch_location / the platform owner review
revoke insert, update on public.branches from authenticated;
grant insert (company_id, name, code, address, phone, is_active) on public.branches to authenticated;
grant update (name, code, address, phone, is_active) on public.branches to authenticated;

create table if not exists public.branch_location_changes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  radius_m integer not null check (radius_m between 10 and 1000),
  reason text check (reason is null or char_length(reason) <= 500),
  requested_by uuid references public.profiles(id) on delete set null,
  status text not null check (status in ('applied', 'pending', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_notes text check (review_notes is null or char_length(review_notes) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists branch_location_changes_branch_idx on public.branch_location_changes (branch_id, created_at desc);
create unique index if not exists branch_location_changes_one_pending on public.branch_location_changes (branch_id) where status = 'pending';

alter table public.branch_location_changes enable row level security;
drop policy if exists branch_location_changes_select on public.branch_location_changes;
create policy branch_location_changes_select on public.branch_location_changes
  for select to authenticated using (
    public.is_platform_owner()
    or (company_id = public.current_company_id() and public.current_app_role() in ('hr', 'accountant', 'manager'))
  );
revoke all on public.branch_location_changes from anon, authenticated;
grant select on public.branch_location_changes to authenticated;

create or replace function public.branch_location_limit() returns integer language sql immutable set search_path = public, pg_temp as $$ select 3 $$;

create or replace function public.set_branch_location(
  p_branch_id uuid, p_lat double precision, p_lng double precision, p_radius_m integer default 20, p_reason text default null
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_company uuid := public.current_company_id(); v_role public.app_role := public.current_app_role();
  v_branch public.branches; v_used integer; v_id uuid; v_owner record; v_company_name text;
begin
  if v_company is null or v_role not in ('hr', 'accountant', 'manager') then raise exception 'Not allowed.'; end if;
  select * into v_branch from public.branches where id = p_branch_id and company_id = v_company for update;
  if not found then raise exception 'Branch not found.'; end if;
  if v_role = 'manager' and public.current_branch_id() is not null and public.current_branch_id() <> p_branch_id then
    raise exception 'Managers can only set the location of their own branch.';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Invalid coordinates.';
  end if;
  if coalesce(p_radius_m, 20) not between 10 and 1000 then raise exception 'Radius must be between 10 and 1000 meters.'; end if;

  select count(*) into v_used from public.branch_location_changes
  where branch_id = p_branch_id and status in ('applied', 'approved');

  if v_used < public.branch_location_limit() then
    insert into public.branch_location_changes (company_id, branch_id, lat, lng, radius_m, reason, requested_by, status)
    values (v_company, p_branch_id, p_lat, p_lng, coalesce(p_radius_m, 20), nullif(trim(coalesce(p_reason, '')), ''), auth.uid(), 'applied');
    update public.branches
    set geofence_lat = p_lat, geofence_lng = p_lng, geofence_radius_m = coalesce(p_radius_m, 20), require_geofence = true
    where id = p_branch_id;
    perform public.notify_profiles(v_company,
      (select coalesce(array_agg(p.id), '{}') from public.profiles p
       where p.company_id = v_company and p.id <> auth.uid() and p.role in ('hr', 'accountant', 'manager')),
      'تم تحديد موقع البصمة: ' || v_branch.name,
      'نطاق ' || coalesce(p_radius_m, 20) || ' متر. المتبقي من مرات التعديل: ' || (public.branch_location_limit() - v_used - 1) || '.');
    return jsonb_build_object('status', 'applied', 'remaining', public.branch_location_limit() - v_used - 1);
  end if;

  if exists (select 1 from public.branch_location_changes where branch_id = p_branch_id and status = 'pending') then
    raise exception 'A location change for this branch is already waiting for the platform owner.';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'The change limit is reached: write the reason for the platform owner.';
  end if;

  insert into public.branch_location_changes (company_id, branch_id, lat, lng, radius_m, reason, requested_by, status)
  values (v_company, p_branch_id, p_lat, p_lng, coalesce(p_radius_m, 20), trim(p_reason), auth.uid(), 'pending')
  returning id into v_id;

  select name into v_company_name from public.companies where id = v_company;
  for v_owner in select id, company_id from public.profiles where role = 'owner' loop
    perform public.notify_profiles(v_owner.company_id, array[v_owner.id],
      'طلب تغيير موقع البصمة: ' || v_company_name,
      'الفرع: ' || v_branch.name || ' — تجاوز حد ' || public.branch_location_limit() || ' تعديلات. السبب: ' || trim(p_reason));
  end loop;
  return jsonb_build_object('status', 'pending', 'request_id', v_id, 'remaining', 0);
end $$;
revoke all on function public.set_branch_location(uuid, double precision, double precision, integer, text) from public, anon;
grant execute on function public.set_branch_location(uuid, double precision, double precision, integer, text) to authenticated;

create or replace function public.review_branch_location_change(p_request_id uuid, p_decision text, p_notes text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.branch_location_changes; v_branch_name text;
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can review this request.'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Invalid decision.'; end if;
  select * into v from public.branch_location_changes where id = p_request_id for update;
  if not found or v.status <> 'pending' then raise exception 'Request not found or already reviewed.'; end if;

  update public.branch_location_changes
  set status = p_decision, reviewed_by = auth.uid(), reviewed_at = now(),
      review_notes = nullif(left(trim(coalesce(p_notes, '')), 500), '')
  where id = p_request_id;

  if p_decision = 'approved' then
    update public.branches
    set geofence_lat = v.lat, geofence_lng = v.lng, geofence_radius_m = v.radius_m, require_geofence = true
    where id = v.branch_id;
  end if;

  select name into v_branch_name from public.branches where id = v.branch_id;
  perform public.notify_profiles(v.company_id,
    (select coalesce(array_agg(p.id), '{}') from public.profiles p
     where p.company_id = v.company_id and (p.id = v.requested_by or p.role = 'hr')),
    case when p_decision = 'approved' then 'تمت الموافقة على تغيير موقع البصمة' else 'تم رفض تغيير موقع البصمة' end,
    'الفرع: ' || coalesce(v_branch_name, '') || coalesce(' — ' || nullif(trim(coalesce(p_notes, '')), ''), ''));
end $$;
revoke all on function public.review_branch_location_change(uuid, text, text) from public, anon;
grant execute on function public.review_branch_location_change(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------- check-out inside the geofence too
create or replace function public.employee_check_out(
  p_lat double precision default null,
  p_lng double precision default null
)
returns public.attendance_logs
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid; v_employee_id uuid; v_target uuid; v_log public.attendance_logs;
  v_branch_id uuid; v_req boolean; v_lat double precision; v_lng double precision; v_radius integer; v_distance double precision;
begin
  v_company_id := public.current_company_id();
  v_employee_id := public.current_employee_id();
  if v_company_id is null or v_employee_id is null then raise exception 'Employee profile is not linked.'; end if;

  select e.branch_id into v_branch_id from public.employees e where e.id = v_employee_id;
  if v_branch_id is not null then
    select b.require_geofence, b.geofence_lat, b.geofence_lng, b.geofence_radius_m
      into v_req, v_lat, v_lng, v_radius
    from public.branches b where b.id = v_branch_id and b.company_id = v_company_id;
    if coalesce(v_req, false) and v_lat is not null and v_lng is not null then
      if p_lat is null or p_lng is null then raise exception 'Location permission is required to check out at this branch.'; end if;
      v_distance := public.haversine_meters(p_lat, p_lng, v_lat, v_lng);
      if v_distance > coalesce(v_radius, 20) then
        raise exception 'You are outside the allowed branch geofence (%m away).', round(v_distance)::integer;
      end if;
    end if;
  end if;

  select a.id into v_target
  from public.attendance_logs a
  where a.company_id = v_company_id and a.employee_id = v_employee_id
    and a.check_in is not null and a.check_out is null
    and a.check_in > now() - interval '20 hours'
  order by a.check_in desc
  limit 1
  for update;

  if v_target is null then raise exception 'No open check-in found, or already checked out.'; end if;

  perform set_config('app.attendance_rpc', '1', true);
  update public.attendance_logs
  set check_out = now(), check_out_lat = p_lat, check_out_lng = p_lng
  where id = v_target
  returning * into v_log;
  perform set_config('app.attendance_rpc', '', true);
  return v_log;
end;
$$;
revoke all on function public.employee_check_out(double precision, double precision) from public, anon;
grant execute on function public.employee_check_out(double precision, double precision) to authenticated;

-- ---------------------------------------------------------------- cron: overtime scan every 5 minutes
do $$
begin
  if exists (select 1 from cron.job where jobname = 'space-hr-overtime-scan') then
    perform cron.unschedule('space-hr-overtime-scan');
  end if;
  perform cron.schedule('space-hr-overtime-scan', '*/5 * * * *', 'select public.run_overtime_scan()');
end $$;
