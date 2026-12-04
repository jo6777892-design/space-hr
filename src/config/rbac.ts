import { AppRole } from '../../database';

export type PageKey =
  | 'dashboard'
  | 'platform'
  | 'employees'
  | 'attendance'
  | 'schedules'
  | 'inventory'
  | 'leaves'
  | 'payroll'
  | 'reports'
  | 'subscription'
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
    'leaves',
    'payroll',
    'reports',
    'subscription',
    'inventory',
    'notifications',
    'settings',
  ],
  accountant: [
    'dashboard',
    'attendance',
    'payroll',
    'reports',
    'subscription',
    'inventory',
    'notifications',
    'settings',
  ],
  manager: [
    'dashboard',
    'employees',
    'attendance',
    'schedules',
    'leaves',
    'reports',
    'inventory',
    'notifications',
    'settings',
  ],
  employee: [
    'dashboard',
    'attendance',
    'schedules',
    'leaves',
    'payroll',
    'inventory',
    'notifications',
    'settings',
  ],
};

export function canAccessPage(role: AppRole | undefined | null, page: PageKey): boolean {
  if (!role) return false;
  return ROLE_ALLOWED_PAGES[role]?.includes(page) ?? false;
}

export function getDefaultPageForRole(role: AppRole | undefined | null): PageKey {
  if (role === 'owner') return 'platform';
  return 'dashboard';
}
