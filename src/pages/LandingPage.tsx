import { useEffect, useState } from 'react';
import {
  BarChart3,
  Building2,
  CalendarCheck,
  Check,
  Fingerprint,
  Globe,
  MapPin,
  Moon,
  Plug,
  ShieldCheck,
  Smartphone,
  Sun,
  Target,
  Wallet,
} from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { useTheme } from '../hooks/useTheme';
import { BrandLogo } from '../components/BrandLogo';
import { fmtNumber } from '../utils/format';
import { SubscriptionPlan } from '../../database';

const FEATURE_LABELS: Record<string, [string, string]> = {
  attendance: ['حضور وانصراف بالبصمة', 'Attendance punches'],
  geofencing: ['البصمة من مكان الفرع فقط', 'Branch geofencing'],
  leaves: ['طلبات الإجازات', 'Leave requests'],
  employees: ['ملفات الموظفين', 'Employee records'],
  notifications: ['إشعارات فورية', 'Instant notifications'],
  hr_requests: ['طلبات الموارد البشرية', 'HR requests'],
  payroll: ['حساب المرتبات تلقائياً', 'Automatic payroll'],
  reports: ['تقارير وتصدير Excel', 'Reports & Excel export'],
  documents: ['المستندات والشهادات', 'Documents & certificates'],
  email_notifications: ['إشعارات بالبريد', 'Email notifications'],
  audit_logs: ['سجل كامل للعمليات', 'Full audit log'],
  priority_support: ['دعم فني بأولوية', 'Priority support'],
};

const FEATURES = [
  { icon: Fingerprint, ar: ['بصمة من الموبايل', 'الموظف يبصم من موبايله المعتمد بس، ومن مكان الفرع بالـ GPS.'], en: ['Phone punch', 'Staff punch from their approved phone, only at the branch (GPS).'] },
  { icon: Smartphone, ar: ['جهاز واحد لكل موظف', 'تغيير الموبايل محتاج موافقة المدير، فمحدش يبصم مكان حد.'], en: ['One device per person', 'A new phone needs manager approval, so nobody punches for someone else.'] },
  { icon: Wallet, ar: ['مرتبات أوتوماتيك', 'الخصومات والإضافي والبونص والسلف بتتحسب لوحدها، وكشف مرتب PDF.'], en: ['Automatic payroll', 'Deductions, overtime, bonus and advances calculated; PDF payslips.'] },
  { icon: CalendarCheck, ar: ['إجازات وتقويم', 'طلب إجازة بنوعها، والمرضي بالشهادة الطبية، وتقويم يبيّن مين غايب إمتى.'], en: ['Leaves & calendar', 'Typed leave requests, sick leave with certificate, and a team calendar.'] },
  { icon: Target, ar: ['تارجت المبيعات', 'تارجت شهري لكل فرع ومتابعة يومية للمبيعات والكاشير.'], en: ['Sales targets', 'Monthly targets per branch with daily tracking.'] },
  { icon: BarChart3, ar: ['تقارير ورسوم بيانية', 'حضور الأسبوع، نسبة التأخير، مقارنة الفروع، وتقرير أسبوعي لصاحب الشركة.'], en: ['Reports & charts', 'Weekly attendance, late rate, branch comparison and a weekly owner report.'] },
  { icon: Building2, ar: ['فروع وأقسام وورديات', 'كل فرع بموقعه ولوجو وورديات وجداول شغل.'], en: ['Branches & shifts', 'Each branch with its location, logo, shifts and schedules.'] },
  { icon: Plug, ar: ['ربط مع Odoo وأي سيستم', 'مزامنة الموظفين وإرسال قيود المرتبات لنظام الحسابات.'], en: ['Odoo & webhooks', 'Sync employees and post payroll entries to your accounting system.'] },
  { icon: ShieldCheck, ar: ['أمان وصلاحيات', 'كل شخص يشوف اللي يخصه بس، وكل عملية متسجلة.'], en: ['Security & roles', 'Everyone sees only what they should; every action is logged.'] },
];

