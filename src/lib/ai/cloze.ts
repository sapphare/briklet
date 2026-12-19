import { requestStructuredAi } from './aiClient.ts';
import type { AiMessage, AiOptions } from './aiClient.ts';
import type { AppSettings, LanguageConfig, WordAnnotation } from '../../types.ts';
import { selectReviewQueue } from '../reviewQueue.ts';
import { resolveTranslation } from '../vocab.ts';

/** Per-feature budget (spec §3.4): cloze batches 1024 tokens, ≤5 exercises. */
export const CLOZE_MAX_TOKENS = 1024;
export const CLOZE_WORDS_MAX = 10;
export const CLOZE_COUNT_MAX = 5;
export const CLOZE_PROMPT_MAX = 200;
export const CLOZE_BLANK = '______';
/** Explicit accepted variants the generator may add (inflections, articles). */
export const CLOZE_VARIANTS_MAX = 3;
export const CLOZE_VARIANT_MAX = 40;

export interface ClozeWord {
  word: string;
  translation: string;
}

export interface ClozeExercise {
  prompt: string;
  answer: string;
  sourceWord: string;
  /** Extra accepted spellings of the answer, validated by the batch guard. */
  variants?: string[];
}

export interface ClozeSet {
  exercises: ClozeExercise[];
}

export interface ClozeRequestInput {
  language: string;
  words: string[];
  count: number;
}

function toLowerLocale(value: string, locale?: string): string {
  if (!locale) return value.toLocaleLowerCase();
  try { return value.toLocaleLowerCase(locale); } catch { return value.toLocaleLowerCase(); }
}

/** Local grading contract: NFC, every space separator collapsed to one space,
    trim, then a language-aware lowercase (Turkish dotted/dotless i). No
    punctuation stripping, stemming or fuzzy acceptance. ZWNJ stays: it is
    meaningful in Persian. */
export function normalizeClozeAnswer(value: string, locale?: string): string {
  const normalized = value.normalize('NFC').replace(/[\s\u00A0\u2007\u202F]+/gu, ' ').trim();
  return toLowerLocale(normalized, locale);
}

/** Exact answer or one of the explicitly configured variants. */
export function isClozeAnswerCorrect(input: string, expected: string, variants: readonly string[] = [], locale?: string): boolean {
  const given = normalizeClozeAnswer(input, locale);
  return [expected, ...variants].some(value => normalizeClozeAnswer(value, locale) === given);
}

/** One-edit spelling neighbour, used only to *describe* a miss. Correctness is
 *  never affected by it. */
