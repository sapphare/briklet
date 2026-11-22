// Unit tests for the backup restore pipeline (src/lib/restore.ts).
// Run: npm run test:restore
// Synthetic data only — no user files, no browser storage.
import { assert } from './test-helpers.mjs';
import { parseBackupFile } from '../src/lib/restore.ts';
import { buildBackupPayload } from '../src/lib/backup.ts';
import { CURRENT_SCHEMA_VERSION, migrateState } from '../src/lib/migrations.ts';

const preferences = {
  libraryLanguage: 'all',
  libraryCompletion: 'all',
  vocabularyLanguage: 'all',
  vocabularyStatus: 'all',
  reviewLanguage: 'all',
  reviewStatus: 'all',
  statsLanguage: 'all',
};

const text = {
  id: 'synthetic-1',
  title: 'Synthetic Book',
  content: 'alpha beta',
  language: 'en',
  createdAt: 1,
  updatedAt: 1,
};

const word = {
  id: 'w1',
  word: 'alpha',
  translation: 'first',
  tags: [],
  status: 'learning-1',
  language: 'en',
  createdAt: 1,
  updatedAt: 1,
};

const language = { id: 'en', name: 'English' };

const collections = () => ({
  notebooks: { nb1: { id: 'nb1', name: 'Synthetic', createdAt: 1, updatedAt: 1 } },
  notes: { n1: { id: 'n1', notebookId: 'nb1', title: 'N', content: 'C', createdAt: 1, updatedAt: 1 } },
  studySets: { s1: { id: 's1', name: 'S', notes: ['n1'], createdAt: 1, updatedAt: 1 } },
});

const backup = (overrides = {}) => JSON.stringify({
  schemaVersion: CURRENT_SCHEMA_VERSION,
  texts: [text],
  vocabulary: { alpha_en: word },
  languages: [language],
  settings: {},
  ...collections(),
  readingProgress: { 'synthetic-1': { chapterIndex: -1, scrollTop: 999, anchor: 12, updatedAt: 1 } },
  ...overrides,
});

// --- valid current-version restore -----------------------------------------
{
  const result = parseBackupFile(backup(), preferences);
  assert(result.ok, 'valid backup is accepted');
  if (result.ok) {
    assert(result.counts.texts === 1 && result.counts.words === 1 && result.counts.languages === 1,
      `preview counts match the file (got ${JSON.stringify(result.counts)})`);
    assert(result.counts.notebooks === 1 && result.counts.notes === 1 && result.counts.studySets === 1,
      'notebook counts are part of the preview');
    assert(result.counts.readingPositions === 1, 'reading positions are restored for texts in the backup');
    assert(result.fromVersion === CURRENT_SCHEMA_VERSION && !result.migrated, 'current backup is not marked as migrated');
    assert(result.state.texts[0]?.title === 'Synthetic Book', 'restored text survives');
    assert(result.state.schemaVersion === CURRENT_SCHEMA_VERSION, 'restored state is stamped with the current schema');
    assert(result.state.preferences === preferences, 'device-local screen filters are kept');
    assert(result.state.notebooks.nb1.name === 'Synthetic', 'notebook survives');
    assert(result.state.studySets.s1.notes[0] === 'n1', 'study-set relationship survives');
    assert(result.preservedCollections.length === 0, 'nothing was preserved from the device');
  }
}

// --- older supported backup goes through migrations ------------------------
{
  const old = JSON.stringify({
    schemaVersion: 1,
    texts: [text],
    vocabulary: { alpha_en: word },
    languages: [language],
    settings: { fontSize: 21 },
  });
  const result = parseBackupFile(old, preferences, collections());
  assert(result.ok, 'older supported backup is accepted');
  if (result.ok) {
    assert(result.fromVersion === 1 && result.migrated, 'older backup is reported as migrated');
    assert(result.state.schemaVersion === CURRENT_SCHEMA_VERSION, 'migrated backup reaches the current schema');
    assert(result.state.settings.fontSize === 21, 'existing settings survive migration');
    assert(result.state.settings.doubleTapAction === 'ignore', 'v2 migration fills reader settings');
    assert(result.state.preferences.libraryLanguage === 'all', 'v3 migration fills screen filters');
    assert(result.state.notebooks.nb1.id === 'nb1', 'missing notebook fields preserve this device collections');
    assert(result.state.notes.n1.id === 'n1' && result.state.studySets.s1.id === 's1',
      'missing note/study-set fields preserve this device collections');
    assert(
      result.preservedCollections.join(',') === 'notebooks,notes,studySets',
      `preserved collections are reported (got ${result.preservedCollections.join(',')})`,
    );
    assert(result.counts.notebooks === 1, 'preserved notebooks are counted for the preview');
  }
}

// --- an explicitly EMPTY collection is a real value, not "missing" ---------
{
  const result = parseBackupFile(
    backup({ notebooks: {}, notes: {}, studySets: {} }),
    preferences,
    collections(),
  );
  assert(result.ok, 'explicitly empty collections are valid');
  if (result.ok) {
    assert(Object.keys(result.state.notebooks).length === 0, 'explicitly empty notebooks replace device data');
    assert(Object.keys(result.state.notes).length === 0, 'explicitly empty notes replace device data');
    assert(result.preservedCollections.length === 0, 'explicitly empty is not reported as preserved');
  }
}

