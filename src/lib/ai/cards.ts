import { requestStructuredAi } from './aiClient.ts';
import type { AiMessage, AiOptions } from './aiClient.ts';
import { chapterPlainText } from '../chapterHtml.ts';
import { findVocabularyMatch } from '../vocab.ts';
import { foldForLookup } from '../fold.ts';
import type { ReadingProgress, TextContent, WordAnnotation } from '../../types.ts';

/** Per-feature budget (spec §3.4): card batches 1024 tokens, ≤10 cards. */
export const CARDS_MAX_TOKENS = 1024;
export const CARDS_MAX = 10;
export const CARD_WORD_MAX = 64;
export const CARD_TRANSLATION_MAX = 120;
export const CARD_DEFINITION_MAX = 200;
export const CARD_EXAMPLE_MAX = 160;
export const CARDS_TOPIC_MAX = 120;
export const CARDS_EXCERPT_MAX = 700;

export interface CardDraft {
  word: string;
  translation: string;
  definition?: string;
  example?: string;
}

export interface CardSetResponse {
  cards: CardDraft[];
}

export interface CardRequestInput {
  /** Language the generated words are in. */
  language: string;
  /** Language the translations are in. */
  translationLanguage: string;
  topic?: string;
  /** Already-truncated passage slice (≤700 chars). */
  excerpt?: string;
  count: number;
}

export interface CardSaveFn {
  (word: string, language: string, annotation: Partial<WordAnnotation>, options?: { trackActivity?: boolean }): void;
}

export interface CardSaveResult {
  saved: CardDraft[];
  failed: { card: CardDraft; error: unknown }[];
}

/** The dedupe key AppContext itself uses (`word.toLowerCase()_language`). */
export function cardKey(word: string, language: string): string {
  return `${word.trim().toLowerCase()}_${language}`;
}

const isShortString = (value: unknown, max: number, min = 1): value is string =>
  typeof value === 'string' && value.trim().length >= min && value.length <= max;

/** One card: non-empty word/translation inside their caps; optional definition
 *  and example inside theirs. Unknown extra keys are tolerated. */
export function isCardDraft(value: unknown): value is CardDraft {
  if (typeof value !== 'object' || value === null) return false;
  const { word, translation, definition, example } = value as Record<string, unknown>;
  if (!isShortString(word, CARD_WORD_MAX) || !isShortString(translation, CARD_TRANSLATION_MAX)) return false;
  if (definition !== undefined && !isShortString(definition, CARD_DEFINITION_MAX, 0)) return false;
  if (example !== undefined && !isShortString(example, CARD_EXAMPLE_MAX, 0)) return false;
  return true;
}

/** The model's batch: 1..10 cards, every one valid. A batch with more than the
 *  cap is invalid — the prompt asks for `count`, and silently trimming would
 *  hide that the model ignored it. */
export function isCardSetResponse(value: unknown): value is CardSetResponse {
  if (typeof value !== 'object' || value === null) return false;
  const { cards } = value as { cards?: unknown };
  if (!Array.isArray(cards) || cards.length < 1 || cards.length > CARDS_MAX) return false;
  return cards.every(isCardDraft);
}

/** One bounded prompt: both languages, topic or passage, the count cap and the
 *  JSON contract. The passage slice is already ≤700 chars by construction. */
export function buildCardsMessages({
  language,
  translationLanguage,
  topic,
  excerpt,
  count,
}: CardRequestInput): AiMessage[] {
  const wanted = Math.min(Math.max(1, Math.round(count)), CARDS_MAX);
  const trimmedTopic = (topic ?? '').trim().slice(0, CARDS_TOPIC_MAX);
  const passage = (excerpt ?? '').trim().slice(0, CARDS_EXCERPT_MAX);
  const request = [
    `Draft ${wanted} vocabulary cards from ${trimmedTopic ? 'this topic' : 'this passage'}.`,
    `Words in: ${language}. Translations in: ${translationLanguage}.`,
    trimmedTopic ? `Topic: ${trimmedTopic}.` : '',
    passage ? `Passage: ${passage}` : '',
    passage ? 'Prefer words that appear verbatim in the passage; you may add one or two useful related words.' : '',
    'Pick useful words a learner would save; no proper nouns, no duplicates.',
    `Return ONLY a JSON object: {"cards":[{"word": string (max ${CARD_WORD_MAX}), "translation": string (max ${CARD_TRANSLATION_MAX}), "definition": string (max ${CARD_DEFINITION_MAX}, optional), "example": string (max ${CARD_EXAMPLE_MAX}, optional in ${language})}]}.`,
    `At most ${wanted} cards.`,
  ].filter(Boolean);
  return [
    { role: 'system', content: 'You draft vocabulary cards for a language learner. Return only the requested JSON.' },
    { role: 'user', content: request.join(' ') },
  ];
}

/** The single card-batch request path. */
export function requestCardSet(input: CardRequestInput, opts: AiOptions): Promise<CardSetResponse> {
  return requestStructuredAi(buildCardsMessages(input), isCardSetResponse, { ...opts, maxTokens: CARDS_MAX_TOKENS });
}

