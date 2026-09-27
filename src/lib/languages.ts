import type { LanguageConfig, TextContent, WordAnnotation } from '../types';

/**
 * Normalize a user-supplied short language code ("ru", "en_US", "FA") into an
 * id-safe form. Returns null when nothing usable was provided.
 */
export function normalizeLanguageCode(code?: string): string | null {
  const cleaned = code
    ?.trim()
    .toLowerCase()
    .replace(/_/g, '-')
    .replace(/[^a-z0-9-]/g, '');
  return cleaned ? cleaned : null;
}

/**
 * The language id: the short code when provided, else a kebab-cased slug of
 * the name. Vocabulary keys are `${word.toLowerCase()}_${id}`, so this id is
 * what words get tagged with — a real short form (en, ru, fr, ua …) instead
 * of a name-derived slug.
 */
export function deriveLanguageId(name: string, code?: string): string {
  return normalizeLanguageCode(code) ?? name.toLowerCase().replace(/\s+/g, '-');
}

export interface LanguageChanges {
  name: string;
  /** '' = derive from the name; undefined = keep the current id. */
  code?: string;
  dictionaryUrlTemplate?: string;
}

/**
 * Pure state transition for `updateLanguage`.
 *
 * Editing the name/URL alone keeps the id. Renaming the CODE re-keys the
 * language: every vocabulary entry tagged with the old id moves to
 * `${word}_${newId}` (its `language` field updated too) and texts re-tag —
 * one atomic state change so the vocabulary can never be half-migrated.
 *
 * Returns null when the language doesn't exist or the new id collides with
 * another configured language (the Settings UI warns first; this is the
 * safety net). A word-level key collision during re-key is impossible while
 * the new id is not an existing language, so a moved entry simply overwrites
 * (documented, defensive).
 */
export function applyUpdateLanguage(
  languages: LanguageConfig[],
  texts: TextContent[],
  vocabulary: Record<string, WordAnnotation>,
  id: string,
  changes: LanguageChanges,
): {
  languages: LanguageConfig[];
  texts: TextContent[];
  vocabulary: Record<string, WordAnnotation>;
} | null {
  const existing = languages.find(l => l.id === id);
  if (!existing) return null;

  const name = changes.name.trim() || existing.name;
  const newId = changes.code === undefined ? existing.id : deriveLanguageId(name, changes.code);
  if (newId !== id && languages.some(l => l.id === newId)) return null;

  const updated: LanguageConfig = {
    ...existing,
    id: newId,
    name,
    dictionaryUrlTemplate: changes.dictionaryUrlTemplate ?? existing.dictionaryUrlTemplate,
  };

  if (newId === id) {
    return {
      languages: languages.map(l => (l.id === id ? updated : l)),
      texts,
      vocabulary,
    };
  }

  const nextVocab: Record<string, WordAnnotation> = {};
  for (const [key, v] of Object.entries(vocabulary)) {
    if (v.language === id) {
      nextVocab[`${v.word.toLowerCase()}_${newId}`] = { ...v, language: newId };
    } else {
      nextVocab[key] = v;
    }
  }

  return {
    languages: languages.map(l => (l.id === id ? updated : l)),
    texts: texts.map(t => (t.language === id ? { ...t, language: newId } : t)),
    vocabulary: nextVocab,
  };
}
