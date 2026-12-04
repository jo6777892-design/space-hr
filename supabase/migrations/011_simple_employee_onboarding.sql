-- 011_simple_employee_onboarding.sql
-- Create the employee record and its access invitation in one HR action.

alter table public.company_invitations
  add column if not exists employee_id uuid references public.employees(id) on delete cascade;

create index if not exists company_invitations_employee_id_idx
  on public.company_invitations(employee_id);

create or replace function public.create_employee_with_invitation(
  p_employee_code text,
  p_full_name text,
  p_job_title text,
  p_email text,
  p_phone text default null,
  p_department_id uuid default null,
  p_shift_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_company_id uuid := public.current_company_id();
  v_employee_id uuid;
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if v_uid is null or public.current_app_role() <> 'hr' then
    raise exception 'Only HR can create employee invitations.';
  end if;

  if v_company_id is null then
    raise exception 'Company context not found.';
  end if;

  if length(trim(coalesce(p_employee_code, ''))) = 0
     or length(trim(coalesce(p_full_name, ''))) < 2
     or length(trim(coalesce(p_job_title, ''))) = 0
     or v_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' then
    raise exception 'Please provide valid employee details and email.';
  end if;

  insert into public.employees (
    company_id, employee_code, full_name, job_title, phone, department_id, shift_id
  ) values (
    v_company_id,
    trim(p_employee_code),
    trim(p_full_name),
    trim(p_job_title),
    nullif(trim(coalesce(p_phone, '')), ''),
    p_department_id,
    p_shift_id
  ) returning id into v_employee_id;

  insert into public.company_invitations (
    company_id, email, full_name, role, invited_by, employee_id
  ) values (
    v_company_id, v_email, trim(p_full_name), 'employee', v_uid, v_employee_id
  );

  return v_employee_id;
end;
$$;

revoke all on function public.create_employee_with_invitation(text,text,text,text,text,uuid,uuid) from public, anon;
grant execute on function public.create_employee_with_invitation(text,text,text,text,text,uuid,uuid) to authenticated;

create or replace function public.claim_my_invitation()
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_inv public.company_invitations%rowtype;
begin
  if v_uid is null then return false; end if;
  if exists (select 1 from public.profiles where id = v_uid) then return true; end if;

  select email into v_email
  from auth.users
  where id = v_uid and email_confirmed_at is not null;

  if v_email is null then return false; end if;

  select * into v_inv
  from public.company_invitations
  where lower(email) = lower(v_email)
    and accepted_at is null
  order by created_at desc
  limit 1
  for update;

  if v_inv.id is null then return false; end if;

  insert into public.profiles(id, company_id, role, full_name, email, locale)
  values(v_uid, v_inv.company_id, v_inv.role, v_inv.full_name, lower(v_email), 'ar');

  if v_inv.employee_id is not null then
    update public.employees
    set profile_id = v_uid
    where id = v_inv.employee_id
      and company_id = v_inv.company_id
      and profile_id is null;
  end if;

  update public.company_invitations
  set accepted_at = now()
  where id = v_inv.id;

  return true;
end;
$$;

revoke all on function public.claim_my_invitation() from public, anon;
grant execute on function public.claim_my_invitation() to authenticated;
