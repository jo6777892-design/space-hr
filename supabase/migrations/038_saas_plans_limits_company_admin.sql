-- 038: official SPACE HR plans, plan limits (employees + branches) enforced on the server,
-- platform-owner tools to add companies, delete companies and change a company's plan.
-- Uses the existing subscription_plans / company_subscriptions tables (no second subscription system).

-- ---------------------------------------------------------------- schema
alter table public.subscription_plans add column if not exists is_custom_price boolean not null default false;
alter table public.subscription_plans alter column max_employees drop not null;
alter table public.subscription_plans alter column max_branches drop not null;
alter table public.company_subscriptions add column if not exists max_branches_override integer;

-- ---------------------------------------------------------------- the five official plans
-- Every plan has the same product features (they all exist today); plans differ by size, plus priority support.
with base as (select '["attendance","geofencing","leaves","advances","payroll","schedules","violations","sales_targets","inventory","reports","push_notifications"]'::jsonb f)
insert into public.subscription_plans (code, name_ar, name_en, description_ar, description_en, monthly_price, annual_price,
  currency, max_employees, max_branches, features, is_active, sort_order, is_custom_price)
select v.code, v.name_ar, v.name_en, v.dar, v.den, v.m, v.a, 'EGP', v.emp, v.br,
       case when v.prio then base.f || '["priority_support"]'::jsonb else base.f end, true, v.ord, v.custom
from base, (values
  ('starter',      'البداية',     'Starter',      'للمحلات والشركات الصغيرة',               'For small shops and teams',              499::numeric,  4990::numeric,  10,   1,   false, 1, false),
  ('growth',       'النمو',       'Growth',       'لشركة بتكبر وعندها أكتر من فرع',          'For growing companies with a few branches', 999,         9990,           25,   3,   false, 2, false),
  ('business',     'الأعمال',     'Business',     'لسلاسل المحلات والمطاعم',                 'For chains of shops and restaurants',     1999,         19990,          60,   5,   false, 3, false),
  ('professional', 'الاحترافية',  'Professional', 'للشركات الكبيرة مع أولوية في الدعم الفني', 'For large companies, with priority support', 3999,       39990,          150,  15,  true,  4, false),
  ('enterprise',   'المؤسسات',    'Enterprise',   'للمؤسسات ذات المتطلبات الخاصة — السعر والحدود حسب الاتفاق', 'For large organisations — price and limits by agreement', 0, 0, null, null, true, 5, true)
) as v(code, name_ar, name_en, dar, den, m, a, emp, br, prio, ord, custom)
on conflict (code) do update set
  name_ar = excluded.name_ar, name_en = excluded.name_en,
  description_ar = excluded.description_ar, description_en = excluded.description_en,
  monthly_price = excluded.monthly_price, annual_price = excluded.annual_price, currency = 'EGP',
  max_employees = excluded.max_employees, max_branches = excluded.max_branches,
  features = excluded.features, is_active = true, sort_order = excluded.sort_order,
  is_custom_price = excluded.is_custom_price, updated_at = now();

-- ---------------------------------------------------------------- limits
-- null = no limit (Enterprise without an agreed override, or no current subscription).
create or replace function public.company_plan_limits(p_company uuid)
returns table (max_employees int, max_branches int)
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(cs.max_employees_override, sp.max_employees),
         coalesce(cs.max_branches_override, sp.max_branches)
    from public.company_subscriptions cs
    join public.subscription_plans sp on sp.id = cs.plan_id
    join public.companies c on c.id = cs.company_id
   where cs.company_id = p_company and cs.status in ('trial', 'active')
     and not coalesce(c.is_platform_owner_company, false)
   order by cs.updated_at desc
   limit 1;
$$;
revoke all on function public.company_plan_limits(uuid) from public, anon, authenticated;

create or replace function public.check_company_employee_limit()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_max integer; v_count integer;
begin
  if new.is_active = false then return new; end if;
  -- an update that keeps an already-active employee active does not add a seat
  if tg_op = 'UPDATE' and old.is_active and old.company_id = new.company_id then return new; end if;
  select l.max_employees into v_max from public.company_plan_limits(new.company_id) l;
  if v_max is not null then
    select count(*) into v_count from public.employees e
     where e.company_id = new.company_id and e.is_active = true and e.id <> new.id;
    if v_count >= v_max then
      raise exception 'Employee limit (%) reached for your current subscription plan.', v_max;
    end if;
  end if;
  return new;
end $$;

