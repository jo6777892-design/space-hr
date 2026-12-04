-- 031: cashier role wiring, branch logos, branch sales targets, monthly target bonus, salary advances
-- (030 added the 'cashier' value to app_role.)

-- ---------------------------------------------------------------- cashier role wiring
alter table public.company_invitations drop constraint if exists company_invitations_role_check;
alter table public.company_invitations add constraint company_invitations_role_check
  check (role = any (array['employee'::public.app_role, 'manager'::public.app_role, 'accountant'::public.app_role,
                           'hr'::public.app_role, 'cashier'::public.app_role]));

do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.create_employee_with_invitation'::regproc);
  if position('''cashier''' in v_def) = 0 then
    execute replace(v_def, $q$v_role not in ('employee', 'manager', 'accountant')$q$,
                           $q$v_role not in ('employee', 'manager', 'accountant', 'cashier')$q$);
  end if;
  v_def := pg_get_functiondef('public.claim_my_invitation'::regproc);
  if position('''cashier''' in v_def) = 0 then
    execute replace(v_def, $q$when 'accountant' then 'محاسب'$q$, $q$when 'accountant' then 'محاسب' when 'cashier' then 'كاشير'$q$);
  end if;
  v_def := pg_get_functiondef('public.submit_schedule_change'::regproc);
  if position('''cashier''' in v_def) = 0 then
    execute replace(v_def, $q$('hr', 'manager', 'employee', 'owner')$q$, $q$('hr', 'manager', 'employee', 'cashier', 'owner')$q$);
  end if;
end $$;

drop policy if exists profiles_update_self_or_hr on public.profiles;
create policy profiles_update_self_or_hr on public.profiles
  for update to authenticated
  using ((id = (select auth.uid()))
         or ((company_id = (select public.current_company_id())) and ((select public.current_app_role()) = 'hr') and (id <> (select auth.uid()))))
  with check ((company_id = (select public.current_company_id()))
              and ((id = (select auth.uid()))
                   or (((select public.current_app_role()) = 'hr')
                       and (role = any (array['employee'::public.app_role, 'manager'::public.app_role, 'accountant'::public.app_role, 'cashier'::public.app_role])))));

-- ---------------------------------------------------------------- branch logo
alter table public.branches add column if not exists logo_path text;
alter table public.branches drop constraint if exists branches_logo_path_scope;
alter table public.branches add constraint branches_logo_path_scope
  check (logo_path is null or logo_path like (company_id::text || '/branches/%'));
grant update (logo_path) on public.branches to authenticated;  -- row access: branches_manage_hr_owner (HR)

-- ---------------------------------------------------------------- helpers
create or replace function public.can_manage_branch(p_branch uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.branches b
    where b.id = p_branch and b.company_id = public.current_company_id()
      and (public.current_app_role() in ('hr', 'accountant')
           or (public.current_app_role() = 'manager'
               and (public.current_branch_id() is null or public.current_branch_id() = b.id)))
  );
$$;
revoke all on function public.can_manage_branch(uuid) from public, anon;
grant execute on function public.can_manage_branch(uuid) to authenticated;

create or replace function public.can_view_branch_sales(p_branch uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.can_manage_branch(p_branch)
    or (public.current_app_role() = 'cashier' and public.current_branch_id() = p_branch
        and exists (select 1 from public.branches b where b.id = p_branch and b.company_id = public.current_company_id()));
$$;
revoke all on function public.can_view_branch_sales(uuid) from public, anon;
grant execute on function public.can_view_branch_sales(uuid) to authenticated;

-- ---------------------------------------------------------------- sales targets & daily sales
create table if not exists public.branch_sales_targets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  period_year integer not null check (period_year between 2000 and 2100),
  period_month integer not null check (period_month between 1 and 12),
  target_amount numeric(14,2) not null check (target_amount > 0),
  set_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (branch_id, period_year, period_month)
);

create table if not exists public.branch_sales_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  sale_date date not null,
  amount numeric(14,2) not null check (amount >= 0),
  notes text check (notes is null or char_length(notes) <= 300),
  entered_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (branch_id, sale_date)
);
create index if not exists branch_sales_entries_branch_date_idx on public.branch_sales_entries (branch_id, sale_date desc);

alter table public.branch_sales_targets enable row level security;
alter table public.branch_sales_entries enable row level security;
drop policy if exists branch_sales_targets_select on public.branch_sales_targets;
create policy branch_sales_targets_select on public.branch_sales_targets
  for select to authenticated using (company_id = public.current_company_id() and public.can_view_branch_sales(branch_id));
drop policy if exists branch_sales_entries_select on public.branch_sales_entries;
create policy branch_sales_entries_select on public.branch_sales_entries
  for select to authenticated using (company_id = public.current_company_id() and public.can_view_branch_sales(branch_id));
revoke all on public.branch_sales_targets, public.branch_sales_entries from anon, authenticated;
grant select on public.branch_sales_targets, public.branch_sales_entries to authenticated;

-- people who follow a branch's sales: cashiers + managers of the branch, HR, accountants
create or replace function public.branch_sales_audience(p_branch uuid)
returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct p.id), '{}')
  from public.profiles p
  join public.branches b on b.id = p_branch and b.company_id = p.company_id
  left join public.employees e on e.profile_id = p.id
  where p.role in ('hr', 'accountant')
     or (p.role in ('manager', 'cashier')
         and (coalesce(e.branch_id, p.branch_id) = p_branch or (p.role = 'manager' and coalesce(e.branch_id, p.branch_id) is null)));
