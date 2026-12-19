/**
 * Shared lookup folding (BRK-01/BRK-04): the ONE case/whitespace-insensitive
 * comparison used for duplicate detection, parent resolution and recognition.
 * Storage keys stay `${word.toLowerCase()}_${language}` — folding never
 * changes a persisted key, it only decides what "the same word" means.
 *
 * Rules: NFC, collapse whitespace runs to one space, trim, locale lowercase
 * (Turkish `tr` → `tr-TR`, Azerbaijani `az` → `az-AZ`, where dotted/dotless
 * i differ), then strip ONLY the combining dot U+0307 that Turkish
 * lower-casing of `İ` introduces after `i`. ZWNJ (U+200C) and accents are
 * preserved — they are meaningful letters, not case.
 */
export function foldForLookup(word: string, language?: string): string {
  if (!word) return '';
  const lang = (language ?? '').trim().toLowerCase();
  const isTurkic = lang === 'tr' || lang.startsWith('tr-') || lang === 'az' || lang.startsWith('az-');
  const locale = lang === 'tr' || lang.startsWith('tr-')
    ? 'tr-TR'
    : lang === 'az' || lang.startsWith('az-')
      ? 'az-AZ'
      : undefined;
  let folded = word.normalize('NFC').replace(/\s+/gu, ' ').trim();
  try {
    folded = locale ? folded.toLocaleLowerCase(locale) : folded.toLowerCase();
  } catch {
    folded = folded.toLowerCase();
  }
  if (isTurkic) folded = folded.replace(/i\u0307/g, 'i');
  return folded.normalize('NFC');
}

/** Vocabulary/parent/language tokens that must never become map keys
    (prototype-pollution guard, Gate A-G04). Compared after folding. */
export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const isForbiddenKey = (value: string | undefined | null): boolean =>
  !!value && FORBIDDEN_KEYS.has(foldForLookup(value));
