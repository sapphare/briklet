// Step 0 baseline (BRK initiative, ARCHITECTURE-SPEC §5.1 item 1): freeze
// vocabulary invariants that must survive BRK-04 unchanged, against the
// current v10 code. Deliberately does NOT pin child-vs-parent translation
// precedence (both non-empty) — scripts/test-vocab.mjs pins today's
// parent-wins display rule and Batch A updates it intentionally.
// Run: npm run test:vocab-regression
import { applySaveWord, applyDeleteWord, resolveTranslation } from '../src/lib/vocab.ts';
import { findPhraseMatches } from '../src/lib/phrases.ts';
import { exportBackup, isValidBackupState, sanitizeImportedVocabulary } from '../src/lib/backup.ts';
import { migrateState } from '../src/lib/migrations.ts';
import { createDefaultGamification } from '../src/lib/gamification.ts';
import { assert } from './test-helpers.mjs';

// exportBackup stamps the last-backup timestamp on a successful share.
const ls = new Map();
globalThis.localStorage = {
  getItem: k => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => { ls.set(k, String(v)); },
  removeItem: k => { ls.delete(k); },
};

// Flat token stream, same word regex the reader uses.
const tokenize = text => Array.from(text.matchAll(/([\p{L}\p{M}]+)|([^\p{L}\p{M}]+)/gu))
  .map(m => ({ text: m[0], isWord: !!m[1] }));
const phraseVocab = entries => {
  const v = {};
  for (const [word, language] of entries) v[`${word.toLowerCase()}_${language}`] = { word, language };
  return v;
};

// --- 1. Partial updates preserve every stored field -------------------------

const DUE = 1_893_456_000_000;
const LAST_REVIEWED = 1_690_000_000_000;
let vocab = applySaveWord({}, 'laufen', 'de', {
  translation: 'to run',
  definition: 'sich schnell bewegen',
  imageUrl: 'data:image/png;base64,AA==',
  tags: ['verb', 'a1'],
  status: 'learning-2',
  sourceTextId: 'text-1',
  usageContext: 'Er läuft morgens.',
  repetitions: 4,
  interval: 18,
  easeFactor: 2.4,
  dueAt: DUE,
  lastReviewedAt: LAST_REVIEWED,
});
const base = vocab['laufen_de'];
assert(base && base.id && base.createdAt > 0, 'fixture entry created with id/createdAt');

// Fields a partial/status-only save must never disturb.
const assertPreserved = (entry, label) => {
  assert(entry.id === base.id, `${label}: id preserved`);
  assert(entry.createdAt === base.createdAt, `${label}: createdAt preserved`);
  assert(entry.definition === 'sich schnell bewegen', `${label}: definition preserved`);
  assert(entry.imageUrl === 'data:image/png;base64,AA==', `${label}: imageUrl preserved`);
  assert(entry.tags.join(',') === 'verb,a1', `${label}: tags preserved`);
  assert(entry.usageContext === 'Er läuft morgens.', `${label}: usageContext preserved`);
  assert(entry.sourceTextId === 'text-1', `${label}: sourceTextId preserved`);
  assert(entry.repetitions === base.repetitions, `${label}: repetitions preserved`);
  assert(entry.interval === base.interval, `${label}: interval preserved`);
  assert(entry.easeFactor === base.easeFactor, `${label}: easeFactor preserved`);
  assert(entry.dueAt === base.dueAt, `${label}: dueAt preserved`);
  assert(entry.lastReviewedAt === base.lastReviewedAt, `${label}: lastReviewedAt preserved`);
};

