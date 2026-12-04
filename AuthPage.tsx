import React, { useEffect, useState } from 'react';
import { Building2, Eye, EyeOff, Globe, KeyRound, Moon, ShieldCheck, Sun } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { BrandLogo } from './src/components/BrandLogo';
import { useTheme } from './src/hooks/useTheme';
import { SubscriptionPlan } from './database';
import { WhatsAppIcon } from './src/components/WhatsAppIcon';
import { DEVELOPER, SALES_PHONE_DISPLAY, bookingMessage, whatsappLink } from './src/config/contact';

export type AuthTab = 'login' | 'register_company' | 'owner_setup';

export function AuthPage({ initialTab = 'login', onBack }: { initialTab?: AuthTab; onBack?: () => void } = {}) {
  const { session, profile, t, locale, setLocale, signOut, refreshProfile, linkError } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [tab, setTab] = useState<AuthTab>(initialTab);
  const [setupCompleted, setSetupCompleted] = useState<boolean>(true);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  // Company Registration fields
  const [companyName, setCompanyName] = useState('');
  const [companyCode, setCompanyCode] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [branchName, setBranchName] = useState('Main Branch');
  const [planCode, setPlanCode] = useState('starter');

  // Initial Owner Setup fields
  const [ownerFullName, setOwnerFullName] = useState('');
  const [ownerCompanyName, setOwnerCompanyName] = useState('SPACE HR Platform');
  const [ownerCompanyCode, setOwnerCompanyCode] = useState('SPACE');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    supabase.rpc('get_platform_setup_status').then(({ data }) => {
      if (data && typeof data.setup_completed === 'boolean') {
        setSetupCompleted(data.setup_completed);
      }
    });
    supabase
      .from('subscription_plans')
      .select('*')
      .eq('is_active', true)
      .order('sort_order')
      .then(({ data }) => {
        if (data) setPlans(data as SubscriptionPlan[]);
      });
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      const { error: signInErr } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (signInErr) throw signInErr;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email.trim()) {
      setError(locale === 'ar' ? 'أدخل بريدك الإلكتروني أولاً' : 'Enter your email address first');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const appUrl = `${window.location.origin}${import.meta.env.BASE_URL}`;
      // Preferred path: our own function emails a link that opens the "new password" screen directly.
      const { data, error: fnErr } = await supabase.functions.invoke('password-reset', {
        body: { mode: 'self', email: email.trim(), app_url: appUrl },
      });
      if (fnErr || data?.fallback) {
        // No email provider configured on the server: use Supabase's built-in email.
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: appUrl });
        if (resetErr) {
          if (/rate limit|security purposes/i.test(resetErr.message)) {
            throw new Error(
              locale === 'ar'
                ? 'تم إرسال طلبات كثيرة. انتظر ساعة وحاول مرة أخرى، أو اطلب من مدير الشركة رابط إعادة تعيين.'
                : 'Too many requests. Try again in an hour, or ask your company owner for a reset link.'
            );
          }
          throw resetErr;
        }
      }
      setSuccessMsg(
        locale === 'ar'
          ? 'لو البريد مسجل عندنا هيوصلك رابط لتعيين كلمة مرور جديدة (راجع البريد غير الهام Spam). لو ما وصلش خلال دقائق، اطلب من مدير الشركة "رابط إعادة تعيين كلمة المرور" من صفحة الموظفين.'
          : t.auth.resetPasswordSent
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setLoading(false);
    }
  };

  const handleCompanyRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      const { error: rpcErr } = await supabase.rpc('submit_company_registration', {
        p_company_name: companyName,
        p_company_code: companyCode,
        p_admin_name: adminName,
        p_admin_email: adminEmail,
        p_phone: phone || null,
        p_branch_name: branchName || 'Main Branch',
        p_plan_code: planCode,
      });
      if (rpcErr) throw rpcErr;
      setSuccessMsg(
        locale === 'ar'
          ? 'تم إرسال طلب تسجيل الشركة بنجاح. سيقوم مالك المنصة بمراجعته وتفعيل حسابك.'
          : 'Company registration submitted. The platform owner will review and activate your account.'
      );
      setCompanyName('');
      setCompanyCode('');
      setAdminName('');
      setAdminEmail('');
      setPhone('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  const handleOwnerSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      let currentUser = session?.user;
      if (!currentUser) {
        const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (signUpErr) throw signUpErr;
        if (!signUpData.session) {
          setSuccessMsg(
            locale === 'ar'
              ? 'تم إنشاء حساب المصادقة. أكّد البريد الإلكتروني ثم سجل الدخول لإتمام تهيئة المالك.'
              : 'Account created. Please confirm your email, sign in, and complete Owner Setup.'
          );
          setLoading(false);
          return;
        }
      }

      const { error: setupErr } = await supabase.rpc('complete_initial_owner_setup', {
        p_company_name: ownerCompanyName,
        p_company_code: ownerCompanyCode,
        p_full_name: ownerFullName,
      });
      if (setupErr) throw setupErr;
      setSetupCompleted(true);
      await refreshProfile();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Owner setup failed');
    } finally {
      setLoading(false);
    }
  };

  if (session && !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-silver-50 dark:bg-charcoal-950 p-4">
        <div className="max-w-md w-full bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-6 shadow-xl space-y-4 text-center">
          <BrandLogo size="lg" className="mx-auto" />
          <h2 className="text-lg font-bold text-charcoal-900 dark:text-white">
            {locale === 'ar' ? 'الحساب قيد التفعيل' : 'Account Not Provisioned'}
          </h2>
          <p className="text-sm text-silver-500 dark:text-silver-400 leading-relaxed">
            {t.auth.noProfileNotice}
          </p>
          {!setupCompleted && (
            <button
              type="button"
              onClick={() => setTab('owner_setup')}
              className="w-full py-2.5 rounded-xl bg-gold-500 text-charcoal-950 font-bold text-sm hover:bg-gold-400 transition"
            >
              {t.auth.ownerSetupTab}
            </button>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={refreshProfile}
              className="flex-1 py-2.5 rounded-xl border border-silver-300 dark:border-charcoal-700 text-sm font-semibold"
            >
              {locale === 'ar' ? 'تحديث' : 'Retry'}
            </button>
            <button
              type="button"
              onClick={signOut}
              className="flex-1 py-2.5 rounded-xl bg-charcoal-900 dark:bg-charcoal-800 text-white text-sm font-semibold"
            >
              {t.auth.signOut}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col justify-center items-center bg-gradient-to-br from-silver-100 via-white to-silver-200 dark:from-charcoal-950 dark:via-charcoal-900 dark:to-charcoal-950 p-4">
      <div className="w-full max-w-lg mb-4 flex items-center justify-between gap-2">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-charcoal-800 border border-silver-200 dark:border-charcoal-700 text-xs font-semibold shadow-xs"
          >
            {locale === 'ar' ? '→ عن المنصة' : '← About'}
          </button>
        )}
        <button
          type="button"
          onClick={toggleTheme}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-charcoal-800 border border-silver-200 dark:border-charcoal-700 text-xs font-semibold shadow-xs"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4 text-gold-400" /> : <Moon className="w-4 h-4" />}
          {theme === 'dark' ? t.common.lightMode : t.common.darkMode}
        </button>
        <button
          type="button"
          onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-charcoal-800 border border-silver-200 dark:border-charcoal-700 text-xs font-semibold shadow-xs"
        >
          <Globe className="w-4 h-4 text-gold-500" />
          {locale === 'ar' ? 'English' : 'العربية'}
        </button>
      </div>

      <div className="w-full max-w-lg bg-white dark:bg-charcoal-900 rounded-3xl border border-silver-200 dark:border-charcoal-700 shadow-2xl overflow-hidden">
        <div className="bg-charcoal-900 text-white px-6 py-6 text-center border-b border-charcoal-700">
          <div className="flex justify-center mb-3">
            <BrandLogo size="lg" tone="onDark" />
          </div>
          <p className="text-xs text-silver-300">{t.auth.loginSubtitle}</p>
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-silver-200 dark:border-charcoal-700 bg-silver-50 dark:bg-charcoal-800/50 text-xs font-semibold">
          <button
            type="button"
            onClick={() => { setTab('login'); setError(null); setSuccessMsg(null); }}
            className={`flex-1 py-3 flex items-center justify-center gap-1.5 border-b-2 transition ${
              tab === 'login'
                ? 'border-gold-500 text-charcoal-900 dark:text-gold-400 bg-white dark:bg-charcoal-900'
                : 'border-transparent text-silver-500'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            {t.auth.signIn}
          </button>
          <button
            type="button"
            onClick={() => { setTab('register_company'); setError(null); setSuccessMsg(null); }}
            className={`flex-1 py-3 flex items-center justify-center gap-1.5 border-b-2 transition ${
              tab === 'register_company'
                ? 'border-gold-500 text-charcoal-900 dark:text-gold-400 bg-white dark:bg-charcoal-900'
                : 'border-transparent text-silver-500'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            {t.auth.registerCompanyTab}
          </button>
          {!setupCompleted && (
            <button
              type="button"
              onClick={() => { setTab('owner_setup'); setError(null); setSuccessMsg(null); }}
              className={`flex-1 py-3 flex items-center justify-center gap-1.5 border-b-2 transition ${
                tab === 'owner_setup'
                  ? 'border-gold-500 text-charcoal-900 dark:text-gold-400 bg-white dark:bg-charcoal-900'
                  : 'border-transparent text-silver-500'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {t.auth.ownerSetupTab}
            </button>
          )}
        </div>

        <div className="p-6 space-y-4">
          {linkError && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-medium">
              {locale === 'ar'
                ? 'رابط التفعيل غير صالح أو انتهت صلاحيته أو تم استخدامه من قبل. اطلب من الموارد البشرية إرسال رابط جديد.'
                : 'This activation link is invalid, expired or already used. Ask HR to send a new link.'}
            </div>
          )}
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-medium">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
              {successMsg}
            </div>
          )}

          {tab === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t.auth.email}</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm focus:outline-none focus:ring-2 focus:ring-gold-500"
                  placeholder="name@company.com"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t.auth.password}</label>
                <div className="relative">
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm focus:outline-none focus:ring-2 focus:ring-gold-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    className="absolute inset-y-0 end-3 flex items-center text-silver-400 hover:text-gold-500"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  className="text-xs font-semibold text-gold-600 dark:text-gold-400 hover:underline"
                >
                  {t.auth.forgotPassword}
                </button>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 font-bold text-sm hover:opacity-90 disabled:opacity-50 transition"
              >
                {loading ? t.common.loading : t.auth.signIn}
              </button>
            </form>
          )}

          {tab === 'register_company' && (
            <form onSubmit={handleCompanyRegister} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {locale === 'ar' ? 'اسم الشركة' : 'Company Name'}
                  </label>
                  <input
                    type="text"
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {locale === 'ar' ? 'كود الشركة' : 'Company Code'}
                  </label>
                  <input
                    type="text"
                    required
                    value={companyCode}
                    onChange={(e) => setCompanyCode(e.target.value)}
                    placeholder="ACME"
                    className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {locale === 'ar' ? 'اسم المسؤول' : 'Admin Name'}
                  </label>
                  <input
                    type="text"
                    required
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {locale === 'ar' ? 'بريد المسؤول' : 'Admin Email'}
                  </label>
                  <input
                    type="email"
                    required
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {locale === 'ar' ? 'رقم الهاتف' : 'Phone'}
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {locale === 'ar' ? 'الفرع الرئيسي' : 'Main Branch'}
                  </label>
                  <input
                    type="text"
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  {locale === 'ar' ? 'الباقة المطلوبة' : 'Subscription Plan'}
                </label>
                <select
                  value={planCode}
                  onChange={(e) => setPlanCode(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                >
                  {plans.length > 0 ? (
                    plans.map((p) => (
                      <option key={p.id} value={p.code}>
                        {locale === 'ar' ? p.name_ar : p.name_en} — {p.is_custom_price ? (locale === 'ar' ? 'حسب الاتفاق' : 'custom') : `${p.monthly_price} ${locale === 'ar' ? 'ج.م/شهر' : 'EGP/mo'}`}{p.max_employees != null ? ` • ${p.max_employees} ${locale === 'ar' ? 'موظف' : 'staff'}` : ''}
                      </option>
                    ))
                  ) : (
                    <option value="starter">Starter Plan</option>
                  )}
                </select>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-gold-500 text-charcoal-950 font-bold text-sm hover:bg-gold-400 disabled:opacity-50 transition"
              >
                {loading
                  ? t.common.loading
                  : locale === 'ar'
                  ? 'إرسال طلب إنشاء شركة'
                  : 'Submit Company Registration'}
              </button>
            </form>
          )}

          {tab === 'owner_setup' && !setupCompleted && (
            <form onSubmit={handleOwnerSetup} className="space-y-3">
              <div className="p-3 rounded-xl bg-gold-500/10 border border-gold-500/30 text-xs text-charcoal-800 dark:text-gold-400">
                {locale === 'ar'
                  ? 'تهيئة المالك الأول لمرة واحدة فقط. سيتم إغلاق هذه الشاشة تلقائياً بعد إنشاء حساب المالك.'
                  : 'One-time Platform Owner setup. This screen locks permanently once completed.'}
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t.auth.fullName}</label>
                <input
                  type="text"
                  required
                  value={ownerFullName}
                  onChange={(e) => setOwnerFullName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {locale === 'ar' ? 'اسم المنصة / الشركة' : 'Platform Company'}
                  </label>
                  <input
                    type="text"
                    required
                    value={ownerCompanyName}
                    onChange={(e) => setOwnerCompanyName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {locale === 'ar' ? 'الكود' : 'Code'}
                  </label>
                  <input
                    type="text"
                    required
                    value={ownerCompanyCode}
                    onChange={(e) => setOwnerCompanyCode(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                  />
                </div>
              </div>
              {!session && (
                <>
                  <div>
                    <label className="block text-xs font-semibold mb-1">{t.auth.email}</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">{t.auth.password}</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm"
                    />
                  </div>
                </>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 font-bold text-sm"
              >
                {loading
                  ? t.common.loading
                  : locale === 'ar'
                  ? 'إتمام تهيئة المالك الأول'
                  : 'Complete Initial Owner Setup'}
              </button>
            </form>
          )}
        </div>
      </div>

      <a
        href={whatsappLink(bookingMessage(locale === 'ar'))}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-4 w-full max-w-lg inline-flex items-center justify-center gap-2 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-sm shadow-lg shadow-emerald-500/20 transition"
      >
        <WhatsAppIcon className="w-5 h-5" />
        {locale === 'ar' ? 'تواصل لحجز شركتك' : 'Book your company'}
        <span dir="ltr" className="text-xs font-semibold opacity-90">({SALES_PHONE_DISPLAY})</span>
      </a>

      <DeveloperCredit ar={locale === 'ar'} />
    </div>
  );
}

/** "@forme" at the bottom of the login page; tapping it reveals the developer's site. */
function DeveloperCredit({ ar }: { ar: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-5 flex flex-col items-center gap-2 text-xs text-silver-500">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="px-3 py-1 rounded-full border border-silver-300 dark:border-charcoal-700 font-bold text-charcoal-700 dark:text-silver-300 hover:border-gold-500 transition"
        dir="ltr"
      >
        {DEVELOPER.handle}
      </button>
      {open && (
        <div className="animate-page-in text-center rounded-2xl bg-white dark:bg-charcoal-900 border border-silver-200 dark:border-charcoal-700 px-4 py-3 shadow">
          <div className="mb-1">{ar ? 'تطوير وبرمجة الموقع:' : 'Designed & developed by:'} <strong dir="ltr">forme</strong></div>
          <a href={DEVELOPER.url} target="_blank" rel="noopener noreferrer" dir="ltr" className="font-semibold text-gold-600 dark:text-gold-400 underline break-all">
            {DEVELOPER.url}
          </a>
        </div>
      )}
    </div>
  );
}
