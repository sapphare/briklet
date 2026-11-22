import { requestStructuredAi } from './aiClient.ts';
import type { AiMessage, AiOptions } from './aiClient.ts';
import { isDue } from '../srs.ts';
import type { WordAnnotation } from '../../types.ts';

/** Per-feature budget (spec §3.4): cloze batches 1024 tokens, ≤5 exercises. */
export const CLOZE_MAX_TOKENS = 1024;
export const CLOZE_WORDS_MAX = 10;
export const CLOZE_COUNT_MAX = 5;
export const CLOZE_PROMPT_MAX = 200;
export const CLOZE_BLANK = '______';

export interface ClozeWord {
  word: string;
  translation: string;
}

export interface ClozeExercise {
  prompt: string;
  answer: string;
  sourceWord: string;
}

export interface ClozeSet {
  exercises: ClozeExercise[];
}

export interface ClozeRequestInput {
  language: string;
  words: string[];
  count: number;
}

/** Local grading contract: trim + locale-aware lowercase, nothing else.
 *  No punctuation stripping, stemming or fuzzy acceptance. */
export function normalizeClozeAnswer(value: string): string {
  return value.trim().toLocaleLowerCase();
}

export function isClozeAnswerCorrect(input: string, expected: string): boolean {
  return normalizeClozeAnswer(input) === normalizeClozeAnswer(expected);
}

/** One-edit spelling neighbour, used only to *describe* a miss. Correctness is
 *  never affected by it. */
export function isNearMiss(input: string, expected: string): boolean {
  const a = normalizeClozeAnswer(input);
  const b = normalizeClozeAnswer(expected);
  if (!a || a === b) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length === b.length) { i++; j++; }
    else if (a.length > b.length) i++;
    else j++;
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

const blankRuns = (text: string): RegExpMatchArray | null => text.match(/_{2,}/g);

/** Normalized prompt identity: lowercase, collapsed whitespace, every blank run
 *  folded to the canonical marker, so "The ___ cat" and "the ______cat" match. */
function normalizePrompt(prompt: string): string {
  return prompt.toLocaleLowerCase().replace(/_{2,}/g, CLOZE_BLANK).replace(/\s+/g, ' ').trim();
}

/** Prompt with the blank removed, normalized for the leakage check: tokens are
 *  separated so "station" does not match "stationary". */
function promptWithoutBlank(prompt: string): string {
  return prompt
    .replace(/_{2,}/g, ' ')
    .toLocaleLowerCase()
    .replace(/[.,!?;:…"«»„“”()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsToken(haystack: string, needle: string): boolean {
  if (!needle) return false;
  return haystack === needle
    || haystack.startsWith(`${needle} `)
    || haystack.endsWith(` ${needle}`)
    || haystack.includes(` ${needle} `);
}

/** One exercise: exactly one blank, prompt ≤200 chars, answer is one of the
 *  selected words, and the answer does not appear elsewhere in the prompt. */
export function isClozeExercise(value: unknown, words: readonly string[]): value is ClozeExercise {
  if (typeof value !== 'object' || value === null) return false;
  const { prompt, answer, sourceWord } = value as { prompt?: unknown; answer?: unknown; sourceWord?: unknown };
  if (typeof prompt !== 'string' || typeof answer !== 'string' || typeof sourceWord !== 'string') return false;
  const trimmedPrompt = prompt.trim();
  if (!trimmedPrompt || trimmedPrompt.length > CLOZE_PROMPT_MAX) return false;
  if (blankRuns(trimmedPrompt)?.length !== 1) return false;
  const trimmedAnswer = answer.trim();
  const trimmedSource = sourceWord.trim();
  if (!trimmedAnswer || !trimmedSource) return false;
  const allowed = new Set(words.map(word => normalizeClozeAnswer(word)));
  if (!allowed.has(normalizeClozeAnswer(trimmedAnswer))) return false;
  if (!allowed.has(normalizeClozeAnswer(trimmedSource))) return false;
  if (containsToken(promptWithoutBlank(trimmedPrompt), normalizeClozeAnswer(trimmedAnswer))) return false;
  return true;
}

/** The whole batch is accepted or rejected: 1..count exercises, every one
 *  valid, and no two prompts identical after normalization. A partially valid
 *  batch is never rendered (spec §10 / design §4). */
export function isClozeSetResponse(value: unknown, words: readonly string[], count: number): value is ClozeSet {
  if (typeof value !== 'object' || value === null) return false;
  const { exercises } = value as { exercises?: unknown };
  if (!Array.isArray(exercises)) return false;
  const wanted = Math.min(Math.max(1, Math.round(count)), CLOZE_COUNT_MAX);
  if (exercises.length < 1 || exercises.length > wanted) return false;
  if (!exercises.every(exercise => isClozeExercise(exercise, words))) return false;
  const prompts = new Set(exercises.map(exercise => normalizePrompt((exercise as ClozeExercise).prompt)));
  return prompts.size === exercises.length;
}

/** Eligible source words for a practice set: one language, ignored words
 *  excluded, capped at 10. `due` follows the real due list; `all` takes a
 *  deterministic alphabetical subset so the disclosure matches what is sent. */
export function selectClozeWords(
  vocabulary: Record<string, WordAnnotation>,
  language: string,
  mode: 'due' | 'all',
  now = Date.now(),
  limit = CLOZE_WORDS_MAX,
): ClozeWord[] {
  const pool = Object.values(vocabulary)
    .filter(entry => entry.language === language && entry.status !== 'ignore' && (mode === 'all' || isDue(entry, now)));
  const ordered = [...pool].sort((a, b) => mode === 'due'
    ? (a.dueAt ?? 0) - (b.dueAt ?? 0) || a.word.localeCompare(b.word)
    : a.word.localeCompare(b.word));
  return ordered
    .slice(0, Math.max(0, limit))
    .map(entry => ({ word: entry.word, translation: entry.translation }));
}

/** One bounded prompt: language, the exact selected words and the count. */
export function buildClozeMessages({ language, words, count }: ClozeRequestInput): AiMessage[] {
  const wanted = Math.min(Math.max(1, Math.round(count)), CLOZE_COUNT_MAX);
  const targets = [...words].slice(0, CLOZE_WORDS_MAX);
  const request = [
    `Write ${wanted} fill-in-the-blank vocabulary exercises in ${language}.`,
    `Target words: ${targets.join(', ')}.`,
    `Each sentence must contain exactly one blank marker written as ${CLOZE_BLANK} (replace the target word) and must not contain the target word anywhere else.`,
    `"answer" is the exact target word from the list; "sourceWord" is the same target word.`,
    `Keep each prompt at most ${CLOZE_PROMPT_MAX} characters. Do not repeat a sentence.`,
    `Return ONLY a JSON object: {"exercises":[{"prompt": string, "answer": string, "sourceWord": string}]}.`,
    `At most ${wanted} exercises.`,
  ];
  return [
    { role: 'system', content: 'You write short fill-in-the-blank vocabulary exercises. Return only the requested JSON.' },
    { role: 'user', content: request.join(' ') },
  ];
}

/** The single cloze request path. Validation depends on the selected words, so
 *  the caller passes them to the guard closure. */
export function requestClozeSet(input: ClozeRequestInput, opts: AiOptions): Promise<ClozeSet> {
  return requestStructuredAi(
    buildClozeMessages(input),
    (value): value is ClozeSet => isClozeSetResponse(value, input.words, input.count),
    { ...opts, maxTokens: CLOZE_MAX_TOKENS },
  );
}
