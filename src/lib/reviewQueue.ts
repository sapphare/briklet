import type {
  AppSettings,
  LanguageConfig,
  ReviewPolicy,
  ReviewStatusFilter,
  ViewPreferences,
  WordAnnotation,
} from '../types.ts';
import { DEFAULT_REVIEW_POLICY } from '../types.ts';
import { buildFamilyIndex, foldForLookup, reviewPolicyForLanguage, type FamilyIndex } from './vocab.ts';
import { isDue } from './srs.ts';
import { isForbiddenKey } from './fold.ts';

export { DEFAULT_REVIEW_POLICY, reviewPolicyForLanguage };

export const REVIEW_STATUS_FILTERS: readonly ReviewStatusFilter[] = [
  'all',
  'learning',
  'new',
  'learning-1',
  'learning-2',
  'learning-3',
  'known',
] as const;

export const REVIEW_SESSION_LIMITS: readonly number[] = [0, 10, 20, 50, 100];

export const DEFAULT_REVIEW_PREFERENCES = {
  reviewLanguage: 'all',
  reviewStatus: 'all' as ReviewStatusFilter,
  reviewDueOnly: true,
  reviewSessionLimit: 20,
};

export type ReviewPreferenceFields = Pick<
  ViewPreferences,
  'reviewLanguage' | 'reviewStatus' | 'reviewDueOnly' | 'reviewSessionLimit'
>;

export interface ResolvedReviewFilters {
  language: string;
  status: ReviewStatusFilter;
  dueOnly: boolean;
  sessionLimit: number;
  policies: Record<string, ReviewPolicy>;
}

export interface ReviewQueueInput {
  vocabulary: Record<string, WordAnnotation>;
  settings?: Pick<AppSettings, 'reviewPolicyByLanguage'> | null;
  preferences?: Partial<ReviewPreferenceFields> | null;
  languages?: LanguageConfig[] | null;
  now?: number;
}

export interface ReviewQueue {
  filters: ResolvedReviewFilters;
  matching: WordAnnotation[];
  due: WordAnnotation[];
  counts: { totalMatching: number; due: number };
  matchingKeys: string[];
  dueKeys: string[];
}

