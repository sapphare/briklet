import type { WordAnnotation } from '../../types';
import { findVocabularyMatch } from '../vocab.ts';

/**
 * Explicit "save this reply as a vocabulary expression" (§18/§24).
 *
 * Pure helpers only: the caller owns the confirmation UI, and the actual
 * write goes through the existing AppContext.saveWord flow (same key rule,
 * same applySaveWord merge) with `trackActivity: false`, so no XP, streak
 * or goal progress is awarded for an AI-reply save (mirrors the cards
 * import policy in cards.ts). Nothing here touches the network: saving
 * works entirely offline once a reply is on screen.
 */

/** Cap for the prefilled expression: a whole long reply is rarely one
 *  entry, and the field stays editable so the learner can trim it. */
export const EXPRESSION_PREFILL_MAX = 500;
/** usageContext cap for a newly saved entry (the source reply proves where
 *  the expression came from; existing entries keep their own context). */
export const EXPRESSION_CONTEXT_MAX = 300;

/** Save key, matching AppContext/applySaveWord (`word.toLowerCase()_lang`)
 *  after the same normalisation the save itself applies
 *  (`cleanExpressionText`: markdown stripped, whitespace collapsed), so
 *  duplicate checks in the editor can never disagree with the saved key. */
export function expressionKey(word: string, language: string): string {
  return `${cleanExpressionText(word).toLowerCase()}_${language}`;
}

/** Plain text for a vocabulary entry: markdown list/bold/italic/code
 *  markers from the rendered reply become plain words, whitespace
 *  (including line breaks) collapses to single spaces. */
export function cleanExpressionText(text: string): string {
  return text
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function capAtWordBoundary(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > max * 0.5 ? cut.slice(0, lastSpace) : cut).trim();
}

/** Initial editor value: the learner's text selection when they selected
 *  part of the reply, otherwise the cleaned reply itself (bounded). */
export function initialExpression(messageText: string, selectedText?: string | null): string {
  const selected = selectedText ? cleanExpressionText(selectedText) : '';
  return capAtWordBoundary(selected || cleanExpressionText(messageText), EXPRESSION_PREFILL_MAX);
}

/** The existing entry a save would merge into, if any (exact save key
    first, then the shared folded match in the same language). */
export function findExpression(
  vocabulary: Record<string, WordAnnotation>,
  word: string,
  language: string,
): WordAnnotation | undefined {
  const cleaned = cleanExpressionText(word);
  return vocabulary[expressionKey(cleaned, language)]
    ?? findVocabularyMatch(vocabulary, cleaned, language)?.entry;
}

/**
 * Annotation payload for saveWord. Never carries status, tags, definition,
 * image, parent or any SRS field, so applySaveWord preserves an existing
 * entry's status, schedule and annotations untouched:
 * - new entry: translation plus the source reply as usageContext.
 * - duplicate: only a translation the learner actually changed is written;
 *   an unchanged duplicate saves nothing but the (local, no-XP) touch.
 */
export function buildExpressionAnnotation(
  vocabulary: Record<string, WordAnnotation>,
  word: string,
  language: string,
  translation: string,
  sourceContext: string,
): { existing?: WordAnnotation; annotation: Partial<WordAnnotation> } {
  const existing = findExpression(vocabulary, word, language);
  const cleanedTranslation = translation.trim();
  if (existing) {
    return {
      existing,
      annotation: cleanedTranslation && cleanedTranslation !== existing.translation
        ? { translation: cleanedTranslation }
        : {},
    };
  }
  const context = capAtWordBoundary(cleanExpressionText(sourceContext), EXPRESSION_CONTEXT_MAX);
  return {
    annotation: {
      translation: cleanedTranslation,
      ...(context ? { usageContext: context } : {}),
    },
  };
}

export interface SaveWordFn {
  (word: string, language: string, annotation: Partial<WordAnnotation>, options?: { trackActivity?: boolean }): void;
}

/** One explicit, local save. Returns the cleaned word and whether it merged
 *  into an existing entry. Throws only if the underlying saveWord throws:
 *  the caller surfaces that and keeps the editor open. */
export function saveExpressionToVocabulary(input: {
  vocabulary: Record<string, WordAnnotation>;
  word: string;
  language: string;
  translation: string;
  sourceContext: string;
  saveWord: SaveWordFn;
}): { word: string; existing: boolean } {
  const word = cleanExpressionText(input.word);
  if (!word) throw new Error('saveExpression: cleaned expression is empty');
  const { existing, annotation } = buildExpressionAnnotation(
    input.vocabulary, word, input.language, input.translation, input.sourceContext,
  );
  input.saveWord(word, input.language, annotation, { trackActivity: false });
  return { word, existing: !!existing };
}
