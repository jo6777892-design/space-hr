import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { useAuth } from '../../AuthContext';
import { usePwaInstall } from '../hooks/usePwaInstall';
import { BrandLogo } from './BrandLogo';

const KEY = 'space_hr_install_banner_dismissed';

/** "Install the app" card for phones: one-tap install on Android, Share → Add to Home Screen on iPhone. */
export function InstallBanner() {
  const { locale } = useAuth();
  const ar = locale === 'ar';
  const { canInstall, isInstalled, isIos, promptInstall } = usePwaInstall();
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(KEY) === '1';
    } catch {
      return false;
    }
  });

  const isPhone = typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches;
  if (dismissed || isInstalled || !isPhone || (!canInstall && !isIos)) return null;

  const close = () => {
    setDismissed(true);
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="mb-4 rounded-2xl bg-charcoal-900 text-white p-3 flex items-center gap-3 shadow-lg no-print">
      <span className="w-11 h-11 shrink-0 rounded-xl bg-charcoal-800 flex items-center justify-center">
        <BrandLogo size="sm" showText={false} tone="onDark" />
      </span>
      <div className="flex-1 min-w-0 text-xs">
        <div className="font-bold text-sm">{ar ? 'ثبّت تطبيق SPACE HR' : 'Install SPACE HR'}</div>
        <div className="text-silver-300 mt-0.5">
          {isIos && !canInstall ? (
            <span className="inline-flex items-center gap-1 flex-wrap">
              {ar ? 'اضغط' : 'Tap'} <Share className="w-3.5 h-3.5" /> {ar ? 'ثم "إضافة إلى الشاشة الرئيسية"' : 'then "Add to Home Screen"'}
            </span>
          ) : ar ? (
            'أيقونة على شاشتك وفتح أسرع من غير المتصفح'
          ) : (
            'An icon on your home screen, opens faster'
          )}
        </div>
      </div>
      {canInstall && (
        <button
          type="button"
          onClick={async () => {
            if (await promptInstall()) close();
          }}
          className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-gold-500 text-charcoal-950 text-xs font-bold"
        >
          <Download className="w-4 h-4" />
          {ar ? 'تثبيت' : 'Install'}
        </button>
      )}
      <button type="button" onClick={close} aria-label={ar ? 'إغلاق' : 'Close'} className="shrink-0 p-1.5 rounded-lg text-silver-400 hover:text-white">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
