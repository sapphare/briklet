import { requestStructuredAi } from './aiClient.ts';
import type { AiMessage, AiOptions } from './aiClient.ts';
import type { AppSettings, LanguageConfig, WordAnnotation } from '../../types.ts';
import { selectReviewQueue } from '../reviewQueue.ts';
import { resolveTranslation } from '../vocab.ts';

/** Per-feature budget from the spec (§3.4): stories 1024 tokens. */
export const STORY_MAX_TOKENS = 1024;
export const STORY_TITLE_MAX = 120;
export const STORY_MIN_WORDS = 150;
export const STORY_MAX_WORDS = 300;
/** Hard size guard on top of the word range (rendering safety, not style). */
export const STORY_CONTENT_MAX_CHARS = 6000;
export const STORY_WORDS_LIMIT = 20;

/** §22 concise length choices mapped to bounded word/token budgets. 'medium'
    is the historical 150–300 default, so older callers and drafts keep working. */
export type StoryLength = 'short' | 'medium' | 'long';
export const STORY_LENGTHS: Record<StoryLength, { minWords: number; maxWords: number; maxTokens: number }> = {
  short: { minWords: 100, maxWords: 150, maxTokens: 768 },
  medium: { minWords: STORY_MIN_WORDS, maxWords: STORY_MAX_WORDS, maxTokens: STORY_MAX_TOKENS },
  long: { minWords: 300, maxWords: 450, maxTokens: 1400 },
};

export function storyLengthBudget(length: StoryLength | undefined): { minWords: number; maxWords: number; maxTokens: number } {
  return STORY_LENGTHS[length ?? 'medium'] ?? STORY_LENGTHS.medium;
}

export interface StoryWord {
  word: string;
  translation: string;
}

export interface StoryDraft {
  title: string;
  content: string;
}

export interface StoryRequestInput {
  language: string;
  /** UI-only difficulty hint: 'Auto' or A1–C1. Never persisted. */
  level?: string;
  topic?: string;
  words?: StoryWord[];
  /** §22 length choice; 'medium' (150–300 words) is the default. */
  length?: StoryLength;
}

/** Whitespace word count — the same measure the spec's 150–300 range uses. */
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
}

/** Any HTML-looking tag makes the draft invalid: the reader expects plain text. */
const hasHtmlTag = (text: string): boolean => /<\s*\/?\s*[a-z!][^>]*>/i.test(text);

/** Type guard for a generated story. Title non-empty and ≤120 chars; content is
 *  plain text (no HTML), inside the chosen length's word range, and ≤6000
 *  characters. The preview lets the user edit outside the range before saving —
 *  this guards the model's output, not the user's edits. */
export function isStoryDraft(value: unknown, length: StoryLength = 'medium'): value is StoryDraft {
  if (typeof value !== 'object' || value === null) return false;
  const { title, content } = value as { title?: unknown; content?: unknown };
  if (typeof title !== 'string' || !title.trim() || title.trim().length > STORY_TITLE_MAX) return false;
  if (typeof content !== 'string') return false;
  const text = content.trim();
  if (!text || text.length > STORY_CONTENT_MAX_CHARS || hasHtmlTag(text)) return false;
  const budget = storyLengthBudget(length);
  const words = countWords(text);
  return words >= budget.minWords && words <= budget.maxWords;
}

/** Due words of ONE language, capped at 20, reduced to the two fields a story
 *  prompt may carry. Annotations (tags, definitions, SRS data) never leave the
 *  device. Ignored words are skipped: the user asked not to learn them. */
export function selectStoryWords(
  vocabulary: Record<string, WordAnnotation>,
  language: string,
  now = Date.now(),
  limit = STORY_WORDS_LIMIT,
  options?: { settings?: Pick<AppSettings, 'reviewPolicyByLanguage'> | null; languages?: LanguageConfig[] | null },
): StoryWord[] {
  const queue = selectReviewQueue({
    vocabulary,
    settings: options?.settings ?? undefined,
    preferences: { reviewLanguage: language, reviewStatus: 'all', reviewDueOnly: true, reviewSessionLimit: 0 },
    languages: options?.languages ?? [{ id: language, name: language }],
    now,
  });
  return queue.due
    .slice(0, Math.max(0, limit))
    .map(entry => ({ word: entry.word, translation: resolveTranslation(vocabulary, entry) }));
}

