import { useEffect, useState } from 'react';
import { BellRing, Clock, Gift, Trophy, X } from 'lucide-react';
import { useAuth } from '../../AuthContext';
import { enablePush, getPushState, sendTestPush } from '../utils/push';
import { toast } from './Toast';

const KEY = 'space_hr_push_prompt_later';
const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Asks once after sign-in to allow phone notifications. Browsers only show their permission dialog
 * after a tap, so this card holds the button that triggers it. "Later" hides it for 3 days.
 */
export function PushPrompt() {
  const { profile, locale } = useAuth();
  const ar = locale === 'ar';
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!profile || profile.role === 'owner') return;
    const later = Number(localStorage.getItem(KEY) || 0);
    if (Date.now() - later < SNOOZE_MS) return;
    let alive = true;
    const t = window.setTimeout(() => {
      getPushState()
        .then((s) => alive && setShow(s === 'off'))
        .catch(() => undefined);
    }, 1500);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [profile?.id]);

  if (!show || !profile) return null;

  const later = () => {
    localStorage.setItem(KEY, String(Date.now()));
    setShow(false);
  };

  const allow = async () => {
    setBusy(true);
    try {
      const state = await enablePush(profile.id, profile.company_id);
      if (state === 'on') {
        toast(ar ? 'تمام! الإشعارات هتوصلك على الجهاز ده ✔' : 'Done! Notifications will reach this device ✔');
        sendTestPush();
        setShow(false);
      } else if (state === 'denied') {
        toast(ar ? 'اترفض الإذن. تقدر تفتحه من إعدادات المتصفح للموقع.' : 'Permission denied. You can allow it in site settings.', 'warning');
        setShow(false);
      } else {
        later();
      }
    } catch (e) {
      toast((ar ? 'تعذر تفعيل الإشعارات: ' : 'Could not enable notifications: ') + (e as Error).message, 'error');
    }
    setBusy(false);
  };

  const points = [
    { icon: <Clock className="w-4 h-4" />, text: ar ? 'قبل شيفتك، ولو اتأخرت، ولما الشيفت يخلص' : 'Before your shift, when late, and at shift end' },
    { icon: <Gift className="w-4 h-4" />, text: ar ? 'لما تنزل لك مكافأة أو خصم' : 'When a bonus or deduction is added' },
    { icon: <Trophy className="w-4 h-4" />, text: ar ? 'لو بقيت موظف الشهر، والرد على إجازتك وسلفتك' : 'Employee of the month, leave and advance decisions' },
  ];

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-charcoal-950/50 p-3" role="dialog" aria-modal="true">
      <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-charcoal-900 border border-silver-200 dark:border-charcoal-700 shadow-2xl p-5 animate-page-in">
        <div className="flex items-start justify-between">
          <span className="w-12 h-12 rounded-2xl bg-gold-500 text-charcoal-950 flex items-center justify-center">
            <BellRing className="w-6 h-6" />
          </span>
          <button type="button" onClick={later} className="p-1.5 rounded-lg text-silver-400 hover:bg-silver-100 dark:hover:bg-charcoal-800" aria-label={ar ? 'إغلاق' : 'Close'}>
            <X className="w-5 h-5" />
          </button>
        </div>
        <h3 className="mt-3 text-lg font-bold">{ar ? 'فعّل الإشعارات على موبايلك' : 'Turn on phone notifications'}</h3>
        <p className="mt-1 text-sm text-silver-500">{ar ? 'هيوصلك تنبيه حتى والتطبيق مقفول:' : 'Get alerts even when the app is closed:'}</p>
        <ul className="mt-3 space-y-2">
          {points.map((p) => (
            <li key={p.text} className="flex items-center gap-2 text-sm">
              <span className="text-gold-600 dark:text-gold-400">{p.icon}</span>
              {p.text}
            </li>
          ))}
        </ul>
        <div className="mt-5 flex gap-2">
          <button type="button" disabled={busy} onClick={allow} className="flex-1 py-3 rounded-2xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 font-bold text-sm disabled:opacity-50">
            {busy ? '...' : ar ? 'سماح بالإشعارات' : 'Allow notifications'}
          </button>
          <button type="button" onClick={later} className="px-4 py-3 rounded-2xl border border-silver-300 dark:border-charcoal-700 text-sm font-semibold">
            {ar ? 'بعدين' : 'Later'}
          </button>
        </div>
      </div>
    </div>
  );
}
