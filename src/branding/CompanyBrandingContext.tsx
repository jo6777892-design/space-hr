import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { applyThemeToDocument, clearDocumentTheme, CompanyTheme, parseTheme } from './theme';

export const LOGO_BUCKET = 'company-logos';
const CACHE_PREFIX = 'space_hr_brand_v1:';
const LOGO_URL_TTL_SECONDS = 60 * 60;
const MAX_WAIT_MS = 2500;

export interface CompanyBrandingRow {
  company_id: string;
  logo_path: string | null;
  primary_color: string | null;
  secondary_color: string | null;
  accent_color: string | null;
  theme: unknown;
  extracted_colors: unknown;
  updated_at: string;
}

interface CachedBranding {
  companyId: string;
  theme: CompanyTheme | null;
  logoPath: string | null;
  logoUrl: string | null;
  logoUrlExpires: number;
  updatedAt: string | null;
}

interface CompanyBrandingValue {
  /** Current company's saved branding row (null when the company has none). */
  branding: CompanyBrandingRow | null;
  theme: CompanyTheme | null;
  logoUrl: string | null;
  /** False only while the theme of a newly signed-in company is being fetched. */
  ready: boolean;
  /** Whether company theming applies to this user (not for the platform owner). */
  enabled: boolean;
  reload: () => Promise<void>;
}

const CompanyBrandingContext = createContext<CompanyBrandingValue | undefined>(undefined);

const readCache = (companyId: string): CachedBranding | null => {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + companyId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedBranding;
    if (parsed.companyId !== companyId) return null;
    return { ...parsed, theme: parseTheme(parsed.theme) };
  } catch {
    return null;
  }
};

const writeCache = (value: CachedBranding) => {
  try {
    localStorage.setItem(CACHE_PREFIX + value.companyId, JSON.stringify(value));
  } catch {
    // storage full / disabled: the database stays the source of truth
  }
};

const dropCache = (companyId: string) => {
  try {
    localStorage.removeItem(CACHE_PREFIX + companyId);
  } catch {
    // ignore
  }
};

export function CompanyBrandingProvider({ children }: { children: React.ReactNode }) {
  const { profile, company, branch } = useAuth();
  const companyId = profile?.company_id ?? null;
  const enabled = !!profile && profile.role !== 'owner' && !company?.is_platform_owner_company;

  const [branding, setBranding] = useState<CompanyBrandingRow | null>(null);
  const [theme, setTheme] = useState<CompanyTheme | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [ready, setReady] = useState(true);
  const loadSeq = useRef(0);

  const load = useCallback(
    async (targetCompany: string, seq: number) => {
      const { data, error } = await supabase
        .from('company_branding')
        .select('company_id, logo_path, primary_color, secondary_color, accent_color, theme, extracted_colors, updated_at')
        .eq('company_id', targetCompany)
        .maybeSingle();
      if (seq !== loadSeq.current) return; // a newer load (or sign-out) superseded this one
      if (error) {
        // Keep whatever is applied (cache or default); never break the app over branding.
        console.warn('Company branding could not be loaded:', error.message);
        return;
      }

      const row = (data as CompanyBrandingRow | null) ?? null;
      const parsed = row ? parseTheme(row.theme) : null;
      setBranding(row);
      setTheme(parsed);
      if (parsed) applyThemeToDocument(parsed, targetCompany);
      else clearDocumentTheme();

      let url: string | null = null;
      let expires = 0;
      if (row?.logo_path) {
        const cached = readCache(targetCompany);
        if (cached?.logoPath === row.logo_path && cached.logoUrl && cached.logoUrlExpires > Date.now() + 60_000) {
          url = cached.logoUrl;
          expires = cached.logoUrlExpires;
        } else {
          const { data: signed } = await supabase.storage
            .from(LOGO_BUCKET)
            .createSignedUrl(row.logo_path, LOGO_URL_TTL_SECONDS);
          if (seq !== loadSeq.current) return;
          url = signed?.signedUrl ?? null;
          expires = Date.now() + LOGO_URL_TTL_SECONDS * 1000;
        }
      }
      setLogoUrl(url);

      if (row) {
        writeCache({
          companyId: targetCompany,
          theme: parsed,
          logoPath: row.logo_path,
          logoUrl: url,
          logoUrlExpires: expires,
          updatedAt: row.updated_at,
        });
      } else {
        dropCache(targetCompany);
      }
    },
    []
  );

  useEffect(() => {
    const seq = ++loadSeq.current;
    // Always start from the SPACE HR identity so another company's colours never linger.
    clearDocumentTheme();
    setBranding(null);
    setTheme(null);
    setLogoUrl(null);

    if (!enabled || !companyId) {
      setReady(true);
      return;
    }

    // Fast path: cached theme for *this* company only.
    const cached = readCache(companyId);
    if (cached?.theme) {
      applyThemeToDocument(cached.theme, companyId);
      setTheme(cached.theme);
      if (cached.logoUrl && cached.logoUrlExpires > Date.now() + 60_000) setLogoUrl(cached.logoUrl);
      setReady(true);
    } else {
      setReady(false);
    }

    const timer = window.setTimeout(() => {
      if (seq === loadSeq.current) setReady(true);
    }, MAX_WAIT_MS);

    load(companyId, seq)
      .catch((err) => console.warn('Company branding error:', err))
      .finally(() => {
        window.clearTimeout(timer);
        if (seq === loadSeq.current) setReady(true);
      });

    return () => {
      window.clearTimeout(timer);
    };
  }, [enabled, companyId, profile?.id, load]);

  // Leaving the app (sign-out unmount) restores the platform identity.
  useEffect(() => () => clearDocumentTheme(), []);

  const reload = useCallback(async () => {
    if (!enabled || !companyId) return;
    const seq = ++loadSeq.current;
    await load(companyId, seq);
  }, [enabled, companyId, load]);

  // A branch can have its own logo: staff working in that branch see it instead of the company logo.
  const branchLogoPath = enabled ? branch?.logo_path ?? null : null;
  const [branchLogoUrl, setBranchLogoUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setBranchLogoUrl(null);
    if (!branchLogoPath) return;
    supabase.storage
      .from(LOGO_BUCKET)
      .createSignedUrl(branchLogoPath, LOGO_URL_TTL_SECONDS)
      .then(({ data }) => {
        if (!cancelled) setBranchLogoUrl(data?.signedUrl ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [branchLogoPath]);

  return (
    <CompanyBrandingContext.Provider value={{ branding, theme, logoUrl: branchLogoUrl ?? logoUrl, ready, enabled, reload }}>
      {children}
    </CompanyBrandingContext.Provider>
  );
}

export function useCompanyBranding() {
  const ctx = useContext(CompanyBrandingContext);
  if (!ctx) throw new Error('useCompanyBranding must be used inside CompanyBrandingProvider');
  return ctx;
}
