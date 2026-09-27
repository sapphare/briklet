// Smoke test for SM-2 scheduling: src/lib/srs.ts.
// Run: npm run test:srs
import { applySrs, isDue, DEFAULT_EASE_FACTOR, MIN_EASE_FACTOR } from '../src/lib/srs.ts';

import { assert } from './test-helpers.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000; // fixed clock so every assertion is deterministic

// --- applySrs: first review -------------------------------------------------

// Never-reviewed card answered correctly → the ladder starts: 1 day, ease up.
{
  const s = applySrs(undefined, true, NOW);
  assert(s.repetitions === 1, `first correct → reps 1 (got ${s.repetitions})`);
  assert(s.interval === 1, `first correct → interval 1 day (got ${s.interval})`);
  assert(
    Math.abs(s.easeFactor - (DEFAULT_EASE_FACTOR + 0.1)) < 1e-9,
    `first correct → ease ${DEFAULT_EASE_FACTOR + 0.1} (got ${s.easeFactor})`,
  );
  assert(s.dueAt === NOW + DAY_MS, 'first correct → due tomorrow');
}

// Never-reviewed card answered incorrectly → reset state, due tomorrow, ease down.
{
  const s = applySrs(undefined, false, NOW);
  assert(s.repetitions === 0, `first incorrect → reps 0 (got ${s.repetitions})`);
  assert(s.interval === 1, `first incorrect → interval 1 (got ${s.interval})`);
  assert(
    Math.abs(s.easeFactor - (DEFAULT_EASE_FACTOR - 0.2)) < 1e-9,
    `first incorrect → ease ${DEFAULT_EASE_FACTOR - 0.2} (got ${s.easeFactor})`,
  );
  assert(s.dueAt === NOW + DAY_MS, 'first incorrect → due tomorrow');
}

// --- applySrs: the SM-2 ladder ----------------------------------------------

// Correct on the 2nd repetition → the fixed 6-day step.
{
  const s = applySrs({ repetitions: 1, interval: 1, easeFactor: 2.6, dueAt: NOW }, true, NOW);
  assert(s.repetitions === 2, `2nd correct → reps 2 (got ${s.repetitions})`);
  assert(s.interval === 6, `2nd correct → interval 6 days (got ${s.interval})`);
}

// Correct from the 3rd repetition on → interval × ease, rounded; ease += 0.1.
{
  const s = applySrs({ repetitions: 2, interval: 6, easeFactor: 2.5, dueAt: NOW }, true, NOW);
  assert(s.repetitions === 3, `3rd correct → reps 3 (got ${s.repetitions})`);
  assert(s.interval === Math.round(6 * 2.5), `3rd correct → interval ${Math.round(6 * 2.5)} (got ${s.interval})`);
  assert(Math.abs(s.easeFactor - 2.6) < 1e-9, `3rd correct → ease 2.6 (got ${s.easeFactor})`);
  assert(s.dueAt === NOW + 15 * DAY_MS, '3rd correct → due in 15 days');
}

// The interval can never drop below 1 day, even with a tiny ease × interval product.
{
  const s = applySrs({ repetitions: 3, interval: 1, easeFactor: MIN_EASE_FACTOR, dueAt: NOW }, true, NOW);
  assert(s.interval === 1, `interval floored at 1 (got ${s.interval})`);
  assert(s.repetitions === 4, 'reps still advance when the interval floors');
}

// --- applySrs: incorrect answers --------------------------------------------

// Incorrect resets the run and re-schedules for tomorrow.
{
  const s = applySrs({ repetitions: 4, interval: 30, easeFactor: 2.7, dueAt: NOW }, false, NOW);
  assert(s.repetitions === 0, `incorrect → reps reset to 0 (got ${s.repetitions})`);
  assert(s.interval === 1, `incorrect → interval back to 1 (got ${s.interval})`);
  assert(s.dueAt === NOW + DAY_MS, 'incorrect → due tomorrow');
}

// The ease factor has a floor (1.3) — repeated failures can never sink it further.
{
  const s = applySrs({ repetitions: 3, interval: 10, easeFactor: MIN_EASE_FACTOR, dueAt: NOW }, false, NOW);
  assert(Math.abs(s.easeFactor - MIN_EASE_FACTOR) < 1e-9, `ease floored at ${MIN_EASE_FACTOR} (got ${s.easeFactor})`);
}

// A card that lapsed (incorrect) and then succeeds starts a fresh ladder from 1 day.
{
  const s = applySrs({ repetitions: 0, interval: 1, easeFactor: 2.3, dueAt: NOW }, true, NOW);
  assert(s.repetitions === 1, `lapsed-then-correct → reps 1 (got ${s.repetitions})`);
  assert(s.interval === 1, `lapsed-then-correct → interval 1 (got ${s.interval})`);
  assert(Math.abs(s.easeFactor - 2.4) < 1e-9, `lapsed-then-correct → ease recovers +0.1 (got ${s.easeFactor})`);
}

// --- isDue ------------------------------------------------------------------

{
  assert(isDue({}, NOW) === true, 'no dueAt (never reviewed) → due');
  assert(isDue({ dueAt: NOW - 1 }, NOW) === true, 'past dueAt → due');
  assert(isDue({ dueAt: NOW }, NOW) === true, 'dueAt exactly now → due');
  assert(isDue({ dueAt: NOW + 1 }, NOW) === false, 'future dueAt → not due');
}

console.log('ALL SRS ASSERTIONS PASSED ✅');
console.log(
  JSON.stringify(
    {
      ladder: 'correct: 1d → 6d → interval×ease; incorrect: reset → 1d',
      ease: `+0.1 per correct, −0.2 per incorrect, floor ${MIN_EASE_FACTOR}`,
      due: 'never-reviewed and past-due cards are due; future dueAt is not',
    },
    null,
    2,
  ),
);
