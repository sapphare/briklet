// Step 0 baseline (BRK initiative, ARCHITECTURE-SPEC §5.1 item 3), ported
// in Batch A to the shared selector: the learning-scoped acceptance numbers
// (87 German / 20 Spanish due) and ignored exclusion are preserved exactly,
// now through selectReviewQueue / deriveHomeData with settings+preferences
// instead of the retired per-surface predicates.
// Run: npm run test:review-queue-baseline
import { isDue } from '../src/lib/srs.ts';
import { countVocabulary } from '../src/lib/vocab.ts';
import { selectReviewQueue } from '../src/lib/reviewQueue.ts';
import { deriveHomeData } from '../src/lib/home.ts';
import { assert } from './test-helpers.mjs';

const NOW = 1_700_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const LEARNING = ['learning-1', 'learning-2', 'learning-3'];

const entry = (word, language, status, dueAt) => ({
  id: `id-${word}`,
  word,
  language,
  translation: '',
  tags: [],
  status,
  createdAt: NOW - 1000,
  updatedAt: NOW - 1000,
  ...(dueAt === undefined ? {} : { dueAt }),
});

// 87 German + 20 Spanish LEARNING cards that are due now (mix of past dueAt,
// absent dueAt = never reviewed, and the exact-now boundary), plus distractors.
const vocabulary = {};
const add = e => { vocabulary[`${e.word.toLowerCase()}_${e.language}`] = e; };

for (let i = 1; i <= 87; i++) {
  const word = `dewort${String(i).padStart(3, '0')}`;
  const dueAt = i === 1 ? NOW : i % 3 === 0 ? undefined : NOW - 1000 * i;
  add(entry(word, 'de', LEARNING[i % 3], dueAt));
}
for (let i = 1; i <= 20; i++) {
  add(entry(`espalabra${String(i).padStart(3, '0')}`, 'es', LEARNING[i % 3], NOW - 5000 * i));
}
// Distractors: ignored (due, but never reviewed/counted), future-due learning,
// and due cards in non-learning statuses (counted by today's status-agnostic
// due predicates — pinned below as the v10 characterization).
for (let i = 1; i <= 5; i++) add(entry(`deignoriert${i}`, 'de', 'ignore', NOW - 1000));
for (let i = 1; i <= 2; i++) add(entry(`esimo${i}`, 'es', 'ignore', NOW - 1000));
for (let i = 1; i <= 10; i++) add(entry(`dezukunft${i}`, 'de', LEARNING[i % 3], NOW + DAY_MS));
for (let i = 1; i <= 3; i++) add(entry(`esfuturo${i}`, 'es', LEARNING[i % 3], NOW + DAY_MS));
for (let i = 1; i <= 4; i++) add(entry(`debekannt${i}`, 'de', 'known', NOW - 1000));
for (let i = 1; i <= 2; i++) add(entry(`deneu${i}`, 'de', 'new', undefined));

const all = Object.values(vocabulary);
const byLang = lang => all.filter(w => w.language === lang);

// Current v10 predicates (ReviewView dueNowCount / home dueCount, verbatim shape).
const dueNowCount = list => list.filter(w => w.status !== 'ignore' && isDue(w, NOW)).length;
const learningDueCount = list =>
  list.filter(w => w.status !== 'ignore' && w.status.startsWith('learning') && isDue(w, NOW)).length;

// The Batch A acceptance numbers: learning-scoped due counts per language.
assert(learningDueCount(byLang('de')) === 87, 'baseline: 87 German learning cards due');
assert(learningDueCount(byLang('es')) === 20, 'baseline: 20 Spanish learning cards due');

// Ignored entries are individually "due" by date yet excluded everywhere.
const ignored = all.filter(w => w.status === 'ignore');
assert(ignored.length === 7 && ignored.every(w => isDue(w, NOW)), 'baseline: ignored distractors are date-due');
assert(dueNowCount(byLang('de')) === 93, 'baseline: German due-now = 87 learning + 4 known + 2 new (ignored/future excluded)');
assert(dueNowCount(byLang('es')) === 20, 'baseline: Spanish due-now = 20 (ignored/future excluded)');

// Shared counters: totals exclude ignored records entirely.
const counts = countVocabulary(all);
assert(counts.total === 126, `baseline: total excludes ignored (got ${counts.total})`);
assert(counts.learning === 120, `baseline: learning = 87+20 due + 10+3 future (got ${counts.learning})`);
assert(counts.known === 4 && counts.newCount === 2, 'baseline: known/new counts');
assert(counts.ignored === 7, 'baseline: ignored reported separately');

// Home dueCount (both languages, default filters/policy) agrees with the sum.
const home = deriveHomeData({
  texts: [],
  vocabulary,
  languages: [{ id: 'de', name: 'German' }, { id: 'es', name: 'Spanish' }],
  readingProgress: {},
  now: NOW,
});
assert(home.dueCount === 113, `baseline: home dueCount = 93 de + 20 es (got ${home.dueCount})`);

// The acceptance filters through the shared selector: Spanish + grouped
// Learning deals exactly the 20 Spanish cards; German + Learning the 87.
{
  const languages = [{ id: 'de', name: 'German' }, { id: 'es', name: 'Spanish' }];
  const spanish = selectReviewQueue({
    vocabulary, languages, now: NOW,
    preferences: { reviewLanguage: 'es', reviewStatus: 'learning', reviewDueOnly: true, reviewSessionLimit: 0 },
  });
  assert(spanish.counts.due === 20 && spanish.counts.totalMatching === 23, 'selector: Spanish + Learning = 20 due of 23 matching (3 future)');
  const german = selectReviewQueue({
    vocabulary, languages, now: NOW,
    preferences: { reviewLanguage: 'de', reviewStatus: 'learning', reviewDueOnly: true, reviewSessionLimit: 0 },
  });
  assert(german.counts.due === 87 && german.counts.totalMatching === 97, 'selector: German + Learning due 87 of 97 matching (10 future)');
}

// Per-language policy characterization (replaces hideParentWords):
// forms-only excludes the due lemma; parents-only excludes the due form.
{
  const family = {
    'stamm_de': entry('stamm', 'de', 'learning-1', NOW - 1000),
    'stammform_de': { ...entry('stammform', 'de', 'learning-1', NOW - 1000), parentId: 'id-stamm', parentWord: 'stamm' },
  };
  const base = {
    texts: [],
    vocabulary: family,
    languages: [{ id: 'de', name: 'German' }],
    readingProgress: {},
    now: NOW,
  };
  assert(deriveHomeData(base).dueCount === 2, 'policy both: lemma+form both due');
  assert(
    deriveHomeData({ ...base, settings: { reviewPolicyByLanguage: { de: 'forms-only' } } }).dueCount === 1,
    'policy forms-only: only the form counts',
  );
  assert(
    deriveHomeData({ ...base, settings: { reviewPolicyByLanguage: { de: 'parents-only' } } }).dueCount === 1,
    'policy parents-only: only the lemma counts',
  );
}

console.log('ALL REVIEW-QUEUE-BASELINE ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  learningDue: { de: 87, es: 20 },
  dueNowCurrent: { de: 93, es: 20, note: 'default selector filters are status-agnostic except ignore (known/new due cards count)' },
  ignoredExcluded: 7,
  counts: { total: 126, learning: 120, known: 4, new: 2 },
  homeDueCount: 113,
}, null, 2));
