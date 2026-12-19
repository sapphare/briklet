// BRK-02 shared selector acceptance (Batch A Slice A1): 87 DE / 20 ES case,
// all three per-language policies, grouped 'learning' vs legacy single
// levels, dueOnly, sessionLimit, ignore exclusion, and a static drift guard
// proving no second eligibility implementation hides elsewhere in src/.
// Run: npm run test:review-queue
import { readFileSync, readdirSync } from 'node:fs';
import {
  selectReviewQueue,
  buildReviewSession,
  isEntryReviewEligible,
  normalizeReviewFilters,
  reviewPolicyForLanguage,
  DEFAULT_REVIEW_POLICY,
} from '../src/lib/reviewQueue.ts';
import { assert } from './test-helpers.mjs';

const NOW = 1_700_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const LEARNING = ['learning-1', 'learning-2', 'learning-3'];
const LANGS = [{ id: 'de', name: 'German' }, { id: 'es', name: 'Spanish' }];

const entry = (word, language, status, extra = {}) => ({
  id: `id-${word}`,
  word,
  language,
  translation: `t-${word}`,
  tags: [],
  status,
  createdAt: NOW - 1000,
  updatedAt: NOW - 1000,
  ...extra,
});
const vocabOf = entries => Object.fromEntries(entries.map(e => [`${e.word.toLowerCase()}_${e.language}`, e]));

// --- 87 German + 20 Spanish acceptance fixture ------------------------------

const acceptanceVocab = {};
{
  const add = e => { acceptanceVocab[`${e.word.toLowerCase()}_${e.language}`] = e; };
  for (let i = 1; i <= 87; i++) {
    add(entry(`dewort${String(i).padStart(3, '0')}`, 'de', LEARNING[i % 3], { dueAt: NOW - 1000 * i }));
  }
  for (let i = 1; i <= 20; i++) {
    add(entry(`espalabra${String(i).padStart(3, '0')}`, 'es', LEARNING[i % 3], { dueAt: NOW - 5000 * i }));
  }
  // Distractors: ignored due, future-due learning, due known/new.
  for (let i = 1; i <= 5; i++) add(entry(`deignoriert${i}`, 'de', 'ignore', { dueAt: NOW - 1000 }));
  for (let i = 1; i <= 2; i++) add(entry(`esimo${i}`, 'es', 'ignore', { dueAt: NOW - 1000 }));
  for (let i = 1; i <= 10; i++) add(entry(`dezukunft${i}`, 'de', LEARNING[i % 3], { dueAt: NOW + DAY_MS }));
  for (let i = 1; i <= 3; i++) add(entry(`esfuturo${i}`, 'es', LEARNING[i % 3], { dueAt: NOW + DAY_MS }));
  for (let i = 1; i <= 4; i++) add(entry(`debekannt${i}`, 'de', 'known', { dueAt: NOW - 1000 }));
  for (let i = 1; i <= 2; i++) add(entry(`deneu${i}`, 'de', 'new', {}));
}

{
  const spanishLearning = selectReviewQueue({
    vocabulary: acceptanceVocab, languages: LANGS, now: NOW,
    preferences: { reviewLanguage: 'es', reviewStatus: 'learning', reviewDueOnly: true, reviewSessionLimit: 0 },
  });
  assert(spanishLearning.counts.due === 20, `acceptance: es+learning due is 20 (got ${spanishLearning.counts.due})`);
  assert(spanishLearning.counts.totalMatching === 23, 'acceptance: es+learning matching includes future (23)');
  assert(buildReviewSession(spanishLearning, { random: () => 0.99 }).length === 20, 'acceptance: session deals all 20 at limit 0');

  const capped = selectReviewQueue({
    vocabulary: acceptanceVocab, languages: LANGS, now: NOW,
    preferences: { reviewLanguage: 'es', reviewStatus: 'learning', reviewDueOnly: true, reviewSessionLimit: 10 },
  });
  assert(capped.counts.due === 20, 'sessionLimit never changes the counts');
  assert(buildReviewSession(capped, { random: () => 0.99 }).length === 10, 'sessionLimit 10 deals 10');

  const germanLearning = selectReviewQueue({
    vocabulary: acceptanceVocab, languages: LANGS, now: NOW,
    preferences: { reviewLanguage: 'de', reviewStatus: 'learning', reviewDueOnly: true, reviewSessionLimit: 0 },
  });
  assert(germanLearning.counts.due === 87, 'acceptance: de+learning due is 87');

  const ahead = selectReviewQueue({
    vocabulary: acceptanceVocab, languages: LANGS, now: NOW,
    preferences: { reviewLanguage: 'es', reviewStatus: 'learning', reviewDueOnly: false, reviewSessionLimit: 0 },
  });
  assert(ahead.counts.totalMatching === 23 && ahead.counts.due === 20, 'dueOnly off: matching > due, badge metric stays due');
  assert(buildReviewSession(ahead, { random: () => 0.99 }).length === 23, 'dueOnly off session deals matching pool');
}

