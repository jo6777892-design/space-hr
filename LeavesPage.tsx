import React, { useEffect, useState } from 'react';
import { CalendarPlus, Camera, Check, FileText, Upload, X } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { AdvancesPanel } from './AdvancesPanel';
import { Company, Employee, LeaveRequest, RequestStatus } from './database';
import { useToastMessage } from './src/components/Toast';
import { EmptyState } from './src/components/Feedback';
import { LeaveCalendar } from './src/components/LeaveCalendar';

const MAX_CERTIFICATE_SIZE = 5 * 1024 * 1024;
const ALLOWED_CERTIFICATE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

export const LEAVE_TYPES: { code: string; ar: string; en: string }[] = [
  { code: 'annual', ar: 'إجازة سنوية (اعتيادية)', en: 'Annual leave' },
  { code: 'casual', ar: 'إجازة عارضة', en: 'Casual leave' },
  { code: 'sick', ar: 'إجازة مرضية', en: 'Sick leave' },
  { code: 'unpaid', ar: 'إجازة بدون أجر', en: 'Unpaid leave' },
  { code: 'maternity', ar: 'إجازة وضع', en: 'Maternity leave' },
  { code: 'marriage', ar: 'إجازة زواج', en: 'Marriage leave' },
  { code: 'bereavement', ar: 'إجازة وفاة', en: 'Bereavement leave' },
  { code: 'hajj', ar: 'إجازة حج', en: 'Hajj leave' },
  { code: 'exam', ar: 'إجازة امتحانات', en: 'Exam leave' },
];

const leaveLabel = (code: string, ar: boolean) => {
  const found = LEAVE_TYPES.find((type) => type.code === code);
  return found ? (ar ? found.ar : found.en) : code;
};

const daysBetween = (start: string, end: string) => {
  if (!start || !end) return 1;
  const diff = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
  return diff > 0 ? diff : 1;
};

