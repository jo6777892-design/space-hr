import { useState } from 'react';
import { Banknote, Lock, Unlock } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { AdvancesPanel } from './AdvancesPanel';
import { setAdvancesEnabledLocal, useAdvancesEnabled } from './src/hooks/useAdvancesEnabled';
import { toast } from './src/components/Toast';

/** Salary advances. The accountant alone opens or closes requests for the whole company. */
export function AdvancesPage() {
  const { profile, locale } = useAuth();
  const ar = locale === 'ar';
  const enabled = useAdvancesEnabled();
  const isAccountant = profile?.role === 'accountant';
  const [busy, setBusy] = useState(false);

  const flip = async () => {
    const next = !enabled;
    if (!next && !window.confirm(ar ? 'تقفل طلب السلف؟ الموظفين مش هيشوفوا صفحة السلف لحد ما تفتحها تاني.' : 'Close salary advances? Staff will not see the page until you open it again.')) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('set_company_advances_enabled', { p_enabled: next });
    setBusy(false);
    if (error) {
      toast(ar ? 'تعذر تغيير الحالة: ' + error.message : error.message, 'error');
      return;
    }
    setAdvancesEnabledLocal(data === true);
    toast(
      data
        ? ar ? 'تم فتح طلب السلف وإبلاغ الموظفين ✔' : 'Advances opened; staff notified ✔'
        : ar ? 'تم قفل طلب السلف وإخفاء الصفحة عن الموظفين.' : 'Advances closed and hidden from staff.',
      data ? 'success' : 'info',
    );
  };

  return (
    <div className="space-y-4">
      {isAccountant && (
        <div className={`rounded-2xl border p-4 flex flex-wrap items-center gap-3 ${enabled ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/20' : 'border-silver-200 dark:border-charcoal-700 bg-white dark:bg-charcoal-900'}`}>
          <span className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center ${enabled ? 'bg-emerald-600 text-white' : 'bg-silver-200 dark:bg-charcoal-800 text-silver-600'}`}>
            {enabled ? <Unlock className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </span>
          <div className="flex-1 min-w-[12rem] text-sm">
            <div className="font-bold">{enabled ? (ar ? 'طلب السلف مفتوح' : 'Advances are open') : ar ? 'طلب السلف مقفول' : 'Advances are closed'}</div>
            <div className="text-xs text-silver-500 mt-0.5">
              {enabled
                ? ar ? 'الموظفين شايفين صفحة السلف ويقدروا يطلبوا.' : 'Staff can see the page and send requests.'
                : ar ? 'الصفحة مخفية عن الموظفين ومحدش يقدر يطلب سلفة.' : 'The page is hidden from staff and no one can request.'}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            disabled={busy}
            onClick={flip}
            className={`relative w-14 h-8 rounded-full transition disabled:opacity-50 ${enabled ? 'bg-emerald-600' : 'bg-silver-300 dark:bg-charcoal-700'}`}
            aria-label={ar ? 'إظهار أو إخفاء طلب السلف' : 'Show or hide salary advances'}
          >
            <span className={`absolute top-1 w-6 h-6 rounded-full bg-white shadow transition-all ${enabled ? 'start-7' : 'start-1'}`} />
          </button>
        </div>
      )}

      {!enabled && !isAccountant ? (
        <div className="rounded-2xl border border-silver-200 dark:border-charcoal-700 p-8 text-center text-sm text-silver-500">
          <Banknote className="w-8 h-8 mx-auto mb-2 text-silver-400" />
          {ar ? 'طلب السلف مقفول حالياً.' : 'Salary advances are closed right now.'}
        </div>
      ) : (
        <AdvancesPanel requestsOpen={enabled} />
      )}
    </div>
  );
}
