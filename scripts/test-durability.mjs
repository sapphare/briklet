// Durability, ordering and recovery tests for the persistence layer.
// Run: npm run test:durability
//
// Uses a mocked desktop bridge (window.pywebview.api) and an in-memory
// localStorage — i.e. MOCKED tests, not a real IndexedDB/WebView run. All data
// is synthetic.
import { assert } from './test-helpers.mjs';
import { LatestWinsWriter, classifyStorageError, isStateShape, parseRecoveryEnvelope } from '../src/lib/durable.ts';
import {
  CORRUPT_STORAGE_KEY,
  RECOVERY_STORAGE_KEY,
  loadStateWithRecovery,
  saveState,
  whenStorageIdle,
} from '../src/lib/storage.ts';
import { normalizeCollections, addNote, deleteNotebook } from '../src/lib/notebooks.ts';

// --- in-memory localStorage ------------------------------------------------
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => {
    storage.set(k, String(v));
  },
  removeItem: (k) => {
    storage.delete(k);
  },
  clear: () => storage.clear(),
};

// --- mocked desktop bridge -------------------------------------------------
let loadedText = null;
let savedTexts = [];
let saveDelayMs = 0;
let failSaveWith = null;

globalThis.window = {
  pywebview: {
    api: {
      load_state: async () => loadedText,
      save_state: async (json) => {
        if (saveDelayMs) await new Promise(resolve => setTimeout(resolve, saveDelayMs));
        if (failSaveWith) throw failSaveWith;
        savedTexts.push(json);
        loadedText = json;
      },
    },
  },
};

const stateWith = (overrides = {}) => ({
  texts: [{ id: 't1', title: 'Synthetic', content: 'alpha beta', language: 'en', createdAt: 1, updatedAt: 1 }],
  vocabulary: {},
  languages: [{ id: 'en', name: 'English' }],
  settings: { fontSize: 18, lineHeight: 1.6 },
  preferences: {},
  readingProgress: {},
  notebooks: {
    nb1: { id: 'nb1', name: 'Restart notebook', createdAt: 1, updatedAt: 2 },
  },
  notes: {
    n1: { id: 'n1', notebookId: 'nb1', title: 'Draft', content: 'first version', createdAt: 3, updatedAt: 4 },
  },
  studySets: {
    s1: { id: 's1', name: 'Set', notes: ['n1'], createdAt: 5, updatedAt: 5 },
  },
  ...overrides,
});

// --- 1. restart after creating and editing notebook content ----------------
{
  storage.clear();
  savedTexts = [];
  const state = stateWith({
    notes: {
      n1: { id: 'n1', notebookId: 'nb1', title: 'Edited', content: 'second version', createdAt: 3, updatedAt: 9 },
    },
  });
  const saved = await saveState(state);
  assert(saved.ok, 'save with notebook content succeeds');
  await whenStorageIdle();

  // Simulate a process restart: the only thing that survives is the backend.
  const fresh = await loadStateWithRecovery();
  assert(fresh.status === 'ok', `restart load is ok (got ${fresh.status})`);
  if (fresh.status === 'ok') {
    assert(fresh.state.notebooks.nb1.name === 'Restart notebook', 'notebook survives restart');
    assert(fresh.state.notes.n1.content === 'second version', 'edited note content survives restart');
    assert(fresh.state.studySets.s1.notes[0] === 'n1', 'study-set relationship survives restart');
  }
}

// --- 2. out-of-order writes cannot overwrite newer content -----------------
{
  const completed = [];
  let releaseFirst;
  const writer = new LatestWinsWriter(async (value) => {
    if (value === 'first') {
      await new Promise(resolve => { releaseFirst = resolve; });
    }
    completed.push(value);
    if (value === 'first') throw new Error('first failed');
  });

  const first = writer.save('first');
  const second = writer.save('second'); // queued while "first" is still in flight
  releaseFirst();
  const [firstResult, secondResult] = await Promise.all([first, second]);
  await writer.whenIdle();

  assert(completed.join(',') === 'first,second', `writes complete in call order (got ${completed.join(',')})`);
  assert(writer.getLastConfirmed() === 'second', 'the newest value is the confirmed one');
  assert(!firstResult.ok && secondResult.ok, 'each caller gets its own write result');
}

// --- 2b. storage-level ordering -------------------------------------------
{
  storage.clear();
  savedTexts = [];
  saveDelayMs = 20;
  const older = stateWith({ settings: { fontSize: 10 } });
  const newer = stateWith({ settings: { fontSize: 30 } });
  const p1 = saveState(older);
  const p2 = saveState(newer);
  await Promise.all([p1, p2]);
  await whenStorageIdle();
  saveDelayMs = 0;

  assert(savedTexts.length >= 1, 'at least one write reached the backend');
  const finalState = JSON.parse(savedTexts[savedTexts.length - 1]);
  assert(finalState.settings.fontSize === 30, `the older snapshot never lands last (got ${finalState.settings.fontSize})`);
}

