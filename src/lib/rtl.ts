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

/**
 * True when the language's script reads right-to-left.
 *
 * Default is the historical exact match on the bare language id. Android
 * call sites opt in with `allowRegionTags` so region-tagged ids (`fa-IR`,
 * `ar-EG`, `ar_EG`, script subtags like `fa-Arab`) also count there — the
 * primary subtag decides — while every other platform and surface (web/iOS
 * readers, forms) keeps the exact-match behavior unchanged.
 */
export const isRtlLanguage = (languageId: string, allowRegionTags = false): boolean => {
  const normalized = languageId.trim().toLowerCase();
  if (!allowRegionTags) return RTL_LANGUAGE_IDS.has(normalized);
  const primary = normalized.replace(/_/g, '-').split('-')[0] ?? '';
  return RTL_LANGUAGE_IDS.has(primary);
};
