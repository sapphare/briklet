import type { AppSettings, LanguageConfig, WordAnnotation } from '../../types.ts';
import { selectReviewQueue } from '../reviewQueue.ts';
import { resolveTranslation } from '../vocab.ts';
import type { AiMessage } from './aiClient.ts';

const SENTENCE_SPLIT_RE = /(?<=[.!?…؟۔。！？])\s+/;
const WORD_TOKEN_SPLIT_RE = /[^\p{L}\p{N}\p{M}\u200C'-]+/u;

const isSentenceBreak = (ch: string | undefined): boolean =>
  ch === '.' || ch === '!' || ch === '?' || ch === '…' || ch === '؟' || ch === '۔' || ch === '。' || ch === '！' || ch === '？' || ch === '\n';

const tokenizeForMatch = (value: string): string[] =>
  value.normalize('NFC').toLowerCase().split(WORD_TOKEN_SPLIT_RE).filter(Boolean);

function containsTokenSequence(tokens: string[], target: string[]): boolean {
  if (target.length === 0) return false;
  for (let start = 0; start + target.length <= tokens.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < target.length; offset += 1) {
      if (tokens[start + offset] !== target[offset]) { matched = false; break; }
    }
    if (matched) return true;
  }
  return false;
}

/** Sentence-slice a text around the phrase a user is asking about. Returns a
    bounded excerpt (the sentence containing the phrase plus its neighbours),
    or the first N characters when the phrase is absent. Never invents content. */
export function currentTextExcerpt(text: { content: string }, question: string, maxChars = 700): string {
  const content = (text.content ?? '').trim();
  if (!content) return '';
  const lowerQ = (question ?? '').normalize('NFC').toLowerCase();
  const phrases = lowerQ.split(WORD_TOKEN_SPLIT_RE).map(p => p.trim()).filter(p => p.length >= 3);
  let anchor = -1;
  if (phrases.length) {
    const lowerContent = content.normalize('NFC').toLowerCase();
    for (const phrase of phrases) {
      const idx = lowerContent.indexOf(phrase);
      if (idx !== -1) { anchor = idx; break; }
    }
  }
  if (anchor === -1) return content.slice(0, maxChars);
  const before = content.slice(Math.max(0, anchor - 350), anchor).split(SENTENCE_SPLIT_RE);
  const after = content.slice(anchor, anchor + 350).split(SENTENCE_SPLIT_RE);
  const excerptParts = [before.length >= 2 ? before[before.length - 2] : '', before[before.length - 1] ?? '', ...after.slice(0, 2)];
  const excerpt = excerptParts.filter(Boolean).join(' ').trim();
  return excerpt.slice(0, maxChars);
}

export function buildTranslationContext(word: string, surroundingText: string): { context: string } {
  const trimmed = (surroundingText ?? '').trim();
  if (!trimmed) return { context: '' };
  const sentences = trimmed.split(SENTENCE_SPLIT_RE).filter(Boolean);
  const targetTokens = tokenizeForMatch(word ?? '');
  let context = '';
  if (targetTokens.length > 0) {
    for (const sentence of sentences) {
      if (containsTokenSequence(tokenizeForMatch(sentence), targetTokens)) {
        context = sentence;
        break;
      }
    }
  }
  if (!context) {
    const lower = `${(word ?? '').normalize('NFC').toLowerCase()}`;
    for (const sentence of sentences) {
      if (sentence.normalize('NFC').toLowerCase().includes(lower)) {
        context = sentence;
        break;
      }
    }
  }
  if (!context) context = sentences[0] ?? trimmed;
  return { context: context.slice(0, 300) };
}

/** Pure due-word list for the allowlisted 'listDueWords' tool draft. Returns
    at most 20 words (the tool schema cap); 'now' comes from the caller so the
    result is deterministic. Returns collapsed summaries, not raw records. */
export function listDueWords(
  vocabulary: Record<string, WordAnnotation>,
  now = Date.now(),
  language?: string,
  options?: { settings?: Pick<AppSettings, 'reviewPolicyByLanguage'> | null; languages?: LanguageConfig[] | null },
): WordAnnotation[] {
  const queue = selectReviewQueue({
    vocabulary,
    settings: options?.settings ?? undefined,
    preferences: {
      reviewLanguage: typeof language === 'string' && language.length > 0 ? language : 'all',
      reviewStatus: 'all',
      reviewDueOnly: true,
      reviewSessionLimit: 0,
    },
    languages: options?.languages ?? undefined,
    now,
  });
  return queue.due.slice(0, 20);
}

