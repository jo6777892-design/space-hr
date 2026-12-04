import { useEffect, useState } from 'react';
import { BellRing, BellOff, Share } from 'lucide-react';
import { useAuth } from '../../AuthContext';
import { disablePush, enablePush, getPushState, PushState, sendTestPush } from '../utils/push';
import { toast } from './Toast';

/** "Notifications on this phone" switch. compact = small card for the notifications page. */
export function PushToggle({ compact = false }: { compact?: boolean }) {
  const { profile, locale } = useAuth();
  const ar = locale === 'ar';
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getPushState().then(setState).catch(() => setState('unsupported'));
  }, []);

  if (!profile || state === null || state === 'unsupported') return null;
  if (compact && state === 'on') return null;

  const turnOn = async () => {
    setBusy(true);
    try {
      const next = await enablePush(profile.id, profile.company_id);
      setState(next);
      if (next === 'on') {
        toast(ar ? 'تم تفعيل الإشعارات على الجهاز ده ✔' : 'Notifications enabled on this device ✔');
        sendTestPush();
      } else if (next === 'denied') {
        toast(ar ? 'الإشعارات مقفولة من إعدادات المتصفح. افتحها من إعدادات الموقع.' : 'Notifications are blocked in browser settings.', 'warning');
      }
    } catch (e) {
      toast((ar ? 'تعذر تفعيل الإشعارات: ' : 'Could not enable notifications: ') + (e as Error).message, 'error');
    }
    setBusy(false);
  };

  const turnOff = async () => {
    setBusy(true);
    await disablePush().catch(() => undefined);
    setState('off');
    setBusy(false);
    toast(ar ? 'تم إيقاف الإشعارات على الجهاز ده.' : 'Notifications turned off on this device.', 'info');
  };

  return (
    <div className={`rounded-2xl border p-4 flex items-center gap-3 ${state === 'on' ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/20' : 'border-gold-500/40 bg-gold-500/5'}`}>
      <span className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center ${state === 'on' ? 'bg-emerald-600 text-white' : 'bg-gold-500 text-charcoal-950'}`}>
        {state === 'on' ? <BellRing className="w-5 h-5" /> : <BellOff className="w-5 h-5" />}
      </span>
      <div className="flex-1 min-w-0 text-sm">
        <div className="font-bold">{ar ? 'إشعارات على الموبايل' : 'Phone notifications'}</div>
        <div className="text-xs text-silver-500 mt-0.5">
          {state === 'on'
            ? ar ? 'شغالة: هيوصلك تنبيه حتى والتطبيق مقفول.' : 'On: alerts arrive even when the app is closed.'
            : state === 'denied'
            ? ar ? 'مقفولة من إعدادات المتصفح للموقع ده.' : 'Blocked in this site’s browser settings.'
            : state === 'ios-needs-install'
            ? (
              <span className="inline-flex items-center gap-1 flex-wrap">
                {ar ? 'على الآيفون: ثبّت التطبيق الأول' : 'On iPhone: install the app first'} (<Share className="w-3 h-3" /> {ar ? '← إضافة إلى الشاشة الرئيسية' : '→ Add to Home Screen'})
              </span>
            )
            : ar ? 'فعّلها عشان يوصلك "اتأخرت" و"اتوافق على إجازتك" فوراً.' : 'Turn on to get late alerts and leave decisions instantly.'}
        </div>
      </div>
      {state === 'off' && (
        <button type="button" disabled={busy} onClick={turnOn} className="shrink-0 px-3 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-xs font-bold disabled:opacity-50">
          {busy ? '...' : ar ? 'تفعيل' : 'Turn on'}
        </button>
      )}
      {state === 'on' && !compact && (
        <button type="button" disabled={busy} onClick={turnOff} className="shrink-0 px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 text-xs font-bold disabled:opacity-50">
          {ar ? 'إيقاف' : 'Turn off'}
        </button>
      )}
    </div>
  );
}
