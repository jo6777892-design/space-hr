-- 018_owner_setup_and_saas_rpcs.sql
-- SPACE HR: Protected first-time Owner setup, Company Registration & Approval workflow, and SaaS admin RPCs.

-- 1. Safe public check: returns whether initial platform Owner setup has been completed
create or replace function public.get_platform_setup_status()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'setup_completed',
    coalesce((select setup_completed from public.platform_settings where id = true), false)
    or exists (select 1 from public.profiles where role::text = 'owner')
  );
$$;

revoke all on function public.get_platform_setup_status() from public;
grant execute on function public.get_platform_setup_status() to anon, authenticated;

-- 2. One-time protected initial Owner setup (NO hardcoded passwords; caller must be signed in via Supabase Auth)
create or replace function public.complete_initial_owner_setup(
  p_company_name text,
  p_company_code text,
  p_full_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_company_id uuid;
  v_branch_id uuid;
  v_plan_id uuid;
  v_already_setup boolean;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  -- Lock singleton row to prevent race condition
  select setup_completed into v_already_setup
  from public.platform_settings
  where id = true
  for update;

  if coalesce(v_already_setup, false) or exists (select 1 from public.profiles where role::text = 'owner') then
    raise exception 'Platform owner setup has already been completed.';
  end if;

  select u.email into v_email from auth.users u where u.id = v_uid;
  if v_email is null then
    raise exception 'Authenticated user email not found.';
  end if;

  if length(trim(coalesce(p_company_name, ''))) < 2 or length(trim(coalesce(p_full_name, ''))) < 2 then
    raise exception 'Company name and full name are required.';
  end if;

  insert into public.companies (name, code, status, is_platform_owner_company, owner_profile_id)
  values (
    trim(p_company_name),
    upper(regexp_replace(trim(coalesce(p_company_code, 'SPACE')), '[^a-zA-Z0-9_-]', '', 'g')),
    'active',
    true,
    v_uid
  )
  returning id into v_company_id;

  insert into public.branches (company_id, name, code, is_active)
  values (v_company_id, 'HQ - Main Branch', 'HQ', true)
  returning id into v_branch_id;

  insert into public.profiles (id, company_id, branch_id, role, full_name, email, locale)
  values (v_uid, v_company_id, v_branch_id, 'owner', trim(p_full_name), v_email, 'ar');

  select id into v_plan_id from public.subscription_plans where code = 'enterprise' limit 1;
  if v_plan_id is not null then
    insert into public.company_subscriptions (company_id, plan_id, billing_cycle, status, ends_at)
    values (v_company_id, v_plan_id, 'annual', 'active', now() + interval '10 years');
  end if;

  update public.platform_settings
  set
    setup_completed = true,
    setup_completed_at = now(),
    setup_owner_id = v_uid,
    updated_at = now()
  where id = true;

  perform public.write_audit_log(
    'initial_owner_setup_completed',
    'platform_settings',
    v_company_id::text,
    jsonb_build_object('owner_email', v_email, 'company_name', trim(p_company_name)),
    v_company_id
  );

  return jsonb_build_object('ok', true, 'company_id', v_company_id, 'role', 'owner');
end;
$$;

revoke all on function public.complete_initial_owner_setup(text, text, text) from public, anon;
grant execute on function public.complete_initial_owner_setup(text, text, text) to authenticated;

-- 3. Public/Anon Company Registration Request submission
create or replace function public.submit_company_registration(
  p_company_name text,
  p_company_code text,
  p_admin_name text,
  p_admin_email text,
  p_phone text default null,
  p_branch_name text default 'Main Branch',
  p_plan_code text default 'starter',
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req_id uuid;
  v_allowed boolean;
begin
  select allow_company_registrations into v_allowed from public.platform_settings where id = true;
  if not coalesce(v_allowed, true) then
    raise exception 'New company registrations are currently closed.';
  end if;

  if length(trim(coalesce(p_company_name, ''))) < 2
     or length(trim(coalesce(p_admin_name, ''))) < 2
     or position('@' in coalesce(p_admin_email, '')) < 2 then
    raise exception 'Please provide valid company name, admin name, and email.';
  end if;

  insert into public.company_registration_requests (
    company_name, company_code, admin_name, admin_email, phone, branch_name, plan_code, notes
  )
  values (
    trim(p_company_name),
    upper(regexp_replace(trim(coalesce(p_company_code, 'COMP')), '[^a-zA-Z0-9_-]', '', 'g')),
    trim(p_admin_name),
    lower(trim(p_admin_email)),
    nullif(trim(coalesce(p_phone, '')), ''),
    coalesce(nullif(trim(coalesce(p_branch_name, '')), ''), 'Main Branch'),
    coalesce(nullif(trim(coalesce(p_plan_code, '')), ''), 'starter'),
    nullif(trim(coalesce(p_notes, '')), '')
  )
  returning id into v_req_id;

  return v_req_id;
end;
$$;

revoke all on function public.submit_company_registration(text, text, text, text, text, text, text, text) from public;
grant execute on function public.submit_company_registration(text, text, text, text, text, text, text, text) to anon, authenticated;

-- 4. Platform Owner: Review & Provision Company Registration Request
create or replace function public.review_company_registration(
  p_request_id uuid,
  p_decision text,
  p_rejection_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.company_registration_requests;
  v_company_id uuid;
  v_branch_id uuid;
  v_plan_id uuid;
begin
  if not public.is_platform_owner() then
    raise exception 'Only platform owner can review company registrations.';
  end if;

  if p_decision not in ('approved', 'rejected') then
    raise exception 'Invalid decision.';
  end if;

  select * into v_req
  from public.company_registration_requests
  where id = p_request_id
  for update;

  if v_req.id is null or v_req.status <> 'pending' then
    raise exception 'Pending registration request not found.';
  end if;

  if p_decision = 'rejected' then
    update public.company_registration_requests
    set
      status = 'rejected',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      rejection_reason = nullif(trim(coalesce(p_rejection_reason, '')), '')
    where id = p_request_id;

    perform public.write_audit_log('company_registration_rejected', 'company_registration_requests', p_request_id::text, jsonb_build_object('company_name', v_req.company_name));
    return jsonb_build_object('ok', true, 'status', 'rejected');
  end if;

  -- Provision Company + Default Branch + Subscription + HR Invitation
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
  values (v_company_id, v_branch_id, v_req.admin_email, v_req.admin_name, 'hr');

  update public.company_registration_requests
  set
    status = 'approved',
    reviewed_by = auth.uid(),
    reviewed_at = now(),
    provisioned_company_id = v_company_id
  where id = p_request_id;

  perform public.write_audit_log(
    'company_registration_approved',
    'companies',
    v_company_id::text,
    jsonb_build_object('company_name', v_req.company_name, 'admin_email', v_req.admin_email),
    v_company_id
  );

  return jsonb_build_object('ok', true, 'status', 'approved', 'company_id', v_company_id);
end;
$$;

revoke all on function public.review_company_registration(uuid, text, text) from public, anon;
grant execute on function public.review_company_registration(uuid, text, text) to authenticated;

-- 5. Platform Owner: Suspend or Activate a Company
create or replace function public.admin_set_company_status(
  p_company_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_platform_owner() then
    raise exception 'Only platform owner can change company status.';
  end if;

  if p_status not in ('active', 'trial', 'suspended') then
    raise exception 'Invalid company status.';
  end if;

  update public.companies
  set status = p_status, updated_at = now()
  where id = p_company_id and is_platform_owner_company = false;

  update public.company_subscriptions
  set status = case when p_status = 'suspended' then 'suspended' else p_status end, updated_at = now()
  where company_id = p_company_id;
end;
$$;

revoke all on function public.admin_set_company_status(uuid, text) from public, anon;
grant execute on function public.admin_set_company_status(uuid, text) to authenticated;
