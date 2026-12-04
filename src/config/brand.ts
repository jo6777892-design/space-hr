// Centralized Brand & Logo Configuration for SPACE HR.
// To replace the logo across the entire application, simply replace
// `/public/brand/space-hr-logo.png` or update `logoUrl` below.

export const BRAND = {
  appName: (import.meta.env.VITE_APP_NAME as string | undefined) || 'SPACE HR',
  shortName: 'SPACE HR',
  taglineAr: 'منصة إدارة الموارد البشرية متعددة الشركات',
  taglineEn: 'Enterprise Multi-Tenant HR SaaS',
  logoUrl: `${import.meta.env.BASE_URL}brand/space-hr-logo.png`,
  // Set to true if using a temporary placeholder badge instead of an image file
  usePlaceholderBadge: false,
} as const;
