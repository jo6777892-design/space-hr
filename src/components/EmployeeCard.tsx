import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { BadgeCheck } from 'lucide-react';
import { useAuth } from '../../AuthContext';
import { useCompanyBranding } from '../branding/CompanyBrandingContext';
import { Avatar } from './Feedback';
import { BrandLogo } from './BrandLogo';

/** Digital staff ID card with a QR code (company code + employee code, no personal data). */
export function EmployeeCard() {
  const { profile, employee, company, branch, locale, t } = useAuth();
  const { logoUrl } = useCompanyBranding();
  const ar = locale === 'ar';
  const [qr, setQr] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  const payload = employee && company ? `SPACEHR:${company.code || company.id}:${employee.employee_code}` : null;

  useEffect(() => {
    if (!payload) return;
    QRCode.toDataURL(payload, { margin: 1, width: 240, errorCorrectionLevel: 'M', color: { dark: '#0F172A', light: '#FFFFFF' } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [payload]);

  if (!employee || !profile) return null;

  return (
    <div className="space-y-2">
      <h3 className="font-bold text-sm text-charcoal-900 dark:text-silver-100">{ar ? 'كارت الموظف' : 'Employee card'}</h3>
      <div className="relative max-w-sm aspect-[1.6/1] rounded-3xl overflow-hidden bg-gradient-to-br from-charcoal-900 via-charcoal-800 to-charcoal-900 text-white shadow-2xl border border-charcoal-700 p-5 flex flex-col justify-between">
        <div className="absolute -top-16 -end-16 w-56 h-56 rounded-full bg-gold-500/20 blur-3xl" />
        <div className="absolute bottom-0 inset-x-0 h-1.5 bg-gradient-to-r from-gold-400 via-gold-500 to-gold-600" />
        <div className="relative flex items-center justify-between gap-2">
          {logoUrl && !logoFailed ? (
            <span className="h-9 max-w-[120px] rounded-lg bg-white px-2 flex items-center">
              <img src={logoUrl} alt="" onError={() => setLogoFailed(true)} className="max-h-7 object-contain" />
            </span>
          ) : (
            <span className="text-sm font-bold truncate">{company?.name}</span>
          )}
          <BrandLogo size="sm" showText={false} tone="onDark" />
        </div>
        <div className="relative flex items-end justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <Avatar name={employee.full_name} size="lg" />
            <div className="font-extrabold text-lg leading-tight truncate pt-1">{employee.full_name}</div>
            <div className="text-xs text-gold-400 truncate">
              {[employee.job_title, t.roles[profile.role]].filter(Boolean).join(' · ')}
            </div>
            <div className="text-[11px] text-silver-300 truncate">
              {branch?.name ? `${branch.name} · ` : ''}
              <span dir="ltr" className="font-mono">{employee.employee_code}</span>
            </div>
          </div>
          {qr && (
            <div className="shrink-0 bg-white rounded-xl p-1.5 shadow-lg">
              <img src={qr} alt={ar ? 'كود QR للموظف' : 'Employee QR code'} className="w-20 h-20" />
            </div>
          )}
        </div>
      </div>
      <p className="text-[11px] text-silver-500 inline-flex items-center gap-1">
        <BadgeCheck className="w-3.5 h-3.5 text-emerald-600" />
        {ar ? `صالح طالما حسابك نشط في ${company?.name || ''}.` : `Valid while your account is active at ${company?.name || ''}.`}
      </p>
    </div>
  );
}
