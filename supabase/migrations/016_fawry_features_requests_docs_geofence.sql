-- 016_fawry_features_requests_docs_geofence.sql
-- SPACE HR: Fawry-inspired HR Requests, Employee Documents, Leave Balances, and Geofence/Wi-Fi Attendance RPCs.

-- 1. General HR Requests (permission, overtime, loan, salary_certificate, remote_work, other)
create table if not exists public.hr_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid null references public.branches(id) on delete set null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  request_type text not null check (request_type in ('permission', 'overtime', 'loan', 'salary_certificate', 'remote_work', 'other')),
  title text not null,
  details text null,
  request_date date not null default current_date,
  amount numeric(10, 2) null,
  hours_count numeric(5, 2) null,
  status public.request_status not null default 'pending',
  reviewed_by uuid null references auth.users(id) on delete set null,
  reviewed_at timestamptz null,
  review_notes text null,
  created_at timestamptz not null default now()
);

-- 2. Employee Documents (certificates, contracts, IDs, CVs)
create table if not exists public.employee_documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid null references public.branches(id) on delete set null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  doc_type text not null check (doc_type in ('national_id', 'contract', 'certificate', 'cv', 'medical', 'other')),
  title text not null,
  file_path text not null,
  file_size integer null,
  mime_type text null,
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  reviewed_by uuid null references auth.users(id) on delete set null,
  reviewed_at timestamptz null,
  notes text null,
  created_at timestamptz not null default now()
);

-- 3. Leave Balances per employee per year
create table if not exists public.leave_balances (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  year integer not null default extract(year from current_date)::integer,
  annual_total integer not null default 21,
  annual_used integer not null default 0,
  sick_total integer not null default 14,
  sick_used integer not null default 0,
  casual_total integer not null default 7,
  casual_used integer not null default 0,
  updated_at timestamptz not null default now(),
  unique (employee_id, year)
);

-- 4. Private Storage Bucket for Employee Documents
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'employee-documents',
  'employee-documents',
  false,
  5242880,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

drop policy if exists emp_docs_upload_own on storage.objects;
create policy emp_docs_upload_own on storage.objects
for insert to authenticated
with check (
  bucket_id = 'employee-documents'
  and (storage.foldername(name))[1] = public.current_company_id()::text
  and (
    (storage.foldername(name))[2] = public.current_employee_id()::text
    or public.current_app_role()::text in ('owner', 'hr')
  )
);

drop policy if exists emp_docs_read_scoped on storage.objects;
create policy emp_docs_read_scoped on storage.objects
for select to authenticated
using (
  bucket_id = 'employee-documents'
  and (
    public.is_platform_owner()
    or (
      (storage.foldername(name))[1] = public.current_company_id()::text
      and (
        (storage.foldername(name))[2] = public.current_employee_id()::text
        or public.current_app_role()::text in ('owner', 'hr', 'manager')
      )
    )
  )
);

-- 5. Haversine distance helper (meters) for geofenced attendance
create or replace function public.haversine_meters(
  lat1 double precision,
  lng1 double precision,
  lat2 double precision,
  lng2 double precision
)
returns double precision
language sql
immutable
as $$
  select 6371000.0 * 2.0 * asin(
    sqrt(
      power(sin(radians((lat2 - lat1) / 2.0)), 2) +
      cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians((lng2 - lng1) / 2.0)), 2)
    )
  );
$$;

-- 6. Enhanced employee_check_in with optional geofence & branch tracking
drop function if exists public.employee_check_in();
create or replace function public.employee_check_in(
  p_lat double precision default null,
  p_lng double precision default null,
  p_wifi_bssid text default null
)
returns public.attendance_logs
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid;
  v_employee_id uuid;
  v_branch_id uuid;
  v_shift_id uuid;
  v_tz text;
  v_today date;
  v_now timestamptz := now();
  v_shift_start time;
  v_grace integer := 0;
  v_local_time time;
  v_late_minutes integer := 0;
  v_status public.attendance_status := 'present';
  v_req_geofence boolean := false;
  v_geo_lat double precision;
  v_geo_lng double precision;
  v_geo_radius integer := 200;
  v_distance double precision;
  v_method text := 'web';
  v_log public.attendance_logs;
