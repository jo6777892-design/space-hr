import React, { useEffect, useMemo, useState } from 'react';
import { Bell, Check, ImagePlus, LayoutDashboard, Moon, Palette, RotateCcw, Sun, Undo2, Users, Wand2 } from 'lucide-react';
import { supabase } from '../../supabase';
import { useAuth } from '../../AuthContext';
import { LOGO_BUCKET, useCompanyBranding } from './CompanyBrandingContext';
import { contrastRatio, isHex } from './colorUtils';
import { extractPaletteFromImage, ExtractedPalette } from './extractPalette';
import { buildTheme, SCALE_STEPS, SPACE_DEFAULT_COLORS, SPACE_DEFAULT_CSS_VARS, themeToCssVars } from './theme';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

type Colors = { primary: string; secondary: string; accent: string };

const parseExtracted = (value: unknown): ExtractedPalette | null => {
  if (!value || typeof value !== 'object') return null;
  const v = value as ExtractedPalette;
  return isHex(v.primary) && isHex(v.secondary) && isHex(v.accent) ? v : null;
};

/** "Company Branding" — visible to the company's HR administrators only. */
export function CompanyBrandingSection() {
  const { profile, company, locale } = useAuth();
  const { branding, theme: savedTheme, logoUrl, reload } = useCompanyBranding();
  const ar = locale === 'ar';

  const savedColors: Colors = savedTheme
    ? { primary: savedTheme.primary, secondary: savedTheme.secondary, accent: savedTheme.accent }
    : SPACE_DEFAULT_COLORS;

  const [colors, setColors] = useState<Colors>(savedColors);
  const [extracted, setExtracted] = useState<ExtractedPalette | null>(parseExtracted(branding?.extracted_colors));
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [useDefault, setUseDefault] = useState(!savedTheme);
  const [previewDark, setPreviewDark] = useState(false);
  const [busy, setBusy] = useState<'extract' | 'save' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [logoBroken, setLogoBroken] = useState(false);

  // Re-sync when the saved branding changes (after save / reload).
  useEffect(() => {
    setColors(savedTheme ? { primary: savedTheme.primary, secondary: savedTheme.secondary, accent: savedTheme.accent } : SPACE_DEFAULT_COLORS);
    setUseDefault(!savedTheme);
    setExtracted(parseExtracted(branding?.extracted_colors));
  }, [branding?.updated_at, savedTheme?.primary]);

  useEffect(() => () => {
    if (filePreview) URL.revokeObjectURL(filePreview);
  }, [filePreview]);

  const previewTheme = useMemo(
    () => buildTheme(colors.primary, colors.secondary, colors.accent),
    [colors.primary, colors.secondary, colors.accent]
  );
  const previewVars = useMemo(
    () => (useDefault ? SPACE_DEFAULT_CSS_VARS : themeToCssVars(previewTheme)) as React.CSSProperties,
    [previewTheme, useDefault]
  );
  const buttonContrast = contrastRatio(previewTheme.scale[500], '#0B1120');
  const linkContrast = contrastRatio(previewTheme.scale[600], '#FFFFFF');

  const dirty =
    !!file ||
    useDefault !== !savedTheme ||
    (!useDefault &&
      (colors.primary !== savedColors.primary || colors.secondary !== savedColors.secondary || colors.accent !== savedColors.accent));

  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked) return;
    setMsg(null);
    if (!ALLOWED_TYPES[picked.type]) {
      setMsg({ ok: false, text: ar ? 'الصيغ المدعومة: PNG أو JPG أو WebP.' : 'Supported formats: PNG, JPG, WebP.' });
      return;
    }
    if (picked.size > MAX_LOGO_BYTES) {
      setMsg({ ok: false, text: ar ? 'حجم الشعار يجب ألا يزيد عن 2 ميجابايت.' : 'Logo must be 2 MB or smaller.' });
      return;
    }
    if (filePreview) URL.revokeObjectURL(filePreview);
    setFile(picked);
    setFilePreview(URL.createObjectURL(picked));
    setBusy('extract');
    try {
      const palette = await extractPaletteFromImage(picked);
      setExtracted(palette);
      setColors({ primary: palette.primary, secondary: palette.secondary, accent: palette.accent });
      setUseDefault(false);
      setMsg({
        ok: true,
        text: palette.neutral
          ? ar
            ? 'الشعار بدون ألوان واضحة، فتم اقتراح ثيم محايد هادئ. يمكنك تعديله يدويًا.'
            : 'The logo has no clear colour, so a calm neutral theme was suggested.'
          : ar
          ? 'تم استخراج الألوان من الشعار. راجع المعاينة ثم اضغط حفظ.'
          : 'Colours extracted from the logo. Review the preview, then save.',
      });
    } catch {
      setMsg({
        ok: false,
        text: ar
          ? 'تعذر قراءة ألوان الصورة. يمكنك اختيار الألوان يدويًا.'
          : 'Could not read colours from this image. You can pick colours manually.',
      });
    } finally {
      setBusy(null);
    }
  };

  const setColor = (key: keyof Colors, value: string) => {
    const v = value.startsWith('#') ? value : `#${value}`;
    setUseDefault(false);
    setColors((c) => ({ ...c, [key]: v.toUpperCase() }));
  };

  const save = async () => {
    if (!profile?.company_id) return;
    if (!useDefault && (!isHex(colors.primary) || !isHex(colors.secondary) || !isHex(colors.accent))) {
      setMsg({ ok: false, text: ar ? 'أدخل الألوان بصيغة #RRGGBB.' : 'Use #RRGGBB colours.' });
      return;
    }
    setBusy('save');
    setMsg(null);
    const companyId = profile.company_id;
    const oldPath = branding?.logo_path ?? null;
    let logoPath = oldPath;

    if (file) {
      const path = `${companyId}/logo-${Date.now()}.${ALLOWED_TYPES[file.type]}`;
      const { error: upErr } = await supabase.storage
        .from(LOGO_BUCKET)
        .upload(path, file, { contentType: file.type, upsert: false, cacheControl: '3600' });
      if (upErr) {
        setBusy(null);
        setMsg({ ok: false, text: (ar ? 'تعذر رفع الشعار: ' : 'Logo upload failed: ') + upErr.message });
        return;
      }
      logoPath = path;
    }

    const payload = {
      company_id: companyId,
      logo_path: logoPath,
      primary_color: useDefault ? null : colors.primary,
      secondary_color: useDefault ? null : colors.secondary,
      accent_color: useDefault ? null : colors.accent,
      theme: useDefault ? {} : previewTheme,
      extracted_colors: extracted,
    };
    const { error } = await supabase.from('company_branding').upsert(payload, { onConflict: 'company_id' });
    if (error) {
      if (file && logoPath && logoPath !== oldPath) {
        await supabase.storage.from(LOGO_BUCKET).remove([logoPath]);
      }
      setBusy(null);
      setMsg({ ok: false, text: (ar ? 'تعذر حفظ الهوية: ' : 'Could not save branding: ') + error.message });
      return;
    }
    if (file && oldPath && oldPath !== logoPath) {
      await supabase.storage.from(LOGO_BUCKET).remove([oldPath]); // best effort
    }
    setFile(null);
    if (filePreview) URL.revokeObjectURL(filePreview);
    setFilePreview(null);
    setLogoBroken(false);
    await reload();
    setBusy(null);
    setMsg({
      ok: true,
      text: useDefault
        ? ar
          ? 'تم الحفظ. الشركة تستخدم الآن ثيم SPACE HR الافتراضي.'
          : 'Saved. The company now uses the SPACE HR default theme.'
        : ar
        ? 'تم حفظ واعتماد هوية الشركة، وستظهر لكل موظفي الشركة عند الدخول.'
        : 'Company theme saved and applied for all company users.',
    });
  };

  const discard = () => {
    setColors(savedColors);
    setUseDefault(!savedTheme);
    setFile(null);
    if (filePreview) URL.revokeObjectURL(filePreview);
    setFilePreview(null);
    setExtracted(parseExtracted(branding?.extracted_colors));
    setMsg(null);
  };

  const shownLogo = filePreview || (!logoBroken ? logoUrl : null);
  const inputCls = 'w-full px-2 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-white dark:bg-charcoal-800 text-xs font-mono';
  const colorFields: { key: keyof Colors; label: string }[] = [
    { key: 'primary', label: ar ? 'اللون الأساسي' : 'Primary' },
    { key: 'secondary', label: ar ? 'اللون الثانوي' : 'Secondary' },
    { key: 'accent', label: ar ? 'لون التمييز' : 'Accent' },
  ];

  return (
    <div className="bg-white dark:bg-charcoal-900 rounded-2xl border border-silver-200 dark:border-charcoal-700 p-6 space-y-5">
      <div>
        <div className="flex items-center gap-2 font-bold text-base">
          <Palette className="w-5 h-5 text-gold-500" />
          {ar ? 'الهوية البصرية للشركة' : 'Company Branding'}
        </div>
        <p className="text-xs text-silver-500 mt-1">
          {ar
            ? `ارفع شعار ${company?.name || 'الشركة'} وسيتم استخراج ألوانه وإنشاء ثيم متناسق يظهر لموظفي الشركة فقط بعد تسجيل الدخول. صفحة تسجيل الدخول تبقى بهوية SPACE HR.`
            : 'Upload your logo to generate a matching theme shown only to your company users after sign-in. The sign-in page keeps the SPACE HR identity.'}
        </p>
      </div>

      {msg && (
        <div
          className={`p-3 rounded-xl text-xs ${
            msg.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Logo + colours */}
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <div
              className="w-24 h-24 rounded-2xl border border-silver-200 dark:border-charcoal-700 flex items-center justify-center overflow-hidden shrink-0"
              style={{
                backgroundImage:
                  'linear-gradient(45deg,#e5e7eb 25%,transparent 25%),linear-gradient(-45deg,#e5e7eb 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e5e7eb 75%),linear-gradient(-45deg,transparent 75%,#e5e7eb 75%)',
                backgroundSize: '12px 12px',
                backgroundPosition: '0 0,0 6px,6px -6px,-6px 0',
              }}
            >
              {shownLogo ? (
                <img
                  src={shownLogo}
                  alt=""
                  onError={() => setLogoBroken(true)}
                  className="max-w-full max-h-full object-contain"
                />
              ) : (
                <ImagePlus className="w-8 h-8 text-silver-400" />
              )}
            </div>
            <div className="space-y-2">
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-xs font-bold cursor-pointer">
                <ImagePlus className="w-4 h-4" />
                {shownLogo ? (ar ? 'استبدال الشعار' : 'Replace logo') : ar ? 'رفع الشعار' : 'Upload logo'}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={onPickFile} />
              </label>
              <p className="text-[11px] text-silver-500">PNG / JPG / WebP — {ar ? 'حتى 2 ميجابايت' : 'up to 2 MB'}</p>
              {busy === 'extract' && (
                <p className="text-[11px] text-gold-600 dark:text-gold-400">{ar ? 'جارٍ استخراج الألوان...' : 'Extracting colours...'}</p>
              )}
            </div>
          </div>

          {extracted && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-gold-500" />
                {ar ? 'الألوان المستخرجة من الشعار' : 'Colours found in the logo'}
              </div>
              <div className="flex gap-1.5">
                {(extracted.swatches?.length ? extracted.swatches : [extracted.primary, extracted.secondary, extracted.accent]).map((c, i) => (
                  <span
                    key={`${c}-${i}`}
                    title={c}
                    className="w-7 h-7 rounded-lg border border-silver-200 dark:border-charcoal-700"
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            {colorFields.map(({ key, label }) => (
              <div key={key} className="space-y-1">
                <label className="block text-[11px] font-semibold">{label}</label>
                <input
                  type="color"
                  value={isHex(colors[key]) ? colors[key] : '#000000'}
                  onChange={(e) => setColor(key, e.target.value)}
                  className="w-full h-9 rounded-lg border border-silver-300 dark:border-charcoal-700 bg-transparent cursor-pointer"
                />
                <input
                  type="text"
                  dir="ltr"
                  maxLength={7}
                  value={colors[key]}
                  onChange={(e) => setColor(key, e.target.value.trim())}
                  className={inputCls}
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            {extracted && (
              <button
                type="button"
                onClick={() => {
                  setColors({ primary: extracted.primary, secondary: extracted.secondary, accent: extracted.accent });
                  setUseDefault(false);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs font-semibold"
              >
                <Wand2 className="w-3.5 h-3.5" />
                {ar ? 'الرجوع لألوان الشعار' : 'Use logo colours'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setColors(SPACE_DEFAULT_COLORS);
                setUseDefault(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs font-semibold"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {ar ? 'ثيم SPACE HR الافتراضي' : 'SPACE HR default theme'}
            </button>
            <button
              type="button"
              onClick={discard}
              disabled={!dirty}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-silver-300 dark:border-charcoal-700 text-xs font-semibold disabled:opacity-40"
            >
              <Undo2 className="w-3.5 h-3.5" />
              {ar ? 'تراجع عن التعديلات' : 'Discard changes'}
            </button>
          </div>

          {!useDefault && (
            <div className="text-[11px] text-silver-500 space-y-0.5">
              <div>
                {ar ? 'تباين نص الأزرار' : 'Button text contrast'}: <b dir="ltr">{buttonContrast.toFixed(1)}:1</b>{' '}
                {buttonContrast >= 4.5 ? '✓' : '⚠'}
              </div>
              <div>
                {ar ? 'تباين الروابط على الخلفية البيضاء' : 'Link contrast on white'}: <b dir="ltr">{linkContrast.toFixed(1)}:1</b>{' '}
                {linkContrast >= 3 ? '✓' : '⚠'}
              </div>
              {previewTheme.mode === 'neutral' && (
                <div>{ar ? 'اللون الأساسي محايد، لذلك تم إنشاء ثيم رمادي هادئ.' : 'Primary colour is neutral: a calm grey theme is used.'}</div>
              )}
            </div>
          )}
        </div>

        {/* Live preview (scoped CSS variables, does not affect the rest of the app until saved) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">{ar ? 'معاينة مباشرة' : 'Live preview'}</span>
            <button
              type="button"
              onClick={() => setPreviewDark(!previewDark)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-silver-300 dark:border-charcoal-700 text-[11px] font-semibold"
            >
              {previewDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {previewDark ? (ar ? 'نهاري' : 'Light') : ar ? 'ليلي' : 'Dark'}
            </button>
          </div>
          <div className={previewDark ? 'dark' : ''}>
            <div
              style={previewVars}
              className="rounded-2xl overflow-hidden border border-silver-200 dark:border-charcoal-700 flex h-64 text-[11px] bg-silver-50 dark:bg-charcoal-950 text-charcoal-900 dark:text-silver-100"
            >
              <div className="w-28 bg-charcoal-900 text-silver-300 p-2 space-y-1 border-e border-charcoal-700">
                <div className="flex items-center gap-1.5 text-gold-400 font-semibold pb-1 border-b border-charcoal-700 truncate">
                  {shownLogo ? (
                    <span className="w-5 h-5 rounded bg-white p-0.5 flex items-center justify-center shrink-0">
                      <img src={shownLogo} alt="" className="max-w-full max-h-full object-contain" />
                    </span>
                  ) : null}
                  <span className="truncate">{company?.name}</span>
                </div>
                <div className="flex items-center gap-1 px-1.5 py-1 rounded-md bg-gold-500 text-charcoal-950 font-semibold">
                  <LayoutDashboard className="w-3 h-3" />
                  {ar ? 'الرئيسية' : 'Home'}
                </div>
                <div className="flex items-center gap-1 px-1.5 py-1 rounded-md hover:bg-charcoal-800">
                  <Users className="w-3 h-3" />
                  {ar ? 'الموظفون' : 'Staff'}
                </div>
                <div className="flex items-center justify-between px-1.5 py-1 rounded-md">
                  <span className="flex items-center gap-1">
                    <Bell className="w-3 h-3" />
                    {ar ? 'إشعارات' : 'Alerts'}
                  </span>
                  <span className="px-1 rounded-full bg-brand-accent text-charcoal-950 font-bold text-[9px]">3</span>
                </div>
              </div>
              <div className="flex-1 p-3 space-y-2 overflow-hidden">
                <div className="flex gap-1 border-b border-silver-200 dark:border-charcoal-700">
                  <span className="px-2 py-1 border-b-2 border-gold-500 text-gold-600 dark:text-gold-400 font-semibold">
                    {ar ? 'اليوم' : 'Today'}
                  </span>
                  <span className="px-2 py-1 text-silver-500">{ar ? 'الأسبوع' : 'Week'}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 rounded-xl bg-white dark:bg-charcoal-900 border border-silver-200 dark:border-charcoal-700">
                    <div className="text-silver-500">{ar ? 'الحضور' : 'Present'}</div>
                    <div className="text-base font-bold text-gold-600 dark:text-gold-400">42</div>
                  </div>
                  <div className="p-2 rounded-xl bg-gold-500/10 border border-gold-500/40">
                    <div className="text-silver-500">{ar ? 'طلبات' : 'Requests'}</div>
                    <div className="text-base font-bold">5</div>
                  </div>
                </div>
                <input
                  readOnly
                  value={ar ? 'حقل إدخال' : 'Input field'}
                  className="w-full px-2 py-1 rounded-lg border border-gold-500 ring-2 ring-gold-500/40 bg-white dark:bg-charcoal-800"
                />
                <div className="flex gap-2">
                  <span className="px-3 py-1.5 rounded-lg bg-gold-500 hover:bg-gold-600 text-charcoal-950 font-bold">
                    {ar ? 'تسجيل حضور' : 'Check in'}
                  </span>
                  <span className="px-3 py-1.5 rounded-lg border border-brand-secondary text-charcoal-800 dark:text-silver-100 font-semibold">
                    {ar ? 'ثانوي' : 'Secondary'}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-silver-200 dark:bg-charcoal-800 overflow-hidden">
                  <div className="h-full w-2/3 bg-gradient-to-r from-gold-500 to-brand-secondary" />
                </div>
              </div>
            </div>
          </div>
          {!useDefault && (
            <div className="flex gap-1">
              {SCALE_STEPS.map((s) => (
                <span key={s} title={`${s} ${previewTheme.scale[s]}`} className="flex-1 h-4 rounded" style={{ backgroundColor: previewTheme.scale[s] }} />
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={!dirty || busy !== null}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-charcoal-900 dark:bg-gold-500 text-white dark:text-charcoal-950 text-sm font-bold disabled:opacity-40"
        >
          <Check className="w-4 h-4" />
          {busy === 'save' ? (ar ? 'جارٍ الحفظ...' : 'Saving...') : ar ? 'حفظ واعتماد الثيم' : 'Save & apply theme'}
        </button>
        {dirty && <span className="text-[11px] text-silver-500">{ar ? 'لم يتم الحفظ بعد' : 'Not saved yet'}</span>}
      </div>
    </div>
  );
}
