/**
 * Pure BRK-01 reading-selection helpers (RECONCILED D1/D2, Gate A-G03/A-G04).
 *
 * No React in here: the shared gesture hook (`src/hooks/useReaderSelection`)
 * owns DOM painting/handles/bar and drives everything through these reducer
 * and normalization functions, so both readers (flat + chaptered) select,
 * extend and save expressions identically. Unit-tested in Node
 * (`scripts/test-reader-selection.mjs`); DOM-touching helpers take plain
 * element-like inputs and need no layout.
 */
import { foldForLookup, isForbiddenKey } from './fold.ts';
import { visibleTextBetweenWords } from './selectionText.ts';

/** Hard caps enforced here AND in `AppContext.saveWord` (Gate A-G03). */
export const EXPRESSION_MAX_CHARS = 500;
export const USAGE_CONTEXT_MAX_CHARS = 300;
export const AI_PASSAGE_MAX_CHARS = 700;

/** Inclusive run ordinals in document (reading) order. */
export interface SelectionRange {
  anchorOrdinal: number;
  focusOrdinal: number;
}

export type SelectionAction =
  | { type: 'start'; ordinal: number }
  | { type: 'extend'; ordinal: number }
  | { type: 'tap'; ordinal: number }
  | { type: 'dragHandle'; end: 'start' | 'end'; ordinal: number }
  | { type: 'clear' };

export function selectionBounds(state: SelectionRange): { lo: number; hi: number } {
  return {
    lo: Math.min(state.anchorOrdinal, state.focusOrdinal),
    hi: Math.max(state.anchorOrdinal, state.focusOrdinal),
  };
}

/**
 * Selection reducer. `start` seeds a one-run selection; `extend` moves the
 * focus from the fixed anchor (drag-select); `tap` is tap-to-extend (before
 * lo pulls lo down, after hi pushes hi up, inside is a no-op); `dragHandle`
 * moves one handle with the opposite end fixed — dragging past the opposite
 * end collapses to one run, never swaps. Block clamping is the caller's job
 * (it needs per-run block keys from the DOM); see `clampOrdinalToBlock`.
 */
export function selectionReducer(state: SelectionRange | null, action: SelectionAction): SelectionRange | null {
  switch (action.type) {
    case 'clear':
      return null;
    case 'start':
      return { anchorOrdinal: action.ordinal, focusOrdinal: action.ordinal };
    case 'extend':
      return state ? { anchorOrdinal: state.anchorOrdinal, focusOrdinal: action.ordinal } : null;
    case 'tap': {
      if (!state) return { anchorOrdinal: action.ordinal, focusOrdinal: action.ordinal };
      const { lo, hi } = selectionBounds(state);
      if (action.ordinal < lo) return { anchorOrdinal: action.ordinal, focusOrdinal: hi };
      if (action.ordinal > hi) return { anchorOrdinal: lo, focusOrdinal: action.ordinal };
      return state;
    }
    case 'dragHandle': {
      if (!state) return null;
      const { lo, hi } = selectionBounds(state);
      if (action.end === 'start') {
        const focus = Math.min(action.ordinal, hi);
        return { anchorOrdinal: hi, focusOrdinal: focus };
      }
      const focus = Math.max(action.ordinal, lo);
      return { anchorOrdinal: lo, focusOrdinal: focus };
    }
  }
}

/** Contiguous run-ordinal window sharing the anchor run's block key. */
export function selectionBlockBounds(
  blockKeys: readonly string[],
  anchorOrdinal: number,
): { lo: number; hi: number } {
  if (anchorOrdinal < 0 || anchorOrdinal >= blockKeys.length) return { lo: 0, hi: Math.max(0, blockKeys.length - 1) };
  const key = blockKeys[anchorOrdinal];
  let lo = anchorOrdinal;
  while (lo > 0 && blockKeys[lo - 1] === key) lo--;
  let hi = anchorOrdinal;
  while (hi < blockKeys.length - 1 && blockKeys[hi + 1] === key) hi++;
  return { lo, hi };
}

/** Clamp a target run ordinal into the anchor run's block window. */
export function clampOrdinalToBlock(
  blockKeys: readonly string[],
  anchorOrdinal: number,
  targetOrdinal: number,
): number {
  const { lo, hi } = selectionBlockBounds(blockKeys, anchorOrdinal);
  return Math.max(lo, Math.min(targetOrdinal, hi));
}

/**
 * Group word spans into selection runs: consecutive chapter spans sharing one
 * `data-phrase` value are ONE saved-phrase unit; every other span (flat
 * `span[data-start]` runs already group whole phrases) is its own run.
 */
export function buildRunGroups(spans: readonly HTMLElement[]): HTMLElement[][] {
  const groups: HTMLElement[][] = [];
  for (const span of spans) {
    const phrase = span.dataset?.phrase;
    const last = groups[groups.length - 1];
    const lastSpan = last?.[last.length - 1];
    if (phrase && last && lastSpan?.dataset?.phrase === phrase) {
      last.push(span);
    } else {
      groups.push([span]);
    }
  }
  return groups;
}

