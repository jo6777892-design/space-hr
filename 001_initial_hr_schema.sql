create extension if not exists pgcrypto;

create type public.app_role as enum ('employee', 'hr', 'manager', 'accountant');
create type public.attendance_status as enum ('present', 'late', 'absent', 'missing_punch', 'leave');
create type public.request_status as enum ('pending', 'approved', 'rejected');
create type public.adjustment_type as enum ('bonus', 'penalty', 'deduction');
create type public.payroll_status as enum ('draft', 'approved', 'paid');

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) >= 2),
  code text not null unique check (char_length(trim(code)) >= 2),
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete restrict,
  role public.app_role not null default 'employee',
  full_name text not null check (char_length(trim(full_name)) >= 2),
  email text not null,
  locale text not null default 'ar' check (locale in ('ar', 'en')),
  created_at timestamptz not null default now()
);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  manager_profile_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (company_id, name)
);

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  start_time time not null,
  end_time time not null,
  grace_minutes integer not null default 0 check (grace_minutes >= 0 and grace_minutes <= 180),
  created_at timestamptz not null default now(),
  unique (company_id, name)
);

create table public.employees (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  profile_id uuid unique references public.profiles(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  shift_id uuid references public.shifts(id) on delete set null,
  employee_code text not null check (char_length(trim(employee_code)) >= 1),
  full_name text not null check (char_length(trim(full_name)) >= 2),
  job_title text not null check (char_length(trim(job_title)) >= 2),
  phone text,
  hire_date date not null default current_date,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, employee_code)
);

-- Isolated compensation table for strict salary privacy
create table public.employee_compensation (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null unique references public.employees(id) on delete cascade,
  base_salary numeric(12, 2) not null check (base_salary >= 0),
  currency text not null default 'EGP' check (char_length(trim(currency)) = 3),
  effective_date date not null default current_date,
  updated_at timestamptz not null default now()
);

create table public.attendance_logs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  check_in timestamptz,
  check_out timestamptz,
  status public.attendance_status not null default 'present',
  late_minutes integer not null default 0 check (late_minutes >= 0),
  notes text,
  created_at timestamptz not null default now(),
  unique (employee_id, work_date),
  check (check_out is null or check_in is null or check_out >= check_in)
);

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  leave_type text not null check (char_length(trim(leave_type)) >= 2),
  start_date date not null,
  end_date date not null,
  days_count integer not null check (days_count > 0),
  reason text,
  status public.request_status not null default 'pending',
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table public.payroll_adjustments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  adjustment_type public.adjustment_type not null,
  amount numeric(12, 2) not null check (amount >= 0),
  reason text not null check (char_length(trim(reason)) >= 2),
  effective_date date not null default current_date,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  period_year integer not null check (period_year between 2000 and 2100),
  period_month integer not null check (period_month between 1 and 12),
  status public.payroll_status not null default 'draft',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (company_id, period_year, period_month)
);