export function LeavesPage() {
  const { profile, company, employee, t, locale } = useAuth();
  const canReview = (profile?.role === 'owner' || profile?.role === 'hr') || profile?.role === 'manager';
  const isHr = profile?.role === 'owner' || profile?.role === 'hr';
  const canViewCertificates = isHr || profile?.role === 'manager' || profile?.role === 'accountant';
  const ar = locale === 'ar';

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
  const [certificatePreview, setCertificatePreview] = useState<string | null>(null);
  useEffect(() => {
    if (!certificate || !certificate.type.startsWith('image/')) {
      setCertificatePreview(null);
      return;
    }
    const url = URL.createObjectURL(certificate);
    setCertificatePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [certificate]);
  const [hrEmail, setHrEmail] = useState((company as Company | null)?.hr_notification_email || '');
  const [message, setMessage] = useState<string | null>(null);
  useToastMessage(message);
  const [saving, setSaving] = useState(false);

  const isSickLeave = form.leave_type === 'sick';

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

    if (!form.leave_type) {
      setMessage(ar ? 'اختر نوع الإجازة.' : 'Choose the leave type.');
      setSaving(false);
      return;
    }
    if (form.end_date < form.start_date) {
      setMessage(ar ? 'تاريخ النهاية لازم يكون بعد تاريخ البداية.' : 'The end date must be on or after the start date.');
      setSaving(false);
      return;
    }
    if (isSickLeave && !certificate) {
      setMessage(ar ? 'الإجازة المرضية لازم يترفع معاها صورة الشهادة الطبية.' : 'Upload a photo of the medical certificate for sick leave.');
      setSaving(false);
      return;
    }
    if (certificate && (!ALLOWED_CERTIFICATE_TYPES.includes(certificate.type) || certificate.size > MAX_CERTIFICATE_SIZE)) {
      setMessage(ar ? 'الشهادة لازم تكون صورة (JPG / PNG / HEIC) أو PDF وبحد أقصى 5 ميجابايت.' : 'The certificate must be an image (JPG / PNG / HEIC) or PDF, up to 5 MB.');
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
      leave_type: form.leave_type,
      start_date: form.start_date,
      end_date: form.end_date,
      days_count: daysBetween(form.start_date, form.end_date),
      reason: form.reason.trim() || null,
      medical_certificate_path: certificatePath,
    }).select('id').single();

    if (error) {
      if (certificatePath) await supabase.storage.from('medical-certificates').remove([certificatePath]);
      setMessage((locale === 'ar' ? 'تعذر تقديم الطلب: ' : 'Could not submit request: ') + error.message);
      setSaving(false);
      return;
    }

    // The in-app notifications to the manager, accountant and company owner are created by the
    // database when the request is saved; this call only sends the optional e-mail.
    await supabase.functions.invoke('send-leave-email', {
      body: { request_id: created.id, event: 'submitted' },
    });
    setForm({ leave_type: '', start_date: '', end_date: '', days_count: 1, reason: '' });
    setCertificate(null);
    const fileInput = document.getElementById('medical-certificate') as HTMLInputElement | null;
    if (fileInput) fileInput.value = '';
    setMessage(ar
      ? 'تم إرسال طلب الإجازة للمدير والمحاسب وصاحب الشركة ✔ هيوصلك إشعار لما يتم الرد عليه.'
      : 'Leave request sent to your manager, the accountant and the company owner ✔ You will be notified of the decision.');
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
          className="bg-white dark:bg-charcoal-900 p-4 rounded-2xl border border-silver-200 dark:border-charcoal-700 space-y-4"
        >
          <div className="flex items-center gap-2">
            <CalendarPlus className="w-5 h-5 text-gold-500" />
            <h3 className="font-bold text-charcoal-800 dark:text-silver-100">{ar ? 'طلب إجازة' : 'Request leave'}</h3>
          </div>

          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-2">{ar ? 'نوع الإجازة *' : 'Leave type *'}</label>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {LEAVE_TYPES.map((type) => {
                const selected = form.leave_type === type.code;
                return (
                  <button
                    key={type.code}
                    type="button"
                    onClick={() => {
                      setForm((prev) => ({ ...prev, leave_type: type.code }));
                      if (type.code !== 'sick') {
                        setCertificate(null);
                        const fileInput = document.getElementById('medical-certificate') as HTMLInputElement | null;
                        if (fileInput) fileInput.value = '';
                      }
                    }}
                    className={`px-3 py-2.5 rounded-xl border text-sm font-semibold transition ${
                      selected
                        ? 'bg-charcoal-900 text-white border-charcoal-900 dark:bg-gold-500 dark:text-charcoal-950 dark:border-gold-500'
                        : 'border-silver-300 dark:border-charcoal-700 text-charcoal-800 dark:text-silver-100 hover:border-gold-500'
                    }`}
                  >
                    {ar ? type.ar : type.en}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{ar ? 'من تاريخ' : 'Start date'}</label>
              <input type="date" required value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} className="w-full px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm" />
            </div>
            <div>
              <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{ar ? 'إلى تاريخ' : 'End date'}</label>
              <input type="date" required min={form.start_date || undefined} value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} className="w-full px-2 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm" />
            </div>
            <div>
              <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{ar ? 'عدد الأيام' : 'Days'}</label>
              <div className="px-3 py-2 rounded-lg border border-silver-200 dark:border-charcoal-700 bg-silver-50 dark:bg-charcoal-800 text-sm font-bold">
                {form.start_date && form.end_date ? daysBetween(form.start_date, form.end_date) : '—'}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs text-silver-500 dark:text-silver-300 mb-1">{ar ? 'السبب (اختياري)' : 'Reason (optional)'}</label>
            <input type="text" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-silver-300 dark:border-charcoal-700 text-sm" />
          </div>

          {isSickLeave && (
            <div className="rounded-xl border-2 border-dashed border-rose-300 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/20 p-4 space-y-2">
              <p className="text-sm font-bold text-rose-700 dark:text-rose-300">
                {ar ? 'صورة الشهادة الطبية (إلزامي للإجازة المرضية) *' : 'Photo of the medical certificate (required for sick leave) *'}
              </p>
              <label htmlFor="medical-certificate" className="flex items-center justify-center gap-2 px-3 py-3 rounded-lg bg-white dark:bg-charcoal-900 border border-rose-300 dark:border-rose-800 text-sm font-semibold cursor-pointer hover:bg-rose-50 dark:hover:bg-charcoal-800">
                {certificate ? <Check className="w-4 h-4 text-emerald-600" /> : <Camera className="w-4 h-4" />}
                <span className="truncate">{certificate?.name || (ar ? 'صوّر الشهادة أو اختر صورة / PDF' : 'Take a photo or choose an image / PDF')}</span>
              </label>
              <input
                id="medical-certificate"
                type="file"
                required
                accept="image/*,application/pdf"
                onChange={(e) => setCertificate(e.target.files?.[0] || null)}
                className="sr-only"
              />
              {certificatePreview && <img src={certificatePreview} alt="" className="max-h-40 rounded-lg border border-silver-200 dark:border-charcoal-700" />}
              <p className="text-[11px] text-silver-500">{ar ? 'صورة أو PDF، بحد أقصى 5 ميجابايت.' : 'Image or PDF, up to 5 MB.'}</p>
            </div>
          )}

          <button type="submit" disabled={saving} className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-sm font-bold disabled:opacity-50 inline-flex items-center justify-center gap-2">
            <Upload className="w-4 h-4" />
            {saving ? t.common.loading : (ar ? 'إرسال الطلب للمدير والمحاسب' : 'Send to manager & accountant')}
          </button>
        </form>
      )}


      {canViewCertificates && <LeaveCalendar requests={requests} employees={employees} ar={ar} />}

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
                <tr><td colSpan={canReview ? 7 : 6}><EmptyState title={ar ? 'مفيش طلبات إجازة' : 'No leave requests'} hint={ar ? 'اختار نوع الإجازة والتاريخ من فوق وابعت طلبك.' : 'Pick a leave type and dates above to send a request.'} /></td></tr>
              ) : requests.map((req) => (
                <tr key={req.id} className="hover:bg-silver-50 dark:hover:bg-charcoal-800">
                  <td className="p-3 font-medium">{employees.find((e) => e.id === req.employee_id)?.full_name || '—'}</td>
                  <td className="p-3">{leaveLabel(req.leave_type, ar)}</td>
                  <td className="p-3 text-xs">{req.start_date} → {req.end_date}</td>
                  <td className="p-3">{req.days_count}</td>
                  <td className="p-3">
                    {req.medical_certificate_path && (canViewCertificates || req.employee_id === employee?.id) ? (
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
