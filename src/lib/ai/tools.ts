import type { LearningStatus } from '../../types.ts';

export const AI_TOOL_NAMES = ['lookupWord', 'suggestTranslation', 'updateWordStatus', 'saveWordEntry', 'generateGradedText', 'listDueWords'] as const;
export type AiToolName = typeof AI_TOOL_NAMES[number];

type Field = { type: 'string' | 'integer'; enum?: readonly string[]; maximum?: number; minimum?: number };
type ToolSchema = {
  type: 'function';
  function: {
    name: AiToolName;
    description: string;
    parameters: { type: 'object'; properties: Record<string, Field>; required: readonly string[]; additionalProperties: false };
  };
};
const makeSchema = (name: AiToolName, description: string, properties: Record<string, Field>, required = Object.keys(properties)): ToolSchema => ({
  type: 'function', function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } },
});

/** Write-shaped calls are proposals only; no tool executor writes to the store. */
export const aiToolSchemas: readonly ToolSchema[] = [
  makeSchema('lookupWord', 'Look up one saved word.', { word: { type: 'string' }, language: { type: 'string' } }),
  makeSchema('suggestTranslation', 'Suggest a translation without saving it.', { word: { type: 'string' }, sourceLanguage: { type: 'string' }, targetLanguage: { type: 'string' } }),
  makeSchema('updateWordStatus', 'Draft a status change for user review.', { word: { type: 'string' }, language: { type: 'string' }, status: { type: 'string', enum: ['new', 'learning-1', 'learning-2', 'learning-3', 'known', 'ignore'] } }),
  makeSchema('saveWordEntry', 'Draft a word entry for user review.', { word: { type: 'string' }, language: { type: 'string' }, translation: { type: 'string' } }),
  makeSchema('generateGradedText', 'Return a text draft without saving.', { topic: { type: 'string' }, language: { type: 'string' }, level: { type: 'string' } }),
  makeSchema('listDueWords', 'List at most 20 due words.', { limit: { type: 'integer', minimum: 0, maximum: 20 } }),
];

export type AiToolDraft =
  | { name: 'updateWordStatus'; word: string; language: string; status: LearningStatus }
  | { name: 'saveWordEntry'; word: string; language: string; translation: string }
  | { name: 'generateGradedText'; title: string; content: string; language: string };

export function isAllowlistedTool(name: string): name is AiToolName {
  return (AI_TOOL_NAMES as readonly string[]).includes(name);
}

export function boundedDueLimit(limit: number): number {
  return Math.min(20, Math.max(0, Number.isFinite(limit) ? Math.floor(limit) : 0));
}