create or replace function public.check_company_branch_limit()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_max integer; v_count integer;
begin
  if new.is_active = false then return new; end if;
  if tg_op = 'UPDATE' and coalesce(old.is_active, true) and old.company_id = new.company_id then return new; end if;
  select l.max_branches into v_max from public.company_plan_limits(new.company_id) l;
  if v_max is not null then
    select count(*) into v_count from public.branches b
     where b.company_id = new.company_id and coalesce(b.is_active, true) and b.id <> new.id;
    if v_count >= v_max then
      raise exception 'Branch limit (%) reached for your current subscription plan.', v_max;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.check_company_branch_limit() from public, anon, authenticated;

drop trigger if exists trg_check_company_branch_limit on public.branches;
create trigger trg_check_company_branch_limit
before insert or update of is_active, company_id on public.branches
for each row execute function public.check_company_branch_limit();

-- Plan, price and usage for the signed-in company (subscription page).
create or replace function public.company_subscription_overview()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id(); v_sub record; v_lim record;
begin
  if v_company is null then return null; end if;
  select cs.*, sp.code, sp.name_ar, sp.name_en, sp.monthly_price, sp.annual_price, sp.is_custom_price, sp.features
    into v_sub
    from public.company_subscriptions cs join public.subscription_plans sp on sp.id = cs.plan_id
   where cs.company_id = v_company order by cs.updated_at desc limit 1;
  select * into v_lim from public.company_plan_limits(v_company);
  return jsonb_build_object(
    'plan_id', v_sub.plan_id, 'plan_code', v_sub.code, 'name_ar', v_sub.name_ar, 'name_en', v_sub.name_en,
    'status', v_sub.status, 'billing_cycle', v_sub.billing_cycle, 'starts_at', v_sub.starts_at, 'ends_at', v_sub.ends_at,
    'price', case when v_sub.billing_cycle = 'annual' then v_sub.annual_price else v_sub.monthly_price end,
    'is_custom_price', coalesce(v_sub.is_custom_price, false), 'features', coalesce(v_sub.features, '[]'::jsonb),
    'max_employees', v_lim.max_employees, 'max_branches', v_lim.max_branches,
    'employees', (select count(*) from public.employees where company_id = v_company and is_active),
    'branches', (select count(*) from public.branches where company_id = v_company and coalesce(is_active, true)));
end $$;
revoke all on function public.company_subscription_overview() from public, anon;
grant execute on function public.company_subscription_overview() to authenticated;

