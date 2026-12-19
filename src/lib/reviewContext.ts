import type { WordAnnotation } from '../types.ts';
import { foldForLookup } from './fold.ts';

/**
 * Pure Review context helpers (review-context-edit-spec.md + arch addendum):
 *  - resolveReviewContext: ONE resolver shared by card display and editor
 *    prefill. String-authoritative usageContext: typeof usageContext ===
 *    'string' uses its trimmed value; '' means "no sentence" and never falls
 *    back to forms[].context. forms[].context fallback applies ONLY when
 *    usageContext === undefined (legacy entries that predate the field).
 *  - highlightReviewContext: splits the original sentence into verbatim
 *    segments with at most ONE matched range (word / recorded forms / accent
 *    match / conservative single-token inflection), case-folded through
 *    foldForLookup. Joining the segments always reproduces the sentence
 *    byte-for-byte.
 *  - resolveParentLabel: parent display word resolved from the linked
 *    parentId (current parent.word), falling back to the legacy parentWord.
 */

export interface ReviewContextSegment {
  text: string;
  match: boolean;
}

export interface ReviewContextHighlight {
  start: number;
  end: number;
}

export type ReviewContextEntry = Pick<WordAnnotation, 'word' | 'forms'> & { language?: string };

const TOKEN_RE = /[\p{L}\p{N}\p{M}\u200C]+(?:['’\-][\p{L}\p{N}\p{M}\u200C]+)*/gu;
const WHITESPACE_ONLY_RE = /^\s*$/u;
const COMBINING_MARK_RE = /\p{M}/gu;

interface Token {
  text: string;
  start: number;
  end: number;
  folded: string;
  accentFolded: string;
}

function accentFold(value: string): string {
  return value.normalize('NFD').replace(COMBINING_MARK_RE, '').normalize('NFC');
}

/** Card + editor prefill sentence. Display and edit use this same function. */
export function resolveReviewContext(
  entry: Pick<WordAnnotation, 'usageContext' | 'forms'> | null | undefined,
): string {
  if (!entry) return '';
  if (typeof entry.usageContext === 'string') return entry.usageContext.trim();
  if (Array.isArray(entry.forms)) {
    for (const form of entry.forms) {
      if (form && typeof form.context === 'string') {
        const trimmed = form.context.trim();
        if (trimmed) return trimmed;
      }
    }
  }
  return '';
}

/** Parent label: linked parent's current word (by parentId), else legacy parentWord. */
export function resolveParentLabel(
  vocabulary: Record<string, WordAnnotation>,
  entry: Pick<WordAnnotation, 'parentId' | 'parentWord' | 'language'> | null | undefined,
): string {
  if (!entry) return '';
  if (entry.parentId) {
    for (const key of Object.keys(vocabulary)) {
      const parent = vocabulary[key];
      if (parent && parent.id === entry.parentId && parent.language === entry.language) {
        const word = typeof parent.word === 'string' ? parent.word.trim() : '';
        if (word) return word;
      }
    }
  }
  return typeof entry.parentWord === 'string' ? entry.parentWord.trim() : '';
}

function tokenize(text: string, language?: string): Token[] {
  const tokens: Token[] = [];
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(text)) !== null) {
    const raw = match[0];
    const folded = foldForLookup(raw, language);
    tokens.push({
      text: raw,
      start: match.index,
      end: match.index + raw.length,
      folded,
      accentFolded: accentFold(folded),
    });
  }
  return tokens;
}

function collectTerms(entry: ReviewContextEntry, language?: string): string[] {
  const terms: string[] = [];
  const seen = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed) return;
    const key = foldForLookup(trimmed, language);
    if (!key || seen.has(key)) return;
    seen.add(key);
    terms.push(trimmed);
  };
  add(entry.word);
  if (Array.isArray(entry.forms)) {
    for (const form of entry.forms) add(form?.form);
  }
  return terms;
}

function sequenceMatches(
  sentence: string,
  tokens: Token[],
  start: number,
  targetKeys: string[],
  key: 'folded' | 'accentFolded',
): boolean {
  for (let j = 0; j < targetKeys.length; j++) {
    if (j > 0) {
      const prev = tokens[start + j - 1];
      const next = tokens[start + j];
      // A phrase matches only when its tokens are separated by whitespace
      // (never across punctuation), so the bold span never swallows commas.
      if (!WHITESPACE_ONLY_RE.test(sentence.slice(prev.end, next.start))) return false;
    }
    if (tokens[start + j][key] !== targetKeys[j]) return false;
  }
  return true;
}

function pickEarliest(candidates: ReviewContextHighlight[]): ReviewContextHighlight | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => (
    a.start - b.start || (b.end - b.start) - (a.end - a.start)
  ));
  return sorted[0];
}

