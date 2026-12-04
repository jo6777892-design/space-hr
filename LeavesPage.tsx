import React, { useEffect, useState } from 'react';
import { Check, FileText, Upload, X } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { AdvancesPanel } from './AdvancesPanel';
import { Company, Employee, LeaveRequest, RequestStatus } from './database';

const MAX_CERTIFICATE_SIZE = 5 * 1024 * 1024;
const ALLOWED_CERTIFICATE_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

export function LeavesPage() {
  const { profile, company, employee, t, locale } = useAuth();
  const canReview = (profile?.role === 'owner' || profile?.role === 'hr') || profile?.role === 'manager';
  const isHr = profile?.role === 'owner' || profile?.role === 'hr';

  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [form, setForm] = useState({
    leave_type: '',
    start_date: '',
    end_date: '',
    days_count: 1,
    reason: '',
  });
  const [certificate, setCertificate] = useState<File | null>(null);
  const [hrEmail, setHrEmail] = useState((company as Company | null)?.hr_notification_email || '');
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isSickLeave = /مرض|sick/i.test(form.leave_type);

  const loadData = async () => {
    const [{ data: reqs }, { data: emps }] = await Promise.all([
      supabase.from('leave_requests').select('*').order('created_at', { ascending: false }),
      supabase.from('employees').select('*'),
    ]);
    setRequests((reqs as LeaveRequest[]) || []);
    setEmployees((emps as Employee[]) || []);
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    setHrEmail((company as Company | null)?.hr_notification_email || '');
  }, [company?.id]);

  const saveHrEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !isHr) return;
    setSaving(true);
    setMessage(null);
    const { error } = await supabase
      .from('companies')
      .update({ hr_notification_email: hrEmail.trim().toLowerCase() || null })
      .eq('id', company.id);
    setSaving(false);
    setMessage(error
      ? (locale === 'ar' ? 'تعذر حفظ البريد: ' : 'Could not save email: ') + error.message
      : (locale === 'ar' ? 'تم حفظ بريد إشعارات الموارد البشرية.' : 'HR notification email saved.'));
  };

  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !employee) return;
    setSaving(true);
    setMessage(null);

    if (isSickLeave && !certificate) {
      setMessage(locale === 'ar' ? 'ارفق الشهادة الطبية لطلب الإجازة المرضية.' : 'Attach a medical certificate for sick leave.');
      setSaving(false);
      return;
    }
    if (certificate && (!ALLOWED_CERTIFICATE_TYPES.includes(certificate.type) || certificate.size > MAX_CERTIFICATE_SIZE)) {
      setMessage(locale === 'ar' ? 'الملف يجب أن يكون PDF أو JPG أو PNG وبحد أقصى 5 ميجابايت.' : 'File must be PDF, JPG or PNG and no larger than 5 MB.');
      setSaving(false);
      return;
    }

    let certificatePath: string | null = null;
    if (certificate) {
      const extension = certificate.name.split('.').pop()?.toLowerCase() || 'pdf';
      certificatePath = `${company.id}/${employee.id}/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage
        .from('medical-certificates')
        .upload(certificatePath, certificate, { contentType: certificate.type, upsert: false });
      if (uploadError) {
        setMessage((locale === 'ar' ? 'تعذر رفع الشهادة: ' : 'Certificate upload failed: ') + uploadError.message);
        setSaving(false);
        return;
      }
    }

    const { data: created, error } = await supabase.from('leave_requests').insert({
      company_id: company.id,
      employee_id: employee.id,
      leave_type: form.leave_type.trim(),
      start_date: form.start_date,
      end_date: form.end_date,
      days_count: Number(form.days_count),
      reason: form.reason.trim() || null,
      medical_certificate_path: certificatePath,
    }).select('id').single();

    if (error) {
      if (certificatePath) await supabase.storage.from('medical-certificates').remove([certificatePath]);
      setMessage((locale === 'ar' ? 'تعذر تقديم الطلب: ' : 'Could not submit request: ') + error.message);
      setSaving(false);
      return;
    }

    const { data: notifyData, error: notifyError } = await supabase.functions.invoke('send-leave-email', {
      body: { request_id: created.id, event: 'submitted' },
    });
    setForm({ leave_type: '', start_date: '', end_date: '', days_count: 1, reason: '' });
    setCertificate(null);
    const fileInput = document.getElementById('medical-certificate') as HTMLInputElement | null;
    if (fileInput) fileInput.value = '';
    const notificationFailed = Boolean(notifyError) || notifyData?.email_sent === false;
    setMessage(!notificationFailed
      ? (locale === 'ar' ? 'تم تقديم طلب الإجازة وإرسال الإشعار بنجاح.' : 'Leave request submitted and notification sent.')
      : notifyData?.notification_saved
        ? (locale === 'ar' ? 'تم تقديم الطلب وحفظ الشهادة، ووصل الإشعار داخل النظام. تعذر إرسال البريد الإلكتروني.' : 'Request and certificate saved. In-app notification was delivered, but email could not be sent.')
        : (locale === 'ar' ? 'تم تقديم الطلب وحفظ الشهادة، لكن تعذر إرسال إشعار الموارد البشرية. الطلب ظاهر الآن في قائمة الإجازات.' : 'Request and certificate saved, but the HR notification could not be sent. The request is visible in the leave list.'));
    setSaving(false);
    await loadData();
  };

  const reviewRequest = async (id: string, status: RequestStatus) => {
    if (!profile) return;
    setSaving(true);
    const { error } = await supabase
      .from('leave_requests')
      .update({ status, reviewed_by: profile.id, reviewed_at: new Date().toISOString() })
      .eq('id', id);
    if (error) {
      setMessage((locale === 'ar' ? 'تعذر تحديث الطلب: ' : 'Could not update request: ') + error.message);
      setSaving(false);
      return;
    }
    const { data: notifyData, error: notifyError } = await supabase.functions.invoke('send-leave-email', {
      body: { request_id: id, event: 'reviewed' },
    });
    const notificationFailed = Boolean(notifyError) || notifyData?.email_sent === false;
    setMessage(!notificationFailed
      ? (locale === 'ar' ? 'تم تحديث حالة الطلب وإرسال الإشعار.' : 'Request status updated and notification sent.')
      : notifyData?.notification_saved
        ? (locale === 'ar' ? 'تم تحديث حالة الطلب ووصل الإشعار داخل النظام، لكن تعذر إرسال البريد.' : 'Request updated and in-app notification delivered, but email could not be sent.')
        : (locale === 'ar' ? 'تم تحديث حالة الطلب، لكن تعذر إرسال الإشعار. راجع قائمة الإشعارات.' : 'Request updated, but notification could not be sent. Check the notifications list.'));
    setSaving(false);
    await loadData();
  };

  const openCertificate = async (path: string) => {
    const { data, error } = await supabase.storage
      .from('medical-certificates')
      .createSignedUrl(path, 60);
    if (error || !data?.signedUrl) {
      setMessage(locale === 'ar' ? 'تعذر فتح الشهادة الطبية.' : 'Could not open medical certificate.');
      return;
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="space-y-6">
      <AdvancesPanel />
      {isHr && (
        <form onSubmit={saveHrEmail} className="bg-white p-4 rounded-2xl border border-silver-200 dark:border-charcoal-700 space-y-3">
          <div>
            <h3 className="font-bold text-charcoal-800 dark:text-silver-100 text-sm">{locale === 'ar' ? 'بريد إشعارات الموارد البشرية' : 'HR Notification Email'}</h3>
            <p className="text-xs text-silver-500 dark:text-silver-400 mt-1">{locale === 'ar' ? 'سيصل إليه إشعار عند تقديم طلب إجازة.' : 'Leave request notifications will be sent to this address.'}</p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              required
              value={hrEmail}
              onChange={(e) => setHrEmail(e.target.value)}
              placeholder="hr@company.com"
              className="flex-1 px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
            />
            <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg bg-slate-800 text-white text-sm font-medium disabled:opacity-50">
              {locale === 'ar' ? 'حفظ البريد' : 'Save Email'}
            </button>
          </div>
        </form>
      )}

      {employee && (
        <form
          onSubmit={submitRequest}
          className="bg-white p-4 rounded-2xl border border-silver-200 dark:border-charcoal-700 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
        >
          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{locale === 'ar' ? 'نوع الإجازة' : 'Leave Type'}</label>
            <input
              type="text"
              required
              placeholder={locale === 'ar' ? 'سنوية / مرضية' : 'Annual / Sick'}
              value={form.leave_type}
              onChange={(e) => {
                const nextType = e.target.value;
                setForm((prev) => ({ ...prev, leave_type: nextType }));
                if (!/مرض|sick/i.test(nextType)) {
                  setCertificate(null);
                  const fileInput = document.getElementById('medical-certificate') as HTMLInputElement | null;
                  if (fileInput) fileInput.value = '';
                }
              }}
              className="w-full px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{locale === 'ar' ? 'من تاريخ' : 'Start Date'}</label>
            <input type="date" required value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} className="w-full px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm" />
          </div>
          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{locale === 'ar' ? 'إلى تاريخ' : 'End Date'}</label>
            <input type="date" required value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} className="w-full px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm" />
          </div>
          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{locale === 'ar' ? 'عدد الأيام' : 'Days'}</label>
            <input type="number" min={1} required value={form.days_count} onChange={(e) => setForm({ ...form, days_count: Number(e.target.value) })} className="w-full px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm" />
          </div>
          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{locale === 'ar' ? 'السبب' : 'Reason'}</label>
            <input type="text" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm" />
          </div>
          <div className="lg:col-span-1">
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">
              {locale === 'ar' ? 'الشهادة الطبية' : 'Medical Certificate'}{isSickLeave ? ' *' : ''}
            </label>
            <label htmlFor="medical-certificate" className="flex items-center gap-2 px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs cursor-pointer hover:bg-silver-50 dark:bg-charcoal-800">
              <Upload className="w-4 h-4 shrink-0" />
              <span className="truncate">{certificate?.name || (locale === 'ar' ? 'إرفاق PDF أو صورة' : 'Attach PDF or image')}</span>
            </label>
            <input id="medical-certificate" type="file" required={isSickLeave} accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => setCertificate(e.target.files?.[0] || null)} className="sr-only" />
            {isSickLeave && (
              <p className="mt-1 text-[11px] text-rose-600">
                {locale === 'ar' ? 'إرفاق الشهادة إلزامي للإجازة المرضية' : 'A medical certificate is required for sick leave.'}
              </p>
            )}
          </div>
          <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg bg-charcoal-900 dark:bg-gold-500 text-white text-sm font-medium disabled:opacity-50">
            {saving ? t.common.loading : t.common.add}
          </button>
        </form>
      )}

      {message && <p role="status" className="text-sm text-gold-600 dark:text-gold-400 bg-gold-500/10 border border-gold-500/40 rounded-xl p-3">{message}</p>}

      <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 overflow-hidden">
        <div className="p-4 border-b border-silver-200 dark:border-charcoal-700">
          <h3 className="font-bold text-charcoal-800 dark:text-silver-100">{t.nav.leaves}</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="bg-silver-50 dark:bg-charcoal-800 text-silver-500 dark:text-silver-300">
              <tr>
                <th className="p-3 text-start">{locale === 'ar' ? 'الموظف' : 'Employee'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'النوع' : 'Type'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الفترة' : 'Period'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الأيام' : 'Days'}</th>
                <th className="p-3 text-start">{locale === 'ar' ? 'الشهادة' : 'Certificate'}</th>
                <th className="p-3 text-start">{t.common.status}</th>
                {canReview && <th className="p-3 text-start">{t.common.actions}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {requests.length === 0 ? (
                <tr><td colSpan={canReview ? 7 : 6} className="p-6 text-center text-slate-400">{t.common.noData}</td></tr>
              ) : requests.map((req) => (
                <tr key={req.id} className="hover:bg-silver-50 dark:bg-charcoal-800">
                  <td className="p-3 font-medium">{employees.find((e) => e.id === req.employee_id)?.full_name || '—'}</td>
                  <td className="p-3">{req.leave_type}</td>
                  <td className="p-3 text-xs">{req.start_date} → {req.end_date}</td>
                  <td className="p-3">{req.days_count}</td>
                  <td className="p-3">
                    {req.medical_certificate_path && (isHr || req.employee_id === employee?.id) ? (
                      <button type="button" onClick={() => openCertificate(req.medical_certificate_path!)} className="inline-flex items-center gap-1 text-gold-600 dark:text-gold-400 hover:underline">
                        <FileText className="w-4 h-4" />{locale === 'ar' ? 'عرض' : 'View'}
                      </button>
                    ) : '—'}
                  </td>
                  <td className="p-3"><span className="px-2 py-0.5 rounded-full text-xs bg-slate-100">{t.statuses[req.status]}</span></td>
                  {canReview && (
                    <td className="p-3">
                      {req.status === 'pending' && (
                        <div className="flex items-center gap-2">
                          <button type="button" disabled={saving} onClick={() => reviewRequest(req.id, 'approved')} className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50" title={t.common.approve}><Check className="w-4 h-4" /></button>
                          <button type="button" disabled={saving} onClick={() => reviewRequest(req.id, 'rejected')} className="p-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50" title={t.common.reject}><X className="w-4 h-4" /></button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
