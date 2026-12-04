import { useEffect, useSyncExternalStore } from 'react';

export type ThemeMode = 'light' | 'dark';
/** 'system' follows the phone / computer setting and changes with it live. */
export type ThemePreference = 'system' | ThemeMode;

// New key: older builds saved the resolved theme under 'space_hr_theme', which froze it.
// Everyone starts from 'system' again; a manual choice is saved here.
const KEY = 'space_hr_theme_pref';
const media = () => window.matchMedia('(prefers-color-scheme: dark)');

const readPref = (): ThemePreference => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
};

let pref: ThemePreference = readPref();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const resolve = (): ThemeMode => (pref === 'system' ? (media().matches ? 'dark' : 'light') : pref);

const apply = () => {
  const dark = resolve() === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0B1120' : '#0B2447');
};

if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem('space_hr_theme');
  } catch {
    // ignore
  }
  apply();
  media().addEventListener?.('change', () => {
    if (pref === 'system') {
      apply();
      emit();
    }
  });
}

export function setThemePreference(next: ThemePreference) {
  pref = next;
  try {
    if (next === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // ignore storage quota errors
  }
  apply();
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => `${pref}|${resolve()}`;

export function useTheme() {
  const snap = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [preference, theme] = snap.split('|') as [ThemePreference, ThemeMode];
  useEffect(apply, [snap]);

  /** Flip to the opposite of what is showing; if that matches the device setting, go back to following it. */
  const toggleTheme = () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    const system: ThemeMode = media().matches ? 'dark' : 'light';
    setThemePreference(next === system ? 'system' : next);
  };

  return { theme, preference, setPreference: setThemePreference, toggleTheme };
}
