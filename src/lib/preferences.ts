import type { ViewPreferences } from '../types.ts';

/**
 * Default list filters — every screen starts unfiltered. A `'all'` sentinel is
 * used everywhere (never an empty string / undefined) so a persisted value is
 * always a valid Select value, even after a language is deleted.
 */
export const defaultViewPreferences: ViewPreferences = {
  libraryLanguage: 'all',
  libraryCompletion: 'all',
  vocabularyLanguage: 'all',
  vocabularyStatus: 'all',
  reviewLanguage: 'all',
  reviewStatus: 'all',
  statsLanguage: 'all',
};

/**
 * Merge a possibly partial / older `preferences` object with the defaults.
 * Unknown or missing keys fall back to 'all' so a stale saved state can never
 * leave a Select uncontrolled.
 */
export const normalizeViewPreferences = (
  raw: Partial<ViewPreferences> | undefined | null,
): ViewPreferences => ({ ...defaultViewPreferences, ...(raw ?? {}) });

/** True when a persisted language filter still refers to a configured language
    (or is 'all'). Guards against a deleted language leaving a stranded filter. */
export const isKnownLanguageFilter = (value: string, languageIds: string[]): boolean =>
  value === 'all' || languageIds.includes(value);

/**
 * The value a persisted language filter should actually render with: itself
 * when it's 'all' or still names a configured language, otherwise 'all'. Used
 * by the views so a filter saved for a language the user later deleted cannot
 * come back as a blank Select trigger. The stored preference is left as-is —
 * deleting a language writes nothing, and the coercion keeps the UI valid.
 */
export const safeLanguageFilter = (
  value: string,
  languages: { id: string }[],
): string => (isKnownLanguageFilter(value, languages.map(l => l.id)) ? value : 'all');
