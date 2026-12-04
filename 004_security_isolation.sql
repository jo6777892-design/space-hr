-- 004_security_isolation.sql
-- Enforce strict same-company relationships and data isolation.

-- 1. Add unique constraints required by composite foreign keys.
alter table public.profiles
add constraint profiles_company_id_id_unique unique (company_id, id);

alter table public.departments
add constraint departments_company_id_id_unique unique (company_id, id);

alter table public.shifts
add constraint shifts_company_id_id_unique unique (company_id, id);

alter table public.employees
add constraint employees_company_id_id_unique unique (company_id, id);

alter table public.payroll_runs
add constraint payroll_runs_company_id_id_unique unique (company_id, id);

-- 2. Replace optional single-column foreign keys with company-aware foreign keys.

alter table public.departments
drop constraint if exists departments_manager_profile_id_fkey;

alter table public.departments
add constraint departments_manager_same_company_fkey
foreign key (company_id, manager_profile_id)
references public.profiles(company_id, id)
on delete set null (manager_profile_id);

alter table public.employees
drop constraint if exists employees_profile_id_fkey;

alter table public.employees
add constraint employees_profile_same_company_fkey
foreign key (company_id, profile_id)
references public.profiles(company_id, id)
on delete set null (profile_id);

alter table public.employees
drop constraint if exists employees_department_id_fkey;

alter table public.employees
add constraint employees_department_same_company_fkey
foreign key (company_id, department_id)
references public.departments(company_id, id)
on delete set null (department_id);

alter table public.employees
drop constraint if exists employees_shift_id_fkey;

alter table public.employees
add constraint employees_shift_same_company_fkey
foreign key (company_id, shift_id)
references public.shifts(company_id, id)
on delete set null (shift_id);

-- 3. Protect employee compensation relationships.
alter table public.employee_compensation
add constraint compensation_employee_same_company_fkey
foreign key (company_id, employee_id)
references public.employees(company_id, id)
on delete cascade;

-- 4. Protect attendance and leave relationships.
alter table public.attendance_logs
add constraint attendance_employee_same_company_fkey
foreign key (company_id, employee_id)
references public.employees(company_id, id)
on delete cascade;

alter table public.leave_requests
drop constraint if exists leave_requests_reviewed_by_fkey;

alter table public.leave_requests
add constraint leave_reviewer_same_company_fkey
foreign key (company_id, reviewed_by)
references public.profiles(company_id, id)
on delete set null (reviewed_by);

alter table public.leave_requests
add constraint leave_employee_same_company_fkey
foreign key (company_id, employee_id)
references public.employees(company_id, id)
on delete cascade;

-- 5. Protect payroll relationships.
alter table public.payroll_adjustments
drop constraint if exists payroll_adjustments_created_by_fkey;

alter table public.payroll_adjustments
add constraint adjustments_creator_same_company_fkey
foreign key (company_id, created_by)
references public.profiles(company_id, id)
on delete set null (created_by);

alter table public.payroll_adjustments
add constraint adjustments_employee_same_company_fkey
foreign key (company_id, employee_id)
references public.employees(company_id, id)
on delete cascade;

alter table public.payroll_runs
drop constraint if exists payroll_runs_created_by_fkey;

alter table public.payroll_runs
add constraint payroll_runs_creator_same_company_fkey
foreign key (company_id, created_by)
references public.profiles(company_id, id)
on delete set null (created_by);

alter table public.payroll_items
add constraint payroll_items_run_same_company_fkey
foreign key (company_id, payroll_run_id)
references public.payroll_runs(company_id, id)
on delete cascade;

alter table public.payroll_items
add constraint payroll_items_employee_same_company_fkey
foreign key (company_id, employee_id)
references public.employees(company_id, id)
on delete cascade;

-- 6. Protect notification recipient relationships.
alter table public.notifications
drop constraint if exists notifications_recipient_profile_id_fkey;

alter table public.notifications
add constraint notifications_recipient_same_company_fkey
foreign key (company_id, recipient_profile_id)
references public.profiles(company_id, id)
on delete cascade;

-- 7. Fix notification update policy to preserve company isolation.
drop policy if exists notifications_update_own on public.notifications;

create policy notifications_update_own
on public.notifications
for update to authenticated
using (
  company_id = public.current_company_id()
  and recipient_profile_id = auth.uid()
)
with check (
  company_id = public.current_company_id()
  and recipient_profile_id = auth.uid()
);

-- 8. Explicit function privileges.
revoke all on function public.employee_check_in() from public, anon;
grant execute on function public.employee_check_in() to authenticated;

revoke all on function public.employee_check_out() from public, anon;
grant execute on function public.employee_check_out() to authenticated;

revoke all on function public.prevent_profile_privilege_escalation() from public, anon, authenticated;
revoke all on function public.guard_attendance_update() from public, anon, authenticated;

-- End of migration 004
