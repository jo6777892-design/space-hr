import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Ban, Clock, Download, Fingerprint, RefreshCw, Settings2, XCircle } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { exportToExcelCsv } from './exportCsv';
import { AttendanceViolation, Employee, PayrollPolicy, ViolationType } from './database';

const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700';
const input = 'px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm';

const DAY_NAMES_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const DAY_NAMES_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function ViolationsPage() {
  const { profile, t, locale } = useAuth();
  const ar = locale === 'ar';
  const role = profile?.role;
  const isHr = role === 'hr';
  const canWaive = role === 'hr' || role === 'manager';
  const canRecalc = role === 'hr' || role === 'accountant';
  const isStaffView = role === 'hr' || role === 'accountant' || role === 'manager';

  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const [rows, setRows] = useState<AttendanceViolation[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [policy, setPolicy] = useState<PayrollPolicy | null>(null);
  const [policyDraft, setPolicyDraft] = useState<PayrollPolicy | null>(null);
  const [filterEmp, setFilterEmp] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const range = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    const first = `${y}-${String(m).padStart(2, '0')}-01`;
    const lastDay = new Date(y, m, 0).getDate();
    return { first, last: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}` };
  }, [month]);

  const load = async () => {
    const [{ data: v }, { data: emps }, { data: pol }] = await Promise.all([
      supabase
        .from('attendance_violations')
        .select('*')
        .gte('work_date', range.first)
        .lte('work_date', range.last)
        .order('work_date', { ascending: false }),
      supabase.from('employees').select('id, full_name, employee_code, branch_id, is_active').order('full_name'),
      supabase.from('payroll_policies').select('*').maybeSingle(),
    ]);
    setRows((v as AttendanceViolation[]) || []);
    setEmployees((emps as Employee[]) || []);
    setPolicy((pol as PayrollPolicy) || null);
    setPolicyDraft((pol as PayrollPolicy) || null);
  };

  useEffect(() => {
    load();
  }, [range.first]);

  const nameOf = (id: string) => employees.find((e) => e.id === id)?.full_name || '—';

  const typeLabel = (type: ViolationType) =>
    type === 'late'
      ? ar ? 'تأخير عن الشيفت' : 'Late arrival'
      : type === 'missing_punch'
      ? ar ? 'نسيان البصمة' : 'Missing punch'
      : ar ? 'غياب بدون إذن' : 'Absence without permission';

  const typeIcon = (type: ViolationType) =>
    type === 'late' ? <Clock className="w-4 h-4" /> : type === 'missing_punch' ? <Fingerprint className="w-4 h-4" /> : <XCircle className="w-4 h-4" />;

  const daysLabel = (d: number) => {
    const n = Number(d);
    if (ar) {
      if (n === 0.25) return 'ربع يوم';
      if (n === 0.5) return 'نصف يوم';
      if (n === 1) return 'يوم';
      if (n === 2) return 'يومين';
      return `${n} يوم`;
    }
    return n === 0.25 ? '¼ day' : `${n} day${n === 1 ? '' : 's'}`;
  };

  const visible = rows.filter((r) => (showInactive || r.status === 'active' || r.status === 'waived') && (!filterEmp || r.employee_id === filterEmp));

  // per-employee summary (active only)
  const summary = useMemo(() => {
    const map = new Map<string, { late: number; punch: number; absence: number; days: number }>();
    rows
      .filter((r) => r.status === 'active')
      .forEach((r) => {
        const s = map.get(r.employee_id) || { late: 0, punch: 0, absence: 0, days: 0 };
        if (r.violation_type === 'late') s.late += 1;
        if (r.violation_type === 'missing_punch') s.punch += 1;
        if (r.violation_type === 'absence') s.absence += 1;
        s.days += Number(r.deduction_days);
        map.set(r.employee_id, s);
      });
    return [...map.entries()].sort((a, b) => b[1].days - a[1].days);
  }, [rows]);

  const waive = async (v: AttendanceViolation) => {
    const reason = window.prompt(ar ? 'سبب إلغاء المخالفة (سيظهر للموظف):' : 'Reason for waiving (visible to the employee):');
    if (!reason || reason.trim().length < 3) return;
    const { error } = await supabase.rpc('waive_attendance_violation', { p_violation_id: v.id, p_reason: reason.trim() });
    setMessage(error ? { kind: 'error', text: error.message } : { kind: 'ok', text: ar ? 'تم إلغاء المخالفة وإبلاغ الموظف.' : 'Violation waived; the employee was notified.' });
    load();
  };

  const recalc = async () => {
    setBusy(true);
    setMessage(null);
    const today = new Date().toISOString().slice(0, 10);
    const to = range.last < today ? range.last : today;
    const { error } = await supabase.rpc('recalculate_attendance_violations', { p_from: range.first, p_to: to });
    setBusy(false);
    setMessage(error ? { kind: 'error', text: error.message } : { kind: 'ok', text: ar ? 'تمت مراجعة الحضور وتحديث المخالفات.' : 'Attendance re-checked and violations updated.' });
    load();
  };

  const savePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policyDraft) return;
    const { company_id, ...rest } = policyDraft;
    const payload = {
      violations_enabled: rest.violations_enabled,
      late_threshold_minutes: Number(rest.late_threshold_minutes),
      late_warning_limit: Number(rest.late_warning_limit),
      missing_punch_warning_limit: Number(rest.missing_punch_warning_limit),
      repeat_penalty_days: Number(rest.repeat_penalty_days),
      absence_penalty_days: Number(rest.absence_penalty_days),
      deduct_short_hours: rest.deduct_short_hours,
      weekend_days: rest.weekend_days,
      overtime_enabled: rest.overtime_enabled,
      overtime_threshold_minutes: Number(rest.overtime_threshold_minutes),
      overtime_rate: Number(rest.overtime_rate),
      overtime_max_hours: Number(rest.overtime_max_hours),
    };
    const { error } = await supabase.from('payroll_policies').update(payload).eq('company_id', company_id);
    setMessage(error ? { kind: 'error', text: error.message } : { kind: 'ok', text: ar ? 'تم حفظ لائحة الجزاءات.' : 'Policy saved.' });
    load();
  };

  const exportCsv = () =>
    exportToExcelCsv(
      `violations-${month}`,
      [ar ? 'الموظف' : 'Employee', t.common.date, ar ? 'المخالفة' : 'Violation', ar ? 'التكرار' : 'Occurrence', ar ? 'الإجراء' : 'Action', ar ? 'الخصم (يوم)' : 'Deduction (days)', ar ? 'دقائق التأخير' : 'Late min', t.common.status, ar ? 'سبب الإلغاء' : 'Waive reason'],
      visible.map((r) => [nameOf(r.employee_id), r.work_date, typeLabel(r.violation_type), r.occurrence_no, r.action, r.deduction_days, r.late_minutes, r.status, r.waive_reason])
    );

  const statusChip = (r: AttendanceViolation) => {
    if (r.status === 'waived')
      return <span className="px-2 py-0.5 rounded-full text-[11px] bg-silver-100 dark:bg-charcoal-800 text-silver-600">{ar ? 'ملغاة' : 'Waived'}</span>;
    if (r.status === 'void')
      return <span className="px-2 py-0.5 rounded-full text-[11px] bg-silver-100 dark:bg-charcoal-800 text-silver-500">{ar ? 'أُلغيت تلقائياً' : 'Auto-cancelled'}</span>;
    return r.action === 'warning' ? (
      <span className="px-2 py-0.5 rounded-full text-[11px] bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
        {ar ? `إنذار ${r.occurrence_no}` : `Warning ${r.occurrence_no}`}
      </span>
    ) : (
      <span className="px-2 py-0.5 rounded-full text-[11px] bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300 font-semibold">
        {ar ? `خصم ${daysLabel(r.deduction_days)}` : `Deduct ${daysLabel(r.deduction_days)}`}
      </span>
    );
  };

  const myActive = rows.filter((r) => r.status === 'active');
  const lateCount = myActive.filter((r) => r.violation_type === 'late').length;
  const punchCount = myActive.filter((r) => r.violation_type === 'missing_punch').length;
  const absenceCount = myActive.filter((r) => r.violation_type === 'absence').length;
  const deductionDays = myActive.reduce((s, r) => s + Number(r.deduction_days), 0);

  return (
    <div className="space-y-4">
      <div className={`${card} p-4 flex flex-wrap items-end justify-between gap-3`}>
        <div>
          <h3 className="font-bold flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-gold-500" /> {ar ? 'الإنذارات والخصومات الإدارية' : 'Warnings & administrative deductions'}
          </h3>
          {policy && (
            <p className="text-xs text-silver-500 mt-1 max-w-3xl leading-relaxed">
              {ar
                ? `التأخير أكثر من ${policy.late_threshold_minutes} دقيقة عن بداية الشيفت: ${policy.late_warning_limit} إنذارات ثم خصم ${daysLabel(policy.repeat_penalty_days)} لكل تكرار. نسيان البصمة: ${policy.missing_punch_warning_limit} إنذار ثم خصم ${daysLabel(policy.repeat_penalty_days)}. الغياب بدون إذن (X): خصم ${daysLabel(policy.absence_penalty_days)}. يبدأ العدّ من جديد كل شهر.`
                : `Late more than ${policy.late_threshold_minutes} min: ${policy.late_warning_limit} warnings, then ${daysLabel(policy.repeat_penalty_days)} per repeat. Missing punch: ${policy.missing_punch_warning_limit} warnings, then ${daysLabel(policy.repeat_penalty_days)}. Absence without permission (X): ${daysLabel(policy.absence_penalty_days)}. Counts reset monthly.`}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className={input} />
          {isStaffView && (
            <select value={filterEmp} onChange={(e) => setFilterEmp(e.target.value)} className={input}>
              <option value="">{ar ? 'كل الموظفين' : 'All employees'}</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.full_name}</option>
              ))}
            </select>
          )}
          {canRecalc && (
            <button type="button" disabled={busy} onClick={recalc} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm disabled:opacity-50">
              <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} /> {ar ? 'مراجعة الحضور الآن' : 'Re-check attendance'}
            </button>
          )}
          {isStaffView && (
            <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm">
              <Download className="w-4 h-4" /> {t.common.exportCsv}
            </button>
          )}
        </div>
      </div>

      {message && (
        <p role="status" className={`text-sm px-3 py-2 rounded-lg ${message.kind === 'ok' ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300'}`}>
          {message.text}
        </p>
      )}

      {!isStaffView && policy && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: ar ? 'إنذارات التأخير' : 'Late warnings', value: `${Math.min(lateCount, policy.late_warning_limit)} / ${policy.late_warning_limit}`, tone: 'text-amber-600' },
            { label: ar ? 'إنذارات البصمة' : 'Punch warnings', value: `${Math.min(punchCount, policy.missing_punch_warning_limit)} / ${policy.missing_punch_warning_limit}`, tone: 'text-amber-600' },
            { label: ar ? 'غياب بدون إذن (X)' : 'Absences (X)', value: String(absenceCount), tone: 'text-rose-600' },
            { label: ar ? 'إجمالي الخصم هذا الشهر' : 'Deducted this month', value: daysLabel(deductionDays), tone: 'text-rose-600' },
          ].map((k) => (
            <div key={k.label} className={`${card} p-4`}>
              <div className="text-xs text-silver-500">{k.label}</div>
              <div className={`text-2xl font-bold mt-1 ${k.tone}`}>{k.value}</div>
            </div>
          ))}
        </div>
      )}

      {isStaffView && summary.length > 0 && !filterEmp && (
        <div className={`${card} p-4`}>
          <h4 className="font-semibold text-sm mb-3">{ar ? 'ملخص الشهر لكل موظف' : 'Monthly summary per employee'}</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {summary.map(([empId, s]) => (
              <button
                key={empId}
                type="button"
                onClick={() => setFilterEmp(empId)}
                className="text-start p-3 rounded-xl border border-silver-200 dark:border-charcoal-700 hover:border-gold-500 transition"
              >
                <div className="font-medium text-sm truncate">{nameOf(empId)}</div>
                <div className="text-xs text-silver-500 mt-1 flex flex-wrap gap-x-3">
                  <span>{ar ? 'تأخير' : 'Late'}: {s.late}</span>
                  <span>{ar ? 'بصمة' : 'Punch'}: {s.punch}</span>
                  <span className={s.absence ? 'text-rose-600 font-bold' : ''}>X: {s.absence}</span>
                  <span className={s.days ? 'text-rose-600 font-semibold' : ''}>{ar ? 'خصم' : 'Deduct'}: {daysLabel(s.days)}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className={`${card} overflow-hidden`}>
        <div className="p-3 border-b border-silver-200 dark:border-charcoal-700 flex items-center justify-between text-sm">
          <span className="font-semibold">{ar ? 'سجل المخالفات' : 'Violations log'}</span>
          <label className="flex items-center gap-1.5 text-xs text-silver-500">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            {ar ? 'إظهار الملغاة تلقائياً' : 'Show auto-cancelled'}
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500">
              <tr>
                {isStaffView && <th className="p-3 text-start">{ar ? 'الموظف' : 'Employee'}</th>}
                <th className="p-3 text-start">{t.common.date}</th>
                <th className="p-3 text-start">{ar ? 'المخالفة' : 'Violation'}</th>
                <th className="p-3 text-start">{ar ? 'الإجراء' : 'Action'}</th>
                <th className="p-3 text-start">{t.common.notes}</th>
                {canWaive && <th className="p-3 text-start">{t.common.actions}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-silver-400">
                    {ar ? 'لا توجد مخالفات في هذا الشهر.' : 'No violations this month.'}
                  </td>
                </tr>
              ) : (
                visible.map((r) => (
                  <tr key={r.id} className={r.status !== 'active' ? 'opacity-60' : ''}>
                    {isStaffView && <td className="p-3 font-medium">{nameOf(r.employee_id)}</td>}
                    <td className="p-3 whitespace-nowrap">
                      {r.work_date}
                      <div className="text-[11px] text-silver-400">
                        {(ar ? DAY_NAMES_AR : DAY_NAMES_EN)[new Date(`${r.work_date}T12:00:00`).getDay()]}
                      </div>
                    </td>
                    <td className="p-3">
                      <span className={`inline-flex items-center gap-1.5 ${r.violation_type === 'absence' ? 'text-rose-700 dark:text-rose-400 font-semibold' : ''}`}>
                        {r.violation_type === 'absence' ? (
                          <span className="w-6 h-6 rounded-md bg-rose-600 text-white font-black flex items-center justify-center text-sm">X</span>
                        ) : (
                          typeIcon(r.violation_type)
                        )}
                        {typeLabel(r.violation_type)}
                        {r.late_minutes ? <span className="text-xs text-silver-500">({r.late_minutes} {ar ? 'د' : 'min'})</span> : null}
                      </span>
                    </td>
                    <td className="p-3">{statusChip(r)}</td>
                    <td className="p-3 text-xs text-silver-500">{r.waive_reason || ''}</td>
                    {canWaive && (
                      <td className="p-3">
                        {r.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => waive(r)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs hover:bg-silver-50 dark:hover:bg-charcoal-800"
                          >
                            <Ban className="w-3.5 h-3.5" /> {ar ? 'إلغاء بعذر' : 'Waive'}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {isHr && policyDraft && (
        <form onSubmit={savePolicy} className={`${card} p-4 space-y-3`}>
          <h4 className="font-semibold text-sm flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-gold-500" /> {ar ? 'لائحة الجزاءات (للشركة)' : 'Company penalty policy'}
          </h4>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
            {(
              [
                ['late_threshold_minutes', ar ? 'حد التأخير (دقائق)' : 'Late threshold (min)', 1],
                ['late_warning_limit', ar ? 'عدد إنذارات التأخير' : 'Late warnings', 1],
                ['missing_punch_warning_limit', ar ? 'عدد إنذارات البصمة' : 'Missing-punch warnings', 1],
                ['repeat_penalty_days', ar ? 'خصم التكرار (يوم)' : 'Repeat penalty (days)', 0.25],
                ['absence_penalty_days', ar ? 'خصم الغياب بدون إذن (يوم)' : 'Absence penalty (days)', 0.25],
                ['overtime_threshold_minutes', ar ? 'الإضافي يُحتسب بعد (دقيقة)' : 'Overtime counted after (min)', 5],
                ['overtime_rate', ar ? 'معامل سعر ساعة الإضافي' : 'Overtime rate multiplier', 0.25],
                ['overtime_max_hours', ar ? 'أقصى إضافي في اليوم (ساعة)' : 'Max overtime per day (h)', 0.5],
              ] as [keyof PayrollPolicy, string, number][]
            ).map(([key, label, step]) => (
              <label key={key} className="space-y-1">
                <span className="block text-xs text-silver-500">{label}</span>
                <input
                  type="number"
                  min={0}
                  step={step}
                  value={Number(policyDraft[key])}
                  onChange={(e) => setPolicyDraft({ ...policyDraft, [key]: Number(e.target.value) })}
                  className={`${input} w-full`}
                />
              </label>
            ))}
            <div className="space-y-1 col-span-2 lg:col-span-1">
              <span className="block text-xs text-silver-500">{ar ? 'أيام الراحة الأسبوعية (لمن ليس له جدول)' : 'Weekly days off (when no schedule)'}</span>
              <div className="flex flex-wrap gap-1">
                {(ar ? DAY_NAMES_AR : DAY_NAMES_EN).map((name, i) => {
                  const on = policyDraft.weekend_days.includes(i);
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() =>
                        setPolicyDraft({
                          ...policyDraft,
                          weekend_days: on ? policyDraft.weekend_days.filter((d) => d !== i) : [...policyDraft.weekend_days, i].sort(),
                        })
                      }
                      className={`px-2 py-1 rounded-lg text-xs border ${on ? 'bg-gold-500 text-charcoal-950 border-gold-500' : 'border-silver-300 dark:border-charcoal-700'}`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={policyDraft.violations_enabled} onChange={(e) => setPolicyDraft({ ...policyDraft, violations_enabled: e.target.checked })} />
              {ar ? 'تفعيل الإنذارات والخصومات التلقائية' : 'Automatic warnings & deductions enabled'}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={policyDraft.overtime_enabled} onChange={(e) => setPolicyDraft({ ...policyDraft, overtime_enabled: e.target.checked })} />
              {ar ? 'تفعيل احتساب العمل الإضافي' : 'Overtime enabled'}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={policyDraft.deduct_short_hours} onChange={(e) => setPolicyDraft({ ...policyDraft, deduct_short_hours: e.target.checked })} />
              {ar ? 'خصم نقص ساعات العمل من الراتب' : 'Deduct missing work hours'}
            </label>
          </div>
          <button type="submit" className="px-4 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-sm font-medium">
            {t.common.save}
          </button>
        </form>
      )}
    </div>
  );
}
