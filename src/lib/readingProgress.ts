/**
 * Content-based reading progress (M10): pure derivations shared by the
 * readers, the Library/Home surfaces and the Node unit scripts.
 *
 * Three concepts stay separate here:
 *  - resume position (`chapterIndex` / `scrollTop` / `pageIndex` / `anchor`)
 *    — where to reopen, always the CURRENT place;
 *  - furthest progress (`furthestAnchor` / `progressPercent`) — the furthest
 *    meaningful character offset ever reached, monotonic: scrolling back up
 *    moves the resume position but never lowers progress;
 *  - reading status (`not-started` | `in-progress` | `completed`) — opening
 *    a text (even a 1-viewport short text) never advances it past
 *    'not-started'; only real navigation does, and only reaching the end of
 *    a scrollable / multi-page document (or an explicit "Mark as read")
 *    completes it.
 *
 * Vocabulary coverage (lib/progress.ts `calculateTextProgress`) is a fourth,
 * unrelated metric and is deliberately untouched here.
 *
 * No DOM access at module scope so Node scripts can import this directly;
 * chapter lengths come from chapterHtml.chapterPlainText (DOMParser when
 * available, regex stripping otherwise).
 */
import type { BookChapter, ReadingProgress, ReadingStatus, TextContent } from '../types.ts';
import { chapterPlainText } from './chapterHtml.ts';

export type { ReadingStatus };

/** Minimal translator shape — i18next's `t` (and test doubles) satisfy it. */
export type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(n, hi));
const percentOf = (offset: number, total: number): number =>
  total > 0 ? clamp(Math.round((clamp(offset, 0, total) / total) * 100), 0, 100) : 0;

/** Plain-text length of one chapter's HTML (see chapterPlainText). */
export const chapterPlainTextLength = (html: string): number => chapterPlainText(html).length;

// Chapter offset tables are recomputed from chapter HTML on every call and
// books can be large; readers save on a debounce, but the same chapters
// array reference is stable between renders, so memoize by identity.
const offsetsCache = new WeakMap<BookChapter[], { offsets: number[]; lengths: number[]; total: number }>();

/**
 * Per-chapter plain lengths plus each chapter's start offset in the whole
 * book. `total` is the sum; callers fall back to `text.content.length`
 * when it is 0 (empty/markup-only chapters).
 */
export const chapterCharOffsets = (
  chapters: BookChapter[],
): { offsets: number[]; lengths: number[]; total: number } => {
  const cached = offsetsCache.get(chapters);
  if (cached) return cached;
  const lengths = chapters.map(c => chapterPlainTextLength(c.html));
  const offsets: number[] = [];
  let acc = 0;
  for (const len of lengths) { offsets.push(acc); acc += len; }
  const result = { offsets, lengths, total: acc };
  offsetsCache.set(chapters, result);
  return result;
};

/**
 * Total measurable characters of a text: for chaptered books the sum of
 * chapter plain lengths (falling back to `content.length` when that sum is
 * 0); for plain texts the content length.
 */
export const textTotalChars = (text: TextContent): number => {
  if (text.chapters && text.chapters.length > 0) {
    const { total } = chapterCharOffsets(text.chapters);
    return total > 0 ? total : text.content.length;
  }
  return text.content.length;
};

/**
 * Global (whole-book) character offset for a position inside one chapter:
 * clamps `localOffset` into the chapter's range and adds the chapter's
 * start offset; plain texts just clamp into the content.
 */
export const toGlobalOffset = (text: TextContent, chapterIndex: number, localOffset: number): number => {
  if (!text.chapters || text.chapters.length === 0) {
    return clamp(localOffset, 0, text.content.length);
  }
  const { offsets, lengths } = chapterCharOffsets(text.chapters);
  const idx = clamp(Math.trunc(chapterIndex) || 0, 0, text.chapters.length - 1);
  return (offsets[idx] ?? 0) + clamp(localOffset, 0, lengths[idx] ?? 0);
};

export interface ReadingState {
  status: ReadingStatus;
  progressPercent: number;
  chapterIndex: number;
  totalChapters: number;
  isCompleted: boolean;
  hasOpened: boolean;
}

/**
 * Derive the display reading state for a saved entry (or its absence).
 *
 * Branches on whether the TEXT has chapters — never on
 * `reading.chapterIndex >= 0` — so legacy plain-text records that carry
 * `chapterIndex: 0` still resolve to a plain percent.
 */
