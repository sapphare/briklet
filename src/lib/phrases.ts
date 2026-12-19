import type { WordAnnotation } from '../types';
import { foldForLookup } from './fold.ts';

/**
 * Multi-word phrase support.
 *
 * A phrase is just a `WordAnnotation` whose `word` contains spaces (e.g.
 * "vor allem"); the vocabulary key stays `${word.toLowerCase()}_${language}`.
 * This module provides:
 *  - `isPhrase` — is a word entry multi-word?
 *  - `phraseParts` — folded word tokens of a phrase (locale-aware)
 *  - `findPhraseMatches` — locate every saved phrase in a token stream
 *    (fuzzy: matches on word tokens only, ignoring case and the
 *    punctuation/whitespace between words; may not cross block boundaries or
 *    elements like <br>/<img>; longest phrase wins; claimed runs are skipped).
 *
 * BRK-01 (RECONCILED D2): token comparison uses `foldForLookup(text,
 * language)` — Turkish `İ/ı`, Spanish NFC/NFD and case all compare equal —
 * and logical word tokens split across a ZWNJ-only (`\u200C`) separator are
 * rejoined for matching, so Persian `به نظر می‌رسد` matches identically on
 * desktop web (`joinZwnj=false`, where the tokenizer splits at the ZWNJ)
 * and on Android RTL (`joinZwnj=true`). Stored keys and DOM structure are
 * never changed; only the comparison view joins.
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

/** Folded word tokens of a phrase ("Vor  allem" → ["vor","allem"]). */
export const phraseParts = (word: string, language?: string): string[] =>
  word.trim().split(/\s+/).filter(Boolean).map(part => foldForLookup(part, language));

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
    out.push({ word: ann.word, parts: phraseParts(ann.word, language) });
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

/** A separator joins two letter runs into one logical word only when it is
    nothing but ZWNJ (plus ordinary spaces) with no paragraph break. */
const isZwnjJoiner = (text: string): boolean =>
  text.includes('\u200C') && /^[\u200C\s]+$/u.test(text) && !/\n\s*\n/.test(text);

interface LogicalToken extends PhraseToken {
  /** Inclusive original-token span this logical token covers. */
  origStart: number;
  origEnd: number;
}

/**
 * Collapse [word][ZWNJ-only separator][word]… runs into single logical word
 * tokens for comparison. The joined text keeps the ZWNJ(s) and drops the
 * spaces around them, so `می` + ZWNJ + `رسد` compares as `می‌رسد` exactly
 * like the `joinZwnj=true` token. Separators, boundaries and all other
 * tokens pass through untouched with their original indices.
 */
const logicalTokens = (tokens: PhraseToken[]): LogicalToken[] => {
  const out: LogicalToken[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.isWord) {
      let text = t.text;
      let end = i;
      while (
        end + 2 < tokens.length &&
        !tokens[end + 1].isWord &&
        !tokens[end + 1].isBoundary &&
        isZwnjJoiner(tokens[end + 1].text) &&
        tokens[end + 2].isWord
      ) {
        const zwnjCount = (tokens[end + 1].text.match(/\u200C/g) ?? []).length;
        text += '\u200C'.repeat(zwnjCount) + tokens[end + 2].text;
        end += 2;
      }
      out.push({ text, isWord: true, el: t.el ?? null, origStart: i, origEnd: end });
      i = end;
    } else {
      out.push({ ...t, origStart: i, origEnd: i });
    }
  }
  return out;
};

/**
 * Find every saved phrase of `language` appearing in `tokens`.
 *
 * Returns a map of token index → the phrase match covering it (`start..end`
 * inclusive, indices into the ORIGINAL `tokens` array). Tokens between the
 * phrase's words (spaces, punctuation, line breaks) are skipped, but a run
 * containing a paragraph break (two+ newlines) or a boundary token (DOM
 * <br>/<img>) fails the match. Longest phrase wins when several start at
 * the same word, and a claimed run is never re-scanned.
 */
export function findPhraseMatches(
  tokens: PhraseToken[],
  vocabulary: Record<string, WordAnnotation>,
  language: string,
): Map<number, PhraseMatch> {
  const matches = new Map<number, PhraseMatch>();
  const candidates = phraseCandidates(vocabulary, language);
  if (candidates.length === 0) return matches;

  const logical = logicalTokens(tokens);

  let i = 0;
  while (i < logical.length) {
    const t = logical[i];
    if (!t.isWord) {
      i++;
      continue;
    }

    let best: PhraseMatch | null = null;
    for (const c of candidates) {
      let j = i; // logical-token cursor
      let k = 0; // phrase-part cursor
      let prevWord: LogicalToken | null = null;
      let ok = true;
      while (k < c.parts.length) {
        // Advance to the next word token (skip separators).
        while (j < logical.length && !logical[j].isWord) {
          // A paragraph break (blank line) or a hard boundary ends the run.
          if (logical[j].isBoundary || /\n\s*\n/.test(logical[j].text)) {
            ok = false;
            break;
          }
          j++;
        }
        if (!ok || j >= logical.length) {
          ok = false;
          break;
        }
        const w = logical[j];
        if (foldForLookup(w.text, language) !== c.parts[k] || (prevWord && !sameBlock(prevWord, w))) {
          ok = false;
          break;
        }
        prevWord = w;
        k++;
        j++;
      }
      if (ok) {
        // Report ORIGINAL token indices so callers marking DOM spans still
        // cover every underlying span of the (possibly ZWNJ-joined) run.
        best = { word: c.word, start: t.origStart, end: logical[j - 1].origEnd };
        break; // candidates are longest-first — first hit is the longest
      }
    }

    if (best) {
      for (let idx = best.start; idx <= best.end; idx++) matches.set(idx, best);
      // Skip the whole logical run — no overlapping phrases.
      while (i < logical.length && logical[i].origStart <= best.end) i++;
    } else {
      i++;
    }
  }
  return matches;
}

/**
 * Build the token list for the chapter reader's injected DOM: word spans in
 * document order, with <br>/<img> elements interleaved as boundaries so a
 * phrase can't match across them, and ZWNJ-only text nodes between adjacent
 * `span[data-word]` siblings emitted as separators so `findPhraseMatches`
 * can rejoin a ZWNJ-split word (می + ZWNJ + رسد) for comparison. Text
 * between words is otherwise implicit (the word spans are adjacent siblings
 * in the same block).
 */
export const collectDomTokens = (container: Element): PhraseToken[] => {
  const tokens: PhraseToken[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      const prev = tokens[tokens.length - 1];
      if (prev?.isWord && /^[\u200C]+$/u.test(text)) {
        tokens.push({ text, isWord: false });
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (el.matches?.('span[data-word]')) {
        tokens.push({ text: el.textContent || '', isWord: true, el });
      } else if (el.tagName === 'BR' || el.tagName === 'IMG') {
        tokens.push({ text: '', isWord: false, isBoundary: true, el });
      }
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