export function LandingPage({ onLogin, onRequestDemo }: { onLogin: () => void; onRequestDemo: () => void }) {
  const { locale, setLocale } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const ar = locale === 'ar';
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [annual, setAnnual] = useState(false);

  useEffect(() => {
    supabase
      .from('subscription_plans')
      .select('*')
      .eq('is_active', true)
      .order('sort_order')
      .then(({ data }) => setPlans((data as SubscriptionPlan[]) || []));
  }, []);

  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });

  return (
    <div className="min-h-screen bg-silver-50 dark:bg-charcoal-950 text-charcoal-900 dark:text-silver-100">
      {/* Top bar */}
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-charcoal-950/90 backdrop-blur border-b border-silver-200 dark:border-charcoal-800">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <BrandLogo size="sm" />
          <nav className="hidden md:flex items-center gap-6 text-sm text-silver-500 dark:text-silver-300">
            <button type="button" onClick={() => scrollTo('features')} className="hover:text-charcoal-900 dark:hover:text-white">{ar ? 'المميزات' : 'Features'}</button>
            <button type="button" onClick={() => scrollTo('pricing')} className="hover:text-charcoal-900 dark:hover:text-white">{ar ? 'الأسعار' : 'Pricing'}</button>
          </nav>
          <div className="flex items-center gap-2">
            <button type="button" onClick={toggleTheme} className="p-2 rounded-xl border border-silver-200 dark:border-charcoal-700" aria-label="Theme">
              {theme === 'dark' ? <Sun className="w-4 h-4 text-gold-400" /> : <Moon className="w-4 h-4" />}
            </button>
            <button type="button" onClick={() => setLocale(ar ? 'en' : 'ar')} className="p-2 rounded-xl border border-silver-200 dark:border-charcoal-700 text-xs font-semibold inline-flex items-center gap-1">
              <Globe className="w-4 h-4 text-gold-500" />{ar ? 'EN' : 'ع'}
            </button>
            <button type="button" onClick={onLogin} className="px-4 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-sm font-bold">
              {ar ? 'تسجيل الدخول' : 'Sign in'}
            </button>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="absolute -top-32 -start-32 w-96 h-96 rounded-full bg-gold-500/20 blur-3xl" />
        <div className="absolute top-40 -end-24 w-80 h-80 rounded-full bg-sky-500/10 blur-3xl" />
        <div className="relative max-w-6xl mx-auto px-4 py-14 sm:py-20 grid lg:grid-cols-2 gap-10 items-center">
          <div className="animate-page-in">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-gold-500/15 text-gold-700 dark:text-gold-400 text-xs font-bold">
              <MapPin className="w-3.5 h-3.5" />{ar ? 'معمول للشركات والمطاعم والمحلات في مصر' : 'Built for Egyptian companies, restaurants and shops'}
            </span>
            <h1 className="mt-4 text-3xl sm:text-5xl font-bold leading-tight">
              {ar ? (
                <>إدارة موظفينك كلها <span className="text-gold-500">من موبايل واحد</span></>
              ) : (
                <>Run your whole team <span className="text-gold-500">from one phone</span></>
              )}
            </h1>
            <p className="mt-4 text-base sm:text-lg text-silver-500 dark:text-silver-300 leading-relaxed">
              {ar
                ? 'بصمة حضور بالموقع، إجازات، مرتبات أوتوماتيك، تارجت مبيعات وتقارير — كل ده في منصة واحدة عربي بالكامل.'
                : 'Location-checked punches, leaves, automatic payroll, sales targets and reports — one fully Arabic platform.'}
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <button type="button" onClick={onRequestDemo} className="px-6 py-3 rounded-2xl bg-gold-500 text-charcoal-950 font-bold shadow-lg shadow-gold-500/30 hover:bg-gold-400 transition">
                {ar ? 'اطلب تجربة لشركتك' : 'Request a trial'}
              </button>
              <button type="button" onClick={onLogin} className="px-6 py-3 rounded-2xl border border-silver-300 dark:border-charcoal-700 font-bold hover:border-gold-500 transition">
                {ar ? 'عندي حساب' : 'I have an account'}
              </button>
            </div>
          </div>

          {/* App preview (pure UI, no real data) */}
          <div className="relative mx-auto w-full max-w-sm animate-page-in">
            <div className="rounded-[2.2rem] border-8 border-charcoal-900 dark:border-charcoal-700 bg-silver-50 dark:bg-charcoal-900 shadow-2xl overflow-hidden">
              <div className="bg-charcoal-900 text-white p-4">
                <div className="text-[11px] text-gold-400 font-bold">SPACE HR</div>
                <div className="font-bold mt-1">{ar ? 'صباح الخير ☀️' : 'Good morning ☀️'}</div>
                <div className="text-2xl font-bold tabular-nums mt-1" dir="ltr">09:02</div>
              </div>
              <div className="p-4 flex flex-col items-center gap-2">
                <div className="relative w-28 h-28">
                  <span className="absolute inset-0 rounded-full bg-emerald-500 animate-punch-ring" />
                  <span className="relative w-28 h-28 rounded-full bg-gradient-to-br from-emerald-500 to-emerald-700 text-white flex flex-col items-center justify-center">
                    <Fingerprint className="w-10 h-10" />
                    <b>{ar ? 'ابصم' : 'Punch'}</b>
                  </span>
                </div>
                <div className="w-full grid grid-cols-2 gap-2 mt-2">
                  {[
                    [ar ? 'حضور اليوم' : 'Present', '42'],
                    [ar ? 'تأخير' : 'Late', '3'],
                  ].map(([k, v]) => (
                    <div key={k} className="rounded-xl bg-white dark:bg-charcoal-800 border border-silver-200 dark:border-charcoal-700 p-2">
                      <div className="text-[10px] text-silver-500">{k}</div>
                      <div className="font-extrabold">{v}</div>
                    </div>
                  ))}
                </div>
                <div className="w-full h-16 flex items-end gap-1.5 mt-1">
                  {[60, 80, 70, 95, 85, 75, 90].map((h, i) => (
                    <div key={i} className="flex-1 rounded-t bg-gold-500/80" style={{ height: `${h}%` }} />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="max-w-6xl mx-auto px-4 py-14 scroll-mt-16">
        <h2 className="text-2xl sm:text-3xl font-bold text-center">{ar ? 'كل اللي تحتاجه لإدارة فريقك' : 'Everything to run your team'}</h2>
        <p className="text-center text-silver-500 mt-2">{ar ? 'من أول البصمة لحد المرتب' : 'From the first punch to the payslip'}</p>
        <div className="mt-10 grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {FEATURES.map(({ icon: Icon, ar: a, en }) => (
            <div key={en[0]} className="rounded-2xl bg-white dark:bg-charcoal-900 border border-silver-200 dark:border-charcoal-700 p-5 hover:border-gold-500 hover:-translate-y-0.5 transition">
              <span className="w-11 h-11 rounded-xl bg-gold-500/15 text-gold-600 dark:text-gold-400 flex items-center justify-center">
                <Icon className="w-5 h-5" />
              </span>
              <h3 className="mt-3 font-bold">{ar ? a[0] : en[0]}</h3>
              <p className="mt-1 text-sm text-silver-500 dark:text-silver-300 leading-relaxed">{ar ? a[1] : en[1]}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Pricing */}
      {plans.length > 0 && (
        <section id="pricing" className="bg-white dark:bg-charcoal-900 border-y border-silver-200 dark:border-charcoal-800 scroll-mt-16">
          <div className="max-w-6xl mx-auto px-4 py-14">
            <h2 className="text-2xl sm:text-3xl font-bold text-center">{ar ? 'الباقات والأسعار' : 'Plans & pricing'}</h2>
            <div className="mt-5 flex justify-center">
              <div className="inline-flex p-1 rounded-xl bg-silver-100 dark:bg-charcoal-800 text-sm font-semibold">
                <button type="button" onClick={() => setAnnual(false)} className={`px-4 py-1.5 rounded-lg ${!annual ? 'bg-white dark:bg-charcoal-700 shadow' : 'text-silver-500'}`}>{ar ? 'شهري' : 'Monthly'}</button>
                <button type="button" onClick={() => setAnnual(true)} className={`px-4 py-1.5 rounded-lg ${annual ? 'bg-white dark:bg-charcoal-700 shadow' : 'text-silver-500'}`}>{ar ? 'سنوي (شهرين هدية)' : 'Yearly (2 months free)'}</button>
              </div>
            </div>
            <div className="mt-8 grid md:grid-cols-3 gap-4">
              {plans.map((p, i) => {
                const featured = plans.length === 3 ? i === 1 : false;
                const features = Array.isArray(p.features) ? (p.features as string[]) : [];
                return (
                  <div key={p.id} className={`relative rounded-3xl p-6 border ${featured ? 'bg-charcoal-900 text-white border-gold-500 shadow-2xl md:-translate-y-2' : 'bg-silver-50 dark:bg-charcoal-950 border-silver-200 dark:border-charcoal-700'}`}>
                    {featured && (
                      <span className="absolute -top-3 start-6 px-3 py-0.5 rounded-full bg-gold-500 text-charcoal-950 text-xs font-bold">{ar ? 'الأكثر طلباً' : 'Most popular'}</span>
                    )}
                    <h3 className="font-bold text-lg">{ar ? p.name_ar : p.name_en}</h3>
                    <div className="mt-3 flex items-end gap-1">
                      <span className="text-4xl font-extrabold tabular-nums">{fmtNumber(annual ? p.annual_price : p.monthly_price, 0)}</span>
                      <span className={`text-sm mb-1 ${featured ? 'text-silver-300' : 'text-silver-500'}`}>{ar ? `ج.م / ${annual ? 'سنة' : 'شهر'}` : `EGP / ${annual ? 'year' : 'month'}`}</span>
                    </div>
                    <div className={`mt-1 text-xs ${featured ? 'text-silver-300' : 'text-silver-500'}`}>
                      {ar ? `حتى ${p.max_employees} موظف · ${p.max_branches} فرع` : `Up to ${p.max_employees} staff · ${p.max_branches} branches`}
                    </div>
                    <ul className="mt-5 space-y-2 text-sm">
                      {features.map((f) => (
                        <li key={f} className="flex items-center gap-2">
                          <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                          {FEATURE_LABELS[f] ? (ar ? FEATURE_LABELS[f][0] : FEATURE_LABELS[f][1]) : f}
                        </li>
                      ))}
                    </ul>
                    <button type="button" onClick={onRequestDemo} className={`mt-6 w-full py-2.5 rounded-xl font-bold ${featured ? 'bg-gold-500 text-charcoal-950' : 'bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950'}`}>
                      {ar ? 'ابدأ التجربة' : 'Start a trial'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* CTA */}
      <section className="max-w-6xl mx-auto px-4 py-14">
        <div className="rounded-3xl bg-gradient-to-br from-charcoal-900 to-charcoal-800 text-white p-8 sm:p-10 flex flex-col sm:flex-row items-center justify-between gap-6 relative overflow-hidden">
          <div className="absolute -bottom-20 -end-10 w-72 h-72 rounded-full bg-gold-500/20 blur-3xl" />
          <div className="relative">
            <h2 className="text-2xl font-bold">{ar ? 'جاهز تنظّم شغل فريقك؟' : 'Ready to organise your team?'}</h2>
            <p className="text-silver-300 mt-1">{ar ? 'سجّل طلب شركتك، وهنفعّلك ونساعدك تضيف موظفينك.' : 'Register your company and we will activate it and help you add your staff.'}</p>
          </div>
          <button type="button" onClick={onRequestDemo} className="relative px-6 py-3 rounded-2xl bg-gold-500 text-charcoal-950 font-bold whitespace-nowrap">
            {ar ? 'اطلب تجربة' : 'Request a trial'}
          </button>
        </div>
      </section>

      <footer className="border-t border-silver-200 dark:border-charcoal-800 py-6 text-center text-xs text-silver-500">
        <BrandLogo size="sm" className="mb-2" />
        <div>© {new Date().getFullYear()} SPACE HR</div>
      </footer>
    </div>
  );
}
