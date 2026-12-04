-- 022_security_hardening_round2.sql
-- Security review fixes:
--  1. Fixed search_path on haversine_meters (linter 0011).
--  2. Trigger-only functions are no longer callable through /rest/v1/rpc.
--  3. write_audit_log() could be called by any user with any company_id/action -> forged audit
--     entries. It is now internal only; the client gets a narrow log_my_sign_in().
--  4. complete_initial_owner_setup() is closed (setup is done; owners are provisioned by SQL).
--  5. Column-level UPDATE limits: notifications (is_read only), leave_requests and hr_requests
--     (review fields only) so reviewers cannot rewrite days, dates, amounts or the employee.
--  6. hr_requests review must be stamped with the signed-in reviewer.
--  7. Users cannot change their own email or branch on their profile (branch drives manager scope).
--  8. Separation of duties: nobody edits their own salary, payroll items, adjustments or
--     attendance, and HR cannot insert an already-approved leave for themselves.
--  9. Check-in / check-out RPCs keep working for HR/managers through a transaction-local flag
--     that only these SECURITY DEFINER functions set; check-out supports shifts past midnight.
-- 10. Basic validation / anti-spam on public company registration.

-- 1
alter function public.haversine_meters(double precision, double precision, double precision, double precision)
  set search_path = public, pg_temp;

-- 2
revoke all on function public.check_company_employee_limit() from public, anon, authenticated;
revoke all on function public.trg_audit_sensitive_changes() from public, anon, authenticated;
revoke all on function public.prevent_profile_privilege_escalation() from public, anon, authenticated;
revoke all on function public.guard_attendance_update() from public, anon, authenticated;
revoke all on function public.prevent_leave_self_review() from public, anon, authenticated;

-- 3
revoke all on function public.write_audit_log(text, text, text, jsonb, uuid) from public, anon, authenticated;

create or replace function public.log_my_sign_in()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    return;
  end if;
  -- at most one sign-in entry per user per minute
  if exists (
    select 1 from public.audit_logs
    where actor_profile_id = auth.uid()
      and action = 'user_signed_in'
      and created_at > now() - interval '1 minute'
  ) then
    return;
  end if;
  perform public.write_audit_log('user_signed_in', 'auth', auth.uid()::text, '{}'::jsonb, null);
end;
$$;
revoke all on function public.log_my_sign_in() from public, anon;
grant execute on function public.log_my_sign_in() to authenticated;

-- 4
revoke all on function public.complete_initial_owner_setup(text, text, text) from public, anon, authenticated;

-- 5
revoke update on public.notifications from authenticated;
grant update (is_read) on public.notifications to authenticated;

revoke update on public.leave_requests from authenticated;
grant update (status, reviewed_by, reviewed_at) on public.leave_requests to authenticated;

revoke update on public.hr_requests from authenticated;
grant update (status, reviewed_by, reviewed_at, review_notes) on public.hr_requests to authenticated;

-- 6
drop policy if exists hr_requests_update_review on public.hr_requests;
create policy hr_requests_update_review on public.hr_requests
for update to authenticated
using (
  public.is_platform_owner()
  or (
    company_id = public.current_company_id()
    and (
      public.current_app_role()::text in ('owner', 'hr')
      or (public.current_app_role()::text = 'manager' and (branch_id is null or branch_id = public.current_branch_id()))
    )
  )
)
with check (
  reviewed_by = auth.uid()
  and status <> 'pending'
  and (
    public.is_platform_owner()
    or (company_id = public.current_company_id() and employee_id is distinct from public.current_employee_id())
  )
);

-- 7
create or replace function public.prevent_profile_privilege_escalation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor_role text;
begin
  if auth.uid() is null then
    return new;
  end if;

  v_actor_role := public.current_app_role()::text;

  if new.id is distinct from old.id then
    raise exception 'Changing profile id is not allowed.';
  end if;

  if new.company_id is distinct from old.company_id and v_actor_role <> 'owner' then
    raise exception 'Changing company_id is not allowed.';
  end if;

  if old.id = auth.uid() and v_actor_role <> 'owner'
     and (new.email is distinct from old.email or new.branch_id is distinct from old.branch_id) then
    raise exception 'You cannot change your own email or branch.';
  end if;

  if new.role is distinct from old.role then
    if v_actor_role = 'owner' then
      return new;
    elsif v_actor_role = 'hr' then
      if new.id = auth.uid() then
        raise exception 'You cannot change your own role.';
      end if;
      if new.role::text in ('owner', 'hr') or old.role::text in ('owner', 'hr') then
        raise exception 'HR cannot grant or remove owner/hr roles.';
      end if;
    else
      raise exception 'Only owner or HR can change user roles.';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function public.prevent_profile_privilege_escalation() from public, anon, authenticated;

