import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './AuthContext';
import { AuthPage, AuthTab } from './AuthPage';
import { LandingPage } from './src/pages/LandingPage';
import { Layout } from './Layout';
import { DashboardPage } from './DashboardPage';
import { EmployeesPage } from './EmployeesPage';
import { AttendancePage } from './AttendancePage';
import { LeavesPage } from './LeavesPage';
import { PayrollPage } from './PayrollPage';
import { ReportsPage } from './ReportsPage';
import { NotificationsPage } from './NotificationsPage';
import { SchedulesPage } from './SchedulesPage';
import { InventoryPage } from './InventoryPage';
import { ViolationsPage } from './ViolationsPage';
import { SalesPage } from './SalesPage';
import { IntegrationsPage } from './IntegrationsPage';
import { DeviceGate } from './src/components/DeviceGate';
import { SetPasswordPage } from './SetPasswordPage';
import { PlatformOwnerPage } from './src/pages/PlatformOwnerPage';
import { CompanySubscriptionPage } from './src/pages/CompanySubscriptionPage';
import { ProfileSettingsPage } from './src/pages/ProfileSettingsPage';
import { canAccessPage, getDefaultPageForRole, PageKey } from './src/config/rbac';
import { supabase } from './supabase';
import { refreshAdvancesEnabled, useAdvancesEnabled } from './src/hooks/useAdvancesEnabled';
import { AdvancesPage } from './AdvancesPage';
import { Toaster } from './src/components/Toast';
import { BrandLogo } from './src/components/BrandLogo';
import { CompanyBrandingProvider, useCompanyBranding } from './src/branding/CompanyBrandingContext';

function AppShell() {
  const { session, profile, loading, t, needsPassword } = useAuth();
  const { ready: brandingReady } = useCompanyBranding();
  const [activePage, setActivePage] = useState<PageKey>('dashboard');
  const [unreadCount, setUnreadCount] = useState(0);
  // Landing page for first-time visitors; people who signed in on this device, and the installed app, go straight to sign-in.
  const [authTab, setAuthTab] = useState<AuthTab | null>(() => {
    try {
      const standalone = window.matchMedia('(display-mode: standalone)').matches;
      const authLink = /token_hash=|access_token=|error_description=/.test(window.location.search + window.location.hash);
      if (standalone || authLink || localStorage.getItem('space_hr_signed_in_before') === '1') return 'login';
    } catch {
      /* ignore */
    }
    return null;
  });
  useEffect(() => {
    if (session) {
      try {
        localStorage.setItem('space_hr_signed_in_before', '1');
      } catch {
        /* ignore */
      }
    }
  }, [session]);

  const loadUnread = async () => {
    if (!session?.user?.id) return;
    const { count } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('is_read', false);
    setUnreadCount(count || 0);
  };

  useEffect(() => {
    if (profile) {
      loadUnread();
      refreshAdvancesEnabled();
      if (!canAccessPage(profile.role, activePage)) {
        setActivePage(getDefaultPageForRole(profile.role));
      }
    }
  }, [profile]);

  useAdvancesEnabled();

  const handleNavigate = (page: PageKey) => {
    if (canAccessPage(profile?.role, page)) {
      setActivePage(page);
    }
  };

  if (loading || (profile && !brandingReady)) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-5 bg-silver-50 dark:bg-charcoal-950">
        <BrandLogo size="lg" className="animate-pulse" />
        <div className="w-40 h-1 rounded-full bg-silver-200 dark:bg-charcoal-800 overflow-hidden">
          <div className="h-full w-1/3 rounded-full bg-gold-500 animate-[page-in_0.9s_ease-in-out_infinite_alternate]" />
        </div>
        <span className="sr-only">{t.common.loading}</span>
      </div>
    );
  }

  if (session && needsPassword) {
    return <SetPasswordPage />;
  }

  if (!session && !authTab) {
    return <LandingPage onLogin={() => setAuthTab('login')} onRequestDemo={() => setAuthTab('register_company')} />;
  }

  if (!session || !profile) {
    return <AuthPage key={authTab || 'login'} initialTab={authTab || 'login'} onBack={session ? undefined : () => setAuthTab(null)} />;
  }

  const safePage = canAccessPage(profile.role, activePage)
    ? activePage
    : getDefaultPageForRole(profile.role);

  return (
    <DeviceGate>
    <Layout activePage={safePage} onNavigate={handleNavigate} unreadCount={unreadCount}>
      {safePage === 'dashboard' && <DashboardPage onNavigate={handleNavigate} />}
      {safePage === 'platform' && <PlatformOwnerPage />}
      {safePage === 'employees' && <EmployeesPage onNavigate={handleNavigate} />}
      {safePage === 'attendance' && <AttendancePage />}
      {safePage === 'schedules' && <SchedulesPage />}
      {safePage === 'violations' && <ViolationsPage />}
      {safePage === 'sales' && <SalesPage />}
      {safePage === 'leaves' && <LeavesPage />}
      {safePage === 'advances' && <AdvancesPage />}
      {safePage === 'payroll' && <PayrollPage />}
      {safePage === 'reports' && <ReportsPage />}
      {safePage === 'subscription' && <CompanySubscriptionPage />}
      {safePage === 'inventory' && <InventoryPage />}
      {safePage === 'notifications' && <NotificationsPage onUpdated={loadUnread} />}
      {safePage === 'settings' && <ProfileSettingsPage />}
      {safePage === 'integrations' && <IntegrationsPage />}
    </Layout>
    </DeviceGate>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <CompanyBrandingProvider>
        <AppShell />
        <Toaster />
      </CompanyBrandingProvider>
    </AuthProvider>
  );
}
