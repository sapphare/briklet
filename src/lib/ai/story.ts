import { requestStructuredAi } from './aiClient.ts';
import type { AiMessage, AiOptions } from './aiClient.ts';
import { isDue } from '../srs.ts';
import type { WordAnnotation } from '../../types.ts';

/** Per-feature budget from the spec (§3.4): stories 1024 tokens. */
export const STORY_MAX_TOKENS = 1024;
export const STORY_TITLE_MAX = 120;
export const STORY_MIN_WORDS = 150;
export const STORY_MAX_WORDS = 300;
/** Hard size guard on top of the word range (rendering safety, not style). */
export const STORY_CONTENT_MAX_CHARS = 6000;
export const STORY_WORDS_LIMIT = 20;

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
}

/** Whitespace word count — the same measure the spec's 150–300 range uses. */
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
}

/** Any HTML-looking tag makes the draft invalid: the reader expects plain text. */
const hasHtmlTag = (text: string): boolean => /<\s*\/?\s*[a-z!][^>]*>/i.test(text);

/** Type guard for a generated story. Title non-empty and ≤120 chars; content is
 *  plain text (no HTML), 150–300 words, and ≤6000 characters. The preview lets
 *  the user edit outside the range before saving — this guards the model's
 *  output, not the user's edits. */
export function isStoryDraft(value: unknown): value is StoryDraft {
  if (typeof value !== 'object' || value === null) return false;
  const { title, content } = value as { title?: unknown; content?: unknown };
  if (typeof title !== 'string' || !title.trim() || title.trim().length > STORY_TITLE_MAX) return false;
  if (typeof content !== 'string') return false;
  const text = content.trim();
  if (!text || text.length > STORY_CONTENT_MAX_CHARS || hasHtmlTag(text)) return false;
  const words = countWords(text);
  return words >= STORY_MIN_WORDS && words <= STORY_MAX_WORDS;
}

/** Due words of ONE language, capped at 20, reduced to the two fields a story
 *  prompt may carry. Annotations (tags, definitions, SRS data) never leave the
 *  device. Ignored words are skipped: the user asked not to learn them. */
export function selectStoryWords(
  vocabulary: Record<string, WordAnnotation>,
  language: string,
  now = Date.now(),
  limit = STORY_WORDS_LIMIT,
): StoryWord[] {
  return Object.values(vocabulary)
    .filter(entry => entry.language === language && entry.status !== 'ignore' && isDue(entry, now))
    .slice(0, Math.max(0, limit))
    .map(entry => ({ word: entry.word, translation: entry.translation }));
}

/** One bounded prompt: language, level, topic and (optionally) the selected
 *  words. `generateText` is deliberately not reused — its prompt cannot carry
 *  a word list (spec §8). */
export function buildStoryMessages({ language, level, topic, words = [] }: StoryRequestInput): AiMessage[] {
  const targetWords = words.slice(0, STORY_WORDS_LIMIT).map(entry => entry.word);
  const trimmedTopic = (topic ?? '').trim().slice(0, STORY_TITLE_MAX);
  const request = [
    'Write a short graded reading passage for a language learner.',
    `Language: ${language}.`,
    level && level !== 'Auto' ? `Level: ${level}.` : '',
    trimmedTopic ? `Topic: ${trimmedTopic}.` : '',
    targetWords.length ? `Use these words naturally: ${targetWords.join(', ')}.` : '',
    `Length: ${STORY_MIN_WORDS}-${STORY_MAX_WORDS} words.`,
    'Plain text only: no HTML, no markdown, no headings.',
    `Return ONLY a JSON object: {"title": string (max ${STORY_TITLE_MAX} characters), "content": string}.`,
    'The title is in the same language as the text.',
  ].filter(Boolean);
  return [
    { role: 'system', content: 'You write short reading passages for language learners. Return only the requested JSON.' },
    { role: 'user', content: request.join(' ') },
  ];
}

/** The single story request path: one structured call with the feature budget. */
export function requestStoryDraft(input: StoryRequestInput, opts: AiOptions): Promise<StoryDraft> {
  return requestStructuredAi(buildStoryMessages(input), isStoryDraft, { ...opts, maxTokens: STORY_MAX_TOKENS });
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
