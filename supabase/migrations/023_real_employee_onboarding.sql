-- 023_real_employee_onboarding.sql
-- Make invitations produce a real, working account:
--  * HR picks the access role (employee / manager / accountant) when adding a person.
--  * Claiming an invitation always yields a linked employee record (created if missing),
--    placed in the invitation's branch.
--  * The send-invite Edge Function (service role) creates the Auth user and an activation link;
--    it uses admin_auth_user_status() to refuse links for accounts that already exist and are
--    active, so HR can never obtain a sign-in link for someone else's account.
--  * review_company_registration() returns the new admin's invitation_id so the platform owner
--    can send the activation link right after approval.

drop function if exists public.create_employee_with_invitation(text, text, text, text, text, uuid, uuid);

create or replace function public.create_employee_with_invitation(
  p_employee_code text,
  p_full_name text,
  p_job_title text,
  p_email text,
  p_phone text default null,
  p_department_id uuid default null,
  p_shift_id uuid default null,
  p_role text default 'employee',
  p_branch_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_company_id uuid := public.current_company_id();
  v_employee_id uuid;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_code text := nullif(trim(coalesce(p_employee_code, '')), '');
  v_title text := coalesce(nullif(trim(coalesce(p_job_title, '')), ''), 'موظف');
  v_role text := coalesce(nullif(trim(coalesce(p_role, '')), ''), 'employee');
  v_inv public.company_invitations%rowtype;
  v_existing_profile uuid;
begin
  if v_uid is null or public.current_app_role() is distinct from 'hr' then
    raise exception 'Only HR can add employees.';
  end if;
  if v_company_id is null then
    raise exception 'Company context not found.';
  end if;
  if v_role not in ('employee', 'manager', 'accountant') then
    raise exception 'Invalid access role.';
  end if;
  if length(trim(coalesce(p_full_name, ''))) not between 2 and 120
     or v_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' then
    raise exception 'Please provide a valid employee name and email.';
  end if;
  if p_branch_id is not null and not exists (select 1 from public.branches where id = p_branch_id and company_id = v_company_id) then
    raise exception 'Invalid branch.';
  end if;

  if exists (
    select 1 from public.employees e join public.profiles p on p.id = e.profile_id
    where e.company_id = v_company_id and lower(p.email) = v_email
  ) then
    raise exception 'An employee with this email already exists.';
  end if;

  if v_code is null then
    v_code := 'EMP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  end if;

  insert into public.employees (company_id, branch_id, employee_code, full_name, job_title, phone, department_id, shift_id)
  values (v_company_id, p_branch_id, v_code, trim(p_full_name), v_title,
          nullif(trim(coalesce(p_phone, '')), ''), p_department_id, p_shift_id)
  returning id into v_employee_id;

  select * into v_inv
  from public.company_invitations
  where company_id = v_company_id and lower(email) = v_email
  order by created_at desc
  limit 1
  for update;

  if v_inv.id is null then
    insert into public.company_invitations (company_id, branch_id, email, full_name, role, invited_by, employee_id)
    values (v_company_id, p_branch_id, v_email, trim(p_full_name), v_role::public.app_role, v_uid, v_employee_id);
  else
    if v_inv.role::text = 'hr' then
      raise exception 'This email belongs to an HR administrator.';
    end if;
    update public.company_invitations
    set employee_id = v_employee_id,
        full_name = trim(p_full_name),
        branch_id = coalesce(p_branch_id, branch_id),
        role = case when accepted_at is null then v_role::public.app_role else role end
    where id = v_inv.id;

    if v_inv.accepted_at is not null then
      select id into v_existing_profile
      from public.profiles
      where company_id = v_company_id and lower(email) = v_email
      limit 1;
      if v_existing_profile is not null then
        update public.employees set profile_id = v_existing_profile where id = v_employee_id;
      end if;
    end if;
  end if;

  return v_employee_id;
end;
$$;

revoke all on function public.create_employee_with_invitation(text, text, text, text, text, uuid, uuid, text, uuid) from public, anon;
grant execute on function public.create_employee_with_invitation(text, text, text, text, text, uuid, uuid, text, uuid) to authenticated;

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
  v_employee_id uuid;
begin
  if v_uid is null then return false; end if;
  if exists (select 1 from public.profiles where id = v_uid) then return true; end if;

  select email into v_email from auth.users where id = v_uid and email_confirmed_at is not null;
  if v_email is null then return false; end if;

  select * into v_inv
  from public.company_invitations
  where lower(email) = lower(v_email) and accepted_at is null
  order by created_at desc
  limit 1
  for update;
  if v_inv.id is null then return false; end if;

  insert into public.profiles (id, company_id, branch_id, role, full_name, email, locale)
  values (v_uid, v_inv.company_id, v_inv.branch_id, v_inv.role, v_inv.full_name, lower(v_email), 'ar');

  if v_inv.employee_id is not null then
    update public.employees
    set profile_id = v_uid
    where id = v_inv.employee_id and company_id = v_inv.company_id and profile_id is null
    returning id into v_employee_id;
  end if;

  if v_employee_id is null then
    insert into public.employees (company_id, branch_id, profile_id, employee_code, full_name, job_title)
    values (
      v_inv.company_id, v_inv.branch_id, v_uid,
      'EMP-' || upper(substr(replace(v_uid::text, '-', ''), 1, 8)),
      v_inv.full_name,
      case v_inv.role::text when 'hr' then 'مسؤول موارد بشرية' when 'manager' then 'مدير' when 'accountant' then 'محاسب' else 'موظف' end
    );
  end if;

  update public.company_invitations set accepted_at = now() where id = v_inv.id;
  return true;
end;
$$;
revoke all on function public.claim_my_invitation() from public, anon;
grant execute on function public.claim_my_invitation() to authenticated;

-- Used only by the send-invite Edge Function (service role).
create or replace function public.admin_auth_user_status(p_email text)
returns table (user_id uuid, confirmed boolean, has_profile boolean)
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select u.id, u.email_confirmed_at is not null, exists (select 1 from public.profiles p where p.id = u.id)
  from auth.users u
  where lower(u.email) = lower(trim(p_email))
  limit 1;
$$;
revoke all on function public.admin_auth_user_status(text) from public, anon, authenticated;
grant execute on function public.admin_auth_user_status(text) to service_role;

create or replace function public.review_company_registration(p_request_id uuid, p_decision text, p_rejection_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req public.company_registration_requests;
  v_company_id uuid; v_branch_id uuid; v_plan_id uuid; v_inv_id uuid;
begin
  if not public.is_platform_owner() then raise exception 'Only platform owner can review company registrations.'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Invalid decision.'; end if;

  select * into v_req from public.company_registration_requests where id = p_request_id for update;
  if v_req.id is null or v_req.status <> 'pending' then raise exception 'Pending registration request not found.'; end if;

  if p_decision = 'rejected' then
    update public.company_registration_requests
    set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(),
        rejection_reason = nullif(trim(coalesce(p_rejection_reason, '')), '')
    where id = p_request_id;
    perform public.write_audit_log('company_registration_rejected', 'company_registration_requests', p_request_id::text, jsonb_build_object('company_name', v_req.company_name));
    return jsonb_build_object('ok', true, 'status', 'rejected');
  end if;

  insert into public.companies (name, code, phone, status, hr_notification_email)
  values (v_req.company_name, v_req.company_code || '-' || substr(gen_random_uuid()::text, 1, 4), v_req.phone, 'trial', v_req.admin_email)
  returning id into v_company_id;

  insert into public.branches (company_id, name, code, is_active)
  values (v_company_id, v_req.branch_name, 'MAIN', true)
  returning id into v_branch_id;

  select id into v_plan_id from public.subscription_plans where code = v_req.plan_code limit 1;
  if v_plan_id is null then
    select id into v_plan_id from public.subscription_plans where is_active = true order by sort_order asc limit 1;
  end if;
  if v_plan_id is not null then
    insert into public.company_subscriptions (company_id, plan_id, billing_cycle, status, ends_at)
    values (v_company_id, v_plan_id, 'monthly', 'trial', now() + interval '14 days');
  end if;

  insert into public.company_invitations (company_id, branch_id, email, full_name, role)
  values (v_company_id, v_branch_id, v_req.admin_email, v_req.admin_name, 'hr')
  returning id into v_inv_id;

  update public.company_registration_requests
  set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(), provisioned_company_id = v_company_id
  where id = p_request_id;

  perform public.write_audit_log('company_registration_approved', 'companies', v_company_id::text,
    jsonb_build_object('company_name', v_req.company_name, 'admin_email', v_req.admin_email), v_company_id);

  return jsonb_build_object('ok', true, 'status', 'approved', 'company_id', v_company_id, 'invitation_id', v_inv_id);
end;
$$;
revoke all on function public.review_company_registration(uuid, text, text) from public, anon;
grant execute on function public.review_company_registration(uuid, text, text) to authenticated;
