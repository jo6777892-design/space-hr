import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { Employee, LeaveRequest } from '../../database';
import { fmtDate } from '../utils/format';

/** Month view of who is off when, so a manager does not approve two people for the same day by accident. */
export function LeaveCalendar({ requests, employees, ar }: { requests: LeaveRequest[]; employees: Employee[]; ar: boolean }) {
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const [selected, setSelected] = useState<string | null>(null);

  const nameOf = (id: string) => employees.find((e) => e.id === id)?.full_name || '—';
  const active = requests.filter((r) => r.status === 'approved' || r.status === 'pending');

  const cells = useMemo(() => {
    const first = new Date(cursor.y, cursor.m, 1);
    // Week starts on Saturday (Egypt).
    const lead = (first.getDay() + 1) % 7;
    const daysInMonth = new Date(cursor.y, cursor.m + 1, 0).getDate();
    const out: (string | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= daysInMonth; d++) {
      out.push(`${cursor.y}-${String(cursor.m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
    while (out.length % 7) out.push(null);
    return out;
  }, [cursor]);

  const onDay = (day: string) => active.filter((r) => r.start_date <= day && r.end_date >= day);
  const today = new Intl.DateTimeFormat('en-CA').format(new Date());
  const weekdays = ar ? ['سبت', 'أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'] : ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const title = new Date(cursor.y, cursor.m, 15).toLocaleDateString(ar ? 'ar-EG-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric' });
  const move = (delta: number) => {
    setSelected(null);
    setCursor((c) => {
      const d = new Date(c.y, c.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  };
  const selectedList = selected ? onDay(selected) : [];

  return (
    <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-bold text-sm">{ar ? 'تقويم الإجازات' : 'Leave calendar'}</h3>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => move(-1)} className="p-1.5 rounded-lg hover:bg-silver-100 dark:hover:bg-charcoal-800" aria-label={ar ? 'الشهر السابق' : 'Previous month'}>
            {ar ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
          <span className="text-sm font-semibold w-32 text-center">{title}</span>
          <button type="button" onClick={() => move(1)} className="p-1.5 rounded-lg hover:bg-silver-100 dark:hover:bg-charcoal-800" aria-label={ar ? 'الشهر التالي' : 'Next month'}>
            {ar ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        </div>
      </div>
      <div className="flex flex-wrap gap-3 text-[11px] text-silver-500 mb-2">
        <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />{ar ? 'موافق عليها' : 'Approved'}</span>
        <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm border-2 border-amber-500" />{ar ? 'معلّقة' : 'Pending'}</span>
        <span className="inline-flex items-center gap-1"><AlertTriangle className="w-3 h-3 text-rose-500" />{ar ? 'أكتر من شخص في نفس اليوم' : 'More than one person off'}</span>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {weekdays.map((w) => (
          <div key={w} className="text-[11px] font-semibold text-silver-500 py-1">{w}</div>
        ))}
        {cells.map((day, i) => {
          if (!day) return <div key={`e${i}`} />;
          const list = onDay(day);
          const clash = list.length > 1;
          return (
            <button
              key={day}
              type="button"
              onClick={() => setSelected(day === selected ? null : day)}
              className={`min-h-[64px] rounded-lg border p-1 text-start flex flex-col gap-0.5 transition ${
                selected === day
                  ? 'border-gold-500 ring-1 ring-gold-500'
                  : clash
                  ? 'border-rose-300 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/20'
                  : 'border-silver-200 dark:border-charcoal-700 hover:border-gold-500'
              }`}
            >
              <span className={`text-[11px] font-bold tabular-nums flex items-center justify-between ${day === today ? 'text-gold-600 dark:text-gold-400' : 'text-silver-500'}`}>
                {Number(day.slice(8))}
                {clash && <AlertTriangle className="w-3 h-3 text-rose-500" />}
              </span>
              {list.slice(0, 2).map((r) => (
                <span
                  key={r.id}
                  className={`block truncate rounded px-1 text-[10px] leading-4 ${
                    r.status === 'approved'
                      ? 'bg-emerald-500 text-white'
                      : 'border border-amber-500 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {nameOf(r.employee_id).split(' ')[0]}
                </span>
              ))}
              {list.length > 2 && <span className="text-[10px] text-silver-500">+{list.length - 2}</span>}
            </button>
          );
        })}
      </div>
      {selected && (
        <div className="mt-3 rounded-xl bg-silver-50 dark:bg-charcoal-800 p-3 text-sm">
          <div className="font-bold mb-1">{fmtDate(selected, ar)}</div>
          {selectedList.length === 0 ? (
            <div className="text-silver-500 text-xs">{ar ? 'محدش في إجازة اليوم ده.' : 'Nobody is off on this day.'}</div>
          ) : (
            <ul className="space-y-1 text-xs">
              {selectedList.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{nameOf(r.employee_id)}</span>
                  <span className={r.status === 'approved' ? 'text-emerald-600' : 'text-amber-600'}>
                    {r.status === 'approved' ? (ar ? 'موافق عليها' : 'Approved') : ar ? 'معلّقة' : 'Pending'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
