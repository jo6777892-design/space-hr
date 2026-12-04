// One place for how numbers, money and dates look. Latin digits everywhere (also in Arabic) so
// money, codes and phone numbers never mix ١٢٣ with 123.

const loc = (ar: boolean) => (ar ? 'ar-EG-u-nu-latn' : 'en-GB');

export const fmtNumber = (value: number | string | null | undefined, digits = 2) =>
  value == null || value === '' || Number.isNaN(Number(value))
    ? '—'
    : Number(value).toLocaleString('en-US', { maximumFractionDigits: digits });

/** 12,500 ج.م  /  EGP 12,500 */
export const fmtMoney = (value: number | string | null | undefined, ar: boolean, currency = 'EGP') => {
  if (value == null || value === '' || Number.isNaN(Number(value))) return '—';
  const n = fmtNumber(value, 2);
  if (currency === 'EGP') return ar ? `${n} ج.م` : `EGP ${n}`;
  return `${n} ${currency}`;
};

const toDate = (value: string | Date) =>
  value instanceof Date ? value : /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);

/** الخميس 4 ديسمبر  /  Thu 4 Dec (year added when it is not the current year). */
export const fmtDate = (value: string | Date | null | undefined, ar: boolean, opts: { weekday?: boolean } = {}) => {
  if (!value) return '—';
  const d = toDate(value);
  if (Number.isNaN(d.getTime())) return '—';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(loc(ar), {
    weekday: opts.weekday === false ? undefined : ar ? 'long' : 'short',
    day: 'numeric',
    month: ar ? 'long' : 'short',
    year: sameYear ? undefined : 'numeric',
  });
};

export const fmtTime = (value: string | Date | null | undefined, ar: boolean, timeZone?: string) => {
  if (!value) return '—';
  const d = toDate(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(loc(ar), { hour: '2-digit', minute: '2-digit', timeZone });
};

/** الخميس 4 ديسمبر، 09:15 م */
export const fmtDateTime = (value: string | Date | null | undefined, ar: boolean, timeZone?: string) => {
  if (!value) return '—';
  const d = toDate(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${fmtDate(d, ar)}، ${fmtTime(d, ar, timeZone)}`.replace('، ', ar ? '، ' : ', ');
};

/** 2:35 → "2 س 35 د" / "2h 35m" */
export const fmtDuration = (ms: number, ar: boolean) => {
  const total = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return ar ? `${h} س ${m.toString().padStart(2, '0')} د` : `${h}h ${m.toString().padStart(2, '0')}m`;
};
