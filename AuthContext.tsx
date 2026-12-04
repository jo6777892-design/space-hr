import React, { createContext, useContext, useEffect, useState } from 'react';
import { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { Branch, Company, Employee, Profile } from './database';
import { Locale, translations } from './translations';
import { disablePush } from './src/utils/push';

interface AuthContextValue {
  session: Session | null;
  profile: Profile | null;
  company: Company | null;
  branch: Branch | null;
  employee: Employee | null;
  locale: Locale;
  t: (typeof translations)[Locale];
  loading: boolean;
  needsPassword: boolean;
  linkError: string | null;
  finishPasswordSetup: () => void;
  setLocale: (locale: Locale) => void;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const NEEDS_PASSWORD_KEY = 'space_hr_needs_password';
const ACTIVATION_TYPES = ['invite', 'magiclink', 'recovery', 'signup', 'email'] as const;
type ActivationType = (typeof ACTIVATION_TYPES)[number];

// Activation / recovery links arrive as ?token_hash=...&type=...
// Verified once per page load (guards against React StrictMode running effects twice).
let activationPromise: Promise<string | null> | null = null;
function consumeActivationLink(): Promise<string | null> {
  if (activationPromise) return activationPromise;
  activationPromise = (async () => {
    const params = new URLSearchParams(window.location.search);
    const tokenHash = params.get('token_hash');
    const type = params.get('type') as ActivationType | null;
    if (!tokenHash || !type || !ACTIVATION_TYPES.includes(type)) return null;

    params.delete('token_hash');
    params.delete('type');
    const rest = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);

    await supabase.auth.signOut({ scope: 'local' });
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) return 'error';
    try {
      sessionStorage.setItem(NEEDS_PASSWORD_KEY, '1');
    } catch {
      // ignore
    }
    return 'ok';
  })();
  return activationPromise;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [branch, setBranch] = useState<Branch | null>(null);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [locale, setLocaleState] = useState<Locale>(() => {
    try {
      const saved = localStorage.getItem('space_hr_locale');
      return saved === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });
  const [loading, setLoading] = useState(true);
  const [needsPassword, setNeedsPassword] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(NEEDS_PASSWORD_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [linkError, setLinkError] = useState<string | null>(null);

  const finishPasswordSetup = () => {
    try {
      sessionStorage.removeItem(NEEDS_PASSWORD_KEY);
    } catch {
      // ignore
    }
    setNeedsPassword(false);
  };

  const setLocale = (next: Locale) => {
    setLocaleState(next);
    document.documentElement.lang = next;
    document.documentElement.dir = next === 'ar' ? 'rtl' : 'ltr';
    try {
      localStorage.setItem('space_hr_locale', next);
    } catch {
      // ignore
    }
  };

  const loadUserContext = async (userId: string) => {
    let { data: prof } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (!prof) {
      const { data: claimed } = await supabase.rpc('claim_my_invitation');
      if (claimed) {
        const res = await supabase
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .maybeSingle();
        prof = res.data;
      }
    }

    if (prof) {
      setProfile(prof as Profile);
      setLocale((prof.locale as Locale) || 'ar');

      const [{ data: comp }, { data: emp }] = await Promise.all([
        supabase.from('companies').select('*').eq('id', prof.company_id).maybeSingle(),
        supabase.from('employees').select('*').eq('profile_id', userId).maybeSingle(),
      ]);

      setCompany((comp as Company) || null);
      setEmployee((emp as Employee) || null);

      const branchId = (emp as Employee | null)?.branch_id || (prof as Profile).branch_id;
      if (branchId) {
        const { data: br } = await supabase.from('branches').select('*').eq('id', branchId).maybeSingle();
        setBranch((br as Branch) || null);
      } else {
        setBranch(null);
      }
    } else {
      setProfile(null);
      setCompany(null);
      setBranch(null);
      setEmployee(null);
    }
  };

  const refreshProfile = async () => {
    if (session?.user?.id) {
      await loadUserContext(session.user.id);
    }
  };

  useEffect(() => {
    setLocale(locale);
    consumeActivationLink()
      .then((result) => {
        if (result === 'error') {
          setLinkError('expired');
        } else if (result === 'ok') {
          setNeedsPassword(true);
        }
        return supabase.auth.getSession();
      })
      .then(({ data: { session: currentSession } }) => {
        setSession(currentSession);
        if (currentSession?.user?.id) {
          loadUserContext(currentSession.user.id).finally(() => setLoading(false));
        } else {
          setLoading(false);
        }
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      if (event === 'PASSWORD_RECOVERY') {
        setNeedsPassword(true);
      }
      if (nextSession?.user?.id) {
        const userId = nextSession.user.id;
        // Defer Supabase calls out of the auth callback to avoid deadlocks.
        setTimeout(() => {
          loadUserContext(userId);
          if (event === 'SIGNED_IN') {
            supabase.rpc('log_my_sign_in').then(() => undefined, () => undefined);
          }
        }, 0);
      } else {
        setProfile(null);
        setCompany(null);
        setBranch(null);
        setEmployee(null);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const signOut = async () => {
    finishPasswordSetup();
    // Stop pushes for this device so the next person who signs in here does not get them.
    await disablePush().catch(() => undefined);
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        profile,
        company,
        branch,
        employee,
        locale,
        t: translations[locale],
        loading,
        needsPassword,
        linkError,
        finishPasswordSetup,
        setLocale,
        refreshProfile,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
