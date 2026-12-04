import React, { useEffect, useState } from 'react';
import { LogIn, LogOut } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { AttendanceLog, AttendanceStatus, Employee } from './database';
import { OvertimePanel } from './OvertimePanel';
import { BranchLocationPanel } from './BranchLocationPanel';
import { fmtTime } from './src/utils/format';
import { EmptyState } from './src/components/Feedback';

export function AttendancePage() {
  const { profile, company, branch, employee, t, locale } = useAuth();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: company?.timezone || 'Africa/Cairo' }).format(new Date());
  const isHrOrManager = profile?.role === 'owner' || profile?.role === 'hr' || profile?.role === 'manager';

  const [logs, setLogs] = useState<AttendanceLog[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [manualForm, setManualForm] = useState({
    employee_id: '',
    work_date: today,
    status: 'present' as AttendanceStatus,
    late_minutes: 0,
    notes: '',
  });

  const loadData = async () => {
    const [{ data: logRows }, { data: empRows }] = await Promise.all([
      supabase.from('attendance_logs').select('*').order('work_date', { ascending: false }).limit(100),
      supabase.from('employees').select('*').eq('is_active', true),
    ]);
    setLogs((logRows as AttendanceLog[]) || []);
    setEmployees((empRows as Employee[]) || []);
  };

  useEffect(() => {
    loadData();
  }, []);

  const [punching, setPunching] = useState(false);
  const canSetLocation = profile?.role === 'hr' || profile?.role === 'manager' || profile?.role === 'accountant';

  // Always ask for the position: the server decides whether the branch requires it.
  const getCoords = (): Promise<{ lat: number | null; lng: number | null }> =>
    new Promise((resolve) => {
      if (!navigator.geolocation) return resolve({ lat: null, lng: null });
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => resolve({ lat: null, lng: null }),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    });

  const friendlyError = (message: string) => {
    if (locale !== 'ar') return message;
    const away = message.match(/geofence \((\d+)m away\)/);
    if (away) return `أنت خارج نطاق الفرع (على بعد ${away[1]} متر). اقترب من مكان العمل وحاول مرة أخرى.`;
    if (message.includes('Location permission')) return 'يجب السماح للتطبيق بالوصول إلى موقعك لتسجيل البصمة في هذا الفرع.';
    if (message.includes('device is not approved')) return 'هذا الجهاز غير معتمد لحسابك. سجّل البصمة من هاتفك المعتمد، أو اطلب من مديرك الموافقة على هذا الجهاز.';
    if (message.includes('No open check-in')) return 'لا يوجد تسجيل حضور مفتوح، أو تم تسجيل الانصراف بالفعل.';
    return message;
  };

  const punch = async (kind: 'in' | 'out') => {
    if (!company || !employee || punching) return;
    setPunching(true);
    const coords = await getCoords();
    const { error } = kind === 'in'
      ? await supabase.rpc('employee_check_in', { p_lat: coords.lat, p_lng: coords.lng })
      : await supabase.rpc('employee_check_out', { p_lat: coords.lat, p_lng: coords.lng });
    setPunching(false);
    if (error) {
      const prefix = locale === 'ar'
        ? kind === 'in' ? 'تعذر تسجيل الحضور: ' : 'تعذر تسجيل الانصراف: '
        : kind === 'in' ? 'Check-in failed: ' : 'Check-out failed: ';
      window.alert(prefix + friendlyError(error.message));
      return;
    }
    await loadData();
  };
  const handleCheckIn = () => punch('in');
  const handleCheckOut = () => punch('out');

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !manualForm.employee_id) return;
    const { error } = await supabase.from('attendance_logs').upsert(
      {
        company_id: company.id,
        employee_id: manualForm.employee_id,
        work_date: manualForm.work_date,
        status: manualForm.status,
        late_minutes: Number(manualForm.late_minutes),
        notes: manualForm.notes.trim() || null,
      },
      { onConflict: 'employee_id,work_date' }
    );
    if (error) {
      window.alert((locale === 'ar' ? 'تعذر حفظ سجل الحضور: ' : 'Could not save attendance: ') + error.message);
      return;
    }
    setManualForm({ ...manualForm, work_date: today, late_minutes: 0, notes: '' });
    await loadData();
  };

  const filtered = statusFilter === 'all' ? logs : logs.filter((l) => l.status === statusFilter);

  return (
    <div className="space-y-6">
      {employee && (
        <div className="bg-white p-4 rounded-2xl border border-silver-200 dark:border-charcoal-700 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleCheckIn}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold"
          >
            <LogIn className="w-4 h-4" />
            {locale === 'ar' ? 'تسجيل حضور' : 'Check In'}
          </button>
          <button
            type="button"
            onClick={handleCheckOut}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-sm font-semibold"
          >
            <LogOut className="w-4 h-4" />
            {locale === 'ar' ? 'تسجيل انصراف' : 'Check Out'}
          </button>
          {punching && <span className="text-xs text-silver-500">{locale === 'ar' ? 'جارٍ تحديد موقعك...' : 'Getting your location...'}</span>}
          {branch?.require_geofence && (
            <span className="text-xs text-silver-500">
              {locale === 'ar'
                ? `البصمة مسموحة داخل نطاق ${branch.geofence_radius_m} متر من الفرع فقط.`
                : `Check-in only within ${branch.geofence_radius_m} m of the branch.`}
            </span>
          )}
        </div>
      )}

      <OvertimePanel />
      {canSetLocation && <BranchLocationPanel />}

      {isHrOrManager && (
        <form
          onSubmit={handleManualSubmit}
          className="bg-white p-4 rounded-2xl border border-silver-200 dark:border-charcoal-700 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
        >
          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">
              {locale === 'ar' ? 'الموظف' : 'Employee'}
            </label>
            <select
              required
              value={manualForm.employee_id}
              onChange={(e) => setManualForm({ ...manualForm, employee_id: e.target.value })}
              className="w-full px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
            >
              <option value="">--</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.full_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{t.common.date}</label>
            <input
              type="date"
              required
              value={manualForm.work_date}
              onChange={(e) => setManualForm({ ...manualForm, work_date: e.target.value })}
              className="w-full px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{t.common.status}</label>
            <select
              value={manualForm.status}
              onChange={(e) =>
                setManualForm({ ...manualForm, status: e.target.value as AttendanceStatus })
              }
              className="w-full px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
            >
              <option value="present">{t.statuses.present}</option>
              <option value="late">{t.statuses.late}</option>
              <option value="absent">{t.statuses.absent}</option>
              <option value="missing_punch">{t.statuses.missing_punch}</option>
              <option value="leave">{t.statuses.leave}</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">
              {locale === 'ar' ? 'دقائق التأخير' : 'Late (min)'}
            </label>
            <input
              type="number"
              min={0}
              value={manualForm.late_minutes}
              onChange={(e) =>
                setManualForm({ ...manualForm, late_minutes: Number(e.target.value) })
              }
              className="w-full px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{t.common.notes}</label>
            <input
              type="text"
              value={manualForm.notes}
              onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })}
              className="w-full px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-sm font-medium"
          >
            {t.common.save}
          </button>
        </form>
      )}

      <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 overflow-hidden">
        <div className="p-4 border-b border-silver-200 dark:border-charcoal-700 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-bold text-charcoal-800 dark:text-silver-100">{t.nav.attendance}</h3>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
          >
            <option value="all">{t.common.all}</option>
            <option value="present">{t.statuses.present}</option>
            <option value="late">{t.statuses.late}</option>
            <option value="absent">{t.statuses.absent}</option>
            <option value="missing_punch">{t.statuses.missing_punch}</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500 dark:text-silver-300">
              <tr>
                <th className="p-3 text-start">{locale === 'ar' ? 'الموظف' : 'Employee'}</th>
                <th className="p-3 text-start">{t.common.date}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الحضور' : 'Check In'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الانصراف' : 'Check Out'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'تأخير (د)' : 'Late (m)'}</th>
                <th className="p-3 text-start">{t.common.status}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <EmptyState title={locale === 'ar' ? 'مفيش سجلات حضور في الفترة دي' : 'No attendance records for this period'} hint={locale === 'ar' ? 'أول ما حد يبصم هيظهر هنا.' : 'Punches will show up here.'} />
                  </td>
                </tr>
              ) : (
                filtered.map((log) => (
                  <tr key={log.id} className="hover:bg-silver-50 dark:hover:bg-charcoal-800">
                    <td className="p-3 font-medium">
                      {employees.find((e) => e.id === log.employee_id)?.full_name || '—'}
                    </td>
                    <td className="p-3">{log.work_date}</td>
                    <td className="p-3 text-xs">
                      {log.check_in ? fmtTime(log.check_in, locale === 'ar') : '—'}
                    </td>
                    <td className="p-3 text-xs">
                      {log.check_out ? fmtTime(log.check_out, locale === 'ar') : '—'}
                    </td>
                    <td className="p-3">{log.late_minutes}</td>
                    <td className="p-3">
                      <span className="px-2 py-0.5 rounded-full text-xs bg-slate-100 text-charcoal-700 dark:text-silver-200">
                        {t.statuses[log.status]}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
