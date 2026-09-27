import type { WordAnnotation } from '../types';

export interface SrsFields {
  repetitions: number;
  interval: number;
  easeFactor: number;
  dueAt: number;
}

export const DEFAULT_EASE_FACTOR = 2.5;
export const MIN_EASE_FACTOR = 1.3;

const DAY_MS = 24 * 60 * 60 * 1000;

type SrsPick = Pick<WordAnnotation, 'repetitions' | 'interval' | 'easeFactor' | 'dueAt'>;

/**
 * SM-2-style scheduling for a binary correct/incorrect answer.
 *
 * Correct → promote: 1 day → 6 days → interval × ease, then ease += 0.1.
 * Incorrect → reset repetitions, due again in 1 day, ease -= 0.2 (floor 1.3).
 * Cards without any SRS state (never reviewed) start from scratch.
 */
export const applySrs = (
  prev: SrsPick | undefined,
  correct: boolean,
  now = Date.now(),
): SrsFields => {
  const reps = prev?.repetitions ?? 0;
  const interval = prev?.interval ?? 0;
  const ease = prev?.easeFactor ?? DEFAULT_EASE_FACTOR;

  if (correct) {
    const nextReps = reps + 1;
    let nextInterval: number;
    if (nextReps === 1) nextInterval = 1;
    else if (nextReps === 2) nextInterval = 6;
    else nextInterval = Math.max(1, Math.round(interval * ease));

    return {
      repetitions: nextReps,
      interval: nextInterval,
      easeFactor: Math.max(MIN_EASE_FACTOR, ease + 0.1),
      dueAt: now + nextInterval * DAY_MS,
    };
  }

  return {
    repetitions: 0,
    interval: 1,
    easeFactor: Math.max(MIN_EASE_FACTOR, ease - 0.2),
    dueAt: now + DAY_MS,
  };
};

/** A card is due when it has never been reviewed (no dueAt) or its dueAt has passed. */
export const isDue = (word: Pick<WordAnnotation, 'dueAt'>, now = Date.now()): boolean =>
  !word.dueAt || word.dueAt <= now;