{
  const next = applySaveWord(vocab, 'laufen', 'de', { translation: 'to jog' });
  assert(next['laufen_de'].translation === 'to jog', 'partial save applies the new translation');
  assertPreserved(next['laufen_de'], 'partial save');
}
{
  const next = applySaveWord(vocab, 'laufen', 'de', { status: 'known' }); // status-only quick save
  assert(next['laufen_de'].status === 'known', 'status-only save applies the new status');
  assertPreserved(next['laufen_de'], 'status-only save');
}
{
  const next = applySaveWord(vocab, 'laufen', 'de', { repetitions: 5, dueAt: DUE + 86_400_000 }); // SRS-only save
  assert(next['laufen_de'].repetitions === 5 && next['laufen_de'].dueAt === DUE + 86_400_000, 'SRS-only save applies the new schedule');
  assertPreserved(
    { ...next['laufen_de'], repetitions: base.repetitions, dueAt: base.dueAt },
    'SRS-only save (other fields)',
  );
}
{
  const next = applySaveWord(vocab, 'laufen', 'de', { definition: 'laufen = to run (fast)' });
  assert(next['laufen_de'].definition === 'laufen = to run (fast)', 'definition-only save replaces definition');
  assertPreserved({ ...next['laufen_de'], definition: base.definition }, 'definition-only save (other fields)');
}

// --- 2. resolveTranslation fallbacks (invariants only) ------------------------

const ann = over => ({
  id: 'x', word: 'x', language: 'de', translation: '', tags: [], status: 'new',
  createdAt: 1, updatedAt: 1, ...over,
});
assert(resolveTranslation({}, undefined) === '', 'missing annotation resolves to empty string');
assert(resolveTranslation({ laufen_de: ann({ word: 'laufen', translation: 'to run' }) }, ann({ word: 'laufen', translation: 'to run' })) === 'to run', 'standalone word resolves its own translation');
assert(resolveTranslation({ laufen_de: ann({ word: 'laufen' }) }, ann({ word: 'laufen' })) === '', 'standalone word without translation resolves to empty');
{
  const family = {
    'erklären_de': ann({ word: 'erklären', translation: 'to explain' }),
    'erklärt_de': ann({ word: 'erklärt', translation: '', parentWord: 'erklären' }),
  };
  assert(resolveTranslation(family, family['erklärt_de']) === 'to explain', 'child without own translation resolves the parent translation');
}
{
  const orphan = { 'hatte_de': ann({ word: 'hatte', translation: 'had', parentWord: 'haben' }) };
  assert(resolveTranslation(orphan, orphan['hatte_de']) === 'had', 'missing parent falls back to the child own translation');
  const emptyParent = {
    'haben_de': ann({ word: 'haben', translation: '' }),
    'hatte_de': ann({ word: 'hatte', translation: 'had', parentWord: 'haben' }),
  };
  assert(resolveTranslation(emptyParent, emptyParent['hatte_de']) === 'had', 'parent without translation falls back to the child own translation');
}

// --- 3. Backup round-trip preserves vocabulary + SRS --------------------------

const fixtureVocab = {
  'laufen_de': {
    id: 'id-laufen', word: 'laufen', language: 'de', translation: 'to run',
    definition: 'sich schnell bewegen', imageUrl: 'data:image/png;base64,AA==',
    tags: ['verb', 'a1'], status: 'learning-2', sourceTextId: 'text-1',
    usageContext: 'Er läuft morgens.', repetitions: 4, interval: 18, easeFactor: 2.4,
    dueAt: DUE, lastReviewedAt: LAST_REVIEWED, createdAt: 1_690_000_000_000, updatedAt: LAST_REVIEWED,
  },
  'vor allem_de': {
    id: 'id-vorallem', word: 'vor allem', language: 'de', translation: 'above all',
    tags: [], status: 'new', createdAt: 1_690_000_000_000, updatedAt: 1_690_000_000_000,
  },
  'erklären_de': {
    id: 'id-erklaeren', word: 'erklären', language: 'de', translation: 'to explain',
    tags: ['verb'], status: 'learning-1', repetitions: 2, interval: 6, easeFactor: 2.6,
    dueAt: DUE, createdAt: 1_690_000_000_000, updatedAt: 1_690_000_000_000,
  },
  'erklärt_de': {
    id: 'id-erklaert', word: 'erklärt', language: 'de', translation: '',
    tags: [], status: 'learning-1', parentWord: 'erklären',
    repetitions: 1, interval: 1, easeFactor: 2.6, dueAt: DUE,
    createdAt: 1_690_000_000_000, updatedAt: 1_690_000_000_000,
  },
  'egal_de': {
    id: 'id-egal', word: 'egal', language: 'de', translation: 'whatever',
    tags: [], status: 'ignore', createdAt: 1_690_000_000_000, updatedAt: 1_690_000_000_000,
  },
};

