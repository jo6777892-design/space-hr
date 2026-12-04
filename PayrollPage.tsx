import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, CheckCircle2, Download, Save } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { exportToExcelCsv } from './exportCsv';
import { AdvancesPanel } from './AdvancesPanel';
import { BankAccountsPanel } from './BankAccountsPanel';
import { useToastMessage } from './src/components/Toast';
import {
  AdjustmentType,
  Employee,
  EmployeeCompensation,
  PayrollAdjustment,
  PayrollCalcRow,
  PayrollItem,
  PayrollRun,
  PayrollStatus,
} from './database';
import { fmtDate, fmtMoney, fmtNumber } from './src/utils/format';
import { EmptyState } from './src/components/Feedback';
import { PayslipData, printPayslip, shareSummaryOnWhatsApp } from './src/utils/payslip';
import { useCompanyBranding } from './src/branding/CompanyBrandingContext';
import { FileDown, Share2 } from 'lucide-react';

const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700';
const input = 'px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm';

export function PayrollPage() {
  const { profile, company, employee: myEmployee, branch: myBranch, t, locale } = useAuth();
  const { logoUrl: companyLogoUrl } = useCompanyBranding();
  const ar = locale === 'ar';
  const canManage = profile?.role === 'hr' || profile?.role === 'accountant';

  const money = (value: number | null | undefined) => fmtMoney(Number(value || 0), ar);
  const num = (value: number | null | undefined) => fmtNumber(Number(value || 0));

  const now = new Date();
  const [period, setPeriod] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 });
  const [calc, setCalc] = useState<PayrollCalcRow[]>([]);
  const [calcLoading, setCalcLoading] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  useToastMessage(message);

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [salaries, setSalaries] = useState<Record<string, EmployeeCompensation>>({});
  const [salaryDraft, setSalaryDraft] = useState<Record<string, string>>({});
  const [bonusDraft, setBonusDraft] = useState<Record<string, string>>({});
  const [adjustments, setAdjustments] = useState<PayrollAdjustment[]>([]);
  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [items, setItems] = useState<PayrollItem[]>([]);
  const [adjForm, setAdjForm] = useState({
    employee_id: '',
    adjustment_type: 'bonus' as AdjustmentType,
    amount: 0,
    reason: '',
  });

  const currentRun = runs.find((r) => r.period_year === period.year && r.period_month === period.month) || null;
  const runItems = useMemo(() => items.filter((i) => i.payroll_run_id === currentRun?.id), [items, currentRun]);
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.full_name || calc.find((c) => c.employee_id === id)?.full_name || '—';

  const loadData = async () => {
    const [{ data: emps }, { data: comp }, { data: adjs }, { data: runRows }, { data: itemRows }] = await Promise.all([
      supabase.from('employees').select('*').order('full_name'),
      supabase.from('employee_compensation').select('*'),
      supabase.from('payroll_adjustments').select('*').order('effective_date', { ascending: false }),
      supabase.from('payroll_runs').select('*').order('period_year', { ascending: false }).order('period_month', { ascending: false }),
      supabase.from('payroll_items').select('*').order('created_at', { ascending: false }),
    ]);
    setEmployees((emps as Employee[]) || []);
    const map: Record<string, EmployeeCompensation> = {};
    ((comp as EmployeeCompensation[]) || []).forEach((c) => (map[c.employee_id] = c));
    setSalaries(map);
    setAdjustments((adjs as PayrollAdjustment[]) || []);
    setRuns((runRows as PayrollRun[]) || []);
    setItems((itemRows as PayrollItem[]) || []);
  };

  const calculate = async () => {
    setCalcLoading(true);
    setMessage(null);
    const { data, error } = await supabase.rpc('calculate_payroll', { p_year: period.year, p_month: period.month });
    setCalcLoading(false);
    if (error) {
      setMessage({ kind: 'error', text: error.message });
      setCalc([]);
      return;
    }
    setCalc((data as PayrollCalcRow[]) || []);
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    calculate();
  }, [period.year, period.month]);

  const saveRun = async () => {
    setMessage(null);
    const { error } = await supabase.rpc('generate_payroll_run', { p_year: period.year, p_month: period.month });
    if (error) {
      setMessage({ kind: 'error', text: error.message });
      return;
    }
    setMessage({ kind: 'ok', text: ar ? 'تم حفظ مسير الرواتب كمسودة.' : 'Payroll run saved as draft.' });
    await loadData();
  };

  const setRunStatus = async (status: PayrollStatus) => {
    if (!currentRun) return;
    const confirmText = ar
      ? status === 'approved'
        ? 'اعتماد المسير؟ لن يمكن إعادة احتسابه بعد الاعتماد.'
        : 'تأكيد صرف الرواتب لهذا الشهر؟'
      : status === 'approved'
      ? 'Approve this run? It can no longer be recalculated.'
      : 'Mark this run as paid?';
    if (!window.confirm(confirmText)) return;
    const { error } = await supabase.from('payroll_runs').update({ status }).eq('id', currentRun.id);
    if (error) setMessage({ kind: 'error', text: error.message });
    await loadData();
  };

  const saveSalary = async (employeeId: string) => {
    const value = salaryDraft[employeeId] ?? (salaries[employeeId]?.base_salary != null ? String(salaries[employeeId].base_salary) : undefined);
    const bonus = bonusDraft[employeeId];
    if (value === undefined || value === '') {
      setMessage({ kind: 'error', text: ar ? 'حدد الراتب الأساسي أولاً.' : 'Set the base salary first.' });
      return;
    }
    const { error } = await supabase.rpc('set_employee_salary', {
      p_employee: employeeId,
      p_base_salary: Number(value),
      p_currency: salaries[employeeId]?.currency || 'EGP',
      p_monthly_bonus: bonus === undefined || bonus === '' ? null : Number(bonus),
    });
    if (error) {
      setMessage({ kind: 'error', text: error.message });
      return;
    }
    const drop = (d: Record<string, string>) => {
      const next = { ...d };
      delete next[employeeId];
      return next;
    };
    setSalaryDraft(drop);
    setBonusDraft(drop);
    await loadData();
    await calculate();
  };

  const addAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !profile || !adjForm.employee_id) return;
    const { error } = await supabase.from('payroll_adjustments').insert({
      company_id: company.id,
      employee_id: adjForm.employee_id,
      adjustment_type: adjForm.adjustment_type,
      amount: Number(adjForm.amount),
      reason: adjForm.reason.trim(),
      created_by: profile.id,
    });
    if (error) {
      setMessage({ kind: 'error', text: error.message });
      return;
    }
    setAdjForm({ ...adjForm, amount: 0, reason: '' });
    await loadData();
    await calculate();
  };

  const exportCalc = () => {
    exportToExcelCsv(
      `payroll-${period.year}-${String(period.month).padStart(2, '0')}`,
      [
        ar ? 'الكود' : 'Code',
        ar ? 'الموظف' : 'Employee',
        ar ? 'الأساسي' : 'Base',
        ar ? 'أيام العمل' : 'Working days',
        ar ? 'أجر اليوم' : 'Daily rate',
        ar ? 'ساعات مطلوبة' : 'Scheduled h',
        ar ? 'ساعات فعلية' : 'Worked h',
        ar ? 'خصم نقص الساعات' : 'Short-hours deduction',
        ar ? 'أيام غياب X' : 'Absences X',
        ar ? 'خصم الغياب' : 'Absence deduction',
        ar ? 'إنذارات' : 'Warnings',
        ar ? 'خصم المخالفات (أيام)' : 'Violation days',
        ar ? 'خصم المخالفات' : 'Violation deduction',
        ar ? 'ساعات إضافي معتمدة' : 'Overtime h',
        ar ? 'قيمة الإضافي' : 'Overtime amount',
        ar ? 'البونص الشهري المستحق' : 'Monthly bonus earned',
        ar ? 'خصم سلف' : 'Advance deduction',
        ar ? 'مكافآت' : 'Bonuses',
        ar ? 'جزاءات' : 'Penalties',
        ar ? 'استقطاعات يدوية' : 'Manual deductions',
        ar ? 'إجمالي الخصومات' : 'Total deductions',
        ar ? 'الصافي' : 'Net',
      ],
      calc.map((r) => [
        r.employee_code, r.full_name, r.base_salary, r.working_days, r.daily_rate, r.scheduled_hours, r.worked_hours,
        r.short_hours_deduction, r.absence_days, r.absence_deduction, r.warnings_count, r.violation_deduction_days,
        r.violation_deduction, r.overtime_hours, r.overtime_amount, r.target_bonus, r.advance_deduction, r.bonuses, r.penalties, r.manual_deductions, r.total_deductions, r.net_salary,
      ])
    );
  };

  if (profile?.role === 'manager') {
    return (
      <div className={`${card} p-6 text-sm text-silver-500 dark:text-silver-300`}>
        {ar ? 'بيانات الرواتب مقيدة لحماية خصوصية الموظفين.' : 'Payroll records are restricted for salary privacy.'}
      </div>
    );
  }

  const periodPicker = (
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <label className="block text-xs text-silver-500 mb-1">{ar ? 'الشهر' : 'Month'}</label>
        <input
          type="month"
          value={`${period.year}-${String(period.month).padStart(2, '0')}`}
          onChange={(e) => {
            const [y, m] = e.target.value.split('-').map(Number);
            if (y && m) setPeriod({ year: y, month: m });
          }}
          className={input}
        />
      </div>
      <button
        type="button"
        onClick={calculate}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
      >
        <Calculator className="w-4 h-4" /> {ar ? 'إعادة الاحتساب' : 'Recalculate'}
      </button>
    </div>
  );

  const banner = null;

  // ------------------------------------------------------------ employee: own payslip
  const periodLabel = new Date(period.year, period.month - 1, 15).toLocaleDateString(ar ? 'ar-EG-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric' });
  const buildSlip = (me: PayrollCalcRow): PayslipData => {
    const emp = employees.find((e) => e.id === me.employee_id);
    const mine = me.employee_id === myEmployee?.id;
    return {
      ar,
      companyName: company?.name || '',
      logoUrl: companyLogoUrl,
      employeeName: me.full_name,
      employeeCode: me.employee_code,
      jobTitle: emp?.job_title || (mine ? myEmployee?.job_title : null),
      branchName: mine ? myBranch?.name : null,
      periodLabel,
      earnings: [
        [ar ? 'الراتب الأساسي' : 'Base salary', money(me.base_salary)],
        [ar ? 'أيام العمل' : 'Working days', num(me.working_days)],
        [ar ? 'الساعات المحتسبة' : 'Hours counted', num(me.worked_hours)],
        [ar ? 'إجازات مدفوعة (يوم)' : 'Paid leave days', num(me.leave_days)],
        [ar ? 'عمل إضافي' : 'Overtime', money(me.overtime_amount)],
        [ar ? 'البونص الشهري' : 'Monthly bonus', money(me.target_bonus)],
        [ar ? 'مكافآت' : 'Bonuses', money(me.bonuses)],
      ],
      deductions: [
        [ar ? 'نقص ساعات' : 'Short hours', money(me.short_hours_deduction)],
        [ar ? 'غياب' : 'Absence', money(me.absence_deduction)],
        [ar ? 'تأخير / بصمة ناقصة' : 'Late / missing punch', money(me.violation_deduction)],
        [ar ? 'سلفة' : 'Advance', money(me.advance_deduction)],
        [ar ? 'جزاءات' : 'Penalties', money(me.penalties)],
        [ar ? 'استقطاعات أخرى' : 'Other deductions', money(me.manual_deductions)],
      ],
      net: money(me.net_salary),
      note: ar ? 'القيمة النهائية بعد اعتماد المحاسب.' : 'Final after the accountant approves.',
    };
  };

  if (!canManage) {
    const me = calc[0];
    const slip = () => (me ? buildSlip(me) : null);
    const line = (label: string, value: React.ReactNode, tone = '') => (
      <div className="flex items-center justify-between py-2 border-b border-silver-100 dark:border-charcoal-800 text-sm">
        <span className="text-silver-600 dark:text-silver-300">{label}</span>
        <span className={`font-semibold ${tone}`}>{value}</span>
      </div>
    );
    return (
      <div className="space-y-4">
        <div className={`${card} p-4 flex flex-wrap items-end justify-between gap-3`}>
          <div>
            <h3 className="font-bold">{ar ? 'كشف راتبي' : 'My payslip'}</h3>
            <p className="text-xs text-silver-500 mt-1">
              {ar
                ? 'تقدير محدّث تلقائياً حسب الحضور والجدول حتى اليوم. القيمة النهائية بعد اعتماد المحاسب.'
                : 'Live estimate from attendance and schedule so far. Final after the accountant approves.'}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            {periodPicker}
            {me && (
              <>
                <button type="button" onClick={() => { const d = slip(); if (d) printPayslip(d); }} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-sm font-bold">
                  <FileDown className="w-4 h-4" />{ar ? 'تحميل PDF' : 'Download PDF'}
                </button>
                <button type="button" onClick={() => { const d = slip(); if (d) shareSummaryOnWhatsApp(d); }} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-bold">
                  <Share2 className="w-4 h-4" />WhatsApp
                </button>
              </>
            )}
          </div>
        </div>
        {banner}
        {calcLoading ? (
          <p className="text-sm text-silver-500">{t.common.loading}</p>
        ) : !me ? (
          <div className={card}><EmptyState title={ar ? 'لسه مفيش كشف مرتب للشهر ده' : 'No payslip for this month yet'} hint={ar ? 'هيظهر هنا أول ما المحاسب يحسب المرتبات.' : 'It appears once payroll is calculated.'} /></div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className={`${card} p-4`}>
              <h4 className="font-semibold mb-2">{ar ? 'الاستحقاق' : 'Earnings'}</h4>
              {line(ar ? 'الراتب الأساسي' : 'Base salary', money(me.base_salary))}
              {line(ar ? 'أيام العمل في الشهر (حسب الجدول)' : 'Scheduled working days', num(me.working_days))}
              {line(ar ? 'أجر اليوم' : 'Daily rate', money(me.daily_rate))}
              {line(ar ? 'أجر الساعة' : 'Hourly rate', money(me.hourly_rate))}
              {line(ar ? 'الساعات المطلوبة حتى الآن' : 'Scheduled hours so far', num(me.scheduled_hours))}
              {line(ar ? 'الساعات المحتسبة من بداية الشيفت' : 'Hours counted from shift start', num(me.worked_hours))}
              {line(ar ? 'أيام إجازة معتمدة (مدفوعة)' : 'Approved leave days (paid)', num(me.leave_days))}
              {line(
                ar ? `عمل إضافي معتمد (${num(me.overtime_hours)} ساعة)` : `Approved overtime (${num(me.overtime_hours)} h)`,
                money(me.overtime_amount),
                'text-emerald-700 dark:text-emerald-400'
              )}
              {Number(me.overtime_pending_hours) > 0 &&
                line(ar ? 'إضافي بانتظار موافقة المدير' : 'Overtime awaiting approval', `${num(me.overtime_pending_hours)} ${ar ? 'ساعة' : 'h'}`, 'text-amber-600')}
              {Number(me.monthly_bonus) > 0 &&
                line(
                  ar ? `البونص الشهري المستحق (من ${money(me.monthly_bonus)})` : `Monthly bonus earned (of ${money(me.monthly_bonus)})`,
                  money(me.target_bonus),
                  'text-emerald-700 dark:text-emerald-400'
                )}
              {line(ar ? 'مكافآت' : 'Bonuses', money(me.bonuses), 'text-emerald-700 dark:text-emerald-400')}
            </div>
            <div className={`${card} p-4`}>
              <h4 className="font-semibold mb-2">{ar ? 'الخصومات الإدارية' : 'Administrative deductions'}</h4>
              {line(
                ar ? `نقص ساعات (${num(me.short_hours)} ساعة)` : `Short hours (${num(me.short_hours)} h)`,
                money(me.short_hours_deduction),
                'text-rose-700 dark:text-rose-400'
              )}
              {line(
                ar ? `غياب بدون إذن X (${num(me.absence_days)} يوم)` : `Unauthorized absence X (${num(me.absence_days)})`,
                money(me.absence_deduction),
                'text-rose-700 dark:text-rose-400'
              )}
              {line(
                ar
                  ? `تأخير / نسيان بصمة بعد الإنذارات (${num(me.violation_deduction_days)} يوم)`
                  : `Late / missing punch after warnings (${num(me.violation_deduction_days)} d)`,
                money(me.violation_deduction),
                'text-rose-700 dark:text-rose-400'
              )}
              {me.not_employed_days > 0 &&
                line(ar ? 'أيام قبل تاريخ التعيين' : 'Days before hire date', money(me.not_employed_deduction), 'text-rose-700')}
              {Number(me.advance_deduction) > 0 &&
                line(ar ? 'سلفة معتمدة' : 'Approved advance', money(me.advance_deduction), 'text-rose-700 dark:text-rose-400')}
              {line(ar ? 'جزاءات' : 'Penalties', money(me.penalties), 'text-rose-700 dark:text-rose-400')}
              {line(ar ? 'استقطاعات أخرى' : 'Other deductions', money(me.manual_deductions), 'text-rose-700 dark:text-rose-400')}
              {line(ar ? 'إنذارات هذا الشهر' : 'Warnings this month', num(me.warnings_count), 'text-amber-700')}
              <div className="flex items-center justify-between pt-3 text-base">
                <span className="font-bold">{ar ? 'الصافي المتوقع' : 'Expected net'}</span>
                <span className="font-bold text-gold-600 dark:text-gold-400">{money(me.net_salary)}</span>
              </div>
            </div>
          </div>
        )}
        {items.length > 0 && (
          <div className={`${card} overflow-hidden`}>
            <div className="p-4 border-b border-silver-200 dark:border-charcoal-700 font-bold">
              {ar ? 'الرواتب المعتمدة' : 'Issued payslips'}
            </div>
            <table className="w-full text-sm">
              <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500">
                <tr>
                  <th className="p-3 text-start">{ar ? 'تاريخ الإصدار' : 'Issued'}</th>
                  <th className="p-3 text-start">{ar ? 'الأساسي' : 'Base'}</th>
                  <th className="p-3 text-start">{ar ? 'الخصومات' : 'Deductions'}</th>
                  <th className="p-3 text-start">{ar ? 'الصافي' : 'Net'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
                {items.map((i) => (
                  <tr key={i.id}>
                    <td className="p-3">{fmtDate(i.created_at, ar)}</td>
                    <td className="p-3">{money(i.base_salary)}</td>
                    <td className="p-3 text-rose-700">{money(Number(i.total_deductions) + Number(i.total_penalties))}</td>
                    <td className="p-3 font-bold">{money(i.net_salary)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  // ------------------------------------------------------------ HR / accountant
  const totals = calc.reduce(
    (acc, r) => ({ base: acc.base + Number(r.base_salary), ded: acc.ded + Number(r.total_deductions), net: acc.net + Number(r.net_salary) }),
    { base: 0, ded: 0, net: 0 }
  );
  const runLocked = currentRun && currentRun.status !== 'draft';

  return (
    <div className="space-y-6">
      <div className={`${card} p-4 space-y-3`}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="font-bold">{ar ? 'احتساب الرواتب تلقائياً' : 'Automatic payroll'}</h3>
            <p className="text-xs text-silver-500 mt-1 max-w-2xl">
              {ar
                ? 'أجر اليوم = الراتب ÷ أيام العمل حسب الجدول. الساعات تُحتسب من بداية الشيفت حتى نهايته، ويُخصم نقص الساعات، والغياب بدون إذن (X) يومين، والتأخير/نسيان البصمة بعد الإنذارات ربع يوم.'
                : 'Daily rate = salary ÷ scheduled working days. Hours count from shift start to shift end; short hours are deducted, absence X = 2 days, late/missing punch after warnings = ¼ day.'}
            </p>
          </div>
          {periodPicker}
        </div>
        {banner}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="px-3 py-1.5 rounded-lg bg-silver-100 dark:bg-charcoal-800">
            {ar ? 'إجمالي الأساسي' : 'Total base'}: <b>{money(totals.base)}</b>
          </span>
          <span className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
            {ar ? 'إجمالي الخصومات' : 'Total deductions'}: <b>{money(totals.ded)}</b>
          </span>
          <span className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            {ar ? 'إجمالي الصافي' : 'Total net'}: <b>{money(totals.net)}</b>
          </span>
          <span className="ms-auto flex flex-wrap gap-2">
            <button type="button" onClick={exportCalc} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700">
              <Download className="w-4 h-4" /> {t.common.exportCsv}
            </button>
            {!runLocked && (
              <button type="button" onClick={saveRun} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white font-medium">
                <Save className="w-4 h-4" /> {currentRun ? (ar ? 'تحديث المسير (مسودة)' : 'Refresh draft run') : (ar ? 'حفظ كمسير رواتب' : 'Save payroll run')}
              </button>
            )}
            {currentRun?.status === 'draft' && (
              <button type="button" onClick={() => setRunStatus('approved')} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 text-white font-medium">
                <CheckCircle2 className="w-4 h-4" /> {ar ? 'اعتماد المسير' : 'Approve run'}
              </button>
            )}
            {currentRun?.status === 'approved' && (
              <button type="button" onClick={() => setRunStatus('paid')} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 text-white font-medium">
                <CheckCircle2 className="w-4 h-4" /> {ar ? 'تم الصرف' : 'Mark paid'}
              </button>
            )}
            {currentRun && (
              <span className="px-3 py-2 rounded-lg bg-gold-500/15 text-gold-700 dark:text-gold-400 font-semibold">
                {t.payroll[currentRun.status]}
              </span>
            )}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500">
              <tr>
                <th className="p-2 text-start">{ar ? 'الموظف' : 'Employee'}</th>
                <th className="p-2 text-start">{ar ? 'الأساسي' : 'Base'}</th>
                <th className="p-2 text-start">{ar ? 'أيام العمل' : 'Days'}</th>
                <th className="p-2 text-start">{ar ? 'الساعات (فعلي/مطلوب)' : 'Hours (worked/sched.)'}</th>
                <th className="p-2 text-start">{ar ? 'نقص الساعات' : 'Short hours'}</th>
                <th className="p-2 text-start">{ar ? 'غياب X' : 'Absence X'}</th>
                <th className="p-2 text-start">{ar ? 'إنذارات / خصم مخالفات' : 'Warnings / violations'}</th>
                <th className="p-2 text-start">{ar ? 'إضافي معتمد' : 'Overtime'}</th>
                <th className="p-2 text-start">{ar ? 'مكافآت وبونص' : 'Bonuses'}</th>
                <th className="p-2 text-start">{ar ? 'جزاءات وسلف واستقطاعات' : 'Penalties, advances & other'}</th>
                <th className="p-2 text-start">{ar ? 'الصافي' : 'Net'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
              {calcLoading ? (
                <tr><td colSpan={11} className="p-6 text-center text-silver-400">{t.common.loading}</td></tr>
              ) : calc.length === 0 ? (
                <tr><td colSpan={11}><EmptyState title={ar ? 'مفيش بيانات مرتبات' : 'No payroll data'} hint={ar ? 'اضغط "احسب" لحساب مرتبات الشهر.' : 'Press Calculate to compute this month.'} /></td></tr>
              ) : (
                calc.map((r) => (
                  <tr key={r.employee_id}>
                    <td className="p-2 font-medium">
                      <div className="flex items-center gap-1.5">
                        {r.full_name}
                        <button type="button" onClick={() => printPayslip(buildSlip(r))} title={ar ? 'كشف مرتب PDF' : 'Payslip PDF'} className="p-1 rounded-md text-gold-600 hover:bg-gold-500/10"><FileDown className="w-3.5 h-3.5" /></button>
                      </div>
                      <div className="text-[11px] text-silver-400">{r.employee_code}</div>
                    </td>
                    <td className="p-2">
                      {Number(r.base_salary) > 0 ? money(r.base_salary) : <span className="text-amber-600">{ar ? 'لم يُحدد' : 'Not set'}</span>}
                    </td>
                    <td className="p-2">{num(r.working_days)}</td>
                    <td className="p-2">{num(r.worked_hours)} / {num(r.scheduled_hours)}</td>
                    <td className="p-2 text-rose-700">{money(r.short_hours_deduction)}</td>
                    <td className="p-2 text-rose-700">
                      {r.absence_days > 0 ? <span className="font-bold">X×{r.absence_days}</span> : '—'} {r.absence_days > 0 && money(r.absence_deduction)}
                    </td>
                    <td className="p-2">
                      <span className="text-amber-700">{num(r.warnings_count)}</span>
                      {Number(r.violation_deduction_days) > 0 && (
                        <span className="text-rose-700"> / {num(r.violation_deduction_days)} {ar ? 'يوم' : 'd'} = {money(r.violation_deduction)}</span>
                      )}
                    </td>
                    <td className="p-2 text-emerald-700">
                      {Number(r.overtime_hours) > 0 ? <>{num(r.overtime_hours)} {ar ? 'س' : 'h'} = {money(r.overtime_amount)}</> : '—'}
                      {Number(r.overtime_pending_hours) > 0 && (
                        <div className="text-[11px] text-amber-600">{ar ? `${num(r.overtime_pending_hours)} س بانتظار الموافقة` : `${num(r.overtime_pending_hours)} h pending`}</div>
                      )}
                    </td>
                    <td className="p-2 text-emerald-700">
                      {money(Number(r.bonuses) + Number(r.target_bonus))}
                      {Number(r.monthly_bonus) > 0 && (
                        <div className="text-[11px] text-silver-500">{ar ? `بونص شهري ${money(r.target_bonus)} من ${money(r.monthly_bonus)}` : `Bonus ${money(r.target_bonus)} of ${money(r.monthly_bonus)}`}</div>
                      )}
                    </td>
                    <td className="p-2 text-rose-700">
                      {money(Number(r.penalties) + Number(r.manual_deductions) + Number(r.not_employed_deduction) + Number(r.advance_deduction))}
                      {Number(r.advance_deduction) > 0 && (
                        <div className="text-[11px] text-silver-500">{ar ? `منها سلفة ${money(r.advance_deduction)}` : `incl. advance ${money(r.advance_deduction)}`}</div>
                      )}
                    </td>
                    <td className="p-2 font-bold">{money(r.net_salary)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {currentRun && runItems.length > 0 && (
          <p className="text-xs text-silver-500">
            {ar ? `المسير المحفوظ يضم ${runItems.length} موظف.` : `Saved run has ${runItems.length} employees.`}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Salaries */}
        <div className={`${card} overflow-hidden`}>
          <div className="p-4 border-b border-silver-200 dark:border-charcoal-700">
            <h3 className="font-bold">{ar ? 'الرواتب الأساسية والبونص الشهري' : 'Base salaries & monthly bonus'}</h3>
            <p className="text-xs text-silver-500 mt-1">
              {ar
                ? 'يحددها المالك أو المحاسب. البونص الشهري يُصرف حسب بنود صفحة "المبيعات والتارجت والبونص".'
                : 'Set by the owner or accountant. The monthly bonus is paid according to the items on the Sales page.'}
            </p>
          </div>
          <div className="max-h-96 overflow-y-auto divide-y divide-silver-100 dark:divide-charcoal-800">
            {employees.filter((e) => e.is_active).map((emp) => (
              <div key={emp.id} className="flex items-center gap-2 px-4 py-2 text-sm">
                <span className="flex-1 truncate">{emp.full_name}</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={salaryDraft[emp.id] ?? (salaries[emp.id]?.base_salary ?? '')}
                  placeholder={ar ? 'الراتب' : 'Salary'}
                  title={ar ? 'الراتب الأساسي' : 'Base salary'}
                  onChange={(e) => setSalaryDraft({ ...salaryDraft, [emp.id]: e.target.value })}
                  className={`${input} w-28 py-1.5`}
                />
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={bonusDraft[emp.id] ?? (salaries[emp.id]?.monthly_bonus ?? '')}
                  placeholder={ar ? 'البونص' : 'Bonus'}
                  title={ar ? 'البونص الشهري' : 'Monthly bonus'}
                  onChange={(e) => setBonusDraft({ ...bonusDraft, [emp.id]: e.target.value })}
                  className={`${input} w-24 py-1.5`}
                />
                <button
                  type="button"
                  disabled={salaryDraft[emp.id] === undefined && bonusDraft[emp.id] === undefined}
                  onClick={() => saveSalary(emp.id)}
                  className="px-3 py-1.5 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-xs disabled:opacity-30"
                >
                  {t.common.save}
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Bonuses / Penalties / Deductions */}
        <form onSubmit={addAdjustment} className={`${card} p-4 space-y-3`}>
          <h3 className="font-bold">{ar ? 'إضافة مكافأة / جزاء / استقطاع' : 'Add bonus / penalty / deduction'}</h3>
          <div className="grid grid-cols-2 gap-2">
            <select required value={adjForm.employee_id} onChange={(e) => setAdjForm({ ...adjForm, employee_id: e.target.value })} className={input}>
              <option value="">{ar ? 'الموظف' : 'Employee'}</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>{emp.full_name}</option>
              ))}
            </select>
            <select
              value={adjForm.adjustment_type}
              onChange={(e) => setAdjForm({ ...adjForm, adjustment_type: e.target.value as AdjustmentType })}
              className={input}
            >
              <option value="bonus">{t.statuses.bonus}</option>
              <option value="penalty">{t.statuses.penalty}</option>
              <option value="deduction">{t.statuses.deduction}</option>
            </select>
            <input
              type="number" min={0} step="0.01" required
              placeholder={ar ? 'المبلغ' : 'Amount'}
              value={adjForm.amount}
              onChange={(e) => setAdjForm({ ...adjForm, amount: Number(e.target.value) })}
              className={input}
            />
            <input
              type="text" required minLength={2}
              placeholder={ar ? 'السبب' : 'Reason'}
              value={adjForm.reason}
              onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
              className={input}
            />
          </div>
          <button type="submit" className="px-4 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-sm font-medium">
            {t.common.save}
          </button>
          <div className="max-h-56 overflow-y-auto">
            <table className="w-full text-xs">
              <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
                {adjustments.slice(0, 50).map((adj) => (
                  <tr key={adj.id}>
                    <td className="py-1.5">{nameOf(adj.employee_id)}</td>
                    <td className="py-1.5">{t.statuses[adj.adjustment_type]}</td>
                    <td className="py-1.5">{money(adj.amount)}</td>
                    <td className="py-1.5 text-silver-500">{adj.reason}</td>
                    <td className="py-1.5 text-silver-500">{adj.effective_date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </form>
      </div>
      <BankAccountsPanel year={period.year} month={period.month} />
      {profile?.role === 'accountant' && <AdvancesPanel />}
    </div>
  );
}