function findSequenceHighlight(
  sentence: string,
  tokens: Token[],
  termTokens: Token[][],
  key: 'folded' | 'accentFolded',
): ReviewContextHighlight | null {
  const candidates: ReviewContextHighlight[] = [];
  for (const target of termTokens) {
    const length = target.length;
    if (length === 0) continue;
    const targetKeys = target.map((token) => token[key]);
    if (targetKeys.some((value) => !value)) continue;
    for (let i = 0; i + length <= tokens.length; i++) {
      if (!sequenceMatches(sentence, tokens, i, targetKeys, key)) continue;
      candidates.push({ start: tokens[i].start, end: tokens[i + length - 1].end });
    }
  }
  return pickEarliest(candidates);
}

/**
 * Find the single range to bold in `sentence`, or null when nothing matches.
 * Priority: direct folded word/forms match -> accent-folded whole-token/phrase
 * match -> conservative single-token inflection of a word/form.
 */
export function findReviewContextHighlight(
  sentence: string,
  entry: ReviewContextEntry | null | undefined,
): ReviewContextHighlight | null {
  if (!sentence || !entry) return null;
  const language = typeof entry.language === 'string' ? entry.language : undefined;
  const tokens = tokenize(sentence, language);
  if (tokens.length === 0) return null;
  const terms = collectTerms(entry, language);
  if (terms.length === 0) return null;
  const termTokens = terms
    .map((term) => tokenize(term, language))
    .filter((tokensForTerm) => tokensForTerm.length > 0);
  if (termTokens.length === 0) return null;

  // 1. Direct case/whitespace-folded match (accents and ZWNJ preserved).
  const direct = findSequenceHighlight(sentence, tokens, termTokens, 'folded');
  if (direct) return direct;

  // 2. Accent-folded whole-token / whole-phrase match (cafe -> café).
  const accent = findSequenceHighlight(sentence, tokens, termTokens, 'accentFolded');
  if (accent) return accent;

  // 3. One conservative single-token inflection match, skipping words under
  //    4 characters. Prefer the closest-length candidate; bold only one token.
  const inflectionTargets: Array<{ folded: string; termIndex: number }> = [];
  termTokens.forEach((target, termIndex) => {
    if (target.length !== 1) return;
    const folded = target[0].accentFolded;
    if (folded.length < 4) return;
    inflectionTargets.push({ folded, termIndex });
  });
  if (inflectionTargets.length === 0) return null;

  const inflectionCandidates: Array<ReviewContextHighlight & {
    lengthDiff: number;
    tokenIndex: number;
    termIndex: number;
  }> = [];
  tokens.forEach((token, tokenIndex) => {
    const tokenFolded = token.accentFolded;
    if (tokenFolded.length === 0) return;
    for (const target of inflectionTargets) {
      const wordFolded = target.folded;
      const minLength = Math.min(tokenFolded.length, wordFolded.length);
      const maxLength = Math.max(tokenFolded.length, wordFolded.length);
      const lengthDiff = maxLength - minLength;
      if (lengthDiff < 1 || lengthDiff > 5) continue;
      const prefixRequired = Math.max(4, minLength - 2);
      if (tokenFolded.slice(0, prefixRequired) !== wordFolded.slice(0, prefixRequired)) continue;
      inflectionCandidates.push({
        start: token.start,
        end: token.end,
        lengthDiff,
        tokenIndex,
        termIndex: target.termIndex,
      });
    }
  });
  if (inflectionCandidates.length === 0) return null;
  inflectionCandidates.sort((a, b) => (
    a.lengthDiff - b.lengthDiff
    || a.tokenIndex - b.tokenIndex
    || a.termIndex - b.termIndex
  ));
  const best = inflectionCandidates[0];
  return { start: best.start, end: best.end };
}

/**
 * Split `sentence` into verbatim text segments with a single `match: true`
 * segment when a target is found. Joining segments reproduces `sentence`.
 */
export function highlightReviewContext(
  sentence: string,
  entry: ReviewContextEntry | null | undefined,
): ReviewContextSegment[] {
  if (!sentence) return [];
  const highlight = findReviewContextHighlight(sentence, entry);
  if (!highlight) return [{ text: sentence, match: false }];
  const segments: ReviewContextSegment[] = [];
  if (highlight.start > 0) segments.push({ text: sentence.slice(0, highlight.start), match: false });
  segments.push({ text: sentence.slice(highlight.start, highlight.end), match: true });
  if (highlight.end < sentence.length) segments.push({ text: sentence.slice(highlight.end), match: false });
  return segments;
}
