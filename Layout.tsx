import React, { useEffect, useState } from 'react';
import {
  Bell,
  Building2,
  CalendarCheck,
  Clock,
  CreditCard,
  Download,
  FileSpreadsheet,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  Wallet,
  X,
  CalendarDays,
  Package,
  AlertTriangle,
  Target,
  Plug,
  Fingerprint,
  Banknote,
} from 'lucide-react';
import { InstallBanner } from './src/components/InstallBanner';
import { PushPrompt } from './src/components/PushPrompt';
import { useAuth } from './AuthContext';
import { BrandLogo } from './src/components/BrandLogo';
import { canAccessPage, PageKey } from './src/config/rbac';
import { useTheme } from './src/hooks/useTheme';
import { useAdvancesEnabled } from './src/hooks/useAdvancesEnabled';
import { usePwaInstall } from './src/hooks/usePwaInstall';
import { useCompanyBranding } from './src/branding/CompanyBrandingContext';

export type { PageKey };

interface LayoutProps {
  activePage: PageKey;
  onNavigate: (page: PageKey) => void;
  unreadCount: number;
  children: React.ReactNode;
}

export function Layout({ activePage, onNavigate, unreadCount, children }: LayoutProps) {
  const { profile, company, branch, t, locale, setLocale, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { canInstall, promptInstall } = usePwaInstall();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { logoUrl: companyLogoUrl } = useCompanyBranding();
  const [logoFailed, setLogoFailed] = useState(false);
  useEffect(() => setLogoFailed(false), [companyLogoUrl]);

  const ar0 = locale === 'ar';
  useAdvancesEnabled(); // re-render when the accountant opens or closes advances
  const allNavItems: { key: PageKey; label: string; icon: React.ReactNode }[] = [
    { key: 'dashboard', label: t.nav.dashboard, icon: <LayoutDashboard className="w-5 h-5" /> },
    { key: 'platform', label: t.nav.platform, icon: <ShieldCheck className="w-5 h-5" /> },
    { key: 'employees', label: t.nav.employees, icon: <Users className="w-5 h-5" /> },
    { key: 'attendance', label: t.nav.attendance, icon: <Clock className="w-5 h-5" /> },
    { key: 'schedules', label: t.nav.schedules, icon: <CalendarDays className="w-5 h-5" /> },
    { key: 'violations', label: t.nav.violations, icon: <AlertTriangle className="w-5 h-5" /> },
    { key: 'sales', label: t.nav.sales, icon: <Target className="w-5 h-5" /> },
    { key: 'leaves', label: t.nav.leaves, icon: <CalendarCheck className="w-5 h-5" /> },
    { key: 'advances', label: ar0 ? 'السُّلف' : 'Salary advances', icon: <Banknote className="w-5 h-5" /> },
    { key: 'payroll', label: t.nav.payroll, icon: <Wallet className="w-5 h-5" /> },
    { key: 'reports', label: t.nav.reports, icon: <FileSpreadsheet className="w-5 h-5" /> },
    { key: 'subscription', label: t.nav.subscription, icon: <CreditCard className="w-5 h-5" /> },
    { key: 'integrations', label: t.nav.integrations, icon: <Plug className="w-5 h-5" /> },
    { key: 'inventory', label: t.nav.inventory, icon: <Package className="w-5 h-5" /> },
    { key: 'notifications', label: t.nav.notifications, icon: <Bell className="w-5 h-5" /> },
    { key: 'settings', label: t.nav.settings, icon: <Settings className="w-5 h-5" /> },
  ];

  const navItems = allNavItems.filter((item) => canAccessPage(profile?.role, item.key));
  const ar = locale === 'ar';
  // The platform owner and company owners manage; they do not punch.
  const canPunch = profile?.role !== 'owner' && profile?.role !== 'hr' && canAccessPage(profile?.role, 'dashboard');
  // Fixed app-style bar: Home · Leaves · [Punch] · Notifications · Account (skipping pages the role lacks).
  const bottomPick = (keys: PageKey[]) => keys.find((k) => canAccessPage(profile?.role, k));
  const bottomSide: { key: PageKey; label: string; icon: React.ReactNode }[] = [
    ...(profile?.role === 'hr'
      ? [bottomPick(['dashboard']), bottomPick(['employees']), bottomPick(['inventory']), bottomPick(['notifications']), bottomPick(['settings'])]
      : profile?.role === 'owner'
      ? [bottomPick(['dashboard']), bottomPick(['platform']), bottomPick(['employees']), bottomPick(['notifications']), bottomPick(['settings'])]
      : [bottomPick(['dashboard']), bottomPick(['leaves', 'attendance']), bottomPick(['notifications']), bottomPick(['settings'])]),
  ]
    .filter((k): k is PageKey => Boolean(k))
    .map((key) => {
      const item = allNavItems.find((n) => n.key === key)!;
      const short: Partial<Record<PageKey, string>> = {
        dashboard: ar ? 'الرئيسية' : 'Home',
        leaves: ar ? 'الإجازات' : 'Leaves',
        notifications: ar ? 'الإشعارات' : 'Alerts',
        settings: ar ? 'حسابي' : 'Account',
        employees: ar ? 'الفروع' : 'Branches',
        inventory: ar ? 'المخزن' : 'Inventory',
        platform: ar ? 'المنصة' : 'Platform',
      };
      return { key, label: short[key] || item.label.split(' ')[0], icon: item.icon };
    });

  const handleNav = (key: PageKey) => {
    onNavigate(key);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goPunch = () => {
    handleNav('dashboard');
    window.setTimeout(() => document.getElementById('punch-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
  };

  const activeItem = navItems.find((n) => n.key === activePage);

  return (
    <div className="min-h-screen flex bg-silver-50 dark:bg-charcoal-950 text-charcoal-900 dark:text-silver-100 transition-colors">
      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-charcoal-950/60 backdrop-blur-xs z-30 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 start-0 z-40 w-72 bg-charcoal-900 text-silver-100 border-e border-charcoal-700 flex flex-col transition-transform duration-200 ${
          mobileOpen ? 'translate-x-0' : 'max-lg:hidden'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-charcoal-700">
          <BrandLogo size="sm" tone="onDark" />
          <button
            type="button"
            className="lg:hidden p-1.5 rounded-lg text-silver-400 hover:text-white hover:bg-charcoal-800"
            onClick={() => setMobileOpen(false)}
            aria-label="Close menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Company & Branch context badge */}
        <div className="px-4 py-3 border-b border-charcoal-700/80 bg-charcoal-800/60">
          <div className="flex items-center gap-2 text-xs text-gold-400 font-semibold">
            {companyLogoUrl && !logoFailed ? (
              <span className="w-8 h-8 shrink-0 rounded-lg bg-white p-0.5 flex items-center justify-center overflow-hidden">
                <img
                  src={companyLogoUrl}
                  alt=""
                  onError={() => setLogoFailed(true)}
                  className="max-w-full max-h-full object-contain"
                />
              </span>
            ) : (
              <Building2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">{company?.name || t.appTitle}</span>
          </div>
          {branch && (
            <div className="text-[11px] text-silver-400 mt-0.5 truncate ps-5">
              {branch.name}
            </div>
          )}
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const active = activePage === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleNav(item.key)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition ${
                  active
                    ? 'bg-gold-500 text-charcoal-950 font-semibold shadow-sm'
                    : 'text-silver-300 hover:bg-charcoal-800 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  {item.icon}
                  {item.label}
                </span>
                {item.key === 'notifications' && unreadCount > 0 && (
                  <span
                    className={`px-2 py-0.5 text-xs rounded-full font-bold ${
                      active ? 'bg-charcoal-900 text-gold-400' : 'bg-gold-500 text-charcoal-950'
                    }`}
                  >
                    {unreadCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-charcoal-700 space-y-3">
          {canInstall && (
            <button
              type="button"
              onClick={promptInstall}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-gold-500/15 border border-gold-500/40 text-gold-400 text-xs font-semibold hover:bg-gold-500/25 transition"
            >
              <Download className="w-4 h-4" />
              {t.common.installApp}
            </button>
          )}
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 text-xs">
              <div className="font-semibold text-white truncate">{profile?.full_name}</div>
              <div className="text-gold-400 text-[11px] truncate">
                {profile ? t.roles[profile.role] : ''}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-charcoal-700 bg-charcoal-800 text-sm text-silver-200 hover:bg-charcoal-700 transition"
          >
            <LogOut className="w-4 h-4" />
            {t.auth.signOut}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 pb-24 lg:pb-0">
        <header className="sticky top-0 z-20 h-16 bg-white/95 dark:bg-charcoal-900/95 backdrop-blur border-b border-silver-200 dark:border-charcoal-700 px-4 sm:px-6 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-silver-200 dark:border-charcoal-700 text-charcoal-700 dark:text-silver-200"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <BrandLogo size="sm" showText={false} className="lg:hidden" />
            <h2 className="flex items-center gap-2 font-bold text-charcoal-900 dark:text-silver-50 text-base sm:text-lg truncate">
              <span className="hidden sm:inline-flex w-8 h-8 rounded-lg bg-gold-500/15 text-gold-600 dark:text-gold-400 items-center justify-center">
                {activeItem?.icon}
              </span>
              {activeItem?.label}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-xl border border-silver-200 dark:border-charcoal-700 hover:bg-silver-100 dark:hover:bg-charcoal-800 text-charcoal-700 dark:text-gold-400 transition"
              title={theme === 'dark' ? t.common.lightMode : t.common.darkMode}
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl border border-silver-200 dark:border-charcoal-700 hover:bg-silver-100 dark:hover:bg-charcoal-800 transition"
            >
              <Globe className="w-4 h-4 text-gold-500" />
              {locale === 'ar' ? 'EN' : 'عربي'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="relative p-2 rounded-xl border border-silver-200 dark:border-charcoal-700 hover:bg-silver-100 dark:hover:bg-charcoal-800 text-charcoal-700 dark:text-silver-200 transition"
              aria-label={t.nav.notifications}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -end-1 w-4 h-4 rounded-full bg-gold-500 text-charcoal-950 font-bold text-[10px] flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>
          </div>
        </header>

        {company?.status === 'suspended' && (
          <div className="bg-rose-600 text-white text-xs sm:text-sm px-4 py-2.5 text-center font-medium">
            {locale === 'ar'
              ? 'تم تعليق حساب الشركة مؤقتاً. يرجى التواصل مع إدارة منصة SPACE HR.'
              : 'This company account is currently suspended. Please contact SPACE HR support.'}
          </div>
        )}

        <main key={activePage} className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto animate-page-in">
          <InstallBanner />
          <PushPrompt />
          {children}
        </main>
      </div>

      {/* Mobile bottom app bar */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-20 bg-white/95 dark:bg-charcoal-900/95 backdrop-blur border-t border-silver-200 dark:border-charcoal-700 px-2 pt-1.5 flex items-end justify-around no-print"
        style={{ paddingBottom: 'max(0.375rem, env(safe-area-inset-bottom))' }}
      >
        {bottomSide.map((item, index) => {
          const active = activePage === item.key;
          const button = (
            <button
              key={item.key}
              type="button"
              onClick={() => handleNav(item.key)}
              className={`relative flex-1 flex flex-col items-center gap-0.5 py-1 rounded-xl text-[11px] font-medium transition ${
                active ? 'text-gold-600 dark:text-gold-400 font-bold' : 'text-silver-500 dark:text-silver-400'
              }`}
            >
              {item.icon}
              <span className="truncate max-w-[72px]">{item.label}</span>
              {active && <span className="absolute -top-1.5 w-6 h-1 rounded-full bg-gold-500" />}
              {item.key === 'notifications' && unreadCount > 0 && (
                <span className="absolute top-0 start-1/2 ms-1.5 min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white font-bold text-[10px] flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          );
          if (canPunch && index === 1) {
            return [
              button,
              <button
                key="punch"
                type="button"
                onClick={goPunch}
                aria-label={ar ? 'ابصم' : 'Punch'}
                className="flex-1 flex flex-col items-center -mt-6 text-[11px] font-bold text-charcoal-900 dark:text-silver-100"
              >
                <span className="w-14 h-14 rounded-full bg-gradient-to-br from-gold-400 to-gold-600 text-charcoal-950 shadow-lg ring-4 ring-white dark:ring-charcoal-900 flex items-center justify-center active:scale-95 transition">
                  <Fingerprint className="w-7 h-7" />
                </span>
                <span className="mt-0.5">{ar ? 'ابصم' : 'Punch'}</span>
              </button>,
            ];
          }
          return button;
        })}
      </nav>
    </div>
  );
}
