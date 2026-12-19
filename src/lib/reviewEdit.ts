import type { WordAnnotation } from '../types.ts';
import { foldForLookup, isForbiddenKey } from './fold.ts';
import {
  findVocabularyMatch,
  USAGE_CONTEXT_MAX_CHARS,
  WORD_MAX_CHARS,
  vocabularyKey,
} from './vocab.ts';

/**
 * Dedicated Review in-session editor updater (review-context-edit-spec.md,
 * architecture note §2.1). Updates ONLY word / translation / usageContext
 * plus updatedAt on one existing entry located by id + language — never
 * through saveWord/commitVocabulary (no gamification side effects, no merge,
 * safe re-key on rename). Pure: returns a new vocabulary, never mutates input.
 */
export type ReviewEditFailure =
  | 'not_found'
  | 'ambiguous'
  | 'empty_word'
  | 'word_too_long'
  | 'context_too_long'
  | 'forbidden'
  | 'collision';

export interface ReviewEditPatch {
  /** Omitted field = leave it byte-for-byte unchanged. */
  word?: string;
  translation?: string;
  /** Trimmed; '' explicitly clears the example sentence. */
  usageContext?: string;
}

export type ReviewEditResult =
  | {
      ok: true;
      vocabulary: Record<string, WordAnnotation>;
      key: string;
      previousKey: string;
      entry: WordAnnotation;
    }
  | { ok: false; reason: ReviewEditFailure };

const hasOwn = (record: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

export function applyReviewEdit(
  vocabulary: Record<string, WordAnnotation>,
  target: { id: string; language: string },
  patch: ReviewEditPatch,
  now: number,
): ReviewEditResult {
  if (!target || typeof target.id !== 'string' || typeof target.language !== 'string') {
    return { ok: false, reason: 'not_found' };
  }
  const matches = Object.keys(vocabulary).filter((key) => {
    const entry = vocabulary[key];
    return !!entry && entry.id === target.id && entry.language === target.language;
  });
  if (matches.length === 0) return { ok: false, reason: 'not_found' };
  if (matches.length > 1) return { ok: false, reason: 'ambiguous' };

  const oldKey = matches[0];
  const current = vocabulary[oldKey];
  const language = current.language;
  if (isForbiddenKey(language)) return { ok: false, reason: 'forbidden' };

  let newWord = current.word;
  if (patch.word !== undefined) {
    if (typeof patch.word !== 'string') return { ok: false, reason: 'empty_word' };
    newWord = patch.word.trim();
    if (!newWord) return { ok: false, reason: 'empty_word' };
    if (newWord.length > WORD_MAX_CHARS) return { ok: false, reason: 'word_too_long' };
    if (isForbiddenKey(newWord)) return { ok: false, reason: 'forbidden' };
  }

  let newContext = current.usageContext;
  if (patch.usageContext !== undefined) {
    if (typeof patch.usageContext !== 'string') return { ok: false, reason: 'context_too_long' };
    newContext = patch.usageContext.trim();
    if (newContext.length > USAGE_CONTEXT_MAX_CHARS) return { ok: false, reason: 'context_too_long' };
  }

  let newTranslation = current.translation;
  if (patch.translation !== undefined) {
    if (typeof patch.translation !== 'string') return { ok: false, reason: 'not_found' };
    newTranslation = patch.translation.trim();
  }

  const newKey = patch.word !== undefined ? vocabularyKey(newWord, language) : oldKey;

  // Collision guard (same language only) runs before any result is built;
  // the original vocabulary is never modified on failure.
  if (patch.word !== undefined) {
    const exact = hasOwn(vocabulary, newKey) ? vocabulary[newKey] : undefined;
    if (exact && !(exact.id === current.id && exact.language === language)) {
      return { ok: false, reason: 'collision' };
    }
    const foldedMatch = findVocabularyMatch(vocabulary, newWord, language);
    if (foldedMatch && !(foldedMatch.entry.id === current.id && foldedMatch.entry.language === language)) {
      return { ok: false, reason: 'collision' };
    }
    // Renaming onto a surface form recorded on a DIFFERENT same-language
    // entry would create two cards for one surface, so it is a collision.
    // Case/whitespace-only edits keep the same folded spelling and are only
    // normalized on the entry itself.
    const targetFolded = foldForLookup(newWord, language);
    const renamedFolded = targetFolded !== foldForLookup(current.word, language);
    if (renamedFolded && targetFolded) {
      for (const otherKey of Object.keys(vocabulary)) {
        if (otherKey === oldKey) continue;
        const other = vocabulary[otherKey];
        if (!other || other.language !== language || other.id === current.id) continue;
        if (!Array.isArray(other.forms)) continue;
        for (const form of other.forms) {
          if (!form || typeof form.form !== 'string') continue;
          const surface = form.form.trim();
          if (!surface) continue;
          if (foldForLookup(surface, language) === targetFolded) {
            return { ok: false, reason: 'collision' };
          }
        }
      }
    }
  }

  // Copy-spread: everything not explicitly edited is preserved untouched
  // (same references for tags/forms, absent optional SRS fields stay absent).
  const updated: WordAnnotation = {
    ...current,
    word: newWord,
    translation: newTranslation,
    updatedAt: now,
  };
  if (patch.usageContext !== undefined) {
    updated.usageContext = newContext;
  }

  const next: Record<string, WordAnnotation> = { ...vocabulary };
  if (newKey !== oldKey) {
    delete next[oldKey];
  }
  next[newKey] = updated;

  return { ok: true, vocabulary: next, key: newKey, previousKey: oldKey, entry: updated };
}