/** The sentence containing a character offset, bounded. Sentence boundaries
    are `. ! ? …` or a newline (paragraph break). Used for exact-occurrence
    context (§8/§10): the tapped word's own sentence, never a search hit for
    the first matching word elsewhere in the text. */
export function sentenceAroundOffset(content: string, charOffset: number, maxChars = 300): string {
  const text = content ?? '';
  if (!text.trim()) return '';
  const offset = Math.max(0, Math.min(text.length - 1, Math.floor(charOffset) || 0));
  let start = offset;
  while (start > 0 && !isSentenceBreak(text[start - 1])) start--;
  while (start < offset && /\s/.test(text[start] ?? '')) start++;
  let end = offset;
  while (end < text.length && !isSentenceBreak(text[end])) end++;
  if (end < text.length) end++; // keep the terminator
  const sentence = text.slice(start, end).replace(/\s+/g, ' ').trim();
  if (sentence.length <= maxChars) return sentence;
  // Overlong sentence/paragraph: keep a bounded window centred on the word.
  const half = Math.floor(maxChars / 2);
  const winStart = Math.max(0, offset - half);
  return text.slice(winStart, winStart + maxChars).replace(/\s+/g, ' ').trim();
}

/** Bounded excerpt centred on a character offset, expanded to sentence
    boundaries where they fall inside the budget (§8 reader capture). A
    single overlong sentence is windowed around the offset instead. */
