import { useEffect, useState } from 'react';
import { CheckCircle2, Fingerprint } from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { AttendanceLog } from '../../database';
import { useToastMessage } from './Toast';
import { fmtDuration } from '../utils/format';

const friendlyError = (message: string, ar: boolean) => {
  if (!ar) return message;
  const away = message.match(/geofence \((\d+)m away\)/);
  if (away) return `أنت خارج نطاق الفرع (على بعد ${away[1]} متر). اقترب من مكان العمل وحاول مرة أخرى.`;
  if (message.includes('Location permission') || message.includes('location')) return 'لازم تسمح للتطبيق بالوصول لموقعك عشان تبصم.';
  if (message.includes('device is not approved')) return 'هذا الجهاز غير معتمد لحسابك. ابصم من هاتفك المعتمد، أو اطلب من مديرك الموافقة على هذا الجهاز.';
  if (message.includes('No open check-in')) return 'لا يوجد حضور مفتوح، أو تم تسجيل الانصراف بالفعل.';
  if (message.toLowerCase().includes('already')) return 'تم تسجيل الحضور اليوم بالفعل.';
  return message;
};

const getCoords = (): Promise<{ lat: number | null; lng: number | null }> =>
  new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ lat: null, lng: null });
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve({ lat: null, lng: null }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });

/** The big "ابصم" button on the home screen: check-in, then check-out, from the trusted phone. */
export function PunchCard() {
  const { employee, company, locale } = useAuth();
  const ar = locale === 'ar';
  const tz = company?.timezone || 'Africa/Cairo';
  const [log, setLog] = useState<AttendanceLog | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [justPunched, setJustPunched] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  useToastMessage(message);

  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());

  const load = async () => {
    if (!employee) return;
    const { data } = await supabase.from('attendance_logs').select('*')
      .eq('employee_id', employee.id).eq('work_date', today()).maybeSingle();
    setLog((data as AttendanceLog) || null);
    setLoaded(true);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employee?.id]);

  if (!employee) return null;

  const time = (v: string | null) =>
    v ? new Date(v).toLocaleTimeString(ar ? 'ar-EG-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }) : '—';

  const mode: 'in' | 'out' | 'done' = !log?.check_in ? 'in' : !log.check_out ? 'out' : 'done';

  const punch = async () => {
    if (busy || mode === 'done') return;
    setBusy(true);
    setMessage(null);
    const coords = await getCoords();
    const { error } = mode === 'in'
      ? await supabase.rpc('employee_check_in', { p_lat: coords.lat, p_lng: coords.lng })
      : await supabase.rpc('employee_check_out', { p_lat: coords.lat, p_lng: coords.lng });
    setBusy(false);
    if (error) {
      setMessage({ kind: 'error', text: friendlyError(error.message, ar) });
      return;
    }
    if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
    setJustPunched(true);
    window.setTimeout(() => setJustPunched(false), 1600);
    setMessage({ kind: 'ok', text: mode === 'in' ? (ar ? 'تم تسجيل الحضور ✔' : 'Checked in ✔') : (ar ? 'تم تسجيل الانصراف ✔' : 'Checked out ✔') });
    load();
  };

  const label = mode === 'in' ? (ar ? 'ابصم حضور' : 'Punch in') : mode === 'out' ? (ar ? 'ابصم انصراف' : 'Punch out') : (ar ? 'تم البصم اليوم' : 'Done for today');
  const worked = log?.check_in ? (log.check_out ? Date.parse(log.check_out) : now) - Date.parse(log.check_in) : 0;
  const color = mode === 'in' ? 'from-emerald-500 to-emerald-700' : mode === 'out' ? 'from-gold-500 to-amber-600' : 'from-silver-400 to-silver-500';

  return (
    <div id="punch-card" className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-5 flex flex-col items-center text-center gap-3 scroll-mt-24">
      <button
        type="button"
        onClick={punch}
        disabled={busy || !loaded || mode === 'done'}
        aria-label={label}
        className={`relative w-40 h-40 rounded-full bg-gradient-to-br ${color} text-white shadow-xl flex flex-col items-center justify-center gap-1 active:scale-95 transition disabled:opacity-80`}
      >
        {mode !== 'done' && !busy && <span className={`absolute inset-0 rounded-full bg-gradient-to-br ${color} animate-punch-ring`} aria-hidden="true" />}
        {justPunched || mode === 'done' ? (
          <CheckCircle2 className={`relative w-14 h-14 ${justPunched ? 'animate-pop' : ''}`} />
        ) : (
          <Fingerprint className={`relative w-14 h-14 ${busy ? 'animate-pulse' : ''}`} />
        )}
        <span className="relative text-lg font-extrabold">{busy ? (ar ? 'جارٍ البصم...' : 'Punching...') : (ar ? 'ابصم' : 'Punch')}</span>
      </button>
      <div className="text-sm font-bold text-charcoal-900 dark:text-white">{label}</div>
      {log?.check_in && (
        <div className="px-3 py-1 rounded-full bg-silver-100 dark:bg-charcoal-800 text-xs font-semibold text-charcoal-800 dark:text-silver-100 tabular-nums">
          {ar ? 'ساعات العمل النهارده: ' : 'Worked today: '}
          <b className={mode === 'out' ? 'text-emerald-600 dark:text-emerald-400' : ''}>{fmtDuration(worked, ar)}</b>
        </div>
      )}
      <div className="flex gap-4 text-xs text-silver-500">
        <span>{ar ? 'الحضور' : 'In'}: <b className="text-charcoal-800 dark:text-silver-100">{time(log?.check_in ?? null)}</b></span>
        <span>{ar ? 'الانصراف' : 'Out'}: <b className="text-charcoal-800 dark:text-silver-100">{time(log?.check_out ?? null)}</b></span>
      </div>
    </div>
  );
}
