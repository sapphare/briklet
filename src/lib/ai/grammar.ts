import { requestStructuredAi } from './aiClient.ts';
import type { AiMessage, AiOptions } from './aiClient.ts';

/** Caps from the spec (§6): the reply is prose, the correction stays short. */
export const GRAMMAR_REPLY_MAX = 2000;
export const GRAMMAR_CORRECTED_MAX = 500;
export const GRAMMAR_EXPLANATION_MAX = 500;
export const GRAMMAR_MAX_TOKENS = 512;

export interface GrammarFeedback {
  correct: boolean;
  /** Present and non-empty whenever `correct` is false. */
  corrected?: string;
  explanation?: string;
}

export interface GrammarChatResult {
  reply: string;
  feedback: GrammarFeedback;
}

/** One system instruction, appended to the normal Brikky system prompt: the
    model answers the message AND returns a machine-checkable verdict in the
    same reply. No second provider call. */
export const GRAMMAR_INSTRUCTION = [
  'Then check the grammar of the sentence(s) the user wrote.',
  'Return ONLY a JSON object with this shape:',
  '{"reply": string, "feedback": {"correct": boolean, "corrected": string, "explanation": string}}',
  `"reply" answers the user (max ${GRAMMAR_REPLY_MAX} characters).`,
  '"correct" is true when their sentence has no grammar mistake.',
  `When "correct" is false, "corrected" must contain the fixed sentence (max ${GRAMMAR_CORRECTED_MAX} characters);`,
  `"explanation" is an optional short reason (max ${GRAMMAR_EXPLANATION_MAX} characters).`,
  'Do not rewrite a correct sentence. No markdown fences, no text outside the JSON.',
].join(' ');

const isShortString = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;

/** Type guard for the structured grammar reply. Rejects a missing/empty reply,
    missing or non-boolean `correct`, a false verdict without a correction, and
    any field over its cap. Extra keys are tolerated (models add them freely). */
export function isGrammarChatResult(value: unknown): value is GrammarChatResult {
  if (typeof value !== 'object' || value === null) return false;
  const { reply, feedback } = value as { reply?: unknown; feedback?: unknown };
  if (typeof reply !== 'string' || !reply.trim() || reply.length > GRAMMAR_REPLY_MAX) return false;
  if (typeof feedback !== 'object' || feedback === null) return false;
  const { correct, corrected, explanation } = feedback as {
    correct?: unknown;
    corrected?: unknown;
    explanation?: unknown;
  };
  if (typeof correct !== 'boolean') return false;
  if (corrected !== undefined && !isShortString(corrected, GRAMMAR_CORRECTED_MAX)) return false;
  if (explanation !== undefined && !isShortString(explanation, GRAMMAR_EXPLANATION_MAX)) return false;
  if (!correct && (typeof corrected !== 'string' || !corrected.trim())) return false;
  return true;
}

/** Adds the grammar contract to the existing Brikky system prompt instead of
    sending a second one, so the provider sees one system message and the
    user/assistant history is untouched. */
export function buildGrammarMessages(messages: AiMessage[]): AiMessage[] {
  const [first, ...rest] = messages;
  const baseSystem = first?.role === 'system' ? first.content.trim() : '';
  return [
    { role: 'system', content: baseSystem ? `${baseSystem} ${GRAMMAR_INSTRUCTION}` : GRAMMAR_INSTRUCTION },
    ...(first?.role === 'system' ? rest : messages),
  ];
}

/** The only grammar request path: one structured call, fixed 512-token budget.
    Parse/validation failures surface as AiClientError('invalid-response') so
    the dialog can offer a retry without rendering a false "correct" state. */
export function requestGrammarReply(messages: AiMessage[], opts: AiOptions): Promise<GrammarChatResult> {
  return requestStructuredAi(buildGrammarMessages(messages), isGrammarChatResult, {
    ...opts,
    maxTokens: GRAMMAR_MAX_TOKENS,
  });
}