{
  let captured = '';
  const outcome = await exportBackup({
    texts: [{ id: 'text-1', title: 'T', content: 'Text', language: 'de', createdAt: 1_690_000_000_000, updatedAt: 1_690_000_000_000 }],
    vocabulary: fixtureVocab,
    languages: [
      { id: 'de', name: 'German', dictionaryUrlTemplate: 'https://example.org/{word}' },
      { id: 'en', name: 'English' },
    ],
    settings: {
      uiLocale: 'en', fontSize: 18, lineHeight: 1.6, hideParentWords: false,
      ai: { enabled: false, mode: 'own-key', provider: 'openrouter', openRouterModel: '', anthropicModel: '', translationTarget: 'en' },
    },
    gamification: createDefaultGamification(),
    readingProgress: {},
  }, { nativeShare: async ({ content }) => { captured = content; return { status: 'shared' }; } });
  assert(outcome.outcome === 'shared', 'export routes through the injected share');

  const payload = JSON.parse(captured);
  assert(isValidBackupState(payload), 'exported payload passes the import schema gate');
  const restored = migrateState(payload);
  assert(restored !== null, 'payload migrates to current schema');
  const sanitized = sanitizeImportedVocabulary(restored.vocabulary);

  assert(
    JSON.stringify(Object.keys(sanitized).sort()) === JSON.stringify(Object.keys(fixtureVocab).sort()),
    'round-trip keeps exactly the fixture keys (plain, phrase, parent, child, ignored)',
  );
  for (const [key, original] of Object.entries(fixtureVocab)) {
    const entry = sanitized[key];
    assert(entry, `round-trip keeps ${key}`);
    for (const [field, value] of Object.entries(original)) {
      assert(entry[field] === value || JSON.stringify(entry[field]) === JSON.stringify(value),
        `round-trip preserves ${key}.${field} (got ${JSON.stringify(entry[field])}, want ${JSON.stringify(value)})`);
    }
  }
  const laufen = sanitized['laufen_de'];
  assert(
    laufen.repetitions === 4 && laufen.interval === 18 && laufen.easeFactor === 2.4 && laufen.dueAt === DUE && laufen.lastReviewedAt === LAST_REVIEWED,
    'round-trip preserves the full SRS schedule',
  );
  assert(sanitized['erklärt_de'].parentWord === 'erklären', 'round-trip preserves the parent link');
  assert(sanitized['egal_de'].status === 'ignore', 'round-trip preserves ignored status');
}

// --- 4. applyDeleteWord removes only the target -------------------------------

{
  let v = applySaveWord({}, 'laufen', 'de', { translation: 'to run', status: 'learning-2', repetitions: 3, interval: 6, dueAt: DUE });
  v = applySaveWord(v, 'schwimmen', 'de', { translation: 'to swim', status: 'learning-1', repetitions: 1, dueAt: DUE });
  v = applySaveWord(v, 'run', 'en', { translation: 'laufen', status: 'known' });
  const before = JSON.parse(JSON.stringify(v));

  const after = applyDeleteWord(v, 'laufen', 'de');
  assert(!after['laufen_de'], 'delete removes the target key');
  assert(JSON.stringify(after['schwimmen_de']) === JSON.stringify(before['schwimmen_de']), 'delete leaves the sibling entry untouched (incl. SRS)');
  assert(JSON.stringify(after['run_en']) === JSON.stringify(before['run_en']), 'delete leaves the other-language entry untouched');
  assert(Object.keys(after).length === 2, 'delete removes exactly one entry');

  const noop = applyDeleteWord(v, 'nope', 'de');
  assert(JSON.stringify(noop) === JSON.stringify(v), 'deleting a missing key changes nothing');

  const ci = applyDeleteWord(v, 'SCHWIMMEN', 'de');
  assert(!ci['schwimmen_de'] && ci['laufen_de'], 'delete is case-insensitive on the word');
}