// --- broken relationships are dropped and reported -------------------------
{
  const result = parseBackupFile(backup({
    notes: {
      n1: { id: 'n1', notebookId: 'missing', title: 'orphan', content: '', createdAt: 1, updatedAt: 1 },
      n2: { id: 'n2', notebookId: 'nb1', title: 'kept', content: '', createdAt: 1, updatedAt: 1 },
    },
    studySets: { s1: { id: 's1', name: 'S', notes: ['n1', 'n2', 'ghost'], createdAt: 1, updatedAt: 1 } },
  }), preferences);
  assert(result.ok, 'backup with orphan references is still valid');
  if (result.ok) {
    assert(result.counts.notes === 1, 'note without a notebook is dropped');
    assert(result.dropped.notes === 1, 'dropped note is counted');
    assert(result.state.studySets.s1.notes.join(',') === 'n2', 'dangling study-set links are dropped');
    assert(result.dropped.studySetLinks === 2, `dropped links are counted (got ${result.dropped.studySetLinks})`);
  }
}

// --- reading positions are filtered to existing, valid texts --------------
{
  const result = parseBackupFile(backup({
    readingProgress: {
      'synthetic-1': { chapterIndex: -1, scrollTop: 10, updatedAt: 1 },
      'missing-text': { chapterIndex: -1, scrollTop: 10, updatedAt: 1 },
      'synthetic-1-bad': { chapterIndex: -1, scrollTop: -5, updatedAt: 1 },
    },
  }), preferences);
  assert(result.ok, 'backup with stale positions is accepted');
  if (result.ok) {
    assert(Object.keys(result.state.readingProgress).join(',') === 'synthetic-1',
      'only valid positions for texts in the backup are restored');
  }
}

// --- malformed JSON is rejected --------------------------------------------
{
  const result = parseBackupFile('{ not json', preferences);
  assert(!result.ok && result.reason === 'malformed', 'malformed JSON is rejected');
}

// --- wrong shapes are rejected ---------------------------------------------
for (const [label, overrides] of [
  ['null document', null],
  ['vocabulary array', { vocabulary: [] }],
  ['text null', { texts: [null] }],
  ['missing language name', { languages: [{ id: 'en' }] }],
  ['non-numeric schemaVersion', { schemaVersion: '8' }],
  ['vocabulary entry without status', { vocabulary: { alpha_en: { word: 'alpha', language: 'en' } } }],
  ['notebooks as an array', { notebooks: [] }],
  ['notes as an array', { notes: [] }],
  ['studySets as a string', { studySets: 'none' }],
]) {
  const raw = overrides === null ? 'null' : backup(overrides);
  const result = parseBackupFile(raw, preferences);
  assert(!result.ok && result.reason === 'invalid', `${label} is rejected as invalid`);
}

// --- a newer schema is rejected, not downgraded ----------------------------
{
  const result = parseBackupFile(backup({ schemaVersion: CURRENT_SCHEMA_VERSION + 1 }), preferences);
  assert(!result.ok && result.reason === 'future', 'future schema is rejected');
  if (!result.ok && result.reason === 'future') {
    assert(result.version === CURRENT_SCHEMA_VERSION + 1, 'future version is reported for the message');
  }
  const futureWeird = parseBackupFile(JSON.stringify({ schemaVersion: 99, futureField: true }), preferences);
  assert(!futureWeird.ok && futureWeird.reason === 'future', 'future version wins over shape validation');
}

// --- complete round trip ---------------------------------------------------
{
  const source = {
    texts: [text],
    vocabulary: { alpha_en: word },
    languages: [language],
    settings: { fontSize: 18 },
    readingProgress: { 'synthetic-1': { chapterIndex: -1, scrollTop: 12, anchor: 4, updatedAt: 3 } },
    ...collections(),
  };
  const result = parseBackupFile(JSON.stringify(buildBackupPayload(source)), preferences);
  assert(result.ok, 'exported payload imports');
  if (result.ok) {
    assert(JSON.stringify(result.state.texts) === JSON.stringify(source.texts), 'texts round-trip');
    assert(JSON.stringify(result.state.vocabulary) === JSON.stringify(source.vocabulary), 'vocabulary round-trips');
    assert(JSON.stringify(result.state.notebooks) === JSON.stringify(source.notebooks), 'notebooks round-trip');
    assert(result.state.notes.n1?.title === source.notes.n1.title, 'notes round-trip (title)');
    assert(result.state.notes.n1?.content === source.notes.n1.content, 'notes round-trip (content)');
    assert(result.state.notes.n1?.notebookId === 'nb1', 'notes round-trip (notebook link)');
    assert(JSON.stringify(result.state.studySets) === JSON.stringify(source.studySets), 'study sets round-trip');
    assert(JSON.stringify(result.state.readingProgress) === JSON.stringify(source.readingProgress), 'reading positions round-trip');
  }
}

// --- parsing never mutates current data; repeated migration is a no-op -----
{
  const current = collections();
  const before = JSON.stringify(current);
  parseBackupFile(backup({ texts: [], vocabulary: {} }), preferences, current);
  assert(JSON.stringify(current) === before, 'parsing a backup never mutates the current collections');

  const once = migrateState(JSON.parse(backup({ schemaVersion: 1 })));
  const twice = migrateState(JSON.parse(JSON.stringify(once)));
  assert(JSON.stringify(once) === JSON.stringify(twice), 'migrating an already-migrated state changes nothing');
}

console.log('ALL RESTORE ASSERTIONS PASSED ✅');
