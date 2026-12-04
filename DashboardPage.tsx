import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarCheck,
  CalendarClock,
  Clock,
  CreditCard,
  FileSpreadsheet,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { PageKey } from './src/config/rbac';
import { useCompanyBranding } from './src/branding/CompanyBrandingContext';
import { LeaveBalance, Shift } from './database';

interface DashboardPageProps {
  onNavigate?: (page: PageKey) => void;
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { profile, company, employee, locale } = useAuth();
  const { logoUrl: companyLogoUrl } = useCompanyBranding();
  const [logoFailed, setLogoFailed] = useState(false);
  useEffect(() => setLogoFailed(false), [companyLogoUrl]);
  const [stats, setStats] = useState({
    employees: 0,
    presentToday: 0,
    missingOrLateToday: 0,
    pendingLeaves: 0,
    pendingHrRequests: 0,
    companiesCount: 0,
    pendingRegistrations: 0,
  });
  const [myShift, setMyShift] = useState<Shift | null>(null);
  const [leaveBalance, setLeaveBalance] = useState<LeaveBalance | null>(null);
  const [showShiftModal, setShowShiftModal] = useState(false);

  useEffect(() => {
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: company?.timezone || 'Africa/Cairo',
    }).format(new Date());

    const load = async () => {
      const [empRes, presRes, issueRes, leaveRes, hrReqRes] = await Promise.all([
        supabase.from('employees').select('id', { count: 'exact', head: true }).eq('is_active', true),
        supabase
          .from('attendance_logs')
          .select('id', { count: 'exact', head: true })
          .eq('work_date', today)
          .eq('status', 'present'),
        supabase
          .from('attendance_logs')
          .select('id', { count: 'exact', head: true })
          .eq('work_date', today)
          .in('status', ['late', 'missing_punch', 'absent']),
        supabase.from('leave_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        supabase.from('hr_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      ]);

      let companiesCount = 0;
      let pendingRegistrations = 0;
      if (profile?.role === 'owner') {
        const [compRes, regRes] = await Promise.all([
          supabase.from('companies').select('id', { count: 'exact', head: true }),
          supabase
            .from('company_registration_requests')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'pending'),
        ]);
        companiesCount = compRes.count || 0;
        pendingRegistrations = regRes.count || 0;
      }

      setStats({
        employees: empRes.count || 0,
        presentToday: presRes.count || 0,
        missingOrLateToday: issueRes.count || 0,
        pendingLeaves: leaveRes.count || 0,
        pendingHrRequests: hrReqRes.count || 0,
        companiesCount,
        pendingRegistrations,
      });

      if (employee?.shift_id) {
        const { data: sh } = await supabase.from('shifts').select('*').eq('id', employee.shift_id).maybeSingle();
        setMyShift((sh as Shift) || null);
      }
      if (employee?.id) {
        const year = new Date().getFullYear();
        const { data: lb } = await supabase
          .from('leave_balances')
          .select('*')
          .eq('employee_id', employee.id)
          .eq('year', year)
          .maybeSingle();
        setLeaveBalance((lb as LeaveBalance) || null);
      }
    };

