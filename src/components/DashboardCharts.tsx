import { useEffect, useMemo, useState } from 'react';
import { Award, Medal, Target, Timer, TrendingDown } from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { canAccessPage } from '../config/rbac';
import { fmtDate, fmtDuration, fmtMoney, fmtNumber } from '../utils/format';
import { Avatar, Skeleton } from './Feedback';

type Log = { work_date: string; status: string; branch_id: string | null; employee_id: string; check_in: string | null; check_out: string | null };
type Star = { employee_id: string; full_name: string; job_title: string | null; branch_name: string | null; present_days: number; late_days: number; absent_days: number; score: number };

// Status colours (reserved for attendance state, always shown with a legend + text labels).
const STATUS = [
  { key: 'present', ar: 'حاضر', en: 'Present', cls: 'bg-emerald-500', hex: '#10B981' },
  { key: 'late', ar: 'متأخر', en: 'Late', cls: 'bg-amber-500', hex: '#F59E0B' },
  { key: 'absent', ar: 'غياب / بصمة ناقصة', en: 'Absent / missing', cls: 'bg-rose-500', hex: '#F43F5E' },
] as const;

const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-5';

const isoDay = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);

export function DashboardCharts() {
  const { profile, company, employee, locale } = useAuth();
  const ar = locale === 'ar';
  const role = profile?.role || 'employee';
  const tz = company?.timezone || 'Africa/Cairo';
  const isStaffView = role === 'hr' || role === 'manager' || role === 'accountant';
  const showSales = canAccessPage(role, 'sales') && role !== 'employee';

  const [loading, setLoading] = useState(true);
  const [logs, setLogs] = useState<Log[]>([]);
  const [monthLogs, setMonthLogs] = useState<{ status: string; branch_id: string | null }[]>([]);
  const [branches, setBranches] = useState<Record<string, string>>({});
  const [sales, setSales] = useState<{ sum: number; target: number } | null>(null);
  const [stars, setStars] = useState<Star[]>([]);
  const [hover, setHover] = useState<number | null>(null);

  const days = useMemo(() => {
    const out: string[] = [];
    for (let i = 6; i >= 0; i--) out.push(isoDay(new Date(Date.now() - i * 86400000), tz));
    return out;
  }, [tz]);

  useEffect(() => {
    if (!profile || role === 'owner') return;
    const monthStart = `${days[6].slice(0, 7)}-01`;
    const [y, m] = days[6].split('-').map(Number);
    const load = async () => {
      setLoading(true);
      let weekQuery = supabase
        .from('attendance_logs')
        .select('work_date, status, branch_id, employee_id, check_in, check_out')
        .gte('work_date', days[0])
        .lte('work_date', days[6]);
      if (!isStaffView && employee) weekQuery = weekQuery.eq('employee_id', employee.id);

      const tasks: PromiseLike<unknown>[] = [
        weekQuery.then(({ data }) => setLogs((data as Log[]) || [])),
        supabase.rpc('employee_of_month').then(({ data }) => setStars((data as Star[]) || [])),
      ];
      if (isStaffView) {
        tasks.push(
          supabase.from('attendance_logs').select('status, branch_id').gte('work_date', monthStart).lte('work_date', days[6])
            .then(({ data }) => setMonthLogs((data as { status: string; branch_id: string | null }[]) || [])),
          supabase.from('branches').select('id, name').then(({ data }) => {
            const map: Record<string, string> = {};
            ((data as { id: string; name: string }[]) || []).forEach((b) => (map[b.id] = b.name));
            setBranches(map);
          })
        );
      }
      if (showSales) {
        tasks.push(
          Promise.all([
            supabase.from('branch_sales_entries').select('amount').gte('sale_date', monthStart).lte('sale_date', days[6]),
            supabase.from('branch_sales_targets').select('target_amount').eq('period_year', y).eq('period_month', m),
          ]).then(([e, t]) => {
            const sum = ((e.data as { amount: number }[]) || []).reduce((a, r) => a + Number(r.amount || 0), 0);
            const target = ((t.data as { target_amount: number }[]) || []).reduce((a, r) => a + Number(r.target_amount || 0), 0);
            setSales(target > 0 || sum > 0 ? { sum, target } : null);
          })
        );
      }
      await Promise.all(tasks);
      setLoading(false);
    };
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id, employee?.id, days[6]]);

  if (!profile || role === 'owner') return null;

  if (loading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className={`${card} lg:col-span-2 space-y-3`}>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-44 w-full" />
        </div>
        <div className={`${card} space-y-3`}>
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      </div>
    );
  }

  // ---------- 7-day attendance (staff) / my hours (employee)
  const perDay = days.map((d) => {
    const dayLogs = logs.filter((l) => l.work_date === d);
    return {
      day: d,
      present: dayLogs.filter((l) => l.status === 'present').length,
      late: dayLogs.filter((l) => l.status === 'late').length,
      absent: dayLogs.filter((l) => l.status === 'absent' || l.status === 'missing_punch').length,
      hours: dayLogs.reduce((a, l) => (l.check_in && l.check_out ? a + (Date.parse(l.check_out) - Date.parse(l.check_in)) : a), 0),
    };
  });
  const dayShort = (d: string) =>
    new Date(`${d}T12:00:00`).toLocaleDateString(ar ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'short' });

  const monthTotal = monthLogs.length;
  const monthLate = monthLogs.filter((l) => l.status === 'late').length;
  const lateRate = monthTotal ? Math.round((monthLate / monthTotal) * 100) : 0;
  const branchRows = Object.entries(
    monthLogs.reduce<Record<string, { ok: number; total: number }>>((acc, l) => {
      if (!l.branch_id) return acc;
      acc[l.branch_id] = acc[l.branch_id] || { ok: 0, total: 0 };
      acc[l.branch_id].total += 1;
      if (l.status === 'present' || l.status === 'late') acc[l.branch_id].ok += 1;
      return acc;
    }, {})
  )
    .map(([id, v]) => ({ id, name: branches[id] || '—', rate: Math.round((v.ok / v.total) * 100), total: v.total }))
    .sort((a, b) => b.rate - a.rate);

  const AttendanceChart = () => {
    const max = Math.max(1, ...perDay.map((d) => d.present + d.late + d.absent));
    const h = hover != null ? perDay[hover] : null;
    return (
      <div className={`${card} lg:col-span-2`}>
        <div className="flex items-start justify-between gap-3 mb-1">
          <div>
            <h3 className="font-bold text-sm">{ar ? 'الحضور آخر 7 أيام' : 'Attendance, last 7 days'}</h3>
            <p className="text-xs text-silver-500 mt-0.5 tabular-nums min-h-4">
              {h
                ? `${fmtDate(h.day, ar)}: ${ar ? 'حاضر' : 'present'} ${h.present} · ${ar ? 'متأخر' : 'late'} ${h.late} · ${ar ? 'غياب' : 'absent'} ${h.absent}`
                : ar ? 'مرّر أو اضغط على أي يوم للتفاصيل' : 'Hover or tap a day for details'}
            </p>
          </div>
          <div className="flex flex-wrap gap-3 text-[11px] text-silver-500 justify-end">
            {STATUS.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                <span className={`w-2.5 h-2.5 rounded-sm ${s.cls}`} />
                {ar ? s.ar : s.en}
              </span>
            ))}
          </div>
        </div>
        <div className="mt-4 h-44 flex items-end gap-2 sm:gap-4 border-b border-silver-200 dark:border-charcoal-700" onMouseLeave={() => setHover(null)}>
          {perDay.map((d, i) => {
            const total = d.present + d.late + d.absent;
            return (
              <button
                key={d.day}
                type="button"
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onClick={() => setHover(i)}
                className={`flex-1 h-full flex flex-col justify-end items-center rounded-t-lg transition ${hover === i ? 'bg-silver-100 dark:bg-charcoal-800' : ''}`}
                aria-label={`${fmtDate(d.day, ar)}: ${total}`}
              >
                <span className="text-[11px] font-bold text-charcoal-800 dark:text-silver-200 tabular-nums mb-1">{total || ''}</span>
                <div className="w-full max-w-[34px] flex flex-col-reverse gap-[2px]" style={{ height: `${(total / max) * 85}%` }}>
                  {(['present', 'late', 'absent'] as const).map((k, idx) =>
                    d[k] > 0 ? (
                      <div
                        key={k}
                        className={`${STATUS[idx].cls} w-full ${idx === 2 || (idx === 1 && !d.absent) || (idx === 0 && !d.late && !d.absent) ? 'rounded-t-[4px]' : ''}`}
                        style={{ flexGrow: d[k] }}
                      />
                    ) : null
                  )}
                </div>
              </button>
            );
          })}
        </div>
        <div className="flex gap-2 sm:gap-4 mt-1.5">
          {perDay.map((d) => (
            <span key={d.day} className="flex-1 text-center text-[11px] text-silver-500">{dayShort(d.day)}</span>
          ))}
        </div>
      </div>
    );
  };

  const MyHoursChart = () => {
    const max = Math.max(1, ...perDay.map((d) => d.hours));
    const total = perDay.reduce((a, d) => a + d.hours, 0);
    return (
      <div className={`${card} lg:col-span-2`}>
        <div className="flex items-start justify-between">
          <div>
            <h3 className="font-bold text-sm">{ar ? 'ساعات شغلي آخر 7 أيام' : 'My hours, last 7 days'}</h3>
            <p className="text-xs text-silver-500 mt-0.5 tabular-nums">{ar ? 'الإجمالي: ' : 'Total: '}<b className="text-charcoal-900 dark:text-white">{fmtDuration(total, ar)}</b></p>
          </div>
          <Timer className="w-5 h-5 text-gold-500" />
        </div>
        <div className="mt-4 h-40 flex items-end gap-2 sm:gap-4 border-b border-silver-200 dark:border-charcoal-700">
          {perDay.map((d) => (
            <div key={d.day} className="flex-1 h-full flex flex-col justify-end items-center" title={`${fmtDate(d.day, ar)} — ${fmtDuration(d.hours, ar)}`}>
              <span className="text-[10px] font-bold text-charcoal-800 dark:text-silver-200 tabular-nums mb-1">
                {d.hours ? (d.hours / 3600000).toFixed(1) : ''}
              </span>
              <div className="w-full max-w-[34px] rounded-t-[4px] bg-gold-500" style={{ height: `${(d.hours / max) * 85}%`, minHeight: d.hours ? 3 : 0 }} />
            </div>
          ))}
        </div>
        <div className="flex gap-2 sm:gap-4 mt-1.5">
          {perDay.map((d) => (
            <span key={d.day} className="flex-1 text-center text-[11px] text-silver-500">{dayShort(d.day)}</span>
          ))}
        </div>
      </div>
    );
  };

  const SalesRing = () => {
    if (!sales) return null;
    const pct = sales.target > 0 ? Math.min(100, Math.round((sales.sum / sales.target) * 100)) : 0;
    const r = 42;
    const c = 2 * Math.PI * r;
    return (
      <div className={`${card} flex items-center gap-4`}>
        <svg viewBox="0 0 100 100" className="w-24 h-24 shrink-0 -rotate-90" role="img" aria-label={`${pct}%`}>
          <circle cx="50" cy="50" r={r} fill="none" strokeWidth="10" className="stroke-silver-200 dark:stroke-charcoal-700" />
          <circle cx="50" cy="50" r={r} fill="none" strokeWidth="10" strokeLinecap="round" className="stroke-gold-500 transition-all duration-700" strokeDasharray={`${(pct / 100) * c} ${c}`} />
          <text x="50" y="50" className="rotate-90 origin-center fill-charcoal-900 dark:fill-white font-extrabold" fontSize="20" textAnchor="middle" dominantBaseline="central">
            {sales.target > 0 ? `${pct}%` : '—'}
          </text>
        </svg>
        <div className="min-w-0 text-sm">
          <div className="flex items-center gap-1.5 font-bold"><Target className="w-4 h-4 text-gold-500" />{ar ? 'تارجت المبيعات الشهر ده' : 'Sales target, this month'}</div>
          <div className="mt-1 tabular-nums">{fmtMoney(sales.sum, ar)}</div>
          <div className="text-xs text-silver-500 tabular-nums">{sales.target > 0 ? `${ar ? 'من' : 'of'} ${fmtMoney(sales.target, ar)}` : ar ? 'لسه مفيش تارجت متحدد' : 'No target set yet'}</div>
        </div>
      </div>
    );
  };

  const LateTile = () => (
    <div className={card}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-silver-500">{ar ? 'نسبة التأخير هذا الشهر' : 'Late rate this month'}</span>
        <TrendingDown className="w-5 h-5 text-amber-500" />
      </div>
      <div className="text-3xl font-extrabold mt-1 tabular-nums">{lateRate}%</div>
      <div className="text-xs text-silver-500 mt-0.5 tabular-nums">
        {ar ? `${monthLate} تأخير من ${monthTotal} يوم حضور` : `${monthLate} late of ${monthTotal} attendance days`}
      </div>
      <div className="mt-3 h-2 rounded-full bg-silver-100 dark:bg-charcoal-800 overflow-hidden">
        <div className="h-full rounded-full bg-amber-500" style={{ width: `${lateRate}%` }} />
      </div>
    </div>
  );

  const BranchBars = () =>
    branchRows.length < 2 ? null : (
      <div className={`${card} lg:col-span-2`}>
        <h3 className="font-bold text-sm">{ar ? 'نسبة الحضور حسب الفرع (هذا الشهر)' : 'Attendance rate by branch (this month)'}</h3>
        <div className="mt-4 space-y-3">
          {branchRows.map((b) => (
            <div key={b.id} className="flex items-center gap-3 text-sm" title={`${b.name}: ${b.rate}% (${b.total})`}>
              <span className="w-28 truncate text-silver-500 dark:text-silver-300">{b.name}</span>
              <div className="flex-1 h-3 rounded-full bg-silver-100 dark:bg-charcoal-800 overflow-hidden">
                <div className="h-full rounded-e-[4px] bg-gold-500" style={{ width: `${b.rate}%` }} />
              </div>
              <span className="w-10 text-end font-bold tabular-nums">{b.rate}%</span>
            </div>
          ))}
        </div>
      </div>
    );

  const EmployeeOfMonth = () =>
    stars.length === 0 ? null : (
      <div className="rounded-2xl p-5 bg-gradient-to-br from-charcoal-900 to-charcoal-800 text-white border border-charcoal-700 relative overflow-hidden">
        <div className="absolute -top-10 -end-10 w-40 h-40 rounded-full bg-gold-500/20 blur-2xl" />
        <div className="relative flex items-center gap-2 text-gold-400 text-xs font-bold">
          <Award className="w-4 h-4" />
          {ar ? 'موظف الشهر' : 'Employee of the month'}
          <span className="text-silver-400 font-normal">
            · {new Date(new Date(`${days[6].slice(0, 7)}-01T12:00:00`).getTime() - 86400000).toLocaleDateString(ar ? 'ar-EG-u-nu-latn' : 'en-GB', { month: 'long' })}
          </span>
        </div>
        <div className="relative mt-3 flex items-center gap-3">
          <Avatar name={stars[0].full_name} size="lg" />
          <div className="min-w-0">
            <div className="text-lg font-extrabold truncate">{stars[0].full_name} 🏆</div>
            <div className="text-xs text-silver-300 truncate">{[stars[0].job_title, stars[0].branch_name].filter(Boolean).join(' · ')}</div>
            <div className="text-xs text-silver-300 mt-1 tabular-nums">
              {ar ? `حضور ${stars[0].present_days} يوم · تأخير ${stars[0].late_days} · غياب ${stars[0].absent_days}` : `${stars[0].present_days} present · ${stars[0].late_days} late · ${stars[0].absent_days} absent`}
            </div>
          </div>
        </div>
        {stars.length > 1 && (
          <div className="relative mt-4 pt-3 border-t border-charcoal-700 space-y-1.5">
            {stars.slice(1).map((s, i) => (
              <div key={s.employee_id} className="flex items-center gap-2 text-xs">
                <Medal className={`w-4 h-4 ${i === 0 ? 'text-silver-300' : 'text-amber-700'}`} />
                <span className="flex-1 truncate">{s.full_name}</span>
                <span className="text-silver-400 tabular-nums">{fmtNumber(s.score, 1)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {isStaffView ? AttendanceChart() : MyHoursChart()}
      <div className="space-y-4">
        {isStaffView && LateTile()}
        {SalesRing()}
        {!isStaffView && EmployeeOfMonth()}
      </div>
      {isStaffView && BranchBars()}
      {isStaffView && <div className={branchRows.length < 2 ? 'lg:col-span-3' : ''}>{EmployeeOfMonth()}</div>}
    </div>
  );
}
