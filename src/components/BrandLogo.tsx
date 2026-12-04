import { BRAND } from '../config/brand';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  /** false = the symbol only (S + orbit + star). */
  showText?: boolean;
  /** 'auto' follows light / dark mode; 'onDark' always uses the white version (dark sidebar). */
  tone?: 'auto' | 'onDark';
  className?: string;
}

const base = `${import.meta.env.BASE_URL}brand/`;

export function BrandLogo({ size = 'md', showText = true, tone = 'auto', className = '' }: BrandLogoProps) {
  const heights = showText
    ? { sm: 'h-8', md: 'h-10', lg: 'h-16' }
    : { sm: 'h-8', md: 'h-10', lg: 'h-14' };
  const kind = showText ? 'logo' : 'mark';
  const cls = `${heights[size]} w-auto object-contain select-none`;

  if (tone === 'onDark') {
    return (
      <span className={`inline-flex items-center ${className}`}>
        <img src={`${base}${kind}-dark.png`} alt={BRAND.appName} className={cls} draggable={false} />
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center ${className}`}>
      <img src={`${base}${kind}-light.png`} alt={BRAND.appName} className={`${cls} dark:hidden`} draggable={false} />
      <img src={`${base}${kind}-dark.png`} alt={BRAND.appName} className={`${cls} hidden dark:block`} draggable={false} />
    </span>
  );
}
