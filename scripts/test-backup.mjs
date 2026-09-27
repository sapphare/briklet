// Smoke test for backup helpers: src/lib/backup.ts.
// Run: npm run test:backup
import { getLastBackupTime, downloadBackup, BACKUP_STORAGE_KEY } from '../src/lib/backup.ts';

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
const fakeLink = { href: '', download: '', clicked: false, click() { this.clicked = true; } };
globalThis.document = {
  createElement: (tag) => (tag === 'a' ? fakeLink : null),
  body: { appendChild() {}, removeChild() {} },
};
URL.createObjectURL = (blob) => {
  capturedBlob = blob;
  capturedUrl = 'blob:mock-url';
  return capturedUrl;
};
URL.revokeObjectURL = () => {};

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

// A future/clock-skewed timestamp must clamp to 0 so auto-backup can never be
// disabled forever by a wrong clock.
{
  storage.clear();
  storage.set(BACKUP_STORAGE_KEY, String(Date.now() + 24 * 60 * 60 * 1000));
  assert(getLastBackupTime() === 0, `future timestamp clamps to 0 (got ${getLastBackupTime()})`);
}

// --- downloadBackup ---------------------------------------------------------

{
  storage.clear();
  const state = {
    texts: [{ id: 't1', title: 'Test', content: 'hallo welt', language: 'de', createdAt: 1, updatedAt: 2 }],
    vocabulary: {
      hallo_de: {
        id: 'w1', word: 'hallo', language: 'de', translation: 'hello', tags: [], status: 'known',
        createdAt: 1, updatedAt: 2,
      },
    },
    languages: [{ id: 'de', name: 'German' }],
    settings: { fontSize: 18, lineHeight: 1.6, ankiExportFields: { definition: true, imageUrl: false, tags: true, sourceText: true } },
    readingProgress: { t1: { chapterIndex: -1, scrollTop: 0, updatedAt: 1 } },
  };
  const today = new Date().toISOString().split('T')[0];

  downloadBackup(state);

  // Payload shape: the four state slices + version + exportedAt — and
  // deliberately NOT readingProgress (imports reset positions on restore).
  const payload = JSON.parse(await capturedBlob.text());
  assert(Array.isArray(payload.texts) && payload.texts.length === 1, 'texts included');
  assert(payload.vocabulary.hallo_de, 'vocabulary included');
  assert(payload.languages.length === 1, 'languages included');
  assert(payload.settings.fontSize === 18, 'settings included');
  assert(payload.version === '1.0.0', 'version stamped');
  assert(Number.isFinite(payload.exportedAt), 'exportedAt is a timestamp');
  assert(!('readingProgress' in payload), 'readingProgress deliberately excluded from backups');

  // Download mechanics: an <a> with the dated filename was created + clicked.
  assert(capturedUrl === 'blob:mock-url', 'object URL created');
  assert(
    fakeLink.download === `briklet_backup_${today}.json`,
    `filename dated YYYY-MM-DD (got "${fakeLink.download}")`,
  );
  assert(fakeLink.clicked === true, 'link clicked');

  // The once-per-24h gate timestamp was recorded.
  const recorded = storage.get(BACKUP_STORAGE_KEY);
  assert(recorded && Number(recorded) > 0 && Number(recorded) <= Date.now(), 'backup timestamp recorded');
}

console.log('ALL BACKUP ASSERTIONS PASSED ✅');
console.log(
  JSON.stringify(
    {
      payload: 'texts + vocabulary + languages + settings + version + exportedAt (no readingProgress)',
      filename: 'briklet_backup_YYYY-MM-DD.json',
      gate: 'once-per-24h timestamp recorded; future/garbage timestamps clamp to 0',
    },
    null,
    2,
  ),
);
