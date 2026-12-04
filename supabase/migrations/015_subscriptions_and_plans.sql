-- 015_subscriptions_and_plans.sql
-- SPACE HR: Commercial SaaS subscription plans, company subscriptions, payments, and employee limit enforcement.

create table if not exists public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name_ar text not null,
  name_en text not null,
  description_ar text null,
  description_en text null,
  monthly_price numeric(10, 2) not null default 0,
  annual_price numeric(10, 2) not null default 0,
  currency text not null default 'EGP',
  max_employees integer not null default 25,
  max_branches integer not null default 1,
  features jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.company_subscriptions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null unique references public.companies(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id) on delete restrict,
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'annual')),
  status text not null default 'trial' check (status in ('trial', 'active', 'expired', 'suspended')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null default (now() + interval '14 days'),
  max_employees_override integer null,
  auto_renew boolean not null default false,
  payment_provider text not null default 'manual' check (payment_provider in ('manual', 'stripe', 'paymob', 'fawry_pay')),
  external_subscription_id text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  subscription_id uuid not null references public.company_subscriptions(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id) on delete restrict,
  amount numeric(10, 2) not null,
  currency text not null default 'EGP',
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'annual')),
  status text not null default 'paid' check (status in ('pending', 'paid', 'failed', 'refunded')),
  payment_method text not null default 'bank_transfer',
  reference_code text null,
  paid_at timestamptz null default now(),
  recorded_by uuid null references auth.users(id) on delete set null,
  notes text null,
  created_at timestamptz not null default now()
);

-- Seed default commercial plans idempotently
insert into public.subscription_plans (code, name_ar, name_en, description_ar, description_en, monthly_price, annual_price, currency, max_employees, max_branches, features, sort_order)
values
  (
    'starter',
    'الباقة الأساسية',
    'Starter Plan',
    'مثالية للشركات الناشئة والفرق الصغيرة حتى 25 موظفًا',
    'Ideal for startups and small teams up to 25 employees',
    990,
    9900,
    'EGP',
    25,
    1,
    '["attendance", "leaves", "employees", "notifications"]'::jsonb,
    1
  ),
  (
    'business',
    'باقة الأعمال',
    'Business Plan',
    'للشركات النامية متعددة الفروع مع الرواتب والتقارير والمستندات',
    'For growing multi-branch companies with payroll, reports, and documents',
    2490,
    24900,
    'EGP',
    150,
    5,
    '["attendance", "geofencing", "leaves", "hr_requests", "payroll", "reports", "documents", "email_notifications"]'::jsonb,
    2
  ),
  (
    'enterprise',
    'الباقة المؤسسية',
    'Enterprise Plan',
    'حلول متكاملة غير محدودة للمؤسسات الكبرى',
    'Full enterprise suite for large multi-branch organizations',
    5900,
    59000,
    'EGP',
    1000,
    50,
    '["attendance", "geofencing", "leaves", "hr_requests", "payroll", "reports", "documents", "email_notifications", "audit_logs", "priority_support"]'::jsonb,
    3
  )
on conflict (code) do nothing;

-- Trigger: enforce max_employees limit on active employee creation
create or replace function public.check_company_employee_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max integer;
  v_count integer;
begin
  if new.is_active = false then
    return new;
  end if;

  select coalesce(cs.max_employees_override, sp.max_employees)
  into v_max
  from public.company_subscriptions cs
  join public.subscription_plans sp on sp.id = cs.plan_id
  where cs.company_id = new.company_id
    and cs.status in ('trial', 'active')
  limit 1;

  if v_max is not null then
    select count(*) into v_count
    from public.employees e
    where e.company_id = new.company_id
      and e.is_active = true
      and e.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);

    if v_count >= v_max then
      raise exception 'Employee limit (%) reached for your current subscription plan.', v_max;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_check_company_employee_limit on public.employees;
create trigger trg_check_company_employee_limit
before insert or update of is_active on public.employees
for each row execute function public.check_company_employee_limit();

-- Enable RLS
alter table public.subscription_plans enable row level security;
alter table public.company_subscriptions enable row level security;
alter table public.subscription_payments enable row level security;

-- Plans: everyone can read active plans (even anon on signup), only platform owner can manage
drop policy if exists subscription_plans_select_all on public.subscription_plans;
create policy subscription_plans_select_all on public.subscription_plans
for select to anon, authenticated
using (is_active = true or public.is_platform_owner());

drop policy if exists subscription_plans_manage_owner on public.subscription_plans;
create policy subscription_plans_manage_owner on public.subscription_plans
for all to authenticated
using (public.is_platform_owner())
with check (public.is_platform_owner());

-- Company subscriptions: company HR/Owner/Accountant can read own, platform owner can manage all
drop policy if exists company_subscriptions_select_scoped on public.company_subscriptions;
create policy company_subscriptions_select_scoped on public.company_subscriptions
for select to authenticated
using (
  public.is_platform_owner()
  or (company_id = public.current_company_id() and public.current_app_role()::text in ('owner', 'hr', 'accountant'))
);

drop policy if exists company_subscriptions_manage_owner on public.company_subscriptions;
create policy company_subscriptions_manage_owner on public.company_subscriptions
for all to authenticated
using (public.is_platform_owner())
with check (public.is_platform_owner());

-- Subscription payments: company HR/Accountant can read own, platform owner can manage all
drop policy if exists subscription_payments_select_scoped on public.subscription_payments;
create policy subscription_payments_select_scoped on public.subscription_payments
for select to authenticated
using (
  public.is_platform_owner()
  or (company_id = public.current_company_id() and public.current_app_role()::text in ('owner', 'hr', 'accountant'))
);

drop policy if exists subscription_payments_manage_owner on public.subscription_payments;
create policy subscription_payments_manage_owner on public.subscription_payments
for all to authenticated
using (public.is_platform_owner())
with check (public.is_platform_owner());

grant select on table public.subscription_plans to anon;
grant select, insert, update, delete on table
  public.subscription_plans,
  public.company_subscriptions,
  public.subscription_payments
to authenticated;
