import type { SupportedLanguage } from '../types';

export type AscendTheme = 'cosmic' | 'ocean' | 'emerald' | 'sunset';

export const THEME_OPTIONS: Array<{
  id: AscendTheme;
  label: string;
  description: string;
  swatch: string;
}> = [
  {
    id: 'cosmic',
    label: 'Cosmic Violet',
    description: 'Deep navy & violet glow',
    swatch: 'linear-gradient(135deg, #7c3aed 0%, #38bdf8 100%)',
  },
  {
    id: 'ocean',
    label: 'Midnight Ocean',
    description: 'Cool slate blue & teal',
    swatch: 'linear-gradient(135deg, #0284c7 0%, #2dd4bf 100%)',
  },
  {
    id: 'emerald',
    label: 'Emerald Forest',
    description: 'Calm dark green & mint',
    swatch: 'linear-gradient(135deg, #059669 0%, #38bdf8 100%)',
  },
  {
    id: 'sunset',
    label: 'Warm Sunset',
    description: 'Plum, rose & amber glow',
    swatch: 'linear-gradient(135deg, #ec4899 0%, #fb923c 100%)',
  },
];

const THEME_KEY = 'ascend_theme';
const LANG_KEY = 'ascend_language';
const PACE_KEY = 'ascend_tts_pace';
const REDUCE_MOTION_KEY = 'ascend_reduce_motion';

export function getSavedTheme(): AscendTheme {
  try {
    const val = window.localStorage.getItem(THEME_KEY);
    if (val === 'ocean' || val === 'emerald' || val === 'sunset' || val === 'cosmic') {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return 'cosmic';
}

export function applyTheme(theme: AscendTheme): void {
  document.documentElement.setAttribute('data-theme', theme);
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore storage errors
  }
}

export function getSavedLanguage(): SupportedLanguage {
  try {
    const val = window.localStorage.getItem(LANG_KEY);
    if (val === 'en' || val === 'te' || val === 'hi' || val === 'mixed') {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return 'en';
}

export function saveLanguage(lang: SupportedLanguage): void {
  try {
    window.localStorage.setItem(LANG_KEY, lang);
  } catch {
    // ignore storage errors
  }
}

export function getSavedSpeechPace(): number {
  try {
    const raw = window.localStorage.getItem(PACE_KEY);
    const num = raw ? Number(raw) : 1.0;
    if (Number.isFinite(num) && num >= 0.5 && num <= 2.0) {
      return num;
    }
  } catch {
    // ignore storage errors
  }
  return 1.0;
}

export function saveSpeechPace(pace: number): void {
  const clamped = Math.min(1.5, Math.max(0.75, pace));
  try {
    window.localStorage.setItem(PACE_KEY, String(clamped));
  } catch {
    // ignore storage errors
  }
}

export function getSavedReduceMotion(): boolean {
  try {
    return window.localStorage.getItem(REDUCE_MOTION_KEY) === 'true';
  } catch {
    return false;
  }
}

export function applyReduceMotion(enabled: boolean): void {
  document.documentElement.setAttribute('data-reduce-motion', enabled ? 'true' : 'false');
  try {
    window.localStorage.setItem(REDUCE_MOTION_KEY, String(enabled));
  } catch {
    // ignore storage errors
  }
}
