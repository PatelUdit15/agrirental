import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { FARMER_TRANSLATIONS } from '../i18n/farmerTranslations.js';
import { api } from '../services/api.js';

const STORAGE_LANG_KEY = 'dharti_farmer_lang';
const STORAGE_CHOSEN_KEY = 'dharti_farmer_lang_chosen';

const LanguageContext = createContext(null);

export function LanguageProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_LANG_KEY);
      if (saved === 'hi' || saved === 'gu' || saved === 'en') return saved;
    } catch {
      // ignore storage errors
    }
    return 'hi';
  });

  const [hasChosenLanguage, setHasChosenLanguage] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_CHOSEN_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [showLanguagePicker, setShowLanguagePicker] = useState(false);

  const setLanguage = useCallback(async (nextLang, { persistRemote = true } = {}) => {
    const valid = nextLang === 'gu' || nextLang === 'en' ? nextLang : 'hi';
    setLangState(valid);
    setHasChosenLanguage(true);
    setShowLanguagePicker(false);
    try {
      localStorage.setItem(STORAGE_LANG_KEY, valid);
      localStorage.setItem(STORAGE_CHOSEN_KEY, '1');
    } catch {
      // ignore storage errors
    }
    if (persistRemote) {
      try {
        await api.patch('/farmer/preferences', { preferredLanguage: valid });
      } catch {
        // non-blocking for unauthenticated/offline views
      }
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const t = useCallback(
    (key, vars = {}) => {
      const dict = FARMER_TRANSLATIONS[lang] || FARMER_TRANSLATIONS.hi;
      const fallback = FARMER_TRANSLATIONS.en[key] || key;
      const template = dict[key] ?? fallback;
      return String(template).replace(/\{\{(\w+)\}\}/g, (_, k) =>
        vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ''
      );
    },
    [lang]
  );

  return (
    <LanguageContext.Provider
      value={{
        lang,
        setLanguage,
        t,
        hasChosenLanguage,
        showLanguagePicker,
        setShowLanguagePicker,
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used inside LanguageProvider');
  return ctx;
}