begin
  v_company_id := public.current_company_id();
  v_employee_id := public.current_employee_id();

  if v_company_id is null or v_employee_id is null then
    raise exception 'Employee profile is not linked.';
  end if;

  -- Verify company is active/trial
  if not exists (
    select 1 from public.companies c
    where c.id = v_company_id and c.status in ('active', 'trial')
  ) then
    raise exception 'Company account is suspended or inactive.';
  end if;

  select e.shift_id, e.branch_id, coalesce(c.timezone, 'Africa/Cairo')
  into v_shift_id, v_branch_id, v_tz
  from public.employees e
  join public.companies c on c.id = e.company_id
  where e.id = v_employee_id and e.company_id = v_company_id and e.is_active = true;

  if v_tz is null then
    raise exception 'Active employee record not found.';
  end if;

  -- Optional branch geofence verification
  if v_branch_id is not null then
    select b.require_geofence, b.geofence_lat, b.geofence_lng, b.geofence_radius_m
    into v_req_geofence, v_geo_lat, v_geo_lng, v_geo_radius
    from public.branches b
    where b.id = v_branch_id and b.company_id = v_company_id;

    if coalesce(v_req_geofence, false) and v_geo_lat is not null and v_geo_lng is not null then
      if p_lat is null or p_lng is null then
        raise exception 'Location permission is required to check in at this branch.';
      end if;
      v_distance := public.haversine_meters(p_lat, p_lng, v_geo_lat, v_geo_lng);
      if v_distance > coalesce(v_geo_radius, 200) then
        raise exception 'You are outside the allowed branch geofence (%m away).', round(v_distance)::integer;
      end if;
      v_method := 'geofence';
    end if;
  end if;

  if p_wifi_bssid is not null and exists (
    select 1 from public.wifi_devices w
    where w.company_id = v_company_id and w.is_active = true and lower(w.bssid) = lower(trim(p_wifi_bssid))
  ) then
    v_method := 'wifi';
  end if;

  v_today := (v_now at time zone v_tz)::date;
  v_local_time := (v_now at time zone v_tz)::time;

  if v_shift_id is not null then
    select s.start_time, coalesce(s.grace_minutes, 0)
    into v_shift_start, v_grace
    from public.shifts s
    where s.id = v_shift_id and s.company_id = v_company_id;

    if v_shift_start is not null then
      v_late_minutes := greatest(0, floor(extract(epoch from (v_local_time - v_shift_start)) / 60)::integer - v_grace);
      if v_late_minutes > 0 then
        v_status := 'late';
      end if;
    end if;
  end if;

  insert into public.attendance_logs (
    company_id, branch_id, employee_id, work_date, check_in, status, late_minutes,
    check_in_lat, check_in_lng, check_in_method
  )
  values (
    v_company_id, v_branch_id, v_employee_id, v_today, v_now, v_status, v_late_minutes,
    p_lat, p_lng, v_method
  )
  on conflict (employee_id, work_date)
  do update set
    check_in = coalesce(public.attendance_logs.check_in, excluded.check_in),
    branch_id = coalesce(public.attendance_logs.branch_id, excluded.branch_id),
    check_in_lat = coalesce(public.attendance_logs.check_in_lat, excluded.check_in_lat),
    check_in_lng = coalesce(public.attendance_logs.check_in_lng, excluded.check_in_lng),
    status = case when public.attendance_logs.check_in is null then excluded.status else public.attendance_logs.status end,
    late_minutes = case when public.attendance_logs.check_in is null then excluded.late_minutes else public.attendance_logs.late_minutes end
  returning * into v_log;

  return v_log;
end;
$$;

-- 7. Enhanced employee_check_out
drop function if exists public.employee_check_out();
create or replace function public.employee_check_out(
  p_lat double precision default null,
  p_lng double precision default null
)
returns public.attendance_logs
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid;
  v_employee_id uuid;
  v_tz text;
  v_today date;
  v_now timestamptz := now();
  v_log public.attendance_logs;
