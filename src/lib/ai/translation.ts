import type { LanguageConfig } from '../../types.ts';

/** The language AI translations are actually produced in. The stored target
    wins only while that language still exists; a deleted or renamed target
    falls back to the home language (when it exists too) and then English.
    Read-only reconciliation: the stored settings are never rewritten here. */
export function resolveTranslationTarget(
  target: string | undefined,
  homeLanguage: string | undefined,
  languages: Array<Pick<LanguageConfig, 'id'>>,
): string {
  const known = new Set(languages.map(language => language.id));
  if (target && known.has(target)) return target;
  if (homeLanguage && known.has(homeLanguage)) return homeLanguage;
  return 'en';
}
