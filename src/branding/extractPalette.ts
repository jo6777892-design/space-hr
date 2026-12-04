// Extracts brand colours from a logo entirely in the browser (Canvas, no external services).
//
// Approach:
//  1. Downscale the image to ~96px and read its pixels.
//  2. Ignore transparent pixels, and treat near-white / near-black / grey pixels as "neutral"
//     (logo backgrounds and outlines), so they never become the primary colour.
//  3. Group the remaining pixels into 24 hue buckets (15° each), weighted by saturation, and
//     average each bucket. The strongest bucket is the primary colour; the next buckets with a
//     clearly different hue become secondary and accent.
//  4. If the logo has (almost) no colour, return a neutral palette instead of random colours.

import { hexToHsl, hueDistance, rgbToHex, rgbToHsl, rotateHue } from './colorUtils';
import { SPACE_DEFAULT_COLORS } from './theme';

export interface ExtractedPalette {
  primary: string;
  secondary: string;
  accent: string;
  neutral: boolean;
  /** Up to 6 dominant colours found in the logo, strongest first (for display). */
  swatches: string[];
}

const MAX_SIDE = 96;
const MIN_CHROMATIC_SHARE = 0.03; // at least 3% of visible pixels must be coloured

async function loadBitmap(file: Blob): Promise<CanvasImageSource & { width: number; height: number }> {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file);
    } catch {
      // fall back to <img>
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Bucket = { weight: number; r: number; g: number; b: number; n: number };

export async function extractPaletteFromImage(file: Blob): Promise<ExtractedPalette> {
  const bitmap = await loadBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available');
  ctx.drawImage(bitmap, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const buckets: Bucket[] = Array.from({ length: 24 }, () => ({ weight: 0, r: 0, g: 0, b: 0, n: 0 }));
  let visible = 0;
  let chromatic = 0;
  let darkSum = { r: 0, g: 0, b: 0, n: 0 };

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 128) continue; // transparent background
    visible++;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const { h: hue, s, l } = rgbToHsl({ r, g, b });
    if (l > 0.93 || l < 0.08 || s < 0.18) {
      if (l < 0.5) darkSum = { r: darkSum.r + r, g: darkSum.g + g, b: darkSum.b + b, n: darkSum.n + 1 };
      continue; // white / black / grey
    }
    chromatic++;
    const idx = Math.floor(hue / 15) % 24;
    // Favour saturated, mid-light pixels (the real brand colour) over washed-out ones.
    const weight = s * (1 - Math.abs(l - 0.5));
    const bucket = buckets[idx];
    bucket.weight += weight;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.n++;
  }

  if (visible === 0 || chromatic / visible < MIN_CHROMATIC_SHARE) {
    // Black & white / greyscale logo: neutral, calm theme.
    const base = darkSum.n
      ? rgbToHex({ r: darkSum.r / darkSum.n, g: darkSum.g / darkSum.n, b: darkSum.b / darkSum.n })
      : '#4B5563';
    return {
      primary: '#6B7280',
      secondary: '#9CA3AF',
      accent: SPACE_DEFAULT_COLORS.accent,
      neutral: true,
      swatches: [base, '#6B7280', '#9CA3AF'],
    };
  }

  // Merge each bucket with its neighbours' weight so a colour split across two bins still wins.
  const ranked = buckets
    .map((bk, i) => ({ i, bk, score: bk.weight + 0.35 * (buckets[(i + 23) % 24].weight + buckets[(i + 1) % 24].weight) }))
    .filter((x) => x.bk.n > 0)
    .sort((a, b) => b.score - a.score);

  const colours = ranked.map(({ bk }) => rgbToHex({ r: bk.r / bk.n, g: bk.g / bk.n, b: bk.b / bk.n }));
  const primary = colours[0];
  const primaryHue = hexToHsl(primary).h;

  const distinct: string[] = [];
  const minShare = ranked[0].score * 0.08; // ignore specks of colour
  for (let k = 1; k < ranked.length; k++) {
    if (ranked[k].score < minShare) break;
    const hue = hexToHsl(colours[k]).h;
    if (hueDistance(hue, primaryHue) < 30) continue;
    if (distinct.some((c) => hueDistance(hexToHsl(c).h, hue) < 30)) continue;
    distinct.push(colours[k]);
    if (distinct.length === 2) break;
  }

  // Logos with a single colour get harmonious companions instead of random ones.
  const secondary = distinct[0] ?? rotateHue(primary, -28, Math.min(hexToHsl(primary).s, 0.55));
  const accent = distinct[1] ?? rotateHue(primary, 36, Math.min(hexToHsl(primary).s, 0.65));

  return {
    primary,
    secondary,
    accent,
    neutral: false,
    swatches: colours.slice(0, 6),
  };
}
