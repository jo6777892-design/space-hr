import { useEffect, useState } from 'react';
import { Download, Landmark, Save } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { exportToExcelCsv } from './exportCsv';
import { Employee, EmployeeBankAccount, PaymentMethod, SalaryTransferRow } from './database';

const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700';
const input = 'px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm';

type Draft = {
  payment_method: PaymentMethod; bank_name: string; account_holder: string;
  account_number: string; iban: string; swift_code: string; wallet_number: string;
};
const empty: Draft = { payment_method: 'bank', bank_name: '', account_holder: '', account_number: '', iban: '', swift_code: '', wallet_number: '' };

const ERRORS_AR: [string, string][] = [
  ['account number or IBAN', 'أدخل رقم الحساب أو الـ IBAN.'],
  ['wallet number', 'أدخل رقم المحفظة أو عنوان InstaPay.'],
  ['iban', 'صيغة الـ IBAN غير صحيحة (مثال مصر: EG + 27 رقم).'],
  ['account_number', 'رقم الحساب غير صحيح.'],
  ['swift', 'كود SWIFT غير صحيح (8 أو 11 حرف).'],
  ['wallet_number', 'رقم المحفظة غير صحيح.'],
  ['Save the payroll run', 'احفظ مسير رواتب الشهر أولاً.'],
  ['Not allowed', 'ليس لديك صلاحية لهذا الإجراء.'],
];

