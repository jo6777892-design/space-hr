-- 006_secure_attendance_rpcs.sql
-- Applied to the linked Supabase project as secure_attendance_rpc_and_timezone.

alter table public.companies
  add column if not exists timezone text not null default 'Africa/Cairo';

drop policy if exists attendance_update_own_or_hr on public.attendance_logs;
drop policy if exists attendance_update_hr_manager_or_own on public.attendance_logs;
create policy attendance_update_hr_manager
on public.attendance_logs for update to authenticated
using (company_id=public.current_company_id() and public.current_app_role() in ('hr','manager'))
with check (company_id=public.current_company_id() and public.current_app_role() in ('hr','manager'));

drop policy if exists attendance_insert_own_or_hr on public.attendance_logs;
drop policy if exists attendance_insert_hr_manager on public.attendance_logs;
create policy attendance_insert_hr_manager
on public.attendance_logs for insert to authenticated
with check (company_id=public.current_company_id() and public.current_app_role() in ('hr','manager'));

create or replace function public.employee_check_in()
returns uuid language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid:=auth.uid(); v_company_id uuid; v_employee_id uuid; v_timezone text;
  v_now timestamptz:=now(); v_work_date date; v_log_id uuid;
begin
  if v_uid is null then raise exception 'Not authenticated.'; end if;
  select e.id,e.company_id,c.timezone into v_employee_id,v_company_id,v_timezone
  from public.employees e join public.companies c on c.id=e.company_id
  where e.profile_id=v_uid and e.is_active=true limit 1;
  if v_employee_id is null then raise exception 'Active employee record not found.'; end if;
  if not exists(select 1 from pg_timezone_names where name=v_timezone) then raise exception 'Invalid company timezone.'; end if;
  v_work_date:=(v_now at time zone v_timezone)::date;
  insert into public.attendance_logs(company_id,employee_id,work_date,check_in,status,late_minutes)
  values(v_company_id,v_employee_id,v_work_date,v_now,'missing_punch',0)
  on conflict(employee_id,work_date) do nothing returning id into v_log_id;
  if v_log_id is null then raise exception 'Attendance already recorded for today.'; end if;
  return v_log_id;
end;
$$;

create or replace function public.employee_check_out()
returns uuid language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid:=auth.uid(); v_company_id uuid; v_employee_id uuid;
  v_now timestamptz:=now(); v_target_id uuid;
begin
  if v_uid is null then raise exception 'Not authenticated.'; end if;
  select e.id,e.company_id into v_employee_id,v_company_id
  from public.employees e where e.profile_id=v_uid and e.is_active=true limit 1;
  if v_employee_id is null then raise exception 'Active employee record not found.'; end if;
  with target as (
    select a.id from public.attendance_logs a
    where a.company_id=v_company_id and a.employee_id=v_employee_id
      and a.check_in is not null and a.check_out is null
    order by a.work_date desc,a.check_in desc limit 1 for update
  )
  update public.attendance_logs a set check_out=v_now
  from target where a.id=target.id and a.company_id=v_company_id
    and a.employee_id=v_employee_id and a.check_out is null
  returning a.id into v_target_id;
  if v_target_id is null then raise exception 'No open check-in found, or already checked out.'; end if;
  return v_target_id;
end;
$$;
revoke all on function public.employee_check_in() from public,anon;
revoke all on function public.employee_check_out() from public,anon;
grant execute on function public.employee_check_in() to authenticated;
grant execute on function public.employee_check_out() to authenticated;
