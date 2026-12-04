import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { Branch, Department, Employee, Shift } from './database';

export function EmployeesPage() {
  const { profile, company, t, locale } = useAuth();
  const isHr = profile?.role === 'owner' || profile?.role === 'hr';

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchForm, setBranchForm] = useState({ name: '', code: '', address: '', require_geofence: false });
  const [search, setSearch] = useState('');

  // Forms
  const [deptName, setDeptName] = useState('');
  const [shiftForm, setShiftForm] = useState({
    name: '',
    start_time: '09:00',
    end_time: '17:00',
    grace_minutes: 15,
  });
  const [empForm, setEmpForm] = useState({
    employee_code: '',
    full_name: '',
    job_title: '',
    email: '',
    phone: '',
    department_id: '',
    shift_id: '',
  });
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [savingEmployee, setSavingEmployee] = useState(false);

  const loadData = async () => {
    const [{ data: emps }, { data: depts }, { data: shs }, { data: brs }] = await Promise.all([
      supabase.from('employees').select('*').order('created_at', { ascending: false }),
      supabase.from('departments').select('*').order('name'),
      supabase.from('shifts').select('*').order('name'),
      supabase.from('branches').select('*').order('name'),
    ]);
    setEmployees((emps as Employee[]) || []);
    setDepartments((depts as Department[]) || []);
    setShifts((shs as Shift[]) || []);
    setBranches((brs as Branch[]) || []);
  };

  useEffect(() => {
    loadData();
  }, []);

  const addBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !branchForm.name.trim() || !branchForm.code.trim()) return;
    await supabase.from('branches').insert({
      company_id: company.id,
      name: branchForm.name.trim(),
      code: branchForm.code.trim().toUpperCase(),
      address: branchForm.address.trim() || null,
      require_geofence: branchForm.require_geofence,
    });
    setBranchForm({ name: '', code: '', address: '', require_geofence: false });
    loadData();
  };

  const addDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !deptName.trim()) return;
    await supabase.from('departments').insert({ company_id: company.id, name: deptName.trim() });
    setDeptName('');
    loadData();
  };

  const addShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !shiftForm.name.trim()) return;
    await supabase.from('shifts').insert({
      company_id: company.id,
      name: shiftForm.name.trim(),
      start_time: shiftForm.start_time,
      end_time: shiftForm.end_time,
      grace_minutes: Number(shiftForm.grace_minutes),
    });
    setShiftForm({ name: '', start_time: '09:00', end_time: '17:00', grace_minutes: 15 });
    loadData();
  };

  const addEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company) return;
    setSavingEmployee(true);
    setFormMessage(null);
    const { error } = await supabase.rpc('create_employee_with_invitation', {
      p_employee_code: empForm.employee_code.trim(),
      p_full_name: empForm.full_name.trim(),
      p_job_title: empForm.job_title.trim(),
      p_email: empForm.email.trim().toLowerCase(),
      p_phone: empForm.phone.trim() || null,
      p_department_id: empForm.department_id || null,
      p_shift_id: empForm.shift_id || null,
    });
    setSavingEmployee(false);
    if (error) {
      setFormMessage((locale === 'ar' ? 'تعذر إضافة الموظف: ' : 'Could not add employee: ') + error.message);
      return;
    }
    setEmpForm({
      employee_code: '',
      full_name: '',
      job_title: '',
      email: '',
      phone: '',
      department_id: '',
      shift_id: '',
    });
    setFormMessage(
      locale === 'ar'
        ? 'تمت إضافة الموظف وتجهيز دعوة حسابه. يفتح الموظف رابط النظام ويختار «إنشاء حساب» بنفس البريد المسجل.'
        : 'Employee added and account invitation prepared. The employee can open the app and choose Sign up using this email.'
    );
    await loadData();
  };

  const filtered = employees.filter(
    (emp) =>
      emp.full_name.toLowerCase().includes(search.toLowerCase()) ||
      emp.employee_code.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {isHr && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Add Department */}
            <form onSubmit={addDepartment} className="bg-white p-4 rounded-2xl border border-silver-200 dark:border-charcoal-700 space-y-3">
              <h3 className="font-semibold text-sm text-charcoal-800 dark:text-silver-100">
                {locale === 'ar' ? 'إضافة قسم' : 'Add Department'}
              </h3>
              <input
                type="text"
                required
                placeholder={locale === 'ar' ? 'اسم القسم' : 'Department name'}
                value={deptName}
                onChange={(e) => setDeptName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-sm font-medium"
              >
                <Plus className="w-4 h-4" /> {t.common.add}
              </button>
            </form>

            {/* Add Shift */}
            <form onSubmit={addShift} className="bg-white p-4 rounded-2xl border border-silver-200 dark:border-charcoal-700 space-y-3">
              <h3 className="font-semibold text-sm text-charcoal-800 dark:text-silver-100">
                {locale === 'ar' ? 'إضافة وردية عمل' : 'Add Work Shift'}
              </h3>
              <input
                type="text"
                required
                placeholder={locale === 'ar' ? 'اسم الوردية' : 'Shift name'}
                value={shiftForm.name}
                onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="time"
                  required
                  value={shiftForm.start_time}
                  onChange={(e) => setShiftForm({ ...shiftForm, start_time: e.target.value })}
                  className="px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs"
                />
                <input
                  type="time"
                  required
                  value={shiftForm.end_time}
                  onChange={(e) => setShiftForm({ ...shiftForm, end_time: e.target.value })}
                  className="px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs"
                />
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={shiftForm.grace_minutes}
                  onChange={(e) => setShiftForm({ ...shiftForm, grace_minutes: Number(e.target.value) })}
                  placeholder={locale === 'ar' ? 'سماح (د)' : 'Grace (m)'}
                  className="px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-sm font-medium"
              >
                <Plus className="w-4 h-4" /> {t.common.add}
              </button>
            </form>

            {/* Add Employee */}
            <form onSubmit={addEmployee} className="bg-white p-4 rounded-2xl border border-silver-200 dark:border-charcoal-700 space-y-2.5">
              <h3 className="font-semibold text-sm text-charcoal-800 dark:text-silver-100">
                {locale === 'ar' ? 'إضافة موظف' : 'Add Employee'}
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder={locale === 'ar' ? 'كود الموظف (اختياري)' : 'Code (optional)'}
                  value={empForm.employee_code}
                  onChange={(e) => setEmpForm({ ...empForm, employee_code: e.target.value })}
                  className="px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder={locale === 'ar' ? 'الاسم الكامل' : 'Full Name'}
                  value={empForm.full_name}
                  onChange={(e) => setEmpForm({ ...empForm, full_name: e.target.value })}
                  className="px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="email"
                  required
                  placeholder={locale === 'ar' ? 'البريد الإلكتروني للموظف' : 'Employee email'}
                  value={empForm.email}
                  onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })}
                  className="px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                />
                <input
                  type="text"
                  placeholder={locale === 'ar' ? 'المسمى الوظيفي (اختياري)' : 'Job title (optional)'}
                  value={empForm.job_title}
                  onChange={(e) => setEmpForm({ ...empForm, job_title: e.target.value })}
                  className="px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                />
                <input
                  type="text"
                  placeholder={locale === 'ar' ? 'الهاتف' : 'Phone'}
                  value={empForm.phone}
                  onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })}
                  className="px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={empForm.department_id}
                  onChange={(e) => setEmpForm({ ...empForm, department_id: e.target.value })}
                  className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                >
                  <option value="">{locale === 'ar' ? 'القسم' : 'Department'}</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <select
                  value={empForm.shift_id}
                  onChange={(e) => setEmpForm({ ...empForm, shift_id: e.target.value })}
                  className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                >
                  <option value="">{locale === 'ar' ? 'الوردية' : 'Shift'}</option>
                  {shifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                disabled={savingEmployee}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-sm font-medium disabled:opacity-50"
              >
                <Plus className="w-4 h-4" /> {savingEmployee ? t.common.loading : (locale === 'ar' ? 'إضافة الموظف وتجهيز حسابه' : 'Add employee')}
              </button>
              {formMessage && <p role="status" className="text-xs text-gold-600 dark:text-gold-400">{formMessage}</p>}
            </form>
          </div>
        </>
      )}

      {/* Employee Directory */}
      <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 overflow-hidden">
        <div className="p-4 border-b border-silver-200 dark:border-charcoal-700 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-bold text-charcoal-800 dark:text-silver-100">
            {locale === 'ar' ? 'دليل الموظفين' : 'Employee Directory'}
          </h3>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.common.search}
            className="px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm w-full sm:w-64"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500 dark:text-silver-300">
              <tr>
                <th className="p-3 text-start">{locale === 'ar' ? 'الكود' : 'Code'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الاسم' : 'Name'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الوظيفة' : 'Job Title'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'القسم' : 'Department'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الوردية' : 'Shift'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-slate-400">
                    {t.common.noData}
                  </td>
                </tr>
              ) : (
                filtered.map((emp) => (
                  <tr key={emp.id} className="hover:bg-silver-50 dark:bg-charcoal-800">
                    <td className="p-3 font-mono text-xs">{emp.employee_code}</td>
                    <td className="p-3 font-medium text-charcoal-900 dark:text-white">{emp.full_name}</td>
                    <td className="p-3 text-silver-500 dark:text-silver-300">{emp.job_title}</td>
                    <td className="p-3 text-silver-500 dark:text-silver-300">
                      {departments.find((d) => d.id === emp.department_id)?.name || '—'}
                    </td>
                    <td className="p-3 text-silver-500 dark:text-silver-300">
                      {shifts.find((s) => s.id === emp.shift_id)?.name || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      {isHr && (
        <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-5 space-y-4">
          <h3 className="font-bold text-sm">{locale === 'ar' ? 'الفروع والنطاق الجغرافي' : 'Branches & Geofencing'}</h3>
          <form onSubmit={addBranch} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              required
              placeholder={locale === 'ar' ? 'اسم الفرع' : 'Branch Name'}
              value={branchForm.name}
              onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })}
              className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
            />
            <input
              required
              placeholder={locale === 'ar' ? 'كود الفرع' : 'Branch Code'}
              value={branchForm.code}
              onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value })}
              className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
            />
            <input
              placeholder={locale === 'ar' ? 'العنوان' : 'Address'}
              value={branchForm.address}
              onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })}
              className="px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
            />
            <button type="submit" className="px-4 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-sm font-bold">
              {locale === 'ar' ? 'إضافة فرع' : 'Add Branch'}
            </button>
          </form>
          <div className="flex flex-wrap gap-2">
            {branches.map((b) => (
              <span key={b.id} className="px-3 py-1.5 rounded-xl bg-silver-100 dark:bg-charcoal-800 text-xs font-semibold">
                {b.name} ({b.code}) {b.require_geofence ? '📍' : ''}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}