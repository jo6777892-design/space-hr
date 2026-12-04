import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Check, ChevronLeft, ChevronRight, History, Lock, Send, Undo2, X } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import {
  Employee,
  EmployeeSchedule,
  ScheduleChangeItem,
  ScheduleChangeLog,
  ScheduleChangeRequest,
  Shift,
} from './database';

type CellValue = { shift_id: string | null; is_day_off: boolean };
type ProfileName = { id: string; full_name: string };

const pad = (n: number) => String(n).padStart(2, '0');
const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const startOfWeek = (d: Date) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  // week starts on Saturday (getDay: Sat = 6)
  return addDays(x, -((x.getDay() + 1) % 7));
};
const cellKey = (employeeId: string, date: string) => `${employeeId}|${date}`;
const valueToken = (v: CellValue | undefined) =>
  !v ? 'clear' : v.is_day_off ? 'off' : v.shift_id ? `s:${v.shift_id}` : 'clear';
const tokenToValue = (token: string): CellValue =>
  token === 'off'
    ? { shift_id: null, is_day_off: true }
    : token.startsWith('s:')
    ? { shift_id: token.slice(2), is_day_off: false }
    : { shift_id: null, is_day_off: false };

export function SchedulesPage() {
  const { profile, employee, locale } = useAuth();
  const ar = locale === 'ar';
  const role = profile?.role;
  const canEditOthers = role === 'hr' || role === 'manager';
  const canRequest = canEditOthers || role === 'employee' || role === 'cashier';

  const [weekStart, setWeekStart] = useState<Date>(() => startOfWeek(new Date()));
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [schedules, setSchedules] = useState<Record<string, CellValue>>({});
  const [staged, setStaged] = useState<Record<string, CellValue>>({});
  const [requests, setRequests] = useState<ScheduleChangeRequest[]>([]);
  const [log, setLog] = useState<ScheduleChangeLog[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [isApprover, setIsApprover] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showLog, setShowLog] = useState(false);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const weekFrom = toIso(days[0]);
  const weekTo = toIso(days[6]);
  const today = toIso(new Date());

  const shiftById = useMemo(() => Object.fromEntries(shifts.map((s) => [s.id, s])), [shifts]);
  const employeeById = useMemo(() => Object.fromEntries(employees.map((e) => [e.id, e])), [employees]);

  const visibleEmployees = useMemo(() => {
    const list = employees.filter((e) => e.is_active);
    if (!canEditOthers && employee) {
      return list.filter((e) => e.id === employee.id);
    }
    return list.sort((a, b) => a.employee_code.localeCompare(b.employee_code));
  }, [employees, employee, canEditOthers]);

  const loadStatic = async () => {
    const [{ data: emps }, { data: sh }, { data: approver }, { data: profs }] = await Promise.all([
      supabase.from('employees').select('*'),
      supabase.from('shifts').select('*').order('start_time'),
      supabase.rpc('is_schedule_approver'),
      supabase.from('profiles').select('id, full_name'),
    ]);
    setEmployees((emps as Employee[]) || []);
    setShifts((sh as Shift[]) || []);
    setIsApprover(approver === true);
    setNames(Object.fromEntries(((profs as ProfileName[]) || []).map((p) => [p.id, p.full_name])));
  };

  const loadWeek = async () => {
    const { data } = await supabase
      .from('employee_schedules')
      .select('*')
      .gte('work_date', weekFrom)
      .lte('work_date', weekTo);
    const map: Record<string, CellValue> = {};
    ((data as EmployeeSchedule[]) || []).forEach((s) => {
      map[cellKey(s.employee_id, s.work_date)] = { shift_id: s.shift_id, is_day_off: s.is_day_off };
    });
    setSchedules(map);
  };

  const loadRequests = async () => {
    const [{ data: reqs }, { data: lg }] = await Promise.all([
      supabase.from('schedule_change_requests').select('*').order('created_at', { ascending: false }).limit(40),
      supabase.from('schedule_change_log').select('*').order('created_at', { ascending: false }).limit(50),
    ]);
    setRequests((reqs as ScheduleChangeRequest[]) || []);
    setLog((lg as ScheduleChangeLog[]) || []);
  };

  useEffect(() => {
    loadStatic();
    loadRequests();
  }, []);

  useEffect(() => {
    loadWeek();
  }, [weekFrom]);

  const describe = (v: CellValue | undefined | null) => {
    if (!v || (!v.is_day_off && !v.shift_id)) return '—';
    if (v.is_day_off) return ar ? 'راحة' : 'Day off';
    const s = v.shift_id ? shiftById[v.shift_id] : null;
    return s ? s.name : ar ? 'وردية' : 'Shift';
  };

  const canEditCell = (employeeId: string) =>
    canRequest && (canEditOthers || employeeId === employee?.id);

  const setCell = (employeeId: string, date: string, token: string) => {
    const key = cellKey(employeeId, date);
    setStaged((prev) => {
      const next = { ...prev };
      if (token === valueToken(schedules[key])) {
        delete next[key];
      } else {
        next[key] = tokenToValue(token);
      }
      return next;
    });
  };

  const stagedCount = Object.keys(staged).length;
  const appliesDirectly = role === 'manager' || (role === 'hr' && isApprover);

  const submit = async () => {
    if (!stagedCount) return;
    setSaving(true);
    setMessage(null);
    const items: ScheduleChangeItem[] = Object.entries(staged).map(([key, v]) => {
      const [employee_id, work_date] = key.split('|');
      return { employee_id, work_date, shift_id: v.shift_id, is_day_off: v.is_day_off };
    });
    const { data, error } = await supabase.rpc('submit_schedule_change', {
      p_items: items,
      p_reason: reason.trim() || null,
    });
    setSaving(false);
    if (error) {
      setMessage({ type: 'err', text: error.message });
      return;
    }
    const status = (data as { status?: string } | null)?.status;
    setStaged({});
    setReason('');
    setMessage({
      type: 'ok',
      text:
        status === 'approved'
          ? ar
            ? 'تم حفظ التعديلات وتسجيلها في سجل التغييرات وإشعار المعنيين.'
            : 'Changes saved, logged and notified.'
          : ar
          ? 'تم إرسال التعديلات للمدير. لن يتغير الجدول إلا بعد موافقته.'
          : 'Sent to the manager. The schedule changes only after approval.',
    });
    await Promise.all([loadWeek(), loadRequests()]);
  };

  const review = async (id: string, decision: 'approved' | 'rejected') => {
    let notes: string | null = null;
    if (decision === 'rejected') {
      notes = window.prompt(ar ? 'سبب الرفض (اختياري):' : 'Rejection reason (optional):') ?? null;
    }
    setMessage(null);
    const { error } = await supabase.rpc('review_schedule_change', {
      p_request_id: id,
      p_decision: decision,
      p_notes: notes,
    });
    if (error) {
      setMessage({ type: 'err', text: error.message });
      return;
    }
    setMessage({
      type: 'ok',
      text: decision === 'approved' ? (ar ? 'تمت الموافقة وتطبيق التعديل.' : 'Approved and applied.') : ar ? 'تم رفض الطلب.' : 'Request rejected.',
    });
    await Promise.all([loadWeek(), loadRequests()]);
  };

  const cancel = async (id: string) => {
    const { error } = await supabase.rpc('cancel_schedule_change', { p_request_id: id });
    if (error) setMessage({ type: 'err', text: error.message });
    await loadRequests();
  };

  const pending = requests.filter((r) => r.status === 'pending');
  const recent = requests.filter((r) => r.status !== 'pending').slice(0, 10);
  const dayName = (d: Date) => d.toLocaleDateString(ar ? 'ar-EG' : 'en-GB', { weekday: 'short' });
  const dayNum = (d: Date) => d.toLocaleDateString(ar ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'numeric' });
  const empName = (id: string) => employeeById[id]?.full_name || (ar ? 'موظف' : 'Employee');
  const statusBadge = (s: string) =>
    s === 'approved'
      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
      : s === 'rejected'
      ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
      : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300';
  const statusLabel = (s: string) =>
    s === 'approved' ? (ar ? 'معتمد' : 'Approved') : s === 'rejected' ? (ar ? 'مرفوض' : 'Rejected') : ar ? 'بانتظار المدير' : 'Pending';

  const cardCls = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 shadow-xs';

  return (
    <div className="space-y-5">
      <div className={`${cardCls} p-4 flex flex-col md:flex-row md:items-center justify-between gap-3`}>
        <div>
          <h2 className="text-lg font-bold flex items-center gap-2">
            <CalendarDays className="w-5 h-5 text-gold-500" />
            {ar ? 'جداول عمل الموظفين' : 'Employee work schedules'}
          </h2>
          <p className="text-xs text-silver-500 mt-1 flex items-center gap-1">
            <Lock className="w-3.5 h-3.5" />
            {ar
              ? 'أي تغيير في الجدول لا يُطبّق إلا بموافقة المدير، وكل تعديل يُسجَّل باسم من طلبه ومن وافق عليه.'
              : 'No schedule change takes effect without manager approval; every change is logged.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setWeekStart(addDays(weekStart, -7))}
            className="p-2 rounded-xl border border-silver-300 dark:border-charcoal-700"
            aria-label="previous week"
          >
            {ar ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setWeekStart(startOfWeek(new Date()))}
            className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 text-xs font-semibold"
          >
            {ar ? 'هذا الأسبوع' : 'This week'}
          </button>
          <button
            type="button"
            onClick={() => setWeekStart(addDays(weekStart, 7))}
            className="p-2 rounded-xl border border-silver-300 dark:border-charcoal-700"
            aria-label="next week"
          >
            {ar ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
          <span className="text-xs text-silver-500 ms-2" dir="ltr">
            {weekFrom} → {weekTo}
          </span>
        </div>
      </div>

      {message && (
        <div
          className={`p-3 rounded-xl text-xs font-medium border ${
            message.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
          }`}
        >
          {message.text}
        </div>
      )}

      {role === 'hr' && isApprover && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs">
          {ar
            ? 'لا يوجد حساب مدير في الشركة حاليًا، لذلك تُعتمد تعديلات الموارد البشرية مباشرة وتُسجَّل. بمجرد إضافة موظف بصلاحية "مدير" ستحتاج كل التعديلات لموافقته.'
            : 'There is no manager account yet, so HR changes apply directly and are logged. Once a "manager" user exists, every change will need their approval.'}
        </div>
      )}

      <div className={`${cardCls} overflow-x-auto`}>
        <table className="w-full text-xs min-w-[760px]">
          <thead>
            <tr className="bg-silver-50 dark:bg-charcoal-800/60 text-silver-600 dark:text-silver-300">
              <th className="p-3 text-start font-semibold sticky start-0 bg-silver-50 dark:bg-charcoal-800">
                {ar ? 'الموظف' : 'Employee'}
              </th>
              {days.map((d) => {
                const iso = toIso(d);
                return (
                  <th key={iso} className={`p-2 font-semibold text-center ${iso === today ? 'text-gold-600 dark:text-gold-400' : ''}`}>
                    <div>{dayName(d)}</div>
                    <div className="font-normal text-[11px]">{dayNum(d)}</div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibleEmployees.length === 0 && (
              <tr>
                <td colSpan={8} className="p-6 text-center text-silver-500">
                  {ar ? 'لا يوجد موظفون لعرضهم.' : 'No employees to show.'}
                </td>
              </tr>
            )}
            {visibleEmployees.map((emp) => (
              <tr key={emp.id} className="border-t border-silver-100 dark:border-charcoal-800">
                <td className="p-3 sticky start-0 bg-white dark:bg-charcoal-900">
                  <div className="font-semibold">{emp.full_name}</div>
                  <div className="text-[11px] text-silver-500">{emp.employee_code}</div>
                </td>
                {days.map((d) => {
                  const iso = toIso(d);
                  const key = cellKey(emp.id, iso);
                  const current = schedules[key];
                  const changed = key in staged;
                  const shown = changed ? staged[key] : current;
                  const editable = canEditCell(emp.id) && iso >= toIso(addDays(new Date(), -31));
                  const tone = shown?.is_day_off
                    ? 'bg-silver-100 dark:bg-charcoal-800 text-silver-500'
                    : shown?.shift_id
                    ? 'bg-gold-50 dark:bg-gold-900/30 text-gold-800 dark:text-gold-300'
                    : 'text-silver-400';
                  return (
                    <td key={iso} className="p-1.5 text-center">
                      {editable ? (
                        <select
                          value={valueToken(shown)}
                          onChange={(e) => setCell(emp.id, iso, e.target.value)}
                          title={changed ? `${ar ? 'الحالي' : 'Current'}: ${describe(current)}` : undefined}
                          className={`w-full rounded-lg px-1.5 py-1.5 text-[11px] font-semibold border ${
                            changed ? 'border-amber-400 ring-2 ring-amber-300/60' : 'border-transparent'
                          } ${tone}`}
                        >
                          <option value="clear">—</option>
                          <option value="off">{ar ? 'راحة' : 'Day off'}</option>
                          {shifts.map((s) => (
                            <option key={s.id} value={`s:${s.id}`}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className={`rounded-lg px-1.5 py-1.5 text-[11px] font-semibold ${tone}`}>{describe(current)}</div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canRequest && (
        <div className={`${cardCls} p-4 flex flex-col md:flex-row md:items-center gap-3`}>
          <div className="text-xs text-silver-600 dark:text-silver-300 whitespace-nowrap">
            {ar ? `تعديلات غير محفوظة: ${stagedCount}` : `Unsaved changes: ${stagedCount}`}
          </div>
          <input
            type="text"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder={ar ? 'سبب التعديل (يظهر للمدير)' : 'Reason (shown to the manager)'}
            className="flex-1 px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
          />
          <button
            type="button"
            disabled={!stagedCount || saving}
            onClick={() => setStaged({})}
            className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 text-xs font-semibold disabled:opacity-40 flex items-center gap-1"
          >
            <Undo2 className="w-4 h-4" />
            {ar ? 'تراجع' : 'Discard'}
          </button>
          <button
            type="button"
            disabled={!stagedCount || saving}
            onClick={submit}
            className="px-4 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-xs font-bold disabled:opacity-40 flex items-center gap-1.5"
          >
            <Send className="w-4 h-4" />
            {saving
              ? ar
                ? 'جارٍ الإرسال...'
                : 'Sending...'
              : appliesDirectly
              ? ar
                ? 'حفظ واعتماد التعديلات'
                : 'Save & approve'
              : ar
              ? 'إرسال للمدير للموافقة'
              : 'Send to manager for approval'}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className={`${cardCls} p-4 space-y-3`}>
          <h3 className="font-bold text-sm">
            {ar ? 'طلبات تعديل بانتظار المدير' : 'Requests awaiting the manager'} ({pending.length})
          </h3>
          {pending.length === 0 && <p className="text-xs text-silver-500">{ar ? 'لا توجد طلبات معلّقة.' : 'No pending requests.'}</p>}
          {pending.map((r) => (
            <div key={r.id} className="rounded-xl border border-silver-200 dark:border-charcoal-700 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold">{(r.requested_by && names[r.requested_by]) || (ar ? 'مستخدم' : 'User')}</span>
                <span className="text-silver-500" dir="ltr">
                  {new Date(r.created_at).toLocaleString(ar ? 'ar-EG' : 'en-GB')}
                </span>
              </div>
              {r.reason && <p className="text-xs text-silver-600 dark:text-silver-300">{r.reason}</p>}
              <ul className="text-[11px] space-y-0.5 max-h-36 overflow-y-auto">
                {r.items.map((it, i) => (
                  <li key={i}>
                    {empName(it.employee_id)} — <span dir="ltr">{it.work_date}</span>: {' '}
                    <b>{describe(it)}</b>
                  </li>
                ))}
              </ul>
              <div className="flex gap-2">
                {isApprover && r.requested_by !== profile?.id && (
                  <>
                    <button
                      type="button"
                      onClick={() => review(r.id, 'approved')}
                      className="flex-1 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1"
                    >
                      <Check className="w-4 h-4" />
                      {ar ? 'موافقة' : 'Approve'}
                    </button>
                    <button
                      type="button"
                      onClick={() => review(r.id, 'rejected')}
                      className="flex-1 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold flex items-center justify-center gap-1"
                    >
                      <X className="w-4 h-4" />
                      {ar ? 'رفض' : 'Reject'}
                    </button>
                  </>
                )}
                {r.requested_by === profile?.id && (
                  <button
                    type="button"
                    onClick={() => cancel(r.id)}
                    className="py-1.5 px-3 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs font-semibold"
                  >
                    {ar ? 'سحب الطلب' : 'Withdraw'}
                  </button>
                )}
              </div>
            </div>
          ))}

          {recent.length > 0 && (
            <div className="pt-2 border-t border-silver-100 dark:border-charcoal-800 space-y-1.5">
              <h4 className="text-xs font-semibold text-silver-500">{ar ? 'آخر الطلبات' : 'Recent requests'}</h4>
              {recent.map((r) => (
                <div key={r.id} className="flex items-center justify-between text-[11px] gap-2">
                  <span className="truncate">
                    {(r.requested_by && names[r.requested_by]) || '—'} · {r.items.length} {ar ? 'خانة' : 'cells'}
                    {r.review_notes ? ` · ${r.review_notes}` : ''}
                  </span>
                  <span className={`px-2 py-0.5 rounded-full font-semibold ${statusBadge(r.status)}`}>{statusLabel(r.status)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={`${cardCls} p-4 space-y-3`}>
          <button type="button" onClick={() => setShowLog(!showLog)} className="font-bold text-sm flex items-center gap-2">
            <History className="w-4 h-4 text-gold-500" />
            {ar ? 'سجل التغييرات' : 'Change log'} ({log.length})
          </button>
          {(showLog ? log : log.slice(0, 8)).map((l) => (
            <div key={l.id} className="text-[11px] border-b border-silver-100 dark:border-charcoal-800 pb-1.5">
              <div>
                <b>{empName(l.employee_id)}</b> — <span dir="ltr">{l.work_date}</span>:{' '}
                {describe({ shift_id: l.old_shift_id, is_day_off: !!l.old_day_off })} ←{' '}
                <b>{describe({ shift_id: l.new_shift_id, is_day_off: !!l.new_day_off })}</b>
              </div>
              <div className="text-silver-500">
                {ar ? 'طلب' : 'By'}: {(l.requested_by && names[l.requested_by]) || '—'} · {ar ? 'اعتمد' : 'Approved'}:{' '}
                {(l.approved_by && names[l.approved_by]) || '—'} ·{' '}
                <span dir="ltr">{new Date(l.created_at).toLocaleString(ar ? 'ar-EG' : 'en-GB')}</span>
              </div>
            </div>
          ))}
          {log.length === 0 && <p className="text-xs text-silver-500">{ar ? 'لا توجد تغييرات بعد.' : 'No changes yet.'}</p>}
        </div>
      </div>
    </div>
  );
}
