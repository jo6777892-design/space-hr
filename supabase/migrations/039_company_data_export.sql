-- 039: company owner can download all of the company's data (one Excel workbook, one sheet per table).
-- Readable columns (names instead of ids). Only the company owner ('hr'); every export is audited.

create or replace function public.export_company_data()
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_company uuid := public.current_company_id(); v_out jsonb;
begin
  if v_company is null or public.current_app_role() is distinct from 'hr' then
    raise exception 'Not allowed: only the company owner can export company data.';
  end if;

  with
  emp as (select e.*, b.name as branch_name from public.employees e left join public.branches b on b.id = e.branch_id where e.company_id = v_company)
  select jsonb_build_object(
    'company', (select jsonb_build_object('name', name, 'code', code, 'exported_at', now()) from public.companies where id = v_company),

    'الفروع', coalesce((select jsonb_agg(jsonb_build_object(
        'الفرع', b.name, 'الكود', b.code, 'العنوان', b.address, 'التليفون', b.phone,
        'نشط', case when coalesce(b.is_active, true) then 'نعم' else 'لا' end, 'تاريخ الإضافة', b.created_at::date) order by b.name)
      from public.branches b where b.company_id = v_company), '[]'::jsonb),

    'الموظفين', coalesce((select jsonb_agg(jsonb_build_object(
        'الكود', e.employee_code, 'الاسم', e.full_name, 'الوظيفة', e.job_title, 'التليفون', e.phone,
        'الفرع', e.branch_name, 'تاريخ التعيين', e.hire_date, 'نشط', case when e.is_active then 'نعم' else 'لا' end,
        'المرتب الأساسي', ec.base_salary, 'الحافز الشهري', ec.monthly_bonus) order by e.full_name)
      from emp e left join public.employee_compensation ec on ec.employee_id = e.id), '[]'::jsonb),

    'الحضور', coalesce((select jsonb_agg(jsonb_build_object(
        'التاريخ', a.work_date, 'الموظف', e.full_name, 'الكود', e.employee_code, 'الفرع', e.branch_name,
        'الحضور', to_char(a.check_in at time zone 'Africa/Cairo', 'HH24:MI'), 'الانصراف', to_char(a.check_out at time zone 'Africa/Cairo', 'HH24:MI'),
        'الحالة', a.status::text, 'دقائق التأخير', a.late_minutes, 'ملاحظات', a.notes) order by a.work_date desc, e.full_name)
      from public.attendance_logs a join emp e on e.id = a.employee_id where a.company_id = v_company), '[]'::jsonb),

    'الإجازات', coalesce((select jsonb_agg(jsonb_build_object(
        'الموظف', e.full_name, 'النوع', l.leave_type::text, 'من', l.start_date, 'إلى', l.end_date, 'الأيام', l.days_count,
        'السبب', l.reason, 'الحالة', l.status::text, 'تاريخ الطلب', l.created_at::date) order by l.start_date desc)
      from public.leave_requests l join emp e on e.id = l.employee_id where l.company_id = v_company), '[]'::jsonb),

    'المرتبات', coalesce((select jsonb_agg(jsonb_build_object(
        'الشهر', r.period_month || '/' || r.period_year, 'الموظف', e.full_name, 'الأساسي', i.base_salary,
        'المكافآت', i.total_bonuses, 'الجزاءات', i.total_penalties, 'الخصومات', i.total_deductions,
        'خصم الحضور', i.attendance_deduction, 'خصم المخالفات', i.violation_deduction, 'الإضافي', i.overtime_amount,
        'بونص التارجت', i.target_bonus, 'خصم السلف', i.advance_deduction, 'الصافي', i.net_salary, 'حالة المسير', r.status::text)
        order by r.period_year desc, r.period_month desc, e.full_name)
      from public.payroll_items i join public.payroll_runs r on r.id = i.payroll_run_id join emp e on e.id = i.employee_id
      where i.company_id = v_company), '[]'::jsonb),

    'المكافآت والخصومات', coalesce((select jsonb_agg(jsonb_build_object(
        'التاريخ', p.effective_date, 'الموظف', e.full_name, 'النوع', p.adjustment_type::text, 'المبلغ', p.amount, 'السبب', p.reason)
        order by p.effective_date desc)
      from public.payroll_adjustments p join emp e on e.id = p.employee_id where p.company_id = v_company), '[]'::jsonb),

    'السلف', coalesce((select jsonb_agg(jsonb_build_object(
        'تاريخ الطلب', s.requested_at::date, 'الموظف', e.full_name, 'المبلغ', s.amount, 'السبب', s.reason, 'الحالة', s.status,
        'شهر الخصم', case when s.deduct_month is not null then s.deduct_month || '/' || s.deduct_year end) order by s.requested_at desc)
      from public.salary_advances s join emp e on e.id = s.employee_id where s.company_id = v_company), '[]'::jsonb),

    'المخالفات', coalesce((select jsonb_agg(jsonb_build_object(
        'التاريخ', v.work_date, 'الموظف', e.full_name, 'النوع', v.violation_type, 'الإجراء', v.action,
        'أيام الخصم', v.deduction_days, 'دقائق التأخير', v.late_minutes, 'الحالة', v.status) order by v.work_date desc)
      from public.attendance_violations v join emp e on e.id = v.employee_id where v.company_id = v_company), '[]'::jsonb),

    'المبيعات', coalesce((select jsonb_agg(jsonb_build_object(
        'التاريخ', s.sale_date, 'الفرع', b.name, 'المبلغ', s.amount, 'ملاحظات', s.notes) order by s.sale_date desc)
      from public.branch_sales_entries s left join public.branches b on b.id = s.branch_id where s.company_id = v_company), '[]'::jsonb),

    'المخزن', coalesce((select jsonb_agg(jsonb_build_object(
        'الصنف', it.name, 'SKU', it.sku, 'التصنيف', it.category, 'الوحدة', it.unit, 'الحد الأدنى', it.min_quantity,
        'التكلفة', it.unit_cost, 'الكمية الكلية', coalesce((select sum(st.quantity) from public.inventory_stock st where st.item_id = it.id), 0))
        order by it.name)
      from public.inventory_items it where it.company_id = v_company), '[]'::jsonb)
  ) into v_out;

  perform public.write_audit_log('company_data_exported', 'companies', v_company::text, '{}'::jsonb, v_company);
  return v_out;
end $$;
revoke all on function public.export_company_data() from public, anon;
grant execute on function public.export_company_data() to authenticated;
