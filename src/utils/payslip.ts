// Branded payslip, printed through a hidden iframe so the browser's "Save as PDF" keeps proper
// Arabic shaping (PDF libraries mangle Arabic). Works on phones too (Print → Save as PDF / Share).

export interface PayslipData {
  ar: boolean;
  companyName: string;
  logoUrl?: string | null;
  employeeName: string;
  employeeCode?: string | null;
  jobTitle?: string | null;
  branchName?: string | null;
  periodLabel: string;
  earnings: [string, string][];
  deductions: [string, string][];
  net: string;
  note?: string;
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);

export function payslipHtml(d: PayslipData) {
  const t = (ar: string, en: string) => (d.ar ? ar : en);
  const rows = (list: [string, string][]) =>
    list.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="v">${esc(v)}</td></tr>`).join('');
  const brand = `${location.origin}${import.meta.env.BASE_URL}brand/logo-light.png`;
  return `<!doctype html><html lang="${d.ar ? 'ar' : 'en'}" dir="${d.ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">
<title>${esc(t('كشف مرتب', 'Payslip'))} - ${esc(d.employeeName)} - ${esc(d.periodLabel)}</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600;700&display=swap" rel="stylesheet">
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: 'IBM Plex Sans Arabic', system-ui, sans-serif; color: #0F172A; margin: 0; font-variant-numeric: tabular-nums; }
  .head { display: flex; align-items: center; justify-content: space-between; border-bottom: 3px solid #C5932A; padding-bottom: 14px; }
  .head img { max-height: 56px; max-width: 180px; object-fit: contain; }
  .title { text-align: end; }
  .title h1 { margin: 0; font-size: 22px; }
  .title p { margin: 4px 0 0; color: #64748B; font-size: 13px; }
  .who { margin: 18px 0; display: grid; grid-template-columns: 1fr 1fr; gap: 6px 24px; font-size: 13px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 10px; padding: 12px 16px; }
  .who b { color: #0F172A; }
  .who span { color: #64748B; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
  h2 { font-size: 14px; margin: 0 0 6px; padding: 6px 10px; border-radius: 8px; }
  .earn h2 { background: #ECFDF5; color: #047857; }
  .ded h2 { background: #FFF1F2; color: #BE123C; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  td { padding: 7px 10px; border-bottom: 1px solid #E2E8F0; }
  td.v { text-align: end; font-weight: 600; white-space: nowrap; }
  .net { margin-top: 18px; display: flex; justify-content: space-between; align-items: center; background: #0F172A; color: #fff; border-radius: 12px; padding: 14px 18px; font-size: 18px; font-weight: 700; }
  .net .amt { color: #E0B44C; font-size: 22px; }
  .foot { margin-top: 26px; display: flex; justify-content: space-between; align-items: flex-end; font-size: 11px; color: #64748B; }
  .sig { width: 200px; border-top: 1px solid #94A3B8; padding-top: 6px; text-align: center; }
  .powered { display: flex; align-items: center; gap: 6px; }
  .powered img { height: 18px; }
</style></head><body>
  <div class="head">
    ${d.logoUrl ? `<img src="${esc(d.logoUrl)}" alt="">` : `<strong style="font-size:20px">${esc(d.companyName)}</strong>`}
    <div class="title"><h1>${esc(t('كشف مرتب', 'Payslip'))}</h1><p>${esc(d.companyName)} · ${esc(d.periodLabel)}</p></div>
  </div>
  <div class="who">
    <div><span>${esc(t('الموظف', 'Employee'))}: </span><b>${esc(d.employeeName)}</b></div>
    <div><span>${esc(t('الكود', 'Code'))}: </span><b>${esc(d.employeeCode || '—')}</b></div>
    <div><span>${esc(t('الوظيفة', 'Job title'))}: </span><b>${esc(d.jobTitle || '—')}</b></div>
    <div><span>${esc(t('الفرع', 'Branch'))}: </span><b>${esc(d.branchName || '—')}</b></div>
  </div>
  <div class="cols">
    <div class="earn"><h2>${esc(t('الاستحقاقات', 'Earnings'))}</h2><table>${rows(d.earnings)}</table></div>
    <div class="ded"><h2>${esc(t('الخصومات', 'Deductions'))}</h2><table>${rows(d.deductions)}</table></div>
  </div>
  <div class="net"><span>${esc(t('صافي المرتب', 'Net salary'))}</span><span class="amt">${esc(d.net)}</span></div>
  ${d.note ? `<p style="font-size:11px;color:#64748B;margin-top:10px">${esc(d.note)}</p>` : ''}
  <div class="foot">
    <div class="powered"><img src="${brand}" alt=""> <span>${esc(t('صادر من منصة SPACE HR', 'Issued by SPACE HR'))} · ${esc(new Date().toLocaleDateString(d.ar ? 'ar-EG-u-nu-latn' : 'en-GB'))}</span></div>
    <div class="sig">${esc(t('توقيع المحاسب', 'Accountant signature'))}</div>
  </div>
</body></html>`;
}

export function printPayslip(d: PayslipData) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', width: '0', height: '0', border: '0', right: '0', bottom: '0' });
  document.body.appendChild(frame);
  const doc = frame.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(payslipHtml(d));
  doc.close();
  const go = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    window.setTimeout(() => frame.remove(), 60000);
  };
  // Wait for the font and logo so the PDF is not printed half-styled.
  const fonts = (doc as Document & { fonts?: { ready: Promise<unknown> } }).fonts;
  Promise.race([
    Promise.all([fonts ? fonts.ready : Promise.resolve(), ...Array.from(doc.images).map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })))]),
    new Promise((r) => window.setTimeout(r, 2500)),
  ]).then(go);
}

export function shareSummaryOnWhatsApp(d: PayslipData) {
  const text = `${d.ar ? 'كشف مرتب' : 'Payslip'} ${d.periodLabel} — ${d.employeeName}\n${d.ar ? 'صافي المرتب' : 'Net'}: ${d.net}\n${d.companyName}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
}