export const deriveReadingState = (
  reading: ReadingProgress | undefined,
  text: TextContent,
): ReadingState => {
  const hasChapters = Boolean(text.chapters && text.chapters.length > 0);
  const totalChapters = hasChapters ? (text.chapters as BookChapter[]).length : 0;
  const chapterIndex = reading?.chapterIndex ?? 0;

  if (!reading) {
    return { status: 'not-started', progressPercent: 0, chapterIndex: 0, totalChapters, isCompleted: false, hasOpened: false };
  }
  if (reading.status === 'completed' || reading.completedAt != null) {
    return { status: 'completed', progressPercent: 100, chapterIndex, totalChapters, isCompleted: true, hasOpened: true };
  }
  if (reading.status === 'not-started') {
    return { status: 'not-started', progressPercent: 0, chapterIndex, totalChapters, isCompleted: false, hasOpened: true };
  }

  // Explicit 'in-progress' or a legacy entry with no status field: derive
  // the percent from the monotonic fields when present, else from the
  // resume anchor (the pre-monotonic saved shape).
  let progressPercent: number;
  if (typeof reading.progressPercent === 'number') {
    progressPercent = clamp(Math.round(reading.progressPercent), 0, 100);
  } else if (typeof reading.furthestAnchor === 'number') {
    progressPercent = percentOf(reading.furthestAnchor, textTotalChars(text));
  } else if (!hasChapters) {
    progressPercent = typeof reading.anchor === 'number' && reading.anchor > 0 && text.content.length > 0
      ? percentOf(reading.anchor, text.content.length)
      : 0;
  } else if ((reading.chapterIndex ?? 0) > 0 || (reading.pageIndex ?? 0) > 0 || (reading.anchor ?? 0) > 0) {
    // Chaptered + navigated: global percent across the whole book, at
    // least 1% once past the opening (rounding can yield 0 on huge books).
    const global = toGlobalOffset(text, reading.chapterIndex ?? 0, reading.anchor ?? 0);
    progressPercent = Math.max(1, percentOf(global, textTotalChars(text)));
  } else {
   progressPercent = 0;
  }

  const status: ReadingStatus = progressPercent > 0 || reading.status === 'in-progress'
    ? 'in-progress'
    : 'not-started';
  return { status, progressPercent, chapterIndex, totalChapters, isCompleted: false, hasOpened: true };
};

export interface MergeReadingProgressUpdate {
  chapterIndex: number;
  scrollTop: number;
  pageIndex?: number;
  anchor?: number;
  /** Furthest global offset reached by this save (readers pass the visible-end offset). */
  reachedGlobalOffset?: number;
  totalChars?: number;
  /** True when this save comes from actual navigation (scroll/page/chapter), not a bare open/exit capture. */
  userNavigated?: boolean;
  /**
   * True when the document is actually scrollable / multi-page, so reaching
   * its end may auto-complete. False for texts that fit one viewport —
   * those complete only via "Mark as read".
   */
  canAutoComplete?: boolean;
  now?: number;
  /**
   * The text being saved, when the caller has it (AppContext does). Used
   * only to seed a pre-M10 legacy `prev` entry (no status/furthest fields)
   * from its derived pre-upgrade progress, so the first M10 save can never
   * downgrade it. Direct callers that omit it get the signal-based
   * fallback below instead.
   */
  text?: TextContent;
}

/**
 * Merge one save into the previous entry. The resume position always
 * follows the update; furthest progress and status never regress:
 *  - `furthestAnchor` only grows, `progressPercent` only grows;
 *  - a completed entry stays completed (100%, original `completedAt`);
 *  - otherwise navigation that reached the end of a scrollable/multi-page
 *    document completes it; navigation short of the end is 'in-progress';
 *  - a non-navigation save (open/exit capture) never advances status.
 */
