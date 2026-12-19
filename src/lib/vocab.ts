import { v4 as uuidv4 } from 'uuid';
import type { EncounteredForm, LearningStatus, ReviewPolicy, WordAnnotation } from '../types.ts';
import { DEFAULT_REVIEW_POLICY } from '../types.ts';
import { foldForLookup, isForbiddenKey } from './fold.ts';

export { FORBIDDEN_KEYS, foldForLookup } from './fold.ts';

export const WORD_MAX_CHARS = 500;
export const USAGE_CONTEXT_MAX_CHARS = 300;
export const FORM_MAX_CHARS = 100;
export const FORMS_MAX = 20;

/** The one storage-key rule (unchanged by BRK-04 folding). */
export function vocabularyKey(word: string, language: string): string {
  return `${word.toLowerCase()}_${language}`;
}

const hasOwn = (record: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

const sortedKeys = (vocabulary: Record<string, WordAnnotation>): string[] =>
  Object.keys(vocabulary).sort();

const capContext = (value: string | undefined): string | undefined =>
  value === undefined ? undefined : value.slice(0, USAGE_CONTEXT_MAX_CHARS);

/**
 * Merge encountered forms into an entry: deduped by folded form, capped at
 * FORMS_MAX, each form ≤100 chars and context ≤300. Existing forms keep
 * their order (and addedAt); new ones append.
 */
export function mergeEncounteredForms(
  existingForms: EncounteredForm[] | undefined,
  incomingForms: EncounteredForm[] | undefined,
  language: string,
  now: number,
): EncounteredForm[] {
  const merged: EncounteredForm[] = [];
  const seen = new Set<string>();
  const addAll = (forms: EncounteredForm[] | undefined) => {
    if (!Array.isArray(forms)) return;
    for (const candidate of forms) {
      if (merged.length >= FORMS_MAX) return;
      if (!candidate || typeof candidate.form !== 'string') continue;
      const form = candidate.form.trim().slice(0, FORM_MAX_CHARS);
      if (!form || isForbiddenKey(form)) continue;
      const folded = foldForLookup(form, language);
      if (seen.has(folded)) continue;
      seen.add(folded);
      const context = typeof candidate.context === 'string' && candidate.context.length > 0
        ? candidate.context.slice(0, USAGE_CONTEXT_MAX_CHARS)
        : undefined;
      merged.push({
        form,
        ...(typeof candidate.sourceTextId === 'string' && candidate.sourceTextId.length > 0
          ? { sourceTextId: candidate.sourceTextId }
          : {}),
        ...(context !== undefined ? { context } : {}),
        addedAt: typeof candidate.addedAt === 'number' && Number.isFinite(candidate.addedAt)
          ? candidate.addedAt
          : now,
      });
    }
  };
  addAll(existingForms);
  addAll(incomingForms);
  return merged;
}

/**
 * Find the entry a save of `word` in `language` would merge into: exact
 * storage key first, then a folded (locale-aware) match in the same
 * language. Never matches across languages, never on forbidden keys.
 */
export function findVocabularyMatch(
  vocabulary: Record<string, WordAnnotation>,
  word: string,
  language: string,
): { key: string; entry: WordAnnotation } | undefined {
  const cleanWord = (word ?? '').trim();
  const lang = (language ?? '').trim();
  if (!cleanWord || !lang || isForbiddenKey(cleanWord) || isForbiddenKey(lang)) return undefined;
  const exactKey = vocabularyKey(cleanWord, lang);
  if (hasOwn(vocabulary, exactKey)) {
    const entry = vocabulary[exactKey];
    if (entry) return { key: exactKey, entry };
  }
  const folded = foldForLookup(cleanWord, lang);
  if (!folded) return undefined;
  for (const key of sortedKeys(vocabulary)) {
    const entry = vocabulary[key];
    if (!entry || entry.language !== lang || typeof entry.word !== 'string') continue;
    if (foldForLookup(entry.word, lang) === folded) return { key, entry };
  }
  return undefined;
}

/** Per-language review policy with the canonical default (BRK-04). */
export function reviewPolicyForLanguage(
  settings: { reviewPolicyByLanguage?: Record<string, ReviewPolicy> } | undefined | null,
  language: string,
): ReviewPolicy {
  const policies = settings?.reviewPolicyByLanguage;
  if (policies && typeof policies === 'object' && !Array.isArray(policies) && language && !isForbiddenKey(language)) {
    const value = (policies as Record<string, unknown>)[language];
    if (value === 'parents-only' || value === 'forms-only' || value === 'both') return value;
  }
  return DEFAULT_REVIEW_POLICY;
}

/**
 * Resolve the effective translation for display (child-first, BRK-04): the
 * entry's own non-empty translation wins; the parent's is only a fallback
 * when the child's own is empty. Pure — never mutates state.
 */
export function resolveTranslation(
  vocabulary: Record<string, WordAnnotation>,
  annotation: WordAnnotation | undefined,
): string {
  if (!annotation) return '';
  if (annotation.translation && annotation.translation.trim()) return annotation.translation;
  // Authoritative parentId link (same language only).
  if (annotation.parentId) {
    for (const key of sortedKeys(vocabulary)) {
      const parent = vocabulary[key];
      if (parent && parent.id === annotation.parentId && parent.language === annotation.language) {
        if (parent.translation && parent.translation.trim()) return parent.translation;
        break;
      }
    }
  }
  // Legacy parentWord mirror: storage-key lookup, then folded match.
  if (annotation.parentWord && annotation.parentWord.trim() && !isForbiddenKey(annotation.parentWord)) {
    const parentKey = vocabularyKey(annotation.parentWord.trim(), annotation.language);
    const byKey = hasOwn(vocabulary, parentKey) ? vocabulary[parentKey] : undefined;
    if (byKey && byKey.language === annotation.language && byKey.translation?.trim()) {
      return byKey.translation;
    }
    const match = findVocabularyMatch(vocabulary, annotation.parentWord.trim(), annotation.language);
    if (match?.entry.translation?.trim()) return match.entry.translation;
  }
  return annotation.translation || '';
}

export interface FamilyIndex {
  /** Child entry key -> parent entry key (accepted edges only). */
  parentKeyOf: Map<string, string>;
  /** Parent entry key -> direct child entry keys (sorted). */
  childrenOf: Map<string, string[]>;
  /** Entry id -> parent entry id (resolved accepted edges). */
  parentOf: Map<string, string>;
  /** Entry keys whose legacy parentWord has no resolvable entry. */
  unresolvedParent: Set<string>;
}

type IdLanguageMap = Map<string, string>;

const buildIdLanguageMap = (vocabulary: Record<string, WordAnnotation>): IdLanguageMap => {
  const map: IdLanguageMap = new Map();
  for (const key of sortedKeys(vocabulary)) {
    const entry = vocabulary[key];
    if (!entry || typeof entry.id !== 'string' || !entry.id || typeof entry.language !== 'string') continue;
    const mapKey = `${entry.id}\u0000${entry.language}`;
    if (!map.has(mapKey)) map.set(mapKey, key);
  }
  return map;
};

/** Raw (cycle-unchecked) candidate parent key for one entry, or undefined. */
const rawCandidateParentKey = (
  vocabulary: Record<string, WordAnnotation>,
  entry: WordAnnotation,
  entryKey: string,
  idLanguageMap: IdLanguageMap,
): string | undefined => {
  if (typeof entry.parentId === 'string' && entry.parentId.length > 0) {
    return idLanguageMap.get(`${entry.parentId}\u0000${entry.language}`);
  }
  const parentWord = typeof entry.parentWord === 'string' ? entry.parentWord.trim() : '';
  if (!parentWord || isForbiddenKey(parentWord)) return undefined;
  const byKey = vocabularyKey(parentWord, entry.language);
  if (hasOwn(vocabulary, byKey) && vocabulary[byKey]?.language === entry.language) return byKey;
  const match = findVocabularyMatch(vocabulary, parentWord, entry.language);
  return match && match.key !== entryKey ? match.key : undefined;
};

const rawParentMap = (vocabulary: Record<string, WordAnnotation>): Map<string, string> => {
  const idLanguageMap = buildIdLanguageMap(vocabulary);
  const raw = new Map<string, string>();
  for (const key of sortedKeys(vocabulary)) {
    const entry = vocabulary[key];
    if (!entry) continue;
    const candidate = rawCandidateParentKey(vocabulary, entry, key, idLanguageMap);
    if (candidate && candidate !== key) raw.set(key, candidate);
  }
  return raw;
};

/**
 * Would linking childKey under parentKey create a parent cycle? Walks the
 * candidate parent's ancestor chain (arbitrary depth, seen-set guarded, so
 * self, 2-node and N-node loops all count). Same-language edges only — a
 * cross-language "cycle" cannot exist because parent links never cross.
 */
export function wouldCreateParentCycle(
  vocabulary: Record<string, WordAnnotation>,
  childKey: string,
  parentKey: string,
): boolean {
  if (childKey === parentKey) return true;
  const raw = rawParentMap(vocabulary);
  const seen = new Set<string>([childKey]);
  let current: string | undefined = parentKey;
  let steps = 0;
  const cap = Math.max(32, Object.keys(vocabulary).length + 1);
  while (current !== undefined) {
    if (current === childKey) return true;
    if (seen.has(current)) return false; // pre-existing loop elsewhere, not ours
    seen.add(current);
    if (++steps > cap) return false;
    current = raw.get(current);
  }
  return false;
}

/** True when the raw parent graph contains any cycle (backup gate). */
export function detectParentCycle(vocabulary: Record<string, WordAnnotation>): boolean {
  const raw = rawParentMap(vocabulary);
  for (const start of sortedKeys(vocabulary)) {
    const path = new Set<string>();
    let current: string | undefined = start;
    while (current !== undefined) {
      if (path.has(current)) return true;
      path.add(current);
      current = raw.get(current);
    }
  }
  return false;
}

export const hasParentCycle = detectParentCycle;

/**
 * Cycle-safe family resolution (BRK-04): entries are processed in sorted
 * key order; a parent edge is accepted only when it is same-language,
 * non-self, and — walking the candidate's already-accepted ancestors
 * (depth-capped at 32) — does not reach back to the child. Deterministic:
 * the same vocabulary always yields the same index.
 */
export function buildFamilyIndex(vocabulary: Record<string, WordAnnotation>): FamilyIndex {
  const parentKeyOf = new Map<string, string>();
  const unresolvedParent = new Set<string>();
  const idLanguageMap = buildIdLanguageMap(vocabulary);
  const DEPTH_CAP = 32;

  const createsCycleWithAccepted = (childKey: string, candidateKey: string): boolean => {
    const seen = new Set<string>([childKey]);
    let current: string | undefined = candidateKey;
    let steps = 0;
    while (current !== undefined) {
      if (current === childKey) return true;
      if (seen.has(current)) return false;
      seen.add(current);
      if (++steps > DEPTH_CAP) return true;
      current = parentKeyOf.get(current);
    }
    return false;
  };

  for (const key of sortedKeys(vocabulary)) {
    const entry = vocabulary[key];
    if (!entry) continue;
    const candidate = rawCandidateParentKey(vocabulary, entry, key, idLanguageMap);
    const hasLegacyLabel = typeof entry.parentWord === 'string' && entry.parentWord.trim().length > 0;
    if (candidate && candidate !== key && !createsCycleWithAccepted(key, candidate)) {
      parentKeyOf.set(key, candidate);
    } else if (hasLegacyLabel) {
      unresolvedParent.add(key);
    }
  }

  const childrenOf = new Map<string, string[]>();
  const parentOf = new Map<string, string>();
  for (const childKey of sortedKeys(vocabulary)) {
    const parentKey = parentKeyOf.get(childKey);
    if (!parentKey) continue;
    const siblings = childrenOf.get(parentKey) ?? [];
    siblings.push(childKey);
    childrenOf.set(parentKey, siblings);
    const child = vocabulary[childKey];
    const parent = vocabulary[parentKey];
    if (child?.id && parent?.id && !parentOf.has(child.id)) parentOf.set(child.id, parent.id);
  }
  for (const siblings of childrenOf.values()) siblings.sort();

  return { parentKeyOf, childrenOf, parentOf, unresolvedParent };
}

export const isChildForm = (family: FamilyIndex, entryKey: string): boolean =>
  family.parentKeyOf.has(entryKey);

export const isParentWithChildren = (family: FamilyIndex, entryKey: string): boolean =>
  (family.childrenOf.get(entryKey)?.length ?? 0) > 0;

/**
 * Legacy helper kept for compatibility: every parent entry key referenced
 * by an accepted child edge. New eligibility logic lives in
 * lib/reviewQueue.ts — do not use this to filter review queues.
 */
export function parentWordKeys(vocabulary: Record<string, WordAnnotation>): Set<string> {
  return new Set(buildFamilyIndex(vocabulary).childrenOf.keys());
}

/**
 * Recognition index (derived, never persisted): folded surface form ->
 * owning entry keys. Covers each entry's own word and every recorded
 * `forms[]` surface, so an encountered form resolves to its parent entry.
 */
export function buildRecognitionIndex(
  vocabulary: Record<string, WordAnnotation>,
  language?: string,
): Map<string, string[]> {
  const index = new Map<string, string[]>();
  const add = (surface: string | undefined, entryLanguage: string, entryKey: string) => {
    if (!surface) return;
    const folded = foldForLookup(surface, entryLanguage);
    if (!folded || isForbiddenKey(surface)) return;
    const keys = index.get(folded) ?? [];
    if (!keys.includes(entryKey)) keys.push(entryKey);
    index.set(folded, keys);
  };
  for (const key of sortedKeys(vocabulary)) {
    const entry = vocabulary[key];
    if (!entry || typeof entry.word !== 'string') continue;
    if (language && entry.language !== language) continue;
    add(entry.word, entry.language, key);
    if (Array.isArray(entry.forms)) {
      for (const form of entry.forms) add(form?.form, entry.language, key);
    }
  }
  for (const keys of index.values()) keys.sort();
  return index;
}

export interface RecognizedWord {
  key: string;
  entry: WordAnnotation;
  viaForm: boolean;
}

/**
 * Resolve a surface word in `language` to its vocabulary entry: exact
 * storage key first, then folded entry word, then a parent entry that
 * recorded this surface in `forms[]` (`viaForm: true`).
 */
export function resolveRecognizedWord(
  vocabulary: Record<string, WordAnnotation>,
  word: string,
  language: string,
  index?: Map<string, string[]>,
): RecognizedWord | undefined {
  const cleanWord = (word ?? '').trim();
  const lang = (language ?? '').trim();
  if (!cleanWord || !lang || isForbiddenKey(cleanWord) || isForbiddenKey(lang)) return undefined;
  const exactKey = vocabularyKey(cleanWord, lang);
  if (hasOwn(vocabulary, exactKey)) {
    const entry = vocabulary[exactKey];
    if (entry && entry.language === lang) return { key: exactKey, entry, viaForm: false };
  }
  const folded = foldForLookup(cleanWord, lang);
  if (!folded) return undefined;
  const lookupIndex = index ?? buildRecognitionIndex(vocabulary, lang);
  const keys = lookupIndex.get(folded);
  if (!keys || keys.length === 0) return undefined;
  let fallbackFormMatch: RecognizedWord | undefined;
  for (const key of keys) {
    if (!hasOwn(vocabulary, key)) continue;
    // Storage keys are `${word}_${language}`: an entry filed under another
    // language's key never resolves here, even if its language field was
    // later edited to match (keeps coverage/resolution language-isolated).
    if (!key.endsWith(`_${lang}`)) continue;
    const entry = vocabulary[key];
    if (!entry || entry.language !== lang || typeof entry.word !== 'string') continue;
    if (foldForLookup(entry.word, lang) === folded) {
      return { key, entry, viaForm: false };
    }
    if (!fallbackFormMatch) {
      fallbackFormMatch = { key, entry, viaForm: true };
    }
  }
  return fallbackFormMatch;
}

export interface VocabularyCounts {
  /** Counted words: every record EXCEPT ignored ones. This is the shared
      "total" for Home, Vocabulary and Stats (data13 #1). */
  total: number;
  /** learning-1 + learning-2 + learning-3. */
  learning: number;
  /** status === 'known'. */
  known: number;
  /** status === 'new' (annotated once, not yet categorized). */
  newCount: number;
  /** status === 'ignore', reported separately — records are preserved,
      the Vocabulary filter/dedicated count still see them. */
  ignored: number;
}

/**
 * Shared vocabulary counting (data13 #1): ONE definition for the Home,
 * Vocabulary and Stats totals. Already-scoped entries go in (language /
 * parent filtering stays with the caller); ignored records never inflate
 * a total or a learned/known tally, and are surfaced only as `ignored`.
 * Text coverage (lib/progress.ts) is a different concept — an ignored
 * word inside a text is still handled — and keeps its own semantics.
 */
export function countVocabulary(entries: Iterable<WordAnnotation>): VocabularyCounts {
  let total = 0;
  let learning = 0;
  let known = 0;
  let newCount = 0;
  let ignored = 0;
  for (const v of entries) {
    if (v.status === 'ignore') { ignored++; continue; }
    total++;
    if (v.status === 'known') known++;
    else if (v.status.startsWith('learning')) learning++;
    else if (v.status === 'new') newCount++;
  }
  return { total, learning, known, newCount, ignored };
}

export type SaveWordAnnotation = Omit<Partial<WordAnnotation>, 'parentId'> & { parentId?: string | null };

const findEntryById = (
  vocabulary: Record<string, WordAnnotation>,
  id: string,
  language: string,
): { key: string; entry: WordAnnotation } | undefined => {
  for (const key of sortedKeys(vocabulary)) {
    const entry = vocabulary[key];
    if (entry && entry.id === id && entry.language === language) return { key, entry };
  }
  return undefined;
};

/**
 * Pure state transition for `saveWord` (BRK-04).
 *
 * - Status and SRS fields apply ONLY to the targeted entry — no family
 *   propagation of any kind.
 * - `parentId` (when the field is present) is authoritative: a valid
 *   same-language, cycle-free parent id links; null/'' clears; a missing,
 *   self or cyclic id is ignored (existing link untouched).
 * - Legacy `parentWord`-only callers keep the old contract: trimmed,
 *   resolved to a real entry (auto-created when missing, seeded with the
 *   child's translation/status), '' clears, self/cyclic links are stored
 *   as no link. An existing parent with an empty translation receives the
 *   child's translation; a parent with its own is never overwritten.
 * - `forms` merge (deduped by fold, capped) into the targeted entry.
 * - Hard caps: word ≤500 chars, usageContext ≤300; forbidden
 *   prototype keys are rejected (the save is a no-op).
 */
export function applySaveWord(
  prev: Record<string, WordAnnotation>,
  word: string,
  language: string,
  annotation: SaveWordAnnotation,
): Record<string, WordAnnotation> {
  const cleanWord = (word ?? '').trim().slice(0, WORD_MAX_CHARS);
  const lang = (language ?? '').trim();
  if (!cleanWord || !lang || isForbiddenKey(cleanWord) || isForbiddenKey(lang)) {
    return { ...prev };
  }
  const key = vocabularyKey(cleanWord, lang);
  const existing = hasOwn(prev, key) ? prev[key] : undefined;
  const now = Date.now();
  const next: Record<string, WordAnnotation> = { ...prev };

  const hasParentIdField = annotation != null && hasOwn(annotation, 'parentId');
  const hasParentWordField = annotation != null && hasOwn(annotation, 'parentWord');
  let linkParentId: string | undefined = existing?.parentId;
  let linkParentWord: string | undefined = existing?.parentWord;
  let clearLink = false;

  if (hasParentIdField) {
    const parentIdInput = annotation.parentId;
    if (parentIdInput === null || parentIdInput === undefined || parentIdInput === '') {
      clearLink = true;
    } else if (typeof parentIdInput === 'string' && !isForbiddenKey(parentIdInput)) {
      const candidate = findEntryById(next, parentIdInput, lang);
      if (
        candidate
        && candidate.key !== key
        && !wouldCreateParentCycle(next, key, candidate.key)
      ) {
        linkParentId = candidate.entry.id;
        linkParentWord = candidate.entry.word;
      }
      // Missing/self/cyclic parent id: ignore the new link entirely.
    }
  } else if (hasParentWordField) {
    const parent = typeof annotation.parentWord === 'string' ? annotation.parentWord.trim() : '';
    if (!parent) {
      clearLink = true;
    } else if (isForbiddenKey(parent) || foldForLookup(parent, lang) === foldForLookup(cleanWord, lang)) {
      clearLink = true; // self-parent / forbidden: stored as no link
    } else {
      const parentKey = vocabularyKey(parent, lang);
      let candidate: { key: string; entry: WordAnnotation } | undefined;
      if (hasOwn(next, parentKey) && next[parentKey]?.language === lang) {
        candidate = { key: parentKey, entry: next[parentKey] };
      } else {
        candidate = findVocabularyMatch(next, parent, lang);
      }
      if (!candidate) {
        const parentEntry: WordAnnotation = {
          id: uuidv4(),
          word: parent.slice(0, WORD_MAX_CHARS),
          language: lang,
          translation: annotation.translation || '',
          tags: [],
          status: annotation.status || 'new',
          usageContext: capContext(annotation.usageContext) || '',
          createdAt: now,
          updatedAt: now,
        };
        next[parentKey] = parentEntry;
        candidate = { key: parentKey, entry: parentEntry };
        linkParentId = parentEntry.id;
        linkParentWord = parentEntry.word;
      } else if (!wouldCreateParentCycle(next, key, candidate.key)) {
        if (!candidate.entry.translation && annotation.translation) {
          next[candidate.key] = { ...candidate.entry, translation: annotation.translation, updatedAt: now };
          candidate = { key: candidate.key, entry: next[candidate.key] };
        }
        linkParentId = candidate.entry.id;
        linkParentWord = candidate.entry.word;
      }
      // Cyclic candidate: ignore the new link (existing link untouched).
    }
  } else if (!linkParentId && linkParentWord?.trim() && !isForbiddenKey(linkParentWord)) {
    // No explicit link fields: keep the existing link, deriving parentId
    // from a legacy parentWord label when it now resolves cleanly.
    const candidate = findVocabularyMatch(next, linkParentWord.trim(), lang);
    if (candidate && candidate.key !== key && !wouldCreateParentCycle(next, key, candidate.key)) {
      linkParentId = candidate.entry.id;
      linkParentWord = candidate.entry.word;
    }
  }

  if (clearLink) {
    linkParentId = undefined;
    linkParentWord = '';
  }

  const mergedForms = mergeEncounteredForms(existing?.forms, annotation.forms, lang, now);
  const newAnnotation: WordAnnotation = {
    id: existing?.id || uuidv4(),
    word: existing?.word || cleanWord,
    language: existing?.language || lang,
    translation: annotation.translation || existing?.translation || '',
    definition: annotation.definition ?? existing?.definition,
    imageUrl: annotation.imageUrl ?? existing?.imageUrl,
    tags: annotation.tags || existing?.tags || [],
    status: annotation.status || existing?.status || 'new',
    sourceTextId: annotation.sourceTextId || existing?.sourceTextId,
    parentWord: linkParentWord,
    parentId: linkParentId,
    ...(mergedForms.length > 0 ? { forms: mergedForms } : {}),
    usageContext: capContext(annotation.usageContext ?? existing?.usageContext),
    repetitions: annotation.repetitions ?? existing?.repetitions,
    interval: annotation.interval ?? existing?.interval,
    easeFactor: annotation.easeFactor ?? existing?.easeFactor,
    dueAt: annotation.dueAt ?? existing?.dueAt,
    lastReviewedAt: annotation.lastReviewedAt ?? existing?.lastReviewedAt,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  next[key] = newAnnotation;
  return next;
}

export type EncounteredSaveMode = 'single' | 'attached' | 'separate';

/**
 * Remove a recorded surface form (matched by `foldForLookup`) from `forms[]`
 * on matching same-language entries (optionally scoped to `parentId`).
 */
export function applyDetachEncounteredForm(
  prev: Record<string, WordAnnotation>,
  form: string,
  language: string,
  parentId?: string,
): Record<string, WordAnnotation> {
  const cleanForm = (form ?? '').trim().slice(0, FORM_MAX_CHARS);
  const lang = (language ?? '').trim();
  if (!cleanForm || !lang || isForbiddenKey(cleanForm) || isForbiddenKey(lang)) {
    return { ...prev };
  }
  const folded = foldForLookup(cleanForm, lang);
  if (!folded) return { ...prev };
  const next: Record<string, WordAnnotation> = { ...prev };
  const now = Date.now();
  for (const key of sortedKeys(prev)) {
    const entry = prev[key];
    if (!entry || entry.language !== lang) continue;
    if (parentId && entry.id !== parentId) continue;
    if (!Array.isArray(entry.forms) || entry.forms.length === 0) continue;
    const remaining = entry.forms.filter(
      f => !(f && typeof f.form === 'string' && foldForLookup(f.form, lang) === folded),
    );
    if (remaining.length === entry.forms.length) continue;
    const updated: WordAnnotation = { ...entry, updatedAt: now };
    if (remaining.length > 0) updated.forms = remaining;
    else delete updated.forms;
    next[key] = updated;
  }
  return next;
}

/**
 * Encountered-form save contract (BRK-04 §2.8), pure and React-free:
 * - lemma empty or folded-equal to the encountered form → 'single': one
 *   entry for the encountered form.
 * - default ('attached'): save/update the lemma entry non-destructively and
 *   record the encountered surface in its forms[] — no separate child card.
 *   A legacy entry for the encountered form, if one already exists, is linked
 *   to the lemma without deleting it or touching its SRS/status.
 * - separateCard: ensure the lemma entry, then save the encountered form
 *   as its own linked child entry (parentId).
 */
export function applySaveEncounteredForm(
  prev: Record<string, WordAnnotation>,
  encountered: string,
  lemma: string,
  language: string,
  annotation: SaveWordAnnotation,
  options?: { separateCard?: boolean; previousParentId?: string },
): { vocabulary: Record<string, WordAnnotation>; savedKey: string; mode: EncounteredSaveMode } {
  const enc = (encountered ?? '').trim().slice(0, WORD_MAX_CHARS);
  const lem = (lemma ?? '').trim().slice(0, WORD_MAX_CHARS);
  const lang = (language ?? '').trim();
  if (!enc || !lang || isForbiddenKey(enc) || isForbiddenKey(lang)) {
    return { vocabulary: { ...prev }, savedKey: vocabularyKey(enc, lang), mode: 'single' };
  }
  if (!lem || isForbiddenKey(lem) || foldForLookup(lem, lang) === foldForLookup(enc, lang)) {
    return {
      vocabulary: applySaveWord(prev, enc, lang, annotation),
      savedKey: vocabularyKey(enc, lang),
      mode: 'single',
    };
  }

  const formRecord: EncounteredForm = {
    form: enc,
    ...(annotation.sourceTextId ? { sourceTextId: annotation.sourceTextId } : {}),
    ...(annotation.usageContext ? { context: annotation.usageContext.slice(0, USAGE_CONTEXT_MAX_CHARS) } : {}),
    addedAt: Date.now(),
  };
  const withoutParentLink = (): SaveWordAnnotation => {
    const copy: SaveWordAnnotation = { ...annotation };
    delete copy.parentId;
    delete copy.parentWord;
    return copy;
  };

  if (options?.separateCard) {
    let working = prev;
    let lemmaMatch = findVocabularyMatch(working, lem, lang);
    if (!lemmaMatch) {
      working = applySaveWord(working, lem, lang, {
        ...withoutParentLink(),
        forms: [formRecord, ...(annotation.forms ?? [])],
      });
      lemmaMatch = findVocabularyMatch(working, lem, lang);
    }
    if (!lemmaMatch) {
      return { vocabulary: working, savedKey: vocabularyKey(enc, lang), mode: 'separate' };
    }
    if (options.previousParentId && options.previousParentId !== lemmaMatch.entry.id) {
      working = applyDetachEncounteredForm(working, enc, lang, options.previousParentId);
    }
    const childVocabulary = applySaveWord(working, enc, lang, {
      ...annotation,
      parentId: lemmaMatch.entry.id,
      parentWord: lemmaMatch.entry.word,
      forms: undefined,
    });
    return { vocabulary: childVocabulary, savedKey: vocabularyKey(enc, lang), mode: 'separate' };
  }

  const existingLemma = findVocabularyMatch(prev, lem, lang);
  const targetLemmaWord = existingLemma ? existingLemma.entry.word : lem;
  let lemmaAnnotation: SaveWordAnnotation;
  if (existingLemma) {
    const existingTags = Array.isArray(existingLemma.entry.tags) ? existingLemma.entry.tags : [];
    const incomingTags = Array.isArray(annotation.tags) ? annotation.tags : [];
    const mergedTags = [...existingTags];
    for (const tag of incomingTags) {
      if (tag && !mergedTags.includes(tag)) mergedTags.push(tag);
    }
    lemmaAnnotation = {
      ...withoutParentLink(),
      translation: annotation.translation?.trim() ? annotation.translation : existingLemma.entry.translation,
      status: annotation.status && annotation.status !== 'new' ? annotation.status : existingLemma.entry.status,
      definition: annotation.definition?.trim() ? annotation.definition : existingLemma.entry.definition,
      imageUrl: annotation.imageUrl?.trim() ? annotation.imageUrl : existingLemma.entry.imageUrl,
      tags: mergedTags,
      sourceTextId: existingLemma.entry.sourceTextId || annotation.sourceTextId,
      usageContext: existingLemma.entry.usageContext?.trim() ? existingLemma.entry.usageContext : annotation.usageContext,
      forms: [formRecord, ...(annotation.forms ?? [])],
    };
  } else {
    lemmaAnnotation = {
      ...withoutParentLink(),
      forms: [formRecord, ...(annotation.forms ?? [])],
    };
  }

  let working = applySaveWord(prev, targetLemmaWord, lang, lemmaAnnotation);
  const lemmaMatch = findVocabularyMatch(working, targetLemmaWord, lang);
  if (!lemmaMatch) {
    return { vocabulary: working, savedKey: vocabularyKey(targetLemmaWord, lang), mode: 'attached' };
  }
  if (options?.previousParentId && options.previousParentId !== lemmaMatch.entry.id) {
    working = applyDetachEncounteredForm(working, enc, lang, options.previousParentId);
  }
  const legacyChild = findVocabularyMatch(working, enc, lang);
  if (
    legacyChild
    && legacyChild.key !== lemmaMatch.key
    && legacyChild.entry.language === lang
    && !wouldCreateParentCycle(working, legacyChild.key, lemmaMatch.key)
  ) {
    working = {
      ...working,
      [legacyChild.key]: {
        ...legacyChild.entry,
        parentId: lemmaMatch.entry.id,
        parentWord: lemmaMatch.entry.word,
        updatedAt: Date.now(),
      },
    };
  }
  return { vocabulary: working, savedKey: lemmaMatch.key, mode: 'attached' };
}

/**
 * Pure state transition for `deleteWord` (BRK-04): deletes ONLY the target
 * key. Direct children are detached non-destructively (parentId/parentWord
 * cleared, entry/status/SRS preserved, updatedAt bumped); nothing else
 * changes, and there is never a cascade delete.
 */
export function applyDeleteWord(
  prev: Record<string, WordAnnotation>,
  word: string,
  language: string,
): Record<string, WordAnnotation> {
  const key = vocabularyKey(word ?? '', language ?? '');
  if (!hasOwn(prev, key)) return { ...prev };
  const family = buildFamilyIndex(prev);
  const next: Record<string, WordAnnotation> = { ...prev };
  delete next[key];
  const now = Date.now();
  for (const childKey of family.childrenOf.get(key) ?? []) {
    const child = next[childKey];
    if (!child || childKey === key) continue;
    next[childKey] = { ...child, parentId: undefined, parentWord: undefined, updatedAt: now };
  }
  return next;
}

export type { LearningStatus };
