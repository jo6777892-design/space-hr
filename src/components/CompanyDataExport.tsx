import { useState } from 'react';
import { DatabaseBackup, Download } from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { buildWorkbook, downloadFile } from '../utils/exportWorkbook';
import { toast } from './Toast';

/** Company owner: download every record of the company as one Excel file (one sheet per table). */
export function CompanyDataExport() {
  const { profile, locale } = useAuth();
  const ar = locale === 'ar';
  const [busy, setBusy] = useState(false);
  if (profile?.role !== 'hr') return null;

  const run = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc('export_company_data');
    setBusy(false);
    if (error || !data) {
      toast((ar ? 'تعذر تجهيز الملف: ' : 'Could not prepare the file: ') + (error?.message || ''), 'error');
      return;
    }
    const all = data as Record<string, unknown>;
    const company = all.company as { name?: string; code?: string } | undefined;
    const sheets = Object.entries(all)
      .filter(([k, v]) => k !== 'company' && Array.isArray(v))
      .map(([name, rows]) => ({ name, rows: rows as Record<string, unknown>[] }));
    const xml = buildWorkbook(sheets, true);
    const stamp = new Date().toISOString().slice(0, 10);
    const safe = (company?.code || company?.name || 'company').replace(/[^\p{L}\p{N}_-]+/gu, '-');
    downloadFile(xml, `SPACE-HR_${safe}_${stamp}.xls`, 'application/vnd.ms-excel');
    const total = sheets.reduce((n, s) => n + s.rows.length, 0);
    toast(ar ? `تم تنزيل بيانات الشركة (${total} سجل في ${sheets.length} شيت) ✔` : `Company data downloaded (${total} rows, ${sheets.length} sheets) ✔`);
  };

  return (
    <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-5 flex flex-wrap items-center gap-4">
      <span className="w-11 h-11 rounded-xl bg-gold-500/15 text-gold-600 dark:text-gold-400 flex items-center justify-center shrink-0">
        <DatabaseBackup className="w-5 h-5" />
      </span>
      <div className="flex-1 min-w-[14rem]">
        <h3 className="font-bold">{ar ? 'تنزيل كل بيانات الشركة' : 'Download all company data'}</h3>
        <p className="text-xs text-silver-500 mt-0.5">
          {ar
            ? 'ملف Excel فيه الفروع والموظفين والحضور والإجازات والمرتبات والسلف والمخالفات والمبيعات والمخزن. داتا شركتك ملكك وتقدر تاخدها في أي وقت.'
            : 'One Excel file with branches, staff, attendance, leaves, payroll, advances, violations, sales and inventory. Your data is yours.'}
        </p>
      </div>
      <button type="button" disabled={busy} onClick={run} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-sm font-bold disabled:opacity-50">
        <Download className="w-4 h-4" />
        {busy ? (ar ? 'بيتجهز...' : 'Preparing...') : ar ? 'تنزيل Excel' : 'Download Excel'}
      </button>
    </div>
  );
}
