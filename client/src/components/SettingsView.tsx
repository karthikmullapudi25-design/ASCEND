import React, { useEffect, useState } from 'react';
import { Check, Globe, Gauge, Palette, Sparkles, RotateCcw, Wifi, WifiOff } from 'lucide-react';
import { LANGUAGE_OPTIONS, SupportedLanguage } from '../types';
import {
  AscendTheme,
  THEME_OPTIONS,
  applyReduceMotion,
  applyTheme,
  getSavedReduceMotion,
  getSavedSpeechPace,
  getSavedTheme,
  saveLanguage,
  saveSpeechPace,
} from '../lib/preferences';

interface SettingsViewProps {
  language: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ language, onLanguageChange }) => {
  const [theme, setTheme] = useState<AscendTheme>(() => getSavedTheme());
  const [speechPace, setSpeechPace] = useState<number>(() => getSavedSpeechPace());
  const [reduceMotion, setReduceMotion] = useState<boolean>(() => getSavedReduceMotion());
  const [online, setOnline] = useState<boolean | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((res) => setOnline(res.ok))
      .catch(() => setOnline(false));
  }, []);

  const handleThemeChange = (nextTheme: AscendTheme) => {
    setTheme(nextTheme);
    applyTheme(nextTheme);
  };

  const handleLanguageChange = (nextLang: SupportedLanguage) => {
    onLanguageChange(nextLang);
    saveLanguage(nextLang);
  };

  const handlePaceChange = (nextPace: number) => {
    setSpeechPace(nextPace);
    saveSpeechPace(nextPace);
  };

  const handleReduceMotionToggle = () => {
    const next = !reduceMotion;
    setReduceMotion(next);
    applyReduceMotion(next);
  };

  const handleReset = () => {
    handleThemeChange('cosmic');
    handleLanguageChange('en');
    handlePaceChange(1.0);
    setReduceMotion(false);
    applyReduceMotion(false);
  };

  return (
    <div className="mx-auto flex w-full max-w-[780px] flex-1 flex-col gap-4 py-4">
      <div className="glass-panel rounded-[24px] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[24px] font-bold text-white">Settings</h1>
            <p className="mt-1 text-[13.5px] text-ascend-muted">
              Personalize how ASCEND looks, sounds, and feels on this device.
            </p>
          </div>
          <div className="glass-pill inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12.5px]">
            {online === false ? (
              <>
                <WifiOff className="h-3.5 w-3.5 text-amber-300" />
                <span className="text-amber-200">Offline</span>
              </>
            ) : (
              <>
                <Wifi className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-emerald-300">
                  {online === null ? 'Connecting...' : 'Online & Ready'}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Theme picker */}
        <section className="mt-6">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
            <Palette className="h-4 w-4 text-violet-300" />
            <span>Theme</span>
          </div>
          <p className="mt-1 text-[12.5px] text-ascend-muted">
            Pick an atmosphere that matches your mood.
          </p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {THEME_OPTIONS.map((opt) => {
              const selected = theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleThemeChange(opt.id)}
                  className={`flex items-center gap-3.5 rounded-2xl border p-3.5 text-left transition ${
                    selected
                      ? 'border-violet-400/60 bg-white/[0.1]'
                      : 'border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.07]'
                  }`}
                >
                  <span
                    className="h-10 w-10 shrink-0 rounded-xl shadow-inner"
                    style={{ background: opt.swatch }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold text-white">{opt.label}</p>
                    <p className="text-[12px] text-ascend-muted">{opt.description}</p>
                  </div>
                  {selected && <Check className="h-4 w-4 shrink-0 text-sky-300" />}
                </button>
              );
            })}
          </div>
        </section>

        {/* Default language */}
        <section className="mt-6 border-t border-white/[0.08] pt-5">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
            <Globe className="h-4 w-4 text-sky-300" />
            <span>Preferred Language</span>
          </div>
          <p className="mt-1 text-[12.5px] text-ascend-muted">
            Choose the default language ASCEND speaks and replies in.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {LANGUAGE_OPTIONS.map((opt) => {
              const selected = language === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => handleLanguageChange(opt.code)}
                  className={`rounded-full border px-4 py-2 text-[13px] font-medium transition ${
                    selected
                      ? 'border-sky-400/60 bg-sky-500/20 text-white'
                      : 'border-white/[0.12] bg-white/[0.04] text-[#c8cde3] hover:bg-white/[0.09] hover:text-white'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className="ml-1.5 text-[11.5px] opacity-75">{opt.nativeLabel}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Voice speed */}
        <section className="mt-6 border-t border-white/[0.08] pt-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
              <Gauge className="h-4 w-4 text-emerald-300" />
              <span>Voice Speed</span>
            </div>
            <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[12px] font-medium text-sky-200">
              {speechPace.toFixed(2)}×
            </span>
          </div>
          <p className="mt-1 text-[12.5px] text-ascend-muted">
            Adjust how fast ASCEND reads replies aloud.
          </p>
          <input
            type="range"
            min={0.75}
            max={1.4}
            step={0.05}
            value={speechPace}
            onChange={(e) => handlePaceChange(Number(e.target.value))}
            aria-label="Voice speed"
            className="mt-3 w-full cursor-pointer accent-violet-400"
          />
          <div className="mt-1 flex justify-between text-[11px] text-ascend-muted">
            <span>Slower (0.75×)</span>
            <span>Normal (1.0×)</span>
            <span>Faster (1.4×)</span>
          </div>
        </section>

        {/* Reduce motion */}
        <section className="mt-6 flex items-center justify-between gap-4 border-t border-white/[0.08] pt-5">
          <div>
            <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
              <Sparkles className="h-4 w-4 text-amber-300" />
              <span>Reduce Motion</span>
            </div>
            <p className="mt-1 text-[12.5px] text-ascend-muted">
              Turn off decorative transitions for smoother performance on phones and battery saver.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={reduceMotion}
            onClick={handleReduceMotionToggle}
            className={`relative h-7 w-12 shrink-0 rounded-full border transition ${
              reduceMotion
                ? 'border-violet-400/60 bg-violet-500/70'
                : 'border-white/20 bg-white/10'
            }`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                reduceMotion ? 'translate-x-5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </section>

        {/* Reset */}
        <div className="mt-6 flex justify-end border-t border-white/[0.08] pt-4">
          <button
            type="button"
            onClick={handleReset}
            className="glass-pill inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] text-[#dce0f5]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset defaults</span>
          </button>
        </div>
      </div>
    </div>
  );
};
