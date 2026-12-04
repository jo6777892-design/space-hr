import { useEffect, useState } from 'react';
import { Banknote, Check, X } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { Employee, SalaryAdvance } from './database';
import { useToastMessage } from './src/components/Toast';
import { fmtDate } from './src/utils/format';

const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700';
const input = 'px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm';

const ERRORS_AR: [string, string][] = [
  ['exceed your monthly salary', 'قيمة السلفة لا يمكن أن تتجاوز راتبك الشهري.'],
  ['already have an advance', 'لديك طلب سلفة لم يتم الرد عليه بعد.'],
  ['2-day window', 'انتهت مهلة اليومين للرد على هذا الطلب.'],
  ['review your own', 'لا يمكنك مراجعة طلبك.'],
  ['no longer pending', 'هذا الطلب لم يعد قيد الانتظار.'],
  ['not linked', 'حسابك غير مرتبط بملف موظف.'],
  ['closed right now', 'طلب السلف مقفول حالياً من المحاسب.'],
  ['only the accountant', 'المحاسب بس هو اللي يقدر يفتح أو يقفل السلف.'],
  ['valid amount', 'أدخل مبلغاً صحيحاً.'],
  ['Not allowed', 'ليس لديك صلاحية لهذا الإجراء.'],
];

/** Salary advance requests: employees ask, the branch manager or company owner answers within 2 days. */
export function AdvancesPanel({ requestsOpen = true }: { requestsOpen?: boolean }) {
  const { profile, employee, locale } = useAuth();
  const ar = locale === 'ar';
  const role = profile?.role;
  const canReview = role === 'hr' || role === 'manager';
  const isStaff = canReview || role === 'accountant';
  const canRequest = !!employee && requestsOpen;

  const [rows, setRows] = useState<SalaryAdvance[]>([]);
  const [employees, setEmployees] = useState<Pick<Employee, 'id' | 'full_name'>[]>([]);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  useToastMessage(message);
  const [, setTick] = useState(0);

  const showError = (raw: string) => {
    const hit = ar ? ERRORS_AR.find(([k]) => raw.includes(k)) : undefined;
    setMessage({ kind: 'error', text: hit ? hit[1] : raw });
  };

  const load = async () => {
    const [{ data }, { data: emps }] = await Promise.all([
      supabase.from('salary_advances').select('*').order('requested_at', { ascending: false }).limit(200),
      supabase.from('employees').select('id, full_name'),
    ]);
    setRows((data as SalaryAdvance[]) || []);
    setEmployees((emps as Pick<Employee, 'id' | 'full_name'>[]) || []);
  };

  useEffect(() => {
    load();
    const timer = window.setInterval(() => {
      setTick((t) => t + 1);
      load();
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  const request = async () => {
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.rpc('request_salary_advance', { p_amount: Number(amount), p_reason: reason || null });
    setBusy(false);
    if (error) return showError(error.message);
    setAmount('');
    setReason('');
    setMessage({ kind: 'ok', text: ar ? 'تم إرسال الطلب للمدير. لازم يرد خلال يومين وإلا يُلغى تلقائياً.' : 'Sent. The manager has 2 days to answer.' });
    load();
  };

  const cancel = async (id: string) => {
    const { error } = await supabase.rpc('cancel_salary_advance', { p_id: id });
    if (error) showError(error.message);
    load();
  };

  const review = async (row: SalaryAdvance, decision: 'approved' | 'rejected') => {
    setMessage(null);
    const notes = decision === 'rejected' ? window.prompt(ar ? 'سبب الرفض (اختياري):' : 'Reason (optional):') ?? undefined : undefined;
    const { error } = await supabase.rpc('review_salary_advance', { p_id: row.id, p_decision: decision, p_notes: notes || null });
    if (error) showError(error.message);
    else setMessage({ kind: 'ok', text: decision === 'approved' ? (ar ? 'تمت الموافقة وإبلاغ الموظف والمحاسب.' : 'Approved; employee and accountant notified.') : (ar ? 'تم الرفض.' : 'Rejected.') });
    load();
  };

  const nameOf = (id: string) => employees.find((e) => e.id === id)?.full_name || '—';
  const remaining = (expires: string) => {
    const ms = new Date(expires).getTime() - Date.now();
    if (ms <= 0) return ar ? 'انتهت المهلة' : 'Expired';
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    return ar ? `متبقي ${h} س ${m} د` : `${h}h ${m}m left`;
  };

  const chip = (s: SalaryAdvance['status']) => {
    const map = {
      pending: ['bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300', ar ? 'بانتظار الرد' : 'Pending'],
      approved: ['bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300', ar ? 'موافق عليها' : 'Approved'],
      rejected: ['bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300', ar ? 'مرفوضة' : 'Rejected'],
      expired: ['bg-silver-100 text-silver-600', ar ? 'انتهت المهلة' : 'Expired'],
      cancelled: ['bg-silver-100 text-silver-600', ar ? 'ألغاها الموظف' : 'Cancelled'],
    } as const;
    const [cls, label] = map[s];
    return <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${cls}`}>{label}</span>;
  };

  const pending = rows.filter((r) => r.status === 'pending').length;
  const money = (n: number) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

  return (
    <div className={`${card} overflow-hidden`}>
      <div className="p-4 border-b border-silver-200 dark:border-charcoal-700 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold flex items-center gap-2">
          <Banknote className="w-5 h-5 text-gold-500" /> {ar ? 'السُّلف' : 'Salary advances'}
          {pending > 0 && <span className="px-2 py-0.5 rounded-full text-xs bg-amber-500 text-white">{pending}</span>}
        </h3>
        <p className="text-xs text-silver-500">
          {ar
            ? 'المدير يرد على طلب السلفة خلال يومين فقط، وبعدها يُلغى الطلب تلقائياً. السلفة المعتمدة تُخصم من راتب الشهر.'
            : 'The manager must answer within 2 days or the request expires. Approved advances are deducted from the month’s pay.'}
        </p>
      </div>


      {canRequest && (
        <div className="p-4 flex flex-wrap items-end gap-2 border-b border-silver-100 dark:border-charcoal-800">
          <input type="number" min="1" className={`${input} w-40`} placeholder={ar ? 'المبلغ (ج.م)' : 'Amount'} value={amount} onChange={(e) => setAmount(e.target.value)} />
          <input className={`${input} flex-1 min-w-[12rem]`} placeholder={ar ? 'السبب (اختياري)' : 'Reason (optional)'} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="button" disabled={busy || !amount || Number(amount) <= 0} onClick={request}
            className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold disabled:opacity-50">
            {ar ? 'طلب سلفة' : 'Request advance'}
          </button>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500">
            <tr>
              {isStaff && <th className="p-3 text-start">{ar ? 'الموظف' : 'Employee'}</th>}
              <th className="p-3 text-start">{ar ? 'المبلغ' : 'Amount'}</th>
              <th className="p-3 text-start">{ar ? 'السبب' : 'Reason'}</th>
              <th className="p-3 text-start">{ar ? 'تاريخ الطلب' : 'Requested'}</th>
              <th className="p-3 text-start">{ar ? 'الحالة' : 'Status'}</th>
              <th className="p-3 text-start">{ar ? 'الإجراء' : 'Action'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
            {rows.length === 0 ? (
              <tr><td colSpan={6} className="p-6 text-center text-silver-400">{ar ? 'لا توجد طلبات سلف.' : 'No advance requests.'}</td></tr>
            ) : (
              rows.map((r) => {
                const mine = r.employee_id === employee?.id;
                return (
                  <tr key={r.id}>
                    {isStaff && <td className="p-3 font-medium">{nameOf(r.employee_id)}</td>}
                    <td className="p-3 font-semibold">{money(r.amount)}</td>
                    <td className="p-3 text-silver-500">{r.reason || '—'}</td>
                    <td className="p-3">{fmtDate(r.requested_at, ar)}</td>
                    <td className="p-3">
                      {chip(r.status)}
                      {r.status === 'pending' && <div className="text-[11px] text-amber-600 mt-1">{remaining(r.expires_at)}</div>}
                      {r.status === 'approved' && r.deduct_month && (
                        <div className="text-[11px] text-silver-500 mt-1">{ar ? `تُخصم من راتب ${r.deduct_month}/${r.deduct_year}` : `Deducted ${r.deduct_month}/${r.deduct_year}`}</div>
                      )}
                      {r.review_notes && <div className="text-[11px] text-silver-500 mt-1">{r.review_notes}</div>}
                    </td>
                    <td className="p-3">
                      {r.status === 'pending' && canReview && !mine && (
                        <div className="flex gap-1">
                          <button type="button" onClick={() => review(r, 'approved')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs">
                            <Check className="w-3.5 h-3.5" /> {ar ? 'موافقة' : 'Approve'}
                          </button>
                          <button type="button" onClick={() => review(r, 'rejected')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300 text-rose-700 text-xs">
                            <X className="w-3.5 h-3.5" /> {ar ? 'رفض' : 'Reject'}
                          </button>
                        </div>
                      )}
                      {r.status === 'pending' && mine && (
                        <button type="button" onClick={() => cancel(r.id)} className="px-2.5 py-1 rounded-lg border border-silver-300 text-xs">
                          {ar ? 'إلغاء الطلب' : 'Cancel'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
