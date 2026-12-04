import { Building2, Check, Headphones, Users } from 'lucide-react';
import { SubscriptionPlan } from '../../database';
import { fmtNumber } from '../utils/format';

// Every plan includes every product feature that exists today; plans differ by size (and priority support).
const ALL_FEATURES_AR = ['بصمة حضور بالموقع', 'الإجازات والسلف', 'المرتبات والخصومات', 'جداول الشيفتات', 'التارجت والمبيعات', 'المخزن', 'التقارير', 'إشعارات على الموبايل'];
const ALL_FEATURES_EN = ['Location check-in', 'Leaves & advances', 'Payroll & deductions', 'Shift schedules', 'Sales targets', 'Inventory', 'Reports', 'Phone notifications'];

export const planFeatures = (p: SubscriptionPlan) => (Array.isArray(p.features) ? (p.features as string[]) : []);

export function PlanCards({
  plans,
  annual,
  ar,
  currentPlanId,
  featuredCode = 'growth',
  actionLabel,
  onAction,
}: {
  plans: SubscriptionPlan[];
  annual: boolean;
  ar: boolean;
  currentPlanId?: string | null;
  featuredCode?: string;
  actionLabel: (p: SubscriptionPlan, isCurrent: boolean) => string;
  onAction: (p: SubscriptionPlan) => void;
}) {
  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
      {plans.map((p) => {
        const isCurrent = p.id === currentPlanId;
        const featured = !currentPlanId && p.code === featuredCode;
        const dark = featured;
        const sub = dark ? 'text-silver-300' : 'text-silver-500';
        const price = annual ? p.annual_price : p.monthly_price;
        const priority = planFeatures(p).includes('priority_support');
        return (
          <div
            key={p.id}
            className={`relative rounded-3xl p-5 border flex flex-col ${
              dark
                ? 'bg-charcoal-900 text-white border-gold-500 shadow-2xl'
                : isCurrent
                ? 'bg-gold-500/5 border-gold-500 dark:bg-charcoal-900'
                : 'bg-white dark:bg-charcoal-900 border-silver-200 dark:border-charcoal-700'
            }`}
          >
            {(featured || isCurrent) && (
              <span className="absolute -top-3 start-5 px-3 py-0.5 rounded-full bg-gold-500 text-charcoal-950 text-[11px] font-bold">
                {isCurrent ? (ar ? 'باقتك الحالية' : 'Your plan') : ar ? 'الأكثر طلباً' : 'Most popular'}
              </span>
            )}
            <div className="text-[11px] font-bold uppercase tracking-wider text-gold-500">{p.name_en}</div>
            <h3 className="font-bold text-lg">{ar ? p.name_ar : p.name_en}</h3>

            <div className="mt-3 min-h-[3.5rem]">
              {p.is_custom_price ? (
                <>
                  <div className="text-2xl font-extrabold">{ar ? 'حسب الاتفاق' : 'Custom'}</div>
                  <div className={`text-xs ${sub}`}>{ar ? 'السعر حسب احتياجات شركتك' : 'Priced for your needs'}</div>
                </>
              ) : (
                <>
                  <div className="flex items-end gap-1">
                    <span className="text-3xl font-extrabold tabular-nums">{fmtNumber(price, 0)}</span>
                    <span className={`text-xs mb-1 ${sub}`}>{ar ? `ج.م / ${annual ? 'سنة' : 'شهر'}` : `EGP / ${annual ? 'year' : 'month'}`}</span>
                  </div>
                  <div className={`text-[11px] ${sub}`}>
                    {annual
                      ? ar ? `يعني ${fmtNumber(p.annual_price / 12, 0)} ج.م في الشهر — شهرين مجاناً` : `= ${fmtNumber(p.annual_price / 12, 0)} EGP/month — 2 months free`
                      : ar ? `أو ${fmtNumber(p.annual_price, 0)} ج.م في السنة` : `or ${fmtNumber(p.annual_price, 0)} EGP/year`}
                  </div>
                </>
              )}
            </div>

            <ul className="mt-4 space-y-2 text-sm">
              <li className="flex items-center gap-2 font-semibold">
                <Users className="w-4 h-4 text-gold-500 shrink-0" />
                {p.max_employees == null ? (ar ? 'عدد الموظفين حسب الاتفاق' : 'Staff by agreement') : ar ? `حتى ${fmtNumber(p.max_employees)} موظف` : `Up to ${fmtNumber(p.max_employees)} staff`}
              </li>
              <li className="flex items-center gap-2 font-semibold">
                <Building2 className="w-4 h-4 text-gold-500 shrink-0" />
                {p.max_branches == null
                  ? ar ? 'عدد الفروع حسب الاتفاق' : 'Branches by agreement'
                  : p.max_branches === 1
                  ? ar ? 'فرع واحد' : '1 branch'
                  : ar ? `${fmtNumber(p.max_branches)} فروع` : `${fmtNumber(p.max_branches)} branches`}
              </li>
              {priority && (
                <li className="flex items-center gap-2 font-semibold">
                  <Headphones className="w-4 h-4 text-gold-500 shrink-0" />
                  {ar ? 'أولوية في الدعم الفني' : 'Priority support'}
                </li>
              )}
              {(ar ? ALL_FEATURES_AR : ALL_FEATURES_EN).map((f) => (
                <li key={f} className={`flex items-center gap-2 text-xs ${sub}`}>
                  <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  {f}
                </li>
              ))}
            </ul>

            <button
              type="button"
              disabled={isCurrent}
              onClick={() => onAction(p)}
              className={`mt-5 w-full py-2.5 rounded-xl font-bold text-sm disabled:opacity-60 ${
                dark ? 'bg-gold-500 text-charcoal-950' : 'bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950'
              }`}
            >
              {actionLabel(p, isCurrent)}
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function PlanTerms({ ar }: { ar: boolean }) {
  const items = ar
    ? ['كل الأسعار بالجنيه المصري.', 'الاشتراك السنوي = 10 شهور بس (شهرين مجاناً).', 'تجربة مجانية 14 يوم.', 'مينفعش تزوّد عن حد الموظفين أو الفروع غير بترقية الباقة.']
    : ['All prices in Egyptian pounds.', 'Yearly = pay 10 months (2 months free).', '14-day free trial.', 'Staff and branch limits need a plan upgrade to exceed.'];
  return (
    <ul className="flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-silver-500">
      {items.map((t) => (
        <li key={t} className="flex items-center gap-1.5">
          <Check className="w-3.5 h-3.5 text-emerald-500" />
          {t}
        </li>
      ))}
    </ul>
  );
}
