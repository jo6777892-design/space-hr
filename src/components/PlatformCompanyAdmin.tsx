import React, { useState } from 'react';
import { Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { supabase } from '../../supabase';
import { Company, SubscriptionPlan } from '../../database';
import { toast } from './Toast';
import { fmtDate, fmtNumber } from '../utils/format';

export interface CompanySub {
  company_id: string;
  plan_id: string;
  billing_cycle: 'monthly' | 'annual';
  status: string;
  ends_at: string | null;
  max_employees_override: number | null;
  max_branches_override: number | null;
}

const field = 'w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm';
const appUrl = () => `${window.location.origin}${import.meta.env.BASE_URL}`;

const ERR_AR: [RegExp, string][] = [
  [/already has an account/, 'الإيميل ده عليه حساب بالفعل.'],
  [/valid owner email/, 'اكتب إيميل صحيح لمالك الشركة.'],
  [/company name/i, 'اكتب اسم الشركة.'],
  [/owner name/, 'اكتب اسم مالك الشركة.'],
  [/does not match/, 'الاسم اللي كتبته مش مطابق لاسم الشركة.'],
  [/platform company/, 'مينفعش تمسح شركة المنصة.'],
];
const errText = (ar: boolean, msg: string) => (ar ? ERR_AR.find(([r]) => r.test(msg))?.[1] || msg : msg);

/** Platform owner: create a company directly (same provisioning as an approved registration). */
export function AddCompanyPanel({ plans, ar, onCreated }: { plans: SubscriptionPlan[]; ar: boolean; onCreated: (activationLink: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: '', owner: '', email: '', phone: '', branch: '', plan: 'starter', cycle: 'monthly', trial: true });
  const set = (k: keyof typeof f, v: string | boolean) => setF((s) => ({ ...s, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const { data, error } = await supabase.rpc('admin_create_company', {
      p_name: f.name, p_admin_name: f.owner, p_admin_email: f.email, p_phone: f.phone || null,
      p_branch_name: f.branch || null, p_plan_code: f.plan, p_billing_cycle: f.cycle, p_trial: f.trial,
    });
    if (error) {
      setBusy(false);
      toast(errText(ar, error.message), 'error');
      return;
    }
    let link: string | null = null;
    const invitationId = (data as { invitation_id?: string } | null)?.invitation_id;
    if (invitationId) {
      const { data: inv } = await supabase.functions.invoke('send-invite', { body: { invitation_id: invitationId, app_url: appUrl() } });
      link = (inv as { activation_link?: string } | null)?.activation_link || null;
    }
    setBusy(false);
    toast(ar ? `تم إضافة "${f.name}". ابعت رابط التفعيل لمالك الشركة.` : `"${f.name}" added. Send the activation link to the owner.`);
    setF({ name: '', owner: '', email: '', phone: '', branch: '', plan: 'starter', cycle: 'monthly', trial: true });
    setOpen(false);
    onCreated(link);
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gold-500 text-charcoal-950 font-bold text-sm">
        <Plus className="w-4 h-4" />
        {ar ? 'إضافة شركة' : 'Add company'}
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="bg-white dark:bg-charcoal-900 rounded-2xl border border-gold-500/50 p-5 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-bold">{ar ? 'إضافة شركة جديدة' : 'New company'}</h3>
        <button type="button" onClick={() => setOpen(false)} className="p-1 rounded-lg text-silver-400 hover:bg-silver-100 dark:hover:bg-charcoal-800"><X className="w-5 h-5" /></button>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <input required className={field} placeholder={ar ? 'اسم الشركة' : 'Company name'} value={f.name} onChange={(e) => set('name', e.target.value)} />
        <input className={field} placeholder={ar ? 'اسم الفرع الرئيسي (اختياري)' : 'Main branch (optional)'} value={f.branch} onChange={(e) => set('branch', e.target.value)} />
        <input required className={field} placeholder={ar ? 'اسم مالك الشركة' : 'Owner name'} value={f.owner} onChange={(e) => set('owner', e.target.value)} />
        <input required type="email" dir="ltr" className={field} placeholder={ar ? 'إيميل مالك الشركة' : 'Owner email'} value={f.email} onChange={(e) => set('email', e.target.value)} />
        <input dir="ltr" className={field} placeholder={ar ? 'رقم التليفون' : 'Phone'} value={f.phone} onChange={(e) => set('phone', e.target.value)} />
        <select className={field} value={f.plan} onChange={(e) => set('plan', e.target.value)}>
          {plans.filter((p) => p.is_active).map((p) => (
            <option key={p.id} value={p.code}>{ar ? p.name_ar : p.name_en}</option>
          ))}
        </select>
        <select className={field} value={f.cycle} onChange={(e) => set('cycle', e.target.value)}>
          <option value="monthly">{ar ? 'شهري' : 'Monthly'}</option>
          <option value="annual">{ar ? 'سنوي' : 'Yearly'}</option>
        </select>
        <label className="flex items-center gap-2 text-sm px-1">
          <input type="checkbox" checked={f.trial} onChange={(e) => set('trial', e.target.checked)} className="w-4 h-4 accent-gold-500" />
          {ar ? 'تبدأ بتجربة مجانية 14 يوم' : 'Start with a 14-day free trial'}
        </label>
      </div>
      <button type="submit" disabled={busy} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 font-bold text-sm disabled:opacity-50">
        <Plus className="w-4 h-4" />
        {busy ? '...' : ar ? 'إنشاء الشركة' : 'Create company'}
      </button>
    </form>
  );
}

/** Plan / cycle / status / custom limits for one company. */
export function CompanyPlanCell({ company, sub, plans, ar, onChanged }: { company: Company; sub?: CompanySub; plans: SubscriptionPlan[]; ar: boolean; onChanged: () => void }) {
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const plan = plans.find((p) => p.id === sub?.plan_id);
  const [d, setD] = useState({ plan: plan?.code || 'starter', cycle: sub?.billing_cycle || 'monthly', status: sub?.status || 'active', ends: sub?.ends_at?.slice(0, 10) || '', emp: sub?.max_employees_override?.toString() || '', br: sub?.max_branches_override?.toString() || '' });

  if (company.is_platform_owner_company) return <span className="text-xs text-silver-400">—</span>;

  if (!edit) {
    return (
      <div className="text-xs space-y-0.5">
        <div className="font-bold">{plan ? (ar ? plan.name_ar : plan.name_en) : ar ? 'بدون باقة' : 'No plan'}</div>
        {sub && (
          <div className="text-silver-500">
            {sub.billing_cycle === 'annual' ? (ar ? 'سنوي' : 'Yearly') : ar ? 'شهري' : 'Monthly'}
            {sub.ends_at && ` · ${ar ? 'لحد' : 'until'} ${fmtDate(sub.ends_at, ar)}`}
            {(sub.max_employees_override || sub.max_branches_override) &&
              ` · ${ar ? 'حدود خاصة' : 'custom limits'}: ${sub.max_employees_override ?? '—'}/${sub.max_branches_override ?? '—'}`}
          </div>
        )}
        <button type="button" onClick={() => setEdit(true)} className="inline-flex items-center gap-1 text-gold-600 dark:text-gold-400 font-semibold hover:underline">
          <Pencil className="w-3 h-3" />{ar ? 'تغيير الباقة' : 'Change plan'}
        </button>
      </div>
    );
  }

  const save = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('admin_set_company_plan', {
      p_company: company.id, p_plan_code: d.plan, p_billing_cycle: d.cycle, p_status: d.status,
      p_ends_at: d.ends ? new Date(`${d.ends}T23:59:59`).toISOString() : null,
      p_max_employees: d.emp ? Number(d.emp) : null, p_max_branches: d.br ? Number(d.br) : null,
    });
    setBusy(false);
    if (error) return toast(errText(ar, error.message), 'error');
    toast(ar ? `تم تحديث باقة "${company.name}". البيانات كلها زي ما هي.` : `Plan updated for "${company.name}".`);
    setEdit(false);
    onChanged();
  };
  const sel = 'px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-xs';
  const chosen = plans.find((p) => p.code === d.plan);

  return (
    <div className="space-y-1.5 min-w-[15rem]">
      <div className="flex flex-wrap gap-1">
        <select className={sel} value={d.plan} onChange={(e) => setD({ ...d, plan: e.target.value })}>
          {plans.map((p) => <option key={p.id} value={p.code}>{ar ? p.name_ar : p.name_en}</option>)}
        </select>
        <select className={sel} value={d.cycle} onChange={(e) => setD({ ...d, cycle: e.target.value as 'monthly' | 'annual' })}>
          <option value="monthly">{ar ? 'شهري' : 'Monthly'}</option>
          <option value="annual">{ar ? 'سنوي' : 'Yearly'}</option>
        </select>
        <select className={sel} value={d.status} onChange={(e) => setD({ ...d, status: e.target.value })}>
          <option value="trial">{ar ? 'تجربة' : 'Trial'}</option>
          <option value="active">{ar ? 'مفعّل' : 'Active'}</option>
          <option value="expired">{ar ? 'منتهي' : 'Expired'}</option>
          <option value="suspended">{ar ? 'موقوف' : 'Suspended'}</option>
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <label className="text-[11px] text-silver-500">{ar ? 'لحد' : 'Until'}</label>
        <input type="date" className={sel} value={d.ends} onChange={(e) => setD({ ...d, ends: e.target.value })} />
      </div>
      <div className="flex flex-wrap gap-1">
        <input type="number" min="1" className={`${sel} w-24`} placeholder={chosen?.max_employees != null ? `${ar ? 'موظفين' : 'staff'} ${chosen.max_employees}` : ar ? 'موظفين' : 'staff'} value={d.emp} onChange={(e) => setD({ ...d, emp: e.target.value })} />
        <input type="number" min="1" className={`${sel} w-24`} placeholder={chosen?.max_branches != null ? `${ar ? 'فروع' : 'branches'} ${chosen.max_branches}` : ar ? 'فروع' : 'branches'} value={d.br} onChange={(e) => setD({ ...d, br: e.target.value })} />
      </div>
      <div className="text-[10px] text-silver-400">{ar ? 'سيب الحدود فاضية عشان تمشي على حدود الباقة.' : 'Leave limits empty to use the plan limits.'}</div>
      <div className="flex gap-1">
        <button type="button" disabled={busy} onClick={save} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-xs font-bold disabled:opacity-50">
          <Save className="w-3.5 h-3.5" />{ar ? 'حفظ' : 'Save'}
        </button>
        <button type="button" onClick={() => setEdit(false)} className="px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs">{ar ? 'إلغاء' : 'Cancel'}</button>
      </div>
    </div>
  );
}

/** Permanent delete: the owner must type the company name. */
export function DeleteCompanyButton({ company, ar, onDeleted }: { company: Company; ar: boolean; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  if (company.is_platform_owner_company) return null;

  const run = async () => {
    const typed = window.prompt(
      ar
        ? `⚠️ مسح نهائي لشركة "${company.name}"\n\nهيتمسح كل حاجة: الموظفين، الحسابات، الحضور، المرتبات، الفروع، المخزن… ومفيش رجوع.\nلو عايز توقفها بس استخدم "تعليق".\n\nاكتب اسم الشركة بالظبط للتأكيد:`
        : `⚠️ Permanently delete "${company.name}"?\n\nAll staff, accounts, attendance, payroll, branches and inventory will be deleted. This cannot be undone.\nUse "Suspend" to pause it instead.\n\nType the company name exactly to confirm:`,
    );
    if (typed == null) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('admin_delete_company', { p_company: company.id, p_confirm_name: typed });
    setBusy(false);
    if (error) return toast(errText(ar, error.message), 'error');
    const r = data as { users?: number; employees?: number } | null;
    toast(ar ? `تم مسح "${company.name}" (${fmtNumber(r?.employees || 0)} موظف، ${fmtNumber(r?.users || 0)} حساب).` : `"${company.name}" deleted.`, 'info');
    onDeleted();
  };

  return (
    <button type="button" disabled={busy} onClick={run} className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50">
      <Trash2 className="w-3.5 h-3.5" />
      {ar ? 'مسح' : 'Delete'}
    </button>
  );
}

/** Edit an existing plan's price, limits and visibility (platform owner; RLS allows owner writes). */
export function PlanEditor({ plan, ar, onSaved }: { plan: SubscriptionPlan; ar: boolean; onSaved: () => void }) {
  const [d, setD] = useState({
    name_ar: plan.name_ar, name_en: plan.name_en,
    m: String(plan.monthly_price), a: String(plan.annual_price),
    emp: plan.max_employees?.toString() || '', br: plan.max_branches?.toString() || '',
    custom: !!plan.is_custom_price, active: plan.is_active,
    priority: Array.isArray(plan.features) && (plan.features as string[]).includes('priority_support'),
  });
  const [busy, setBusy] = useState(false);
  const inp = 'w-full px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm';

  const save = async () => {
    setBusy(true);
    const feats = (Array.isArray(plan.features) ? (plan.features as string[]) : []).filter((f) => f !== 'priority_support');
    if (d.priority) feats.push('priority_support');
    const { error } = await supabase.from('subscription_plans').update({
      name_ar: d.name_ar, name_en: d.name_en,
      monthly_price: Number(d.m) || 0, annual_price: Number(d.a) || 0,
      max_employees: d.emp ? Number(d.emp) : null, max_branches: d.br ? Number(d.br) : null,
      is_custom_price: d.custom, is_active: d.active, features: feats, updated_at: new Date().toISOString(),
    }).eq('id', plan.id);
    setBusy(false);
    if (error) return toast(error.message, 'error');
    toast(ar ? `تم حفظ باقة ${d.name_ar}` : `Saved ${d.name_en}`);
    onSaved();
  };

  return (
    <div className={`bg-white dark:bg-charcoal-900 rounded-2xl border p-4 space-y-2 ${d.active ? 'border-silver-200 dark:border-charcoal-700' : 'border-dashed border-silver-300 opacity-70'}`}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold uppercase text-gold-500">{plan.code}</span>
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} className="accent-gold-500" />{ar ? 'ظاهرة' : 'Visible'}</label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <input className={inp} value={d.name_ar} onChange={(e) => setD({ ...d, name_ar: e.target.value })} />
        <input className={inp} value={d.name_en} onChange={(e) => setD({ ...d, name_en: e.target.value })} />
        <label className="text-[11px] text-silver-500">{ar ? 'شهري (ج.م)' : 'Monthly'}<input type="number" className={inp} value={d.m} disabled={d.custom} onChange={(e) => setD({ ...d, m: e.target.value })} /></label>
        <label className="text-[11px] text-silver-500">{ar ? 'سنوي (ج.م)' : 'Yearly'}<input type="number" className={inp} value={d.a} disabled={d.custom} onChange={(e) => setD({ ...d, a: e.target.value })} /></label>
        <label className="text-[11px] text-silver-500">{ar ? 'أقصى موظفين (فاضي = حسب الاتفاق)' : 'Max staff (empty = custom)'}<input type="number" className={inp} value={d.emp} onChange={(e) => setD({ ...d, emp: e.target.value })} /></label>
        <label className="text-[11px] text-silver-500">{ar ? 'أقصى فروع (فاضي = حسب الاتفاق)' : 'Max branches (empty = custom)'}<input type="number" className={inp} value={d.br} onChange={(e) => setD({ ...d, br: e.target.value })} /></label>
      </div>
      <div className="flex flex-wrap gap-3 text-xs">
        <label className="flex items-center gap-1"><input type="checkbox" checked={d.custom} onChange={(e) => setD({ ...d, custom: e.target.checked })} className="accent-gold-500" />{ar ? 'السعر حسب الاتفاق' : 'Custom price'}</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={d.priority} onChange={(e) => setD({ ...d, priority: e.target.checked })} className="accent-gold-500" />{ar ? 'أولوية في الدعم' : 'Priority support'}</label>
      </div>
      {!d.custom && Number(d.m) > 0 && (
        <button type="button" onClick={() => setD({ ...d, a: String(Number(d.m) * 10) })} className="text-[11px] text-gold-600 dark:text-gold-400 hover:underline">
          {ar ? 'اجعل السنوي = 10 شهور' : 'Set yearly = 10 months'}
        </button>
      )}
      <button type="button" disabled={busy} onClick={save} className="w-full inline-flex items-center justify-center gap-1 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-xs font-bold disabled:opacity-50">
        <Save className="w-3.5 h-3.5" />{busy ? '...' : ar ? 'حفظ الباقة' : 'Save plan'}
      </button>
    </div>
  );
}
