-- 013_simplify_employee_required_fields.sql
-- Make employee code and job title optional in the HR form; generate safe defaults.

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
  v_code text := nullif(trim(coalesce(p_employee_code, '')), '');
  v_title text := coalesce(nullif(trim(coalesce(p_job_title, '')), ''), 'موظف');
  v_inv public.company_invitations%rowtype;
  v_existing_profile uuid;
begin
  if v_uid is null or public.current_app_role() is distinct from 'hr' then
    raise exception 'Only HR can create employee invitations.';
  end if;

  if v_company_id is null then
    raise exception 'Company context not found.';
  end if;

  if length(trim(coalesce(p_full_name, ''))) < 2
     or v_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' then
    raise exception 'Please provide a valid employee name and email.';
  end if;

  if v_code is null then
    v_code := 'EMP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  end if;

  insert into public.employees (
    company_id, employee_code, full_name, job_title, phone, department_id, shift_id
  ) values (
    v_company_id,
    v_code,
    trim(p_full_name),
    v_title,
    nullif(trim(coalesce(p_phone, '')), ''),
    p_department_id,
    p_shift_id
  ) returning id into v_employee_id;

  select * into v_inv
  from public.company_invitations
  where company_id = v_company_id and lower(email) = v_email
  order by created_at desc
  limit 1
  for update;

  if v_inv.id is null then
    insert into public.company_invitations (
      company_id, email, full_name, role, invited_by, employee_id
    ) values (
      v_company_id, v_email, trim(p_full_name), 'employee', v_uid, v_employee_id
    );
  else
    if v_inv.role <> 'employee' then
      raise exception 'This email already has a different access role.';
    end if;

    update public.company_invitations
    set employee_id = v_employee_id,
        full_name = trim(p_full_name)
    where id = v_inv.id;

    if v_inv.accepted_at is not null then
      select id into v_existing_profile
      from public.profiles
      where company_id = v_company_id and lower(email) = v_email
      limit 1;

      if v_existing_profile is not null then
        update public.employees
        set profile_id = v_existing_profile
        where id = v_employee_id;
      end if;
    end if;
  end if;

  return v_employee_id;
end;
$$;

revoke all on function public.create_employee_with_invitation(text,text,text,text,text,uuid,uuid) from public, anon;
grant execute on function public.create_employee_with_invitation(text,text,text,text,text,uuid,uuid) to authenticated;
