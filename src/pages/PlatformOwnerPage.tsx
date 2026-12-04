import React, { useEffect, useState } from 'react';
import { Building2, Check, CreditCard, FileText, KeyRound, MapPin, Plus, ShieldAlert, X } from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { AuditLog, BranchLocationChange, Company, CompanyRegistrationRequest, SubscriptionPlan } from '../../database';
import { useToastMessage } from '../components/Toast';
import { fmtDateTime } from '../utils/format';
import { AddCompanyPanel, CompanyPlanCell, CompanySub, DeleteCompanyButton, PlanEditor } from '../components/PlatformCompanyAdmin';

type OwnerTab = 'companies' | 'requests' | 'locations' | 'plans' | 'permissions' | 'audit';
type PlatformUser = { id: string; company_id: string | null; full_name: string; email: string; role: string };
const ROLE_OPTIONS: { value: string; ar: string; en: string }[] = [
  { value: 'employee', ar: 'موظف', en: 'Employee' },
  { value: 'cashier', ar: 'كاشير', en: 'Cashier' },
  { value: 'manager', ar: 'مدير فرع', en: 'Branch manager' },
  { value: 'accountant', ar: 'محاسب', en: 'Accountant' },
  { value: 'hr', ar: 'مالك الشركة / HR', en: 'Company owner / HR' },
];

