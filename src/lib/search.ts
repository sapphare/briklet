/**
 * In-text search engine, shared by the token reader (ReadingView) and the
 * chapter reader (ChapterReader).
 *
 * Both readers render text as a stream of word spans with whitespace between
 * them, so a query like "the wind" must be able to span a word boundary. The
 * engine works on the TOKEN STREAM (not the raw string): it builds a
 * normalized haystack by joining the word tokens with single spaces, finds
 * matches there, and reports back the token ranges each match covers.
 *
 * Case-insensitive; leading/trailing whitespace is ignored; queries are
 * matched on word boundaries when they start/end with a word character.
 */

/** A single word (or phrase) span in the stream. */
export interface SearchSpan {
  /** The text this span displays (original case). */
  text: string;
  /** Token-stream index of this span (used by the token reader). */
  index: number;
  /** Optional DOM element (used by the chapter reader's injected DOM). */
  el?: HTMLElement;
}

export interface SearchMatch {
  /** Inclusive span-index range of the match. */
  lo: number;
  hi: number;
  /** The matched text with the query's case (for display). */
  text: string;
}

/**
 * Find all matches of `query` in `spans`, returned in document order.
 * A match may span several spans (multi-word queries). Non-word spans
 * (whitespace/punctuation) should NOT be included in `spans` — they're
 * implied by the single-space join.
 */
export function findMatches(query: string, spans: SearchSpan[]): SearchMatch[] {
  const q = normalize(query);
  if (!q || spans.length === 0) return [];

  // Build the haystack + a map from haystack char offset → span index.
  // Words are joined with a single space so multi-word queries can cross
  // span boundaries. Only letters/digits/marks matter for matching; other
  // characters (punctuation) are dropped from the haystack but offsets stay
  // span-accurate because we index per word.
  let hay = '';
  const charToSpan: number[] = [];
  for (const s of spans) {
    const word = normalize(s.text);
    if (hay) hay += ' ';
    for (let i = 0; i < word.length; i++) {
      hay += word[i];
      charToSpan.push(s.index);
    }
    charToSpan.push(s.index); // trailing position (word boundary) maps to the word too
  }

  // span index (token-stream index) → position in the `spans` array, so
  // building the match text is O(match length) instead of a linear scan.
  const indexToPos = new Map<number, number>();
  spans.forEach((s, i) => indexToPos.set(s.index, i));

  const matches: SearchMatch[] = [];
  let from = 0;
  while (from <= hay.length - q.length) {
    const idx = hay.indexOf(q, from);
    if (idx === -1) break;
    // Word-boundary guard: don't match "cat" inside "cathedral". The char
    // before/after the match must be a non-letter or a boundary.
    const loOk = idx === 0 || !isWordChar(hay[idx - 1]);
    const hiOk = idx + q.length >= hay.length || !isWordChar(hay[idx + q.length]);
    if (loOk && hiOk) {
      const lo = charToSpan[idx];
      const hi = charToSpan[idx + q.length - 1];
      const loPos = indexToPos.get(lo) ?? 0;
      const hiPos = indexToPos.get(hi) ?? loPos;
      matches.push({
        lo,
        hi,
        text: spans.slice(loPos, hiPos + 1).map(s => s.text).join(' '),
      });
      from = idx + q.length;
    } else {
      from = idx + 1;
    }
  }
  return matches;
}

/**
 * Regex source for ONE word token: a `[\p{L}\p{M}]+` run. With `joinZwnj`
 * (Android Persian/Arabic only), letter runs joined by an internal U+200C
 * ZERO WIDTH NON-JOINER count as the single word they are when read
 * (می‌روم, کتاب‌های, می‌خوانم) instead of splitting at the ZWNJ. A leading,
 * trailing or doubled ZWNJ never joins. The stored text is untouched — the
 * ZWNJ stays inside the token — and this is the single definition the flat
 * reader, the book word-wrapper and the search index share, so their token
 * counts/offsets cannot drift apart. Default (every other platform) is the
 * plain run, exactly as before.
 */
export const wordTokenPattern = (joinZwnj = false): string =>
  joinZwnj
    ? String.raw`[\p{L}\p{M}]+(?:\u200C[\p{L}\p{M}]+)*`
    : String.raw`[\p{L}\p{M}]+`;

/**
 * Tokenize plain text into search spans — one token per word run (see
 * `wordTokenPattern`), in document order. This matches exactly how the
 * readers' wrapped DOM tokenizes (word spans never contain whitespace, so a
 * span is one token), which is what lets cross-chapter search compute ranges
 * against un-mounted chapters and have them align with the DOM once that
 * chapter mounts. Pass `joinZwnj` exactly when the mounted DOM was wrapped
 * with it (Android RTL books), or the indices would misalign.
 */
export function spansFromText(text: string, joinZwnj = false): SearchSpan[] {
  const spans: SearchSpan[] = [];
  const re = new RegExp(wordTokenPattern(joinZwnj), 'gu');
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) spans.push({ text: m[0], index: i++ });
  return spans;
}

/** Case-fold + trim a string for searching. */
function normalize(s: string): string {
  return s.trim().toLowerCase();
}

function isWordChar(c: string): boolean {
  return /[\p{L}\p{M}\p{N}]/u.test(c);
}
