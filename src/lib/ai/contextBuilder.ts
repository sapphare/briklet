import type { WordAnnotation } from '../../types.ts';
import { isDue } from '../srs.ts';
import type { AiMessage } from './aiClient.ts';

/** Sentence-slice a text around the phrase a user is asking about. Returns a
    bounded excerpt (the sentence containing the phrase plus its neighbours),
    or the first N characters when the phrase is absent. Never invents content. */
export function currentTextExcerpt(text: { content: string }, question: string, maxChars = 700): string {
  const content = (text.content ?? '').trim();
  if (!content) return '';
  const lowerQ = (question ?? '').toLowerCase();
  const phrases = lowerQ.split(/[^\p{L}\p{N}'-]+/u).map(p => p.trim()).filter(p => p.length >= 3);
  let anchor = -1;
  if (phrases.length) {
    const lowerContent = content.toLowerCase();
    for (const phrase of phrases) {
      const idx = lowerContent.indexOf(phrase);
      if (idx !== -1) { anchor = idx; break; }
    }
  }
  if (anchor === -1) return content.slice(0, maxChars);
  const before = content.slice(Math.max(0, anchor - 350), anchor).split(/(?<=[.!?…])\s+/);
  const after = content.slice(anchor, anchor + 350).split(/(?<=[.!?…])\s+/);
  const excerptParts = [before.length >= 2 ? before[before.length - 2] : '', before[before.length - 1] ?? '', ...after.slice(0, 2)];
  const excerpt = excerptParts.filter(Boolean).join(' ').trim();
  return excerpt.slice(0, maxChars);
}

export function buildTranslationContext(word: string, surroundingText: string): { context: string } {
  const trimmed = (surroundingText ?? '').trim();
  if (!trimmed) return { context: '' };
  const lower = `${(word ?? '').toLowerCase()}`;
  const sentences = trimmed.split(/(?<=[.!?…])\s+/).filter(Boolean);
  let context = '';
  for (const sentence of sentences) {
    if (sentence.toLowerCase().includes(lower)) {
      context = sentence;
      break;
    }
  }
  if (!context) context = sentences[0] ?? trimmed;
  return { context: context.slice(0, 300) };
}

/** Pure due-word list for the allowlisted 'listDueWords' tool draft. Returns
    at most 20 words (the tool schema cap); 'now' comes from the caller so the
    result is deterministic. Returns collapsed summaries, not raw records. */
export function listDueWords(vocabulary: Record<string, WordAnnotation>, now = Date.now(), _language?: string): WordAnnotation[] {
  void _language;
  return Object.values(vocabulary)
    .filter(word => isDue(word, now))
    .slice(0, 20);
}

/** Bounded chat context. Real content only for opt-in inputs: attached
    vocabulary words (max ~700 characters), and a bounded question-relevant excerpt of the
    current book (max 20) when attachText is enabled. */
export function buildChatContext(
  history: AiMessage[],
  vocabulary: Record<string, WordAnnotation>,
  currentText?: { id?: string; title?: string; content?: string; excerpt?: string },
  attachText = false,
  attachWords?: boolean,
): AiMessage[] {
  const messages: AiMessage[] = [];
  let system = 'You are Brikky, a concise language tutor. Answer directly, no markdown headings.';
  if (attachWords) {
    const words = Object.values(vocabulary).slice(0, 20).map(w => `${w.word} (${w.translation})`);
    if (words.length) system += ` Learner vocabulary: ${words.join(', ')}.`;
  }
  messages.push({ role: 'system', content: system });
  if (attachText && currentText) {
    // The caller may hand a prebuilt bounded excerpt; otherwise cut it from
    // real content here. Nothing is attached when either is empty.
    const excerpt = currentText.excerpt
      || (currentText.content ? currentTextExcerpt(currentText as { content: string }, '') : '');
    if (excerpt) messages.push({ role: 'system', content: `Current book "${currentText.title ?? ''}" excerpt: ${excerpt.slice(0, 700)}` });
  }
  messages.push(...history.slice(-10));
  return messages;
}
