import { useEffect, useMemo, useState } from 'react';
import { Crosshair, MapPin } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { Branch, BranchLocationChange } from './database';
import { useToastMessage } from './src/components/Toast';

const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700';
const input = 'px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm';
const LIMIT = 3;

/** fixedBranchId: show only that branch (used inside the branch window); onSaved: refresh the caller. */
export function BranchLocationPanel({ fixedBranchId, onSaved }: { fixedBranchId?: string; onSaved?: () => void } = {}) {
  const { profile, locale } = useAuth();
  const ar = locale === 'ar';
  const [branches, setBranches] = useState<Branch[]>([]);
  const [changes, setChanges] = useState<BranchLocationChange[]>([]);
  const [branchId, setBranchId] = useState(fixedBranchId || '');
  const [form, setForm] = useState({ lat: '', lng: '', radius: '20', reason: '' });
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [locating, setLocating] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  useToastMessage(message);

  const load = async () => {
    const [{ data: brs }, { data: ch }] = await Promise.all([
      supabase.from('branches').select('*').eq('is_active', true).order('name'),
      supabase.from('branch_location_changes').select('*').order('created_at', { ascending: false }),
    ]);
    let list = (brs as Branch[]) || [];
    if (profile?.role === 'manager' && profile.branch_id) list = list.filter((b) => b.id === profile.branch_id);
    setBranches(list);
    setChanges((ch as BranchLocationChange[]) || []);
    setBranchId((cur) => cur || list[0]?.id || '');
  };

  useEffect(() => {
    load();
  }, []);

  const branch = branches.find((b) => b.id === branchId);
  const branchChanges = useMemo(() => changes.filter((c) => c.branch_id === branchId), [changes, branchId]);
  const used = branchChanges.filter((c) => c.status === 'applied' || c.status === 'approved').length;
  const pending = branchChanges.find((c) => c.status === 'pending');
  const limitReached = used >= LIMIT;

  useEffect(() => {
    setForm({
      lat: branch?.geofence_lat != null ? String(branch.geofence_lat) : '',
      lng: branch?.geofence_lng != null ? String(branch.geofence_lng) : '',
      radius: String(branch?.geofence_radius_m && branch.geofence_lat != null ? branch.geofence_radius_m : 20),
      reason: '',
    });
    setAccuracy(null);
  }, [branchId, branch?.geofence_lat]);

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setMessage({ kind: 'error', text: ar ? 'المتصفح لا يدعم تحديد الموقع.' : 'Geolocation is not supported.' });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setForm((f) => ({ ...f, lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6) }));
        setAccuracy(Math.round(pos.coords.accuracy));
      },
      () => {
        setLocating(false);
        setMessage({ kind: 'error', text: ar ? 'تعذر تحديد الموقع — اسمح للمتصفح بالوصول للموقع.' : 'Could not get your location — allow location access.' });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const save = async () => {
    setMessage(null);
    if (!branchId || form.lat === '' || form.lng === '') return;
    const confirmText = limitReached
      ? ar ? 'تم استخدام 3 تعديلات. سيُرسل طلب لمالك المنصة للموافقة. متابعة؟' : 'Limit used: a request will go to the platform owner. Continue?'
      : ar ? `سيتم استخدام تعديل ${used + 1} من ${LIMIT}. بعد ذلك يحتاج أي تغيير لموافقة مالك المنصة. متابعة؟`
           : `This uses change ${used + 1} of ${LIMIT}. Later changes need the platform owner's approval. Continue?`;
    if (!window.confirm(confirmText)) return;
    const { data, error } = await supabase.rpc('set_branch_location', {
      p_branch_id: branchId,
      p_lat: Number(form.lat),
      p_lng: Number(form.lng),
      p_radius_m: Number(form.radius) || 20,
      p_reason: form.reason.trim() || null,
    });
    if (error) {
      setMessage({ kind: 'error', text: error.message });
      return;
    }
    const res = data as { status: string; remaining: number };
    setMessage({
      kind: 'ok',
      text: res.status === 'pending'
        ? ar ? 'تم إرسال الطلب لمالك المنصة، وسيصلك إشعار بالقرار.' : 'Sent to the platform owner for approval.'
        : ar ? `تم حفظ موقع البصمة. المتبقي من التعديلات: ${res.remaining}.` : `Location saved. Changes left: ${res.remaining}.`,
    });
    load();
    onSaved?.();
  };

  if (branches.length === 0) return null;

  return (
    <div className={`${card} p-4 space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-bold flex items-center gap-2"><MapPin className="w-5 h-5 text-gold-500" /> {ar ? 'موقع البصمة للفرع' : 'Branch check-in location'}</h3>
          <p className="text-xs text-silver-500 mt-1 max-w-2xl">
            {ar
              ? 'لا يستطيع الموظف تسجيل الحضور أو الانصراف إلا داخل هذا النطاق. يمكن تحديد الموقع 3 مرات لكل فرع، وبعدها يحتاج أي تغيير لموافقة مالك المنصة.'
              : 'Employees can only check in/out inside this radius. Each branch can be set 3 times; after that the platform owner must approve.'}
          </p>
        </div>
        {!fixedBranchId && <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className={input}>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>}
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        <span className={`px-2.5 py-1 rounded-lg ${branch?.require_geofence && branch.geofence_lat != null ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'}`}>
          {branch?.require_geofence && branch.geofence_lat != null
            ? (ar ? `مفعّل — نطاق ${branch.geofence_radius_m} متر` : `Active — ${branch.geofence_radius_m} m radius`)
            : (ar ? 'لم يُحدد موقع بعد — البصمة مسموحة من أي مكان' : 'Not set — check-in allowed anywhere')}
        </span>
        <span className="px-2.5 py-1 rounded-lg bg-silver-100 dark:bg-charcoal-800">
          {ar ? `التعديلات المستخدمة: ${used} من ${LIMIT}` : `Changes used: ${used} of ${LIMIT}`}
        </span>
        {pending && (
          <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800">
            {ar ? 'يوجد طلب بانتظار مالك المنصة' : 'A request is waiting for the platform owner'}
          </span>
        )}
        {branch?.geofence_lat != null && (
          <a className="px-2.5 py-1 rounded-lg border border-silver-300 dark:border-charcoal-700" target="_blank" rel="noopener noreferrer"
             href={`https://www.google.com/maps?q=${branch.geofence_lat},${branch.geofence_lng}`}>
            {ar ? 'عرض على الخريطة' : 'View on map'}
          </a>
        )}
      </div>

      {!pending && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 items-end">
          <button type="button" onClick={useMyLocation} disabled={locating}
            className="col-span-2 lg:col-span-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-sm disabled:opacity-50">
            <Crosshair className={`w-4 h-4 ${locating ? 'animate-spin' : ''}`} /> {ar ? 'استخدم موقعي الحالي' : 'Use my location'}
          </button>
          <label className="text-xs text-silver-500">{ar ? 'خط العرض' : 'Latitude'}
            <input dir="ltr" value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} className={`${input} w-full mt-1`} />
          </label>
          <label className="text-xs text-silver-500">{ar ? 'خط الطول' : 'Longitude'}
            <input dir="ltr" value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} className={`${input} w-full mt-1`} />
          </label>
          <label className="text-xs text-silver-500">{ar ? 'النطاق (متر)' : 'Radius (m)'}
            <input type="number" min={10} max={1000} value={form.radius} onChange={(e) => setForm({ ...form, radius: e.target.value })} className={`${input} w-full mt-1`} />
          </label>
          <button type="button" onClick={save} disabled={form.lat === '' || form.lng === '' || (limitReached && form.reason.trim().length < 3)}
            className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium disabled:opacity-40">
            {limitReached ? (ar ? 'إرسال لمالك المنصة' : 'Send to platform owner') : (ar ? 'حفظ الموقع' : 'Save location')}
          </button>
          {limitReached && (
            <input placeholder={ar ? 'سبب التغيير (مطلوب لمالك المنصة)' : 'Reason (required for the platform owner)'}
              value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={`${input} col-span-2 lg:col-span-5`} />
          )}
        </div>
      )}
      {accuracy !== null && (
        <p className={`text-xs ${accuracy > Number(form.radius) ? 'text-amber-600' : 'text-silver-500'}`}>
          {ar
            ? `دقة الموقع الحالية ±${accuracy} متر${accuracy > Number(form.radius) ? ' — أكبر من النطاق، حاول من مكان مفتوح أو انتظر قليلاً وأعد المحاولة قبل الحفظ.' : ''}`
            : `Current accuracy ±${accuracy} m${accuracy > Number(form.radius) ? ' — larger than the radius; retry outdoors before saving.' : ''}`}
        </p>
      )}
    </div>
  );
}
