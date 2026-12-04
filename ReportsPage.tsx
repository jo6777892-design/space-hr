import { Download } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { exportToExcelCsv } from './exportCsv';

export function ReportsPage() {
  const { profile, locale, t } = useAuth();
  const canExportPayroll = (profile?.role === 'owner' || profile?.role === 'hr') || profile?.role === 'accountant';

  const exportAttendance = async () => {
    const { data } = await supabase
      .from('attendance_logs')
      .select('work_date, check_in, check_out, status, late_minutes, notes, employees(full_name, employee_code)')
      .order('work_date', { ascending: false });

    const rows = (data || []).map((r: any) => [
      r.employees?.employee_code,
      r.employees?.full_name,
      r.work_date,
      r.check_in || '',
      r.check_out || '',
      r.status,
      r.late_minutes,
      r.notes || '',
    ]);

    exportToExcelCsv(
      'attendance-report',
      ['Code', 'Employee', 'Date', 'Check In', 'Check Out', 'Status', 'Late Minutes', 'Notes'],
      rows
    );
  };

  const exportLeaves = async () => {
    const { data } = await supabase
      .from('leave_requests')
      .select('leave_type, start_date, end_date, days_count, status, employees(full_name, employee_code)')
      .order('created_at', { ascending: false });

    const rows = (data || []).map((r: any) => [
      r.employees?.employee_code,
      r.employees?.full_name,
      r.leave_type,
      r.start_date,
      r.end_date,
      r.days_count,
      r.status,
    ]);

    exportToExcelCsv(
      'leaves-report',
      ['Code', 'Employee', 'Type', 'Start', 'End', 'Days', 'Status'],
      rows
    );
  };

  const exportPayroll = async () => {
    const { data } = await supabase
      .from('payroll_items')
      .select('base_salary, total_bonuses, total_penalties, total_deductions, net_salary, employees(full_name, employee_code)');

    const rows = (data || []).map((r: any) => [
      r.employees?.employee_code,
      r.employees?.full_name,
      r.base_salary,
      r.total_bonuses,
      r.total_penalties,
      r.total_deductions,
      r.net_salary,
    ]);

    exportToExcelCsv(
      'payroll-report',
      ['Code', 'Employee', 'Base Salary', 'Bonuses', 'Penalties', 'Deductions', 'Net Salary'],
      rows
    );
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div className="bg-white p-5 rounded-2xl border border-silver-200 dark:border-charcoal-700 space-y-3">
        <h3 className="font-bold text-charcoal-800 dark:text-silver-100">
          {locale === 'ar' ? 'تقرير الحضور والتأخير' : 'Attendance & Lateness Report'}
        </h3>
        <button
          type="button"
          onClick={exportAttendance}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white text-sm font-medium"
        >
          <Download className="w-4 h-4" />
          {t.common.exportCsv}
        </button>
      </div>

      <div className="bg-white p-5 rounded-2xl border border-silver-200 dark:border-charcoal-700 space-y-3">
        <h3 className="font-bold text-charcoal-800 dark:text-silver-100">
          {locale === 'ar' ? 'تقرير الإجازات' : 'Leave Requests Report'}
        </h3>
        <button
          type="button"
          onClick={exportLeaves}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white text-sm font-medium"
        >
          <Download className="w-4 h-4" />
          {t.common.exportCsv}
        </button>
      </div>

      {canExportPayroll && (
        <div className="bg-white p-5 rounded-2xl border border-silver-200 dark:border-charcoal-700 space-y-3">
          <h3 className="font-bold text-charcoal-800 dark:text-silver-100">
            {locale === 'ar' ? 'تقرير الرواتب' : 'Payroll Report'}
          </h3>
          <button
            type="button"
            onClick={exportPayroll}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white text-sm font-medium"
          >
            <Download className="w-4 h-4" />
            {t.common.exportCsv}
          </button>
        </div>
      )}
    </div>
  );
}
