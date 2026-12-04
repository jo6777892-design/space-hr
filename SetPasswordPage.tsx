import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';
import { supabase } from './supabase';
import { useAuth } from './AuthContext';
import { BrandLogo } from './src/components/BrandLogo';

// Shown after opening an activation (invite) or password-reset link.
export function SetPasswordPage() {
  const { session, profile, locale, finishPasswordSetup, refreshProfile, signOut } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ar = locale === 'ar';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError(ar ? 'كلمة المرور يجب ألا تقل عن 8 أحرف.' : 'Password must be at least 8 characters.');
      return;
    }
    if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      setError(ar ? 'استخدم حروفًا وأرقامًا معًا في كلمة المرور.' : 'Use both letters and numbers.');
      return;
    }
    if (password !== confirm) {
      setError(ar ? 'كلمتا المرور غير متطابقتين.' : 'Passwords do not match.');
      return;
    }
    setSaving(true);
    const { error: updErr } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (updErr) {
      setError(updErr.message);
      return;
    }
    finishPasswordSetup();
    await refreshProfile();
  };

  const inputCls =
    'w-full px-3.5 py-2.5 rounded-xl border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-sm focus:outline-none focus:ring-2 focus:ring-gold-500';

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-silver-100 via-white to-silver-200 dark:from-charcoal-950 dark:via-charcoal-900 dark:to-charcoal-950 p-4">
      <form
        onSubmit={submit}
        className="max-w-md w-full bg-white dark:bg-charcoal-900 rounded-3xl border border-silver-200 dark:border-charcoal-700 p-6 shadow-2xl space-y-4"
      >
        <BrandLogo size="lg" className="mx-auto" />
        <div className="text-center space-y-1">
          <h2 className="text-lg font-bold text-charcoal-900 dark:text-white flex items-center justify-center gap-2">
            <KeyRound className="w-5 h-5 text-gold-500" />
            {ar ? 'تعيين كلمة المرور' : 'Set your password'}
          </h2>
          <p className="text-xs text-silver-500">
            {profile?.full_name ? `${profile.full_name} — ` : ''}
            {session?.user?.email}
          </p>
          <p className="text-xs text-silver-500">
            {ar
              ? 'تم تفعيل حسابك. اختر كلمة مرور لتسجيل الدخول بها بعد ذلك.'
              : 'Your account is active. Choose a password for future sign-ins.'}
          </p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-medium">
            {error}
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold mb-1.5">{ar ? 'كلمة المرور الجديدة' : 'New password'}</label>
          <div className="relative">
            <input
              type={show ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputCls}
            />
            <button
              type="button"
              onClick={() => setShow(!show)}
              className="absolute inset-y-0 end-3 flex items-center text-silver-400 hover:text-gold-500"
            >
              {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1.5">{ar ? 'تأكيد كلمة المرور' : 'Confirm password'}</label>
          <input
            type={show ? 'text' : 'password'}
            required
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={inputCls}
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full py-3 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 font-bold text-sm hover:opacity-90 disabled:opacity-50 transition"
        >
          {saving ? (ar ? 'جارٍ الحفظ...' : 'Saving...') : ar ? 'حفظ والدخول' : 'Save and continue'}
        </button>
        <button type="button" onClick={signOut} className="w-full text-xs text-silver-500 hover:underline">
          {ar ? 'تسجيل الخروج' : 'Sign out'}
        </button>
      </form>
    </div>
  );
}
