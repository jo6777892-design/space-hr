-- 005_onboarding_api_grants.sql
-- Applied to the linked Supabase project as single_company_onboarding_and_api_grants.

drop policy if exists "companies_insert_onboarding" on public.companies;
drop policy if exists "profiles_insert_self" on public.profiles;

create table if not exists public.company_invitations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  email text not null,
  full_name text not null check (char_length(trim(full_name)) >= 2),
  role public.app_role not null check (role in ('employee', 'manager', 'accountant')),
  invited_by uuid references public.profiles(id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (company_id, email)
);
alter table public.company_invitations enable row level security;

drop policy if exists invitations_manage_hr on public.company_invitations;
create policy invitations_manage_hr on public.company_invitations
for all to authenticated
using (company_id = public.current_company_id() and public.current_app_role() = 'hr')
with check (company_id = public.current_company_id() and public.current_app_role() = 'hr');

create or replace function public.bootstrap_first_hr(
  p_admin_email text, p_full_name text, p_company_name text, p_company_code text
) returns uuid
language plpgsql security definer
set search_path = public, auth, pg_temp
as $$
declare v_user_id uuid; v_company_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('hr_first_company_bootstrap'));
  if exists (select 1 from public.companies) then raise exception 'Single company already exists.'; end if;
  select id into v_user_id from auth.users
  where lower(email)=lower(trim(p_admin_email)) and email_confirmed_at is not null limit 1;
  if v_user_id is null then raise exception 'Confirmed Auth user not found.'; end if;
  insert into public.companies(name,code)
  values(trim(p_company_name),upper(trim(p_company_code))) returning id into v_company_id;
  insert into public.profiles(id,company_id,role,full_name,email,locale)
  values(v_user_id,v_company_id,'hr',trim(p_full_name),lower(trim(p_admin_email)),'ar');
  return v_company_id;
end;
$$;
revoke all on function public.bootstrap_first_hr(text,text,text,text) from public,anon,authenticated;

create or replace function public.claim_my_invitation()
returns boolean language plpgsql security definer
set search_path = public, auth, pg_temp
as $$
declare v_uid uuid; v_email text; v_inv public.company_invitations%rowtype;
begin
  v_uid:=auth.uid();
  if v_uid is null then return false; end if;
  if exists(select 1 from public.profiles where id=v_uid) then return true; end if;
  select email into v_email from auth.users where id=v_uid and email_confirmed_at is not null;
  if v_email is null then return false; end if;
  select * into v_inv from public.company_invitations
  where lower(email)=lower(v_email) and accepted_at is null
  order by created_at desc limit 1 for update;
  if v_inv.id is null then return false; end if;
  insert into public.profiles(id,company_id,role,full_name,email,locale)
  values(v_uid,v_inv.company_id,v_inv.role,v_inv.full_name,lower(v_email),'ar');
  update public.company_invitations set accepted_at=now() where id=v_inv.id;
  return true;
end;
$$;
revoke all on function public.claim_my_invitation() from public,anon;
grant execute on function public.claim_my_invitation() to authenticated;

grant usage on schema public to authenticated;
grant select,insert,update,delete on table
  public.companies,public.profiles,public.departments,public.shifts,public.employees,
  public.employee_compensation,public.attendance_logs,public.leave_requests,
  public.payroll_adjustments,public.payroll_runs,public.payroll_items,
  public.notifications,public.company_invitations to authenticated;
grant usage on type public.app_role,public.attendance_status,public.request_status,
  public.adjustment_type,public.payroll_status to authenticated;

revoke all on function public.current_company_id() from public,anon;
revoke all on function public.current_app_role() from public,anon;
revoke all on function public.current_employee_id() from public,anon;
grant execute on function public.current_company_id() to authenticated;
grant execute on function public.current_app_role() to authenticated;
grant execute on function public.current_employee_id() to authenticated;
revoke all on function public.rls_auto_enable() from public,anon,authenticated;
