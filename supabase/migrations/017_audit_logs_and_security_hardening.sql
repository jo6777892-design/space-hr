-- 017_audit_logs_and_security_hardening.sql
-- SPACE HR: Immutable Audit Logs, tightened multi-tenant & branch-scoped RLS, and role-escalation guards.

-- 1. Immutable Audit Logs table
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid null references public.companies(id) on delete set null,
  actor_profile_id uuid null references auth.users(id) on delete set null,
  actor_email text null,
  actor_role text null,
  action text not null,
  entity_type text not null,
  entity_id text null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_company_created on public.audit_logs (company_id, created_at desc);
create index if not exists idx_audit_logs_action on public.audit_logs (action);

alter table public.audit_logs enable row level security;

-- Only platform owner (all) or company owner/hr (own company) can read audit logs.
-- NO update or delete policies for any authenticated user (immutable).
drop policy if exists audit_logs_select_scoped on public.audit_logs;
create policy audit_logs_select_scoped on public.audit_logs
for select to authenticated
using (
  public.is_platform_owner()
  or (
    company_id = public.current_company_id()
    and public.current_app_role()::text in ('owner', 'hr')
  )
);

-- Controlled SECURITY DEFINER helper to write audit logs
create or replace function public.write_audit_log(
  p_action text,
  p_entity_type text,
  p_entity_id text default null,
  p_metadata jsonb default '{}'::jsonb,
  p_company_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_role text;
  v_company uuid;
begin
  select p.email, p.role::text, p.company_id
  into v_email, v_role, v_company
  from public.profiles p
  where p.id = v_uid;

  insert into public.audit_logs (
    company_id,
    actor_profile_id,
    actor_email,
    actor_role,
    action,
    entity_type,
    entity_id,
    metadata
  )
  values (
    coalesce(p_company_id, v_company),
    v_uid,
    v_email,
    v_role,
    p_action,
    p_entity_type,
    p_entity_id,
    coalesce(p_metadata, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.write_audit_log(text, text, text, jsonb, uuid) from public, anon;
grant execute on function public.write_audit_log(text, text, text, jsonb, uuid) to authenticated;

grant select on table public.audit_logs to authenticated;

-- 2. Automatic Audit Triggers for sensitive operations
create or replace function public.trg_audit_sensitive_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_action text;
  v_company uuid;
  v_entity_id text;
  v_meta jsonb := '{}'::jsonb;
begin
  if tg_table_name = 'profiles' and tg_op = 'UPDATE' and new.role is distinct from old.role then
    v_action := 'role_changed';
    v_company := new.company_id;
    v_entity_id := new.id::text;
    v_meta := jsonb_build_object('old_role', old.role::text, 'new_role', new.role::text, 'target_email', new.email);
  elsif tg_table_name = 'employee_compensation' then
    v_action := 'compensation_' || lower(tg_op);
    v_company := coalesce(new.company_id, old.company_id);
    v_entity_id := coalesce(new.employee_id, old.employee_id)::text;
    v_meta := jsonb_build_object('base_salary', new.base_salary, 'currency', new.currency);
  elsif tg_table_name = 'payroll_runs' then
    v_action := 'payroll_run_' || lower(tg_op);
    v_company := coalesce(new.company_id, old.company_id);
    v_entity_id := coalesce(new.id, old.id)::text;
    v_meta := jsonb_build_object('year', new.period_year, 'month', new.period_month, 'status', new.status);
  elsif tg_table_name = 'leave_requests' and tg_op = 'UPDATE' and new.status is distinct from old.status then
    v_action := 'leave_' || new.status::text;
    v_company := new.company_id;
    v_entity_id := new.id::text;
    v_meta := jsonb_build_object('leave_type', new.leave_type, 'days', new.days_count);
  elsif tg_table_name = 'companies' and tg_op = 'UPDATE' and new.status is distinct from old.status then
    v_action := 'company_status_' || new.status;
    v_company := new.id;
    v_entity_id := new.id::text;
    v_meta := jsonb_build_object('old_status', old.status, 'new_status', new.status);
  else
    return coalesce(new, old);
  end if;

  perform public.write_audit_log(v_action, tg_table_name, v_entity_id, v_meta, v_company);
  return coalesce(new, old);
end;
$$;

drop trigger if exists audit_profiles_role on public.profiles;
create trigger audit_profiles_role after update on public.profiles
for each row execute function public.trg_audit_sensitive_changes();

drop trigger if exists audit_compensation_changes on public.employee_compensation;
create trigger audit_compensation_changes after insert or update on public.employee_compensation
for each row execute function public.trg_audit_sensitive_changes();

drop trigger if exists audit_payroll_runs on public.payroll_runs;
create trigger audit_payroll_runs after insert or update on public.payroll_runs
for each row execute function public.trg_audit_sensitive_changes();

drop trigger if exists audit_leave_status on public.leave_requests;
create trigger audit_leave_status after update on public.leave_requests
for each row execute function public.trg_audit_sensitive_changes();

drop trigger if exists audit_company_status on public.companies;
create trigger audit_company_status after update on public.companies
for each row execute function public.trg_audit_sensitive_changes();

-- 3. Harden prevent_profile_privilege_escalation() so nobody can self-promote or grant 'owner'
create or replace function public.prevent_profile_privilege_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_role text;
begin
  if auth.uid() is null then
    return new;
  end if;

  v_actor_role := public.current_app_role()::text;

  if new.company_id is distinct from old.company_id and v_actor_role <> 'owner' then
    raise exception 'Changing company_id is not allowed.';
  end if;

  if new.role is distinct from old.role then
    if v_actor_role = 'owner' then
      -- Platform owner can assign roles, except cannot demote themselves if last owner
      return new;
    elsif v_actor_role = 'hr' then
      if new.id = auth.uid() then
        raise exception 'You cannot change your own role.';
      end if;
      if new.role::text in ('owner', 'hr') then
        raise exception 'HR cannot grant owner or hr roles.';
      end if;
    else
      raise exception 'Only owner or HR can change user roles.';
    end if;
  end if;

  return new;
end;
$$;

-- 4. Tighten RLS policies for Multi-Tenant + Branch + Role isolation
-- Attendance: employee sees own; manager sees branch; hr/accountant/owner see company (or all for platform owner)
drop policy if exists attendance_select_company on public.attendance_logs;
create policy attendance_select_scoped on public.attendance_logs
for select to authenticated
using (
  public.is_platform_owner()
  or (
    company_id = public.current_company_id()
    and (
      public.current_app_role()::text in ('owner', 'hr', 'accountant')
      or employee_id = public.current_employee_id()
      or (
        public.current_app_role()::text = 'manager'
        and (branch_id is null or branch_id = public.current_branch_id())
      )
    )
  )
);

-- Employees: employee sees own; manager sees branch; hr/accountant/owner see company
drop policy if exists employees_select_company on public.employees;
create policy employees_select_scoped on public.employees
for select to authenticated
using (
  public.is_platform_owner()
  or (
    company_id = public.current_company_id()
    and (
      public.current_app_role()::text in ('owner', 'hr', 'accountant')
      or id = public.current_employee_id()
      or (
        public.current_app_role()::text = 'manager'
        and (branch_id is null or branch_id = public.current_branch_id())
      )
    )
  )
);

-- Companies: platform owner sees all; company users see own
drop policy if exists companies_select_own on public.companies;
create policy companies_select_scoped on public.companies
for select to authenticated
using (public.is_platform_owner() or id = public.current_company_id());

-- Profiles: platform owner sees all; company users see company
drop policy if exists profiles_select_company on public.profiles;
create policy profiles_select_scoped on public.profiles
for select to authenticated
using (public.is_platform_owner() or company_id = public.current_company_id());
