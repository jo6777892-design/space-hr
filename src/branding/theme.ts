// Company theme model: turns three base colours into a full, readable palette and applies it
// through CSS variables. Tailwind's `gold-*` colours read these variables (see tailwind.config.js),
// so every existing button, active tab, focus ring and highlight picks up the company colours
// without touching component markup. When no company theme is applied the variables fall back to
// the SPACE HR defaults defined in index.css (warm gold #C5932A).

import { hexToChannels, hexToHsl, hslToHex, isHex, withLuminance } from './colorUtils';

export const SCALE_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
export type ScaleStep = (typeof SCALE_STEPS)[number];
export type ColorScale = Record<ScaleStep, string>;

// Target luminance per shade, calibrated on SPACE HR's gold (400 #E0B44C, 500 #C5932A, 600 #A6781E).
const LUMINANCE: Record<ScaleStep, number> = {
  50: 0.9,
  100: 0.8,
  200: 0.66,
  300: 0.56,
  400: 0.49,
  500: 0.325,
  600: 0.217,
  700: 0.13,
  800: 0.075,
  900: 0.04,
};

export interface CompanyTheme {
  version: 1;
  mode: 'brand' | 'neutral';
  primary: string;
  secondary: string;
  accent: string;
  scale: ColorScale;
  roles: {
    button: string;
    buttonHover: string;
    activeNav: string;
    hover: string;
    borderAccent: string;
    focusRing: string;
    secondary: string;
    accent: string;
  };
}

export const SPACE_DEFAULT_COLORS = { primary: '#C5932A', secondary: '#CFD5DF', accent: '#E0B44C' };

/** Saturation below this is treated as black / white / grey. */
export const NEUTRAL_SATURATION = 0.14;

export function isNeutralColor(hex: string): boolean {
  const { s, l } = hexToHsl(hex);
  return s < NEUTRAL_SATURATION || l < 0.08 || l > 0.95;
}

function buildScale(primary: string, neutral: boolean): ColorScale {
  const base = neutral ? hslToHex({ h: hexToHsl(primary).h || 220, s: 0.08, l: 0.5 }) : primary;
  const satRange: [number, number] = neutral ? [0.04, 0.12] : [0.35, 0.78];
  const scale = {} as ColorScale;
  SCALE_STEPS.forEach((step) => {
    const range: [number, number] = !neutral && step <= 200 ? [0.3, 0.7] : satRange;
    scale[step] = withLuminance(base, LUMINANCE[step], range);
  });
  return scale;
}

/** Build a complete theme from base colours (all must be #RRGGBB). */
export function buildTheme(primary: string, secondary: string, accent: string): CompanyTheme {
  const neutral = isNeutralColor(primary);
  const scale = buildScale(primary, neutral);
  // Secondary / accent are normalised to a readable mid-tone so dark text and the dark
  // sidebar both work with them in light and dark mode.
  const sec = isNeutralColor(secondary)
    ? withLuminance(secondary, 0.45, [0.02, 0.1])
    : withLuminance(secondary, 0.33, [0.25, 0.7]);
  const acc = isNeutralColor(accent)
    ? withLuminance(accent, 0.5, [0.02, 0.1])
    : withLuminance(accent, 0.42, [0.3, 0.75]);
  return {
    version: 1,
    mode: neutral ? 'neutral' : 'brand',
    primary: primary.toUpperCase(),
    secondary: secondary.toUpperCase(),
    accent: accent.toUpperCase(),
    scale,
    roles: {
      button: scale[500],
      buttonHover: scale[600],
      activeNav: scale[500],
      hover: scale[400],
      borderAccent: scale[500],
      focusRing: scale[500],
      secondary: sec,
      accent: acc,
    },
  };
}

/** Accept only well-formed themes coming back from the database / cache. */
export function parseTheme(value: unknown): CompanyTheme | null {
  if (!value || typeof value !== 'object') return null;
  const t = value as Partial<CompanyTheme>;
  if (t.version !== 1 || !t.scale || !t.roles) return null;
  if (!SCALE_STEPS.every((s) => isHex((t.scale as ColorScale)[s]))) return null;
  if (!isHex(t.roles.secondary) || !isHex(t.roles.accent)) return null;
  if (!isHex(t.primary) || !isHex(t.secondary) || !isHex(t.accent)) return null;
  return t as CompanyTheme;
}

/** CSS custom properties for a theme (usable on :root or on a preview container). */
export function themeToCssVars(theme: CompanyTheme): Record<string, string> {
  const vars: Record<string, string> = {};
  SCALE_STEPS.forEach((step) => {
    vars[`--brand-${step}`] = hexToChannels(theme.scale[step]);
  });
  vars['--brand-secondary'] = hexToChannels(theme.roles.secondary);
  vars['--brand-accent'] = hexToChannels(theme.roles.accent);
  return vars;
}

/** SPACE HR identity as CSS variables (mirrors the :root defaults in index.css). */
export const SPACE_DEFAULT_CSS_VARS: Record<string, string> = {
  '--brand-50': '251 246 234',
  '--brand-100': '246 234 203',
  '--brand-200': '238 213 151',
  '--brand-300': '230 193 113',
  '--brand-400': '224 180 76',
  '--brand-500': '197 147 42',
  '--brand-600': '166 120 30',
  '--brand-700': '132 95 24',
  '--brand-800': '99 71 20',
  '--brand-900': '66 48 14',
  '--brand-secondary': '207 213 223',
  '--brand-accent': '224 180 76',
};

const ALL_VARS =[...SCALE_STEPS.map((s) => `--brand-${s}`), '--brand-secondary', '--brand-accent'];

export function applyThemeToDocument(theme: CompanyTheme, companyId: string) {
  const root = document.documentElement;
  Object.entries(themeToCssVars(theme)).forEach(([k, v]) => root.style.setProperty(k, v));
  root.dataset.companyTheme = companyId;
}

/** Remove any company colours and return to the SPACE HR identity. */
export function clearDocumentTheme() {
  const root = document.documentElement;
  ALL_VARS.forEach((k) => root.style.removeProperty(k));
  delete root.dataset.companyTheme;
}
