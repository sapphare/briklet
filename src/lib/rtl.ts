/**
 * Right-to-left script languages (Arabic script, Hebrew, …).
 *
 * The browser shapes the letters natively (harfbuzz) — what the app must do is
 * set `dir="rtl"` on the surfaces that render these languages' text (reader
 * content, text inputs) so paragraphs flow right, punctuation places correctly,
 * and the bidi algorithm handles mixed Latin/Arabic runs.
 */
const RTL_LANGUAGE_IDS = new Set([
  'ar',    // Arabic
  'fa',    // Persian / Farsi
  'he',    // Hebrew
  'iw',    // Hebrew (legacy ISO code)
  'ur',    // Urdu
  'ps',    // Pashto
  'sd',    // Sindhi
  'dv',    // Divehi (Maldivian)
  'ckb',   // Central Kurdish (Sorani)
  'prs',   // Dari
  'yi',    // Yiddish
]);

/** True when the language's script reads right-to-left. */
export const isRtlLanguage = (languageId: string): boolean =>
  RTL_LANGUAGE_IDS.has(languageId.trim().toLowerCase());
