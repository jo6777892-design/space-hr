-- 036: managers, accountants and company owners may sign in from several devices (only employees and
-- cashiers stay bound to one phone); the accountant decides whether the salary-advance page is open.

-- ---------------------------------------------------------------- device binding: employees and cashiers only
create or replace function public.device_binding_required(p_profile uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.profiles p join public.companies c on c.id = p.company_id
    where p.id = p_profile and p.role in ('employee', 'cashier')
      and not coalesce(c.is_platform_owner_company, false)
  );
$$;
revoke all on function public.device_binding_required(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- advances on/off (accountant only)
alter table public.companies add column if not exists advances_enabled boolean not null default true;

create or replace function public.company_advances_enabled()
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select advances_enabled from public.companies where id = public.current_company_id()), false);
$$;
revoke all on function public.company_advances_enabled() from public, anon;
grant execute on function public.company_advances_enabled() to authenticated;

create or replace function public.set_company_advances_enabled(p_enabled boolean)
returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id(); v_ids uuid[];
begin
  if public.current_app_role() is distinct from 'accountant' or v_company is null then
    raise exception 'Not allowed: only the accountant can open or close salary advances.';
  end if;
  update public.companies set advances_enabled = coalesce(p_enabled, false) where id = v_company;

  select array_agg(id) into v_ids from public.profiles
  where company_id = v_company and id <> auth.uid();
  if v_ids is not null then
    perform public.notify_profiles(v_company, v_ids,
      case when p_enabled then 'طلب السلف متاح الآن' else 'طلب السلف مقفول حالياً' end,
      case when p_enabled then 'تقدر دلوقتي تطلب سلفة من صفحة "السلف".'
           else 'المحاسب قفل طلب السلف مؤقتاً. الطلبات اللي اتبعتت قبل كده لسه هيتم الرد عليها.' end);
  end if;
  return coalesce(p_enabled, false);
end $$;
revoke all on function public.set_company_advances_enabled(boolean) from public, anon;
grant execute on function public.set_company_advances_enabled(boolean) to authenticated;

-- request_salary_advance: same as 031, plus the company switch.
create or replace function public.request_salary_advance(p_amount numeric, p_reason text default null)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_emp uuid := public.current_employee_id(); v_company uuid := public.current_company_id(); v_base numeric; v_name text; v_id uuid;
begin
  if v_emp is null or v_company is null then raise exception 'Employee profile is not linked.'; end if;
  if not coalesce((select advances_enabled from public.companies where id = v_company), false) then
    raise exception 'Salary advances are closed right now.';
  end if;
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
