import type { LearningStatus } from '../types.ts';
import { statusOrder } from './status.ts';

/** Review ladder excludes 'ignore' — the canonical statusOrder includes it
    as a display bucket, so filter it here instead of duplicating the ladder. */
export const reviewLadder: LearningStatus[] = statusOrder.filter(s => s !== 'ignore');

/**
 * The one learning-status ladder step shared by the review UI (and future
 * MCP review submissions): correct promotes one rung, incorrect demotes
 * one, both clamped at the ends; 'ignore' never moves.
 */
export function nextLearningStatus(status: LearningStatus, correct: boolean): LearningStatus {
  if (status === 'ignore') return 'ignore';
  const idx = reviewLadder.indexOf(status);
  if (idx === -1) return status;
  if (correct) {
    return idx >= reviewLadder.length - 1 ? status : reviewLadder[idx + 1];
  }
  return idx <= 0 ? status : reviewLadder[idx - 1];
}

export const getNextStatus = nextLearningStatus;
