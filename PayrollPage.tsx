import React, { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import {
  AdjustmentType,
  Employee,
  PayrollAdjustment,
  PayrollItem,
  PayrollRun,
} from './database';

export function PayrollPage() {
  const { profile, company, t, locale } = useAuth();
  const canManage = (profile?.role === 'owner' || profile?.role === 'hr') || profile?.role === 'accountant';

  const formatMoney = (value: number) =>
    new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-EG', {
      style: 'currency',
      currency: 'EGP',
      maximumFractionDigits: 2,
    }).format(Number(value || 0));

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [adjustments, setAdjustments] = useState<PayrollAdjustment[]>([]);
  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [items, setItems] = useState<PayrollItem[]>([]);

  const [adjForm, setAdjForm] = useState({
    employee_id: '',
    adjustment_type: 'bonus' as AdjustmentType,
    amount: 0,
    reason: '',
  });

  const [runForm, setRunForm] = useState({
    period_year: new Date().getFullYear(),
    period_month: new Date().getMonth() + 1,
  });

  const [itemForm, setItemForm] = useState({
    payroll_run_id: '',
    employee_id: '',
    base_salary: 0,
    total_bonuses: 0,
    total_penalties: 0,
    total_deductions: 0,
    net_salary: 0,
  });

  const loadData = async () => {
    const [{ data: emps }, { data: adjs }, { data: runRows }, { data: itemRows }] =
      await Promise.all([
        supabase.from('employees').select('*'),
        supabase.from('payroll_adjustments').select('*').order('effective_date', { ascending: false }),
        supabase.from('payroll_runs').select('*').order('period_year', { ascending: false }),
        supabase.from('payroll_items').select('*').order('created_at', { ascending: false }),
      ]);
    setEmployees((emps as Employee[]) || []);
    setAdjustments((adjs as PayrollAdjustment[]) || []);
    setRuns((runRows as PayrollRun[]) || []);
    setItems((itemRows as PayrollItem[]) || []);
  };

  useEffect(() => {
    loadData();
  }, []);

  const addAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !profile || !adjForm.employee_id) return;
    await supabase.from('payroll_adjustments').insert({
      company_id: company.id,
      employee_id: adjForm.employee_id,
      adjustment_type: adjForm.adjustment_type,
      amount: Number(adjForm.amount),
      reason: adjForm.reason.trim(),
      created_by: profile.id,
    });
    setAdjForm({ ...adjForm, amount: 0, reason: '' });
    loadData();
  };

  const createRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !profile) return;
    await supabase.from('payroll_runs').insert({
      company_id: company.id,
      period_year: Number(runForm.period_year),
      period_month: Number(runForm.period_month),
      created_by: profile.id,
    });
    loadData();
  };

  const addPayrollItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !itemForm.payroll_run_id || !itemForm.employee_id) return;
    await supabase.from('payroll_items').upsert(
      {
        company_id: company.id,
        payroll_run_id: itemForm.payroll_run_id,
        employee_id: itemForm.employee_id,
        base_salary: Number(itemForm.base_salary),
        total_bonuses: Number(itemForm.total_bonuses),
        total_penalties: Number(itemForm.total_penalties),
        total_deductions: Number(itemForm.total_deductions),
        net_salary: Number(itemForm.net_salary),
      },
      { onConflict: 'payroll_run_id,employee_id' }
    );
    loadData();
  };

  if (profile?.role === 'manager') {
    return (
      <div className="bg-white p-6 rounded-2xl border border-silver-200 dark:border-charcoal-700 text-sm text-silver-500 dark:text-silver-300">
        {locale === 'ar'
          ? 'بيانات الرواتب مقيدة لحماية خصوصية الموظفين.'
          : 'Payroll records are restricted for salary privacy.'}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {canManage && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Bonuses / Penalties / Deductions */}
          <form onSubmit={addAdjustment} className="bg-white p-4 rounded-2xl border border-silver-200 dark:border-charcoal-700 space-y-3">
            <h3 className="font-semibold text-sm text-charcoal-800 dark:text-silver-100">
              {locale === 'ar' ? 'إضافة مكافأة / جزاء / استقطاع' : 'Add Bonus / Penalty / Deduction'}
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <select
                required
                value={adjForm.employee_id}
                onChange={(e) => setAdjForm({ ...adjForm, employee_id: e.target.value })}
                className="px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
              >
                <option value="">{locale === 'ar' ? 'الموظف' : 'Employee'}</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.full_name}
                  </option>
                ))}
              </select>
              <select
                value={adjForm.adjustment_type}
                onChange={(e) =>
                  setAdjForm({ ...adjForm, adjustment_type: e.target.value as AdjustmentType })
                }
                className="px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
              >
                <option value="bonus">{t.statuses.bonus}</option>
                <option value="penalty">{t.statuses.penalty}</option>
                <option value="deduction">{t.statuses.deduction}</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={0}
                step="0.01"
                required
                placeholder={locale === 'ar' ? 'المبلغ' : 'Amount'}
                value={adjForm.amount}
                onChange={(e) => setAdjForm({ ...adjForm, amount: Number(e.target.value) })}
                className="px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
              />
              <input
                type="text"
                required
                placeholder={locale === 'ar' ? 'السبب' : 'Reason'}
                value={adjForm.reason}
                onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
                className="px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
              />
            </div>
            <button type="submit" className="px-4 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-sm font-medium">
              {t.common.save}
            </button>
          </form>

          {/* Payroll Run & Item Entry */}
          <div className="bg-white p-4 rounded-2xl border border-silver-200 dark:border-charcoal-700 space-y-4">
            <form onSubmit={createRun} className="flex flex-wrap items-end gap-2">
              <div>
                <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">
                  {locale === 'ar' ? 'السنة' : 'Year'}
                </label>
                <input
                  type="number"
                  value={runForm.period_year}
                  onChange={(e) => setRunForm({ ...runForm, period_year: Number(e.target.value) })}
                  className="w-24 px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">
                  {locale === 'ar' ? 'الشهر' : 'Month'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={runForm.period_month}
                  onChange={(e) => setRunForm({ ...runForm, period_month: Number(e.target.value) })}
                  className="w-20 px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                />
              </div>
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-slate-800 text-white text-sm">
                {locale === 'ar' ? 'إنشاء مسير رواتب' : 'Create Payroll Run'}
              </button>
            </form>

            <form onSubmit={addPayrollItem} className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <select
                required
                value={itemForm.payroll_run_id}
                onChange={(e) => setItemForm({ ...itemForm, payroll_run_id: e.target.value })}
                className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs"
              >
                <option value="">{locale === 'ar' ? 'المسير' : 'Run'}</option>
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.period_year}-{String(r.period_month).padStart(2, '0')}
                  </option>
                ))}
              </select>
              <select
                required
                value={itemForm.employee_id}
                onChange={(e) => setItemForm({ ...itemForm, employee_id: e.target.value })}
                className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs"
              >
                <option value="">{locale === 'ar' ? 'الموظف' : 'Employee'}</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.full_name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={0}
                step="0.01"
                placeholder={locale === 'ar' ? 'الأساسي' : 'Base'}
                value={itemForm.base_salary}
                onChange={(e) => setItemForm({ ...itemForm, base_salary: Number(e.target.value) })}
                className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs"
              />
              <input
                type="number"
                min={0}
                step="0.01"
                placeholder={locale === 'ar' ? 'المكافآت' : 'Bonuses'}
                value={itemForm.total_bonuses}
                onChange={(e) => setItemForm({ ...itemForm, total_bonuses: Number(e.target.value) })}
                className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs"
              />
              <input
                type="number"
                min={0}
                step="0.01"
                placeholder={locale === 'ar' ? 'الجزاءات' : 'Penalties'}
                value={itemForm.total_penalties}
                onChange={(e) => setItemForm({ ...itemForm, total_penalties: Number(e.target.value) })}
                className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs"
              />
              <input
                type="number"
                min={0}
                step="0.01"
                placeholder={locale === 'ar' ? 'الاستقطاعات' : 'Deductions'}
                value={itemForm.total_deductions}
                onChange={(e) => setItemForm({ ...itemForm, total_deductions: Number(e.target.value) })}
                className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs"
              />
              <input
                type="number"
                min={0}
                step="0.01"
                required
                placeholder={locale === 'ar' ? 'الصافي' : 'Net Salary'}
                value={itemForm.net_salary}
                onChange={(e) => setItemForm({ ...itemForm, net_salary: Number(e.target.value) })}
                className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs"
              />
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-xs font-medium">
                {t.common.save}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Payroll Items Table */}
      <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 overflow-hidden">
        <div className="p-4 border-b border-silver-200 dark:border-charcoal-700">
          <h3 className="font-bold text-charcoal-800 dark:text-silver-100">{t.nav.payroll}</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500 dark:text-silver-300">
              <tr>
                <th className="p-3 text-start">{locale === 'ar' ? 'الموظف' : 'Employee'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الأساسي' : 'Base'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'المكافآت' : 'Bonuses'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الجزاءات' : 'Penalties'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الاستقطاعات' : 'Deductions'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الصافي' : 'Net'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-400">
                    {t.common.noData}
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id}>
                    <td className="p-3 font-medium">
                      {employees.find((e) => e.id === item.employee_id)?.full_name || '—'}
                    </td>
                    <td className="p-3">{formatMoney(item.base_salary)}</td>
                    <td className="p-3 text-emerald-700">{formatMoney(item.total_bonuses)}</td>
                    <td className="p-3 text-rose-700">{formatMoney(item.total_penalties)}</td>
                    <td className="p-3 text-amber-700">{formatMoney(item.total_deductions)}</td>
                    <td className="p-3 font-bold">{formatMoney(item.net_salary)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Adjustments History */}
      <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 overflow-hidden">
        <div className="p-4 border-b border-silver-200 dark:border-charcoal-700">
          <h3 className="font-bold text-charcoal-800 dark:text-silver-100">
            {locale === 'ar' ? 'سجل المكافآت والجزاءات' : 'Adjustments Log'}
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500 dark:text-silver-300">
              <tr>
                <th className="p-3 text-start">{locale === 'ar' ? 'الموظف' : 'Employee'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'النوع' : 'Type'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'المبلغ' : 'Amount'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'السبب' : 'Reason'}</th>
                <th className="p-3 text-start">{t.common.date}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {adjustments.map((adj) => (
                <tr key={adj.id}>
                  <td className="p-3 font-medium">
                    {employees.find((e) => e.id === adj.employee_id)?.full_name || '—'}
                  </td>
                  <td className="p-3">{t.statuses[adj.adjustment_type]}</td>
                  <td className="p-3">{formatMoney(adj.amount)}</td>
                  <td className="p-3">{adj.reason}</td>
                  <td className="p-3">{adj.effective_date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