-- 8: separation of duties on pay data
create or replace function public.prevent_self_pay_edit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me uuid;
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  v_me := public.current_employee_id();
  if v_me is not null and (
       (tg_op in ('INSERT', 'UPDATE') and new.employee_id = v_me)
    or (tg_op in ('UPDATE', 'DELETE') and old.employee_id = v_me)
  ) then
    raise exception 'You cannot modify your own salary or payroll records.';
  end if;
  return coalesce(new, old);
end;
$$;
revoke all on function public.prevent_self_pay_edit() from public, anon, authenticated;

drop trigger if exists prevent_self_pay_edit_trigger on public.employee_compensation;
create trigger prevent_self_pay_edit_trigger before insert or update or delete on public.employee_compensation
for each row execute function public.prevent_self_pay_edit();
drop trigger if exists prevent_self_pay_edit_trigger on public.payroll_items;
create trigger prevent_self_pay_edit_trigger before insert or update or delete on public.payroll_items
for each row execute function public.prevent_self_pay_edit();
drop trigger if exists prevent_self_pay_edit_trigger on public.payroll_adjustments;
create trigger prevent_self_pay_edit_trigger before insert or update or delete on public.payroll_adjustments
for each row execute function public.prevent_self_pay_edit();

-- HR may file a leave on someone's behalf, but never a pre-approved one for themselves.
create or replace function public.guard_leave_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is not null
     and new.employee_id = public.current_employee_id()
     and (new.status <> 'pending' or new.reviewed_by is not null or new.reviewed_at is not null) then
    raise exception 'Your own leave request must start as pending.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_leave_insert() from public, anon, authenticated;
drop trigger if exists guard_leave_insert_trigger on public.leave_requests;
create trigger guard_leave_insert_trigger before insert on public.leave_requests
for each row execute function public.guard_leave_insert();

-- Attendance: HR/managers manage others' attendance; nobody hand-edits their own.
create or replace function public.guard_attendance_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or current_setting('app.attendance_rpc', true) = '1' then
    return new;
  end if;
  if new.employee_id = public.current_employee_id()
     or (tg_op = 'UPDATE' and old.employee_id = public.current_employee_id()) then
    raise exception 'You cannot manually edit your own attendance. Use check-in / check-out.';
  end if;
  if tg_op = 'UPDATE' and (new.employee_id is distinct from old.employee_id or new.company_id is distinct from old.company_id) then
    raise exception 'Attendance owner cannot be changed.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_attendance_update() from public, anon, authenticated;
drop trigger if exists guard_attendance_update_trigger on public.attendance_logs;
create trigger guard_attendance_update_trigger before insert or update on public.attendance_logs
for each row execute function public.guard_attendance_update();

-- 9
create or replace function public.employee_check_in(
  p_lat double precision default null,
  p_lng double precision default null,
  p_wifi_bssid text default null
)
returns public.attendance_logs
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid; v_employee_id uuid; v_branch_id uuid; v_shift_id uuid; v_tz text; v_today date;
  v_now timestamptz := now(); v_shift_start time; v_grace integer := 0; v_local_time time;
  v_late_minutes integer := 0; v_status public.attendance_status := 'present';
  v_req_geofence boolean := false; v_geo_lat double precision; v_geo_lng double precision;
  v_geo_radius integer := 200; v_distance double precision; v_method text := 'web'; v_log public.attendance_logs;