// --- Status filters: grouped vs legacy levels, invalid values ---------------

{
  const vocab = vocabOf([
    entry('n1', 'en', 'new'),
    entry('l1a', 'en', 'learning-1'),
    entry('l2a', 'en', 'learning-2'),
    entry('l3a', 'en', 'learning-3'),
    entry('k1', 'en', 'known'),
    entry('i1', 'en', 'ignore'),
  ]);
  const langs = [{ id: 'en', name: 'English' }];
  const dueOf = status => selectReviewQueue({
    vocabulary: vocab, languages: langs, now: NOW,
    preferences: { reviewLanguage: 'all', reviewStatus: status, reviewDueOnly: true, reviewSessionLimit: 0 },
  }).counts;
  assert(dueOf('all').due === 5, "status 'all' counts every non-ignored due entry");
  assert(dueOf('learning').due === 3, "grouped 'learning' matches learning-1/2/3 only");
  assert(dueOf('learning-2').due === 1, "legacy 'learning-2' matches exactly that level");
  assert(dueOf('new').due === 1, "status 'new' matches new only");
  assert(dueOf('known').due === 1, "status 'known' matches known only");
  assert(dueOf('ignore').due === 5, "invalid filter 'ignore' normalizes to all (ignored entries still excluded)");

  const resolved = normalizeReviewFilters(
    { reviewLanguage: 'xx', reviewStatus: 'bogus', reviewDueOnly: 'yes', reviewSessionLimit: 1000 },
    langs,
    undefined,
  );
  assert(resolved.language === 'all', 'unknown reviewLanguage → all');
  assert(resolved.status === 'all', 'unknown reviewStatus → all');
  assert(resolved.dueOnly === true, 'non-boolean dueOnly → true');
  assert(resolved.sessionLimit === 0, 'legacy sessionLimit 1000 → 0');
  assert(normalizeReviewFilters({ reviewSessionLimit: 42 }, langs).sessionLimit === 20, 'off-whitelist sessionLimit → 20');
  assert(normalizeReviewFilters({}, langs).sessionLimit === 20, 'missing sessionLimit → 20');
  assert(normalizeReviewFilters({}, langs).dueOnly === true, 'missing dueOnly → true');
}

// --- Policies: parents-only / forms-only / both -----------------------------

{
  const parent = entry('querer', 'es', 'learning-2');
  const vocab = vocabOf([
    parent,
    entry('quiero', 'es', 'learning-1', { parentId: 'id-querer', parentWord: 'querer' }),
    entry('quieras', 'es', 'learning-1', { parentId: 'id-querer', parentWord: 'querer' }),
    entry('casa', 'es', 'new'),
    entry('de acuerdo', 'es', 'learning-3'),
    entry('hablar', 'es', 'learning-1', { forms: [{ form: 'hablo', addedAt: 1 }] }),
    entry('loco', 'es', 'ignore'),
    entry('huerfano', 'es', 'learning-2', { parentWord: 'missing-lemma' }),
  ]);
  const langs = [{ id: 'es', name: 'Spanish' }];
  const matchingWords = policy => selectReviewQueue({
    vocabulary: vocab, languages: langs, now: NOW,
    settings: { reviewPolicyByLanguage: { es: policy } },
    preferences: { reviewLanguage: 'es', reviewStatus: 'all', reviewDueOnly: false, reviewSessionLimit: 0 },
  }).matching.map(e => e.word).sort();

  assert(DEFAULT_REVIEW_POLICY === 'both', 'canonical default policy is both');
  assert(reviewPolicyForLanguage(undefined, 'es') === 'both', 'missing settings → both');
  assert(reviewPolicyForLanguage({ reviewPolicyByLanguage: { es: 'nope' } }, 'es') === 'both', 'invalid stored policy → both');
  assert(
    JSON.stringify(matchingWords('parents-only'))
      === JSON.stringify(['casa', 'de acuerdo', 'hablar', 'huerfano', 'querer']),
    'parents-only: parent once + standalone + expression + forms-only parent + dangling legacy',
  );
  assert(
    JSON.stringify(matchingWords('forms-only'))
      === JSON.stringify(['casa', 'de acuerdo', 'hablar', 'huerfano', 'quieras', 'quiero']),
    'forms-only: children + standalone + expression + metadata-only parent + dangling',
  );
  assert(
    JSON.stringify(matchingWords('both'))
      === JSON.stringify(['casa', 'de acuerdo', 'hablar', 'huerfano', 'querer', 'quieras', 'quiero']),
    'both: every non-ignored entry exactly once',
  );
  // Per-language isolation: a Spanish policy never affects German entries.
  const germanVocab = vocabOf([entry('haben', 'de', 'learning-1'), entry('hatte', 'de', 'learning-1', { parentId: 'id-haben', parentWord: 'haben' })]);
  const germanQueue = selectReviewQueue({
    vocabulary: germanVocab,
    languages: [{ id: 'de', name: 'German' }],
    now: NOW,
    settings: { reviewPolicyByLanguage: { es: 'parents-only' } },
    preferences: { reviewLanguage: 'de', reviewStatus: 'all', reviewDueOnly: false, reviewSessionLimit: 0 },
  });
  assert(germanQueue.counts.totalMatching === 2, 'policy for another language does not leak');
}

