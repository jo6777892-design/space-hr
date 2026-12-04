import { AppRole } from '../../database';
import { advancesEnabledNow } from '../hooks/useAdvancesEnabled';

export type PageKey =
  | 'dashboard'
  | 'platform'
  | 'employees'
  | 'attendance'
  | 'schedules'
  | 'violations'
  | 'sales'
  | 'inventory'
  | 'leaves'
  | 'advances'
  | 'payroll'
  | 'reports'
  | 'subscription'
  | 'integrations'
  | 'notifications'
  | 'settings';

export const ROLE_ALLOWED_PAGES: Record<AppRole, PageKey[]> = {
  owner: [
    'dashboard',
    'platform',
    'employees',
    'attendance',
    'leaves',
    'payroll',
    'reports',
    'subscription',
    'notifications',
    'settings',
  ],
  hr: [
    'dashboard',
    'employees',
    'attendance',
    'schedules',
    'violations',
    'sales',
    'leaves',
    'advances',
    'payroll',
    'reports',
    'subscription',
    'integrations',
    'inventory',
    'notifications',
    'settings',
  ],
  accountant: [
    'dashboard',
    'attendance',
    'violations',
    'sales',
    'leaves',
    'advances',
    'payroll',
    'reports',
    'subscription',
    'integrations',
    'inventory',
    'notifications',
    'settings',
  ],
  manager: [
    'dashboard',
    'employees',
    'attendance',
    'schedules',
    'violations',
    'sales',
    'leaves',
    'advances',
    'reports',
    'inventory',
    'notifications',
    'settings',
  ],
  cashier: [
    'dashboard',
    'attendance',
    'schedules',
    'violations',
    'sales',
    'leaves',
    'advances',
    'payroll',
    'notifications',
    'settings',
  ],
  employee: [
    'dashboard',
    'attendance',
    'schedules',
    'violations',
    'leaves',
    'advances',
    'payroll',
    'inventory',
    'notifications',
    'settings',
  ],
};

export function canAccessPage(role: AppRole | undefined | null, page: PageKey): boolean {
  if (!role) return false;
  // The accountant always sees the advances page (to open or close it); others only while it is open.
  if (page === 'advances' && role !== 'accountant' && !advancesEnabledNow()) return false;
  return ROLE_ALLOWED_PAGES[role]?.includes(page) ?? false;
}

export function getDefaultPageForRole(role: AppRole | undefined | null): PageKey {
  if (role === 'owner') return 'platform';
  return 'dashboard';
}
