import { useEffect, useState } from 'react';
import { Check, Timer, X } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { Employee, OvertimeRequest } from './database';

const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700';

export function OvertimePanel() {
  const { profile, company, locale } = useAuth();
  const ar = locale === 'ar';
  const canReview = profile?.role === 'hr' || profile?.role === 'manager';
  const isStaff = canReview || profile?.role === 'accountant';
  const tz = company?.timezone || 'Africa/Cairo';

  const [rows, setRows] = useState<OvertimeRequest[]>([]);
  const [employees, setEmployees] = useState<Pick<Employee, 'id' | 'full_name'>[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const since = new Date(Date.now() - 62 * 86400000).toISOString().slice(0, 10);
    const [{ data }, { data: emps }] = await Promise.all([
      supabase.from('overtime_requests').select('*').neq('status', 'void').gte('work_date', since)
        .order('work_date', { ascending: false }).limit(200),
      supabase.from('employees').select('id, full_name'),
    ]);
    setRows((data as OvertimeRequest[]) || []);
    setEmployees((emps as Pick<Employee, 'id' | 'full_name'>[]) || []);
  };

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 60000);
    return () => window.clearInterval(timer);
  }, []);

  const review = async (row: OvertimeRequest, decision: 'approved' | 'rejected') => {
    setError(null);
    const notes = decision === 'rejected'
      ? window.prompt(ar ? 'سبب الرفض (اختياري):' : 'Reason (optional):') ?? undefined
      : undefined;
    const { error: err } = await supabase.rpc('review_overtime', { p_request_id: row.id, p_decision: decision, p_notes: notes || null });
    if (err) setError(err.message);
    load();
  };

  const time = (v: string | null) =>
    v ? new Date(v).toLocaleTimeString(ar ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }) : '—';
  const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.full_name || '—';

  if (rows.length === 0 && !isStaff) return null;

  const statusChip = (s: OvertimeRequest['status']) => {
    const map = {
      pending: ['bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300', ar ? 'بانتظار الموافقة' : 'Pending'],
      approved: ['bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300', ar ? 'موافق عليه' : 'Approved'],
      rejected: ['bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300', ar ? 'مرفوض' : 'Rejected'],
      void: ['bg-silver-100 text-silver-600', ar ? 'ملغى' : 'Void'],
    } as const;
    const [cls, label] = map[s];
    return <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${cls}`}>{label}</span>;
  };

  const pending = rows.filter((r) => r.status === 'pending').length;

  return (
    <div className={`${card} overflow-hidden`}>
      <div className="p-4 border-b border-silver-200 dark:border-charcoal-700 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold flex items-center gap-2">
          <Timer className="w-5 h-5 text-gold-500" /> {ar ? 'العمل الإضافي' : 'Overtime'}
          {pending > 0 && <span className="px-2 py-0.5 rounded-full text-xs bg-amber-500 text-white">{pending}</span>}
        </h3>
        <p className="text-xs text-silver-500">
          {ar
            ? 'يُحتسب الإضافي بعد أول 30 دقيقة من نهاية الشيفت، بسعر الساعة الأساسي، وبعد موافقة المدير فقط.'
            : 'Counted after the first 30 minutes past the shift end, at the base hourly rate, only once a manager approves.'}
        </p>
      </div>
      {error && <p className="m-3 text-sm px-3 py-2 rounded-lg bg-rose-50 text-rose-800">{error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500">
            <tr>
              {isStaff && <th className="p-3 text-start">{ar ? 'الموظف' : 'Employee'}</th>}
              <th className="p-3 text-start">{ar ? 'التاريخ' : 'Date'}</th>
              <th className="p-3 text-start">{ar ? 'نهاية الشيفت' : 'Shift end'}</th>
              <th className="p-3 text-start">{ar ? 'الانصراف' : 'Check-out'}</th>
              <th className="p-3 text-start">{ar ? 'بعد الشيفت' : 'After shift'}</th>
              <th className="p-3 text-start">{ar ? 'الإضافي المحتسب' : 'Payable'}</th>
              <th className="p-3 text-start">{ar ? 'الحالة' : 'Status'}</th>
              {canReview && <th className="p-3 text-start">{ar ? 'الإجراء' : 'Action'}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
            {rows.length === 0 ? (
              <tr><td colSpan={8} className="p-6 text-center text-silver-400">{ar ? 'لا يوجد عمل إضافي.' : 'No overtime.'}</td></tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id}>
                  {isStaff && <td className="p-3 font-medium">{nameOf(r.employee_id)}</td>}
                  <td className="p-3">{r.work_date}</td>
                  <td className="p-3">{time(r.shift_end)}</td>
                  <td className="p-3">
                    {r.check_out ? time(r.check_out) : (
                      <span className="inline-flex items-center gap-1 text-amber-600 font-semibold">
                        <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" /> {ar ? 'ما زال يعمل' : 'Still working'}
                      </span>
                    )}
                  </td>
                  <td className="p-3">{hm(r.total_minutes)}</td>
                  <td className="p-3 font-semibold">{hm(r.payable_minutes)}</td>
                  <td className="p-3">
                    {statusChip(r.status)}
                    {r.review_notes && <div className="text-[11px] text-silver-500 mt-1">{r.review_notes}</div>}
                  </td>
                  {canReview && (
                    <td className="p-3">
                      {r.status !== 'void' && (
                        <div className="flex gap-1">
                          {r.status !== 'approved' && (
                            <button type="button" onClick={() => review(r, 'approved')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs">
                              <Check className="w-3.5 h-3.5" /> {ar ? 'موافقة' : 'Approve'}
                            </button>
                          )}
                          {r.status !== 'rejected' && (
                            <button type="button" onClick={() => review(r, 'rejected')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300 text-rose-700 text-xs">
                              <X className="w-3.5 h-3.5" /> {ar ? 'رفض' : 'Reject'}
                            </button>
                          )}
                        </div>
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
  );
}