// --- Chain A <- B <- C and direct eligibility predicate ---------------------

{
  const vocab = vocabOf([
    entry('a', 'de', 'learning-1'),
    entry('b', 'de', 'learning-1', { parentId: 'id-a', parentWord: 'a' }),
    entry('c', 'de', 'learning-1', { parentId: 'id-b', parentWord: 'b' }),
  ]);
  const langs = [{ id: 'de', name: 'German' }];
  const wordsFor = policy => selectReviewQueue({
    vocabulary: vocab, languages: langs, now: NOW,
    settings: { reviewPolicyByLanguage: { de: policy } },
    preferences: { reviewLanguage: 'all', reviewStatus: 'all', reviewDueOnly: false, reviewSessionLimit: 0 },
  }).matching.map(e => e.word);
  assert(JSON.stringify(wordsFor('parents-only')) === JSON.stringify(['a']), 'chain parents-only: root only');
  assert(JSON.stringify(wordsFor('forms-only')) === JSON.stringify(['c']), 'chain forms-only: leaf only (a and b are referenced as parents)');
  assert(wordsFor('both').length === 3, 'chain both: all three');

  assert(isEntryReviewEligible('a_de', vocab, 'parents-only') === true, 'predicate: root eligible parents-only');
  assert(isEntryReviewEligible('b_de', vocab, 'parents-only') === false, 'predicate: linked child ineligible parents-only');
  assert(isEntryReviewEligible('b_de', vocab, 'forms-only') === false, 'predicate: referenced parent ineligible forms-only');
  assert(isEntryReviewEligible('c_de', vocab, 'forms-only') === true, 'predicate: leaf child eligible forms-only');
  assert(isEntryReviewEligible('missing_de', vocab, 'both') === false, 'predicate: missing key ineligible');
  const ignoredVocab = vocabOf([entry('x', 'en', 'ignore')]);
  assert(isEntryReviewEligible('x_en', ignoredVocab, 'both') === false, 'predicate: ignored never eligible');
}

// --- Session building: shuffle identity with stubbed random, cap ------------

{
  const vocab = vocabOf([entry('one', 'en', 'new'), entry('two', 'en', 'new'), entry('three', 'en', 'new')]);
  const queue = selectReviewQueue({
    vocabulary: vocab, languages: [{ id: 'en', name: 'English' }], now: NOW,
    preferences: { reviewLanguage: 'all', reviewStatus: 'all', reviewDueOnly: true, reviewSessionLimit: 0 },
  });
  const dealt = buildReviewSession(queue, { random: () => 0.99 });
  assert(dealt.length === 3 && new Set(dealt.map(e => e.word)).size === 3, 'session deals each pool entry once');
  const dueKeys = new Set(queue.dueKeys);
  assert(queue.matching.every(e => dueKeys.has(`${e.word.toLowerCase()}_${e.language}`)), 'never-reviewed entries are due');
}

// --- Drift guard: no second eligibility implementation in src/ ---------------

{
  const srcFiles = [];
  const walk = dir => {
    for (const dirent of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${dirent.name}`;
      if (dirent.isDirectory()) walk(path);
      else if (/\.tsx?$/.test(dirent.name)) srcFiles.push(path);
    }
  };
  walk(new URL('../src', import.meta.url).pathname);
  const offenders = [];
  for (const file of srcFiles) {
    const source = readFileSync(file, 'utf8');
    const rel = file.slice(file.indexOf('/src/'));
    const isDueAllowed = rel === '/src/lib/reviewQueue.ts' || rel === '/src/lib/srs.ts';
    const parentKeysAllowed = rel === '/src/lib/vocab.ts';
    if (!isDueAllowed && /\bisDue\s*\(/.test(source)) offenders.push(`${rel}: direct due check`);
    if (!parentKeysAllowed && /\bparentWordKeys\b/.test(source)) offenders.push(`${rel}: parentWordKeys eligibility`);
    if (/\bpropagateFamilyStatus\b/.test(source)) offenders.push(`${rel}: removed family propagation still present`);
  }
  assert(offenders.length === 0, `zero duplicate eligibility logic outside reviewQueue/srs (offenders: ${offenders.join('; ')})`);
}

console.log('ALL REVIEW-QUEUE ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  acceptance: { esLearningDue: 20, deLearningDue: 87 },
  policies: ['parents-only', 'forms-only', 'both'],
  driftGuard: 'no due/parent eligibility outside src/lib/reviewQueue.ts (+ srs primitive, vocab legacy export)',
}, null, 2));