// --- 3. a failed write is reported and does not update the recovery slot ---
{
  storage.clear();
  savedTexts = [];
  const healthy = stateWith();
  assert((await saveState(healthy)).ok, 'healthy save succeeds');
  await whenStorageIdle();
  const recoveryBefore = storage.get(RECOVERY_STORAGE_KEY);
  assert(recoveryBefore, 'recovery slot exists after a confirmed save');

  failSaveWith = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  const failed = await saveState(stateWith({ settings: { fontSize: 99 } }));
  failSaveWith = null;
  await whenStorageIdle();

  assert(!failed.ok, 'failed write is not reported as saved');
  assert(failed.reason === 'quota', `quota is classified (got ${failed.reason})`);
  assert(typeof failed.message === 'string' && failed.message.includes('storage'), 'failure has an actionable message');
  assert(storage.get(RECOVERY_STORAGE_KEY) === recoveryBefore, 'failed write does not replace the recovery slot');
}

// --- 4. malformed primary data, valid recovery ----------------------------
{
  storage.clear();
  loadedText = null;
  await saveState(stateWith()); // creates the recovery slot
  await whenStorageIdle();
  loadedText = '{ this is not json'; // primary got corrupted on disk

  const result = await loadStateWithRecovery();
  assert(result.status === 'recovered', `corrupt primary falls back to recovery (got ${result.status})`);
  if (result.status === 'recovered') {
    assert(result.state.notebooks.nb1.id === 'nb1', 'recovered state retains notebooks');
  }
}

// --- 5. corrupt primary with NO recovery: reported, quarantined, not cleared
{
  storage.clear();
  loadedText = '{"texts":5,"vocabulary":{},"languages":[],"settings":{}}';
  const result = await loadStateWithRecovery();
  assert(result.status === 'corrupt', `wrong-shaped primary is corrupt (got ${result.status})`);
  assert(storage.get(CORRUPT_STORAGE_KEY) === loadedText, 'the unreadable blob is preserved for recovery');
  assert(loadedText.includes('"texts":5'), 'the primary blob itself is not deleted by the load path');
}

// --- 6. recovery retention is bounded to one slot -------------------------
{
  storage.clear();
  for (let i = 0; i < 5; i++) {
    await saveState(stateWith({ settings: { fontSize: 10 + i } }));
    await whenStorageIdle();
  }
  const recoveryKeys = [...storage.keys()].filter(key => key === RECOVERY_STORAGE_KEY);
  assert(recoveryKeys.length === 1, 'exactly one recovery slot exists');
  const envelope = parseRecoveryEnvelope(storage.get(RECOVERY_STORAGE_KEY));
  assert(envelope && envelope.state.settings.fontSize === 14, 'recovery slot holds the latest confirmed state');
}

// --- 7. relationship invariants -------------------------------------------
{
  const base = {
    notebooks: { nb1: { id: 'nb1', name: 'N', createdAt: 1, updatedAt: 1 } },
    notes: {},
    studySets: {},
  };
  const withOrphan = normalizeCollections({
    ...base,
    notes: { orphan: { id: 'orphan', notebookId: 'gone', title: '', content: '', createdAt: 1, updatedAt: 1 } },
  });
  assert(Object.keys(withOrphan.notes).length === 0, 'orphan notes are rejected');

  const withNote = addNote(withOrphan, {
    id: 'n1', notebookId: 'nb1', title: 'T', content: 'C', createdAt: 2, updatedAt: 2,
  });
  assert(withNote.notes.n1, 'note can be added to an existing notebook');
  assert(!addNote(withNote, {
    id: 'n2', notebookId: 'missing', title: 'X', content: '', createdAt: 1, updatedAt: 1,
  }).notes.n2, 'note cannot be added to a missing notebook');

  const set = {
    ...withNote,
    studySets: { s1: { id: 's1', name: 'S', notes: ['n1'], createdAt: 1, updatedAt: 1 } },
  };
  const afterDelete = deleteNotebook(set, 'nb1');
  assert(Object.keys(afterDelete.notes).length === 0, 'deleting a notebook deletes its notes');
  assert(afterDelete.studySets.s1.notes.length === 0, 'deleting a notebook unlinks notes from study sets');
  assert(afterDelete.studySets.s1, 'study sets themselves are kept');
}

// --- 8. error classification ---------------------------------------------
{
  assert(classifyStorageError(new DOMException('full', 'QuotaExceededError')).reason === 'quota', 'quota DOMException');
  assert(classifyStorageError(new Error('IndexedDB is not available')).reason === 'unavailable', 'unavailable storage');
  assert(classifyStorageError(new Error('boom')).reason === 'error', 'generic failure');
  assert(isStateShape(stateWith()), 'valid state passes the shape check');
  assert(!isStateShape({ texts: [], vocabulary: [], languages: [], settings: {} }), 'array vocabulary is rejected');
  assert(!isStateShape(null), 'null is rejected');
}

console.log('ALL DURABILITY ASSERTIONS PASSED ✅');
