import React, { useState } from 'react';
import { Download, Globe, KeyRound, Moon, Smartphone, Sun, User } from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { useTheme } from '../hooks/useTheme';
import { usePwaInstall } from '../hooks/usePwaInstall';
import { CompanyBrandingSection } from '../branding/CompanyBrandingSection';
import { EmployeeCard } from '../components/EmployeeCard';
import { PushToggle } from '../components/PushToggle';
import { CompanyDataExport } from '../components/CompanyDataExport';

export function ProfileSettingsPage() {
  const { profile, employee, locale, setLocale, refreshProfile, t } = useAuth();
  const { preference, setPreference } = useTheme();
  const { canInstall, isInstalled, isIos, promptInstall } = usePwaInstall();

  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setErr(null);
    setMsg(null);
    const { error } = await supabase
      .from('profiles')
      .update({ full_name: fullName.trim(), locale })
      .eq('id', profile.id);
    if (error) {
      setErr(error.message);
    } else {
      await refreshProfile();
      setMsg(locale === 'ar' ? 'تم حفظ البيانات الشخصية' : 'Profile updated');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    if (newPassword.length < 8) {
      setErr(locale === 'ar' ? 'كلمة المرور يجب أن تكون 8 أحرف على الأقل' : 'Password must be at least 8 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErr(locale === 'ar' ? 'كلمتا المرور غير متطابقتين' : 'Passwords do not match');
      return;
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      setErr(error.message);
    } else {
      setNewPassword('');
      setConfirmPassword('');
      setMsg(locale === 'ar' ? 'تم تغيير كلمة المرور بنجاح' : 'Password updated successfully');
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <EmployeeCard />
      <PushToggle />
      {err && <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-xs">{err}</div>}
      {msg && <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs">{msg}</div>}

      {/* Profile Form */}
      <form onSubmit={handleSaveProfile} className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-6 space-y-4">
        <div className="flex items-center gap-2 font-bold text-base">
          <User className="w-5 h-5 text-gold-500" />
          {locale === 'ar' ? 'الملف الشخصي' : 'Personal Profile'}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">{t.auth.fullName}</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{t.auth.email}</label>
            <input
              type="email"
              disabled
              value={profile?.email || ''}
              className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200 dark:border-charcoal-700 bg-silver-100 dark:bg-charcoal-800/50 text-sm opacity-75"
            />
          </div>
        </div>
        {employee && (
          <div className="text-xs text-silver-500">
            {locale === 'ar' ? 'الكود الوظيفي:' : 'Employee Code:'} <strong>{employee.employee_code}</strong> •{' '}
            {employee.job_title}
          </div>
        )}
        <button type="submit" className="px-5 py-2.5 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-sm font-bold">
          {t.common.save}
        </button>
      </form>

      {/* Company branding: company HR administrators only (not the platform owner) */}
      {profile?.role === 'hr' && <CompanyBrandingSection />}
      <CompanyDataExport />

      {/* Appearance & Language */}
      <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-6 space-y-4">
        <h3 className="font-bold text-base">{locale === 'ar' ? 'المظهر واللغة' : 'Appearance & Language'}</h3>
        <div className="flex flex-wrap gap-3">
          <div className="inline-flex rounded-xl border border-silver-300 dark:border-charcoal-700 p-1 gap-1">
            {([
              { v: 'system', icon: <Smartphone className="w-4 h-4" />, ar: 'زي الموبايل', en: 'Auto' },
              { v: 'light', icon: <Sun className="w-4 h-4" />, ar: 'فاتح', en: 'Light' },
              { v: 'dark', icon: <Moon className="w-4 h-4" />, ar: 'داكن', en: 'Dark' },
            ] as const).map((o) => (
              <button
                key={o.v}
                type="button"
                onClick={() => setPreference(o.v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold transition ${preference === o.v ? 'bg-charcoal-900 text-white dark:bg-gold-500 dark:text-charcoal-950' : 'text-silver-600 dark:text-silver-300 hover:bg-silver-100 dark:hover:bg-charcoal-800'}`}
              >
                {o.icon}
                {locale === 'ar' ? o.ar : o.en}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-silver-300 dark:border-charcoal-700 text-sm font-semibold"
          >
            <Globe className="w-4 h-4 text-gold-500" />
            {locale === 'ar' ? 'Switch to English' : 'التبديل للعربية'}
          </button>
        </div>
      </div>

      {/* PWA Install Card */}
      <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-6 space-y-3">
        <div className="flex items-center gap-2 font-bold text-base">
          <Smartphone className="w-5 h-5 text-gold-500" />
          {locale === 'ar' ? 'تثبيت تطبيق SPACE HR على الهاتف' : 'Install SPACE HR App'}
        </div>
        {isInstalled ? (
          <p className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold">
            {locale === 'ar' ? 'التطبيق مثبت ويعمل بوضع التطبيق المستقل.' : 'App is installed in standalone mode.'}
          </p>
        ) : canInstall ? (
          <button
            type="button"
            onClick={promptInstall}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gold-500 text-charcoal-950 text-sm font-bold"
          >
            <Download className="w-4 h-4" />
            {t.common.installApp}
          </button>
        ) : isIos ? (
          <p className="text-xs text-silver-500">
            {locale === 'ar'
              ? 'على الآيفون (Safari): اضغط على زر المشاركة (Share) ثم اختر "إضافة إلى الشاشة الرئيسية" (Add to Home Screen).'
              : 'On iPhone (Safari): Tap the Share icon, then choose "Add to Home Screen".'}
          </p>
        ) : (
          <p className="text-xs text-silver-500">
            {locale === 'ar'
              ? 'يمكنك تثبيت التطبيق من قائمة المتصفح (Install SPACE HR / Add to Home Screen).'
              : 'You can install SPACE HR from your browser menu (Install App / Add to Home Screen).'}
          </p>
        )}
      </div>

      {/* Change Password */}
      <form onSubmit={handleChangePassword} className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-6 space-y-4">
        <div className="flex items-center gap-2 font-bold text-base">
          <KeyRound className="w-5 h-5 text-gold-500" />
          {locale === 'ar' ? 'تغيير كلمة المرور' : 'Change Password'}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <input
            type="password"
            required
            minLength={8}
            placeholder={locale === 'ar' ? 'كلمة المرور الجديدة' : 'New Password'}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="px-3.5 py-2.5 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
          />
          <input
            type="password"
            required
            minLength={8}
            placeholder={locale === 'ar' ? 'تأكيد كلمة المرور' : 'Confirm Password'}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="px-3.5 py-2.5 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
          />
        </div>
        <button type="submit" className="px-5 py-2.5 rounded-xl bg-charcoal-900 dark:bg-charcoal-800 text-white text-sm font-bold">
          {locale === 'ar' ? 'تحديث كلمة المرور' : 'Update Password'}
        </button>
      </form>
    </div>
  );
}
