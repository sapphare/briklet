import type { WordAnnotation } from '../types';
import { isPhrase, phraseParts } from './phrases.ts';

/**
 * Reading progress 0–100 for a text: the share of its unique words covered by
 * annotated vocabulary — INCLUDING ignored words. Ignoring a word is a
 * deliberate annotation ("I already know this" / a name / not worth learning),
 * so it is not a "new" word and counts as covered like any other status.
 * Words covered by an annotated phrase count through it — a phrase like
 * "vor allem" is ONE vocab entry, but the bar is word-based, so its parts are
 * counted via the phrase. Shared by the Library cards and the Home page so
 * both always show the same number. (Only reading progress is affected — due
 * counts for review still exclude ignored words.)
 */
export const calculateTextProgress = (
  content: string,
  language: string,
  vocabulary: Record<string, WordAnnotation>,
): number => {
  const words = content.toLowerCase().match(/[\p{L}\p{M}]+/gu) || [];
  const uniqueWords = Array.from(new Set(words));
  if (uniqueWords.length === 0) return 0;

  const phraseWords = new Set(
    Object.values<WordAnnotation>(vocabulary)
      .filter(v => v.language === language && isPhrase(v.word))
      .flatMap(v => phraseParts(v.word)),
  );

  const annotatedCount = uniqueWords.filter(word => {
    if (phraseWords.has(word)) return true;
    const key = `${word}_${language}`;
    return !!vocabulary[key];
  }).length;

  return Math.round((annotatedCount / uniqueWords.length) * 100);
};