export function isNearMiss(input: string, expected: string, locale?: string): boolean {
  const a = normalizeClozeAnswer(input, locale);
  const b = normalizeClozeAnswer(expected, locale);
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

/** Normalized prompt identity: NFC, locale-aware lowercase, collapsed
 *  whitespace, every blank run folded to the canonical marker, so
 *  "The ___ cat" and "the ______cat" match. */
function normalizePrompt(prompt: string, locale?: string): string {
  return toLowerLocale(prompt.normalize('NFC'), locale).replace(/_{2,}/g, CLOZE_BLANK).replace(/\s+/g, ' ').trim();
}

/** Prompt with the blank removed, normalized for the leakage check: tokens are
 *  separated so "station" does not match "stationary". */
function promptWithoutBlank(prompt: string, locale?: string): string {
  const stripped = prompt.normalize('NFC').replace(/_{2,}/g, ' ');
  return toLowerLocale(stripped, locale)
    .replace(/[.,!?;:…"«»„“”()[\]{}¿¡،؛؟۔。！？]/g, ' ')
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

/** Shared leading characters of two normalized forms. */
function sharedPrefix(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let index = 0;
  while (index < max && a[index] === b[index]) index += 1;
  return index;
}

/** Bounded edit distance (returns > limit as soon as it is exceeded). */
function editDistanceWithin(a: string, b: string, limit: number): boolean {
  if (Math.abs(a.length - b.length) > limit) return false;
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    let rowMin = previous[0];
    for (let j = 1; j <= b.length; j += 1) {
      const temp = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = temp;
      rowMin = Math.min(rowMin, previous[j]);
    }
    if (rowMin > limit) return false;
  }
  return previous[b.length] <= limit;
}

/** One exercise: exactly one blank, prompt ≤200 chars, answer is one of the
 *  selected words, and the answer does not appear elsewhere in the prompt.
 *  Optional variants are bounded strings without blanks. */
export function isClozeExercise(value: unknown, words: readonly string[], locale?: string): value is ClozeExercise {
  if (typeof value !== 'object' || value === null) return false;
  const { prompt, answer, sourceWord, variants } = value as { prompt?: unknown; answer?: unknown; sourceWord?: unknown; variants?: unknown };
  if (typeof prompt !== 'string' || typeof answer !== 'string' || typeof sourceWord !== 'string') return false;
  const trimmedPrompt = prompt.trim();
  if (!trimmedPrompt || trimmedPrompt.length > CLOZE_PROMPT_MAX) return false;
  if (blankRuns(trimmedPrompt)?.length !== 1) return false;
  const trimmedAnswer = answer.trim();
  const trimmedSource = sourceWord.trim();
  if (!trimmedAnswer || !trimmedSource) return false;
  const allowed = new Set(words.map(word => normalizeClozeAnswer(word, locale)));
  const normalizedAnswer = normalizeClozeAnswer(trimmedAnswer, locale);
  const normalizedSource = normalizeClozeAnswer(trimmedSource, locale);
  if (!allowed.has(normalizedAnswer)) return false;
  if (!allowed.has(normalizedSource)) return false;
  const promptBody = promptWithoutBlank(trimmedPrompt, locale);
  if (containsToken(promptBody, normalizedAnswer)) return false;
  if (variants !== undefined) {
    if (!Array.isArray(variants) || variants.length > CLOZE_VARIANTS_MAX) return false;
    const otherTargets = allowed;
    for (const variant of variants) {
      if (typeof variant !== 'string') return false;
      const trimmed = variant.trim();
      if (!trimmed || trimmed.length > CLOZE_VARIANT_MAX) return false;
      if (blankRuns(trimmed)?.length) return false;
      const normalized = normalizeClozeAnswer(trimmed, locale);
      // §25 F12: a variant must never appear in the prompt either, or the
      // blank is given away by the accepted alternative.
      if (containsToken(promptBody, normalized)) return false;
      if (normalized === normalizedAnswer) continue;
      // §25 F13: conservative tie to the answer (shared 3-char stem or ≤2
      // edits), and never a different selected word (that would grade a
      // wrong answer as correct for this blank).
      if (normalized === normalizedSource && normalizedSource !== normalizedAnswer) return false;
      if (otherTargets.has(normalized) && normalized !== normalizedAnswer) return false;
      if (sharedPrefix(normalized, normalizedAnswer) < 3 && !editDistanceWithin(normalized, normalizedAnswer, 2)) return false;
    }
  }
  return true;
}

/** The whole batch is accepted or rejected: 1..count exercises, every one
 *  valid, no two prompts and no two answers identical after normalization.
 *  A partially valid batch is never rendered (spec §10 / design §4). */
export function isClozeSetResponse(value: unknown, words: readonly string[], count: number, locale?: string): value is ClozeSet {
  if (typeof value !== 'object' || value === null) return false;
  const { exercises } = value as { exercises?: unknown };
  if (!Array.isArray(exercises)) return false;
  const wanted = Math.min(Math.max(1, Math.round(count)), CLOZE_COUNT_MAX);
  if (exercises.length < 1 || exercises.length > wanted) return false;
  if (!exercises.every(exercise => isClozeExercise(exercise, words, locale))) return false;
  const prompts = new Set(exercises.map(exercise => normalizePrompt((exercise as ClozeExercise).prompt, locale)));
  if (prompts.size !== exercises.length) return false;
  const answers = new Set(exercises.map(exercise => normalizeClozeAnswer((exercise as ClozeExercise).answer, locale)));
  return answers.size === exercises.length;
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
  options?: { settings?: Pick<AppSettings, 'reviewPolicyByLanguage'> | null; languages?: LanguageConfig[] | null },
): ClozeWord[] {
  const queue = selectReviewQueue({
    vocabulary,
    settings: options?.settings ?? undefined,
    preferences: { reviewLanguage: language, reviewStatus: 'all', reviewDueOnly: mode === 'due', reviewSessionLimit: 0 },
    languages: options?.languages ?? [{ id: language, name: language }],
    now,
  });
  const pool = mode === 'due' ? queue.due : queue.matching;
  const ordered = [...pool].sort((a, b) => mode === 'due'
    ? (a.dueAt ?? 0) - (b.dueAt ?? 0) || a.word.localeCompare(b.word)
    : a.word.localeCompare(b.word));
  return ordered
    .slice(0, Math.max(0, limit))
    .map(entry => ({ word: entry.word, translation: resolveTranslation(vocabulary, entry) }));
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
    `If the language has common inflectional spellings of the answer, add up to ${CLOZE_VARIANTS_MAX} in "variants"; otherwise omit it. Do not invent unrelated words.`,
    `Keep each prompt at most ${CLOZE_PROMPT_MAX} characters. Do not repeat a sentence or an answer.`,
    `Return ONLY a JSON object: {"exercises":[{"prompt": string, "answer": string, "sourceWord": string, "variants": string[] (optional)}]}.`,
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
    (value): value is ClozeSet => isClozeSetResponse(value, input.words, input.count, input.language),
    { ...opts, maxTokens: CLOZE_MAX_TOKENS },
  );
}
