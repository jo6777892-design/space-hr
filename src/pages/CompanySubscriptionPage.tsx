import { useEffect, useState } from 'react';
import { Building2, CalendarClock, CreditCard, Users } from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { SubscriptionPlan } from '../../database';
import { fmtDate, fmtNumber } from '../utils/format';
import { PlanCards, PlanTerms } from '../components/PlanCards';
import { Skeleton } from '../components/Feedback';
import { WhatsAppIcon } from '../components/WhatsAppIcon';
import { whatsappLink } from '../config/contact';

interface Overview {
  plan_id: string | null;
  plan_code: string | null;
  name_ar: string | null;
  name_en: string | null;
  status: string | null;
  billing_cycle: 'monthly' | 'annual' | null;
  starts_at: string | null;
  ends_at: string | null;
  price: number | null;
  is_custom_price: boolean;
  max_employees: number | null;
  max_branches: number | null;
  employees: number;
  branches: number;
}

const STATUS: Record<string, [string, string, string]> = {
  trial: ['فترة تجريبية', 'Trial', 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300'],
  active: ['مفعّل', 'Active', 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'],
  suspended: ['موقوف', 'Suspended', 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300'],
  expired: ['منتهي', 'Expired', 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'],
};

function Usage({ icon, label, used, max, ar }: { icon: React.ReactNode; label: string; used: number; max: number | null; ar: boolean }) {
  const pct = max ? Math.min(100, Math.round((used / max) * 100)) : 0;
  const full = max != null && used >= max;
  return (
    <div className="rounded-2xl border border-silver-200 dark:border-charcoal-700 p-4">
      <div className="flex items-center justify-between text-sm">
        <span className="flex items-center gap-2 font-semibold">{icon}{label}</span>
        <span className="tabular-nums font-bold">
          {fmtNumber(used)} / {max == null ? (ar ? 'حسب الاتفاق' : 'custom') : fmtNumber(max)}
        </span>
      </div>
      {max != null && (
        <>
          <div className="mt-2 h-2.5 rounded-full bg-silver-200 dark:bg-charcoal-800 overflow-hidden">
            <div className={`h-full rounded-full ${full ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-gold-500'}`} style={{ width: `${pct}%` }} />
          </div>
          <div className={`mt-1.5 text-[11px] ${full ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-silver-500'}`}>
            {full
              ? ar ? 'وصلت للحد الأقصى — رقّي الباقة عشان تضيف أكتر.' : 'Limit reached — upgrade to add more.'
              : ar ? `متاح ${fmtNumber(max - used)}` : `${fmtNumber(max - used)} available`}
          </div>
        </>
      )}
    </div>
  );
}

export function CompanySubscriptionPage() {
  const { company, locale } = useAuth();
  const ar = locale === 'ar';
  const [ov, setOv] = useState<Overview | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [annual, setAnnual] = useState(false);

  useEffect(() => {
    Promise.all([
      supabase.rpc('company_subscription_overview'),
      supabase.from('subscription_plans').select('*').eq('is_active', true).order('sort_order'),
    ]).then(([o, p]) => {
      const data = (o.data as Overview | null) || null;
      setOv(data);
      if (data?.billing_cycle === 'annual') setAnnual(true);
      setPlans((p.data as SubscriptionPlan[]) || []);
      setLoading(false);
    });
  }, [company?.id]);

  const askFor = (p: SubscriptionPlan) => {
    const current = ov?.plan_code ? (ar ? ov.name_ar : ov.name_en) : null;
    const name = ar ? p.name_ar : p.name_en;
    const text = ar
      ? `أهلاً، أنا من شركة "${company?.name || ''}" على SPACE HR${current ? ` (الباقة الحالية: ${current})` : ''}. عايز أنقل لباقة ${name}${p.is_custom_price ? '' : annual ? ' — سنوي' : ' — شهري'}.`
      : `Hi, I'm from "${company?.name || ''}" on SPACE HR${current ? ` (current plan: ${current})` : ''}. I'd like to move to the ${name} plan${p.is_custom_price ? '' : annual ? ' — yearly' : ' — monthly'}.`;
    window.open(whatsappLink(text), '_blank', 'noopener,noreferrer');
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32" />
        <div className="grid sm:grid-cols-2 gap-3"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
      </div>
    );
  }

  const st = ov?.status ? STATUS[ov.status] : null;
  const daysLeft = ov?.ends_at ? Math.ceil((new Date(ov.ends_at).getTime() - Date.now()) / 86400000) : null;
  const currentIndex = plans.findIndex((p) => p.id === ov?.plan_id);

  return (
    <div className="space-y-6">
      {/* Current plan */}
      <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-charcoal-900 dark:bg-gold-500 text-gold-400 dark:text-charcoal-950 flex items-center justify-center">
              <CreditCard className="w-6 h-6" />
            </div>
            <div>
              <div className="text-xs text-silver-500">{ar ? 'باقتك الحالية' : 'Your plan'}</div>
              <h3 className="font-bold text-xl flex items-center gap-2">
                {ov?.plan_code ? (ar ? ov.name_ar : ov.name_en) : ar ? 'مفيش باقة' : 'No plan'}
                {st && <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${st[2]}`}>{ar ? st[0] : st[1]}</span>}
              </h3>
            </div>
          </div>
          <div className="text-end">
            <div className="text-2xl font-extrabold tabular-nums">
              {ov?.is_custom_price
                ? ar ? 'حسب الاتفاق' : 'Custom'
                : ov?.price != null
                ? <>{fmtNumber(ov.price, 0)} <span className="text-sm font-normal text-silver-500">{ar ? `ج.م / ${ov.billing_cycle === 'annual' ? 'سنة' : 'شهر'}` : `EGP / ${ov.billing_cycle === 'annual' ? 'year' : 'month'}`}</span></>
                : '—'}
            </div>
            {ov?.ends_at && (
              <div className={`text-xs flex items-center gap-1 justify-end mt-1 ${daysLeft != null && daysLeft <= 3 ? 'text-rose-600 font-semibold' : 'text-silver-500'}`}>
                <CalendarClock className="w-3.5 h-3.5" />
                {ov.status === 'trial' ? (ar ? 'التجربة بتنتهي ' : 'Trial ends ') : ar ? 'التجديد ' : 'Renews '}
                {fmtDate(ov.ends_at, ar)}
                {daysLeft != null && daysLeft >= 0 && ` (${ar ? `باقي ${daysLeft} يوم` : `${daysLeft} days left`})`}
              </div>
            )}
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <Usage icon={<Users className="w-4 h-4 text-gold-500" />} label={ar ? 'الموظفين النشطين' : 'Active staff'} used={ov?.employees || 0} max={ov?.max_employees ?? null} ar={ar} />
          <Usage icon={<Building2 className="w-4 h-4 text-gold-500" />} label={ar ? 'الفروع' : 'Branches'} used={ov?.branches || 0} max={ov?.max_branches ?? null} ar={ar} />
        </div>

        <a
          href={whatsappLink(ar ? `أهلاً، عندي استفسار عن اشتراك شركة "${company?.name || ''}" على SPACE HR.` : `Hi, I have a question about "${company?.name || ''}" subscription on SPACE HR.`)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-bold"
        >
          <WhatsAppIcon className="w-4 h-4" />
          {ar ? 'تجديد أو استفسار على واتساب' : 'Renew or ask on WhatsApp'}
        </a>
      </div>

      {/* Compare and upgrade */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-bold text-lg">{ar ? 'قارن الباقات ورقّي' : 'Compare & upgrade'}</h3>
          <div className="inline-flex p-1 rounded-xl bg-silver-100 dark:bg-charcoal-800 text-sm font-semibold">
            <button type="button" onClick={() => setAnnual(false)} className={`px-4 py-1.5 rounded-lg ${!annual ? 'bg-white dark:bg-charcoal-700 shadow' : 'text-silver-500'}`}>{ar ? 'شهري' : 'Monthly'}</button>
            <button type="button" onClick={() => setAnnual(true)} className={`px-4 py-1.5 rounded-lg ${annual ? 'bg-white dark:bg-charcoal-700 shadow' : 'text-silver-500'}`}>{ar ? 'سنوي (شهرين هدية)' : 'Yearly (2 months free)'}</button>
          </div>
        </div>
        <PlanCards
          plans={plans}
          annual={annual}
          ar={ar}
          currentPlanId={ov?.plan_id}
          actionLabel={(p, isCurrent) => {
            if (isCurrent) return ar ? 'باقتك الحالية' : 'Current plan';
            if (p.is_custom_price) return ar ? 'تواصل معانا' : 'Contact us';
            const idx = plans.findIndex((x) => x.id === p.id);
            return currentIndex >= 0 && idx < currentIndex ? (ar ? 'انقل للباقة دي' : 'Switch to this plan') : ar ? 'رقّي للباقة دي' : 'Upgrade';
          }}
          onAction={askFor}
        />
        <p className="text-center text-xs text-silver-500">
          {ar
            ? 'تغيير الباقة بيتم بعد تأكيد الدفع، ومفيش أي بيانات موظفين أو فروع بتتمسح عند التغيير.'
            : 'Plan changes apply after payment is confirmed; no staff or branch data is ever deleted.'}
        </p>
        <PlanTerms ar={ar} />
      </div>
    </div>
  );
}
