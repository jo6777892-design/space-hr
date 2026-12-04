-- 003_security_hardening.sql
-- Security hardening for single-company HR system

-- 1. Harden security helper functions
create or replace function public.current_company_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select company_id
  from public.profiles
  where id = auth.uid()
  limit 1;
$$;

create or replace function public.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select role
  from public.profiles
  where id = auth.uid()
  limit 1;
$$;

create or replace function public.current_employee_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select id
  from public.employees
  where profile_id = auth.uid()
  limit 1;
$$;

revoke all on function public.current_company_id() from public, anon;
revoke all on function public.current_app_role() from public, anon;
revoke all on function public.current_employee_id() from public, anon;

grant execute on function public.current_company_id() to authenticated;
grant execute on function public.current_app_role() to authenticated;
grant execute on function public.current_employee_id() to authenticated;

-- 2. Prevent profile privilege escalation
drop policy if exists "profiles_update_self_or_hr" on public.profiles;
drop policy if exists "profiles_update_self" on public.profiles;
drop policy if exists "profiles_update_hr" on public.profiles;

create policy "profiles_update_self"
on public.profiles
for update to authenticated
using (
  id = auth.uid()
  and company_id = public.current_company_id()
)
with check (
  id = auth.uid()
  and company_id = public.current_company_id()
  and role = public.current_app_role()
);

create policy "profiles_update_hr"
on public.profiles
for update to authenticated
using (
  company_id = public.current_company_id()
  and public.current_app_role() = 'hr'
)
with check (
  company_id = public.current_company_id()
  and role in ('employee', 'manager', 'accountant', 'hr')
);

create or replace function public.prevent_profile_privilege_escalation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.company_id <> old.company_id then
    raise exception 'Changing company is not allowed.';
  end if;

  if auth.uid() is not null
     and public.current_app_role() <> 'hr'
     and new.role <> old.role then
    raise exception 'Role changes require HR permission.';
  end if;

  if auth.uid() is not null
     and public.current_app_role() = 'hr'
     and old.role = 'hr'
     and new.role <> 'hr' then
    raise exception 'HR cannot change their own role.';
  end if;

  return new;
end;
$$;

drop trigger if exists prevent_profile_privilege_escalation_trigger
on public.profiles;

create trigger prevent_profile_privilege_escalation_trigger
before update on public.profiles
for each row
execute function public.prevent_profile_privilege_escalation();

-- 3. Harden first HR bootstrap
create or replace function public.bootstrap_first_hr(
  p_admin_email text,
  p_full_name text,
  p_company_name text,
  p_company_code text
)
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user_id uuid;
  v_company_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('hr_first_company_bootstrap'));

  if exists (select 1 from public.companies) then
    raise exception 'Single company already exists.';
  end if;

  select id into v_user_id
  from auth.users
  where lower(email) = lower(trim(p_admin_email))
    and email_confirmed_at is not null
  limit 1;

  if v_user_id is null then
    raise exception 'Confirmed Auth user not found.';
  end if;

  insert into public.companies (name, code)
  values (trim(p_company_name), upper(trim(p_company_code)))
  returning id into v_company_id;

  insert into public.profiles (
    id, company_id, role, full_name, email, locale
  )
  values (
    v_user_id, v_company_id, 'hr',
    trim(p_full_name), lower(trim(p_admin_email)), 'ar'
  );

  return v_company_id;
end;
$$;

revoke all on function public.bootstrap_first_hr(text, text, text, text)
from public, anon, authenticated;

-- 4. Harden invitation claiming
create or replace function public.claim_my_invitation()
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid;
  v_email text;
  v_inv public.company_invitations%rowtype;
begin
  v_uid := auth.uid();

  if v_uid is null then
    return false;
  end if;

  if exists (
    select 1 from public.profiles where id = v_uid
  ) then
    return true;
  end if;

  select email into v_email
  from auth.users
  where id = v_uid
    and email_confirmed_at is not null;

  if v_email is null then
    return false;
  end if;

  select * into v_inv
  from public.company_invitations
  where lower(email) = lower(v_email)
    and accepted_at is null
  order by created_at desc
  limit 1
  for update;

  if v_inv.id is null then
    return false;
  end if;

  insert into public.profiles (
    id, company_id, role, full_name, email, locale
  )
  values (
    v_uid, v_inv.company_id, v_inv.role,
    v_inv.full_name, lower(v_email), 'ar'
  );

  update public.company_invitations
  set accepted_at = now()
  where id = v_inv.id;

  return true;
end;
$$;

revoke all on function public.claim_my_invitation() from public, anon;
grant execute on function public.claim_my_invitation() to authenticated;

-- 5. Secure leave requests
drop policy if exists "leaves_insert_own_or_hr" on public.leave_requests;

create policy "leaves_insert_own_or_hr"
on public.leave_requests
for insert to authenticated
with check (
  company_id = public.current_company_id()
  and (
    public.current_app_role() = 'hr'
    or (
      employee_id = public.current_employee_id()
      and status = 'pending'
      and reviewed_by is null
      and reviewed_at is null
    )
  )
);