export const mergeReadingProgress = (
  prev: ReadingProgress | undefined,
  update: MergeReadingProgressUpdate,
): ReadingProgress => {
  const now = update.now ?? Date.now();
  const total = Math.max(0, update.totalChars ?? 0);
  const reached = clamp(update.reachedGlobalOffset ?? 0, 0, total > 0 ? total : Number.MAX_SAFE_INTEGER);

  // Legacy baseline (P1-1): a pre-M10 entry has no status, no
  // progressPercent and no furthestAnchor, so seeding the monotonic
  // fields from the new save alone would downgrade it (a non-navigation
  // paged open flipped an in-progress book to not-started 0%, and a
  // backward scroll dropped the percent below its pre-upgrade value).
  // Seed the baseline BEFORE merging: never below the progress the entry
  // already derived to, and never let a non-navigation save downgrade a
  // legacy-started entry to 'not-started'.
  const wasCompleted = prev?.status === 'completed' || prev?.completedAt != null;
  let baselineFurthest = prev?.furthestAnchor ?? 0;
  let baselinePercent = prev?.progressPercent ?? 0;
  let legacyStarted = false;
  if (prev && prev.status === undefined && !wasCompleted) {
    if (update.text) {
      const derived = deriveReadingState(prev, update.text);
      legacyStarted = derived.status === 'in-progress';
      baselinePercent = Math.max(baselinePercent, derived.progressPercent);
      const textTotal = textTotalChars(update.text);
      const globalBaseline = update.text.chapters && update.text.chapters.length > 0
        ? toGlobalOffset(update.text, prev.chapterIndex ?? 0, prev.anchor ?? 0)
        : (prev.anchor ?? 0);
      baselineFurthest = Math.max(baselineFurthest, globalBaseline);
      if (derived.progressPercent > 0 && textTotal > 0) {
        baselineFurthest = Math.max(
          baselineFurthest,
          Math.round((derived.progressPercent / 100) * textTotal),
        );
      }
    } else if (
      (prev.chapterIndex ?? 0) > 0
      || (prev.pageIndex ?? 0) > 0
      || (prev.anchor ?? 0) > 0
      || (prev.progressPercent ?? 0) > 0
      || (prev.furthestAnchor ?? 0) > 0
    ) {
      // No text to derive from: started signals + the plain anchor are
      // the pre-upgrade position (chaptered global seeding needs the
      // text, which AppContext supplies on the real save path).
      legacyStarted = true;
      baselineFurthest = Math.max(baselineFurthest, prev.anchor ?? 0);
    }
  }

  const furthestAnchor = clamp(
    Math.max(baselineFurthest, reached),
    0,
    total > 0 ? total : Number.MAX_SAFE_INTEGER,
  );
  let progressPercent = Math.max(
    baselinePercent,
    prev?.progressPercent ?? 0,
    percentOf(furthestAnchor, total),
  );
  progressPercent = clamp(progressPercent, 0, 100);

  const reachedEnd = total > 0 && furthestAnchor >= total;

  let status: ReadingStatus;
  let completedAt = prev?.completedAt;
  if (wasCompleted) {
    status = 'completed';
    progressPercent = 100;
    completedAt = prev?.completedAt ?? now;
  } else if (update.userNavigated && update.canAutoComplete && reachedEnd) {
    status = 'completed';
    progressPercent = 100;
    completedAt = now;
  } else if (update.userNavigated && (furthestAnchor > 0 || progressPercent > 0)) {
    status = 'in-progress';
  } else if (prev?.status === 'in-progress') {
    status = 'in-progress';
  } else if (legacyStarted) {
    // A non-navigation save must never downgrade a legacy-started entry
    // to 'not-started'; brand-new unnavigated entries (no prev, explicit
    // 'not-started', or untouched chapter 0 / page 0 / anchor 0) keep it.
    status = 'in-progress';
  } else {
    status = 'not-started';
  }

  return {
    chapterIndex: update.chapterIndex,
    scrollTop: update.scrollTop,
    pageIndex: update.pageIndex,
    anchor: update.anchor,
    furthestAnchor,
    progressPercent,
    status,
    completedAt,
    updatedAt: now,
  };
};

/**
 * The one-line reading label for a card/tile, per surface:
 *  - `library`: the value half of the card's "Reading: …" line. Plain
 *    in-progress texts keep the bare "N%" shape existing surfaces/tests
 *    expect; chaptered texts show "ChapterIndicator · N%".
 *  - `home-continue`: null when never opened; completed / not-started
 *    words; plain in-progress via `home.readPercent`.
 *  - `home-tile`: never shows "Not started" (null); in-progress chaptered
 *    shows the chapter indicator only.
 */
export const formatReadingLabel = (
  reading: ReadingProgress | undefined,
  text: TextContent,
  t: TranslateFn,
  options?: { variant?: 'library' | 'home-continue' | 'home-tile' },
): string | null => {
  const variant = options?.variant ?? 'library';
  const state = deriveReadingState(reading, text);
  const hasChapters = Boolean(text.chapters && text.chapters.length > 0);
  const displayChapter = clamp(state.chapterIndex + 1, 1, Math.max(state.totalChapters, 1));
  const chapterLabel = hasChapters
    ? t('reading.chapterIndicator', { chapter: displayChapter, total: state.totalChapters })
    : null;

  if (state.status === 'completed') return t('common.completion.completed');

  if (variant === 'home-tile') {
    if (state.status === 'not-started') return null;
    return hasChapters ? chapterLabel : t('home.readPercent', { percent: state.progressPercent });
  }

  if (state.status === 'not-started') {
    return variant === 'home-continue' && !reading ? null : t('common.completion.notStarted');
  }

  // in-progress
  if (!hasChapters) {
    return variant === 'library'
      ? `${state.progressPercent}%`
      : t('home.readPercent', { percent: state.progressPercent });
  }
  return state.progressPercent > 0
    ? `${chapterLabel} · ${state.progressPercent}%`
    : chapterLabel;
};
