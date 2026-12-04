import { useCallback, useEffect, useState } from 'react';
import { Smartphone } from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';

const DEVICE_KEY = 'space_hr_device_id';

/** A stable random id for this browser / phone (kept in local storage). */
export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id || id.length < 16) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return 'no-storage-device-000000';
  }
}

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iPod/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'Mac' : 'Device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'Browser';
  return `${os} · ${browser}`;
}

type State = 'checking' | 'ok' | 'pending' | 'rejected' | 'error';

/**
 * Each staff account works on one phone. Signing in on another phone shows this screen
 * until the manager (or company owner) approves the new device.
 */
export function DeviceGate({ children }: { children: React.ReactNode }) {
  const { profile, locale, signOut } = useAuth();
  const ar = locale === 'ar';
  const [state, setState] = useState<State>('checking');

  const check = useCallback(async () => {
    const { data, error } = await supabase.rpc('register_device', { p_device_id: getDeviceId(), p_label: deviceLabel() });
    if (error) {
      // Never lock people out because of a network hiccup; the server still enforces it for attendance.
      setState('error');
      return;
    }
    setState(data === 'pending' ? 'pending' : data === 'rejected' ? 'rejected' : 'ok');
  }, []);

  useEffect(() => {
    if (!profile) return;
    setState('checking');
    check();
  }, [profile?.id, check]);

  useEffect(() => {
    if (state !== 'pending') return;
    const timer = window.setInterval(check, 20000);
    return () => window.clearInterval(timer);
  }, [state, check]);

  if (state === 'ok' || state === 'error') return <>{children}</>;

  if (state === 'checking') {
    return <div className="min-h-screen flex items-center justify-center text-sm text-silver-500">{ar ? 'جارٍ التحقق من الجهاز...' : 'Checking device...'}</div>;
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-silver-50 dark:bg-charcoal-950">
      <div className="max-w-md w-full bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-6 text-center space-y-4">
        <Smartphone className="w-12 h-12 mx-auto text-amber-500" />
        <h1 className="text-lg font-bold">
          {state === 'pending'
            ? ar ? 'جهاز جديد بانتظار موافقة المدير' : 'New device waiting for approval'
            : ar ? 'تم رفض الدخول من هذا الجهاز' : 'This device was rejected'}
        </h1>
        <p className="text-sm text-silver-600 dark:text-silver-300 leading-relaxed">
          {ar
            ? 'حسابك مربوط بهاتف واحد فقط. تم إرسال طلب لمديرك للموافقة على هذا الجهاز، وبعد الموافقة سيتوقف الجهاز القديم. الصفحة ستفتح تلقائياً بعد الموافقة.'
            : 'Your account works on one phone only. Your manager was asked to approve this device; once approved, the old one stops working. This page opens automatically after approval.'}
        </p>
        <div className="flex gap-2 justify-center">
          <button type="button" onClick={check} className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-semibold">
            {ar ? 'تحقق الآن' : 'Check again'}
          </button>
          <button type="button" onClick={signOut} className="px-4 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm">
            {ar ? 'تسجيل الخروج' : 'Sign out'}
          </button>
        </div>
      </div>
    </div>
  );
}
