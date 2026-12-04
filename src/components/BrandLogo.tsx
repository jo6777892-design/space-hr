import { useState } from 'react';
import { BRAND } from '../config/brand';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showText?: boolean;
  className?: string;
}

export function BrandLogo({ size = 'md', showText = true, className = '' }: BrandLogoProps) {
  const [imgError, setImgError] = useState(false);

  const imgSizes = {
    sm: 'h-7 w-auto',
    md: 'h-9 w-auto',
    lg: 'h-14 w-auto',
  };

  if (BRAND.usePlaceholderBadge || imgError) {
    return (
      <div className={`inline-flex items-center gap-2.5 ${className}`}>
        <div className="w-9 h-9 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-gold-400 dark:text-charcoal-950 font-extrabold text-sm flex items-center justify-center border border-gold-500/40 shadow-sm shrink-0">
          SH
        </div>
        {showText && (
          <span className="font-extrabold tracking-tight text-charcoal-900 dark:text-silver-50">
            SPACE <span className="text-gold-500">HR</span>
          </span>
        )}
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center gap-2.5 ${className}`}>
      <div className="bg-white rounded-xl px-2 py-1 border border-silver-200 dark:border-charcoal-700 shadow-sm inline-flex items-center">
        <img
          src={BRAND.logoUrl}
          alt={BRAND.appName}
          onError={() => setImgError(true)}
          className={`${imgSizes[size]} object-contain select-none`}
        />
      </div>
    </div>
  );
}
