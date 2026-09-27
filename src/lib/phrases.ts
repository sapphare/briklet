import type { WordAnnotation } from '../types';

/**
 * Multi-word phrase support.
 *
 * A phrase is just a `WordAnnotation` whose `word` contains spaces (e.g.
 * "vor allem"); the vocabulary key stays `${word.toLowerCase()}_${language}`.
 * This module provides:
 *  - `isPhrase` — is a word entry multi-word?
 *  - `phraseParts` — normalized lowercase word tokens of a phrase
 *  - `findPhraseMatches` — locate every saved phrase in a token stream
 *    (fuzzy: matches on word tokens only, ignoring case and the
 *    punctuation/whitespace between words; may not cross block boundaries or
 *    elements like <br>/<img>; longest phrase wins; claimed runs are skipped).
 */

export interface PhraseToken {
  /** Raw token text (for words: the word; for separators: the whitespace/punct). */
  text: string;
  isWord: boolean;
  /** Cannot be crossed while matching (e.g. <br>/<img> in the chapter DOM). */
  isBoundary?: boolean;
  /** DOM element the token came from — used for block-boundary checks. */
  el?: Element | null;
}

export interface PhraseMatch {
  /** The phrase exactly as saved in the vocabulary, e.g. "vor allem". */
  word: string;
  /** First token index (inclusive) in the `tokens` array. */
  start: number;
  /** Last token index (inclusive) in the `tokens` array. */
  end: number;
}

/** True when a vocabulary entry is a multi-word phrase. */
export const isPhrase = (word: string): boolean => word.trim().split(/\s+/).length > 1;

/** Normalized lowercase word tokens of a phrase ("Vor  allem" → ["vor","allem"]). */
export const phraseParts = (word: string): string[] => word.trim().toLowerCase().split(/\s+/);

/** Block-level containers — a phrase never spans across two of these. */
const BLOCK_SELECTOR =
  'p,div,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,pre,section,article,figure,header,footer,aside,main';

/** All phrases saved for a language, longest first (for longest-match). */
const phraseCandidates = (
  vocabulary: Record<string, WordAnnotation>,
  language: string,
): { word: string; parts: string[] }[] => {
  const suffix = `_${language}`;
  const out: { word: string; parts: string[] }[] = [];
  for (const [key, ann] of Object.entries(vocabulary)) {
    if (!key.endsWith(suffix) || !isPhrase(ann.word)) continue;
    out.push({ word: ann.word, parts: phraseParts(ann.word) });
  }
  out.sort((a, b) => b.parts.length - a.parts.length);
  return out;
};

const sameBlock = (a: PhraseToken, b: PhraseToken): boolean => {
  if (!a.el || !b.el) return true; // flat token stream — no boundary info
  if (a.el === b.el) return true;
  const blockOf = (el: Element): Element | null => el.closest(BLOCK_SELECTOR);
  return blockOf(a.el) === blockOf(b.el);
};

/**
 * Find every saved phrase of `language` appearing in `tokens`.
 *
 * Returns a map of token index → the phrase match covering it (`start..end`
 * inclusive). Tokens between the phrase's words (spaces, punctuation, line
 * breaks) are skipped, but a run containing a paragraph break (two+ newlines)
 * or a boundary token (DOM <br>/<img>) fails the match. Longest phrase wins
 * when several start at the same word, and a claimed run is never re-scanned.
 */
export function findPhraseMatches(
  tokens: PhraseToken[],
  vocabulary: Record<string, WordAnnotation>,
  language: string,
): Map<number, PhraseMatch> {
  const matches = new Map<number, PhraseMatch>();
  const candidates = phraseCandidates(vocabulary, language);
  if (candidates.length === 0) return matches;

  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (!t.isWord) {
      i++;
      continue;
    }

    let best: PhraseMatch | null = null;
    for (const c of candidates) {
      let j = i; // token cursor
      let k = 0; // phrase-part cursor
      let prevWord: PhraseToken | null = null;
      let ok = true;
      while (k < c.parts.length) {
        // Advance to the next word token (skip separators).
        while (j < tokens.length && !tokens[j].isWord) {
          // A paragraph break (blank line) or a hard boundary ends the run.
          if (tokens[j].isBoundary || /\n\s*\n/.test(tokens[j].text)) {
            ok = false;
            break;
          }
          j++;
        }
        if (!ok || j >= tokens.length) {
          ok = false;
          break;
        }
        const w = tokens[j];
        if (w.text.toLowerCase() !== c.parts[k] || (prevWord && !sameBlock(prevWord, w))) {
          ok = false;
          break;
        }
        prevWord = w;
        k++;
        j++;
      }
      if (ok) {
        best = { word: c.word, start: i, end: j - 1 };
        break; // candidates are longest-first — first hit is the longest
      }
    }

    if (best) {
      for (let idx = best.start; idx <= best.end; idx++) matches.set(idx, best);
      i = best.end + 1; // skip the whole run — no overlapping phrases
    } else {
      i++;
    }
  }
  return matches;
}

/**
 * Build the token list for the chapter reader's injected DOM: word spans in
 * document order, with <br>/<img> elements interleaved as boundaries so a
 * phrase can't match across them. Text between words is implicit (the word
 * spans are adjacent siblings in the same block).
 */
export const collectDomTokens = (container: Element): PhraseToken[] => {
  const tokens: PhraseToken[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT);
  let node: Node | null = walker.nextNode();
  while (node) {
    const el = node as Element;
    if (el.matches?.('span[data-word]')) {
      tokens.push({ text: el.textContent || '', isWord: true, el });
    } else if (el.tagName === 'BR' || el.tagName === 'IMG') {
      tokens.push({ text: '', isWord: false, isBoundary: true, el });
    }
    node = walker.nextNode();
  }
  return tokens;
};

/**
 * (Re)mark every `span[data-word]` in the chapter reader's injected DOM with
 * a `data-phrase` attribute when it's part of a saved multi-word phrase (the
 * spans read `data-phrase` to resolve click/hover/quick-status to the phrase
 * and to pick the phrase's status color).
 *
 * Returns the spans whose phrase membership changed (added/removed), so the
 * caller can re-color exactly those. Fast path: no phrases saved → stale
 * marks are cleared and nothing else is walked.
 */
export const applyPhraseMarks = (
  container: Element,
  vocabulary: Record<string, WordAnnotation>,
  language: string,
): Set<HTMLElement> => {
  const affected = new Set<HTMLElement>();
  const spans = Array.from(container.querySelectorAll<HTMLElement>('span[data-word]'));
  const hasPhrases = Object.values(vocabulary).some(v => v.language === language && isPhrase(v.word));
  if (!hasPhrases) {
    for (const s of spans) if ('phrase' in s.dataset) { delete s.dataset.phrase; affected.add(s); }
    return affected;
  }
  const tokens = collectDomTokens(container);
  const matches = findPhraseMatches(tokens, vocabulary, language);
  const assigned = new Map<HTMLElement, string>();
  for (const m of matches.values()) {
    for (let i = m.start; i <= m.end; i++) {
      const el = tokens[i].el as HTMLElement | undefined;
      if (el) assigned.set(el, m.word);
    }
  }
  for (const s of spans) {
    const next = assigned.get(s);
    if (s.dataset.phrase !== next) {
      if (next === undefined) delete s.dataset.phrase;
      else s.dataset.phrase = next;
      affected.add(s);
    }
  }
  return affected;
};
