import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarCheck,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { canAccessPage, PageKey } from './src/config/rbac';
import { PunchCard } from './src/components/PunchCard';
import { useCompanyBranding } from './src/branding/CompanyBrandingContext';
import { LeaveBalance, Shift } from './database';
import { DashboardCharts } from './src/components/DashboardCharts';
import { PushToggle } from './src/components/PushToggle';
import { OwnerHome } from './src/components/OwnerHome';
import { Skeleton } from './src/components/Feedback';
import { fmtDate } from './src/utils/format';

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
  const [statsLoaded, setStatsLoaded] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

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
      setStatsLoaded(true);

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
  const ar = locale === 'ar';
  const tz = company?.timezone || 'Africa/Cairo';
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }).format(clock));
  const firstName = (profile?.full_name || '').split(' ')[0];
  const greeting =
    hour < 12
      ? { ar: 'صباح الخير', en: 'Good morning', emoji: '☀️' }
      : hour < 17
      ? { ar: 'نهارك سعيد', en: 'Good afternoon', emoji: '🌤️' }
      : { ar: 'مساء الخير', en: 'Good evening', emoji: '🌙' };
  const clockText = clock.toLocaleTimeString(ar ? 'ar-EG-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: tz });

  const cards: { label: string; value: number; icon: React.ReactNode; page: PageKey }[] =
    role === 'owner'
      ? [
          {
            label: locale === 'ar' ? 'الشركات المسجلة' : 'Registered Companies',
            value: stats.companiesCount,
            icon: <Building2 className="w-5 h-5 text-gold-500" />,
            page: 'platform',
          },
          {
            label: locale === 'ar' ? 'طلبات شركات معلقة' : 'Pending Company Requests',
            value: stats.pendingRegistrations,
            icon: <ShieldCheck className="w-5 h-5 text-amber-500" />,
            page: 'platform',
          },
          {
            label: locale === 'ar' ? 'إجمالي الموظفين النشطين' : 'Total Active Employees',
            value: stats.employees,
            icon: <Users className="w-5 h-5 text-emerald-500" />,
            page: 'employees',
          },
          {
            label: locale === 'ar' ? 'حضور اليوم' : 'Present Today',
            value: stats.presentToday,
            icon: <Clock className="w-5 h-5 text-charcoal-700 dark:text-silver-200" />,
            page: 'attendance',
          },
        ]
      : role === 'employee' || role === 'cashier'
      ? [
          {
            label: locale === 'ar' ? 'رصيد الإجازة السنوية' : 'Annual Leave Remaining',
            value: leaveBalance ? leaveBalance.annual_total - leaveBalance.annual_used : 21,
            icon: <CalendarCheck className="w-5 h-5 text-gold-500" />,
            page: 'leaves',
          },
          {
            label: locale === 'ar' ? 'رصيد الإجازة المرضية' : 'Sick Leave Remaining',
            value: leaveBalance ? leaveBalance.sick_total - leaveBalance.sick_used : 14,
            icon: <CalendarClock className="w-5 h-5 text-emerald-500" />,
            page: 'leaves',
          },
          {
            label: locale === 'ar' ? 'طلبات إجازة معلقة' : 'Pending Leaves',
            value: stats.pendingLeaves,
            icon: <AlertTriangle className="w-5 h-5 text-amber-500" />,
            page: 'leaves',
          },
          {
            label: locale === 'ar' ? 'طلبات HR معلقة' : 'Pending HR Requests',
            value: stats.pendingHrRequests,
            icon: <FileSpreadsheet className="w-5 h-5 text-charcoal-700 dark:text-silver-200" />,
            page: 'leaves',
          },
        ]
      : [
          {
            label: locale === 'ar' ? 'الموظفون النشطون' : 'Active Employees',
            value: stats.employees,
            icon: <Users className="w-5 h-5 text-gold-500" />,
            page: 'employees',
          },
          {
            label: locale === 'ar' ? 'حضور اليوم' : 'Present Today',
            value: stats.presentToday,
            icon: <Clock className="w-5 h-5 text-emerald-500" />,
            page: 'attendance',
          },
          {
            label: locale === 'ar' ? 'تأخير / بصمة مفقودة / غياب' : 'Late / Missing / Absent',
            value: stats.missingOrLateToday,
            icon: <AlertTriangle className="w-5 h-5 text-amber-500" />,
            page: 'violations',
          },
          {
            label: locale === 'ar' ? 'طلبات معلقة (إجازات + HR)' : 'Pending Leaves & Requests',
            value: stats.pendingLeaves + stats.pendingHrRequests,
            icon: <CalendarClock className="w-5 h-5 text-rose-500" />,
            page: 'leaves',
          },
        ];

  return (
    <div className="space-y-6">
      {/* The punch button comes first on the home screen. */}
      {role === 'owner' || role === 'hr' ? (
        <OwnerHome onNavigate={onNavigate} />
      ) : (
        <>
          <PunchCard />
          <PushToggle compact />
        </>
      )}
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
              {ar ? `${greeting.ar} يا ${firstName} ${greeting.emoji}` : `${greeting.en}, ${firstName} ${greeting.emoji}`}
            </h1>
            <p className="text-xs sm:text-sm text-silver-300 mt-1">
              {fmtDate(clock, ar)}
            </p>
          </div>
        </div>
        <div className="flex flex-col items-start sm:items-end gap-2">
        <div className="text-3xl sm:text-4xl font-bold tabular-nums tracking-tight text-white" dir="ltr" aria-live="off">{clockText}</div>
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
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {!statsLoaded ? Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-5 flex items-center justify-between">
            <div className="space-y-2"><Skeleton className="h-3 w-24" /><Skeleton className="h-7 w-12" /></div>
            <Skeleton className="w-11 h-11 rounded-xl" />
          </div>
        )) : cards.map((card) => {
          const clickable = !!onNavigate && canAccessPage(role, card.page);
          return (
            <button
              key={card.label}
              type="button"
              disabled={!clickable}
              onClick={() => clickable && onNavigate?.(card.page)}
              className={`w-full text-start bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-5 flex items-center justify-between shadow-xs transition ${
                clickable ? 'hover:border-gold-500 active:scale-[0.98] cursor-pointer' : 'cursor-default'
              }`}
            >
              <div>
                <p className="text-xs font-medium text-silver-500 dark:text-silver-400">{card.label}</p>
                <p className="text-2xl font-extrabold text-charcoal-900 dark:text-white mt-1">{card.value}</p>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-11 h-11 rounded-xl bg-silver-100 dark:bg-charcoal-800 border border-silver-200 dark:border-charcoal-700 flex items-center justify-center">
                  {card.icon}
                </div>
                {clickable && (locale === 'ar' ? <ChevronLeft className="w-4 h-4 text-silver-400" /> : <ChevronRight className="w-4 h-4 text-silver-400" />)}
              </div>
            </button>
          );
        })}
      </div>

      <DashboardCharts />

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