begin
  v_company_id := public.current_company_id();
  v_employee_id := public.current_employee_id();
  if v_company_id is null or v_employee_id is null then raise exception 'Employee profile is not linked.'; end if;
  if not exists (select 1 from public.companies c where c.id = v_company_id and c.status in ('active', 'trial')) then
    raise exception 'Company account is suspended or inactive.';
  end if;
  select e.shift_id, e.branch_id, coalesce(c.timezone, 'Africa/Cairo') into v_shift_id, v_branch_id, v_tz
  from public.employees e join public.companies c on c.id = e.company_id
  where e.id = v_employee_id and e.company_id = v_company_id and e.is_active = true;
  if v_tz is null then raise exception 'Active employee record not found.'; end if;

  v_today := (v_now at time zone v_tz)::date;
  v_local_time := (v_now at time zone v_tz)::time;

  -- a published schedule for today overrides the default shift
  if to_regclass('public.employee_schedules') is not null then
    execute 'select shift_id from public.employee_schedules where employee_id = $1 and work_date = $2 and not is_day_off'
      into v_shift_id using v_employee_id, v_today;
    if v_shift_id is null then
      select e.shift_id into v_shift_id from public.employees e where e.id = v_employee_id;
    end if;
  end if;

  if v_branch_id is not null then
    select b.require_geofence, b.geofence_lat, b.geofence_lng, b.geofence_radius_m
    into v_req_geofence, v_geo_lat, v_geo_lng, v_geo_radius
    from public.branches b where b.id = v_branch_id and b.company_id = v_company_id;
    if coalesce(v_req_geofence, false) and v_geo_lat is not null and v_geo_lng is not null then
      if p_lat is null or p_lng is null then raise exception 'Location permission is required to check in at this branch.'; end if;
      v_distance := public.haversine_meters(p_lat, p_lng, v_geo_lat, v_geo_lng);
      if v_distance > coalesce(v_geo_radius, 200) then
        raise exception 'You are outside the allowed branch geofence (%m away).', round(v_distance)::integer;
      end if;
      v_method := 'geofence';
    end if;
  end if;
  if p_wifi_bssid is not null and exists (
    select 1 from public.wifi_devices w where w.company_id = v_company_id and w.is_active = true and lower(w.bssid) = lower(trim(p_wifi_bssid))
  ) then v_method := 'wifi'; end if;

  if v_shift_id is not null then
    select s.start_time, coalesce(s.grace_minutes, 0) into v_shift_start, v_grace
    from public.shifts s where s.id = v_shift_id and s.company_id = v_company_id;
    if v_shift_start is not null then
      v_late_minutes := greatest(0, floor(extract(epoch from (v_local_time - v_shift_start)) / 60)::integer - v_grace);
      if v_late_minutes > 0 then v_status := 'late'; end if;
    end if;
  end if;

  perform set_config('app.attendance_rpc', '1', true);
  insert into public.attendance_logs (company_id, branch_id, employee_id, work_date, check_in, status, late_minutes, check_in_lat, check_in_lng, check_in_method)
  values (v_company_id, v_branch_id, v_employee_id, v_today, v_now, v_status, v_late_minutes, p_lat, p_lng, v_method)
  on conflict (employee_id, work_date) do update set
    check_in = coalesce(public.attendance_logs.check_in, excluded.check_in),
    branch_id = coalesce(public.attendance_logs.branch_id, excluded.branch_id),
    check_in_lat = coalesce(public.attendance_logs.check_in_lat, excluded.check_in_lat),
    check_in_lng = coalesce(public.attendance_logs.check_in_lng, excluded.check_in_lng),
    status = case when public.attendance_logs.check_in is null then excluded.status else public.attendance_logs.status end,
    late_minutes = case when public.attendance_logs.check_in is null then excluded.late_minutes else public.attendance_logs.late_minutes end
  returning * into v_log;
  perform set_config('app.attendance_rpc', '', true);
  return v_log;
end;
$$;
revoke all on function public.employee_check_in(double precision, double precision, text) from public, anon;
grant execute on function public.employee_check_in(double precision, double precision, text) to authenticated;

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
begin
  v_company_id := public.current_company_id();
  v_employee_id := public.current_employee_id();
  if v_company_id is null or v_employee_id is null then raise exception 'Employee profile is not linked.'; end if;

  -- latest open check-in within the last 20 hours (supports shifts that end after midnight)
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

-- 10
create or replace function public.submit_company_registration(
  p_company_name text, p_company_code text, p_admin_name text, p_admin_email text,
  p_phone text default null, p_branch_name text default 'Main Branch', p_plan_code text default 'starter', p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req_id uuid;
  v_allowed boolean;
  v_email text := lower(trim(coalesce(p_admin_email, '')));
begin
  select allow_company_registrations into v_allowed from public.platform_settings where id = true;
  if not coalesce(v_allowed, true) then raise exception 'New company registrations are currently closed.'; end if;

  if length(trim(coalesce(p_company_name, ''))) not between 2 and 120
     or length(trim(coalesce(p_admin_name, ''))) not between 2 and 120
     or length(coalesce(p_notes, '')) > 1000
     or length(coalesce(p_phone, '')) > 30
     or length(coalesce(p_branch_name, '')) > 120
     or v_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' then
    raise exception 'Please provide valid company name, admin name, and email.';
  end if;

  if not exists (select 1 from public.subscription_plans where code = p_plan_code and is_active) then
    raise exception 'Unknown subscription plan.';
  end if;

  if (select count(*) from public.company_registration_requests where admin_email = v_email and status = 'pending') >= 1 then
    raise exception 'A registration request for this email is already pending review.';
  end if;

  if (select count(*) from public.company_registration_requests where status = 'pending' and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many registration requests. Please try again later.';
  end if;

  insert into public.company_registration_requests (company_name, company_code, admin_name, admin_email, phone, branch_name, plan_code, notes)
  values (
    trim(p_company_name),
    left(upper(regexp_replace(trim(coalesce(p_company_code, 'COMP')), '[^a-zA-Z0-9_-]', '', 'g')), 20),
    trim(p_admin_name),
    v_email,
    nullif(trim(coalesce(p_phone, '')), ''),
    coalesce(nullif(trim(coalesce(p_branch_name, '')), ''), 'Main Branch'),
    p_plan_code,
    nullif(trim(coalesce(p_notes, '')), '')
  )
  returning id into v_req_id;

  return v_req_id;
end;
$$;
revoke all on function public.submit_company_registration(text, text, text, text, text, text, text, text) from public;
grant execute on function public.submit_company_registration(text, text, text, text, text, text, text, text) to anon, authenticated;