/** Accountant / company owner: where each salary is transferred, plus the monthly transfer sheet. */
export function BankAccountsPanel({ year, month }: { year: number; month: number }) {
  const { locale } = useAuth();
  const ar = locale === 'ar';
  const [employees, setEmployees] = useState<Pick<Employee, 'id' | 'full_name' | 'employee_code' | 'is_active'>[]>([]);
  const [accounts, setAccounts] = useState<Record<string, EmployeeBankAccount>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(empty);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const showError = (raw: string) => {
    const hit = ar ? ERRORS_AR.find(([k]) => raw.toLowerCase().includes(k.toLowerCase())) : undefined;
    setMessage({ kind: 'error', text: hit ? hit[1] : raw });
  };

  const load = async () => {
    const [{ data: e }, { data: a }] = await Promise.all([
      supabase.from('employees').select('id, full_name, employee_code, is_active').order('full_name'),
      supabase.from('employee_bank_accounts').select('*'),
    ]);
    setEmployees((e as typeof employees) || []);
    const map: Record<string, EmployeeBankAccount> = {};
    ((a as EmployeeBankAccount[]) || []).forEach((x) => (map[x.employee_id] = x));
    setAccounts(map);
  };
  useEffect(() => {
    load();
  }, []);

  const startEdit = (id: string) => {
    const a = accounts[id];
    setEditing(id);
    setMessage(null);
    setDraft(a ? {
      payment_method: a.payment_method, bank_name: a.bank_name || '', account_holder: a.account_holder || '',
      account_number: a.account_number || '', iban: a.iban || '', swift_code: a.swift_code || '', wallet_number: a.wallet_number || '',
    } : empty);
  };

  const save = async () => {
    if (!editing) return;
    const { error } = await supabase.rpc('set_employee_bank_account', {
      p_employee: editing, p_method: draft.payment_method, p_bank_name: draft.bank_name || null, p_holder: draft.account_holder || null,
      p_account_number: draft.account_number || null, p_iban: draft.iban || null, p_swift: draft.swift_code || null, p_wallet: draft.wallet_number || null,
    });
    if (error) return showError(error.message);
    setEditing(null);
    setMessage({ kind: 'ok', text: ar ? 'تم حفظ بيانات التحويل.' : 'Saved.' });
    load();
  };

  const exportSheet = async () => {
    setMessage(null);
    const { data, error } = await supabase.rpc('get_salary_transfer_sheet', { p_year: year, p_month: month });
    if (error) return showError(error.message);
    const rows = (data as SalaryTransferRow[]) || [];
    exportToExcelCsv(
      `salary-transfers-${year}-${String(month).padStart(2, '0')}`,
      [ar ? 'الكود' : 'Code', ar ? 'الموظف' : 'Employee', ar ? 'طريقة الصرف' : 'Method', ar ? 'البنك' : 'Bank',
       ar ? 'اسم صاحب الحساب' : 'Account holder', ar ? 'رقم الحساب' : 'Account no.', 'IBAN', 'SWIFT',
       ar ? 'المحفظة / InstaPay' : 'Wallet / InstaPay', ar ? 'صافي الراتب' : 'Net salary'],
      rows.map((r) => [r.employee_code, r.full_name, r.payment_method, r.bank_name || '', r.account_holder || '',
        r.account_number || '', r.iban || '', r.swift_code || '', r.wallet_number || '', r.net_salary])
    );
    const missing = rows.filter((r) => r.payment_method === 'cash').length;
    setMessage({ kind: 'ok', text: ar
      ? `تم تصدير ملف التحويل (${rows.length} موظف). ارفعه على خدمة الرواتب في البنك أو المحفظة.${missing ? ` ${missing} موظف بدون بيانات بنكية (صرف نقدي).` : ''}`
      : `Exported ${rows.length} rows.` });
  };

  const methodLabel = (m: PaymentMethod) =>
    ({ bank: ar ? 'تحويل بنكي' : 'Bank', wallet: ar ? 'محفظة إلكترونية' : 'Wallet', instapay: 'InstaPay', cash: ar ? 'نقدي' : 'Cash' })[m];

  return (
    <div className={`${card} overflow-hidden`}>
      <div className="p-4 border-b border-silver-200 dark:border-charcoal-700 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold flex items-center gap-2"><Landmark className="w-5 h-5 text-gold-500" /> {ar ? 'الحسابات البنكية لتحويل الرواتب' : 'Bank accounts for salary transfer'}</h3>
          <p className="text-xs text-silver-500 mt-1">
            {ar ? 'يضيفها ويعدلها المحاسب أو مالك الشركة فقط. الموظف يرى بياناته فقط.' : 'Only the accountant or company owner can edit; employees see only their own.'}
          </p>
        </div>
        <button type="button" onClick={exportSheet} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-sm">
          <Download className="w-4 h-4" /> {ar ? `ملف تحويل رواتب ${month}/${year}` : `Transfer sheet ${month}/${year}`}
        </button>
      </div>
      {message && (
        <p className={`m-3 text-sm px-3 py-2 rounded-lg ${message.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>{message.text}</p>
      )}
      <div className="max-h-[28rem] overflow-y-auto divide-y divide-silver-100 dark:divide-charcoal-800">
        {employees.filter((e) => e.is_active).map((e) => {
          const a = accounts[e.id];
          return (
            <div key={e.id} className="px-4 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex-1 font-medium">{e.full_name}</span>
                <span className="text-xs text-silver-500">
                  {a ? `${methodLabel(a.payment_method)}${a.bank_name ? ' · ' + a.bank_name : ''}${a.iban ? ' · ' + a.iban.slice(0, 4) + '…' + a.iban.slice(-4) : a.account_number ? ' · …' + a.account_number.slice(-4) : a.wallet_number ? ' · ' + a.wallet_number : ''}` : (ar ? 'لا توجد بيانات (نقدي)' : 'None (cash)')}
                </span>
                <button type="button" onClick={() => (editing === e.id ? setEditing(null) : startEdit(e.id))} className="px-3 py-1 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs">
                  {editing === e.id ? (ar ? 'إغلاق' : 'Close') : (ar ? 'تعديل' : 'Edit')}
                </button>
              </div>
              {editing === e.id && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                  <select className={input} value={draft.payment_method} onChange={(x) => setDraft({ ...draft, payment_method: x.target.value as PaymentMethod })}>
                    {(['bank', 'instapay', 'wallet', 'cash'] as PaymentMethod[]).map((m) => <option key={m} value={m}>{methodLabel(m)}</option>)}
                  </select>
                  <input className={input} placeholder={ar ? 'اسم صاحب الحساب' : 'Account holder'} value={draft.account_holder} onChange={(x) => setDraft({ ...draft, account_holder: x.target.value })} />
                  {draft.payment_method === 'bank' && (
                    <>
                      <input className={input} placeholder={ar ? 'اسم البنك' : 'Bank name'} value={draft.bank_name} onChange={(x) => setDraft({ ...draft, bank_name: x.target.value })} />
                      <input className={input} placeholder={ar ? 'رقم الحساب' : 'Account number'} value={draft.account_number} onChange={(x) => setDraft({ ...draft, account_number: x.target.value })} />
                      <input className={input} placeholder="IBAN (EG..)" value={draft.iban} onChange={(x) => setDraft({ ...draft, iban: x.target.value })} />
                      <input className={input} placeholder="SWIFT" value={draft.swift_code} onChange={(x) => setDraft({ ...draft, swift_code: x.target.value })} />
                    </>
                  )}
                  {(draft.payment_method === 'wallet' || draft.payment_method === 'instapay') && (
                    <input className={input} placeholder={draft.payment_method === 'wallet' ? (ar ? 'رقم المحفظة' : 'Wallet number') : (ar ? 'عنوان InstaPay أو رقم الموبايل' : 'InstaPay address / mobile')}
                      value={draft.wallet_number} onChange={(x) => setDraft({ ...draft, wallet_number: x.target.value })} />
                  )}
                  <button type="button" onClick={save} className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-brand-600 text-white text-sm">
                    <Save className="w-4 h-4" /> {ar ? 'حفظ' : 'Save'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
