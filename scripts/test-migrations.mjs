// Unit tests for the AppState schema migration runner (src/lib/migrations.ts).
// Run: node scripts/test-migrations.mjs
import { assert } from './test-helpers.mjs';
import { migrateState, runMigrations, CURRENT_SCHEMA_VERSION } from '../src/lib/migrations.ts';

// A minimal but valid AppState-shaped blob (fields the runner checks for).
const validState = extra => ({
  texts: [{ id: 't1', title: 'T', content: 'x', language: 'en', createdAt: 1, updatedAt: 1 }],
  vocabulary: { a_en: { id: 'w1', word: 'a', translation: 'b', tags: [], status: 'new', language: 'en', createdAt: 1, updatedAt: 1 } },
  languages: [{ id: 'en', name: 'English' }],
  settings: { fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'paged', ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true }, sidebarCollapsed: false, hideParentWords: false },
  readingProgress: {},
  ...extra,
});

// --- shape validation ------------------------------------------------------

assert(migrateState(null) === null, 'null input rejected');
assert(migrateState(undefined) === null, 'undefined input rejected');
assert(migrateState('text') === null, 'string input rejected');
assert(migrateState([]) === null, 'array input rejected');
assert(migrateState({}) === null, 'empty object rejected (no texts)');
assert(migrateState({ texts: [], vocabulary: {}, languages: [], settings: {} }) !== null, 'minimal AppState shape accepted');

// --- missing schemaVersion = v1 --------------------------------------------

const noVersion = migrateState(validState({}));
assert(noVersion !== null, 'unversioned state migrates');
assert(noVersion.schemaVersion === CURRENT_SCHEMA_VERSION, 'unversioned state stamped with current version');
assert(noVersion.texts[0].id === 't1', 'unversioned state data preserved');
assert(noVersion.vocabulary.a_en.word === 'a', 'unversioned vocabulary preserved');
assert(noVersion.settings.doubleTapAction === 'ignore', 'v1 state gets the default double-tap action');

const customDoubleTap = migrateState(validState({
  schemaVersion: 1,
  settings: { ...validState({}).settings, doubleTapAction: 'known' },
}));
assert(customDoubleTap.settings.doubleTapAction === 'known', 'migration preserves an existing double-tap action');

// --- already-current state --------------------------------------------------

const current = migrateState(validState({ schemaVersion: CURRENT_SCHEMA_VERSION }));
assert(current !== null && current.schemaVersion === CURRENT_SCHEMA_VERSION, 'current-version state passes through');
assert(current.texts[0].id === 't1', 'current-version data preserved');

// --- v3: persisted per-screen list filters ----------------------------------

// A v2 state has no preferences at all — it must come back with the 'all'
// defaults so no filter Select is ever uncontrolled.
const fromV2 = migrateState(validState({ schemaVersion: 2 }));
assert(fromV2.preferences !== undefined, 'v2 state gains a preferences object');
assert(fromV2.preferences.libraryLanguage === 'all', 'v3 defaults the library language filter');
assert(fromV2.preferences.libraryCompletion === 'all', 'v3 defaults the completion filter');
assert(fromV2.preferences.vocabularyStatus === 'all', 'v3 defaults the vocabulary status filter');

// Filters the user already had are kept; only the missing keys are defaulted.
const partialV2 = migrateState(validState({ schemaVersion: 2, preferences: { libraryLanguage: 'de' } }));
assert(partialV2.preferences.libraryLanguage === 'de', 'v3 keeps a saved language filter');
assert(partialV2.preferences.statsLanguage === 'all', 'v3 fills in the filters that were missing');

// Loading a current-version state that somehow lacks preferences (hand-edited
// backup, partial restore) is normalized too — normalizeState calls this on
// every load path, not just the migration.
const currentNoPrefs = migrateState(validState({ schemaVersion: CURRENT_SCHEMA_VERSION, preferences: undefined }));
assert(currentNoPrefs.preferences.libraryCompletion === 'all', 'current state without preferences is normalized');

// --- future version (newer build) left untouched ----------------------------

const future = migrateState(validState({ schemaVersion: CURRENT_SCHEMA_VERSION + 5 }));
assert(future !== null, 'future-version state accepted');
assert(future.schemaVersion === CURRENT_SCHEMA_VERSION + 5, 'future version NOT stamped down');
assert(future.texts[0].id === 't1', 'future-version data preserved untouched');

// --- sequential runner with a fake table ------------------------------------

const fakeTable = {
  2: s => ({ ...s, migratedTo2: true }),
  3: s => ({ ...s, migratedTo3: true, sum: (s.migratedTo2 ? 1 : 0) + 1 }),
};

// from v1 → v3: both steps run, in order (step 3 sees step 2's output).
const seq = runMigrations(validState({}), 1, 3, fakeTable);
assert(seq.migratedTo2 === true, 'step 2 ran');
assert(seq.migratedTo3 === true, 'step 3 ran');
assert(seq.sum === 2, 'step 3 saw step 2 output (sum = 2)');

// from v2 → v3: only step 3 runs.
const seq2 = runMigrations(validState({}), 2, 3, fakeTable);
assert(seq2.migratedTo2 === undefined, 'step 2 skipped when already past it');
assert(seq2.migratedTo3 === true, 'step 3 still runs from v2');

// from v1 → v1: nothing runs, data intact.
const seq3 = runMigrations(validState({ x: 1 }), 1, 1, fakeTable);
assert(seq3.x === 1 && seq3.migratedTo2 === undefined, 'no-op chain when from === to');

// gaps in the table are skipped (missing key), data still flows.
const seq4 = runMigrations(validState({ y: 2 }), 1, 4, { 2: s => ({ ...s, s2: true }), 4: s => ({ ...s, s4: true }) });
assert(seq4.s2 === true && seq4.s4 === true && seq4.y === 2, 'gap (missing step 3) skipped, both present steps ran');

console.log('ALL MIGRATION ASSERTIONS PASSED ✅');
