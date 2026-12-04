-- 028: Attendance violations (warnings / administrative deductions) + automatic payroll calculation
--
-- Rules (per company, editable by HR in payroll_policies):
--   * Late arrival: more than late_threshold_minutes (default 20) after the scheduled shift start.
--       first late_warning_limit (3) occurrences in a month  -> warning
--       every further occurrence in the same month            -> deduction of repeat_penalty_days (0.25 day)
--   * Missing punch (checked in, no check-out 2h after shift end, or HR marked missing_punch):
--       first missing_punch_warning_limit (2) in a month      -> warning
--       every further occurrence                              -> deduction of repeat_penalty_days (0.25 day)
--   * Absence without permission ("X"): scheduled working day, shift ended, no check-in, no approved leave
--       -> deduction of absence_penalty_days (2 days, the absent day included)
--   Each violation notifies the employee, the branch manager(s) and HR; deductions also notify accountants.
--
-- Salary: base_salary (employee_compensation) / scheduled working days of the month = daily rate.
-- Worked time counts from the shift start (arriving early does not add time), capped at the shift end;
-- missing time on attended days is deducted pro rata. Approved leave days are paid.

-- ---------------------------------------------------------------- policy
create table if not exists public.payroll_policies (
  company_id uuid primary key references public.companies(id) on delete cascade,
  violations_enabled boolean not null default true,
  late_threshold_minutes integer not null default 20 check (late_threshold_minutes between 0 and 240),
  late_warning_limit integer not null default 3 check (late_warning_limit between 0 and 31),
  missing_punch_warning_limit integer not null default 2 check (missing_punch_warning_limit between 0 and 31),
  repeat_penalty_days numeric(5,2) not null default 0.25 check (repeat_penalty_days between 0 and 5),
  absence_penalty_days numeric(5,2) not null default 2 check (absence_penalty_days between 0 and 10),
  deduct_short_hours boolean not null default true,
  weekend_days integer[] not null default '{5}',
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint payroll_policies_weekend_valid check (weekend_days <@ array[0,1,2,3,4,5,6])
);

alter table public.payroll_policies enable row level security;

drop policy if exists payroll_policies_select_members on public.payroll_policies;
create policy payroll_policies_select_members on public.payroll_policies
  for select to authenticated using (company_id = public.current_company_id());
drop policy if exists payroll_policies_insert_hr on public.payroll_policies;
create policy payroll_policies_insert_hr on public.payroll_policies
  for insert to authenticated with check (company_id = public.current_company_id() and public.current_app_role() = 'hr');
drop policy if exists payroll_policies_update_hr on public.payroll_policies;
create policy payroll_policies_update_hr on public.payroll_policies
  for update to authenticated
  using (company_id = public.current_company_id() and public.current_app_role() = 'hr')
  with check (company_id = public.current_company_id() and public.current_app_role() = 'hr');

revoke all on public.payroll_policies from anon, authenticated;
grant select on public.payroll_policies to authenticated;
grant insert (company_id, violations_enabled, late_threshold_minutes, late_warning_limit, missing_punch_warning_limit,
              repeat_penalty_days, absence_penalty_days, deduct_short_hours, weekend_days)
  on public.payroll_policies to authenticated;
grant update (violations_enabled, late_threshold_minutes, late_warning_limit, missing_punch_warning_limit,
              repeat_penalty_days, absence_penalty_days, deduct_short_hours, weekend_days)
  on public.payroll_policies to authenticated;

create or replace function public.payroll_policies_stamp()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;
revoke all on function public.payroll_policies_stamp() from public, anon, authenticated;
drop trigger if exists trg_payroll_policies_stamp on public.payroll_policies;
create trigger trg_payroll_policies_stamp before insert or update on public.payroll_policies
for each row execute function public.payroll_policies_stamp();

insert into public.payroll_policies (company_id) select id from public.companies on conflict do nothing;

-- returns the company's policy, creating the default row when missing
create or replace function public.company_payroll_policy(p_company uuid)
returns public.payroll_policies
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.payroll_policies;
begin
  select * into v from public.payroll_policies where company_id = p_company;
  if not found then
    insert into public.payroll_policies (company_id) values (p_company)
    on conflict (company_id) do nothing;
    select * into v from public.payroll_policies where company_id = p_company;
  end if;
  return v;