begin
  v_company_id := public.current_company_id();
  v_employee_id := public.current_employee_id();

  if v_company_id is null or v_employee_id is null then
    raise exception 'Employee profile is not linked.';
  end if;

  select coalesce(c.timezone, 'Africa/Cairo') into v_tz
  from public.companies c where c.id = v_company_id;

  v_today := (v_now at time zone coalesce(v_tz, 'Africa/Cairo'))::date;

  update public.attendance_logs
  set
    check_out = coalesce(check_out, v_now),
    check_out_lat = coalesce(check_out_lat, p_lat),
    check_out_lng = coalesce(check_out_lng, p_lng)
  where company_id = v_company_id
    and employee_id = v_employee_id
    and work_date = v_today
  returning * into v_log;

  if v_log.id is null then
    raise exception 'No check-in record found for today.';
  end if;

  return v_log;
end;
$$;

revoke all on function public.employee_check_in(double precision, double precision, text) from public, anon;
grant execute on function public.employee_check_in(double precision, double precision, text) to authenticated;
revoke all on function public.employee_check_out(double precision, double precision) from public, anon;
grant execute on function public.employee_check_out(double precision, double precision) to authenticated;

-- 8. Enable RLS & Policies for new tables
alter table public.hr_requests enable row level security;
alter table public.employee_documents enable row level security;
alter table public.leave_balances enable row level security;

-- hr_requests policies
drop policy if exists hr_requests_select_scoped on public.hr_requests;
create policy hr_requests_select_scoped on public.hr_requests
for select to authenticated
using (
  public.is_platform_owner()
  or (
    company_id = public.current_company_id()
    and (
      public.current_app_role()::text in ('owner', 'hr')
      or employee_id = public.current_employee_id()
      or (
        public.current_app_role()::text = 'manager'
        and (branch_id is null or branch_id = public.current_branch_id())
      )
    )
  )
);

drop policy if exists hr_requests_insert_own on public.hr_requests;
create policy hr_requests_insert_own on public.hr_requests
for insert to authenticated
with check (
  company_id = public.current_company_id()
  and status = 'pending'
  and reviewed_by is null
  and (
    employee_id = public.current_employee_id()
    or public.current_app_role()::text in ('owner', 'hr')
  )
);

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
  public.is_platform_owner()
  or (
    company_id = public.current_company_id()
    and employee_id <> public.current_employee_id()
  )
);

-- employee_documents policies
drop policy if exists employee_documents_select_scoped on public.employee_documents;
create policy employee_documents_select_scoped on public.employee_documents
for select to authenticated
using (
  public.is_platform_owner()
  or (
    company_id = public.current_company_id()
    and (
      public.current_app_role()::text in ('owner', 'hr')
      or employee_id = public.current_employee_id()
      or (public.current_app_role()::text = 'manager' and (branch_id is null or branch_id = public.current_branch_id()))
    )
  )
);

drop policy if exists employee_documents_insert_own_or_hr on public.employee_documents;
create policy employee_documents_insert_own_or_hr on public.employee_documents
for insert to authenticated
with check (
  company_id = public.current_company_id()
  and (
    employee_id = public.current_employee_id()
    or public.current_app_role()::text in ('owner', 'hr')
  )
);

drop policy if exists employee_documents_update_hr on public.employee_documents;
create policy employee_documents_update_hr on public.employee_documents
for update to authenticated
using (
  public.is_platform_owner()
  or (company_id = public.current_company_id() and public.current_app_role()::text in ('owner', 'hr'))
);

-- leave_balances policies
drop policy if exists leave_balances_select_scoped on public.leave_balances;
create policy leave_balances_select_scoped on public.leave_balances
for select to authenticated
using (
  public.is_platform_owner()
  or (
    company_id = public.current_company_id()
    and (
      public.current_app_role()::text in ('owner', 'hr', 'manager')
      or employee_id = public.current_employee_id()
    )
  )
);

drop policy if exists leave_balances_manage_hr on public.leave_balances;
create policy leave_balances_manage_hr on public.leave_balances
for all to authenticated
using (
  public.is_platform_owner()
  or (company_id = public.current_company_id() and public.current_app_role()::text in ('owner', 'hr'))
)
with check (
  public.is_platform_owner()
  or (company_id = public.current_company_id() and public.current_app_role()::text in ('owner', 'hr'))
);

grant select, insert, update, delete on table
  public.hr_requests,
  public.employee_documents,
  public.leave_balances
to authenticated;