$$;
revoke all on function public.branch_sales_audience(uuid) from public, anon, authenticated;

create or replace function public.branch_month_sales(p_branch uuid, p_year integer, p_month integer)
returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(amount), 0) from public.branch_sales_entries
  where branch_id = p_branch and sale_date >= make_date(p_year, p_month, 1)
    and sale_date < (make_date(p_year, p_month, 1) + interval '1 month')::date;
$$;
revoke all on function public.branch_month_sales(uuid, integer, integer) from public, anon, authenticated;

create or replace function public.set_branch_target(p_branch uuid, p_year integer, p_month integer, p_amount numeric)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id(); v_name text;
begin
  if not public.can_manage_branch(p_branch) then raise exception 'Not allowed.'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000000 then raise exception 'Invalid target amount.'; end if;
  insert into public.branch_sales_targets (company_id, branch_id, period_year, period_month, target_amount, set_by)
  values (v_company, p_branch, p_year, p_month, round(p_amount, 2), auth.uid())
  on conflict (branch_id, period_year, period_month) do update
    set target_amount = excluded.target_amount, set_by = excluded.set_by, updated_at = now();
  select name into v_name from public.branches where id = p_branch;
  perform public.notify_profiles(v_company,
    array(select x from unnest(public.branch_sales_audience(p_branch)) x where x <> auth.uid()),
    'تارجت المبيعات: ' || v_name,
    'تم تحديد تارجت شهر ' || p_month || '/' || p_year || ': ' || to_char(round(p_amount, 2), 'FM999,999,999,990.00') || ' ج.م');
end $$;
revoke all on function public.set_branch_target(uuid, integer, integer, numeric) from public, anon;
grant execute on function public.set_branch_target(uuid, integer, integer, numeric) to authenticated;

