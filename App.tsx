import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './AuthContext';
import { AuthPage } from './AuthPage';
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
import { CompanyBrandingProvider, useCompanyBranding } from './src/branding/CompanyBrandingContext';

function AppShell() {
  const { session, profile, loading, t, needsPassword } = useAuth();
  const { ready: brandingReady } = useCompanyBranding();
  const [activePage, setActivePage] = useState<PageKey>('dashboard');
  const [unreadCount, setUnreadCount] = useState(0);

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
      if (!canAccessPage(profile.role, activePage)) {
        setActivePage(getDefaultPageForRole(profile.role));
      }
    }
  }, [profile]);

  const handleNavigate = (page: PageKey) => {
    if (canAccessPage(profile?.role, page)) {
      setActivePage(page);
    }
  };

  if (loading || (profile && !brandingReady)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-silver-50 dark:bg-charcoal-950 text-silver-500 text-sm">
        {t.common.loading}
      </div>
    );
  }

  if (session && needsPassword) {
    return <SetPasswordPage />;
  }

  if (!session || !profile) {
    return <AuthPage />;
  }

  const safePage = canAccessPage(profile.role, activePage)
    ? activePage
    : getDefaultPageForRole(profile.role);

  return (
    <DeviceGate>
    <Layout activePage={safePage} onNavigate={handleNavigate} unreadCount={unreadCount}>
      {safePage === 'dashboard' && <DashboardPage onNavigate={handleNavigate} />}
      {safePage === 'platform' && <PlatformOwnerPage />}
      {safePage === 'employees' && <EmployeesPage />}
      {safePage === 'attendance' && <AttendancePage />}
      {safePage === 'schedules' && <SchedulesPage />}
      {safePage === 'violations' && <ViolationsPage />}
      {safePage === 'sales' && <SalesPage />}
      {safePage === 'leaves' && <LeavesPage />}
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
      </CompanyBrandingProvider>
    </AuthProvider>
  );
}