end $$;
revoke all on function public.company_payroll_policy(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- violations
create table if not exists public.attendance_violations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  violation_type text not null check (violation_type in ('late', 'missing_punch', 'absence')),
  occurrence_no integer not null default 1,
  action text not null check (action in ('warning', 'deduction')),
  deduction_days numeric(5,2) not null default 0 check (deduction_days >= 0),
  late_minutes integer,
  status text not null default 'active' check (status in ('active', 'waived', 'void')),
  waived_by uuid references public.profiles(id) on delete set null,
  waived_at timestamptz,
  waive_reason text check (waive_reason is null or char_length(waive_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, work_date, violation_type)
);
create index if not exists attendance_violations_company_date_idx on public.attendance_violations (company_id, work_date desc);
create index if not exists attendance_violations_employee_date_idx on public.attendance_violations (employee_id, work_date);

alter table public.attendance_violations enable row level security;
drop policy if exists attendance_violations_select_scoped on public.attendance_violations;
create policy attendance_violations_select_scoped on public.attendance_violations
  for select to authenticated using (
    company_id = public.current_company_id()
    and (
      public.current_app_role() in ('hr', 'accountant')
      or employee_id = public.current_employee_id()
      or (
        public.current_app_role() = 'manager'
        and exists (
          select 1 from public.employees e
          where e.id = attendance_violations.employee_id
            and (public.current_branch_id() is null or e.branch_id is null or e.branch_id = public.current_branch_id())
        )
      )
    )
  );
revoke all on public.attendance_violations from anon, authenticated;
grant select on public.attendance_violations to authenticated;

-- ---------------------------------------------------------------- payroll items: breakdown columns
alter table public.payroll_items
  add column if not exists working_days integer not null default 0,
  add column if not exists worked_hours numeric(8,2) not null default 0,
  add column if not exists scheduled_hours numeric(8,2) not null default 0,
  add column if not exists absence_days integer not null default 0,
  add column if not exists attendance_deduction numeric(12,2) not null default 0,
  add column if not exists violation_deduction numeric(12,2) not null default 0,
  add column if not exists details jsonb not null default '{}'::jsonb;

-- ---------------------------------------------------------------- day plan
-- What the employee is scheduled to do on a date: published schedule first, otherwise the
-- default shift on every day that is not a weekend day of the company policy.
create or replace function public.employee_day_plan(p_employee uuid, p_date date)
returns table (is_working boolean, shift_id uuid, shift_start timestamptz, shift_end timestamptz,
               shift_minutes integer, grace_minutes integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_company uuid; v_default_shift uuid; v_tz text; v_weekend integer[];
  v_found boolean := false; v_day_off boolean; v_sched_shift uuid; v_shift uuid; v_working boolean;
  v_start time; v_end time; v_grace integer; v_minutes integer;
begin
  select e.company_id, e.shift_id, coalesce(c.timezone, 'Africa/Cairo')
    into v_company, v_default_shift, v_tz
  from public.employees e join public.companies c on c.id = e.company_id
  where e.id = p_employee;
  if v_company is null then return; end if;

  select pp.weekend_days into v_weekend from public.payroll_policies pp where pp.company_id = v_company;
  v_weekend := coalesce(v_weekend, '{5}');

  select true, es.is_day_off, es.shift_id into v_found, v_day_off, v_sched_shift
  from public.employee_schedules es where es.employee_id = p_employee and es.work_date = p_date;

  if coalesce(v_found, false) then
    v_working := not v_day_off;
    v_shift := coalesce(v_sched_shift, v_default_shift);
  else
    v_working := not (extract(dow from p_date)::integer = any (v_weekend));
    v_shift := v_default_shift;
  end if;

  if not v_working then
    return query select false, null::uuid, null::timestamptz, null::timestamptz, 0, 0;
    return;
  end if;

  select s.start_time, s.end_time, coalesce(s.grace_minutes, 0) into v_start, v_end, v_grace
  from public.shifts s where s.id = v_shift and s.company_id = v_company;

  if v_start is null then
    -- working day without a known shift: 8 hours, no start time to measure lateness against
    return query select true, null::uuid, null::timestamptz, null::timestamptz, 480, 0;
    return;
  end if;

  v_minutes := (extract(epoch from (v_end - v_start)) / 60)::integer;
  if v_minutes <= 0 then v_minutes := v_minutes + 1440; end if;

  return query select
    true,
    v_shift,
    (p_date + v_start) at time zone v_tz,
    ((p_date + v_start) + make_interval(mins => v_minutes)) at time zone v_tz,
    v_minutes,
    v_grace;
end $$;
revoke all on function public.employee_day_plan(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------- notifications for a violation
create or replace function public.notify_attendance_violation(p_violation_id uuid, p_event text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v record; v_type_ar text; v_emp_title text; v_emp_body text; v_mgr_title text; v_mgr_body text;
  v_limit integer; v_pol public.payroll_policies; v_managers uuid[]; v_accountants uuid[];
  v_days text;
begin
  select av.*, e.full_name, e.profile_id, e.branch_id
    into v
  from public.attendance_violations av join public.employees e on e.id = av.employee_id
  where av.id = p_violation_id;
  if not found then return; end if;
  v_pol := public.company_payroll_policy(v.company_id);

  v_type_ar := case v.violation_type
    when 'late' then 'تأخير عن بداية الشيفت'
    when 'missing_punch' then 'نسيان البصمة'
    else 'غياب بدون إذن (X)' end;
  v_limit := case v.violation_type when 'late' then v_pol.late_warning_limit else v_pol.missing_punch_warning_limit end;
  v_days := case
    when v.deduction_days = 0.25 then 'ربع يوم'
    when v.deduction_days = 0.5 then 'نصف يوم'
    when v.deduction_days = 1 then 'يوم'
    when v.deduction_days = 2 then 'يومين'
    else trim(to_char(v.deduction_days, 'FM999990.99')) || ' يوم' end;

  if p_event = 'created' then
    if v.action = 'warning' then
      v_emp_title := 'إنذار: ' || v_type_ar || ' (' || v.occurrence_no || ' من ' || v_limit || ')';
      v_emp_body := 'تم تسجيل ' || v_type_ar
        || case when v.violation_type = 'late' then ' بمقدار ' || coalesce(v.late_minutes, 0) || ' دقيقة' else '' end
        || ' يوم ' || to_char(v.work_date, 'YYYY-MM-DD') || '. هذا الإنذار رقم ' || v.occurrence_no || ' من ' || v_limit
        || ' هذا الشهر، وبعد ذلك يُخصم ' || case when v_pol.repeat_penalty_days = 0.25 then 'ربع يوم' else v_pol.repeat_penalty_days || ' يوم' end
        || ' عن كل تكرار.';
    else
      v_emp_title := 'خصم إداري ' || v_days || ': ' || v_type_ar;
      v_emp_body := 'تم تسجيل ' || v_type_ar
        || case when v.violation_type = 'late' then ' بمقدار ' || coalesce(v.late_minutes, 0) || ' دقيقة' else '' end
        || ' يوم ' || to_char(v.work_date, 'YYYY-MM-DD') || ' وتم خصم ' || v_days || ' من الراتب'
        || case when v.violation_type <> 'absence' then ' (تكرار رقم ' || v.occurrence_no || ' هذا الشهر بعد استنفاد الإنذارات).' else '.' end;
    end if;
    v_mgr_title := 'مخالفة حضور: ' || v.full_name;
    v_mgr_body := v_type_ar || ' يوم ' || to_char(v.work_date, 'YYYY-MM-DD') || ' — '
      || case when v.action = 'warning' then 'إنذار رقم ' || v.occurrence_no else 'خصم ' || v_days end || '.';
  elsif p_event = 'waived' then
    v_emp_title := 'تم إلغاء ' || case when v.action = 'warning' then 'إنذار' else 'خصم' end || ': ' || v_type_ar;
    v_emp_body := 'تم إلغاء المخالفة المسجلة يوم ' || to_char(v.work_date, 'YYYY-MM-DD')
      || coalesce(' — السبب: ' || v.waive_reason, '') || '.';
    v_mgr_title := 'إلغاء مخالفة: ' || v.full_name;
    v_mgr_body := v_type_ar || ' يوم ' || to_char(v.work_date, 'YYYY-MM-DD') || coalesce(' — ' || v.waive_reason, '');
  else -- void (attendance corrected / leave approved)
    v_emp_title := 'تم إلغاء مخالفة تلقائياً: ' || v_type_ar;
    v_emp_body := 'تم إلغاء المخالفة المسجلة يوم ' || to_char(v.work_date, 'YYYY-MM-DD') || ' بعد تعديل الحضور أو اعتماد إجازة.';
    v_mgr_title := null;
  end if;

  if v.profile_id is not null then
    perform public.notify_profiles(v.company_id, array[v.profile_id], v_emp_title, v_emp_body);
  end if;

  if v_mgr_title is not null then
    select coalesce(array_agg(p.id), '{}') into v_managers
    from public.profiles p
    where p.company_id = v.company_id
      and p.id is distinct from v.profile_id
      and (p.role = 'hr'
           or (p.role = 'manager' and (p.branch_id is null or v.branch_id is null or p.branch_id = v.branch_id)));
    perform public.notify_profiles(v.company_id, v_managers, v_mgr_title, v_mgr_body);

    if v.action = 'deduction' then
      select coalesce(array_agg(p.id), '{}') into v_accountants
      from public.profiles p
      where p.company_id = v.company_id and p.role = 'accountant' and p.id is distinct from v.profile_id;
      perform public.notify_profiles(v.company_id, v_accountants,
        case when p_event = 'waived' then 'إلغاء خصم إداري: ' else 'خصم إداري مسجل: ' end || v.full_name,
        v_type_ar || ' يوم ' || to_char(v.work_date, 'YYYY-MM-DD') || ' — ' || v_days || '.');
    end if;
  end if;
end $$;
revoke all on function public.notify_attendance_violation(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- apply one violation state
create or replace function public.set_attendance_violation(
  p_company uuid, p_employee uuid, p_date date, p_type text, p_should_exist boolean, p_late_minutes integer
)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_existing public.attendance_violations; v_pol public.payroll_policies; v_occ integer; v_limit integer;
  v_action text; v_days numeric; v_id uuid;
begin
  select * into v_existing from public.attendance_violations
  where employee_id = p_employee and work_date = p_date and violation_type = p_type
  for update;

  if not p_should_exist then
    if v_existing.id is not null and v_existing.status = 'active' then
      update public.attendance_violations set status = 'void', updated_at = now() where id = v_existing.id;
      perform public.notify_attendance_violation(v_existing.id, 'void');
    end if;
    return;
  end if;

  if v_existing.id is not null then
    if v_existing.status = 'void' then
      update public.attendance_violations set status = 'active', late_minutes = p_late_minutes, updated_at = now()
      where id = v_existing.id;
    elsif v_existing.late_minutes is distinct from p_late_minutes then
      update public.attendance_violations set late_minutes = p_late_minutes, updated_at = now() where id = v_existing.id;
    end if;
    return; -- waived stays waived
  end if;

  v_pol := public.company_payroll_policy(p_company);

  if p_type = 'absence' then
    v_occ := 1 + (select count(*) from public.attendance_violations
                  where employee_id = p_employee and violation_type = 'absence' and status = 'active'
                    and work_date >= date_trunc('month', p_date)::date and work_date < p_date);
    v_action := 'deduction';
    v_days := v_pol.absence_penalty_days;
  else
    v_occ := 1 + (select count(*) from public.attendance_violations
                  where employee_id = p_employee and violation_type = p_type and status = 'active'
                    and work_date >= date_trunc('month', p_date)::date and work_date < p_date);
    v_limit := case when p_type = 'late' then v_pol.late_warning_limit else v_pol.missing_punch_warning_limit end;
    if v_occ <= v_limit then
      v_action := 'warning'; v_days := 0;
    else
      v_action := 'deduction'; v_days := v_pol.repeat_penalty_days;
    end if;
  end if;

  insert into public.attendance_violations
    (company_id, employee_id, work_date, violation_type, occurrence_no, action, deduction_days, late_minutes)
  values (p_company, p_employee, p_date, p_type, v_occ, v_action, v_days, p_late_minutes)
  on conflict (employee_id, work_date, violation_type) do nothing
  returning id into v_id;

  if v_id is not null then
    perform public.notify_attendance_violation(v_id, 'created');
  end if;
end $$;
revoke all on function public.set_attendance_violation(uuid, uuid, date, text, boolean, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------- evaluate one employee-day
create or replace function public.evaluate_employee_day(p_employee uuid, p_date date)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_emp record; v_pol public.payroll_policies; v_plan record; v_log public.attendance_logs;
  v_on_leave boolean; v_now timestamptz := now(); v_tz text; v_day_end timestamptz;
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
    -- nothing should be recorded; void anything still active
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

  if coalesce(v_plan.is_working, false) and not v_on_leave then
    -- late: minutes after the scheduled shift start
    if v_plan.shift_start is not null and v_log.check_in is not null then
      v_raw_late := greatest(0, floor(extract(epoch from (v_log.check_in - v_plan.shift_start)) / 60)::integer);
      v_late := v_raw_late > v_pol.late_threshold_minutes;
    end if;

    -- missing punch
    v_missing := v_log.id is not null and (
      v_log.status::text = 'missing_punch'
      or (v_log.check_in is not null and v_log.check_out is null and v_now > v_day_end + interval '2 hours')
    );

    -- absence without permission: a known shift, the shift is over, no check-in
    v_absent := v_plan.shift_id is not null and v_now > v_day_end
      and (v_log.id is null or (v_log.check_in is null and v_log.status::text = 'absent'));
  end if;

  perform public.set_attendance_violation(v_emp.company_id, p_employee, p_date, 'late', v_late,
                                          case when v_late then v_raw_late end);
  perform public.set_attendance_violation(v_emp.company_id, p_employee, p_date, 'missing_punch', v_missing, null);
  perform public.set_attendance_violation(v_emp.company_id, p_employee, p_date, 'absence', v_absent, null);
end $$;
revoke all on function public.evaluate_employee_day(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------- triggers (never block the source write)
create or replace function public.trg_attendance_evaluate()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  begin
    perform public.evaluate_employee_day(new.employee_id, new.work_date);
    if tg_op = 'UPDATE' and (old.employee_id <> new.employee_id or old.work_date <> new.work_date) then
      perform public.evaluate_employee_day(old.employee_id, old.work_date);
    end if;
  exception when others then
    raise warning 'attendance violation evaluation failed: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function public.trg_attendance_evaluate() from public, anon, authenticated;
drop trigger if exists trg_attendance_logs_evaluate on public.attendance_logs;
create trigger trg_attendance_logs_evaluate after insert or update on public.attendance_logs
for each row execute function public.trg_attendance_evaluate();

create or replace function public.trg_attendance_delete_evaluate()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  begin
    perform public.evaluate_employee_day(old.employee_id, old.work_date);
  exception when others then
    raise warning 'attendance violation evaluation failed: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function public.trg_attendance_delete_evaluate() from public, anon, authenticated;
drop trigger if exists trg_attendance_logs_delete_evaluate on public.attendance_logs;
create trigger trg_attendance_logs_delete_evaluate after delete on public.attendance_logs
for each row execute function public.trg_attendance_delete_evaluate();

create or replace function public.trg_leave_evaluate()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare d date;
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status
     or new.start_date is distinct from old.start_date or new.end_date is distinct from old.end_date then
    begin
      for d in select generate_series(least(new.start_date, old.start_date),
                                      least(greatest(new.end_date, old.end_date), least(new.start_date, old.start_date) + 92),
                                      interval '1 day')::date
      loop
        perform public.evaluate_employee_day(new.employee_id, d);
      end loop;
    exception when others then
      raise warning 'leave violation evaluation failed: %', sqlerrm;
    end;
  end if;
  return null;
end $$;
revoke all on function public.trg_leave_evaluate() from public, anon, authenticated;
drop trigger if exists trg_leave_requests_evaluate on public.leave_requests;
create trigger trg_leave_requests_evaluate after insert or update on public.leave_requests
for each row execute function public.trg_leave_evaluate();

create or replace function public.trg_schedule_evaluate()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  begin
    if tg_op = 'DELETE' then
      perform public.evaluate_employee_day(old.employee_id, old.work_date);
    else
      perform public.evaluate_employee_day(new.employee_id, new.work_date);
    end if;
  exception when others then
    raise warning 'schedule violation evaluation failed: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function public.trg_schedule_evaluate() from public, anon, authenticated;
drop trigger if exists trg_employee_schedules_evaluate on public.employee_schedules;
create trigger trg_employee_schedules_evaluate after insert or update or delete on public.employee_schedules
for each row execute function public.trg_schedule_evaluate();

-- ---------------------------------------------------------------- batch evaluation
create or replace function public.evaluate_company_violations(p_company uuid, p_from date, p_to date)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_emp uuid; d date; n integer := 0;
begin
  for v_emp in select e.id from public.employees e where e.company_id = p_company and e.is_active loop
    for d in select generate_series(p_from, p_to, interval '1 day')::date loop
      perform public.evaluate_employee_day(v_emp, d);
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function public.evaluate_company_violations(uuid, date, date) from public, anon, authenticated;

-- scheduled job: last 3 days for every active company (idempotent)
create or replace function public.run_attendance_violation_job()
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare c record; v_today date;
begin
  for c in select id, coalesce(timezone, 'Africa/Cairo') tz from public.companies where status in ('active', 'trial') loop
    begin
      v_today := (now() at time zone c.tz)::date;
      perform public.evaluate_company_violations(c.id, v_today - 3, v_today);
    exception when others then
      raise warning 'violation job failed for company %: %', c.id, sqlerrm;
    end;
  end loop;
end $$;
revoke all on function public.run_attendance_violation_job() from public, anon, authenticated;

-- on demand (HR / accountant): re-evaluate a date range of their own company
create or replace function public.recalculate_attendance_violations(p_from date, p_to date)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id();
begin
  if v_company is null or public.current_app_role() not in ('hr', 'accountant') then
    raise exception 'Not allowed.';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then
    raise exception 'Choose a range of at most 62 days.';
  end if;
  return public.evaluate_company_violations(v_company, p_from, p_to);
end $$;
revoke all on function public.recalculate_attendance_violations(date, date) from public, anon;
grant execute on function public.recalculate_attendance_violations(date, date) to authenticated;

-- waive (HR, or the employee's branch manager)
create or replace function public.waive_attendance_violation(p_violation_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v record; v_role public.app_role := public.current_app_role(); v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if v_reason is null or char_length(v_reason) < 3 then raise exception 'Please write the reason.'; end if;
  select av.*, e.branch_id into v
  from public.attendance_violations av join public.employees e on e.id = av.employee_id
  where av.id = p_violation_id and av.company_id = public.current_company_id()
  for update of av;
  if not found then raise exception 'Violation not found.'; end if;
  if v.employee_id = public.current_employee_id() then raise exception 'You cannot waive your own violation.'; end if;
  if not (v_role = 'hr' or (v_role = 'manager' and (public.current_branch_id() is null or v.branch_id is null or v.branch_id = public.current_branch_id()))) then
    raise exception 'Not allowed.';
  end if;
  if v.status <> 'active' then raise exception 'This violation is not active.'; end if;
  update public.attendance_violations
  set status = 'waived', waived_by = auth.uid(), waived_at = now(), waive_reason = left(v_reason, 500), updated_at = now()
  where id = p_violation_id;
  perform public.notify_attendance_violation(p_violation_id, 'waived');
end $$;
revoke all on function public.waive_attendance_violation(uuid, text) from public, anon;
grant execute on function public.waive_attendance_violation(uuid, text) to authenticated;

-- ---------------------------------------------------------------- salary
create or replace function public.set_employee_salary(p_employee uuid, p_base_salary numeric, p_currency text default 'EGP')
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id();
begin
  if v_company is null or public.current_app_role() not in ('hr', 'accountant') then raise exception 'Not allowed.'; end if;
  if p_base_salary is null or p_base_salary < 0 or p_base_salary > 100000000 then raise exception 'Invalid salary.'; end if;
  if not exists (select 1 from public.employees where id = p_employee and company_id = v_company) then
    raise exception 'Employee not found.';
  end if;
  insert into public.employee_compensation (company_id, employee_id, base_salary, currency, effective_date, updated_at)
  values (v_company, p_employee, round(p_base_salary, 2), upper(coalesce(nullif(trim(p_currency), ''), 'EGP')), current_date, now())
  on conflict (employee_id) do update
    set base_salary = excluded.base_salary, currency = excluded.currency, updated_at = now();
end $$;
revoke all on function public.set_employee_salary(uuid, numeric, text) from public, anon;
grant execute on function public.set_employee_salary(uuid, numeric, text) to authenticated;

-- ---------------------------------------------------------------- payroll calculation
create or replace function public.calculate_payroll(p_year integer, p_month integer, p_employee uuid default null)
returns table (
  employee_id uuid, full_name text, employee_code text,
  base_salary numeric, working_days integer, daily_rate numeric, hourly_rate numeric,
  scheduled_hours numeric, worked_hours numeric, short_hours numeric, short_hours_deduction numeric,
  leave_days integer, absence_days integer, absence_deduction numeric,
  warnings_count integer, violation_deduction_days numeric, violation_deduction numeric,
  not_employed_days integer, not_employed_deduction numeric,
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

      if v_log.check_in is null then continue; end if; -- absences are handled by violations

      v_att := v_att + 1;
      v_sched_min := v_sched_min + v_plan.shift_minutes;
      if v_plan.shift_start is null then
        v_worked_min := v_worked_min + v_plan.shift_minutes; -- no shift times: cannot measure, count full
        continue;
      end if;

      -- worked time counts from the shift start (arrival within the shift grace counts as on time)
      v_eff_start := case when v_log.check_in <= v_plan.shift_start + make_interval(mins => v_plan.grace_minutes)
                          then v_plan.shift_start else v_log.check_in end;
      v_eff_end := case when v_log.check_out is null then v_plan.shift_end   -- missing punch is handled by violations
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
    bonuses := v_bon; penalties := v_pen; manual_deductions := v_ded;
    total_deductions := round(v_total, 2);
    net_salary := greatest(0, round(v_base + v_bon - v_pen - v_total, 2));
    return next;
  end loop;
end $$;
revoke all on function public.calculate_payroll(integer, integer, uuid) from public, anon;
grant execute on function public.calculate_payroll(integer, integer, uuid) to authenticated;

-- creates / refreshes a draft payroll run from calculate_payroll
create or replace function public.generate_payroll_run(p_year integer, p_month integer)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id(); v_run public.payroll_runs; r record; n integer := 0;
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
      attendance_deduction, violation_deduction, details, notes)
    values (v_company, v_run.id, r.employee_id, r.base_salary, r.bonuses, r.penalties, r.total_deductions, r.net_salary,
      r.working_days, r.worked_hours, r.scheduled_hours, r.absence_days,
      r.short_hours_deduction + r.not_employed_deduction, r.absence_deduction + r.violation_deduction,
      to_jsonb(r), 'auto')
    on conflict (payroll_run_id, employee_id) do update set
      base_salary = excluded.base_salary, total_bonuses = excluded.total_bonuses,
      total_penalties = excluded.total_penalties, total_deductions = excluded.total_deductions,
      net_salary = excluded.net_salary, working_days = excluded.working_days, worked_hours = excluded.worked_hours,
      scheduled_hours = excluded.scheduled_hours, absence_days = excluded.absence_days,
      attendance_deduction = excluded.attendance_deduction, violation_deduction = excluded.violation_deduction,
      details = excluded.details, notes = excluded.notes;
    n := n + 1;
  end loop;
  return v_run.id;
end $$;
revoke all on function public.generate_payroll_run(integer, integer) from public, anon;
grant execute on function public.generate_payroll_run(integer, integer) to authenticated;

-- ---------------------------------------------------------------- schedule the hourly job
create extension if not exists pg_cron;
do $$
begin
  if exists (select 1 from cron.job where jobname = 'space-hr-attendance-violations') then
    perform cron.unschedule('space-hr-attendance-violations');
  end if;
  perform cron.schedule('space-hr-attendance-violations', '10 * * * *', 'select public.run_attendance_violation_job()');
end $$;
