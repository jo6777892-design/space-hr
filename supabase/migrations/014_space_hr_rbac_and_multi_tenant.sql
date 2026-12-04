-- 014_space_hr_rbac_and_multi_tenant.sql
-- SPACE HR: Multi-tenant companies, branches, Wi-Fi/geofence attendance, platform setup & company registration requests.

-- 1. Extend app_role enum with 'owner'
alter type public.app_role add value if not exists 'owner';

-- 2. Extend companies table for multi-tenant SaaS lifecycle
alter table public.companies
  add column if not exists status text not null default 'active' check (status in ('active', 'trial', 'suspended', 'pending')),
  add column if not exists is_platform_owner_company boolean not null default false,
  add column if not exists owner_profile_id uuid null,
  add column if not exists logo_url text null,
  add column if not exists phone text null,
  add column if not exists country text null default 'EG',
  add column if not exists updated_at timestamptz not null default now();

-- 3. Branches table (multi-branch per company + optional geofencing)
create table if not exists public.branches (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  code text not null,
  address text null,
  phone text null,
  geofence_lat double precision null,
  geofence_lng double precision null,
  geofence_radius_m integer not null default 200,
  require_geofence boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, code)
);

-- 4. Wi-Fi devices per branch (inspired by Fawry HR)
create table if not exists public.wifi_devices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid null references public.branches(id) on delete set null,
  name text not null,
  bssid text not null,
  location_label text null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 5. Add branch_id across core tenant tables
alter table public.profiles add column if not exists branch_id uuid null references public.branches(id) on delete set null;
alter table public.departments add column if not exists branch_id uuid null references public.branches(id) on delete set null;
alter table public.employees add column if not exists branch_id uuid null references public.branches(id) on delete set null;
alter table public.attendance_logs add column if not exists branch_id uuid null references public.branches(id) on delete set null;
alter table public.attendance_logs add column if not exists check_in_lat double precision null;
alter table public.attendance_logs add column if not exists check_in_lng double precision null;
alter table public.attendance_logs add column if not exists check_out_lat double precision null;
alter table public.attendance_logs add column if not exists check_out_lng double precision null;
alter table public.attendance_logs add column if not exists check_in_method text not null default 'web';
alter table public.company_invitations add column if not exists branch_id uuid null references public.branches(id) on delete set null;

-- 6. Platform settings singleton (protects one-time Owner setup)
create table if not exists public.platform_settings (
  id boolean primary key default true check (id = true),
  platform_name text not null default 'SPACE HR',
  setup_completed boolean not null default false,
  setup_completed_at timestamptz null,
  setup_owner_id uuid null,
  support_email text null,
  allow_company_registrations boolean not null default true,
  updated_at timestamptz not null default now()
);

insert into public.platform_settings (id, platform_name, setup_completed)
values (true, 'SPACE HR', false)
on conflict (id) do nothing;

-- 7. Company registration requests (SaaS onboarding queue)
create table if not exists public.company_registration_requests (
  id uuid primary key default gen_random_uuid(),
  company_name text not null,
  company_code text not null,
  admin_name text not null,
  admin_email text not null,
  phone text null,
  branch_name text not null default 'Main Branch',
  plan_code text not null default 'starter',
  notes text null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid null references auth.users(id) on delete set null,
  reviewed_at timestamptz null,
  rejection_reason text null,
  provisioned_company_id uuid null references public.companies(id) on delete set null,
  created_at timestamptz not null default now()
);

-- 8. Helper functions (using ::text comparison so safe in same migration as enum add)
create or replace function public.is_platform_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role::text = 'owner'
  );
$$;

create or replace function public.current_branch_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select e.branch_id from public.employees e where e.profile_id = auth.uid() limit 1),
    (select p.branch_id from public.profiles p where p.id = auth.uid() limit 1)
  );
$$;

revoke all on function public.is_platform_owner() from public, anon;
grant execute on function public.is_platform_owner() to authenticated;
revoke all on function public.current_branch_id() from public, anon;
grant execute on function public.current_branch_id() to authenticated;

-- 9. Enable RLS on new tables
alter table public.branches enable row level security;
alter table public.wifi_devices enable row level security;
alter table public.platform_settings enable row level security;
alter table public.company_registration_requests enable row level security;

-- Branches policies
drop policy if exists branches_select_scoped on public.branches;
create policy branches_select_scoped on public.branches
for select to authenticated
using (public.is_platform_owner() or company_id = public.current_company_id());

drop policy if exists branches_manage_hr_owner on public.branches;
create policy branches_manage_hr_owner on public.branches
for all to authenticated
using (
  public.is_platform_owner()
  or (company_id = public.current_company_id() and public.current_app_role()::text in ('owner', 'hr'))
)
with check (
  public.is_platform_owner()
  or (company_id = public.current_company_id() and public.current_app_role()::text in ('owner', 'hr'))
);

-- Wi-Fi devices policies
drop policy if exists wifi_devices_select_scoped on public.wifi_devices;
create policy wifi_devices_select_scoped on public.wifi_devices
for select to authenticated
using (public.is_platform_owner() or company_id = public.current_company_id());

drop policy if exists wifi_devices_manage_hr_owner on public.wifi_devices;
create policy wifi_devices_manage_hr_owner on public.wifi_devices
for all to authenticated
using (
  public.is_platform_owner()
  or (company_id = public.current_company_id() and public.current_app_role()::text in ('owner', 'hr'))
)
with check (
  public.is_platform_owner()
  or (company_id = public.current_company_id() and public.current_app_role()::text in ('owner', 'hr'))
);

-- Platform settings policies (only platform owner can read/update directly; public status via RPC)
drop policy if exists platform_settings_owner_all on public.platform_settings;
create policy platform_settings_owner_all on public.platform_settings
for all to authenticated
using (public.is_platform_owner())
with check (public.is_platform_owner());

-- Company registration requests policies (only platform owner can view/manage)
drop policy if exists company_reg_requests_owner_all on public.company_registration_requests;
create policy company_reg_requests_owner_all on public.company_registration_requests
for all to authenticated
using (public.is_platform_owner())
with check (public.is_platform_owner());

-- Grants for authenticated
grant select, insert, update, delete on table
  public.branches,
  public.wifi_devices,
  public.platform_settings,
  public.company_registration_requests
to authenticated;
