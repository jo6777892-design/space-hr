import { useEffect, useMemo, useState } from 'react';
import { Award, Plus, RefreshCw, Save, Target, Trash2, TrendingUp } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { BonusBreakdownRow, BonusComponent, BonusKind, Branch, BranchSalesEntry, BranchSalesTarget } from './database';

const card = 'bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700';
const input = 'px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm';
const btn = 'inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold disabled:opacity-50';

const ERRORS_AR: [string, string][] = [
  ['future', 'لا يمكن تسجيل مبيعات بتاريخ مستقبلي.'],
  ['last 3 days', 'الكاشير يسجل مبيعات آخر 3 أيام فقط؛ اطلب من المدير تعديل الأيام الأقدم.'],
  ['add up to 100', 'مجموع النسب لازم يساوي 100%.'],
  ['one attendance item', 'مسموح ببند حضور واحد وبند تارجت واحد فقط.'],
  ['score yourself', 'لا يمكنك تقييم نفسك.'],
  ['calculated automatically', 'بنود الحضور والتارجت تُحسب تلقائياً.'],
  ['already approved', 'رواتب هذا الشهر معتمدة بالفعل.'],
  ['Not allowed', 'ليس لديك صلاحية لهذا الإجراء.'],
  ['Invalid', 'القيمة غير صحيحة.'],
];

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const money = (n: number | null | undefined) =>
  n == null ? '—' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export function SalesPage() {
  const { profile, branch: myBranch, locale } = useAuth();
  const ar = locale === 'ar';
  const role = profile?.role;
  const canManage = role === 'hr' || role === 'accountant' || role === 'manager';
  const canScore = role === 'hr' || role === 'manager';
  const canEditComponents = role === 'hr' || role === 'manager';
  const canEnterSales = canManage || role === 'cashier';

  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const [year, mon] = month.split('-').map(Number);
  const [branches, setBranches] = useState<Pick<Branch, 'id' | 'name'>[]>([]);
  const [branchId, setBranchId] = useState<string>(myBranch?.id || '');
  const [target, setTarget] = useState<BranchSalesTarget | null>(null);
  const [entries, setEntries] = useState<BranchSalesEntry[]>([]);
  const [components, setComponents] = useState<BonusComponent[]>([]);
  const [draftComponents, setDraftComponents] = useState<{ id?: string; name: string; kind: BonusKind; weight: number }[]>([]);
  const [breakdown, setBreakdown] = useState<BonusBreakdownRow[]>([]);
  const [scoreDraft, setScoreDraft] = useState<Record<string, string>>({});
  const [targetInput, setTargetInput] = useState('');
  const [saleDate, setSaleDate] = useState(today());
  const [saleAmount, setSaleAmount] = useState('');
  const [saleNotes, setSaleNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const showError = (err: { message?: string } | null) => {
    const raw = err?.message || 'Error';
    const hit = ar ? ERRORS_AR.find(([k]) => raw.includes(k)) : undefined;
    setMessage({ kind: 'error', text: hit ? hit[1] : raw });
  };

  const range = useMemo(() => {
    const first = `${year}-${String(mon).padStart(2, '0')}-01`;
    const lastDay = new Date(year, mon, 0).getDate();
    return { first, last: `${year}-${String(mon).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}` };
  }, [year, mon]);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from('branches').select('id, name').eq('is_active', true).order('name');
      const list = (data as Pick<Branch, 'id' | 'name'>[]) || [];
      setBranches(list);
      if (!branchId && list.length) setBranchId(myBranch?.id && list.some((b) => b.id === myBranch.id) ? myBranch.id : list[0].id);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadSales = async () => {
    if (!branchId) return;
    const [{ data: t }, { data: e }] = await Promise.all([
      supabase.from('branch_sales_targets').select('*').eq('branch_id', branchId).eq('period_year', year).eq('period_month', mon).maybeSingle(),
      supabase.from('branch_sales_entries').select('*').eq('branch_id', branchId).gte('sale_date', range.first).lte('sale_date', range.last).order('sale_date', { ascending: false }),
    ]);
    setTarget((t as BranchSalesTarget) || null);
    setTargetInput(t ? String((t as BranchSalesTarget).target_amount) : '');
    setEntries((e as BranchSalesEntry[]) || []);
  };

  const loadBonus = async () => {
    const [{ data: c }, { data: b }] = await Promise.all([
      supabase.from('bonus_components').select('*').eq('is_active', true).order('sort_order'),
      supabase.rpc('get_bonus_breakdown', { p_year: year, p_month: mon, p_employee: null }),
    ]);
    const comps = (c as BonusComponent[]) || [];
    setComponents(comps);
    setDraftComponents(comps.map((x) => ({ id: x.id, name: x.name, kind: x.kind, weight: Number(x.weight) })));
    const rows = (b as BonusBreakdownRow[]) || [];
    setBreakdown(rows);
    const draft: Record<string, string> = {};
    rows.forEach((r) => {
      if (r.kind === 'manager' && r.scored) draft[`${r.employee_id}:${r.component_id}`] = String(Number(r.score));
    });
    setScoreDraft(draft);
  };

  useEffect(() => {
    loadSales();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, month]);
  useEffect(() => {
    loadBonus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  const totalSales = entries.reduce((s, e) => s + Number(e.amount), 0);
  const targetAmount = target ? Number(target.target_amount) : 0;
  const pct = targetAmount > 0 ? Math.min(100, (totalSales / targetAmount) * 100) : 0;

  const run = async (fn: () => Promise<{ error: { message?: string } | null }>, ok: string, after?: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    const { error } = await fn();
    setBusy(false);
    if (error) return showError(error);
    setMessage({ kind: 'ok', text: ok });
    if (after) await after();
  };

  const saveTarget = () =>
    run(
      async () => supabase.rpc('set_branch_target', { p_branch: branchId, p_year: year, p_month: mon, p_amount: Number(targetInput) }),
      ar ? 'تم حفظ التارجت وإرسال إشعار للفريق.' : 'Target saved and team notified.',
      async () => { await loadSales(); await loadBonus(); },
    );

  const saveSale = () =>
    run(
      async () => supabase.rpc('record_branch_sales', { p_branch: branchId, p_date: saleDate, p_amount: Number(saleAmount), p_notes: saleNotes || null }),
      ar ? 'تم تسجيل المبيعات.' : 'Sales recorded.',
      async () => { setSaleAmount(''); setSaleNotes(''); await loadSales(); await loadBonus(); },
    );

  const saveComponents = () =>
    run(
      async () => supabase.rpc('save_bonus_components', { p_items: draftComponents.map((c) => ({ id: c.id || null, name: c.name, kind: c.kind, weight: Number(c.weight) })) }),
      ar ? 'تم حفظ بنود البونص.' : 'Bonus items saved.',
      loadBonus,
    );

  const saveScore = (employeeId: string, componentId: string) => {
    const raw = scoreDraft[`${employeeId}:${componentId}`];
    if (raw === undefined || raw === '') return;
    run(
      async () => supabase.rpc('set_bonus_score', { p_employee: employeeId, p_component: componentId, p_year: year, p_month: mon, p_score: Number(raw), p_notes: null }),
      ar ? 'تم حفظ التقييم.' : 'Score saved.',
      loadBonus,
    );
  };

  const weightSum = draftComponents.reduce((s, c) => s + Number(c.weight || 0), 0);
  const kindLabel = (k: BonusKind) =>
    k === 'attendance' ? (ar ? 'تلقائي: الحضور والانصراف' : 'Auto: attendance')
      : k === 'target' ? (ar ? 'تلقائي: تحقيق التارجت' : 'Auto: target')
      : (ar ? 'تقييم المدير' : 'Manager score');

  const employeesInBreakdown = useMemo(() => {
    const map = new Map<string, { id: string; name: string; bonus: number | null; parts: BonusBreakdownRow[] }>();
    breakdown.forEach((r) => {
      if (!map.has(r.employee_id)) map.set(r.employee_id, { id: r.employee_id, name: r.full_name, bonus: r.monthly_bonus, parts: [] });
      map.get(r.employee_id)!.parts.push(r);
    });
    return [...map.values()];
  }, [breakdown]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><Target className="w-6 h-6 text-brand-600" />{ar ? 'المبيعات والتارجت والبونص' : 'Sales, Targets & Bonus'}</h1>
          <p className="text-sm text-silver-500 mt-1">
            {ar ? 'الكاشير يسجل مبيعات اليوم، والمدير والمالك يتابعون التارجت والبونص الشهري.' : 'Cashiers record daily sales; managers and owners track targets and the monthly bonus.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input type="month" className={input} value={month} onChange={(e) => setMonth(e.target.value)} />
          {branches.length > 1 && role !== 'cashier' && (
            <select className={input} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <button className={input} onClick={() => { loadSales(); loadBonus(); }} title={ar ? 'تحديث' : 'Refresh'}><RefreshCw className="w-4 h-4" /></button>
        </div>
      </div>

      {message && (
        <div className={`p-3 rounded-lg text-sm ${message.kind === 'ok' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300'}`}>{message.text}</div>
      )}

      {!branchId ? (
        <div className={`${card} p-6 text-sm text-silver-500`}>{ar ? 'لا يوجد فرع مرتبط بحسابك.' : 'No branch is linked to your account.'}</div>
      ) : (
        <>
          <div className={`${card} p-5 space-y-4`}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div><div className="text-xs text-silver-500">{ar ? 'تارجت الشهر' : 'Monthly target'}</div><div className="text-2xl font-bold">{target ? money(targetAmount) : (ar ? 'لم يُحدد' : 'Not set')}</div></div>
              <div><div className="text-xs text-silver-500">{ar ? 'المبيعات حتى الآن' : 'Sales so far'}</div><div className="text-2xl font-bold text-brand-600">{money(totalSales)}</div></div>
              <div><div className="text-xs text-silver-500">{ar ? 'نسبة التحقيق' : 'Achievement'}</div><div className={`text-2xl font-bold ${pct >= 100 ? 'text-emerald-600' : ''}`}>{target ? `${pct.toFixed(1)}%` : '—'}</div></div>
            </div>
            {target && (
              <div className="h-3 rounded-full bg-silver-200 dark:bg-charcoal-700 overflow-hidden">
                <div className={`h-full ${pct >= 100 ? 'bg-emerald-500' : 'bg-brand-600'}`} style={{ width: `${pct}%` }} />
              </div>
            )}
            {canManage && (
              <div className="flex flex-wrap items-end gap-2 pt-2 border-t border-silver-200 dark:border-charcoal-700">
                <label className="text-sm">
                  <div className="text-xs text-silver-500 mb-1">{ar ? `تحديد تارجت ${mon}/${year} (ج.م)` : `Set target ${mon}/${year}`}</div>
                  <input type="number" min="1" className={input} value={targetInput} onChange={(e) => setTargetInput(e.target.value)} />
                </label>
                <button className={btn} disabled={busy || !targetInput || Number(targetInput) <= 0} onClick={saveTarget}><Save className="w-4 h-4" />{ar ? 'حفظ التارجت' : 'Save target'}</button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {canEnterSales && (
              <div className={`${card} p-5 space-y-3`}>
                <h2 className="font-bold flex items-center gap-2"><TrendingUp className="w-5 h-5 text-brand-600" />{ar ? 'تسجيل مبيعات يوم' : 'Record daily sales'}</h2>
                {role === 'cashier' && <p className="text-xs text-silver-500">{ar ? 'يمكنك تسجيل أو تعديل مبيعات آخر 3 أيام فقط.' : 'You can record or correct the last 3 days only.'}</p>}
                <div className="grid grid-cols-2 gap-2">
                  <input type="date" className={input} max={today()} value={saleDate} onChange={(e) => setSaleDate(e.target.value)} />
                  <input type="number" min="0" className={input} placeholder={ar ? 'إجمالي مبيعات اليوم' : 'Day total'} value={saleAmount} onChange={(e) => setSaleAmount(e.target.value)} />
                </div>
                <input className={`${input} w-full`} placeholder={ar ? 'ملاحظات (اختياري)' : 'Notes (optional)'} value={saleNotes} onChange={(e) => setSaleNotes(e.target.value)} />
                <p className="text-xs text-silver-500">{ar ? 'لو اليوم مسجل قبل كده، القيمة الجديدة تستبدل القديمة.' : 'Entering an existing day replaces its amount.'}</p>
                <button className={btn} disabled={busy || saleAmount === '' || Number(saleAmount) < 0} onClick={saveSale}><Plus className="w-4 h-4" />{ar ? 'حفظ' : 'Save'}</button>
              </div>
            )}

            <div className={`${card} p-5`}>
              <h2 className="font-bold mb-3">{ar ? 'مبيعات الشهر يوم بيوم' : 'Daily sales this month'}</h2>
              {entries.length === 0 ? (
                <p className="text-sm text-silver-500">{ar ? 'لا توجد مبيعات مسجلة.' : 'No sales recorded.'}</p>
              ) : (
                <div className="max-h-80 overflow-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="text-silver-500 text-xs"><th className="text-start py-1">{ar ? 'اليوم' : 'Date'}</th><th className="text-start">{ar ? 'المبلغ' : 'Amount'}</th><th className="text-start">{ar ? 'ملاحظات' : 'Notes'}</th></tr></thead>
                    <tbody>
                      {entries.map((e) => (
                        <tr key={e.id} className="border-t border-silver-100 dark:border-charcoal-800">
                          <td className="py-1.5">{e.sale_date}</td><td className="font-semibold">{money(e.amount)}</td><td className="text-silver-500">{e.notes || ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      <div className={`${card} p-5 space-y-4`}>
        <h2 className="font-bold flex items-center gap-2"><Award className="w-5 h-5 text-brand-600" />{ar ? `البونص الشهري — ${mon}/${year}` : `Monthly bonus — ${mon}/${year}`}</h2>
        <p className="text-xs text-silver-500">
          {ar
            ? 'الحضور: يبدأ من 100 ويقل 10 لكل إنذار و20 لكل خصم تأخير/بصمة و50 لكل غياب. التارجت: نسبة تحقيق تارجت الفرع (صفر لو مفيش تارجت). باقي البنود يقيّمها المدير من 0 إلى 100. مبلغ البونص الشهري لكل موظف يحدده المالك أو المحاسب من صفحة الرواتب.'
            : 'Attendance starts at 100, minus 10 per warning, 20 per late/punch deduction and 50 per absence. Target = branch achievement (0 if no target). Other items are scored 0–100 by the manager. Each employee’s bonus amount is set on the Payroll page.'}
        </p>

        {employeesInBreakdown.length === 0 ? (
          <p className="text-sm text-silver-500">{ar ? 'لا توجد بيانات.' : 'No data.'}</p>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-silver-500">
                  <th className="text-start py-2">{ar ? 'الموظف' : 'Employee'}</th>
                  {components.map((c) => <th key={c.id} className="text-start px-2">{c.name} <span className="text-brand-600">({Number(c.weight)}%)</span></th>)}
                  <th className="text-start px-2">{ar ? 'المستحق' : 'Earned'}</th>
                </tr>
              </thead>
              <tbody>
                {employeesInBreakdown.map((emp) => {
                  const total = emp.parts.every((p) => p.amount != null) ? emp.parts.reduce((s, p) => s + Number(p.amount), 0) : null;
                  return (
                    <tr key={emp.id} className="border-t border-silver-100 dark:border-charcoal-800 align-top">
                      <td className="py-2 font-semibold">{emp.name}{emp.bonus != null && <div className="text-xs text-silver-500 font-normal">{ar ? 'البونص' : 'Bonus'}: {money(emp.bonus)}</div>}</td>
                      {components.map((c) => {
                        const p = emp.parts.find((x) => x.component_id === c.id);
                        if (!p) return <td key={c.id} className="px-2">—</td>;
                        const key = `${emp.id}:${c.id}`;
                        return (
                          <td key={c.id} className="px-2 py-2">
                            {p.kind === 'manager' && canScore ? (
                              <div className="flex items-center gap-1">
                                <input type="number" min="0" max="100" className={`${input} w-20`} value={scoreDraft[key] ?? ''} placeholder="0-100"
                                  onChange={(e) => setScoreDraft((d) => ({ ...d, [key]: e.target.value }))} />
                                <button className="p-1.5 rounded-lg bg-brand-600 text-white disabled:opacity-50" disabled={busy} onClick={() => saveScore(emp.id, c.id)} title={ar ? 'حفظ' : 'Save'}><Save className="w-3.5 h-3.5" /></button>
                              </div>
                            ) : (
                              <span className={!p.scored ? 'text-silver-400' : ''}>{Number(p.score)}%{!p.scored && p.kind === 'manager' ? (ar ? ' (لم يُقيّم)' : ' (not scored)') : ''}</span>
                            )}
                            {p.amount != null && <div className="text-xs text-silver-500">{money(p.amount)}</div>}
                          </td>
                        );
                      })}
                      <td className="px-2 py-2 font-bold text-emerald-600">{total == null ? '—' : money(total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {canEditComponents && (
        <div className={`${card} p-5 space-y-3`}>
          <h2 className="font-bold">{ar ? 'تعديل بنود البونص ونسبها' : 'Edit bonus items and weights'}</h2>
          {draftComponents.map((c, i) => (
            <div key={c.id || `new-${i}`} className="flex flex-wrap items-center gap-2">
              <input className={`${input} flex-1 min-w-[12rem]`} value={c.name} onChange={(e) => setDraftComponents((d) => d.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <select className={input} value={c.kind} onChange={(e) => setDraftComponents((d) => d.map((x, j) => (j === i ? { ...x, kind: e.target.value as BonusKind } : x)))}>
                <option value="manager">{kindLabel('manager')}</option>
                <option value="attendance">{kindLabel('attendance')}</option>
                <option value="target">{kindLabel('target')}</option>
              </select>
              <div className="flex items-center gap-1">
                <input type="number" min="0" max="100" className={`${input} w-20`} value={c.weight} onChange={(e) => setDraftComponents((d) => d.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) } : x)))} />%
              </div>
              <button className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30" onClick={() => setDraftComponents((d) => d.filter((_, j) => j !== i))} title={ar ? 'حذف' : 'Remove'}><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <button className={input} onClick={() => setDraftComponents((d) => [...d, { name: '', kind: 'manager', weight: 0 }])}><Plus className="w-4 h-4 inline" /> {ar ? 'بند جديد' : 'New item'}</button>
            <span className={`text-sm font-semibold ${weightSum === 100 ? 'text-emerald-600' : 'text-red-600'}`}>{ar ? 'المجموع' : 'Total'}: {weightSum}%</span>
            <button className={btn} disabled={busy || weightSum !== 100 || draftComponents.some((c) => c.name.trim().length < 2)} onClick={saveComponents}><Save className="w-4 h-4" />{ar ? 'حفظ البنود' : 'Save items'}</button>
          </div>
        </div>
      )}
    </div>
  );
}