// --- 5. Phrase matching invariants -------------------------------------------

// Longest phrase wins at the same start.
{
  const V = phraseVocab([['look up', 'en'], ['look up to', 'en']]);
  const m = findPhraseMatches(tokenize('I look up to you.'), V, 'en');
  assert(m.get(2)?.word === 'look up to', 'longest phrase wins');
}
// A claimed run is never re-scanned (no overlap).
{
  const V = phraseVocab([['new york', 'en'], ['york city', 'en']]);
  const tokens = tokenize('new york city'); // new0 ' '1 york2 ' '3 city4
  const m = findPhraseMatches(tokens, V, 'en');
  assert(m.get(0)?.word === 'new york', 'first phrase claims its run');
  assert(!m.has(4), 'overlapping second phrase cannot reuse claimed tokens');
}
// No match across a paragraph break or a hard boundary token.
{
  const V = phraseVocab([['vor allem', 'de']]);
  assert(findPhraseMatches(tokenize('vor\n\n allem'), V, 'de').size === 0, 'no match across a paragraph break');
  const boundary = [
    { text: 'vor', isWord: true },
    { text: '', isWord: false, isBoundary: true },
    { text: 'allem', isWord: true },
  ];
  assert(findPhraseMatches(boundary, V, 'de').size === 0, 'no match across a boundary token (<br>/<img> model)');
  assert(findPhraseMatches(tokenize('vor\n allem'), V, 'de').get(0)?.word === 'vor allem', 'single newline inside a paragraph still matches');
}
// Punctuation and case differences are ignored.
{
  const V = phraseVocab([['vor allem', 'de'], ['look up', 'en']]);
  assert(findPhraseMatches(tokenize('Vor allem,'), V, 'de').get(0)?.word === 'vor allem', 'case difference still matches');
  assert(findPhraseMatches(tokenize('look, up'), V, 'en').get(0)?.word === 'look up', 'punctuation between words still matches');
}
// Language scoping.
{
  const V = phraseVocab([['vor allem', 'de']]);
  assert(findPhraseMatches(tokenize('vor allem'), V, 'en').size === 0, 'phrases only match in their own language');
}
// ZWNJ parity (BRK-01 landed): reader tokens split at U+200C on desktop web
// (joinZwnj=false) but phrase matching rejoins ZWNJ-split letter runs for
// comparison, so a ZWNJ-bearing phrase matches identically on every platform.
{
  const V = phraseVocab([['می‌روم خانه', 'fa']]);
  const m = findPhraseMatches(tokenize('می‌روم خانه'), V, 'fa');
  assert(m.get(0)?.word === 'می‌روم خانه', 'ZWNJ phrase matches across the U+200C split (BRK-01)');
  assert(m.size === 5, `whole original run claimed (می ZWNJ روم space خانه), got ${m.size}`);
}

console.log('ALL VOCAB-REGRESSION ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  partialSaves: 'id/createdAt/definition/imageUrl/tags/usageContext/sourceTextId + all SRS fields survive partial, status-only, and SRS-only saves',
  resolveTranslation: "missing → ''; standalone → own; child-empty → parent; missing/empty parent → own (precedence both-nonempty left to test-vocab.mjs)",
  backupRoundTrip: 'export → schema gate → migrate → sanitize preserves every field incl. SRS, parent link, ignored status',
  deleteWord: 'removes only the target key; siblings byte-identical; missing-key delete is a no-op',
  phrases: 'longest-first, claimed runs skipped, no paragraph-break/boundary crossing, punctuation/case fuzzy, language-scoped; ZWNJ rejoined for matching (BRK-01)',
}, null, 2));
