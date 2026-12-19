import type { WordAnnotation } from '../types';
import { isPhrase, phraseParts } from './phrases.ts';
import { buildRecognitionIndex, resolveRecognizedWord } from './vocab.ts';

/** How much of a text's unique normalized vocabulary is annotated. */
export interface TextWordCoverage {
  /** Unique normalized words in the text (repeats collapse, perthe vocab key). */
  total: number;
  /** How many of them resolve to a vocabulary entry (or are covered by a
      saved phrase / are annotated under any status — ignoring counts too). */
  annotated: number;
}

/**
 * The single source of truth for a text's word coverage: the share of its
 * UNIQUE words covered by annotated vocabulary — INCLUDING ignored words.
 * Ignoring a word is a deliberate annotation ("I already know this" / a name /
 * not worth learning), so it is not a "new" word and counts as covered like any
 * other status. Words covered by an annotated phrase count through it — a
 * phrase like "vor allem" is ONE vocab entry, but the count is word-based, so
 * its parts are counted via the phrase.
 *
 * Both the Library/Home progress bar (`calculateTextProgress`) and the Library
 * word-processing status (`deriveBookCompletion`) read this one function, so
 * they can never disagree.
 */
export const textWordCoverage = (
  content: string,
  language: string,
  vocabulary: Record<string, WordAnnotation>,
): TextWordCoverage => {
  const words = content.toLowerCase().match(/[\p{L}\p{M}]+/gu) || [];
  const uniqueWords = Array.from(new Set(words));
  if (uniqueWords.length === 0) return { total: 0, annotated: 0 };

  const phraseWords = new Set(
    Object.values<WordAnnotation>(vocabulary)
      .filter(v => v.language === language && isPhrase(v.word))
      .flatMap(v => phraseParts(v.word)),
  );

  const recognitionIndex = buildRecognitionIndex(vocabulary, language);
  const annotated = uniqueWords.filter(word => {
    if (phraseWords.has(word)) return true;
    return !!resolveRecognizedWord(vocabulary, word, language, recognitionIndex);
  }).length;

  return { total: uniqueWords.length, annotated };
};

/**
 * Reading progress 0–100 for a text: the share of its unique words covered by
 * annotated vocabulary (including ignored). Shared by the Library cards and the
 * Home page so both always show the same number. (Only the bar is affected —
 * due counts for review still exclude ignored words.)
 */
export const calculateTextProgress = (
  content: string,
  language: string,
  vocabulary: Record<string, WordAnnotation>,
): number => {
  const { total, annotated } = textWordCoverage(content, language, vocabulary);
  if (total === 0) return 0;
  return Math.round((annotated / total) * 100);
};
