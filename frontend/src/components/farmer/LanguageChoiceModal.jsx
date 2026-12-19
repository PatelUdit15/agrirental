import React from 'react';
import { Tractor, Languages, Check } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext.jsx';

export default function LanguageChoiceModal({ forceOpen = false }) {
  const { lang, setLanguage, hasChosenLanguage, showLanguagePicker, setShowLanguagePicker } = useLanguage();

  const isOpen = forceOpen || showLanguagePicker || !hasChosenLanguage;
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-sidebar/95 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-xl sm:p-8">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-primary text-white shadow-sm">
            <Tractor className="h-8 w-8" />
          </div>
          <p className="mt-3 text-[13px] font-semibold uppercase tracking-wide text-primary">
            Dharti Agri Rentals · धरती · ધરતી
          </p>
          <h1 className="mt-2 text-[22px] font-semibold text-ink sm:text-[24px]">
            अपनी भाषा चुनें / તમારી ભાષા પસંદ કરો
          </h1>
          <p className="mt-1 text-[13px] text-muted">
            पहली बार के लिए हिन्दी या ગુજરાતી चुनें · Select Hindi or Gujarati to begin
          </p>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setLanguage('hi')}
            className={`group relative flex flex-col items-center justify-center rounded-xl border-2 p-6 transition-all focus:outline-none focus:ring-2 focus:ring-primary/40 ${
              lang === 'hi' && hasChosenLanguage
                ? 'border-primary bg-secondary/50'
                : 'border-border bg-app-bg hover:border-primary hover:bg-secondary/30'
            }`}
          >
            {lang === 'hi' && hasChosenLanguage && (
              <span className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-full bg-primary text-white">
                <Check className="h-3.5 w-3.5" />
              </span>
            )}
            <span className="text-[32px] font-bold leading-none text-sidebar">हिन्दी</span>
            <span className="mt-2 text-[14px] font-semibold text-ink">Hindi</span>
            <span className="mt-1 text-[12px] text-muted">हिन्दी में जारी रखें</span>
          </button>

          <button
            type="button"
            onClick={() => setLanguage('gu')}
            className={`group relative flex flex-col items-center justify-center rounded-xl border-2 p-6 transition-all focus:outline-none focus:ring-2 focus:ring-primary/40 ${
              lang === 'gu' && hasChosenLanguage
                ? 'border-primary bg-secondary/50'
                : 'border-border bg-app-bg hover:border-primary hover:bg-secondary/30'
            }`}
          >
            {lang === 'gu' && hasChosenLanguage && (
              <span className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-full bg-primary text-white">
                <Check className="h-3.5 w-3.5" />
              </span>
            )}
            <span className="text-[32px] font-bold leading-none text-sidebar">ગુજરાતી</span>
            <span className="mt-2 text-[14px] font-semibold text-ink">Gujarati</span>
            <span className="mt-1 text-[12px] text-muted">ગુજરાતીમાં ચાલુ રાખો</span>
          </button>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-border pt-4">
          <button
            type="button"
            onClick={() => setLanguage('en')}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-primary"
          >
            <Languages className="h-4 w-4" />
            Continue in English
          </button>
          {hasChosenLanguage && showLanguagePicker && (
            <button
              type="button"
              onClick={() => setShowLanguagePicker(false)}
              className="text-[13px] font-medium text-ink hover:text-primary"
            >
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
