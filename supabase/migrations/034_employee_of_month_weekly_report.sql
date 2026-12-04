-- 034: "employee of the month" ranking visible to everyone in the company (names + score only,
--      no raw attendance of colleagues), and an automatic weekly summary for company owners.

-- ------------------------------------------------------------ employee of the month
create or replace function public.employee_of_month(p_year int default null, p_month int default null)
returns table (
  employee_id uuid,
  full_name text,
  job_title text,
  branch_name text,
  present_days int,
  late_days int,
  absent_days int,
  score numeric
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_company uuid := public.current_company_id();
  v_tz text;
  v_from date;
  v_to date;
begin
  if v_company is null then return; end if;
  select coalesce(timezone, 'Africa/Cairo') into v_tz from public.companies where id = v_company;
  -- Default: the previous month (the current one is not finished yet).
  if p_year is null or p_month is null then
    v_from := (date_trunc('month', (now() at time zone v_tz)) - interval '1 month')::date;
  else
    v_from := make_date(p_year, p_month, 1);
  end if;
  v_to := (v_from + interval '1 month')::date;

  return query
  with s as (
    select a.employee_id,
           count(*) filter (where a.status = 'present')::int as present_days,
           count(*) filter (where a.status = 'late')::int as late_days,
           count(*) filter (where a.status = 'absent')::int as absent_days,
           count(*) filter (where a.status = 'missing_punch')::int as missing_days,
           coalesce(sum(a.late_minutes), 0)::numeric as late_minutes
      from public.attendance_logs a
     where a.company_id = v_company and a.work_date >= v_from and a.work_date < v_to
     group by a.employee_id
  ), b as (
    select bs.employee_id, coalesce(avg(bs.score), 0)::numeric as bonus_avg
      from public.bonus_scores bs
     where bs.company_id = v_company
       and bs.period_year = extract(year from v_from)::int and bs.period_month = extract(month from v_from)::int
     group by bs.employee_id
  )
  select e.id, e.full_name, e.job_title, br.name,
         s.present_days, s.late_days, s.absent_days,
         round(s.present_days * 3 + s.late_days * 1 - s.absent_days * 4 - s.missing_days * 2
               - least(s.late_minutes / 30, 10) + coalesce(b.bonus_avg, 0) / 10, 1) as score
    from s
    join public.employees e on e.id = s.employee_id and e.is_active
    left join public.branches br on br.id = e.branch_id
    left join b on b.employee_id = s.employee_id
   where s.present_days + s.late_days > 0
   order by score desc, s.late_minutes asc, e.full_name
   limit 3;
end $$;
revoke all on function public.employee_of_month(int, int) from public, anon;
grant execute on function public.employee_of_month(int, int) to authenticated;

-- ------------------------------------------------------------ weekly report for company owners
create or replace function public.send_weekly_company_reports()
returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c record;
  v_from date;
  v_to date;
  v_total int; v_present int; v_late int; v_absent int; v_missing int;
  v_pending int; v_sales numeric; v_target numeric;
  v_rate numeric;
  v_body text;
  v_recipients uuid[];
  v_sent int := 0;
begin
  for c in select id, coalesce(timezone, 'Africa/Cairo') tz from public.companies
            where not coalesce(is_platform_owner_company, false) and coalesce(status::text, 'active') <> 'suspended'
  loop
    v_to := (now() at time zone c.tz)::date;          -- today (excluded)
    v_from := v_to - 7;
    select count(*),
           count(*) filter (where status = 'present'),
           count(*) filter (where status = 'late'),
           count(*) filter (where status = 'absent'),
           count(*) filter (where status = 'missing_punch')
      into v_total, v_present, v_late, v_absent, v_missing
      from public.attendance_logs where company_id = c.id and work_date >= v_from and work_date < v_to;
    select count(*) into v_pending from public.leave_requests where company_id = c.id and status = 'pending';
    select coalesce(sum(amount), 0) into v_sales from public.branch_sales_entries
     where company_id = c.id and sale_date >= v_from and sale_date < v_to;
    select coalesce(sum(target_amount), 0) into v_target from public.branch_sales_targets
     where company_id = c.id and period_year = extract(year from v_to)::int and period_month = extract(month from v_to)::int;

    select array_agg(id) into v_recipients from public.profiles where company_id = c.id and role = 'hr';
    if v_recipients is null or (v_total = 0 and v_pending = 0 and v_sales = 0) then continue; end if;

    v_rate := case when v_total > 0 then round((v_present + v_late) * 100.0 / v_total) else 0 end;
    v_body := 'ملخص الأسبوع (' || to_char(v_from, 'DD/MM') || ' - ' || to_char(v_to - 1, 'DD/MM') || '): '
      || 'نسبة الحضور ' || v_rate || '% — حضور ' || v_present || '، تأخير ' || v_late
      || '، غياب ' || v_absent || '، بصمة ناقصة ' || v_missing
      || '. طلبات إجازة معلقة: ' || v_pending || '.'
      || case when v_sales > 0 then ' المبيعات: ' || to_char(v_sales, 'FM999,999,990') || ' ج.م'
              || case when v_target > 0 then ' (تارجت الشهر ' || to_char(v_target, 'FM999,999,990') || ' ج.م)' else '' end || '.'
         else '' end;
    perform public.notify_profiles(c.id, v_recipients, 'التقرير الأسبوعي 📊', v_body);
    v_sent := v_sent + 1;
  end loop;
  return v_sent;
end $$;
revoke all on function public.send_weekly_company_reports() from public, anon, authenticated;

-- Saturday 08:00 Cairo (06:00 UTC), the first day of the Egyptian work week.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'space-hr-weekly-report') then
    perform cron.unschedule('space-hr-weekly-report');
  end if;
  perform cron.schedule('space-hr-weekly-report', '0 6 * * 6', 'select public.send_weekly_company_reports()');
end $$;
