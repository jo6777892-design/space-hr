// Sales contact and developer credit, shown on the landing, login and subscription pages.
export const SALES_WHATSAPP = '201105100358'; // 01105100358 (Egypt)
export const SALES_PHONE_DISPLAY = '01105100358';
export const DEVELOPER = { handle: '@forme', url: 'https://forme.jo6777892.workers.dev/#home' };

export const whatsappLink = (text: string) => `https://wa.me/${SALES_WHATSAPP}?text=${encodeURIComponent(text)}`;

export const bookingMessage = (ar: boolean, plan?: string, cycle?: 'monthly' | 'annual') =>
  ar
    ? `أهلاً، عايز أحجز شركتي على SPACE HR${plan ? ` — باقة ${plan}${cycle ? (cycle === 'annual' ? ' (سنوي)' : ' (شهري)') : ''}` : ''}.`
    : `Hi, I'd like to book my company on SPACE HR${plan ? ` — ${plan} plan${cycle ? ` (${cycle})` : ''}` : ''}.`;