export function excerptAroundOffset(content: string, charOffset: number, maxChars = 700): string {
  const text = content ?? '';
  if (!text.trim()) return '';
  const offset = Math.max(0, Math.min(text.length - 1, Math.floor(charOffset) || 0));
  let start = Math.max(0, offset - Math.floor(maxChars / 2));
  while (start > 0 && start < offset && !isSentenceBreak(text[start - 1])) start++;
  while (start < offset && /\s/.test(text[start] ?? '')) start++;
  let end = Math.min(text.length, offset + Math.ceil(maxChars / 2));
  while (end > offset && !isSentenceBreak(text[end - 1])) end--;
  if (end <= start) {
    const winStart = Math.max(0, Math.min(offset - Math.floor(maxChars / 2), text.length - maxChars));
    return text.slice(winStart, winStart + maxChars).replace(/\s+/g, ' ').trim();
  }
  return text.slice(start, end).replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

/** Bounded excerpt starting at the sentence containing a character offset
    and running forward (§8 visible passage): the reader's first visible
    word anchors the passage the learner is actually looking at. */
export function excerptFromOffset(content: string, charOffset: number, maxChars = 700): string {
  const text = content ?? '';
  if (!text.trim()) return '';
  const offset = Math.max(0, Math.min(text.length - 1, Math.floor(charOffset) || 0));
  let start = offset;
  while (start > 0 && !isSentenceBreak(text[start - 1])) start--;
  while (start < offset && /\s/.test(text[start] ?? '')) start++;
  let end = Math.min(text.length, start + maxChars);
  while (end > start && !isSentenceBreak(text[end - 1])) end--;
  if (end <= start) {
    return text.slice(start, start + maxChars).replace(/\s+/g, ' ').trim();
  }
  return text.slice(start, end).replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

/** The sentence containing a tapped word element in a live reader DOM
    (§8/§10): measures the element's character offset inside its nearest
    block (paragraph/heading/list item, else the reader container) with a
    Range, then cuts that exact sentence. Returns '' when unavailable so
    callers fall back to their existing extraction instead of guessing. */
export function sentenceAtDomElement(el: HTMLElement): string {
  const block = el.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote')
    ?? el.parentElement?.closest('div')
    ?? el.parentElement;
  if (!block) return '';
  try {
    const range = document.createRange();
    range.selectNodeContents(block);
    range.setEnd(el, 0);
    return sentenceAroundOffset(block.textContent ?? '', range.toString().length);
  } catch {
    return '';
  }
}

/** The current text a chat caller may attach: a bounded reader capture cut
    at the reading position by the reader. Raw content alone never attaches
    (see buildChatContext, review F2). */
export interface ChatContextText {
  id?: string;
  title?: string;
  language?: string;
  content?: string;
  excerpt?: string;
  chapterIndex?: number;
  chapterTitle?: string;
}

export interface BuildChatContextOptions {
  history: AiMessage[];
  vocabulary?: Record<string, WordAnnotation>;
  currentText?: ChatContextText;
  /** Explicit opt-ins. Both default off; the caller's toggles must be passed
      through here — omitting them silently dropped both attachments (§5). */
  attachText?: boolean;
  attachWords?: boolean;
  /** Only vocabulary in this language is eligible when attaching (§20): the
      outgoing subset and the dialog's visible count share this one filter. */
  vocabularyLanguage?: string;
  /** Per-language review policies for eligibility (defaults to 'both'). */
  settings?: Pick<AppSettings, 'reviewPolicyByLanguage'> | null;
  languages?: LanguageConfig[] | null;
  /** Deterministic "now" for due-word ranking; defaults to Date.now(). */
  now?: number;
}

/** Bounded chat context. Real content only for opt-in inputs: a relevant,
    bounded vocabulary subset when attachWords is on, and a bounded excerpt
    of the current text when attachText is on. Named options only — the old
    positional flags were omitted by the sole UI caller, so attachments
    showed as enabled while nothing was sent (§5, P0). */
export function buildChatContext({
  history,
  vocabulary = {},
  currentText,
  attachText = false,
  attachWords = false,
  vocabularyLanguage,
  settings,
  languages,
  now,
}: BuildChatContextOptions): AiMessage[] {
  const messages: AiMessage[] = [];
  let system = 'You are Brikky, a concise language tutor. Answer directly, no markdown headings. '
    + 'Use the attached passage and vocabulary when relevant, and explain words from that passage when it is attached. '
    + 'Never claim to see a text or words that were not attached. Keep answers to simple questions short.';
  const question = [...history].reverse().find(m => m.role === 'user')?.content ?? '';
  if (attachWords) {
    const questionWords = new Set(question.normalize('NFC').toLowerCase().split(WORD_TOKEN_SPLIT_RE).filter(w => w.length >= 2));
    // Shared selector pool: policy-eligible, non-ignored entries in the
    // attached language; ranking prefers question words, then due cards.
    const queue = selectReviewQueue({
      vocabulary,
      settings: settings ?? undefined,
      preferences: {
        reviewLanguage: vocabularyLanguage ?? 'all',
        reviewStatus: 'all',
        reviewDueOnly: false,
        reviewSessionLimit: 0,
      },
      languages: languages ?? undefined,
      now: now ?? Date.now(),
    });
    const dueKeys = new Set(queue.dueKeys);
    const rank = (key: string, w: WordAnnotation) =>
      (questionWords.has(w.word.normalize('NFC').toLowerCase()) ? 0 : dueKeys.has(key) ? 1 : 2);
    const words: string[] = [];
    let length = 0;
    const pool = queue.matchingKeys.map((key, index) => ({ key, entry: queue.matching[index] }));
    for (const { entry: w } of pool.sort((a, b) => rank(a.key, a.entry) - rank(b.key, b.entry)).slice(0, 20)) {
      const label = `${w.word} (${resolveTranslation(vocabulary, w)})`;
      if (length + label.length > 700) break;
      words.push(label);
      length += label.length + 2;
    }
    if (words.length) system += ` Learner vocabulary: ${words.join(', ')}.`;
  }
  messages.push({ role: 'system', content: system });
  if (attachText && currentText) {
    // Only a caller-supplied reader capture attaches (§8, review F2): it is
    // already cut at the actual reading position. Raw content without a
    // capture attaches NOTHING — cutting it here by question search (or to
    // the opening) would silently send chapter 1 to a chapter-8 question.
    const excerpt = currentText.excerpt?.trim() ?? '';
    if (excerpt) {
      const where = currentText.chapterTitle ? `, chapter "${currentText.chapterTitle}"` : '';
      messages.push({ role: 'system', content: `Current book "${currentText.title ?? ''}"${where} excerpt: ${excerpt.slice(0, 700)}` });
    }
  }
  messages.push(...history.slice(-10));
  return messages;
}
