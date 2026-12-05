import React, { useEffect, useState } from 'react';
import { Copy, Link2, MessageCircle, Plus, Send } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { DevicesPanel } from './DevicesPanel';
import { Branch, Department, Employee, Shift } from './database';
import { Avatar, EmptyState } from './src/components/Feedback';
import { useNavFocus } from './src/utils/navFocus';
import { BranchDetails } from './src/components/BranchDetails';
import { PageKey } from './src/config/rbac';
import { toast } from './src/components/Toast';

/** Turns database errors (plan limits, duplicate codes) into a message the company owner understands. */
const friendlyError = (msg: string, ar: boolean) => {
  const lim = msg.match(/(Branch|Employee) limit \((\d+)\)/);
  if (lim) {
    const what = lim[1] === 'Branch' ? (ar ? 'الفروع' : 'branches') : ar ? 'الموظفين' : 'employees';
    return ar
      ? `وصلت للحد الأقصى من ${what} في باقتك الحالية (${lim[2]}). اطلب ترقية الباقة من صفحة الاشتراك.`
      : `You reached your plan's limit of ${lim[2]} ${what}. Upgrade from the Subscription page.`;
  }
  if (/duplicate key|unique/i.test(msg)) return ar ? 'الكود ده مستخدم قبل كده، اختار كود تاني.' : 'This code is already used, choose another.';
  return msg;
};

type InvitationRow = { id: string; email: string; employee_id: string | null; accepted_at: string | null; role: string };
type InviteResult = {
  name: string;
  status: string;
  link?: string;
  email?: string;
  emailSent?: boolean;
  message?: string;
};