const hasOwn = (record: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

export const normalizeReviewStatusFilter = (value: unknown): ReviewStatusFilter =>
  typeof value === 'string' && (REVIEW_STATUS_FILTERS as readonly string[]).includes(value)
    ? (value as ReviewStatusFilter)
    : 'all';

export const normalizeReviewSessionLimit = (value: unknown): number => {
  // Legacy persisted UI value 1000 meant "all available", now spelled 0.
  if (value === 1000) return 0;
  return typeof value === 'number' && Number.isInteger(value) && REVIEW_SESSION_LIMITS.includes(value)
    ? value
    : 20;
};

/**
 * Resolve persisted review preferences into the one filter set every
 * surface uses. Language must be 'all' or a configured id (when a language
 * list is available); status must be a known filter ('ignore' and unknown
 * values fall back to 'all'); dueOnly defaults true; sessionLimit is
 * whitelisted (legacy 1000 → 0, invalid → 20).
 */
export function normalizeReviewFilters(
  preferences: Partial<ReviewPreferenceFields> | undefined | null,
  languages: LanguageConfig[] | { id: string }[] | undefined | null,
  settings?: Pick<AppSettings, 'reviewPolicyByLanguage'> | null,
): ResolvedReviewFilters {
  const configuredIds = (languages ?? [])
    .map(l => (typeof l === 'string' ? l : l?.id))
    .filter((id): id is string => typeof id === 'string' && id.length > 0 && !isForbiddenKey(id));

  const rawLanguage = preferences?.reviewLanguage;
  let language: string;
  if (typeof rawLanguage === 'string' && rawLanguage.length > 0 && !isForbiddenKey(rawLanguage)) {
    language = rawLanguage === 'all' || configuredIds.length === 0 || configuredIds.includes(rawLanguage)
      ? rawLanguage
      : 'all';
  } else {
    language = 'all';
  }

  const policies: Record<string, ReviewPolicy> = {};
  for (const id of configuredIds) {
    policies[id] = reviewPolicyForLanguage(settings ?? undefined, id);
  }

  return {
    language,
    status: normalizeReviewStatusFilter(preferences?.reviewStatus),
    dueOnly: typeof preferences?.reviewDueOnly === 'boolean' ? preferences.reviewDueOnly : true,
    sessionLimit: normalizeReviewSessionLimit(preferences?.reviewSessionLimit),
    policies,
  };
}

/**
 * The single eligibility predicate: ignored entries are never eligible;
 * per-language policy decides parent/child inclusion (see BRK-04 table).
 * parents-only drops linked child forms; forms-only drops entries that
 * have at least one linked child entry; both keeps every non-ignored entry.
 */
export function isEntryReviewEligible(
  entryKey: string,
  vocabulary: Record<string, WordAnnotation>,
  policy: ReviewPolicy,
  family?: FamilyIndex,
): boolean {
  if (!hasOwn(vocabulary, entryKey)) return false;
  const entry = vocabulary[entryKey];
  if (!entry || entry.status === 'ignore') return false;
  const resolvedPolicy: ReviewPolicy =
    policy === 'parents-only' || policy === 'forms-only' || policy === 'both' ? policy : 'both';
  if (resolvedPolicy === 'both') return true;
  const index = family ?? buildFamilyIndex(vocabulary);
  if (resolvedPolicy === 'parents-only') return !index.parentKeyOf.has(entryKey);
  // forms-only: exclude parents that have linked child entries.
  return !(index.childrenOf.get(entryKey)?.length ?? 0);
}

const matchesStatusFilter = (entry: WordAnnotation, status: ReviewStatusFilter): boolean => {
  if (status === 'all') return true;
  if (status === 'learning') {
    return entry.status === 'learning-1' || entry.status === 'learning-2' || entry.status === 'learning-3';
  }
  return entry.status === status;
};

/**
 * The one shared review selector (BRK-02): language + status + per-language
 * policy eligibility, split into `matching` (regardless of due date) and
 * `due` (matching + scheduled now). Pure — no React, no storage.
 */
export function selectReviewQueue(input: ReviewQueueInput): ReviewQueue {
  const vocabulary = input.vocabulary ?? {};
  const now = input.now ?? Date.now();
  let languages = input.languages ?? undefined;
  if (!languages) {
    const inferred = new Map<string, LanguageConfig>();
    for (const entry of Object.values(vocabulary)) {
      if (entry?.language && !inferred.has(entry.language)) {
        inferred.set(entry.language, { id: entry.language, name: entry.language });
      }
    }
    languages = [...inferred.values()];
  }
  const filters = normalizeReviewFilters(input.preferences ?? undefined, languages, input.settings ?? undefined);
  const family = buildFamilyIndex(vocabulary);

  const pairs: { key: string; entry: WordAnnotation }[] = [];
  for (const key of Object.keys(vocabulary).sort()) {
    const entry = vocabulary[key];
    if (!entry || entry.status === 'ignore') continue;
    if (filters.language !== 'all' && entry.language !== filters.language) continue;
    if (!matchesStatusFilter(entry, filters.status)) continue;
    const policy = filters.policies[entry.language] ?? reviewPolicyForLanguage(input.settings ?? undefined, entry.language);
    if (!isEntryReviewEligible(key, vocabulary, policy, family)) continue;
    pairs.push({ key, entry });
  }
  pairs.sort((a, b) => {
    const byWord = foldForLookup(a.entry.word, a.entry.language).localeCompare(
      foldForLookup(b.entry.word, b.entry.language),
    );
    return byWord !== 0 ? byWord : a.key.localeCompare(b.key);
  });

  const matching = pairs.map(p => p.entry);
  const matchingKeys = pairs.map(p => p.key);
  const duePairs = pairs.filter(p => isDue(p.entry, now));

  return {
    filters,
    matching,
    due: duePairs.map(p => p.entry),
    counts: { totalMatching: matching.length, due: duePairs.length },
    matchingKeys,
    dueKeys: duePairs.map(p => p.key),
  };
}

/** Fisher–Yates shuffle of (dueOnly ? due : matching), capped at sessionLimit (0 = all). */
export function buildReviewSession(queue: ReviewQueue, options?: { random?: () => number }): WordAnnotation[] {
  const pool = [...(queue.filters.dueOnly ? queue.due : queue.matching)];
  const random = options?.random ?? Math.random;
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.max(0, Math.floor(random() * (i + 1))));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const limit = queue.filters.sessionLimit;
  return limit === 0 ? pool : pool.slice(0, limit);
}