export function PlatformOwnerPage() {
  const { locale } = useAuth();
  const [tab, setTab] = useState<OwnerTab>('companies');
  const [companies, setCompanies] = useState<Company[]>([]);
  const [requests, setRequests] = useState<CompanyRegistrationRequest[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [subs, setSubs] = useState<Record<string, CompanySub>>({});
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  useToastMessage(message);
  const [error, setError] = useState<string | null>(null);
  useToastMessage(error);
  const [activationLink, setActivationLink] = useState<string | null>(null);
  const [locationRequests, setLocationRequests] = useState<BranchLocationChange[]>([]);
  const [branchNames, setBranchNames] = useState<Record<string, string>>({});
  const [companyOwners, setCompanyOwners] = useState<{ id: string; company_id: string; full_name: string; email: string }[]>([]);

  // New Plan Form
  const [planCode, setPlanCode] = useState('');
  const [planNameAr, setPlanNameAr] = useState('');
  const [planNameEn, setPlanNameEn] = useState('');
  const [monthlyPrice, setMonthlyPrice] = useState('1500');
  const [annualPrice, setAnnualPrice] = useState('15000');
  const [maxEmployees, setMaxEmployees] = useState('50');
  const [maxBranches, setMaxBranches] = useState('3');

  const [users, setUsers] = useState<PlatformUser[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userCompany, setUserCompany] = useState('');
  const [roleDraft, setRoleDraft] = useState<Record<string, string>>({});
  const [roleBusy, setRoleBusy] = useState<string | null>(null);

  const loadUsers = async () => {
    const { data } = await supabase.from('profiles').select('id, company_id, full_name, email, role').order('full_name');
    setUsers((data as PlatformUser[]) || []);
  };

  const changeRole = async (user: PlatformUser) => {
    const next = roleDraft[user.id];
    if (!next || next === user.role) return;
    const label = ROLE_OPTIONS.find((r) => r.value === next);
    const ok = window.confirm(
      locale === 'ar'
        ? `تغيير صلاحية "${user.full_name}" إلى: ${label?.ar}؟`
        : `Change the role of "${user.full_name}" to ${label?.en}?`
    );
    if (!ok) return;
    setRoleBusy(user.id);
    setError(null);
    setMessage(null);
    const { error: rpcError } = await supabase.rpc('admin_set_user_role', { p_profile: user.id, p_role: next });
    setRoleBusy(null);
    if (rpcError) {
      setError((locale === 'ar' ? 'تعذر تغيير الصلاحية: ' : 'Could not change the role: ') + rpcError.message);
      return;
    }
    setMessage(
      locale === 'ar'
        ? `تم تغيير صلاحية ${user.full_name} إلى ${label?.ar}. يسجّل خروج ودخول لتظهر له الصفحات الجديدة.`
        : `${user.full_name} is now ${label?.en}. They need to sign out and in again to see the new pages.`
    );
    setRoleDraft((d) => {
      const copy = { ...d };
      delete copy[user.id];
      return copy;
    });
    await Promise.all([loadUsers(), loadAll()]);
  };

  const loadAll = async () => {
    loadUsers();
    const { data: owners } = await supabase.from('profiles').select('id, company_id, full_name, email').eq('role', 'hr').order('full_name');
    setCompanyOwners((owners as { id: string; company_id: string; full_name: string; email: string }[]) || []);
    supabase.from('company_subscriptions').select('company_id, plan_id, billing_cycle, status, ends_at, max_employees_override, max_branches_override').then(({ data }) => {
      const m: Record<string, CompanySub> = {};
      ((data as CompanySub[]) || []).forEach((r) => (m[r.company_id] = r));
      setSubs(m);
    });
    const [compRes, reqRes, planRes, auditRes, locRes, brRes] = await Promise.all([
      supabase.from('companies').select('*').order('created_at', { ascending: false }),
      supabase.from('company_registration_requests').select('*').order('created_at', { ascending: false }),
      supabase.from('subscription_plans').select('*').order('sort_order'),
      supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(100),
      supabase.from('branch_location_changes').select('*').neq('status', 'applied').order('created_at', { ascending: false }).limit(100),
      supabase.from('branches').select('id, name'),
    ]);
    if (locRes.data) setLocationRequests(locRes.data as BranchLocationChange[]);
    if (brRes.data) {
      const names: Record<string, string> = {};
      (brRes.data as { id: string; name: string }[]).forEach((b) => (names[b.id] = b.name));
      setBranchNames(names);
    }
    if (compRes.data) setCompanies(compRes.data as Company[]);
    if (reqRes.data) setRequests(reqRes.data as CompanyRegistrationRequest[]);
    if (planRes.data) setPlans(planRes.data as SubscriptionPlan[]);
    if (auditRes.data) setAuditLogs(auditRes.data as AuditLog[]);
  };

  useEffect(() => {
    loadAll();
  }, []);

  const createOwnerResetLink = async (profileId: string) => {
    setError(null);
    setMessage(null);
    setActivationLink(null);
    const { data, error: fnErr } = await supabase.functions.invoke('password-reset', {
      body: { mode: 'admin', profile_id: profileId, app_url: `${window.location.origin}${import.meta.env.BASE_URL}` },
    });
    if (fnErr || !data?.link) {
      setError(data?.error || fnErr?.message || 'Error');
      return;
    }
    setActivationLink(data.link);
    setMessage(
      locale === 'ar'
        ? `رابط تعيين كلمة مرور جديدة لـ ${data.name} (لمرة واحدة ولوقت محدود). افتحه مرة واحدة فقط واكتب كلمة المرور الجديدة.`
        : `One-time password link for ${data.name}.`
    );
  };

  const toggleCompanyStatus = async (comp: Company) => {
    setError(null);
    setMessage(null);
    const nextStatus = comp.status === 'suspended' ? 'active' : 'suspended';
    const { error: rpcErr } = await supabase.rpc('admin_set_company_status', {
      p_company_id: comp.id,
      p_status: nextStatus,
    });
    if (rpcErr) {
      setError(rpcErr.message);
    } else {
      setMessage(locale === 'ar' ? 'تم تحديث حالة الشركة' : 'Company status updated');
      await loadAll();
    }
  };

  const reviewRequest = async (id: string, decision: 'approved' | 'rejected') => {
    setError(null);
    setMessage(null);
    setActivationLink(null);
    const { data: result, error: rpcErr } = await supabase.rpc('review_company_registration', {
      p_request_id: id,
      p_decision: decision,
      p_rejection_reason: decision === 'rejected' ? 'Rejected by platform owner' : null,
    });
    if (rpcErr) {
      setError(rpcErr.message);
      return;
    }
    let extra = '';
    const invitationId = (result as { invitation_id?: string } | null)?.invitation_id;
    if (decision === 'approved' && invitationId) {
      const { data: inv, error: invErr } = await supabase.functions.invoke('send-invite', {
        body: { invitation_id: invitationId, app_url: `${window.location.origin}${import.meta.env.BASE_URL}` },
      });
      const res = inv as { activation_link?: string; email_sent?: boolean; message?: string } | null;
      if (invErr) {
        extra = locale === 'ar' ? ' — تعذر إنشاء رابط التفعيل، حاول مرة أخرى.' : ' — could not create the activation link.';
      } else if (res?.activation_link) {
        setActivationLink(res.activation_link);
        extra = res.email_sent
          ? locale === 'ar' ? ' — وتم إرسال رابط التفعيل بالبريد.' : ' — activation link emailed.'
          : locale === 'ar' ? ' — أرسل رابط التفعيل أدناه لمسؤول الشركة.' : ' — send the activation link below to the admin.';
      } else if (res?.message) {
        extra = ` — ${res.message}`;
      }
    }
    setMessage(
      (decision === 'approved'
        ? locale === 'ar'
          ? 'تمت الموافقة وإنشاء الشركة وحساب المسؤول'
          : 'Company provisioned and admin account created'
        : locale === 'ar'
        ? 'تم رفض الطلب'
        : 'Request rejected') + extra
    );
    await loadAll();
  };

  const reviewLocation = async (id: string, decision: 'approved' | 'rejected') => {
    setError(null);
    setMessage(null);
    const notes = decision === 'rejected' ? window.prompt(locale === 'ar' ? 'سبب الرفض (اختياري):' : 'Reason (optional):') : null;
    const { error: rpcErr } = await supabase.rpc('review_branch_location_change', {
      p_request_id: id,
      p_decision: decision,
      p_notes: notes || null,
    });
    if (rpcErr) setError(rpcErr.message);
    else setMessage(decision === 'approved'
      ? locale === 'ar' ? 'تمت الموافقة وتحديث موقع البصمة للفرع.' : 'Approved; branch location updated.'
      : locale === 'ar' ? 'تم رفض الطلب.' : 'Request rejected.');
    await loadAll();
  };

  const pendingLocations = locationRequests.filter((r) => r.status === 'pending').length;

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const { error: insErr } = await supabase.from('subscription_plans').insert({
      code: planCode.trim().toLowerCase(),
      name_ar: planNameAr.trim(),
      name_en: planNameEn.trim(),
      monthly_price: Number(monthlyPrice),
      annual_price: Number(annualPrice),
      max_employees: Number(maxEmployees),
      max_branches: Number(maxBranches),
      is_active: true,
      sort_order: plans.reduce((m, p) => Math.max(m, p.sort_order || 0), 0) + 1,
    });
    if (insErr) {
      setError(insErr.message);
    } else {
      setPlanCode('');
      setPlanNameAr('');
      setPlanNameEn('');
      setMessage(locale === 'ar' ? 'تمت إضافة الباقة بنجاح' : 'Subscription plan created');
      await loadAll();
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {[
          { key: 'companies' as OwnerTab, label: locale === 'ar' ? 'الشركات' : 'Companies', icon: <Building2 className="w-4 h-4" /> },
          { key: 'requests' as OwnerTab, label: locale === 'ar' ? 'طلبات التسجيل' : 'Registration Requests', icon: <FileText className="w-4 h-4" /> },
          { key: 'locations' as OwnerTab, label: (locale === 'ar' ? 'طلبات موقع البصمة' : 'Location Requests') + (pendingLocations ? ` (${pendingLocations})` : ''), icon: <MapPin className="w-4 h-4" /> },
          { key: 'plans' as OwnerTab, label: locale === 'ar' ? 'الباقات والخطط' : 'Subscription Plans', icon: <CreditCard className="w-4 h-4" /> },
          { key: 'permissions' as OwnerTab, label: locale === 'ar' ? 'الصلاحيات' : 'Permissions', icon: <KeyRound className="w-4 h-4" /> },
          { key: 'audit' as OwnerTab, label: locale === 'ar' ? 'سجل العمليات (Audit)' : 'Audit Logs', icon: <ShieldAlert className="w-4 h-4" /> },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold border transition ${
              tab === item.key
                ? 'bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 border-transparent'
                : 'bg-white dark:bg-charcoal-900 border-silver-200 dark:border-charcoal-700 text-charcoal-700 dark:text-silver-300'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {activationLink && (
        <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800 space-y-2">
          <input
            readOnly
            dir="ltr"
            value={activationLink}
            onFocus={(e) => e.target.select()}
            className="w-full px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-[11px] font-mono"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => navigator.clipboard.writeText(activationLink)}
              className="px-3 py-1.5 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-xs font-bold"
            >
              {locale === 'ar' ? 'نسخ الرابط' : 'Copy link'}
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(activationLink)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
            >
              WhatsApp
            </a>
          </div>
        </div>
      )}

      {tab === 'companies' && (
        <div className="space-y-3">
        <AddCompanyPanel plans={plans} ar={locale === 'ar'} onCreated={(link) => { if (link) setActivationLink(link); loadAll(); }} />
        <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-xs text-silver-500">
              <tr>
                <th className="p-3 text-start">{locale === 'ar' ? 'الشركة' : 'Company'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الكود' : 'Code'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الحالة' : 'Status'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الباقة' : 'Plan'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الإجراء' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-silver-200 dark:divide-charcoal-700">
              {companies.map((c) => (
                <tr key={c.id}>
                  <td className="p-3 font-semibold">{c.name}</td>
                  <td className="p-3 text-xs font-mono">{c.code}</td>
                  <td className="p-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                      c.status === 'suspended' ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'
                    }`}>
                      {c.status || 'active'}
                    </span>
                  </td>
                  <td className="p-3 align-top">
                    <CompanyPlanCell key={(subs[c.id]?.plan_id || '') + (subs[c.id]?.status || '') + (subs[c.id]?.ends_at || '')} company={c} sub={subs[c.id]} plans={plans} ar={locale === 'ar'} onChanged={loadAll} />
                  </td>
                  <td className="p-3">
                    {!c.is_platform_owner_company && companyOwners.filter((o) => o.company_id === c.id).map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => createOwnerResetLink(o.id)}
                        className="me-2 mb-1 px-3 py-1 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs font-semibold hover:bg-silver-100 dark:hover:bg-charcoal-800"
                        title={o.email}
                      >
                        {locale === 'ar' ? `رابط كلمة مرور جديدة: ${o.full_name}` : `Password link: ${o.full_name}`}
                      </button>
                    ))}
                    {!c.is_platform_owner_company && (
                      <button
                        type="button"
                        onClick={() => toggleCompanyStatus(c)}
                        className="px-3 py-1 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs font-semibold hover:bg-silver-100 dark:hover:bg-charcoal-800"
                      >
                        {c.status === 'suspended'
                          ? locale === 'ar' ? 'تفعيل' : 'Activate'
                          : locale === 'ar' ? 'تعليق' : 'Suspend'}
                      </button>
                    )}
                    <span className="ms-2"><DeleteCompanyButton company={c} ar={locale === 'ar'} onDeleted={loadAll} /></span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </div>
      )}

      {tab === 'requests' && (
        <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-xs text-silver-500">
              <tr>
                <th className="p-3 text-start">{locale === 'ar' ? 'الشركة' : 'Company'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'المسؤول' : 'Admin'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الباقة' : 'Plan'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الحالة' : 'Status'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'المراجعة' : 'Review'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-silver-200 dark:divide-charcoal-700">
              {requests.map((r) => (
                <tr key={r.id}>
                  <td className="p-3 font-semibold">{r.company_name} ({r.company_code})</td>
                  <td className="p-3 text-xs">{r.admin_name} — {r.admin_email}</td>
                  <td className="p-3 text-xs font-semibold">{r.plan_code}</td>
                  <td className="p-3 text-xs">{r.status}</td>
                  <td className="p-3 flex gap-2">
                    {r.status === 'pending' && (
                      <>
                        <button
                          type="button"
                          onClick={() => reviewRequest(r.id, 'approved')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {locale === 'ar' ? 'قبول' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          onClick={() => reviewRequest(r.id, 'rejected')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                        >
                          <X className="w-3.5 h-3.5" />
                          {locale === 'ar' ? 'رفض' : 'Reject'}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'plans' && (
        <div className="space-y-4">
          <form onSubmit={handleCreatePlan} className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-5 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input required placeholder="Code (e.g. pro)" value={planCode} onChange={(e) => setPlanCode(e.target.value)} className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm" />
            <input required placeholder="الاسم بالعربية" value={planNameAr} onChange={(e) => setPlanNameAr(e.target.value)} className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm" />
            <input required placeholder="English Name" value={planNameEn} onChange={(e) => setPlanNameEn(e.target.value)} className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm" />
            <input required type="number" placeholder="Monthly Price" value={monthlyPrice} onChange={(e) => setMonthlyPrice(e.target.value)} className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm" />
            <input required type="number" placeholder="Annual Price" value={annualPrice} onChange={(e) => setAnnualPrice(e.target.value)} className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm" />
            <input required type="number" placeholder="Max Employees" value={maxEmployees} onChange={(e) => setMaxEmployees(e.target.value)} className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm" />
            <input required type="number" placeholder="Max Branches" value={maxBranches} onChange={(e) => setMaxBranches(e.target.value)} className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm" />
            <button type="submit" className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-gold-500 text-charcoal-950 font-bold text-sm">
              <Plus className="w-4 h-4" />
              {locale === 'ar' ? 'إضافة باقة' : 'Add Plan'}
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {plans.map((p) => (
              <PlanEditor key={p.id + p.updated_at} plan={p} ar={locale === 'ar'} onSaved={loadAll} />
            ))}
          </div>
        </div>
      )}

      {tab === 'locations' && (
        <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 overflow-x-auto">
          <div className="p-4 border-b border-silver-200 dark:border-charcoal-700 text-xs text-silver-500">
            {locale === 'ar'
              ? 'كل فرع يمكنه تحديد موقع البصمة 3 مرات. الطلبات هنا تجاوزت هذا الحد وتحتاج قرارك.'
              : 'Each branch may set its check-in location 3 times. These requests exceed the limit.'}
          </div>
          <table className="w-full text-sm text-start">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-xs text-silver-500">
              <tr>
                <th className="p-3 text-start">{locale === 'ar' ? 'الشركة / الفرع' : 'Company / branch'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الموقع الجديد' : 'New location'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'السبب' : 'Reason'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الحالة' : 'Status'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الإجراء' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-silver-200 dark:divide-charcoal-700">
              {locationRequests.length === 0 ? (
                <tr><td colSpan={5} className="p-6 text-center text-silver-400">{locale === 'ar' ? 'لا توجد طلبات.' : 'No requests.'}</td></tr>
              ) : (
                locationRequests.map((r) => (
                  <tr key={r.id}>
                    <td className="p-3">
                      <div className="font-semibold">{companies.find((c) => c.id === r.company_id)?.name || '—'}</div>
                      <div className="text-xs text-silver-500">{branchNames[r.branch_id] || '—'}</div>
                    </td>
                    <td className="p-3 text-xs">
                      <a className="text-gold-600 underline" target="_blank" rel="noopener noreferrer"
                         href={`https://www.google.com/maps?q=${r.lat},${r.lng}`}>
                        {r.lat.toFixed(5)}, {r.lng.toFixed(5)}
                      </a>
                      <div className="text-silver-500">{locale === 'ar' ? `نطاق ${r.radius_m} متر` : `${r.radius_m} m radius`}</div>
                    </td>
                    <td className="p-3 text-xs">{r.reason}</td>
                    <td className="p-3 text-xs">{r.status}</td>
                    <td className="p-3">
                      {r.status === 'pending' && (
                        <div className="flex gap-1">
                          <button type="button" onClick={() => reviewLocation(r.id, 'approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs">
                            <Check className="w-3.5 h-3.5" /> {locale === 'ar' ? 'موافقة' : 'Approve'}
                          </button>
                          <button type="button" onClick={() => reviewLocation(r.id, 'rejected')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300 text-rose-700 text-xs">
                            <X className="w-3.5 h-3.5" /> {locale === 'ar' ? 'رفض' : 'Reject'}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'permissions' && (() => {
        const companyName = (id: string | null) => companies.find((c) => c.id === id)?.name || '—';
        const q = userSearch.trim().toLowerCase();
        const visible = users.filter(
          (u) =>
            u.role !== 'owner' &&
            (!userCompany || u.company_id === userCompany) &&
            (!q || u.full_name?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q))
        );
        return (
          <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 overflow-hidden">
            <div className="p-4 border-b border-silver-200 dark:border-charcoal-700 space-y-3">
              <div>
                <h3 className="font-bold text-sm">{locale === 'ar' ? 'صلاحيات المستخدمين' : 'User permissions'}</h3>
                <p className="text-xs text-silver-500 mt-1">
                  {locale === 'ar'
                    ? 'اختر الصلاحية الجديدة لأي شخص (موظف، كاشير، مدير، محاسب، مالك شركة) واضغط حفظ. التغيير يُسجَّل في سجل العمليات ويصل للمستخدم إشعار.'
                    : 'Pick a new role for anyone and press Save. The change is written to the audit log and the user is notified.'}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder={locale === 'ar' ? 'بحث بالاسم أو البريد' : 'Search by name or email'}
                  className="flex-1 px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                />
                <select
                  value={userCompany}
                  onChange={(e) => setUserCompany(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                >
                  <option value="">{locale === 'ar' ? 'كل الشركات' : 'All companies'}</option>
                  {companies.filter((c) => !c.is_platform_owner_company).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start">
                <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500">
                  <tr>
                    <th className="p-3 text-start">{locale === 'ar' ? 'الاسم' : 'Name'}</th>
                    <th className="p-3 text-start">{locale === 'ar' ? 'البريد' : 'Email'}</th>
                    <th className="p-3 text-start">{locale === 'ar' ? 'الشركة' : 'Company'}</th>
                    <th className="p-3 text-start">{locale === 'ar' ? 'الصلاحية' : 'Role'}</th>
                    <th className="p-3 text-start" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-silver-200 dark:divide-charcoal-700">
                  {visible.length === 0 ? (
                    <tr><td colSpan={5} className="p-6 text-center text-silver-400">{locale === 'ar' ? 'لا يوجد مستخدمون' : 'No users'}</td></tr>
                  ) : visible.map((u) => {
                    const draft = roleDraft[u.id] ?? u.role;
                    const changed = draft !== u.role;
                    return (
                      <tr key={u.id}>
                        <td className="p-3 font-semibold">{u.full_name}</td>
                        <td className="p-3" dir="ltr">{u.email}</td>
                        <td className="p-3">{companyName(u.company_id)}</td>
                        <td className="p-3">
                          <select
                            value={draft}
                            onChange={(e) => setRoleDraft((d) => ({ ...d, [u.id]: e.target.value }))}
                            className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-xs"
                          >
                            {ROLE_OPTIONS.map((r) => (
                              <option key={r.value} value={r.value}>{locale === 'ar' ? r.ar : r.en}</option>
                            ))}
                          </select>
                        </td>
                        <td className="p-3">
                          <button
                            type="button"
                            disabled={!changed || roleBusy === u.id}
                            onClick={() => changeRole(u)}
                            className="px-3 py-1.5 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 font-bold disabled:opacity-40"
                          >
                            {roleBusy === u.id ? '...' : locale === 'ar' ? 'حفظ' : 'Save'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {tab === 'audit' && (
        <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 overflow-x-auto">
          <table className="w-full text-xs text-start">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500">
              <tr>
                <th className="p-3 text-start">{locale === 'ar' ? 'الوقت' : 'Time'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'المستخدم' : 'Actor'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'العملية' : 'Action'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الكيان' : 'Entity'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-silver-200 dark:divide-charcoal-700">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="p-3 whitespace-nowrap">{fmtDateTime(log.created_at, locale === 'ar')}</td>
                  <td className="p-3">{log.actor_email || '-'} ({log.actor_role || '-'})</td>
                  <td className="p-3 font-mono font-semibold text-gold-600 dark:text-gold-400">{log.action}</td>
                  <td className="p-3">{log.entity_type}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
