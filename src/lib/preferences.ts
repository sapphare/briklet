import type { LibraryCompletionFilter, LibraryLayout, ReviewStatusFilter, ViewPreferences } from '../types.ts';
import { REVIEW_STATUS_FILTERS, normalizeReviewSessionLimit, normalizeReviewStatusFilter } from './reviewQueue.ts';
import { isForbiddenKey } from './fold.ts';

export { normalizeReviewSessionLimit, normalizeReviewStatusFilter };

/**
 * Default list filters — every screen starts unfiltered. A `'all'` sentinel is
 * used everywhere (never an empty string / undefined) so a persisted value is
 * always a valid Select value, even after a language is deleted. Review
 * practice defaults: only due cards, 20-card sessions.
 */
export const defaultViewPreferences: ViewPreferences = {
  libraryLanguage: 'all',
  libraryCompletion: 'all',
  vocabularyLanguage: 'all',
  vocabularyStatus: 'all',
  reviewLanguage: 'all',
  reviewStatus: 'all',
  reviewDueOnly: true,
  reviewSessionLimit: 20,
  statsLanguage: 'all',
};

const LIBRARY_COMPLETIONS: readonly LibraryCompletionFilter[] = ['all', 'not-started', 'in-progress', 'finished'];

/**
 * Merge a possibly partial / older `preferences` object with the defaults,
 * strictly validating the review fields (Gate A-G12):
 * - reviewLanguage: 'all' or a configured language id when a language list
 *   is supplied; otherwise a non-forbidden string guard. Anything else → 'all'.
 * - reviewStatus: whitelisted REVIEW_STATUS_FILTERS ('ignore'/unknown → 'all').
 * - reviewDueOnly: boolean, default true.
 * - reviewSessionLimit: [0,10,20,50,100] (legacy 1000 → 0), else 20.
 * Prototype-pollution keys are stripped; other unknown keys are preserved.
 */
export const normalizeViewPreferences = (
  raw: Partial<ViewPreferences> | undefined | null,
  languages?: { id: string }[] | string[] | null,
): ViewPreferences => {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...defaultViewPreferences };
  for (const [key, value] of Object.entries(source)) {
    if (!isForbiddenKey(key) && key !== '__proto__') merged[key] = value;
  }

  const configuredIds = (languages ?? [])
    .map(l => (typeof l === 'string' ? l : l?.id))
    .filter((id): id is string => typeof id === 'string' && id.length > 0);

  const rawReviewLanguage = source.reviewLanguage;
  const reviewLanguage =
    typeof rawReviewLanguage === 'string'
    && rawReviewLanguage.length > 0
    && !isForbiddenKey(rawReviewLanguage)
    && (configuredIds.length === 0 || rawReviewLanguage === 'all' || configuredIds.includes(rawReviewLanguage))
      ? rawReviewLanguage
      : 'all';

  const completion = source.libraryCompletion;
  const libraryCompletion: LibraryCompletionFilter =
    typeof completion === 'string' && (LIBRARY_COMPLETIONS as readonly string[]).includes(completion)
      ? (completion as LibraryCompletionFilter)
      : 'all';

  return {
    ...(merged as unknown as ViewPreferences),
    libraryCompletion,
    reviewLanguage,
    reviewStatus: normalizeReviewStatusFilter(source.reviewStatus) as ReviewStatusFilter,
    reviewDueOnly: typeof source.reviewDueOnly === 'boolean' ? source.reviewDueOnly : true,
    reviewSessionLimit: normalizeReviewSessionLimit(source.reviewSessionLimit),
  };
};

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

/** Library layout default: the bookshelf grid every install starts with. */
export const DEFAULT_LIBRARY_LAYOUT: LibraryLayout = 'grid';

/**
 * The layout a persisted value should actually render with: 'list' only when
 * the user picked it, 'grid' for anything missing/corrupt/older. One rule for
 * migrations, backup import and the Library view so they cannot drift.
 */
export const normalizeLibraryLayout = (value: unknown): LibraryLayout =>
  value === 'list' ? 'list' : DEFAULT_LIBRARY_LAYOUT;

export { REVIEW_STATUS_FILTERS };
