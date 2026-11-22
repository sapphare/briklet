// Tests for backup export: src/lib/backup.ts + the payload builder.
// Run: npm run test:backup
import {
  BACKUP_STORAGE_KEY,
  buildBackupPayload,
  canAttemptAutoBackup,
  downloadBackup,
  getLastBackupTime,
} from '../src/lib/backup.ts';
import { CURRENT_SCHEMA_VERSION } from '../src/lib/migrations.ts';
import { assert } from './test-helpers.mjs';

// --- minimal browser-global stubs (Node has no DOM/localStorage) ------------

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => {
    storage.set(k, String(v));
  },
  removeItem: (k) => {
    storage.delete(k);
  },
};

let capturedBlob = null;
let capturedUrl = null;
let failNextDownload = false;
const fakeLink = { href: '', download: '', clicked: false, click() { this.clicked = true; } };
globalThis.document = {
  createElement: (tag) => {
    if (failNextDownload) throw new Error('download blocked');
    return tag === 'a' ? fakeLink : null;
  },
  body: { appendChild() {}, removeChild() {} },
};
URL.createObjectURL = (blob) => {
  capturedBlob = blob;
  capturedUrl = 'blob:mock-url';
  return capturedUrl;
};
URL.revokeObjectURL = () => {};

const syntheticState = {
  texts: [{ id: 't1', title: 'Test', content: 'hallo welt', language: 'de', createdAt: 1, updatedAt: 2 }],
  vocabulary: {
    hallo_de: {
      id: 'w1', word: 'hallo', language: 'de', translation: 'hello', tags: [], status: 'known',
      createdAt: 1, updatedAt: 2,
    },
  },
  languages: [{ id: 'de', name: 'German' }],
  settings: { fontSize: 18, lineHeight: 1.6, ankiExportFields: { definition: true, imageUrl: false, tags: true, sourceText: true } },
  readingProgress: { t1: { chapterIndex: -1, scrollTop: 120, anchor: 30, updatedAt: 5 } },
  notebooks: {
    nb1: { id: 'nb1', name: 'Auf Deutsch', description: 'synthetic', createdAt: 10, updatedAt: 11 },
  },
  notes: {
    n1: { id: 'n1', notebookId: 'nb1', title: 'Note', content: 'Inhalt', createdAt: 12, updatedAt: 13 },
  },
  studySets: {
    s1: { id: 's1', name: 'Set', notes: ['n1'], createdAt: 14, updatedAt: 15 },
  },
};

// --- getLastBackupTime ------------------------------------------------------

{
  storage.clear();
  assert(getLastBackupTime() === 0, 'no stored timestamp → 0');
}
{
  storage.clear();
  storage.set(BACKUP_STORAGE_KEY, String(Date.now() - 1000));
  const t = getLastBackupTime();
  assert(t > 0 && t <= Date.now(), `valid past timestamp returned (got ${t})`);
}
{
  storage.clear();
  storage.set(BACKUP_STORAGE_KEY, 'not-a-number');
  assert(getLastBackupTime() === 0, 'garbage timestamp → 0');
}
{
  storage.clear();
  storage.set(BACKUP_STORAGE_KEY, String(Date.now() + 24 * 60 * 60 * 1000));
  assert(getLastBackupTime() === 0, 'future timestamp clamps to 0');
}

// --- payload covers every durable collection -------------------------------

{
  const payload = buildBackupPayload(syntheticState);
  assert(payload.schemaVersion === CURRENT_SCHEMA_VERSION, 'payload carries the current schema');
  assert(Array.isArray(payload.texts) && payload.texts.length === 1, 'texts exported');
  assert(payload.notebooks?.nb1?.name === 'Auf Deutsch', 'notebooks exported');
  assert(payload.notes?.n1?.notebookId === 'nb1', 'notes exported with their notebook link');
  assert(payload.studySets?.s1?.notes?.[0] === 'n1', 'study sets exported with note links');
  assert(payload.readingProgress?.t1?.anchor === 30, 'reading positions exported');
  assert(!('apiKey' in payload), 'no AI secret is ever part of a backup');
}

// --- browser download: success is reported, timestamp written --------------

{
  storage.clear();
  fakeLink.clicked = false;
  capturedBlob = null;
  const result = await downloadBackup(syntheticState);
  assert(result.status === 'written' && result.via === 'download', `browser download reports success (got ${JSON.stringify(result)})`);
  assert(fakeLink.clicked, 'the download link was clicked');
  assert(!!storage.get(BACKUP_STORAGE_KEY), 'last-backup timestamp recorded after success');
  const text = await capturedBlob.text();
  const parsed = JSON.parse(text);
  assert(parsed.notebooks.nb1.id === 'nb1', 'written file contains notebooks');
  assert(parsed.schemaVersion === CURRENT_SCHEMA_VERSION, 'written file carries the schema version');
}

// --- failed download must NOT report success or record a timestamp ---------

{
  storage.clear();
  failNextDownload = true;
  const result = await downloadBackup(syntheticState);
  failNextDownload = false;
  assert(result.status === 'error', `failed download reports an error (got ${JSON.stringify(result)})`);
  assert(!storage.get(BACKUP_STORAGE_KEY), 'failed download does not record a backup timestamp');
  assert(typeof result.message === 'string' && result.message.length > 0, 'failure carries a user-facing message');
}

// --- automatic backup only in an ordinary browser -------------------------

assert(canAttemptAutoBackup(false, false) === true, 'browser may auto-backup');
assert(canAttemptAutoBackup(true, false) === false, 'desktop (data folder) does not auto-download');
assert(canAttemptAutoBackup(false, true) === false, 'native shell does not auto-download');
assert(canAttemptAutoBackup(true, true) === false, 'desktop + native does not auto-download');

console.log('ALL BACKUP ASSERTIONS PASSED ✅');
