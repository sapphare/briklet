import React, { useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { isSupportedLocale } from '../i18n';

/**
 * Keeps the i18next instance in step with `settings.uiLocale` and mirrors the
 * effective language onto `<html lang>`.
 *
 * Follows the ThemeProvider pattern: the app's persisted preference is the
 * source of truth, i18next is the side effect. When `uiLocale` is unset (fresh
 * install) the browser detector's choice is left alone. `dir=rtl` is NOT
 * flipped here — the shell stays LTR; RTL is content-scoped via
 * isRtlLanguage() on the reader surfaces only.
 *
 * Must be mounted inside AppProvider (it reads app settings).
 */
export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const { settings } = useApp();
  const { i18n } = useTranslation();
  const uiLocale = settings.uiLocale;

  // Apply the persisted locale before paint so a saved RU preference never
  // flashes the detected language first.
  useLayoutEffect(() => {
    if (isSupportedLocale(uiLocale) && i18n.resolvedLanguage !== uiLocale) {
      void i18n.changeLanguage(uiLocale);
    }
  }, [uiLocale, i18n]);

  // <html lang> follows whatever i18next actually resolved (saved preference or
  // detector), for accessibility and correct hyphenation.
  useLayoutEffect(() => {
    const apply = (lng?: string) => {
      document.documentElement.lang = (lng ?? 'en').split('-')[0];
    };
    apply(i18n.resolvedLanguage);
    i18n.on('languageChanged', apply);
    return () => {
      i18n.off('languageChanged', apply);
    };
  }, [i18n]);

  return <>{children}</>;
}