/** One bounded prompt: language, level, topic and (optionally) the selected
 *  words. `generateText` is deliberately not reused — its prompt cannot carry
 *  a word list (spec §8). */
export function buildStoryMessages({ language, level, topic, words = [], length = 'medium' }: StoryRequestInput): AiMessage[] {
  const targetWords = words.slice(0, STORY_WORDS_LIMIT).map(entry => entry.word);
  const trimmedTopic = (topic ?? '').trim().slice(0, STORY_TITLE_MAX);
  const budget = storyLengthBudget(length);
  const request = [
    'Write a short graded reading passage for a language learner.',
    `Language: ${language}.`,
    level && level !== 'Auto' ? `Level: ${level}.` : '',
    trimmedTopic ? `Topic: ${trimmedTopic}.` : '',
    targetWords.length ? `Use these words naturally: ${targetWords.join(', ')}.` : '',
    `Length: ${budget.minWords}-${budget.maxWords} words.`,
    'Plain text only: no HTML, no markdown, no headings.',
    `Return ONLY a JSON object: {"title": string (max ${STORY_TITLE_MAX} characters), "content": string}.`,
    'The title is in the same language as the text.',
  ].filter(Boolean);
  return [
    { role: 'system', content: 'You write short reading passages for language learners. Return only the requested JSON.' },
    { role: 'user', content: request.join(' ') },
  ];
}

/** The single story request path: one structured call with the length budget. */
export function requestStoryDraft(input: StoryRequestInput, opts: AiOptions): Promise<StoryDraft> {
  return requestStructuredAi(
    buildStoryMessages(input),
    (value): value is StoryDraft => isStoryDraft(value, input.length ?? 'medium'),
    { ...opts, maxTokens: storyLengthBudget(input.length).maxTokens },
  );
}

/** §22 inclusion check. Exact word forms only: an inflected appearance is not
    claimed as use, so the UI can state honestly what was found. Phrases are
    matched as consecutive tokens. */
export interface StoryWordUsage {
  used: StoryWord[];
  missing: StoryWord[];
}

function storyTokens(text: string, locale?: string): string[] {
  const normalized = text.normalize('NFC');
  let lowered: string;
  if (locale) {
    try { lowered = normalized.toLocaleLowerCase(locale); } catch { lowered = normalized.toLocaleLowerCase(); }
  } else {
    lowered = normalized.toLocaleLowerCase();
  }
  return lowered
    .split(/[^\p{L}\p{N}\p{M}\u200C]+/u)
    .filter(Boolean);
}

function containsSequence(tokens: string[], sequence: string[]): boolean {
  if (sequence.length === 0) return false;
  for (let start = 0; start + sequence.length <= tokens.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < sequence.length; offset += 1) {
      if (tokens[start + offset] !== sequence[offset]) { matched = false; break; }
    }
    if (matched) return true;
  }
  return false;
}

export function verifyStoryWords(content: string, words: StoryWord[], locale?: string): StoryWordUsage {
  const tokens = storyTokens(content, locale);
  const used: StoryWord[] = [];
  const missing: StoryWord[] = [];
  for (const word of words) {
    const sequence = storyTokens(word.word, locale);
    if (sequence.length > 0 && containsSequence(tokens, sequence)) used.push(word);
    else missing.push(word);
  }
  return { used, missing };
}

/** Exactly the payload `addText` receives on save: no provenance field, no
 *  vocabulary writes. Kept pure so the save shape is unit-testable. */
export function storyTextPayload(draft: StoryDraft, language: string) {
  return {
    title: draft.title.trim(),
    content: draft.content.trim(),
    language,
    format: 'text' as const,
  };
}
