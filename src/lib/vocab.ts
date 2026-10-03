import { v4 as uuidv4 } from 'uuid';
import type { LearningStatus, WordAnnotation } from '../types';

/**
 * Resolve the effective translation for display: a word that belongs to a
 * family (has a parentWord) shows the parent's translation when its own is
 * empty — the translation lives on the lemma, and every inflected form reads
 * as one unit. Falls back to the word's own stored translation.
 */
export function resolveTranslation(
  vocabulary: Record<string, WordAnnotation>,
  annotation: WordAnnotation | undefined,
): string {
  if (!annotation) return '';
  if (annotation.parentWord) {
    const parent = vocabulary[`${annotation.parentWord.toLowerCase()}_${annotation.language}`];
    if (parent && parent.translation) return parent.translation;
  }
  return annotation.translation || '';
}

/**
 * The vocabulary keys (`word_lang`) that are PARENTS — referenced as some
 * other entry's `parentWord`. These are the lemmas. The "hide parent words"
 * switch hides exactly these rows from the Vocabulary list and the Review
 * deck: the lemma stays in storage (its translation resolves through the
 * forms via resolveTranslation), it is just not listed/reviewed separately.
 */
export function parentWordKeys(
  vocabulary: Record<string, WordAnnotation>,
): Set<string> {
  const keys = new Set<string>();
  for (const v of Object.values(vocabulary)) {
    if (v.parentWord) keys.add(`${v.parentWord.toLowerCase()}_${v.language}`);
  }
  return keys;
}

/**
 * Family-wide status propagation: a save that explicitly sets a learning
 * status syncs it to the WHOLE family — the lemma (walking up the parent
 * chain) and every inflected form (walking down entries whose parentWord
 * resolves to a member). The family shares one learning status, so marking
 * "erklärt" Known makes "erklären" Known too and vice versa. Only `status`
 * propagates: SRS schedule fields (repetitions/interval/easeFactor/dueAt)
 * stay per-entry, so each form still schedules its own reviews.
 */
function propagateFamilyStatus(
  next: Record<string, WordAnnotation>,
  word: string,
  language: string,
  status: LearningStatus,
  now: number,
): void {
  const lang = language;
  // Index children by their parent's key so the down-walk is one pass.
  const childrenOf = new Map<string, string[]>();
  for (const v of Object.values(next)) {
    if (v.language !== lang || !v.parentWord) continue;
    const pk = `${v.parentWord.toLowerCase()}_${lang}`;
    const arr = childrenOf.get(pk) ?? [];
    arr.push(`${v.word.toLowerCase()}_${lang}`);
    childrenOf.set(pk, arr);
  }

  const seen = new Set<string>();
  const queue = [`${word.toLowerCase()}_${lang}`];
  while (queue.length > 0) {
    const key = queue.pop()!;
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = next[key];
    if (entry?.parentWord) {
      const pk = `${entry.parentWord.toLowerCase()}_${lang}`;
      if (!seen.has(pk)) queue.push(pk);
    }
    for (const ck of childrenOf.get(key) ?? []) {
      if (!seen.has(ck)) queue.push(ck);
    }
  }
  for (const key of seen) {
    const entry = next[key];
    if (entry && entry.status !== status) {
      next[key] = { ...entry, status, updatedAt: now };
    }
  }
}

/**
 * Pure state transition for `saveWord`.
 *
 * Free-typed parent words are resolved into REAL vocabulary entries so a
 * "Parent: X" link can never be just an unconnected string: if the parent
 * doesn't exist yet it is auto-created (inheriting this word's status, so
 * the lemma and its inflected forms read as the same "family" in the text),
 * and the child's `parentWord` is stored trimmed. An already-existing parent
 * is left untouched — later occurrences of it resolve to that same entity.
 *
 * Family translations (Aug 14, 2026): the translation typed while annotating
 * an inflected form is ATTACHED TO THE PARENT — if the parent is new or its
 * translation is empty it receives the child's translation, so the lemma owns
 * the meaning and the whole family reads as one unit (see resolveTranslation).
 *
 * Family-wide status (Aug 15, 2026): when the save explicitly sets a status,
 * it propagates to the whole family (lemma + all forms) — see
 * propagateFamilyStatus. Status-only quick saves and review saves therefore
 * sync the family, while SRS-only saves (no status field) don't ripple.
 */
export function applySaveWord(
  prev: Record<string, WordAnnotation>,
  word: string,
  language: string,
  annotation: Partial<WordAnnotation>,
): Record<string, WordAnnotation> {
  const key = `${word.toLowerCase()}_${language}`;
  const existing = prev[key];
  const now = Date.now();

  const parent = annotation.parentWord?.trim();
  const next = { ...prev };

  if (parent && parent.toLowerCase() !== word.toLowerCase()) {
    const parentKey = `${parent.toLowerCase()}_${language}`;
    const parentEntry = next[parentKey];
    if (!parentEntry) {
      next[parentKey] = {
        id: uuidv4(),
        word: parent,
        language,
        translation: annotation.translation || '',
        tags: [],
        status: annotation.status || 'new',
        parentWord: undefined,
        usageContext: annotation.usageContext || '',
        createdAt: now,
        updatedAt: now,
      };
    } else if (!parentEntry.translation && annotation.translation) {
      // Parent exists but has no translation yet — the child's translation
      // belongs to the family, so the lemma picks it up.
      next[parentKey] = { ...parentEntry, translation: annotation.translation, updatedAt: now };
    }
  }

  const newAnnotation: WordAnnotation = {
    id: existing?.id || uuidv4(),
    word: existing?.word || word,
    language: existing?.language || language,
    translation: annotation.translation || existing?.translation || '',
    definition: annotation.definition ?? existing?.definition,
    imageUrl: annotation.imageUrl ?? existing?.imageUrl,
    tags: annotation.tags || existing?.tags || [],
    status: annotation.status || existing?.status || 'new',
    sourceTextId: annotation.sourceTextId || existing?.sourceTextId,
    parentWord: parent ?? existing?.parentWord,
    usageContext: annotation.usageContext ?? existing?.usageContext,
    repetitions: annotation.repetitions ?? existing?.repetitions,
    interval: annotation.interval ?? existing?.interval,
    easeFactor: annotation.easeFactor ?? existing?.easeFactor,
    dueAt: annotation.dueAt ?? existing?.dueAt,
    lastReviewedAt: annotation.lastReviewedAt ?? existing?.lastReviewedAt,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  next[key] = newAnnotation;

  // A save that sets a status propagates it family-wide (lemma + all forms).
  if (annotation.status) {
    propagateFamilyStatus(next, word, language, annotation.status, now);
  }

  return next;
}

/** Pure state transition for `deleteWord`. */
export function applyDeleteWord(
  prev: Record<string, WordAnnotation>,
  word: string,
  language: string,
): Record<string, WordAnnotation> {
  const key = `${word.toLowerCase()}_${language}`;
  const next = { ...prev };
  delete next[key];
  return next;
}
