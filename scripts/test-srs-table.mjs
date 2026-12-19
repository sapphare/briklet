// Step 0 baseline (BRK initiative, ARCHITECTURE-SPEC §5.1): exhaustive
// applySrs / isDue transition table for the CURRENT v10 semantics in
// src/lib/srs.ts. These expectations freeze the SM-2 ladder before Batch A;
// intentional changes must update this table explicitly, never silently.
// Run: npm run test:srs-table
import { applySrs, isDue, DEFAULT_EASE_FACTOR, MIN_EASE_FACTOR } from '../src/lib/srs.ts';
import { assert } from './test-helpers.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000; // fixed clock — every row is deterministic
const approx = (a, b) => Math.abs(a - b) < 1e-9;

assert(DEFAULT_EASE_FACTOR === 2.5, `default ease is 2.5 (got ${DEFAULT_EASE_FACTOR})`);
assert(MIN_EASE_FACTOR === 1.3, `minimum ease is 1.3 (got ${MIN_EASE_FACTOR})`);

// --- applySrs table ---------------------------------------------------------
// prev: SRS pick (undefined / partial objects exercise the ?? defaults).
// Expected: repetitions, interval (days), easeFactor, dueAt = NOW + dueDays.
const table = [
  // New card (no SRS state at all).
  { name: 'new + correct', prev: undefined, correct: true, reps: 1, interval: 1, ease: 2.6, dueDays: 1 },
  { name: 'new + incorrect', prev: undefined, correct: false, reps: 0, interval: 1, ease: 2.3, dueDays: 1 },
  { name: 'empty-object prev + correct (defaults kick in)', prev: {}, correct: true, reps: 1, interval: 1, ease: 2.6, dueDays: 1 },
  { name: 'empty-object prev + incorrect', prev: {}, correct: false, reps: 0, interval: 1, ease: 2.3, dueDays: 1 },

  // The fixed ladder: 1 day → 6 days → interval × ease.
  { name: '2nd correct → fixed 6 days', prev: { repetitions: 1, interval: 1, easeFactor: 2.6, dueAt: NOW }, correct: true, reps: 2, interval: 6, ease: 2.7, dueDays: 6 },
  { name: '3rd correct → interval × ease (6 × 2.5)', prev: { repetitions: 2, interval: 6, easeFactor: 2.5, dueAt: NOW }, correct: true, reps: 3, interval: 15, ease: 2.6, dueDays: 15 },
  { name: '4th correct → interval × ease (15 × 2.6)', prev: { repetitions: 3, interval: 15, easeFactor: 2.6, dueAt: NOW }, correct: true, reps: 4, interval: 39, ease: 2.7, dueDays: 39 },

  // Rounding of interval × ease (Math.round, half up).
  { name: 'interval × ease rounds half up (5 × 2.5 = 12.5 → 13)', prev: { repetitions: 2, interval: 5, easeFactor: 2.5, dueAt: NOW }, correct: true, reps: 3, interval: 13, ease: 2.6, dueDays: 13 },
  { name: 'interval × ease rounds down (7 × 2.2 = 15.4 → 15)', prev: { repetitions: 2, interval: 7, easeFactor: 2.2, dueAt: NOW }, correct: true, reps: 3, interval: 15, ease: 2.3, dueDays: 15 },

  // Interval floor of 1 day, incl. a partially-populated prev (interval 0).
  { name: 'tiny product floors interval at 1 (1 × 1.3)', prev: { repetitions: 4, interval: 1, easeFactor: 1.3, dueAt: NOW }, correct: true, reps: 5, interval: 1, ease: 1.4, dueDays: 1 },
  { name: 'missing interval defaults 0 → product 0 floors at 1', prev: { repetitions: 2 }, correct: true, reps: 3, interval: 1, ease: 2.6, dueDays: 1 },

  // Correct at the ease floor still gains +0.1 and grows the interval.
  { name: 'correct at ease floor (6 × 1.3 = 7.8 → 8)', prev: { repetitions: 2, interval: 6, easeFactor: 1.3, dueAt: NOW }, correct: true, reps: 3, interval: 8, ease: 1.4, dueDays: 8 },

  // Incorrect: full reset, due tomorrow, ease −0.2.
  { name: 'incorrect resets a long run', prev: { repetitions: 9, interval: 99, easeFactor: 2.9, dueAt: NOW }, correct: false, reps: 0, interval: 1, ease: 2.7, dueDays: 1 },
  { name: 'incorrect at ease floor stays at floor', prev: { repetitions: 3, interval: 10, easeFactor: 1.3, dueAt: NOW }, correct: false, reps: 0, interval: 1, ease: 1.3, dueDays: 1 },
  { name: 'incorrect near floor clamps to floor (1.4 − 0.2 → 1.3)', prev: { repetitions: 3, interval: 10, easeFactor: 1.4, dueAt: NOW }, correct: false, reps: 0, interval: 1, ease: 1.3, dueDays: 1 },

  // A lapsed card (reps reset by a past failure) restarts the ladder at 1 day.
  { name: 'lapsed + correct restarts at 1 day', prev: { repetitions: 0, interval: 1, easeFactor: 2.3, dueAt: NOW }, correct: true, reps: 1, interval: 1, ease: 2.4, dueDays: 1 },
];

for (const row of table) {
  const s = applySrs(row.prev, row.correct, NOW);
  assert(s.repetitions === row.reps, `${row.name}: repetitions ${row.reps} (got ${s.repetitions})`);
  assert(s.interval === row.interval, `${row.name}: interval ${row.interval}d (got ${s.interval})`);
  assert(approx(s.easeFactor, row.ease), `${row.name}: ease ${row.ease} (got ${s.easeFactor})`);
  assert(s.dueAt === NOW + row.dueDays * DAY_MS, `${row.name}: dueAt NOW+${row.dueDays}d (got ${s.dueAt})`);
}

// prev.dueAt never influences the new schedule — only `now` + interval do.
{
  const s = applySrs({ repetitions: 2, interval: 6, easeFactor: 2.5, dueAt: NOW - 90 * DAY_MS }, true, NOW);
  assert(s.dueAt === NOW + 15 * DAY_MS, 'stale prev dueAt is irrelevant to the next schedule');
}

// --- isDue table ------------------------------------------------------------
// Due = never reviewed (absent/falsy dueAt) or dueAt at/past now.
const dueTable = [
  { name: 'no dueAt field', word: {}, expected: true },
  { name: 'dueAt undefined', word: { dueAt: undefined }, expected: true },
  { name: 'dueAt 0 is falsy → due', word: { dueAt: 0 }, expected: true },
  { name: 'dueAt in the past', word: { dueAt: NOW - 1 }, expected: true },
  { name: 'dueAt exactly now (boundary)', word: { dueAt: NOW }, expected: true },
  { name: 'dueAt 1ms in the future', word: { dueAt: NOW + 1 }, expected: false },
  { name: 'dueAt tomorrow', word: { dueAt: NOW + DAY_MS }, expected: false },
];
for (const row of dueTable) {
  assert(isDue(row.word, NOW) === row.expected, `isDue ${row.name} → ${row.expected}`);
}

console.log('ALL SRS-TABLE ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  rows: table.length + dueTable.length,
  ladder: 'correct: 1d → 6d → round(interval×ease); ease +0.1. incorrect: reset → 1d; ease −0.2, floor 1.3',
  due: 'absent/falsy or ≤ now → due; > now → not due',
}, null, 2));
