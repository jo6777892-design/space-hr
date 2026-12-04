import { useEffect, useState } from 'react';
import { Check, KeyRound, Smartphone, X } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { Profile, UserDevice } from './database';

const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700';

/** Manager / company owner: approve phone changes, unbind lost phones, create password-reset links. */
export function DevicesPanel() {
  const { profile, locale } = useAuth();
  const ar = locale === 'ar';
  const isHr = profile?.role === 'hr';

  const [devices, setDevices] = useState<UserDevice[]>([]);
  const [people, setPeople] = useState<Pick<Profile, 'id' | 'full_name' | 'role' | 'email'>[]>([]);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [resetLink, setResetLink] = useState<{ name: string; link: string } | null>(null);

  const load = async () => {
    const [{ data: d }, { data: p }] = await Promise.all([
      supabase.from('user_devices').select('*').in('status', ['pending', 'active']).order('requested_at', { ascending: false }),
      supabase.from('profiles').select('id, full_name, role, email').order('full_name'),
    ]);
    setDevices((d as UserDevice[]) || []);
    setPeople((p as Pick<Profile, 'id' | 'full_name' | 'role' | 'email'>[]) || []);
  };

  useEffect(() => {
    load();
    const t = window.setInterval(load, 60000);
    return () => window.clearInterval(t);
  }, []);

  const nameOf = (id: string) => people.find((p) => p.id === id)?.full_name || '—';
  const err = (m: string) =>
    setMessage({ kind: 'error', text: ar && m.includes('Not allowed') ? 'ليس لديك صلاحية لهذا الإجراء.' : m });

  const review = async (d: UserDevice, decision: 'approved' | 'rejected') => {
    setMessage(null);
    const { error } = await supabase.rpc('review_device_request', { p_id: d.id, p_decision: decision });
    if (error) err(error.message);
    else setMessage({ kind: 'ok', text: decision === 'approved' ? (ar ? 'تمت الموافقة على الجهاز الجديد وإيقاف القديم.' : 'New device approved.') : (ar ? 'تم رفض الجهاز.' : 'Device rejected.') });
    load();
  };

  const unbind = async (profileId: string) => {
    if (!window.confirm(ar ? 'إلغاء ربط الهاتف الحالي؟ أول جهاز يسجل منه الموظف بعد ذلك سيصبح الجهاز المعتمد.' : 'Unbind the current phone? The next device used becomes the trusted one.')) return;
    const { error } = await supabase.rpc('reset_user_device', { p_profile: profileId });
    if (error) err(error.message);
    else setMessage({ kind: 'ok', text: ar ? 'تم إلغاء ربط الجهاز.' : 'Device unbound.' });
    load();
  };

  const createResetLink = async (profileId: string) => {
    setMessage(null);
    setResetLink(null);
    const { data, error } = await supabase.functions.invoke('password-reset', {
      body: { mode: 'admin', profile_id: profileId, app_url: `${window.location.origin}${import.meta.env.BASE_URL}` },
    });
    if (error || !data?.link) return err(data?.error || error?.message || 'Error');
    setResetLink({ name: data.name, link: data.link });
  };

  const pending = devices.filter((d) => d.status === 'pending');
  const active = devices.filter((d) => d.status === 'active');
  const staff = people.filter((p) => p.id !== profile?.id && ['employee', 'cashier', 'manager', 'accountant'].includes(p.role));

  return (
    <div className={`${card} p-5 space-y-4`}>
      <div>
        <h3 className="font-bold flex items-center gap-2">
          <Smartphone className="w-5 h-5 text-gold-500" /> {ar ? 'أجهزة الموظفين (جهاز واحد لكل حساب)' : 'Staff devices (one phone per account)'}
          {pending.length > 0 && <span className="px-2 py-0.5 rounded-full text-xs bg-amber-500 text-white">{pending.length}</span>}
        </h3>
        <p className="text-xs text-silver-500 mt-1">
          {ar
            ? 'أول هاتف يسجل منه الموظف يصبح جهازه المعتمد. الدخول من هاتف آخر يحتاج موافقتك، وبعدها يتوقف الهاتف القديم.'
            : 'The first phone used becomes the trusted one. Another phone needs your approval, after which the old one stops working.'}
        </p>
      </div>

      {message && (
        <p className={`text-sm px-3 py-2 rounded-lg ${message.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>{message.text}</p>
      )}

      {pending.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-semibold">{ar ? 'طلبات بانتظار الموافقة' : 'Waiting for approval'}</h4>
          {pending.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 text-sm">
              <span>
                <b>{nameOf(d.profile_id)}</b> — {d.device_label || (ar ? 'جهاز غير معروف' : 'Unknown device')}
                <span className="text-xs text-silver-500 ms-2">{new Date(d.requested_at).toLocaleString(ar ? 'ar-EG' : 'en-GB')}</span>
              </span>
              <span className="flex gap-1">
                <button type="button" onClick={() => review(d, 'approved')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs">
                  <Check className="w-3.5 h-3.5" /> {ar ? 'موافقة' : 'Approve'}
                </button>
                <button type="button" onClick={() => review(d, 'rejected')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300 text-rose-700 text-xs">
                  <X className="w-3.5 h-3.5" /> {ar ? 'رفض' : 'Reject'}
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-silver-500 text-xs">
            <tr>
              <th className="text-start py-2">{ar ? 'الموظف' : 'Employee'}</th>
              <th className="text-start">{ar ? 'الجهاز المعتمد' : 'Trusted device'}</th>
              <th className="text-start">{ar ? 'آخر استخدام' : 'Last seen'}</th>
              <th className="text-start">{ar ? 'الإجراء' : 'Action'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
            {staff.map((p) => {
              const d = active.find((x) => x.profile_id === p.id);
              return (
                <tr key={p.id}>
                  <td className="py-2 font-medium">{p.full_name}</td>
                  <td>{d ? d.device_label || (ar ? 'جهاز' : 'Device') : <span className="text-silver-400">{ar ? 'لم يسجل بعد' : 'Not yet'}</span>}</td>
                  <td className="text-xs text-silver-500">{d ? new Date(d.last_seen_at).toLocaleString(ar ? 'ar-EG' : 'en-GB') : '—'}</td>
                  <td className="py-2">
                    <span className="flex flex-wrap gap-1">
                      {d && (
                        <button type="button" onClick={() => unbind(p.id)} className="px-2.5 py-1 rounded-lg border border-silver-300 dark:border-charcoal-600 text-xs">
                          {ar ? 'إلغاء ربط الجهاز' : 'Unbind'}
                        </button>
                      )}
                      {isHr && (
                        <button type="button" onClick={() => createResetLink(p.id)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-silver-300 dark:border-charcoal-600 text-xs">
                          <KeyRound className="w-3.5 h-3.5" /> {ar ? 'رابط كلمة مرور جديدة' : 'Password reset link'}
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {resetLink && (
        <div className="p-3 rounded-xl bg-silver-100 dark:bg-charcoal-800 text-xs space-y-2">
          <p>
            {ar
              ? `رابط تعيين كلمة مرور جديدة لـ ${resetLink.name} (صالح لمرة واحدة ولوقت محدود). ابعته للموظف بنفسه فقط:`
              : `One-time reset link for ${resetLink.name}. Send it only to that person:`}
          </p>
          <input readOnly value={resetLink.link} className="w-full px-2 py-1 rounded border border-silver-300 bg-white dark:bg-charcoal-900" onFocus={(e) => e.target.select()} />
          <div className="flex gap-2">
            <button type="button" className="px-3 py-1 rounded-lg bg-charcoal-900 text-white" onClick={() => navigator.clipboard?.writeText(resetLink.link)}>
              {ar ? 'نسخ' : 'Copy'}
            </button>
            <a className="px-3 py-1 rounded-lg bg-emerald-600 text-white" target="_blank" rel="noreferrer"
              href={`https://wa.me/?text=${encodeURIComponent((ar ? 'رابط تعيين كلمة مرور جديدة لحسابك على SPACE HR: ' : 'SPACE HR password reset link: ') + resetLink.link)}`}>
              WhatsApp
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