export function EmployeesPage({ onNavigate }: { onNavigate?: (page: PageKey) => void } = {}) {
  const navFocus = useNavFocus();
  const [openBranch, setOpenBranch] = useState<Branch | null>(null);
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
    role: 'employee',
    branch_id: '',
    base_salary: '',
  });
  const [invitations, setInvitations] = useState<InvitationRow[]>([]);
  const [inviteResult, setInviteResult] = useState<InviteResult | null>(null);
  const [sendingInviteFor, setSendingInviteFor] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [savingEmployee, setSavingEmployee] = useState(false);
  const [uploadingLogoFor, setUploadingLogoFor] = useState<string | null>(null);
  const [branchLogoMessage, setBranchLogoMessage] = useState<string | null>(null);

  const uploadBranchLogo = async (b: Branch, file: File) => {
    setBranchLogoMessage(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setBranchLogoMessage(locale === 'ar' ? 'الملف لازم يكون صورة PNG/JPG/WEBP أقل من 2 ميجا.' : 'Use a PNG/JPG/WEBP image under 2 MB.');
      return;
    }
    setUploadingLogoFor(b.id);
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${b.company_id}/branches/${b.id}-${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('company-logos').upload(path, file, { contentType: file.type, upsert: false });
    if (upErr) {
      setUploadingLogoFor(null);
      setBranchLogoMessage(upErr.message);
      return;
    }
    const { error } = await supabase.from('branches').update({ logo_path: path }).eq('id', b.id);
    setUploadingLogoFor(null);
    if (error) {
      setBranchLogoMessage(error.message);
      return;
    }
    if (b.logo_path) await supabase.storage.from('company-logos').remove([b.logo_path]);
    setBranchLogoMessage(locale === 'ar' ? `تم حفظ لوجو ${b.name}. يظهر لموظفي الفرع عند الدخول التالي.` : `Logo saved for ${b.name}.`);
    loadData();
  };

  const removeBranchLogo = async (b: Branch) => {
    const old = b.logo_path;
    const { error } = await supabase.from('branches').update({ logo_path: null }).eq('id', b.id);
    if (error) return setBranchLogoMessage(error.message);
    if (old) await supabase.storage.from('company-logos').remove([old]);
    setBranchLogoMessage(locale === 'ar' ? 'تمت إزالة لوجو الفرع.' : 'Branch logo removed.');
    loadData();
  };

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
    if (profile?.role === 'hr') {
      const { data: invs } = await supabase
        .from('company_invitations')
        .select('id, email, employee_id, accepted_at, role')
        .order('created_at', { ascending: false });
      setInvitations((invs as InvitationRow[]) || []);
    }
  };

  const sendInvite = async (employeeId: string, name: string) => {
    setSendingInviteFor(employeeId);
    setCopied(false);
    const appUrl = `${import.meta.env.BASE_URL}`;
    const { data, error } = await supabase.functions.invoke('send-invite', {
      body: { employee_id: employeeId, app_url: appUrl },
    });
    setSendingInviteFor(null);
    if (error) {
      let detail = error.message;
      try {
        const body = await (error as { context?: Response }).context?.json();
        if (body?.error) detail = body.error;
      } catch {
        // ignore
      }
      setInviteResult({ name, status: 'error', message: detail });
      return;
    }
    const res = data as { status: string; activation_link?: string; email?: string; email_sent?: boolean; message?: string };
    setInviteResult({
      name,
      status: res.status,
      link: res.activation_link,
      email: res.email,
      emailSent: res.email_sent,
      message: res.message,
    });
  };

  useEffect(() => {
    loadData();
  }, []);

  const addBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !branchForm.name.trim() || !branchForm.code.trim()) return;
    const ar = locale === 'ar';
    const { error } = await supabase.from('branches').insert({
      company_id: company.id,
      name: branchForm.name.trim(),
      code: branchForm.code.trim().toUpperCase(),
      address: branchForm.address.trim() || null,
    });
    if (error) return toast((ar ? 'الفرع ما اتضافش: ' : 'Branch not added: ') + friendlyError(error.message, ar), 'error');
    toast(ar ? 'تم إضافة الفرع ✔' : 'Branch added ✔');
    setBranchForm({ name: '', code: '', address: '', require_geofence: false });
    loadData();
  };

  const addDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !deptName.trim()) return;
    const { error } = await supabase.from('departments').insert({ company_id: company.id, name: deptName.trim() });
    if (error) return toast(friendlyError(error.message, locale === 'ar'), 'error');
    setDeptName('');
    loadData();
  };

  const addShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !shiftForm.name.trim()) return;
    const { error } = await supabase.from('shifts').insert({
      company_id: company.id,
      name: shiftForm.name.trim(),
      start_time: shiftForm.start_time,
      end_time: shiftForm.end_time,
      grace_minutes: Number(shiftForm.grace_minutes),
    });
    if (error) return toast(friendlyError(error.message, locale === 'ar'), 'error');
    setShiftForm({ name: '', start_time: '09:00', end_time: '17:00', grace_minutes: 15 });
    loadData();
  };

  const addEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company) return;
    setSavingEmployee(true);
    setFormMessage(null);
    const { data: newEmployeeId, error } = await supabase.rpc('create_employee_with_invitation', {
      p_employee_code: empForm.employee_code.trim(),
      p_full_name: empForm.full_name.trim(),
      p_job_title: empForm.job_title.trim(),
      p_email: empForm.email.trim().toLowerCase(),
      p_phone: empForm.phone.trim() || null,
      p_department_id: empForm.department_id || null,
      p_shift_id: empForm.shift_id || null,
      p_role: empForm.role,
      p_branch_id: empForm.branch_id || null,
    });
    if (error) {
      setSavingEmployee(false);
      setFormMessage((locale === 'ar' ? 'تعذر إضافة الموظف: ' : 'Could not add employee: ') + friendlyError(error.message, locale === 'ar'));
      return;
    }
    if (newEmployeeId && empForm.base_salary !== '') {
      const { error: salaryError } = await supabase.rpc('set_employee_salary', {
        p_employee: newEmployeeId as string,
        p_base_salary: Number(empForm.base_salary),
      });
      if (salaryError) {
        setSavingEmployee(false);
        setFormMessage(
          (locale === 'ar'
            ? 'تمت إضافة الموظف لكن تعذر حفظ الراتب — أضفه من صفحة الرواتب: '
            : 'Employee added but the salary could not be saved — set it from the Payroll page: ') + salaryError.message
        );
        await loadData();
        return;
      }
    }
    setSavingEmployee(false);
    const newName = empForm.full_name.trim();
    setEmpForm({
      employee_code: '',
      full_name: '',
      job_title: '',
      email: '',
      phone: '',
      department_id: '',
      shift_id: '',
      role: 'employee',
      branch_id: '',
      base_salary: '',
    });
    setFormMessage(
      locale === 'ar'
        ? 'تمت إضافة الموظف وإنشاء حسابه. جارٍ تجهيز رابط التفعيل...'
        : 'Employee added and account created. Preparing activation link...'
    );
    await loadData();
    if (newEmployeeId) await sendInvite(newEmployeeId as string, newName);
    setFormMessage(null);
  };

  // Arriving from the home screen: open the branch, or jump to the "add branch" form.
  useEffect(() => {
    if (!navFocus?.branchId) return;
    if (navFocus.branchId === 'new') {
      window.setTimeout(() => document.getElementById('branches-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 200);
      return;
    }
    const b = branches.find((x) => x.id === navFocus.branchId);
    if (b) setOpenBranch(b);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branches]);

  const filtered = employees.filter(
    (emp) =>
      emp.full_name.toLowerCase().includes(search.toLowerCase()) ||
      emp.employee_code.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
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
                {profile?.role === 'hr' && <th className="p-3 text-start">{locale === 'ar' ? 'الحساب' : 'Account'}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <EmptyState title={locale === 'ar' ? 'لسه مفيش موظفين' : 'No employees yet'} hint={locale === 'ar' ? 'أضف أول موظف من نموذج "إضافة موظف" تحت.' : 'Add your first employee with the form below.'} />
                  </td>
                </tr>
              ) : (
                filtered.map((emp) => (
                  <tr key={emp.id} className="hover:bg-silver-50 dark:hover:bg-charcoal-800">
                    <td className="p-3 font-mono text-xs">{emp.employee_code}</td>
                    <td className="p-3 font-medium text-charcoal-900 dark:text-white"><span className="flex items-center gap-2.5"><Avatar name={emp.full_name} />{emp.full_name}</span></td>
                    <td className="p-3 text-silver-500 dark:text-silver-300">{emp.job_title}</td>
                    <td className="p-3 text-silver-500 dark:text-silver-300">
                      {departments.find((d) => d.id === emp.department_id)?.name || '—'}
                    </td>
                    <td className="p-3 text-silver-500 dark:text-silver-300">
                      {shifts.find((s) => s.id === emp.shift_id)?.name || '—'}
                    </td>
                    {profile?.role === 'hr' && (
                      <td className="p-3 text-xs">
                        {emp.profile_id ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 font-semibold">
                            {locale === 'ar' ? 'مفعّل' : 'Active'}
                          </span>
                        ) : invitations.some((i) => i.employee_id === emp.id) ? (
                          <button
                            type="button"
                            disabled={sendingInviteFor === emp.id}
                            onClick={() => sendInvite(emp.id, emp.full_name)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-amber-300 text-amber-700 dark:text-amber-300 font-semibold disabled:opacity-50"
                          >
                            <Send className="w-3.5 h-3.5" />
                            {sendingInviteFor === emp.id
                              ? t.common.loading
                              : locale === 'ar'
                              ? 'رابط التفعيل'
                              : 'Activation link'}
                          </button>
                        ) : (
                          <span className="text-silver-400">{locale === 'ar' ? 'بدون حساب' : 'No account'}</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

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
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={empForm.role}
                  onChange={(e) => setEmpForm({ ...empForm, role: e.target.value })}
                  className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                  title={locale === 'ar' ? 'صلاحية الحساب' : 'Account role'}
                >
                  <option value="employee">{locale === 'ar' ? 'صلاحية: موظف' : 'Role: Employee'}</option>
                  <option value="manager">{locale === 'ar' ? 'صلاحية: مدير' : 'Role: Manager'}</option>
                  <option value="accountant">{locale === 'ar' ? 'صلاحية: محاسب' : 'Role: Accountant'}</option>
                  <option value="cashier">{locale === 'ar' ? 'صلاحية: كاشير' : 'Role: Cashier'}</option>
                </select>
                <select
                  value={empForm.branch_id}
                  onChange={(e) => setEmpForm({ ...empForm, branch_id: e.target.value })}
                  className="px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                >
                  <option value="">{locale === 'ar' ? 'الفرع' : 'Branch'}</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  placeholder={locale === 'ar' ? 'الراتب الأساسي الشهري (ج.م)' : 'Monthly base salary (EGP)'}
                  value={empForm.base_salary}
                  onChange={(e) => setEmpForm({ ...empForm, base_salary: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
                />
                <p className="text-[11px] text-silver-500 mt-1">
                  {locale === 'ar'
                    ? 'يُحسب أجر اليوم = الراتب ÷ أيام العمل في الشهر حسب الجدول، وتُحتسب الساعات من بداية الشيفت.'
                    : 'Daily rate = salary ÷ scheduled working days; hours count from the shift start.'}
                </p>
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

          {inviteResult && (
            <div
              className={`p-4 rounded-2xl border space-y-2 ${
                inviteResult.status === 'error'
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
                  : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <h4 className="font-bold text-sm flex items-center gap-1.5">
                  <Link2 className="w-4 h-4" />
                  {inviteResult.status === 'link_created'
                    ? locale === 'ar'
                      ? `تم إنشاء حساب ${inviteResult.name} — أرسل له رابط التفعيل`
                      : `Account created for ${inviteResult.name} — send the activation link`
                    : inviteResult.status === 'error'
                    ? locale === 'ar'
                      ? 'تعذر تجهيز رابط التفعيل'
                      : 'Could not prepare the activation link'
                    : inviteResult.name}
                </h4>
                <button type="button" onClick={() => setInviteResult(null)} className="text-xs text-silver-500">
                  ✕
                </button>
              </div>
              {inviteResult.message && <p className="text-xs">{inviteResult.message}</p>}
              {inviteResult.link && (
                <>
                  <p className="text-xs text-silver-600 dark:text-silver-300">
                    {inviteResult.emailSent
                      ? locale === 'ar'
                        ? `تم إرسال الرابط إلى ${inviteResult.email}. يمكنك أيضًا مشاركته مباشرة:`
                        : `Link emailed to ${inviteResult.email}. You can also share it directly:`
                      : locale === 'ar'
                      ? 'شارك هذا الرابط مع الموظف (واتساب أو أي وسيلة). عند فتحه يختار كلمة المرور ويدخل مباشرة إلى حسابه. الرابط صالح لمرة واحدة ولمدة محدودة.'
                      : 'Share this link with the employee. Opening it lets them set a password and sign in. One-time use, limited validity.'}
                  </p>
                  <input
                    readOnly
                    value={inviteResult.link}
                    dir="ltr"
                    onFocus={(e) => e.target.select()}
                    className="w-full px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-[11px] font-mono"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(inviteResult.link || '');
                        setCopied(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-xs font-bold"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copied ? (locale === 'ar' ? 'تم النسخ' : 'Copied') : locale === 'ar' ? 'نسخ الرابط' : 'Copy link'}
                    </button>
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(
                        (locale === 'ar' ? 'رابط تفعيل حسابك على SPACE HR: ' : 'Your SPACE HR activation link: ') + inviteResult.link
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      {locale === 'ar' ? 'إرسال واتساب' : 'WhatsApp'}
                    </a>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
      {isHr && (
        <div id="branches-section" className="scroll-mt-20 bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-5 space-y-4">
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
          <p className="text-xs text-silver-500">
            {locale === 'ar'
              ? 'لوجو الفرع يظهر للموظفين اللي شغالين في الفرع ده بدل لوجو الشركة (PNG أو JPG أو WEBP، أقل من 2 ميجا).'
              : 'A branch logo replaces the company logo for staff of that branch (PNG, JPG or WEBP, under 2 MB).'}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {branches.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-silver-100 dark:bg-charcoal-800 text-xs font-semibold">
                <button type="button" onClick={() => setOpenBranch(b)} className="text-start hover:text-gold-600 dark:hover:text-gold-400 hover:underline" title={locale === 'ar' ? 'فتح الفرع' : 'Open branch'}>
                  {b.name} ({b.code}) {b.require_geofence ? '📍' : ''}
                  {b.logo_path && <span className="ms-1 text-emerald-600">{locale === 'ar' ? '• له لوجو' : '• has logo'}</span>}
                </button>
                <span className="flex items-center gap-1">
                  <label className={`cursor-pointer px-2 py-1 rounded-lg bg-white dark:bg-charcoal-700 border border-silver-300 dark:border-charcoal-600 ${uploadingLogoFor === b.id ? 'opacity-50 pointer-events-none' : ''}`}>
                    {uploadingLogoFor === b.id ? '...' : locale === 'ar' ? 'رفع لوجو' : 'Upload logo'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) uploadBranchLogo(b, f);
                      }}
                    />
                  </label>
                  {b.logo_path && (
                    <button type="button" onClick={() => removeBranchLogo(b)} className="px-2 py-1 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30">
                      {locale === 'ar' ? 'إزالة' : 'Remove'}
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
          {branchLogoMessage && <p className="text-xs text-brand-600">{branchLogoMessage}</p>}
        </div>
      )}
      {(profile?.role === 'hr' || profile?.role === 'manager') && <DevicesPanel />}
      {openBranch && (
        <BranchDetails branch={openBranch} onClose={() => setOpenBranch(null)} onChanged={loadData} onNavigate={onNavigate} />
      )}
    </div>
  );
}