create or replace function public.record_branch_sales(p_branch uuid, p_date date, p_amount numeric, p_notes text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_company uuid := public.current_company_id(); v_tz text; v_today date;
  v_target numeric; v_before numeric; v_after numeric; v_name text;
begin
  select coalesce(timezone, 'Africa/Cairo') into v_tz from public.companies where id = v_company;
  v_today := (now() at time zone v_tz)::date;
  if p_date is null or p_date > v_today then raise exception 'Sales date cannot be in the future.'; end if;
  if public.can_manage_branch(p_branch) then
    null;
  elsif public.current_app_role() = 'cashier' and public.current_branch_id() = p_branch then
    if p_date < v_today - 2 then raise exception 'Cashiers can record sales for the last 3 days only; ask the manager to correct older days.'; end if;
  else
    raise exception 'Not allowed.';
  end if;
  if p_amount is null or p_amount < 0 or p_amount > 1000000000 then raise exception 'Invalid amount.'; end if;

  v_before := public.branch_month_sales(p_branch, extract(year from p_date)::integer, extract(month from p_date)::integer);
  insert into public.branch_sales_entries (company_id, branch_id, sale_date, amount, notes, entered_by, updated_by)
  values (v_company, p_branch, p_date, round(p_amount, 2), nullif(trim(coalesce(p_notes, '')), ''), auth.uid(), auth.uid())
  on conflict (branch_id, sale_date) do update
    set amount = excluded.amount, notes = excluded.notes, updated_by = auth.uid(), updated_at = now();
  v_after := public.branch_month_sales(p_branch, extract(year from p_date)::integer, extract(month from p_date)::integer);

  select target_amount into v_target from public.branch_sales_targets
  where branch_id = p_branch and period_year = extract(year from p_date) and period_month = extract(month from p_date);
  if v_target is not null and v_before < v_target and v_after >= v_target then
    select name into v_name from public.branches where id = p_branch;
    perform public.notify_profiles(v_company, public.branch_sales_audience(p_branch),
      'تم تحقيق التارجت: ' || v_name,
      'مبيعات الشهر وصلت ' || to_char(v_after, 'FM999,999,999,990.00') || ' من تارجت ' || to_char(v_target, 'FM999,999,999,990.00') || ' ج.م');
  end if;
end $$;
revoke all on function public.record_branch_sales(uuid, date, numeric, text) from public, anon;
grant execute on function public.record_branch_sales(uuid, date, numeric, text) to authenticated;

-- ---------------------------------------------------------------- bonus components & scores
alter table public.employee_compensation
  add column if not exists monthly_bonus numeric(12,2) not null default 0 check (monthly_bonus >= 0);

create table if not exists public.bonus_components (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 2 and 120),
  kind text not null check (kind in ('attendance', 'target', 'manager')),
  weight numeric(5,2) not null check (weight >= 0 and weight <= 100),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists bonus_components_company_idx on public.bonus_components (company_id, sort_order);

create table if not exists public.bonus_scores (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  component_id uuid not null references public.bonus_components(id) on delete cascade,
  period_year integer not null check (period_year between 2000 and 2100),
  period_month integer not null check (period_month between 1 and 12),
  score numeric(5,2) not null check (score between 0 and 100),
  notes text check (notes is null or char_length(notes) <= 300),
  scored_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (employee_id, component_id, period_year, period_month)
);

alter table public.bonus_components enable row level security;
alter table public.bonus_scores enable row level security;
drop policy if exists bonus_components_select on public.bonus_components;
create policy bonus_components_select on public.bonus_components
  for select to authenticated using (company_id = public.current_company_id());
drop policy if exists bonus_scores_select on public.bonus_scores;
create policy bonus_scores_select on public.bonus_scores
  for select to authenticated using (
    company_id = public.current_company_id()
    and (public.current_app_role() in ('hr', 'accountant')
         or employee_id = public.current_employee_id()
         or (public.current_app_role() = 'manager'
             and exists (select 1 from public.employees e where e.id = bonus_scores.employee_id
                         and (public.current_branch_id() is null or e.branch_id is null or e.branch_id = public.current_branch_id()))))
  );
revoke all on public.bonus_components, public.bonus_scores from anon, authenticated;
grant select on public.bonus_components, public.bonus_scores to authenticated;

create or replace function public.ensure_bonus_components(p_company uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.bonus_components where company_id = p_company) then
    insert into public.bonus_components (company_id, name, kind, weight, sort_order) values
      (p_company, 'الحضور والانصراف', 'attendance', 30, 1),
      (p_company, 'تحقيق التارجت', 'target', 30, 2),
      (p_company, 'النظافة الشخصية', 'manager', 15, 3),
      (p_company, 'حسن مقابلة العملاء وحسن السلوك مع الموظفين', 'manager', 25, 4);
  end if;
end $$;
revoke all on function public.ensure_bonus_components(uuid) from public, anon, authenticated;
select public.ensure_bonus_components(id) from public.companies;

create or replace function public.trg_company_bonus_defaults()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.ensure_bonus_components(new.id);
  return null;
end $$;
revoke all on function public.trg_company_bonus_defaults() from public, anon, authenticated;
drop trigger if exists trg_companies_bonus_defaults on public.companies;
create trigger trg_companies_bonus_defaults after insert on public.companies
for each row execute function public.trg_company_bonus_defaults();

-- replace the company's component list (HR / manager). p_items: [{id?, name, kind, weight}]
create or replace function public.save_bonus_components(p_items jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_company uuid := public.current_company_id(); v_item jsonb; v_sum numeric := 0; v_keep uuid[] := '{}'; v_id uuid; v_order integer := 0;
begin
  if v_company is null or public.current_app_role() not in ('hr', 'manager') then raise exception 'Not allowed.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 20 then
    raise exception 'Provide between 1 and 20 items.';
  end if;
  select coalesce(sum((x->>'weight')::numeric), 0) into v_sum from jsonb_array_elements(p_items) x;
  if v_sum <> 100 then raise exception 'The percentages must add up to 100 (now %).', v_sum; end if;
  if (select count(*) from jsonb_array_elements(p_items) x where x->>'kind' = 'attendance') > 1
     or (select count(*) from jsonb_array_elements(p_items) x where x->>'kind' = 'target') > 1 then
    raise exception 'Only one attendance item and one target item are allowed.';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_order := v_order + 1;
    if coalesce(v_item->>'kind', '') not in ('attendance', 'target', 'manager') then raise exception 'Invalid item type.'; end if;
    v_id := nullif(v_item->>'id', '')::uuid;
    if v_id is not null and exists (select 1 from public.bonus_components where id = v_id and company_id = v_company) then
      update public.bonus_components
      set name = trim(v_item->>'name'), kind = v_item->>'kind', weight = (v_item->>'weight')::numeric,
          sort_order = v_order, is_active = true
      where id = v_id;
    else
      insert into public.bonus_components (company_id, name, kind, weight, sort_order)
      values (v_company, trim(v_item->>'name'), v_item->>'kind', (v_item->>'weight')::numeric, v_order)
      returning id into v_id;
    end if;
    v_keep := v_keep || v_id;
  end loop;
  -- removed items are deactivated (old scores stay for history)
  update public.bonus_components set is_active = false where company_id = v_company and not (id = any (v_keep));
end $$;
revoke all on function public.save_bonus_components(jsonb) from public, anon;
grant execute on function public.save_bonus_components(jsonb) to authenticated;

create or replace function public.set_bonus_score(p_employee uuid, p_component uuid, p_year integer, p_month integer, p_score numeric, p_notes text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id(); v_branch uuid; v_kind text; v_run_status text;
begin
  select branch_id into v_branch from public.employees where id = p_employee and company_id = v_company;
  if not found then raise exception 'Employee not found.'; end if;
  if p_employee = public.current_employee_id() then raise exception 'You cannot score yourself.'; end if;
  if not (public.current_app_role() = 'hr'
          or (public.current_app_role() = 'manager'
              and (public.current_branch_id() is null or v_branch is null or v_branch = public.current_branch_id()))) then
    raise exception 'Not allowed.';
  end if;
  select kind into v_kind from public.bonus_components where id = p_component and company_id = v_company and is_active;
  if v_kind is null then raise exception 'Bonus item not found.'; end if;
  if v_kind <> 'manager' then raise exception 'Attendance and target items are calculated automatically.'; end if;
  if p_score is null or p_score < 0 or p_score > 100 then raise exception 'Score must be between 0 and 100.'; end if;
  select status::text into v_run_status from public.payroll_runs where company_id = v_company and period_year = p_year and period_month = p_month;
  if v_run_status in ('approved', 'paid') then raise exception 'Payroll for this month is already approved.'; end if;

  insert into public.bonus_scores (company_id, employee_id, component_id, period_year, period_month, score, notes, scored_by)
  values (v_company, p_employee, p_component, p_year, p_month, round(p_score, 2), nullif(trim(coalesce(p_notes, '')), ''), auth.uid())
  on conflict (employee_id, component_id, period_year, period_month) do update
    set score = excluded.score, notes = excluded.notes, scored_by = excluded.scored_by, updated_at = now();
end $$;
revoke all on function public.set_bonus_score(uuid, uuid, integer, integer, numeric, text) from public, anon;
grant execute on function public.set_bonus_score(uuid, uuid, integer, integer, numeric, text) to authenticated;

-- internal: bonus parts for one employee-month
--   attendance score = 100 - 10 per warning - 20 per late/punch deduction - 50 per absence (min 0)
--   target score     = branch sales / branch target (max 100); 0 when no target was set
--   manager items    = the manager's score (0 when not scored yet)
create or replace function public.employee_bonus_parts(p_employee uuid, p_year integer, p_month integer)
returns table (component_id uuid, name text, kind text, weight numeric, score numeric, amount numeric, scored boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_company uuid; v_branch uuid; v_bonus numeric; v_first date; v_last date;
  v_att numeric; v_target numeric; v_sales numeric; v_target_score numeric; c record; v_score numeric; v_scored boolean;
begin
  select e.company_id, e.branch_id, coalesce(ec.monthly_bonus, 0) into v_company, v_branch, v_bonus
  from public.employees e left join public.employee_compensation ec on ec.employee_id = e.id
  where e.id = p_employee;
  if v_company is null then return; end if;
  v_first := make_date(p_year, p_month, 1);
  v_last := (v_first + interval '1 month' - interval '1 day')::date;

  select greatest(0, 100
           - 10 * count(*) filter (where av.action = 'warning')
           - 20 * count(*) filter (where av.action = 'deduction' and av.violation_type <> 'absence')
           - 50 * count(*) filter (where av.violation_type = 'absence'))
    into v_att
  from public.attendance_violations av
  where av.employee_id = p_employee and av.status = 'active' and av.work_date between v_first and v_last;

  v_target_score := 0;
  if v_branch is not null then
    select target_amount into v_target from public.branch_sales_targets
    where branch_id = v_branch and period_year = p_year and period_month = p_month;
    if v_target is not null and v_target > 0 then
      v_sales := public.branch_month_sales(v_branch, p_year, p_month);
      v_target_score := least(100, round(v_sales / v_target * 100, 2));
    end if;
  end if;

  for c in select bc.id, bc.name, bc.kind, bc.weight from public.bonus_components bc
           where bc.company_id = v_company and bc.is_active order by bc.sort_order loop
    v_scored := true;
    if c.kind = 'attendance' then v_score := v_att;
    elsif c.kind = 'target' then v_score := v_target_score; v_scored := v_target is not null;
    else
      select bs.score into v_score from public.bonus_scores bs
      where bs.employee_id = p_employee and bs.component_id = c.id and bs.period_year = p_year and bs.period_month = p_month;
      v_scored := v_score is not null;
      v_score := coalesce(v_score, 0);
    end if;
    component_id := c.id; name := c.name; kind := c.kind; weight := c.weight; score := v_score; scored := v_scored;
    amount := round(v_bonus * c.weight / 100 * v_score / 100, 2);
    return next;
  end loop;
end $$;
revoke all on function public.employee_bonus_parts(uuid, integer, integer) from public, anon, authenticated;

-- client-facing breakdown: HR/accountant any employee, manager their branch (no amounts), others themselves
create or replace function public.get_bonus_breakdown(p_year integer, p_month integer, p_employee uuid default null)
returns table (employee_id uuid, full_name text, monthly_bonus numeric, component_id uuid, name text, kind text,
               weight numeric, score numeric, amount numeric, scored boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_role public.app_role := public.current_app_role(); v_company uuid := public.current_company_id(); e record; p record; v_show boolean;
begin
  if v_company is null then raise exception 'Not allowed.'; end if;
  v_show := v_role in ('hr', 'accountant');
  for e in
    select em.id, em.full_name, em.branch_id, coalesce(ec.monthly_bonus, 0) as bonus
    from public.employees em left join public.employee_compensation ec on ec.employee_id = em.id
    where em.company_id = v_company and em.is_active
      and (p_employee is null or em.id = p_employee)
      and (v_role in ('hr', 'accountant')
           or (v_role = 'manager' and (public.current_branch_id() is null or em.branch_id is null or em.branch_id = public.current_branch_id()))
           or em.id = public.current_employee_id())
    order by em.full_name
  loop
    for p in select * from public.employee_bonus_parts(e.id, p_year, p_month) loop
      employee_id := e.id; full_name := e.full_name;
      monthly_bonus := case when v_show or e.id = public.current_employee_id() then e.bonus end;
      component_id := p.component_id; name := p.name; kind := p.kind; weight := p.weight; score := p.score; scored := p.scored;
      amount := case when v_show or e.id = public.current_employee_id() then p.amount end;
      return next;
    end loop;
  end loop;
end $$;
revoke all on function public.get_bonus_breakdown(integer, integer, uuid) from public, anon;
grant execute on function public.get_bonus_breakdown(integer, integer, uuid) to authenticated;

-- salary + monthly bonus amount (HR / accountant)
drop function if exists public.set_employee_salary(uuid, numeric, text);
create or replace function public.set_employee_salary(p_employee uuid, p_base_salary numeric, p_currency text default 'EGP', p_monthly_bonus numeric default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id();
begin
  if v_company is null or public.current_app_role() not in ('hr', 'accountant') then raise exception 'Not allowed.'; end if;
  if p_base_salary is null or p_base_salary < 0 or p_base_salary > 100000000 then raise exception 'Invalid salary.'; end if;
  if p_monthly_bonus is not null and (p_monthly_bonus < 0 or p_monthly_bonus > 100000000) then raise exception 'Invalid bonus.'; end if;
  if not exists (select 1 from public.employees where id = p_employee and company_id = v_company) then
    raise exception 'Employee not found.';
  end if;
  insert into public.employee_compensation (company_id, employee_id, base_salary, currency, effective_date, updated_at, monthly_bonus)
  values (v_company, p_employee, round(p_base_salary, 2), upper(coalesce(nullif(trim(p_currency), ''), 'EGP')), current_date, now(),
          round(coalesce(p_monthly_bonus, 0), 2))
  on conflict (employee_id) do update
    set base_salary = excluded.base_salary, currency = excluded.currency, updated_at = now(),
        monthly_bonus = case when p_monthly_bonus is null then public.employee_compensation.monthly_bonus else excluded.monthly_bonus end;
end $$;
revoke all on function public.set_employee_salary(uuid, numeric, text, numeric) from public, anon;
grant execute on function public.set_employee_salary(uuid, numeric, text, numeric) to authenticated;

-- ---------------------------------------------------------------- salary advances (manager must answer within 2 days)
create table if not exists public.salary_advances (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  reason text check (reason is null or char_length(reason) <= 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'expired', 'cancelled')),
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 days',
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_notes text check (review_notes is null or char_length(review_notes) <= 500),
  deduct_year integer,
  deduct_month integer check (deduct_month is null or deduct_month between 1 and 12)
);
create index if not exists salary_advances_company_idx on public.salary_advances (company_id, requested_at desc);
create unique index if not exists salary_advances_one_pending on public.salary_advances (employee_id) where status = 'pending';

alter table public.salary_advances enable row level security;
drop policy if exists salary_advances_select on public.salary_advances;
create policy salary_advances_select on public.salary_advances
  for select to authenticated using (
    company_id = public.current_company_id()
    and (public.current_app_role() in ('hr', 'accountant')
         or employee_id = public.current_employee_id()
         or (public.current_app_role() = 'manager'
             and exists (select 1 from public.employees e where e.id = salary_advances.employee_id
                         and (public.current_branch_id() is null or e.branch_id is null or e.branch_id = public.current_branch_id()))))
  );
revoke all on public.salary_advances from anon, authenticated;
grant select on public.salary_advances to authenticated;

create or replace function public.request_salary_advance(p_amount numeric, p_reason text default null)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_emp uuid := public.current_employee_id(); v_company uuid := public.current_company_id(); v_base numeric; v_name text; v_id uuid;
begin
  if v_emp is null or v_company is null then raise exception 'Employee profile is not linked.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter a valid amount.'; end if;
  select coalesce(ec.base_salary, 0), e.full_name into v_base, v_name
  from public.employees e left join public.employee_compensation ec on ec.employee_id = e.id where e.id = v_emp;
  if v_base > 0 and p_amount > v_base then raise exception 'The advance cannot exceed your monthly salary.'; end if;
  if exists (select 1 from public.salary_advances where employee_id = v_emp and status = 'pending') then
    raise exception 'You already have an advance request waiting for a decision.';
  end if;
  insert into public.salary_advances (company_id, employee_id, amount, reason)
  values (v_company, v_emp, round(p_amount, 2), nullif(left(trim(coalesce(p_reason, '')), 500), ''))
  returning id into v_id;
  perform public.notify_employee_supervisors(v_emp,
    'طلب سلفة: ' || v_name,
    v_name || ' طلب سلفة بقيمة ' || to_char(round(p_amount, 2), 'FM999,999,990.00') || ' ج.م'
    || coalesce(' — ' || nullif(trim(coalesce(p_reason, '')), ''), '')
    || '. يجب الرد خلال يومين وإلا يُلغى الطلب تلقائياً.');
  return v_id;
end $$;
revoke all on function public.request_salary_advance(numeric, text) from public, anon;
grant execute on function public.request_salary_advance(numeric, text) to authenticated;

create or replace function public.cancel_salary_advance(p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.salary_advances set status = 'cancelled'
  where id = p_id and employee_id = public.current_employee_id() and status = 'pending';
  if not found then raise exception 'Request not found or no longer pending.'; end if;
end $$;
revoke all on function public.cancel_salary_advance(uuid) from public, anon;
grant execute on function public.cancel_salary_advance(uuid) to authenticated;

create or replace function public.review_salary_advance(p_id uuid, p_decision text, p_notes text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v record; v_role public.app_role := public.current_app_role(); v_tz text; v_now date; v_y integer; v_m integer;
begin
  if p_decision not in ('approved', 'rejected') then raise exception 'Invalid decision.'; end if;
  select a.*, e.branch_id, e.profile_id, e.full_name into v
  from public.salary_advances a join public.employees e on e.id = a.employee_id
  where a.id = p_id and a.company_id = public.current_company_id()
  for update of a;
  if not found then raise exception 'Request not found.'; end if;
  if v.employee_id = public.current_employee_id() then raise exception 'You cannot review your own request.'; end if;
  if not (v_role = 'hr' or (v_role = 'manager' and (public.current_branch_id() is null or v.branch_id is null or v.branch_id = public.current_branch_id()))) then
    raise exception 'Not allowed.';
  end if;
  if v.status <> 'pending' then raise exception 'This request is no longer pending.'; end if;
  if now() > v.expires_at then
    update public.salary_advances set status = 'expired' where id = p_id;
    raise exception 'The 2-day window to answer this request has passed.';
  end if;

  select coalesce(timezone, 'Africa/Cairo') into v_tz from public.companies where id = v.company_id;
  v_now := (now() at time zone v_tz)::date;
  v_y := extract(year from v_now); v_m := extract(month from v_now);
  -- if this month's payroll is already approved, deduct next month
  if exists (select 1 from public.payroll_runs where company_id = v.company_id and period_year = v_y and period_month = v_m and status <> 'draft') then
    v_now := (v_now + interval '1 month')::date;
    v_y := extract(year from v_now); v_m := extract(month from v_now);
  end if;

  update public.salary_advances
  set status = p_decision, reviewed_by = auth.uid(), reviewed_at = now(),
      review_notes = nullif(left(trim(coalesce(p_notes, '')), 500), ''),
      deduct_year = case when p_decision = 'approved' then v_y end,
      deduct_month = case when p_decision = 'approved' then v_m end
  where id = p_id;

  if v.profile_id is not null then
    perform public.notify_profiles(v.company_id, array[v.profile_id],
      case when p_decision = 'approved' then 'تمت الموافقة على السلفة' else 'تم رفض طلب السلفة' end,
      'السلفة بقيمة ' || to_char(v.amount, 'FM999,999,990.00') || ' ج.م'
      || case when p_decision = 'approved' then ' — تُخصم من راتب شهر ' || v_m || '/' || v_y || '.' else '.' end
      || coalesce(' ' || nullif(trim(coalesce(p_notes, '')), ''), ''));
  end if;
  if p_decision = 'approved' then
    perform public.notify_profiles(v.company_id,
      (select coalesce(array_agg(p.id), '{}') from public.profiles p where p.company_id = v.company_id and p.role = 'accountant'),
      'سلفة معتمدة: ' || v.full_name,
      to_char(v.amount, 'FM999,999,990.00') || ' ج.م — تُصرف وتُخصم من راتب ' || v_m || '/' || v_y || '.');
  end if;
end $$;
revoke all on function public.review_salary_advance(uuid, text, text) from public, anon;
grant execute on function public.review_salary_advance(uuid, text, text) to authenticated;

create or replace function public.expire_salary_advances()
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record;
begin
  for r in
    update public.salary_advances a set status = 'expired'
    from public.employees e
    where a.status = 'pending' and a.expires_at < now() and e.id = a.employee_id
    returning a.id, a.company_id, a.employee_id, a.amount, e.profile_id, e.full_name
  loop
    if r.profile_id is not null then
      perform public.notify_profiles(r.company_id, array[r.profile_id], 'انتهت مهلة طلب السلفة',
        'لم يتم الرد على طلب السلفة بقيمة ' || to_char(r.amount, 'FM999,999,990.00') || ' ج.م خلال يومين، وتم إلغاؤه تلقائياً. يمكنك تقديم طلب جديد.');
    end if;
    perform public.notify_employee_supervisors(r.employee_id, 'انتهت مهلة طلب سلفة: ' || r.full_name,
      'لم يتم الرد خلال يومين وتم إلغاء الطلب تلقائياً.');
  end loop;
end $$;
revoke all on function public.expire_salary_advances() from public, anon, authenticated;

-- ---------------------------------------------------------------- payroll: target bonus + advances
alter table public.payroll_items
  add column if not exists target_bonus numeric(12,2) not null default 0,
  add column if not exists advance_deduction numeric(12,2) not null default 0;

drop function if exists public.generate_payroll_run(integer, integer);
drop function if exists public.calculate_payroll(integer, integer, uuid);

create function public.calculate_payroll(p_year integer, p_month integer, p_employee uuid default null)
returns table (
  employee_id uuid, full_name text, employee_code text,
  base_salary numeric, working_days integer, daily_rate numeric, hourly_rate numeric,
  scheduled_hours numeric, worked_hours numeric, short_hours numeric, short_hours_deduction numeric,
  leave_days integer, absence_days integer, absence_deduction numeric,
  warnings_count integer, violation_deduction_days numeric, violation_deduction numeric,
  not_employed_days integer, not_employed_deduction numeric,
  overtime_hours numeric, overtime_pending_hours numeric, overtime_amount numeric,
  monthly_bonus numeric, target_bonus numeric, advance_deduction numeric,
  bonuses numeric, penalties numeric, manual_deductions numeric,
  total_deductions numeric, net_salary numeric
)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_company uuid := public.current_company_id(); v_role public.app_role := public.current_app_role();
  v_only uuid := p_employee; v_first date; v_last date; v_today date; v_tz text; v_pol public.payroll_policies;
  e record; d date; v_plan record; v_log public.attendance_logs; v_leave boolean;
  v_wd integer; v_att integer; v_sched_min numeric; v_worked_min numeric; v_short_frac numeric; v_leave_days integer; v_pre integer;
  v_eff_start timestamptz; v_eff_end timestamptz; v_w numeric;
  v_base numeric; v_daily numeric; v_hourly numeric;
  v_abs integer; v_abs_days numeric; v_warn integer; v_viol_days numeric;
  v_ot_min numeric; v_ot_pending numeric; v_ot_amount numeric; v_tbonus numeric; v_adv numeric;
  v_bon numeric; v_pen numeric; v_ded numeric; v_short_ded numeric; v_total numeric;
begin
  if v_company is null then raise exception 'Not allowed.'; end if;
  if p_month not between 1 and 12 or p_year not between 2000 and 2100 then raise exception 'Invalid period.'; end if;
  if v_role not in ('hr', 'accountant') then
    v_only := public.current_employee_id();
    if v_only is null then raise exception 'Not allowed.'; end if;
  end if;

  select coalesce(c.timezone, 'Africa/Cairo') into v_tz from public.companies c where c.id = v_company;
  v_today := (now() at time zone v_tz)::date;
  v_first := make_date(p_year, p_month, 1);
  v_last := (v_first + interval '1 month' - interval '1 day')::date;
  v_pol := public.company_payroll_policy(v_company);

  for e in
    select em.id, em.full_name, em.employee_code, em.hire_date, coalesce(ec.base_salary, 0) as base, coalesce(ec.monthly_bonus, 0) as mbonus
    from public.employees em
    left join public.employee_compensation ec on ec.employee_id = em.id
    where em.company_id = v_company
      and (v_only is null or em.id = v_only)
      and (em.is_active or v_only is not null)
      and em.hire_date <= v_last
    order by em.full_name
  loop
    v_wd := 0; v_att := 0; v_sched_min := 0; v_worked_min := 0; v_short_frac := 0; v_leave_days := 0; v_pre := 0;

    for d in select generate_series(v_first, v_last, interval '1 day')::date loop
      select * into v_plan from public.employee_day_plan(e.id, d);
      if not coalesce(v_plan.is_working, false) then continue; end if;
      v_wd := v_wd + 1;
      if d < e.hire_date then v_pre := v_pre + 1; continue; end if;
      if d > v_today then continue; end if;

      select * into v_log from public.attendance_logs al where al.employee_id = e.id and al.work_date = d;
      v_leave := coalesce(v_log.status::text, '') = 'leave'
        or exists (select 1 from public.leave_requests l
                   where l.employee_id = e.id and l.status = 'approved' and d between l.start_date and l.end_date);
      if v_leave then v_leave_days := v_leave_days + 1; continue; end if;

      if v_log.check_in is null then continue; end if;

      v_att := v_att + 1;
      v_sched_min := v_sched_min + v_plan.shift_minutes;
      if v_plan.shift_start is null then
        v_worked_min := v_worked_min + v_plan.shift_minutes;
        continue;
      end if;

      v_eff_start := case when v_log.check_in <= v_plan.shift_start + make_interval(mins => v_plan.grace_minutes)
                          then v_plan.shift_start else v_log.check_in end;
      v_eff_end := case when v_log.check_out is null then v_plan.shift_end
                        else least(v_log.check_out, v_plan.shift_end) end;
      v_w := greatest(0, least(v_plan.shift_minutes, extract(epoch from (v_eff_end - v_eff_start)) / 60));
      v_worked_min := v_worked_min + v_w;
      v_short_frac := v_short_frac + (v_plan.shift_minutes - v_w) / v_plan.shift_minutes;
    end loop;

    v_base := e.base;
    v_daily := case when v_wd > 0 then v_base / v_wd else v_base / 30 end;
    v_hourly := case when v_att > 0 and v_sched_min > 0 then v_daily / (v_sched_min / v_att / 60.0)
                     else v_daily / 8 end;

    select count(*) filter (where av.violation_type = 'absence'),
           coalesce(sum(av.deduction_days) filter (where av.violation_type = 'absence'), 0),
           count(*) filter (where av.action = 'warning'),
           coalesce(sum(av.deduction_days) filter (where av.violation_type <> 'absence'), 0)
      into v_abs, v_abs_days, v_warn, v_viol_days
    from public.attendance_violations av
    where av.employee_id = e.id and av.status = 'active' and av.work_date between v_first and v_last;

    select coalesce(sum(o.payable_minutes) filter (where o.status = 'approved'), 0),
           coalesce(sum(o.payable_minutes) filter (where o.status = 'pending'), 0)
      into v_ot_min, v_ot_pending
    from public.overtime_requests o
    where o.employee_id = e.id and o.work_date between v_first and v_last;
    v_ot_amount := round(v_ot_min / 60.0 * v_hourly * v_pol.overtime_rate, 2);

    v_tbonus := case when e.mbonus > 0
                     then coalesce((select sum(bp.amount) from public.employee_bonus_parts(e.id, p_year, p_month) bp), 0)
                     else 0 end;
    select coalesce(sum(sa.amount), 0) into v_adv from public.salary_advances sa
    where sa.employee_id = e.id and sa.status = 'approved' and sa.deduct_year = p_year and sa.deduct_month = p_month;

    select coalesce(sum(pa.amount) filter (where pa.adjustment_type = 'bonus'), 0),
           coalesce(sum(pa.amount) filter (where pa.adjustment_type = 'penalty'), 0),
           coalesce(sum(pa.amount) filter (where pa.adjustment_type = 'deduction'), 0)
      into v_bon, v_pen, v_ded
    from public.payroll_adjustments pa
    where pa.employee_id = e.id and pa.effective_date between v_first and v_last;

    v_short_ded := case when v_pol.deduct_short_hours then round(v_short_frac * v_daily, 2) else 0 end;
    v_total := v_short_ded + round(v_abs_days * v_daily, 2) + round(v_viol_days * v_daily, 2)
               + round(v_pre * v_daily, 2) + v_ded + v_adv;

    employee_id := e.id; full_name := e.full_name; employee_code := e.employee_code;
    base_salary := round(v_base, 2); working_days := v_wd;
    daily_rate := round(v_daily, 2); hourly_rate := round(v_hourly, 2);
    scheduled_hours := round(v_sched_min / 60.0, 2); worked_hours := round(v_worked_min / 60.0, 2);
    short_hours := round((v_sched_min - v_worked_min) / 60.0, 2); short_hours_deduction := v_short_ded;
    leave_days := v_leave_days; absence_days := v_abs; absence_deduction := round(v_abs_days * v_daily, 2);
    warnings_count := v_warn; violation_deduction_days := v_viol_days; violation_deduction := round(v_viol_days * v_daily, 2);
    not_employed_days := v_pre; not_employed_deduction := round(v_pre * v_daily, 2);
    overtime_hours := round(v_ot_min / 60.0, 2); overtime_pending_hours := round(v_ot_pending / 60.0, 2);
    overtime_amount := v_ot_amount;
    monthly_bonus := e.mbonus; target_bonus := round(v_tbonus, 2); advance_deduction := v_adv;
    bonuses := v_bon; penalties := v_pen; manual_deductions := v_ded;
    total_deductions := round(v_total, 2);
    net_salary := greatest(0, round(v_base + v_bon + v_ot_amount + v_tbonus - v_pen - v_total, 2));
    return next;
  end loop;
end $$;
revoke all on function public.calculate_payroll(integer, integer, uuid) from public, anon;
grant execute on function public.calculate_payroll(integer, integer, uuid) to authenticated;

create function public.generate_payroll_run(p_year integer, p_month integer)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id(); v_run public.payroll_runs; r record;
begin
  if v_company is null or public.current_app_role() not in ('hr', 'accountant') then raise exception 'Not allowed.'; end if;

  select * into v_run from public.payroll_runs
  where company_id = v_company and period_year = p_year and period_month = p_month for update;
  if found and v_run.status <> 'draft' then
    raise exception 'This payroll run is already %; it can no longer be recalculated.', v_run.status;
  end if;
  if not found then
    insert into public.payroll_runs (company_id, period_year, period_month, created_by)
    values (v_company, p_year, p_month, auth.uid()) returning * into v_run;
  end if;

  delete from public.payroll_items pi
  where pi.payroll_run_id = v_run.id
    and not exists (select 1 from public.employees em where em.id = pi.employee_id and em.is_active);

  for r in select * from public.calculate_payroll(p_year, p_month, null) loop
    insert into public.payroll_items (company_id, payroll_run_id, employee_id, base_salary, total_bonuses,
      total_penalties, total_deductions, net_salary, working_days, worked_hours, scheduled_hours, absence_days,
      attendance_deduction, violation_deduction, overtime_hours, overtime_amount, target_bonus, advance_deduction, details, notes)
    values (v_company, v_run.id, r.employee_id, r.base_salary, r.bonuses + r.overtime_amount + r.target_bonus, r.penalties,
      r.total_deductions, r.net_salary, r.working_days, r.worked_hours, r.scheduled_hours, r.absence_days,
      r.short_hours_deduction + r.not_employed_deduction, r.absence_deduction + r.violation_deduction,
      r.overtime_hours, r.overtime_amount, r.target_bonus, r.advance_deduction, to_jsonb(r), 'auto')
    on conflict (payroll_run_id, employee_id) do update set
      base_salary = excluded.base_salary, total_bonuses = excluded.total_bonuses,
      total_penalties = excluded.total_penalties, total_deductions = excluded.total_deductions,
      net_salary = excluded.net_salary, working_days = excluded.working_days, worked_hours = excluded.worked_hours,
      scheduled_hours = excluded.scheduled_hours, absence_days = excluded.absence_days,
      attendance_deduction = excluded.attendance_deduction, violation_deduction = excluded.violation_deduction,
      overtime_hours = excluded.overtime_hours, overtime_amount = excluded.overtime_amount,
      target_bonus = excluded.target_bonus, advance_deduction = excluded.advance_deduction,
      details = excluded.details, notes = excluded.notes;
  end loop;
  return v_run.id;
end $$;
revoke all on function public.generate_payroll_run(integer, integer) from public, anon;
grant execute on function public.generate_payroll_run(integer, integer) to authenticated;

-- ---------------------------------------------------------------- cron: expire advances every 15 minutes
do $$
begin
  if exists (select 1 from cron.job where jobname = 'space-hr-expire-advances') then
    perform cron.unschedule('space-hr-expire-advances');
  end if;
  perform cron.schedule('space-hr-expire-advances', '*/15 * * * *', 'select public.expire_salary_advances()');
end $$;