create table public.payroll_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  payroll_run_id uuid not null references public.payroll_runs(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  base_salary numeric(12, 2) not null check (base_salary >= 0),
  total_bonuses numeric(12, 2) not null default 0 check (total_bonuses >= 0),
  total_penalties numeric(12, 2) not null default 0 check (total_penalties >= 0),
  total_deductions numeric(12, 2) not null default 0 check (total_deductions >= 0),
  net_salary numeric(12, 2) not null check (net_salary >= 0),
  notes text,
  created_at timestamptz not null default now(),
  unique (payroll_run_id, employee_id)
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  recipient_profile_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

-- Indexes
create index idx_profiles_company on public.profiles(company_id);
create index idx_departments_company on public.departments(company_id);
create index idx_shifts_company on public.shifts(company_id);
create index idx_employees_company on public.employees(company_id);
create index idx_employees_dept on public.employees(department_id);
create index idx_attendance_company_date on public.attendance_logs(company_id, work_date desc);
create index idx_attendance_emp_date on public.attendance_logs(employee_id, work_date desc);
create index idx_leaves_company_status on public.leave_requests(company_id, status);
create index idx_adjustments_company_emp on public.payroll_adjustments(company_id, employee_id);
create index idx_payroll_items_run on public.payroll_items(payroll_run_id);
create index idx_notifications_recipient on public.notifications(recipient_profile_id, is_read);

-- Security helper functions
create or replace function public.current_company_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select company_id from public.profiles where id = auth.uid();
$$;

create or replace function public.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

create or replace function public.current_employee_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.employees where profile_id = auth.uid() limit 1;
$$;

-- Enable RLS
alter table public.companies enable row level security;
alter table public.profiles enable row level security;
alter table public.departments enable row level security;
alter table public.shifts enable row level security;
alter table public.employees enable row level security;
alter table public.employee_compensation enable row level security;
alter table public.attendance_logs enable row level security;
alter table public.leave_requests enable row level security;
alter table public.payroll_adjustments enable row level security;
alter table public.payroll_runs enable row level security;
alter table public.payroll_items enable row level security;
alter table public.notifications enable row level security;

-- Companies policies
create policy "companies_select_own" on public.companies
  for select to authenticated
  using (id = public.current_company_id());

create policy "companies_insert_onboarding" on public.companies
  for insert to authenticated
  with check (true);

-- Profiles policies
create policy "profiles_select_company" on public.profiles
  for select to authenticated
  using (company_id = public.current_company_id());

create policy "profiles_insert_self" on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

create policy "profiles_update_self_or_hr" on public.profiles
  for update to authenticated
  using (
    id = auth.uid()
    or (company_id = public.current_company_id() and public.current_app_role() = 'hr')
  )
  with check (
    company_id = public.current_company_id()
  );

-- Departments policies
create policy "departments_select_company" on public.departments
  for select to authenticated
  using (company_id = public.current_company_id());

create policy "departments_manage_hr" on public.departments
  for all to authenticated
  using (company_id = public.current_company_id() and public.current_app_role() = 'hr')
  with check (company_id = public.current_company_id() and public.current_app_role() = 'hr');

-- Shifts policies
create policy "shifts_select_company" on public.shifts
  for select to authenticated
  using (company_id = public.current_company_id());

create policy "shifts_manage_hr" on public.shifts
  for all to authenticated
  using (company_id = public.current_company_id() and public.current_app_role() = 'hr')
  with check (company_id = public.current_company_id() and public.current_app_role() = 'hr');

-- Employees policies
create policy "employees_select_company" on public.employees
  for select to authenticated
  using (company_id = public.current_company_id());

create policy "employees_manage_hr" on public.employees
  for all to authenticated
  using (company_id = public.current_company_id() and public.current_app_role() = 'hr')
  with check (company_id = public.current_company_id() and public.current_app_role() = 'hr');

-- Salary privacy: only HR, Accountant, or the employee themselves
create policy "compensation_select_restricted" on public.employee_compensation
  for select to authenticated
  using (
    company_id = public.current_company_id()
    and (
      public.current_app_role() in ('hr', 'accountant')
      or employee_id = public.current_employee_id()
    )
  );

create policy "compensation_manage_hr_accountant" on public.employee_compensation
  for all to authenticated
  using (
    company_id = public.current_company_id()
    and public.current_app_role() in ('hr', 'accountant')
  )
  with check (
    company_id = public.current_company_id()
    and public.current_app_role() in ('hr', 'accountant')
  );

-- Attendance policies
create policy "attendance_select_company" on public.attendance_logs
  for select to authenticated
  using (
    company_id = public.current_company_id()
    and (
      public.current_app_role() in ('hr', 'manager', 'accountant')
      or employee_id = public.current_employee_id()
    )
  );

create policy "attendance_insert_own_or_hr" on public.attendance_logs
  for insert to authenticated
  with check (
    company_id = public.current_company_id()
    and (
      public.current_app_role() = 'hr'
      or employee_id = public.current_employee_id()
    )
  );

create policy "attendance_update_own_or_hr" on public.attendance_logs
  for update to authenticated
  using (
    company_id = public.current_company_id()
    and (
      public.current_app_role() in ('hr', 'manager')
      or employee_id = public.current_employee_id()
    )
  )
  with check (company_id = public.current_company_id());

-- Leave requests policies
create policy "leaves_select_scoped" on public.leave_requests
  for select to authenticated
  using (
    company_id = public.current_company_id()
    and (
      public.current_app_role() in ('hr', 'manager')
      or employee_id = public.current_employee_id()
    )
  );

create policy "leaves_insert_own_or_hr" on public.leave_requests
  for insert to authenticated
  with check (
    company_id = public.current_company_id()
    and (
      public.current_app_role() = 'hr'
      or employee_id = public.current_employee_id()
    )
  );

create policy "leaves_update_hr_manager" on public.leave_requests
  for update to authenticated
  using (
    company_id = public.current_company_id()
    and public.current_app_role() in ('hr', 'manager')
  )
  with check (
    company_id = public.current_company_id()
    and public.current_app_role() in ('hr', 'manager')
  );

-- Payroll adjustments (bonuses, penalties, deductions)
create policy "adjustments_select_restricted" on public.payroll_adjustments
  for select to authenticated
  using (
    company_id = public.current_company_id()
    and (
      public.current_app_role() in ('hr', 'accountant')
      or employee_id = public.current_employee_id()
    )
  );

create policy "adjustments_manage_hr_accountant" on public.payroll_adjustments
  for all to authenticated
  using (
    company_id = public.current_company_id()
    and public.current_app_role() in ('hr', 'accountant')
  )
  with check (
    company_id = public.current_company_id()
    and public.current_app_role() in ('hr', 'accountant')
  );

-- Payroll runs & items (strict salary privacy)
create policy "payroll_runs_select_hr_accountant" on public.payroll_runs
  for select to authenticated
  using (
    company_id = public.current_company_id()
    and public.current_app_role() in ('hr', 'accountant')
  );

create policy "payroll_runs_manage_hr_accountant" on public.payroll_runs
  for all to authenticated
  using (
    company_id = public.current_company_id()
    and public.current_app_role() in ('hr', 'accountant')
  )
  with check (
    company_id = public.current_company_id()
    and public.current_app_role() in ('hr', 'accountant')
  );

create policy "payroll_items_select_restricted" on public.payroll_items
  for select to authenticated
  using (
    company_id = public.current_company_id()
    and (
      public.current_app_role() in ('hr', 'accountant')
      or employee_id = public.current_employee_id()
    )
  );

create policy "payroll_items_manage_hr_accountant" on public.payroll_items
  for all to authenticated
  using (
    company_id = public.current_company_id()
    and public.current_app_role() in ('hr', 'accountant')
  )
  with check (
    company_id = public.current_company_id()
    and public.current_app_role() in ('hr', 'accountant')
  );

-- Notifications policies
create policy "notifications_select_own" on public.notifications
  for select to authenticated
  using (
    company_id = public.current_company_id()
    and recipient_profile_id = auth.uid()
  );

create policy "notifications_insert_company" on public.notifications
  for insert to authenticated
  with check (company_id = public.current_company_id());

create policy "notifications_update_own" on public.notifications
  for update to authenticated
  using (
    company_id = public.current_company_id()
    and recipient_profile_id = auth.uid()
  )
  with check (recipient_profile_id = auth.uid());