-- 6. Secure notifications
drop policy if exists "notifications_insert_company" on public.notifications;

create policy "notifications_insert_company"
on public.notifications
for insert to authenticated
with check (
  company_id = public.current_company_id()
  and public.current_app_role() in ('hr', 'manager', 'accountant')
);

-- 7. Secure attendance insert and update
drop policy if exists "attendance_insert_own_or_hr" on public.attendance_logs;

create policy "attendance_insert_hr_manager"
on public.attendance_logs
for insert to authenticated
with check (
  company_id = public.current_company_id()
  and public.current_app_role() in ('hr', 'manager')
);

drop policy if exists "attendance_update_own_or_hr" on public.attendance_logs;

create policy "attendance_update_hr_manager_or_own"
on public.attendance_logs
for update to authenticated
using (
  company_id = public.current_company_id()
  and (
    public.current_app_role() in ('hr', 'manager')
    or employee_id = public.current_employee_id()
  )
)
with check (
  company_id = public.current_company_id()
);

create or replace function public.guard_attendance_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if public.current_app_role() in ('hr', 'manager') then
    return new;
  end if;

  if old.employee_id <> public.current_employee_id()
     or new.employee_id <> old.employee_id
     or new.company_id <> old.company_id
     or new.work_date <> old.work_date
     or new.check_in is distinct from old.check_in
     or new.status is distinct from old.status
     or new.late_minutes is distinct from old.late_minutes
     or new.notes is distinct from old.notes then
    raise exception 'Employees may only check out their own attendance.';
  end if;

  if old.check_out is not null or new.check_out is null then
    raise exception 'Invalid check-out update.';
  end if;

  return new;
end;
$$;

drop trigger if exists guard_attendance_update_trigger
on public.attendance_logs;

create trigger guard_attendance_update_trigger
before update on public.attendance_logs
for each row
execute function public.guard_attendance_update();

-- 8. Company timezone
alter table public.companies
add column if not exists timezone text not null default 'Africa/Cairo';

-- 9. Employee check-in RPC
create or replace function public.employee_check_in()
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_company_id uuid;
  v_employee_id uuid;
  v_timezone text;
  v_now timestamptz := now();
  v_work_date date;
  v_log_id uuid;
begin
  v_uid := auth.uid();

  if v_uid is null then
    raise exception 'Not authenticated.';
  end if;

  select e.id, e.company_id, c.timezone
  into v_employee_id, v_company_id, v_timezone
  from public.employees e
  join public.companies c on c.id = e.company_id
  where e.profile_id = v_uid
    and e.is_active = true
  limit 1;

  if v_employee_id is null then
    raise exception 'Active employee record not found.';
  end if;

  if not exists (
    select 1 from pg_timezone_names where name = v_timezone
  ) then
    raise exception 'Invalid company timezone.';
  end if;

  v_work_date := (v_now at time zone v_timezone)::date;

  insert into public.attendance_logs (
    company_id, employee_id, work_date,
    check_in, status, late_minutes
  )
  values (
    v_company_id, v_employee_id, v_work_date,
    v_now, 'missing_punch', 0
  )
  on conflict (employee_id, work_date) do nothing
  returning id into v_log_id;

  if v_log_id is null then
    raise exception 'Attendance already recorded for today.';
  end if;

  return v_log_id;
end;
$$;

revoke all on function public.employee_check_in() from public, anon;
grant execute on function public.employee_check_in() to authenticated;
-- 10. Employee check-out RPC (supports check-out after midnight)

create or replace function public.employee_check_out()
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_company_id uuid;
  v_employee_id uuid;
  v_now timestamptz := now();
  v_target_id uuid;
begin
  v_uid := auth.uid();

  if v_uid is null then
    raise exception 'Not authenticated.';
  end if;

  select e.id, e.company_id
  into v_employee_id, v_company_id
  from public.employees e
  where e.profile_id = v_uid
    and e.is_active = true
  limit 1;

  if v_employee_id is null then
    raise exception 'Active employee record not found for current user.';
  end if;

  with target as (
    select a.id
    from public.attendance_logs a
    where a.company_id = v_company_id
      and a.employee_id = v_employee_id
      and a.check_in is not null
      and a.check_out is null
    order by a.work_date desc, a.check_in desc
    limit 1
    for update
  )
  update public.attendance_logs a
  set check_out = v_now
  from target
  where a.id = target.id
    and a.company_id = v_company_id
    and a.employee_id = v_employee_id
    and a.check_out is null
  returning a.id into v_target_id;

  if v_target_id is null then
    raise exception 'No open check-in found, or already checked out.';
  end if;

  return v_target_id;
end;
$$;

revoke all on function public.employee_check_out() from public, anon;
grant execute on function public.employee_check_out() to authenticated;

-- End of migration 003
