import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

// `with { type: 'json' }` (not a bare import) so the bundle AND the Node-run
// unit tests (scripts/test-i18n.mjs, which type-strips this file directly)
// can both load the resources.
import en from '../locales/en.json' with { type: 'json' };
import ru from '../locales/ru.json' with { type: 'json' };
import type { UiLocale } from '../types';

/**
 * UI locale (chrome language) — NOT the content languages a user is learning
 * (see LanguageConfig / homeLanguage). i18next drives every user-visible
 * string; content is never translated.
 *
 * `SUPPORTED_UI_LOCALES` is the shipped set. Adding a locale is: drop a
 * `../locales/<code>.json` next to the others, register it in `resources`, and
 * append the code here (the UiLocale union in types.ts too).
 */
export const SUPPORTED_UI_LOCALES: readonly UiLocale[] = ['en', 'ru'] as const;

export const resources = {
  en: { common: en },
  ru: { common: ru },
} as const;

export const isSupportedLocale = (locale: string | undefined | null): locale is UiLocale =>
  !!locale && (SUPPORTED_UI_LOCALES as readonly string[]).includes(locale);

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: 'en',
    supportedLngs: SUPPORTED_UI_LOCALES as unknown as string[],
    // 'en-US' → 'en': our bundles are language-only.
    load: 'languageOnly',
    nonExplicitSupportedLngs: true,
    defaultNS: 'common',
    ns: ['common'],
    // React already escapes rendered strings — double-escaping would leak
    // entities like `&amp;` into the UI.
    interpolation: { escapeValue: false },
    // A key absent from EVERY bundle falls back to the key string itself; warn
    // so a missing translation is noticed instead of shipping as "home.foo" in
    // the UI. (A key present in EN but not yet in RU resolves to the EN string
    // through `fallbackLng` — that path is silent by design, and the parity
    // test in scripts/test-i18n.mjs guards it.)
    saveMissing: true,
    saveMissingTo: 'current',
    missingKeyHandler: (lngs, ns, key) => {
      console.warn(
        `[i18n] missing key "${key}" (ns: ${ns}, lngs: ${lngs.join(', ')}) — showing the key.`,
      );
    },
    detection: {
      // First run (no saved uiLocale): honour the browser, then <html lang>.
      order: ['navigator', 'htmlTag'],
      caches: [],
    },
    react: { useSuspense: false },
  });

export default i18n;
