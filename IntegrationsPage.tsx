import { useEffect, useState } from 'react';
import { Link2, Plug, RefreshCw, Save, Send, Trash2, Users } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { Integration, IntegrationRun } from './database';

const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700';
const input = 'px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm w-full';

type Form = {
  id: string | null; provider: 'odoo' | 'webhook'; name: string; base_url: string; odoo_database: string;
  username: string; secret: string; journal_id: string; expense_account: string; payable_account: string; is_active: boolean;
};
const blank: Form = {
  id: null, provider: 'odoo', name: 'Odoo', base_url: '', odoo_database: '', username: '', secret: '',
  journal_id: '', expense_account: '', payable_account: '', is_active: true,
};

/** Company owner / accountant: connect SPACE HR to Odoo or any other system (signed webhook). */
export function IntegrationsPage() {
  const { locale } = useAuth();
  const ar = locale === 'ar';
  const now = new Date();
  const [list, setList] = useState<Integration[]>([]);
  const [runs, setRuns] = useState<IntegrationRun[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const load = async () => {
    const [{ data: i }, { data: r }] = await Promise.all([
      supabase.from('integrations').select('id, company_id, provider, name, base_url, odoo_database, username, settings, is_active, last_sync_at, last_status, last_message, created_at').order('created_at'),
      supabase.from('integration_runs').select('id, integration_id, action, status, message, created_at').order('created_at', { ascending: false }).limit(30),
    ]);
    setList((i as Integration[]) || []);
    setRuns((r as IntegrationRun[]) || []);
  };
  useEffect(() => {
    load();
  }, []);

  const edit = (i: Integration) =>
    setForm({
      id: i.id, provider: i.provider, name: i.name, base_url: i.base_url, odoo_database: i.odoo_database || '',
      username: i.username || '', secret: '', journal_id: i.settings?.journal_id || '', expense_account: i.settings?.expense_account || '',
      payable_account: i.settings?.payable_account || '', is_active: i.is_active,
    });

  const save = async () => {
    if (!form) return;
    setMessage(null);
    const settings = form.provider === 'odoo'
      ? { journal_id: form.journal_id.trim(), expense_account: form.expense_account.trim(), payable_account: form.payable_account.trim() }
      : {};
    const { error } = await supabase.rpc('save_integration', {
      p_id: form.id, p_provider: form.provider, p_name: form.name, p_base_url: form.base_url,
      p_odoo_database: form.provider === 'odoo' ? form.odoo_database : null,
      p_username: form.provider === 'odoo' ? form.username : null,
      p_secret: form.secret || null, p_settings: settings, p_is_active: form.is_active,
    });
    if (error) return setMessage({ kind: 'error', text: error.message });
    setForm(null);
    setMessage({ kind: 'ok', text: ar ? 'تم حفظ الربط. المفتاح السري محفوظ ولا يظهر مرة أخرى.' : 'Saved. The secret is stored and never shown again.' });
    load();
  };

  const remove = async (i: Integration) => {
    if (!window.confirm(ar ? `حذف الربط "${i.name}"؟` : `Delete "${i.name}"?`)) return;
    const { error } = await supabase.rpc('delete_integration', { p_id: i.id });
    if (error) setMessage({ kind: 'error', text: error.message });
    load();
  };

  const run = async (i: Integration, action: 'test' | 'sync_employees' | 'push_payroll') => {
    setBusy(`${i.id}:${action}`);
    setMessage(null);
    const [y, m] = month.split('-').map(Number);
    const { data, error } = await supabase.functions.invoke('integration-sync', {
      body: { integration_id: i.id, action, year: y, month: m },
    });
    setBusy(null);
    if (error || !data?.ok) setMessage({ kind: 'error', text: data?.error || error?.message || 'Error' });
    else setMessage({ kind: 'ok', text: data.message });
    load();
  };

  const nameOf = (id: string) => list.find((i) => i.id === id)?.name || '—';
  const actionLabel = (a: string) =>
    a === 'test' ? (ar ? 'اختبار الاتصال' : 'Test') : a === 'sync_employees' ? (ar ? 'مزامنة الموظفين' : 'Sync employees') : (ar ? 'إرسال الرواتب' : 'Send payroll');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><Plug className="w-6 h-6 text-brand-600" />{ar ? 'ربط الأنظمة (Odoo وغيرها)' : 'System integrations (Odoo and others)'}</h1>
          <p className="text-sm text-silver-500 mt-1 max-w-3xl">
            {ar
              ? 'متاح لمالك الشركة والمحاسب فقط. Odoo: مزامنة الموظفين وإرسال مسير الرواتب كقيد يومية (مسودة) في الحسابات. أي نظام آخر (ERPNext، SAP، Zoho، Make/Zapier، API خاص): نرسل البيانات JSON موقّعة على رابط الـ Webhook.'
              : 'Company owner and accountant only. Odoo: sync employees and post payroll as a draft journal entry. Any other system: signed JSON sent to your webhook URL.'}
          </p>
        </div>
        <button type="button" onClick={() => setForm({ ...blank })} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-semibold">
          <Link2 className="w-4 h-4" /> {ar ? 'ربط نظام جديد' : 'New integration'}
        </button>
      </div>

      {message && (
        <p className={`text-sm px-3 py-2 rounded-lg ${message.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>{message.text}</p>
      )}

      {form && (
        <div className={`${card} p-5 space-y-3`}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="text-sm space-y-1">
              <span className="text-xs text-silver-500">{ar ? 'النظام' : 'System'}</span>
              <select className={input} value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value as Form['provider'], name: e.target.value === 'odoo' ? 'Odoo' : form.name })}>
                <option value="odoo">Odoo</option>
                <option value="webhook">{ar ? 'نظام آخر (Webhook)' : 'Other system (Webhook)'}</option>
              </select>
            </label>
            <label className="text-sm space-y-1">
              <span className="text-xs text-silver-500">{ar ? 'الاسم' : 'Name'}</span>
              <input className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="text-sm space-y-1 md:col-span-2">
              <span className="text-xs text-silver-500">{form.provider === 'odoo' ? (ar ? 'رابط Odoo (مثال: https://mycompany.odoo.com)' : 'Odoo URL') : (ar ? 'رابط الـ Webhook (https)' : 'Webhook URL (https)')}</span>
              <input className={input} dir="ltr" value={form.base_url} onChange={(e) => setForm({ ...form, base_url: e.target.value })} placeholder="https://" />
            </label>
            {form.provider === 'odoo' && (
              <>
                <label className="text-sm space-y-1">
                  <span className="text-xs text-silver-500">{ar ? 'اسم قاعدة البيانات' : 'Database'}</span>
                  <input className={input} dir="ltr" value={form.odoo_database} onChange={(e) => setForm({ ...form, odoo_database: e.target.value })} />
                </label>
                <label className="text-sm space-y-1">
                  <span className="text-xs text-silver-500">{ar ? 'بريد المستخدم في Odoo' : 'Odoo user login'}</span>
                  <input className={input} dir="ltr" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
                </label>
              </>
            )}
            <label className="text-sm space-y-1 md:col-span-2">
              <span className="text-xs text-silver-500">
                {form.provider === 'odoo'
                  ? (ar ? 'مفتاح API من Odoo (الإعدادات ← حسابي ← الأمان ← مفاتيح API)' : 'Odoo API key')
                  : (ar ? 'مفتاح التوقيع السري (يُستخدم لتوقيع X-SpaceHR-Signature)' : 'Signing secret')}
                {form.id && (ar ? ' — اتركه فارغاً للإبقاء على المحفوظ' : ' — leave empty to keep')}
              </span>
              <input className={input} dir="ltr" type="password" autoComplete="new-password" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} />
            </label>
            {form.provider === 'odoo' && (
              <>
                <label className="text-sm space-y-1">
                  <span className="text-xs text-silver-500">{ar ? 'رقم دفتر اليومية (Journal ID) لقيود الرواتب' : 'Journal ID for payroll'}</span>
                  <input className={input} dir="ltr" value={form.journal_id} onChange={(e) => setForm({ ...form, journal_id: e.target.value })} />
                </label>
                <label className="text-sm space-y-1">
                  <span className="text-xs text-silver-500">{ar ? 'كود حساب مصروف الرواتب' : 'Salary expense account code'}</span>
                  <input className={input} dir="ltr" value={form.expense_account} onChange={(e) => setForm({ ...form, expense_account: e.target.value })} />
                </label>
                <label className="text-sm space-y-1">
                  <span className="text-xs text-silver-500">{ar ? 'كود حساب رواتب مستحقة الدفع' : 'Salaries payable account code'}</span>
                  <input className={input} dir="ltr" value={form.payable_account} onChange={(e) => setForm({ ...form, payable_account: e.target.value })} />
                </label>
              </>
            )}
            <label className="text-sm flex items-center gap-2">
              <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
              {ar ? 'مفعّل' : 'Active'}
            </label>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={save} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-600 text-white text-sm"><Save className="w-4 h-4" /> {ar ? 'حفظ' : 'Save'}</button>
            <button type="button" onClick={() => setForm(null)} className="px-4 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm">{ar ? 'إلغاء' : 'Cancel'}</button>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 text-sm">
        <span className="text-silver-500">{ar ? 'شهر الرواتب المرسل:' : 'Payroll month to send:'}</span>
        <input type="month" className="px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm" value={month} onChange={(e) => setMonth(e.target.value)} />
      </div>

      {list.length === 0 && !form && (
        <div className={`${card} p-6 text-sm text-silver-500`}>{ar ? 'لا يوجد أي نظام مربوط بعد.' : 'No integrations yet.'}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {list.map((i) => (
          <div key={i.id} className={`${card} p-4 space-y-3`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-bold">{i.name} <span className="text-xs font-normal text-silver-500">({i.provider === 'odoo' ? 'Odoo' : 'Webhook'})</span></div>
                <div className="text-xs text-silver-500" dir="ltr">{i.base_url}</div>
                {i.last_status && (
                  <div className={`text-xs mt-1 ${i.last_status === 'success' ? 'text-emerald-600' : 'text-rose-600'}`}>
                    {i.last_message} {i.last_sync_at && `— ${new Date(i.last_sync_at).toLocaleString(ar ? 'ar-EG' : 'en-GB')}`}
                  </div>
                )}
                {!i.is_active && <div className="text-xs text-amber-600">{ar ? 'متوقف' : 'Inactive'}</div>}
              </div>
              <div className="flex gap-1">
                <button type="button" onClick={() => edit(i)} className="px-2.5 py-1 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs">{ar ? 'تعديل' : 'Edit'}</button>
                <button type="button" onClick={() => remove(i)} className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"><Trash2 className="w-4 h-4" /></button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!!busy} onClick={() => run(i, 'test')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs disabled:opacity-50">
                <RefreshCw className={`w-3.5 h-3.5 ${busy === `${i.id}:test` ? 'animate-spin' : ''}`} /> {actionLabel('test')}
              </button>
              <button type="button" disabled={!!busy} onClick={() => run(i, 'sync_employees')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs disabled:opacity-50">
                <Users className="w-3.5 h-3.5" /> {actionLabel('sync_employees')}
              </button>
              <button type="button" disabled={!!busy} onClick={() => run(i, 'push_payroll')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-xs disabled:opacity-50">
                <Send className="w-3.5 h-3.5" /> {actionLabel('push_payroll')} {month}
              </button>
            </div>
          </div>
        ))}
      </div>

      {runs.length > 0 && (
        <div className={`${card} p-4`}>
          <h3 className="font-bold mb-2">{ar ? 'سجل العمليات' : 'Activity log'}</h3>
          <table className="w-full text-xs">
            <tbody className="divide-y divide-silver-100 dark:divide-charcoal-800">
              {runs.map((r) => (
                <tr key={r.id}>
                  <td className="py-1.5">{new Date(r.created_at).toLocaleString(ar ? 'ar-EG' : 'en-GB')}</td>
                  <td>{nameOf(r.integration_id)}</td>
                  <td>{actionLabel(r.action)}</td>
                  <td className={r.status === 'success' ? 'text-emerald-600' : 'text-rose-600'}>{r.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