    load();
  }, [company?.timezone, employee?.id, employee?.shift_id, profile?.role]);

  const role = profile?.role || 'employee';

  const cards =
    role === 'owner'
      ? [
          {
            label: locale === 'ar' ? 'الشركات المسجلة' : 'Registered Companies',
            value: stats.companiesCount,
            icon: <Building2 className="w-5 h-5 text-gold-500" />,
          },
          {
            label: locale === 'ar' ? 'طلبات شركات معلقة' : 'Pending Company Requests',
            value: stats.pendingRegistrations,
            icon: <ShieldCheck className="w-5 h-5 text-amber-500" />,
          },
          {
            label: locale === 'ar' ? 'إجمالي الموظفين النشطين' : 'Total Active Employees',
            value: stats.employees,
            icon: <Users className="w-5 h-5 text-emerald-500" />,
          },
          {
            label: locale === 'ar' ? 'حضور اليوم' : 'Present Today',
            value: stats.presentToday,
            icon: <Clock className="w-5 h-5 text-charcoal-700 dark:text-silver-200" />,
          },
        ]
      : role === 'employee' || role === 'cashier'
      ? [
          {
            label: locale === 'ar' ? 'رصيد الإجازة السنوية' : 'Annual Leave Remaining',
            value: leaveBalance ? leaveBalance.annual_total - leaveBalance.annual_used : 21,
            icon: <CalendarCheck className="w-5 h-5 text-gold-500" />,
          },
          {
            label: locale === 'ar' ? 'رصيد الإجازة المرضية' : 'Sick Leave Remaining',
            value: leaveBalance ? leaveBalance.sick_total - leaveBalance.sick_used : 14,
            icon: <CalendarClock className="w-5 h-5 text-emerald-500" />,
          },
          {
            label: locale === 'ar' ? 'طلبات إجازة معلقة' : 'Pending Leaves',
            value: stats.pendingLeaves,
            icon: <AlertTriangle className="w-5 h-5 text-amber-500" />,
          },
          {
            label: locale === 'ar' ? 'طلبات HR معلقة' : 'Pending HR Requests',
            value: stats.pendingHrRequests,
            icon: <FileSpreadsheet className="w-5 h-5 text-charcoal-700 dark:text-silver-200" />,
          },
        ]
      : [
          {
            label: locale === 'ar' ? 'الموظفون النشطون' : 'Active Employees',
            value: stats.employees,
            icon: <Users className="w-5 h-5 text-gold-500" />,
          },
          {
            label: locale === 'ar' ? 'حضور اليوم' : 'Present Today',
            value: stats.presentToday,
            icon: <Clock className="w-5 h-5 text-emerald-500" />,
          },
          {
            label: locale === 'ar' ? 'تأخير / بصمة مفقودة / غياب' : 'Late / Missing / Absent',
            value: stats.missingOrLateToday,
            icon: <AlertTriangle className="w-5 h-5 text-amber-500" />,
          },
          {
            label: locale === 'ar' ? 'طلبات معلقة (إجازات + HR)' : 'Pending Leaves & Requests',
            value: stats.pendingLeaves + stats.pendingHrRequests,
            icon: <CalendarClock className="w-5 h-5 text-rose-500" />,
          },
        ];

  const quickActions: { label: string; page: PageKey; icon: React.ReactNode; show: boolean }[] = [
    {
      label: locale === 'ar' ? 'إدارة المنصة والشركات' : 'Platform & Tenants',
      page: 'platform',
      icon: <ShieldCheck className="w-5 h-5" />,
      show: role === 'owner',
    },
    {
      label: locale === 'ar' ? 'الحضور والانصراف' : 'Check-In / Out',
      page: 'attendance',
      icon: <Clock className="w-5 h-5" />,
      show: true,
    },
    {
      label: locale === 'ar' ? 'الإجازات والطلبات' : 'Leaves & HR Requests',
      page: 'leaves',
      icon: <CalendarCheck className="w-5 h-5" />,
      show: role !== 'accountant',
    },
    {
      label: locale === 'ar' ? 'الرواتب وكشف الحساب' : 'Payroll & Payslips',
      page: 'payroll',
      icon: <Wallet className="w-5 h-5" />,
      show: role !== 'manager',
    },
    {
      label: locale === 'ar' ? 'الموظفون والفروع' : 'Employees & Branches',
      page: 'employees',
      icon: <Users className="w-5 h-5" />,
      show: role === 'owner' || role === 'hr' || role === 'manager',
    },
    {
      label: locale === 'ar' ? 'الاشتراك والباقة' : 'Subscription Plan',
      page: 'subscription',
      icon: <CreditCard className="w-5 h-5" />,
      show: role === 'owner' || role === 'hr' || role === 'accountant',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Fawry-inspired Hero Welcome Banner */}
      <div className="rounded-2xl bg-charcoal-900 text-white p-5 sm:p-6 border border-charcoal-700 shadow-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {companyLogoUrl && !logoFailed && (
            <div className="w-16 h-16 sm:w-20 sm:h-20 shrink-0 rounded-2xl bg-white p-2 flex items-center justify-center overflow-hidden shadow-sm">
              <img
                src={companyLogoUrl}
                alt={company?.name || ''}
                onError={() => setLogoFailed(true)}
                className="max-w-full max-h-full object-contain"
              />
            </div>
          )}
          <div className="min-w-0">
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-gold-500/20 text-gold-400 text-[11px] font-bold mb-2">
              {company?.name || 'SPACE HR'}
            </span>
            <h1 className="text-xl sm:text-2xl font-bold">
              {locale === 'ar' ? `مرحباً، ${profile?.full_name}` : `Welcome, ${profile?.full_name}`}
            </h1>
            <p className="text-xs sm:text-sm text-silver-300 mt-1">
              {locale === 'ar'
                ? 'ملخص سريع لحالة العمل والعمليات اليومية'
                : 'Quick overview of today’s operations and key metrics'}
            </p>
          </div>
        </div>
        {myShift && (
          <button
            type="button"
            onClick={() => setShowShiftModal(true)}
            className="self-start sm:self-auto px-4 py-2.5 rounded-xl bg-charcoal-800 border border-gold-500/40 text-gold-400 text-xs font-semibold hover:bg-charcoal-700 transition"
          >
            {locale === 'ar' ? `الوردية: ${myShift.name}` : `Shift: ${myShift.name}`}
          </button>
        )}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((card) => (
          <div
            key={card.label}
            className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-5 flex items-center justify-between shadow-xs"
          >
            <div>
              <p className="text-xs font-medium text-silver-500 dark:text-silver-400">{card.label}</p>
              <p className="text-2xl font-extrabold text-charcoal-900 dark:text-white mt-1">{card.value}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-silver-100 dark:bg-charcoal-800 border border-silver-200 dark:border-charcoal-700 flex items-center justify-center">
              {card.icon}
            </div>
          </div>
        ))}
      </div>

      {/* Fawry-style Quick Actions Grid */}
      {onNavigate && (
        <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-5">
          <h3 className="text-sm font-bold mb-4 text-charcoal-900 dark:text-silver-100">
            {locale === 'ar' ? 'الإجراءات السريعة' : 'Quick Actions'}
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {quickActions
              .filter((q) => q.show)
              .map((action) => (
                <button
                  key={action.page}
                  type="button"
                  onClick={() => onNavigate(action.page)}
                  className="p-4 rounded-2xl border border-silver-200 dark:border-charcoal-700 bg-silver-50 dark:bg-charcoal-800/70 hover:border-gold-500 hover:bg-gold-500/5 transition flex flex-col items-center text-center gap-2"
                >
                  <div className="w-10 h-10 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-gold-400 dark:text-charcoal-950 flex items-center justify-center">
                    {action.icon}
                  </div>
                  <span className="text-xs font-semibold text-charcoal-800 dark:text-silver-200">
                    {action.label}
                  </span>
                </button>
              ))}
          </div>
        </div>
      )}

      {/* Shift Details Modal */}
      {showShiftModal && myShift && (
        <div className="fixed inset-0 z-50 bg-charcoal-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 max-w-sm w-full p-5 space-y-3 shadow-xl">
            <h4 className="font-bold text-base">{myShift.name}</h4>
            <div className="text-sm space-y-1.5 text-silver-500 dark:text-silver-300">
              <p>
                {locale === 'ar' ? 'بداية الدوام:' : 'Start Time:'}{' '}
                <strong className="text-charcoal-900 dark:text-white">{myShift.start_time}</strong>
              </p>
              <p>
                {locale === 'ar' ? 'نهاية الدوام:' : 'End Time:'}{' '}
                <strong className="text-charcoal-900 dark:text-white">{myShift.end_time}</strong>
              </p>
              <p>
                {locale === 'ar' ? 'فترة السماح:' : 'Grace Period:'}{' '}
                <strong className="text-charcoal-900 dark:text-white">{myShift.grace_minutes} min</strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowShiftModal(false)}
              className="w-full py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 font-semibold text-sm"
            >
              {locale === 'ar' ? 'إغلاق' : 'Close'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
