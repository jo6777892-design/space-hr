import React, { createContext, useContext, useEffect, useState } from 'react';
import { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { Branch, Company, Employee, Profile } from './database';
import { Locale, translations } from './translations';

interface AuthContextValue {
  session: Session | null;
  profile: Profile | null;
  company: Company | null;
  branch: Branch | null;
  employee: Employee | null;
  locale: Locale;
  t: (typeof translations)[Locale];
  loading: boolean;
  setLocale: (locale: Locale) => void;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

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
    supabase.auth.getSession().then(({ data: { session: currentSession } }) => {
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
      if (nextSession?.user?.id) {
        loadUserContext(nextSession.user.id);
        if (event === 'SIGNED_IN') {
          supabase.rpc('write_audit_log', {
            p_action: 'user_signed_in',
            p_entity_type: 'auth',
            p_entity_id: nextSession.user.id,
          }).then(() => undefined, () => undefined);
        }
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
