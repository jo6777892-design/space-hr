import { useEffect, useState } from 'react';
import { CreditCard, Users } from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { CompanySubscription, SubscriptionPlan } from '../../database';
import { fmtDate } from '../utils/format';

export function CompanySubscriptionPage() {
  const { company, locale } = useAuth();
  const [subscription, setSubscription] = useState<CompanySubscription | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [empCount, setEmpCount] = useState(0);

  useEffect(() => {
    if (!company?.id) return;
    Promise.all([
      supabase
        .from('company_subscriptions')
        .select('*, subscription_plans(*)')
        .eq('company_id', company.id)
        .maybeSingle(),
      supabase.from('subscription_plans').select('*').eq('is_active', true).order('sort_order'),
      supabase.from('employees').select('id', { count: 'exact', head: true }).eq('is_active', true),
    ]).then(([subRes, planRes, empRes]) => {
      if (subRes.data) setSubscription(subRes.data as CompanySubscription);
      if (planRes.data) setPlans(planRes.data as SubscriptionPlan[]);
      setEmpCount(empRes.count || 0);
    });
  }, [company?.id]);

  const currentPlan = subscription?.subscription_plans;
  const maxEmp = subscription?.max_employees_override || currentPlan?.max_employees || 25;
  const usagePct = Math.min(100, Math.round((empCount / maxEmp) * 100));

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-gold-400 dark:text-charcoal-950 flex items-center justify-center">
              <CreditCard className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-lg">
                {currentPlan ? (locale === 'ar' ? currentPlan.name_ar : currentPlan.name_en) : 'Starter'}
              </h3>
              <p className="text-xs text-silver-500">
                {locale === 'ar' ? 'الحالة:' : 'Status:'}{' '}
                <strong className="text-gold-600 dark:text-gold-400">{subscription?.status || 'trial'}</strong> •{' '}
                {subscription?.ends_at ? fmtDate(subscription.ends_at, locale === 'ar') : '-'}
              </p>
            </div>
          </div>
          <div className="text-end">
            <div className="text-xs text-silver-500 flex items-center gap-1 justify-end">
              <Users className="w-3.5 h-3.5" />
              {empCount} / {maxEmp} {locale === 'ar' ? 'موظف نشط' : 'active employees'}
            </div>
            <div className="w-48 h-2.5 bg-silver-200 dark:bg-charcoal-800 rounded-full mt-1.5 overflow-hidden">
              <div className="h-full bg-gold-500 rounded-full" style={{ width: `${usagePct}%` }} />
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {plans.map((p) => {
          const isCurrent = p.id === subscription?.plan_id;
          return (
            <div
              key={p.id}
              className={`rounded-2xl border p-5 space-y-3 ${
                isCurrent
                  ? 'border-gold-500 bg-gold-500/5 dark:bg-charcoal-900'
                  : 'border-silver-200 dark:border-charcoal-700 bg-white dark:bg-charcoal-900'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-gold-500">{p.code}</span>
                {isCurrent && (
                  <span className="px-2 py-0.5 rounded-full bg-gold-500 text-charcoal-950 text-[10px] font-bold">
                    {locale === 'ar' ? 'الباقة الحالية' : 'Current'}
                  </span>
                )}
              </div>
              <h4 className="font-bold text-base">{locale === 'ar' ? p.name_ar : p.name_en}</h4>
              <div className="text-2xl font-extrabold">
                {p.monthly_price} {p.currency}
                <span className="text-xs font-normal text-silver-500">/{locale === 'ar' ? 'شهر' : 'mo'}</span>
              </div>
              <p className="text-xs text-silver-500">{locale === 'ar' ? p.description_ar : p.description_en}</p>
              <div className="text-xs pt-2 border-t border-silver-200 dark:border-charcoal-700">
                {locale === 'ar'
                  ? `حتى ${p.max_employees} موظف • ${p.max_branches} فروع`
                  : `Up to ${p.max_employees} employees • ${p.max_branches} branches`}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