/** Flat span index range covered by a run range [loRun..hiRun]. */
export function spanRangeForRuns(
  groups: readonly HTMLElement[][],
  loRun: number,
  hiRun: number,
): { startSpan: number; endSpan: number } {
  let startSpan = 0;
  for (let i = 0; i < loRun && i < groups.length; i++) startSpan += groups[i].length;
  let endSpan = startSpan - 1;
  for (let i = loRun; i <= hiRun && i < groups.length; i++) endSpan += groups[i].length;
  return { startSpan, endSpan: Math.max(startSpan, endSpan) };
}

/** Case/whitespace-only normalization shared by every path below. */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const collapseWhitespace = (text: string): string =>
  text
    .normalize('NFC')
    // F-7 (BRK01-03): strip C0/C1 control chars (keep \t\n\r as whitespace,
    // collapsed to single spaces below) so ESC/BEL/C1 never reach saved text.
    .replace(CONTROL_CHARS, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

const LETTER_LIKE = /[\p{L}\p{M}\p{N}]/u;

/**
 * Strip outer punctuation/symbols (Unicode punctuation/symbol categories
 * outside the first/last
 * letter, mark or number) while keeping everything between them verbatim:
 * internal apostrophes, hyphens, dots, ZWNJ (`\u200C`) and word order in
 * every script. Returns '' for whitespace/punctuation-only input.
 */
export function stripOuterPunctuation(text: string): string {
  const chars = Array.from(text);
  let start = 0;
  while (start < chars.length && !LETTER_LIKE.test(chars[start])) start++;
  let end = chars.length;
  while (end > start && !LETTER_LIKE.test(chars[end - 1])) end--;
  return chars.slice(start, end).join('');
}

/** Trim at a word boundary so the result is ≤ max chars (never mid-word
    when a boundary exists in the back half, mirroring `saveExpression`). */
export function capAtWordBoundary(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > max * 0.5 ? cut.slice(0, lastSpace) : cut).trim();
}

/**
 * The saved expression for a selected passage: NFC, NBSP → space, whitespace
 * collapsed, outer punctuation stripped, capped at 500 chars at a word
 * boundary. Case, internal punctuation, accents and ZWNJ are preserved.
 */
export function expressionFromPassage(passage: string | null | undefined): string {
  if (!passage) return '';
  return capAtWordBoundary(
    stripOuterPunctuation(collapseWhitespace(passage)),
    EXPRESSION_MAX_CHARS,
  );
}

/** Same pipeline for the editor's editable field value at save time. */
export function normalizeExpressionForSave(text: string | null | undefined): string {
  return expressionFromPassage(text);
}

/** Usage context for a saved entry: whitespace-collapsed, ≤300 chars. */
export function capUsageContext(text: string | null | undefined): string {
  if (!text) return '';
  return capAtWordBoundary(collapseWhitespace(text), USAGE_CONTEXT_MAX_CHARS);
}

/** Bounded excerpt for AI Explain / passages: ≤700 chars. */
export function capAiPassage(text: string | null | undefined): string {
  if (!text) return '';
  return capAtWordBoundary(collapseWhitespace(text), AI_PASSAGE_MAX_CHARS);
}

/** True when the value would save as a real expression (has a letter, mark
    or number after normalization) — whitespace/punctuation-only is rejected. */
export function isValidExpression(text: string | null | undefined): boolean {
  return LETTER_LIKE.test(normalizeExpressionForSave(text));
}

/**
 * Prototype-pollution guard (Gate A-G04): the whole normalized expression or
 * the language folded must never be a forbidden key (`__proto__`,
 * `constructor`, `prototype`). Multi-word expressions fold to a string no
 * map treats specially, but the check stays whole-string exact by design.
 */
export function isForbiddenExpression(text: string | null | undefined, language?: string | null): boolean {
  // Check the raw folded text FIRST: normalization strips outer underscores/
  // punctuation, which would otherwise disguise a crafted `__proto__` key.
  if (text && isForbiddenKey(text.trim())) return true;
  if (isForbiddenKey(normalizeExpressionForSave(text))) return true;
  if (language && isForbiddenKey(language)) return true;
  return false;
}

/** Legacy storage key (unchanged rule): normalized, `.toLowerCase()`. */
export function expressionSaveKey(text: string, language: string): string {
  return `${normalizeExpressionForSave(text).toLowerCase()}_${language}`;
}

/**
 * Folded comparison key for duplicate detection and phrase recognition:
 * locale-aware (`foldForLookup` — Turkish `İ/ı`, NFC, case) over the
 * outer-punctuation-stripped expression. Never used as a storage key.
 */
export function expressionMatchKey(text: string, language: string): string {
  return foldForLookup(normalizeExpressionForSave(text), language);
}

/** Display-faithful prose between the first and last selected word spans. */
export function extractExpressionText(firstWordSpan: HTMLElement, lastWordSpan: HTMLElement): string {
  return visibleTextBetweenWords(firstWordSpan, lastWordSpan);
}
