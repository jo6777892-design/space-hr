import React, { useEffect, useState } from 'react';
import { Building2, Clock, ImagePlus, MapPin, Package, Pencil, Save, Target, Trash2, Users, X } from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { Branch } from '../../database';
import { PageKey } from '../config/rbac';
import { canAccessPage } from '../config/rbac';
import { setNavFocus } from '../utils/navFocus';
import { fmtMoney } from '../utils/format';
import { Avatar, Skeleton } from './Feedback';
import { toast } from './Toast';
import { BranchLocationPanel } from '../../BranchLocationPanel';

type Emp = { id: string; full_name: string; job_title: string | null; is_active: boolean };

/** Everything about one branch in one window: view, edit, logo, staff, today, sales, warehouses. */
export function BranchDetails({
  branch,
  companyName,
  onClose,
  onChanged,
  onNavigate,
  staffOnly = false,
}: {
  branch: Branch;
  companyName?: string;
  onClose: () => void;
  onChanged?: () => void;
  onNavigate?: (page: PageKey) => void;
  /** Only the branch staff list (used from the home screen). */
  staffOnly?: boolean;
}) {
  const { profile, company, locale } = useAuth();
  const ar = locale === 'ar';
  const role = profile?.role;
  const canEdit = role === 'hr' || role === 'owner';
  const tz = company?.timezone || 'Africa/Cairo';

  const [form, setForm] = useState({ name: branch.name, code: branch.code, address: branch.address || '', phone: branch.phone || '' });
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [logoPath, setLogoPath] = useState<string | null>(branch.logo_path || null);
  const [loading, setLoading] = useState(true);
  const [staff, setStaff] = useState<Emp[]>([]);
  const [presentToday, setPresentToday] = useState(0);
  const [lateToday, setLateToday] = useState(0);
  const [sales, setSales] = useState<{ sum: number; target: number } | null>(null);
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
    const [y, m] = today.split('-').map(Number);
    const monthStart = `${today.slice(0, 7)}-01`;
    const load = async () => {
      setLoading(true);
      const [emps, att, entries, target, whs] = await Promise.all([
        supabase.from('employees').select('id, full_name, job_title, is_active').eq('branch_id', branch.id).order('full_name'),
        supabase.from('attendance_logs').select('status').eq('branch_id', branch.id).eq('work_date', today),
        supabase.from('branch_sales_entries').select('amount').eq('branch_id', branch.id).gte('sale_date', monthStart).lte('sale_date', today),
        supabase.from('branch_sales_targets').select('target_amount').eq('branch_id', branch.id).eq('period_year', y).eq('period_month', m).maybeSingle(),
        role === 'hr' ? supabase.from('warehouses').select('id, name').eq('branch_id', branch.id).eq('is_active', true) : Promise.resolve({ data: [] }),
      ]);
      setStaff(((emps.data as Emp[]) || []).filter((e) => e.is_active));
      const statuses = ((att.data as { status: string }[]) || []).map((a) => a.status);
      setPresentToday(statuses.filter((s) => s === 'present' || s === 'late').length);
      setLateToday(statuses.filter((s) => s === 'late').length);
      const sum = ((entries.data as { amount: number }[]) || []).reduce((a, r) => a + Number(r.amount || 0), 0);
      const tgt = Number((target.data as { target_amount: number } | null)?.target_amount || 0);
      setSales(sum > 0 || tgt > 0 ? { sum, target: tgt } : null);
      setWarehouses((whs.data as { id: string; name: string }[]) || []);
      setLoading(false);
    };
    load();
  }, [branch.id, role, tz]);

  useEffect(() => {
    if (!logoPath) return setLogoUrl(null);
    supabase.storage.from('company-logos').createSignedUrl(logoPath, 3600).then(({ data }) => setLogoUrl(data?.signedUrl || null));
  }, [logoPath]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.code.trim()) return;
    setSaving(true);
    const { error } = await supabase
      .from('branches')
      .update({ name: form.name.trim(), code: form.code.trim().toUpperCase(), address: form.address.trim() || null, phone: form.phone.trim() || null })
      .eq('id', branch.id);
    setSaving(false);
    if (error) return toast((ar ? 'تعذر حفظ الفرع: ' : 'Could not save the branch: ') + error.message, 'error');
    toast(ar ? 'تم حفظ بيانات الفرع ✔' : 'Branch saved ✔');
    setEditing(false);
    onChanged?.();
  };

  const uploadLogo = async (file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      return toast(ar ? 'الملف لازم يكون صورة PNG/JPG/WEBP أقل من 2 ميجا.' : 'Use a PNG/JPG/WEBP image under 2 MB.', 'error');
    }
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${branch.company_id}/branches/${branch.id}-${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('company-logos').upload(path, file, { contentType: file.type, upsert: false });
    if (upErr) return toast(upErr.message, 'error');
    const { error } = await supabase.from('branches').update({ logo_path: path }).eq('id', branch.id);
    if (error) return toast(error.message, 'error');
    setLogoPath(path);
    toast(ar ? 'تم حفظ لوجو الفرع ✔' : 'Branch logo saved ✔');
    onChanged?.();
  };

  const removeLogo = async () => {
    const { error } = await supabase.from('branches').update({ logo_path: null }).eq('id', branch.id);
    if (error) return toast(error.message, 'error');
    setLogoPath(null);
    onChanged?.();
  };

  const go = (page: PageKey, focus?: Parameters<typeof setNavFocus>[0]) => {
    if (focus) setNavFocus(focus);
    onClose();
    onNavigate?.(page);
  };

  const input = 'w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm';
  const stat = (icon: React.ReactNode, label: string, value: React.ReactNode, onClick?: () => void) => (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className="rounded-xl border border-silver-200 dark:border-charcoal-700 p-3 text-start enabled:hover:border-gold-500 transition"
    >
      <div className="flex items-center gap-1.5 text-[11px] text-silver-500">{icon}{label}</div>
      <div className="text-lg font-extrabold mt-0.5 tabular-nums">{value}</div>
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 bg-charcoal-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div
        className="bg-white dark:bg-charcoal-900 w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-silver-200 dark:border-charcoal-700 shadow-2xl animate-page-in"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-charcoal-900 text-white p-5 flex items-center gap-4">
          <div className="w-14 h-14 shrink-0 rounded-2xl bg-white p-1.5 flex items-center justify-center overflow-hidden">
            {logoUrl ? <img src={logoUrl} alt="" className="max-w-full max-h-full object-contain" /> : <Building2 className="w-7 h-7 text-charcoal-700" />}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-lg font-extrabold truncate">{branch.name}</div>
            {!staffOnly && <div className="text-xs text-silver-300 truncate">
              <span className="font-mono" dir="ltr">{branch.code}</span>
              {companyName ? ` · ${companyName}` : ''}
              {branch.address ? ` · ${branch.address}` : ''}
            </div>}
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl hover:bg-charcoal-800" aria-label={ar ? 'إغلاق' : 'Close'}>
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {!staffOnly && (<>
          {/* Today */}
          {loading ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {stat(<Users className="w-3.5 h-3.5" />, ar ? 'الموظفين' : 'Staff', staff.length, canAccessPage(role, 'employees') ? () => go('employees') : undefined)}
              {stat(<Clock className="w-3.5 h-3.5" />, ar ? 'حاضر النهارده' : 'Present today', `${presentToday}/${staff.length}`, canAccessPage(role, 'attendance') ? () => go('attendance') : undefined)}
              {stat(<Clock className="w-3.5 h-3.5 text-amber-500" />, ar ? 'متأخر النهارده' : 'Late today', lateToday, canAccessPage(role, 'violations') ? () => go('violations') : undefined)}
              {stat(
                <Target className="w-3.5 h-3.5" />,
                ar ? 'مبيعات الشهر' : 'Sales this month',
                sales ? (sales.target > 0 ? `${Math.round((sales.sum / sales.target) * 100)}%` : fmtMoney(sales.sum, ar)) : '—',
                canAccessPage(role, 'sales') ? () => go('sales') : undefined
              )}
            </div>
          )}

          {/* Edit */}
          {canEdit && (
            <div className="rounded-2xl border border-silver-200 dark:border-charcoal-700 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-sm">{ar ? 'بيانات الفرع' : 'Branch details'}</h4>
                {!editing && (
                  <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-silver-100 dark:bg-charcoal-800 text-xs font-bold">
                    <Pencil className="w-3.5 h-3.5" />{ar ? 'تعديل' : 'Edit'}
                  </button>
                )}
              </div>
              {editing ? (
                <form onSubmit={save} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="text-xs space-y-1"><span className="text-silver-500">{ar ? 'اسم الفرع' : 'Name'}</span><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={input} /></label>
                  <label className="text-xs space-y-1"><span className="text-silver-500">{ar ? 'كود الفرع' : 'Code'}</span><input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className={input} dir="ltr" /></label>
                  <label className="text-xs space-y-1"><span className="text-silver-500">{ar ? 'العنوان' : 'Address'}</span><input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={input} /></label>
                  <label className="text-xs space-y-1"><span className="text-silver-500">{ar ? 'التليفون' : 'Phone'}</span><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={input} dir="ltr" /></label>
                  <div className="sm:col-span-2 flex gap-2">
                    <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-sm font-bold disabled:opacity-50">
                      <Save className="w-4 h-4" />{saving ? '...' : ar ? 'حفظ' : 'Save'}
                    </button>
                    <button type="button" onClick={() => setEditing(false)} className="px-4 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 text-sm font-bold">{ar ? 'إلغاء' : 'Cancel'}</button>
                  </div>
                </form>
              ) : (
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  <div><dt className="text-[11px] text-silver-500">{ar ? 'العنوان' : 'Address'}</dt><dd className="font-semibold">{branch.address || '—'}</dd></div>
                  <div><dt className="text-[11px] text-silver-500">{ar ? 'التليفون' : 'Phone'}</dt><dd className="font-semibold" dir="ltr">{branch.phone || '—'}</dd></div>
                  <div className="col-span-2"><dt className="text-[11px] text-silver-500">{ar ? 'موقع البصمة' : 'Punch location'}</dt>
                    <dd className="font-semibold inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5 text-gold-500" />
                      {branch.require_geofence && branch.geofence_lat ? (ar ? `مفعّل (نطاق ${branch.geofence_radius_m} متر)` : `On (${branch.geofence_radius_m} m)`) : ar ? 'غير مفعّل' : 'Off'}
                    </dd>
                  </div>
                </dl>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-silver-100 dark:bg-charcoal-800 text-xs font-bold">
                  <ImagePlus className="w-3.5 h-3.5" />{logoPath ? (ar ? 'تغيير اللوجو' : 'Change logo') : ar ? 'رفع لوجو للفرع' : 'Upload logo'}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadLogo(f); }} />
                </label>
                {logoPath && (
                  <button type="button" onClick={removeLogo} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold">
                    <Trash2 className="w-3.5 h-3.5" />{ar ? 'إزالة اللوجو' : 'Remove logo'}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Warehouses */}
          {role === 'hr' && (
            <div className="space-y-2">
              <h4 className="font-bold text-sm">{ar ? 'مخازن الفرع' : 'Branch warehouses'}</h4>
              {warehouses.length === 0 ? (
                <button type="button" onClick={() => go('inventory', { inventoryTab: 'warehouses' })} className="w-full rounded-xl border-2 border-dashed border-silver-300 dark:border-charcoal-700 p-3 text-sm text-silver-500 hover:border-gold-500">
                  {ar ? '+ مفيش مخزن للفرع ده — أضف مخزن' : '+ No warehouse yet — add one'}
                </button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {warehouses.map((w) => (
                    <button key={w.id} type="button" onClick={() => go('inventory', { inventoryTab: 'stock', warehouseId: w.id })} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-silver-100 dark:bg-charcoal-800 text-sm font-semibold hover:ring-1 hover:ring-gold-500">
                      <Package className="w-4 h-4 text-gold-500" />{w.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          </>)}

          {/* Punch zone: where staff of this branch are allowed to check in */}
          {(role === 'hr' || role === 'manager' || role === 'accountant') && (
            <BranchLocationPanel fixedBranchId={branch.id} onSaved={onChanged} />
          )}

          {/* Staff */}
          <div className="space-y-2">
            <h4 className="font-bold text-sm">{ar ? `موظفين الفرع (${staff.length})` : `Staff (${staff.length})`}</h4>
            {loading ? (
              <Skeleton className="h-20" />
            ) : staff.length === 0 ? (
              <p className="text-sm text-silver-500">{ar ? 'مفيش موظفين في الفرع ده لسه.' : 'No staff in this branch yet.'}</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {staff.map((e) => (
                  <div key={e.id} className="flex items-center gap-2.5 p-2 rounded-xl bg-silver-50 dark:bg-charcoal-800">
                    <Avatar name={e.full_name} size="sm" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{e.full_name}</div>
                      <div className="text-[11px] text-silver-500 truncate">{e.job_title || '—'}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
