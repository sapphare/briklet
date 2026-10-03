import type { BookCompletion, WordAnnotation } from '../types.ts';
import { textWordCoverage } from './progress.ts';

export const completionLabels: Record<BookCompletion, string> = {
  'not-started': 'Not started',
  'in-progress': 'In progress',
  'finished': 'Finished',
};

/**
 * Word-processing status from a coverage pair:
 *   0 of N relevant words processed → Not started
 *   some                           → In progress
 *   all N                          → Finished
 * Text with no words at all reads as Not started (nothing to process).
 */
export const completionFromCoverage = (total: number, annotated: number): BookCompletion => {
  if (total === 0 || annotated === 0) return 'not-started';
  return annotated >= total ? 'finished' : 'in-progress';
};

/**
 * Word-processing status of a text — driven ENTIRELY by how much of its
 * relevant (unique, normalized) vocabulary the user has classified. Reading
 * position plays no part: reaching the last page can't finish a text, and
 * marking every word finishes it even if the user never read to the end.
 */
export const deriveBookCompletion = (
  content: string,
  language: string,
  vocabulary: Record<string, WordAnnotation>,
): BookCompletion => {
  const { total, annotated } = textWordCoverage(content, language, vocabulary);
  return completionFromCoverage(total, annotated);
};