-- ---------------------------------------------------------------- platform owner: change a company's plan
create or replace function public.admin_set_company_plan(
  p_company uuid, p_plan_code text, p_billing_cycle text default 'monthly', p_status text default null,
  p_ends_at timestamptz default null, p_max_employees int default null, p_max_branches int default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_plan uuid; v_status text;
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can change plans.'; end if;
  if p_billing_cycle not in ('monthly', 'annual') then raise exception 'Invalid billing cycle.'; end if;
  if p_status is not null and p_status not in ('trial', 'active', 'suspended', 'expired') then
    raise exception 'Invalid subscription status.';
  end if;
  select id into v_plan from public.subscription_plans where code = p_plan_code;
  if v_plan is null then raise exception 'Plan not found.'; end if;
  if exists (select 1 from public.companies where id = p_company and is_platform_owner_company) then
    raise exception 'The platform company has no plan.';
  end if;

  if exists (select 1 from public.company_subscriptions where company_id = p_company) then
    update public.company_subscriptions set
      plan_id = v_plan, billing_cycle = p_billing_cycle,
      status = coalesce(p_status, status),
      ends_at = coalesce(p_ends_at, ends_at),
      max_employees_override = case when p_max_employees is not null and p_max_employees > 0 then p_max_employees end,
      max_branches_override = case when p_max_branches is not null and p_max_branches > 0 then p_max_branches end,
      updated_at = now()
    where company_id = p_company;
  else
    insert into public.company_subscriptions (company_id, plan_id, billing_cycle, status, ends_at, max_employees_override, max_branches_override)
    values (p_company, v_plan, p_billing_cycle, coalesce(p_status, 'active'),
            coalesce(p_ends_at, now() + case when p_billing_cycle = 'annual' then interval '1 year' else interval '1 month' end),
            nullif(p_max_employees, 0), nullif(p_max_branches, 0));
  end if;

  select status into v_status from public.company_subscriptions where company_id = p_company;
  if v_status in ('trial', 'active', 'suspended') then
    update public.companies set status = v_status, updated_at = now() where id = p_company;
  end if;
  perform public.write_audit_log('company_plan_changed', 'company_subscriptions', p_company::text,
    jsonb_build_object('plan', p_plan_code, 'cycle', p_billing_cycle, 'status', v_status), p_company);
end $$;
revoke all on function public.admin_set_company_plan(uuid, text, text, text, timestamptz, int, int) from public, anon;
grant execute on function public.admin_set_company_plan(uuid, text, text, text, timestamptz, int, int) to authenticated;

-- ---------------------------------------------------------------- platform owner: add a company
-- Same provisioning as an approved registration request: company, main branch, 14-day trial, owner invitation.
create or replace function public.admin_create_company(
  p_name text, p_admin_name text, p_admin_email text, p_phone text default null,
  p_branch_name text default null, p_plan_code text default 'starter', p_billing_cycle text default 'monthly',
  p_trial boolean default true)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid; v_branch uuid; v_plan uuid; v_inv uuid; v_code text; v_email text := lower(trim(coalesce(p_admin_email, '')));
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can add companies.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Enter the company name.'; end if;
  if coalesce(trim(p_admin_name), '') = '' then raise exception 'Enter the company owner name.'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid owner email.'; end if;
  if exists (select 1 from public.profiles where lower(email) = v_email) then
    raise exception 'This email already has an account.';
  end if;
  if p_billing_cycle not in ('monthly', 'annual') then raise exception 'Invalid billing cycle.'; end if;
  select id into v_plan from public.subscription_plans where code = p_plan_code and is_active;
  if v_plan is null then raise exception 'Plan not found.'; end if;

  v_code := upper(left(regexp_replace(coalesce(nullif(trim(p_name), ''), 'CO'), '[^A-Za-z0-9]', '', 'g'), 6));
  if v_code = '' then v_code := 'CO'; end if;
  v_code := v_code || '-' || substr(gen_random_uuid()::text, 1, 4);

  insert into public.companies (name, code, phone, status, hr_notification_email)
  values (trim(p_name), v_code, nullif(trim(coalesce(p_phone, '')), ''), case when p_trial then 'trial' else 'active' end, v_email)
  returning id into v_company;
  insert into public.branches (company_id, name, code, is_active)
  values (v_company, coalesce(nullif(trim(coalesce(p_branch_name, '')), ''), 'الفرع الرئيسي'), 'MAIN', true)
  returning id into v_branch;
  insert into public.company_subscriptions (company_id, plan_id, billing_cycle, status, ends_at)
  values (v_company, v_plan, p_billing_cycle, case when p_trial then 'trial' else 'active' end,
          now() + case when p_trial then interval '14 days' when p_billing_cycle = 'annual' then interval '1 year' else interval '1 month' end);
  insert into public.company_invitations (company_id, branch_id, email, full_name, role)
  values (v_company, v_branch, v_email, trim(p_admin_name), 'hr') returning id into v_inv;

  perform public.write_audit_log('company_created_by_owner', 'companies', v_company::text,
    jsonb_build_object('company_name', trim(p_name), 'plan', p_plan_code), v_company);
  return jsonb_build_object('company_id', v_company, 'invitation_id', v_inv);
end $$;
revoke all on function public.admin_create_company(text, text, text, text, text, text, text, boolean) from public, anon;
grant execute on function public.admin_create_company(text, text, text, text, text, text, text, boolean) to authenticated;

-- ---------------------------------------------------------------- platform owner: delete a company
-- Permanent. The caller must type the company name exactly. Removes the company's user accounts too.
create or replace function public.admin_delete_company(p_company uuid, p_confirm_name text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_name text; v_platform boolean; v_users uuid[]; v_emp int;
begin
  if not public.is_platform_owner() then raise exception 'Only the platform owner can delete companies.'; end if;
  select name, coalesce(is_platform_owner_company, false) into v_name, v_platform from public.companies where id = p_company;
  if v_name is null then raise exception 'Company not found.'; end if;
  if v_platform then raise exception 'The platform company cannot be deleted.'; end if;
  if trim(coalesce(p_confirm_name, '')) <> trim(v_name) then raise exception 'The typed name does not match the company name.'; end if;

  select coalesce(array_agg(id), '{}') into v_users from public.profiles where company_id = p_company and id <> auth.uid();
  select count(*) into v_emp from public.employees where company_id = p_company;

  perform public.write_audit_log('company_deleted', 'companies', p_company::text,
    jsonb_build_object('company_name', v_name, 'users', coalesce(array_length(v_users, 1), 0), 'employees', v_emp), null);

  delete from auth.users where id = any(v_users);          -- profiles go with them (cascade)
  delete from public.profiles where company_id = p_company;  -- any profile without an auth user
  delete from public.companies where id = p_company;         -- everything else cascades
  return jsonb_build_object('deleted', v_name, 'users', coalesce(array_length(v_users, 1), 0), 'employees', v_emp);
end $$;
revoke all on function public.admin_delete_company(uuid, text) from public, anon;
grant execute on function public.admin_delete_company(uuid, text) to authenticated;
