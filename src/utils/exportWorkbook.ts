// Builds an Excel workbook (SpreadsheetML 2003 XML, opens in Excel / LibreOffice / Google Sheets)
// with one sheet per table, right-to-left, without any extra library.

type Row = Record<string, unknown>;

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

const sheetName = (name: string, used: Set<string>) => {
  let n = name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet';
  let i = 2;
  while (used.has(n)) n = `${n.slice(0, 28)} ${i++}`;
  used.add(n);
  return n;
};

const cell = (v: unknown) => {
  if (v === null || v === undefined || v === '') return '<Cell><Data ss:Type="String"></Data></Cell>';
  if (typeof v === 'number' && Number.isFinite(v)) return `<Cell><Data ss:Type="Number">${v}</Data></Cell>`;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && v.length < 15 && !/^0\d/.test(v)) return `<Cell><Data ss:Type="Number">${v}</Data></Cell>`;
  return `<Cell><Data ss:Type="String">${esc(String(v))}</Data></Cell>`;
};

export function buildWorkbook(sheets: { name: string; rows: Row[] }[], rtl = true): string {
  const used = new Set<string>();
  const body = sheets
    .map(({ name, rows }) => {
      const headers = Array.from(rows.reduce((s, r) => { Object.keys(r).forEach((k) => s.add(k)); return s; }, new Set<string>()));
      const head = `<Row ss:StyleID="h">${headers.map((h) => `<Cell><Data ss:Type="String">${esc(h)}</Data></Cell>`).join('')}</Row>`;
      const lines = rows.map((r) => `<Row>${headers.map((h) => cell(r[h])).join('')}</Row>`).join('');
      return `<Worksheet ss:Name="${esc(sheetName(name, used))}"><Table>${headers.map(() => '<Column ss:Width="110"/>').join('')}${head}${lines}</Table>`
        + `<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">${rtl ? '<DisplayRightToLeft/>' : ''}<FreezePanes/><FrozenNoSplit/><SplitHorizontal>1</SplitHorizontal><TopRowBottomPane>1</TopRowBottomPane></WorksheetOptions></Worksheet>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>`
    + `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">`
    + `<Styles><Style ss:ID="h"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0B2447" ss:Pattern="Solid"/></Style></Styles>`
    + body + '</Workbook>';
}

export function downloadFile(content: string, filename: string, type: string) {
  const blob = new Blob(['﻿', content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