/** Which of the generated cards already exist in the vocabulary (same key rule
 *  as AppContext). Duplicates are surfaced by the review step, never skipped
 *  silently. Extra flags are additive:
 *  - duplicateInBatch: a later card repeats an earlier word in the same batch.
 *  - extracted: the word appears verbatim in the sent passage (passage mode).
 */
export function annotateExisting(
  cards: CardDraft[],
  vocabulary: Record<string, WordAnnotation>,
  language: string,
  excerpt?: string,
): { card: CardDraft; existing?: WordAnnotation; duplicateInBatch: boolean; extracted?: boolean }[] {
  const seen = new Set<string>();
  return cards.map(card => {
    const key = foldForLookup(card.word, language);
    const duplicateInBatch = seen.has(key);
    seen.add(key);
    return {
      card,
      existing: findVocabularyMatch(vocabulary, card.word, language)?.entry,
      duplicateInBatch,
      extracted: excerpt === undefined ? undefined : wordAppearsInExcerpt(card.word, excerpt, language),
    };
  });
}

const wordTokens = (value: string, locale?: string): string[] => {
  const normalized = value.normalize('NFC');
  let lowered: string;
  if (locale) {
    try { lowered = normalized.toLocaleLowerCase(locale); } catch { lowered = normalized.toLocaleLowerCase(); }
  } else {
    lowered = normalized.toLocaleLowerCase();
  }
  return lowered
    .split(/[^\p{L}\p{N}\p{M}\u200C]+/u)
    .filter(Boolean);
};

/** Exact-form check against the sent passage (no stemming, no fuzzy match). */
export function wordAppearsInExcerpt(word: string, excerpt: string, locale?: string): boolean {
  const target = wordTokens(word, locale);
  if (target.length === 0) return false;
  const source = wordTokens(excerpt, locale);
  for (let start = 0; start + target.length <= source.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < target.length; offset += 1) {
      if (source[start + offset] !== target[offset]) { matched = false; break; }
    }
    if (matched) return true;
  }
  return false;
}

/** §23 passage source: the saved reading position, not the first characters of
 *  the book. `atSavedPosition` is false only when the text was never opened or
 *  the saved position is the very beginning. */
export interface PassageWindow {
  excerpt: string;
  chapterIndex: number;
  chapterTitle?: string;
  atSavedPosition: boolean;
}

export function passageWindow(
  text: Pick<TextContent, 'content' | 'chapters'>,
  progress: Pick<ReadingProgress, 'chapterIndex' | 'anchor'> | undefined,
  max: number = CARDS_EXCERPT_MAX,
): PassageWindow {
  const chapters = text.chapters ?? [];
  const chapterIndex = progress && progress.chapterIndex >= 0 && progress.chapterIndex < chapters.length
    ? progress.chapterIndex
    : -1;
  const source = chapterIndex >= 0 ? chapterPlainText(chapters[chapterIndex].html) : (text.content ?? '');
  const chapterTitle = chapterIndex >= 0 ? chapters[chapterIndex].title : undefined;
  if (!source) return { excerpt: '', chapterIndex, chapterTitle, atSavedPosition: false };
  const anchor = Math.max(0, Math.min(progress?.anchor ?? 0, source.length));
  // Start a little before the saved anchor so the visible paragraph is whole,
  // then snap back to a sentence boundary within a bounded distance.
  let start = Math.max(0, anchor - 120);
  const before = source.slice(0, start);
  const boundary = Math.max(
    before.lastIndexOf('. '),
    before.lastIndexOf('! '),
    before.lastIndexOf('? '),
    before.lastIndexOf('؟ '),
    before.lastIndexOf('۔ '),
  );
  if (boundary >= 0 && start - boundary < 240) start = boundary + 2;
  const excerpt = source.slice(start, start + Math.max(0, max)).trim();
  return { excerpt, chapterIndex, chapterTitle, atSavedPosition: anchor > 0 };
}

/** annotation payload for saveWord: `example` maps to `usageContext` — there is
 *  no new persistent field. Never carries status or SRS fields, so an existing
 *  word keeps its schedule, status and tags. */
export function cardAnnotation(card: CardDraft): Partial<WordAnnotation> {
  const definition = card.definition?.trim();
  const example = card.example?.trim();
  return {
    translation: card.translation.trim(),
    ...(definition ? { definition } : {}),
    ...(example ? { usageContext: example } : {}),
  };
}

/** Sequential save with per-item outcomes. `trackActivity: false` on EVERY call
 *  — AI imports earn no XP, streak or goal progress (AppContext skips
 *  gamification for this flag). No transaction: partial success is reported as
 *  it happened. */
export function saveCardDrafts(cards: CardDraft[], language: string, saveWord: CardSaveFn): CardSaveResult {
  const saved: CardDraft[] = [];
  const failed: { card: CardDraft; error: unknown }[] = [];
  for (const card of cards) {
    try {
      saveWord(card.word.trim(), language, cardAnnotation(card), { trackActivity: false });
      saved.push(card);
    } catch (error) {
      failed.push({ card, error });
    }
  }
  return { saved, failed };
}
