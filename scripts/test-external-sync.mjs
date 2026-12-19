// Batch C desktop live-sync unit suite (Gates C-G04/C-G08):
// mergeExternalState purity/rules, storage.ts bundle + checked-save mapping
// against a mocked pywebview bridge, browser fallback, and the pure
// conflict-merge-and-retry ladder.
// Run: npm run test:external-sync
import fs from 'node:fs';
import { assert } from './test-helpers.mjs';
import { mergeExternalState, saveWithExternalMerge } from '../src/lib/externalSync.ts';
import { shouldSkipDesktopFlush } from '../src/lib/backup.ts';
import { resetDbForTests } from '../src/lib/db.ts';

// storage.ts reads window.pywebview at call time; install a mutable mock.
globalThis.window = {};
const setBridge = (api) => {
  globalThis.window = api ? { pywebview: { api } } : {};
};
const { loadStateBundle, saveStateChecked, getStorageInfo } = await import('../src/lib/storage.ts');

const text = (id, updatedAt, extra = {}) => ({
  id, title: `T-${id}`, content: `body-${id}`, language: 'de', createdAt: 1, updatedAt, ...extra,
});
const word = (w, updatedAt, extra = {}) => ({
  id: `id-${w}`, word: w, translation: `tr-${w}`, tags: [], status: 'new',
  language: 'de', createdAt: 1, updatedAt, ...extra,
});
const makeState = (overrides = {}) => ({
  schemaVersion: 11,
  texts: [],
  vocabulary: {},
  languages: [{ id: 'de', name: 'German' }],
  settings: { uiLocale: 'en', ai: { enabled: false }, fontSize: 18 },
  settingsUpdatedAt: 100,
  preferences: { reviewLanguage: 'all' },
  readingProgress: {},
  gamification: { xp: 0 },
  ...overrides,
});

// --- mergeExternalState: union, newer-wins, desktop-owned fields win ---------

{
  const local = makeState({
    texts: [text('a', 100), text('local-only', 100)],
    vocabulary: {
      'laufen_de': word('laufen', 100, { status: 'learning-1', repetitions: 2 }),
      'localwort_de': word('localwort', 100),
    },
    settings: { uiLocale: 'ru', ai: { enabled: true }, fontSize: 22 },
    preferences: { reviewLanguage: 'de' },
    languages: [{ id: 'de', name: 'German' }, { id: 'es', name: 'Spanish' }],
    readingProgress: { a: { chapterIndex: -1, scrollTop: 42 } },
    gamification: { xp: 777 },
  });
  const external = makeState({
    schemaVersion: 10,
    texts: [text('a', 200, { title: 'T-a-external' }), text('ext-only', 50)],
    vocabulary: {
      // Strictly newer SRS update from the external writer wins.
      'laufen_de': word('laufen', 200, { status: 'known', repetitions: 9, dueAt: 999 }),
      'neuwort_de': word('neuwort', 200),
    },
    settings: { uiLocale: 'en', ai: { enabled: false }, fontSize: 12 },
    preferences: { reviewLanguage: 'all' },
    languages: [{ id: 'de', name: 'German' }],
    readingProgress: {},
    gamification: { xp: 1 },
  });

  const r = mergeExternalState(local, external);
  assert(r.state.vocabulary['neuwort_de']?.word === 'neuwort', 'external vocabulary addition merged');
  assert(r.state.vocabulary['localwort_de']?.word === 'localwort', 'local-only vocabulary survives');
  assert(r.state.vocabulary['laufen_de']?.repetitions === 9 && r.state.vocabulary['laufen_de']?.status === 'known', 'strictly newer external SRS wins');
  assert(r.state.texts.some(t => t.id === 'ext-only'), 'external text addition merged');
  assert(r.state.texts.some(t => t.id === 'local-only'), 'local-only text survives');
  assert(r.state.texts.find(t => t.id === 'a')?.title === 'T-a-external', 'strictly newer external text wins');
  // Desktop-owned fields always come from local.
  assert(r.state.settings.fontSize === 22 && r.state.settings.ai.enabled === true, 'local settings win');
  assert(r.state.preferences.reviewLanguage === 'de', 'local preferences win');
  assert(r.state.languages.length === 2, 'local languages win');
  assert(r.state.readingProgress.a?.scrollTop === 42, 'local readingProgress wins');
  assert(r.state.gamification.xp === 777, 'local gamification wins');
  assert(r.state.schemaVersion === 11, 'schemaVersion is the max of both sides');
  assert(r.appliedExternal === true, 'appliedExternal true when external changed entries');
  assert(r.conflicts.includes('laufen_de') && r.conflicts.includes('a'), `conflicts reported, got ${r.conflicts.join(',')}`);
  // Unrelated entries stay byte-identical to their source objects.
  assert(JSON.stringify(r.state.vocabulary['localwort_de']) === JSON.stringify(local.vocabulary['localwort_de']), 'local-only entry byte-identical');
  assert(JSON.stringify(r.state.vocabulary['neuwort_de']) === JSON.stringify(external.vocabulary['neuwort_de']), 'external-only entry byte-identical');
}

// Tie and older-external both prefer local; identical states apply nothing.
{
  const local = makeState({ vocabulary: { 'x_de': word('x', 100, { translation: 'local' }) } });
  const tie = makeState({ vocabulary: { 'x_de': word('x', 100, { translation: 'external' }) } });
  const rTie = mergeExternalState(local, tie);
  assert(rTie.state.vocabulary['x_de'].translation === 'local', 'updatedAt tie prefers local');
  assert(rTie.appliedExternal === false, 'tie merge applies nothing external');
  assert(rTie.conflicts.includes('x_de'), 'differing tie still reported as conflict');

  const older = makeState({ vocabulary: { 'x_de': word('x', 50, { translation: 'external' }) } });
  const rOlder = mergeExternalState(local, older);
  assert(rOlder.state.vocabulary['x_de'].translation === 'local', 'older external loses');
  assert(rOlder.appliedExternal === false, 'older external applies nothing');

  const same = makeState({ vocabulary: { 'x_de': word('x', 100, { translation: 'local' }) } });
  const rSame = mergeExternalState(local, same);
  assert(rSame.appliedExternal === false && rSame.conflicts.length === 0, 'identical states: no apply, no conflicts');
}

// FORBIDDEN_KEYS never become vocabulary keys; prototypes stay clean.
{
  const local = makeState({ vocabulary: { 'safe_de': word('safe', 100) } });
  const externalVocab = JSON.parse('{"__proto__":{"word":"pwn","language":"de","updatedAt":999},"constructor":{"word":"c","language":"de","updatedAt":999},"safe_de":{"id":"id-safe","word":"safe","translation":"tr-safe","tags":[],"status":"new","language":"de","createdAt":1,"updatedAt":100}}');
  const external = makeState({ vocabulary: externalVocab });
  const r = mergeExternalState(local, external);
  assert(!Object.prototype.hasOwnProperty.call(r.state.vocabulary, '__proto__'), '__proto__ key skipped');
  assert(!Object.prototype.hasOwnProperty.call(r.state.vocabulary, 'constructor'), 'constructor key skipped');
  assert({}.polluted === undefined && Object.prototype.pwn === undefined, 'Object.prototype untouched');
  assert(r.state.vocabulary['safe_de']?.word === 'safe', 'ordinary entries still merge');
}

// --- storage.ts against a mocked pywebview bridge ----------------------------

const sampleState = () => makeState({ vocabulary: { 'x_de': word('x', 1) } });

async function withBridge(api, fn) {
  setBridge(api);
  try { return await fn(); } finally { setBridge(null); }
}

await withBridge({
  load_state: async () => JSON.stringify(sampleState()),
  load_state_bundle: async () => ({ state: JSON.stringify(sampleState()), revision: 'rev-1' }),
  save_state: async () => ({ revision: 'rev-2' }),
  get_storage_info: async () => ({ path: '/data', file: 'briklet_state.json', size_bytes: 42, revision: 'rev-9' }),
}, async () => {
  const bundle = await loadStateBundle();
  assert(bundle.revision === 'rev-1' && bundle.state?.vocabulary?.['x_de']?.word === 'x', 'bundle success returns state + revision');
  assert(bundle.error === undefined, 'bundle success has no error');
  const info = await getStorageInfo();
  assert(info.revision === 'rev-9', 'storage info passes revision through');
});

for (const errCode of ['STATE_UNREADABLE', 'PATH_UNSAFE']) {
  await withBridge({
    load_state: async () => null,
    load_state_bundle: async () => ({ error: errCode }),
    save_state: async () => ({ revision: 'r' }),
    get_storage_info: async () => ({ path: '/d', file: 'f', size_bytes: 0 }),
  }, async () => {
    const bundle = await loadStateBundle();
    assert(bundle.state === null && bundle.revision === null && bundle.error === errCode, `bundle error ${errCode} passes through structured`);
  });
}

await withBridge({
  load_state: async () => null,
  load_state_bundle: async () => ({ state: '{not json', revision: 'rev-1' }),
  save_state: async () => ({ revision: 'r' }),
  get_storage_info: async () => ({ path: '/d', file: 'f', size_bytes: 0 }),
}, async () => {
  const bundle = await loadStateBundle();
  assert(bundle.state === null && bundle.error === 'STATE_UNREADABLE', 'invalid JSON in bundle → STATE_UNREADABLE, no partial state');
});

// Legacy bridge without load_state_bundle falls back to load_state.
await withBridge({
  load_state: async () => JSON.stringify(sampleState()),
  save_state: async () => undefined,
  get_storage_info: async () => ({ path: '/d', file: 'f', size_bytes: 0 }),
}, async () => {
  const bundle = await loadStateBundle();
  assert(bundle.revision === null && bundle.state?.vocabulary?.['x_de']?.word === 'x', 'legacy load fallback revision null');
  const legacySave = await saveStateChecked(sampleState(), 'rev-old');
  assert(legacySave.ok === true && legacySave.revision === null, 'legacy void save → ok with null revision');
});

// Checked-save result mapping (success / conflict / busy / error), revision passed through.
{
  const calls = [];
  const mkApi = (saveImpl) => ({
    load_state: async () => null,
    save_state: async (json, expected) => { calls.push({ json: JSON.parse(json), expected }); return saveImpl(); },
    get_storage_info: async () => ({ path: '/d', file: 'f', size_bytes: 0 }),
  });
  await withBridge(mkApi(async () => ({ revision: 'rev-new' })), async () => {
    const r = await saveStateChecked(sampleState(), 'rev-old');
    assert(r.ok === true && r.revision === 'rev-new', 'checked save success maps revision');
    assert(calls[0].expected === 'rev-old', 'expected revision forwarded to bridge');
  });
  await withBridge(mkApi(async () => ({ conflict: true, revision: 'rev-disk' })), async () => {
    const r = await saveStateChecked(sampleState(), 'rev-old');
    assert(r.ok === false && r.conflict === true && r.revision === 'rev-disk', 'conflict maps with disk revision');
  });
  await withBridge(mkApi(async () => ({ busy: true, error: 'STATE_BUSY' })), async () => {
    const r = await saveStateChecked(sampleState(), null);
    assert(r.ok === false && r.busy === true && r.error === 'STATE_BUSY', 'busy maps distinctly');
  });
  await withBridge(mkApi(async () => ({ error: 'PATH_UNSAFE' })), async () => {
    const r = await saveStateChecked(sampleState(), null);
    assert(r.ok === false && !('busy' in r) && !('conflict' in r) && r.error === 'PATH_UNSAFE', 'structured error maps plainly');
  });
  await withBridge(mkApi(async () => ({ error: 'VALIDATION_ERROR' })), async () => {
    const r = await saveStateChecked(sampleState(), null);
    assert(r.ok === false && r.error === 'VALIDATION_ERROR', 'validation error maps plainly');
  });
}

// --- Browser fallback (fake IndexedDB, pattern from test-persist) ------------

{
  const env = { getValue: undefined, savedValue: undefined };
  globalThis.indexedDB = {
    open() {
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      const db = {
        onclose: null, onversionchange: null,
        objectStoreNames: { contains: () => true },
        createObjectStore: () => ({}),
        close() {},
        transaction() {
          const tx = { oncomplete: null, onerror: null, onabort: null, error: null, objectStore: () => store };
          const store = {
            put(value) {
              const r = { result: undefined, error: null, onsuccess: null, onerror: null };
              queueMicrotask(() => { env.savedValue = value; r.result = 1; r.onsuccess?.(); });
              return r;
            },
            get() {
              const r = { result: undefined, error: null, onsuccess: null, onerror: null };
              queueMicrotask(() => { r.result = env.getValue; r.onsuccess?.(); });
              return r;
            },
          };
          queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.()));
          return tx;
        },
      };
      queueMicrotask(() => { req.result = db; req.onsuccess?.(); });
      return req;
    },
  };
  resetDbForTests();
  setBridge(null);
  try {
    const saved = await saveStateChecked(sampleState(), null);
    assert(saved.ok === true && saved.revision === null, 'browser checked save → idbSave ok, revision null');
    env.getValue = env.savedValue;
    const loaded = await loadStateBundle();
    assert(loaded.revision === null && loaded.state?.vocabulary?.['x_de']?.word === 'x', 'browser bundle → idbLoad state, revision null');
  } finally {
    delete globalThis.indexedDB;
    resetDbForTests();
  }
}

// --- Conflict-merge-and-retry ladder (pure helper) ---------------------------

{
  const local = makeState({ vocabulary: { 'a_de': word('a', 100) } });
  const external = makeState({ vocabulary: { 'a_de': word('a', 300, { status: 'known' }), 'b_de': word('b', 300) } });
  const applied = [];
  let revision = 'rev-old';
  let saveCalls = 0;
  let paused = 0, updated = 0;
  const ok = await saveWithExternalMerge(local, {
    save: async () => (++saveCalls === 1 ? { ok: false, conflict: true, revision: 'rev-disk' } : { ok: true, revision: 'rev-new' }),
    loadBundle: async () => ({ state: external, revision: 'rev-disk' }),
    normalizeExternal: (raw) => raw,
    getLocal: () => local,
    applyMerged: (merged) => applied.push(merged),
    notifyPaused: () => paused++,
    notifyUpdated: () => updated++,
    delay: async () => {},
    getRevision: () => revision,
    setRevision: (r) => { revision = r; },
    isReadBlocked: () => false,
  });
  assert(ok === true, 'conflict ladder succeeds after one merge retry');
  assert(saveCalls === 2, `exactly two save attempts, got ${saveCalls}`);
  assert(applied.length === 1 && applied[0].vocabulary['b_de']?.word === 'b' && applied[0].vocabulary['a_de']?.status === 'known', 'merged state applied before retry (external newer wins)');
  assert(updated === 1 && paused === 0, 'externalUpdate notified once, no pause');
  assert(revision === 'rev-new', 'revision tracked to the retry result');
}

{
  // Double conflict: merge once, retry once, then pause with local kept.
  const local = makeState();
  let paused = 0, saves = 0;
  const ok = await saveWithExternalMerge(local, {
    save: async () => { saves++; return { ok: false, conflict: true, revision: `r${saves}` }; },
    loadBundle: async () => ({ state: local, revision: 'r-disk' }),
    normalizeExternal: (raw) => raw,
    getLocal: () => local,
    applyMerged: () => {},
    notifyPaused: () => paused++,
    notifyUpdated: () => {},
    delay: async () => {},
    getRevision: () => 'r0',
    setRevision: () => {},
    isReadBlocked: () => false,
  });
  assert(ok === false && saves === 2 && paused === 1, `double conflict pauses after one retry (saves=${saves}, paused=${paused})`);
}

{
  // Busy: one delayed retry with the latest local state, then success.
  const local = makeState();
  let paused = 0; const delays = [];
  let n = 0;
  const ok = await saveWithExternalMerge(local, {
    save: async () => (++n === 1 ? { ok: false, busy: true, error: 'STATE_BUSY' } : { ok: true, revision: 'r-ok' }),
    loadBundle: async () => ({ state: null, revision: null }),
    normalizeExternal: (raw) => raw,
    getLocal: () => local,
    applyMerged: () => {},
    notifyPaused: () => paused++,
    notifyUpdated: () => {},
    delay: async (ms) => { delays.push(ms); },
    getRevision: () => null,
    setRevision: () => {},
    isReadBlocked: () => false,
  });
  assert(ok === true && delays.length === 1 && delays[0] === 250 && paused === 0, 'busy retries once after 250ms');
}

{
  // Read-blocked (unreadable disk) refuses before any save attempt.
  let saves = 0, paused = 0;
  const ok = await saveWithExternalMerge(makeState(), {
    save: async () => { saves++; return { ok: true, revision: 'r' }; },
    loadBundle: async () => ({ state: null, revision: null }),
    normalizeExternal: (raw) => raw,
    getLocal: () => makeState(),
    applyMerged: () => {},
    notifyPaused: () => paused++,
    notifyUpdated: () => {},
    delay: async () => {},
    getRevision: () => null,
    setRevision: () => {},
    isReadBlocked: () => true,
  });
  assert(ok === false && saves === 0 && paused === 1, 'read-blocked disk: no save attempted, paused notified');
}

// --- F-6: flush during an in-flight durable import/reset is gated out --------

{
  assert(shouldSkipDesktopFlush(true, true) === true, 'desktop flush skipped while durable write is in flight');
  assert(shouldSkipDesktopFlush(true, false) === false, 'desktop flush allowed once durable write completes');
  assert(shouldSkipDesktopFlush(false, true) === false, 'browser flush path unaffected by desktop gate');

  // Ordering proof: a durable reset owns the disk while in flight; a pagehide
  // flush carrying the pre-reset snapshot must not be enqueued or overwrite it.
  let durableInFlight = false;
  let diskState = makeState({ vocabulary: { old_de: word('old', 1) } });
  const queued = [];
  let releaseDurable;
  const durableGate = new Promise((resolve) => { releaseDurable = resolve; });
  const flush = (snapshot) => {
    if (shouldSkipDesktopFlush(true, durableInFlight)) return 'skipped';
    queued.push(snapshot);
    return 'queued';
  };
  const startDurableReset = async () => {
    durableInFlight = true;
    await durableGate;
    diskState = makeState({ vocabulary: { fresh_de: word('fresh', 2) } });
    durableInFlight = false;
  };
  const pendingReset = startDurableReset();
  assert(durableInFlight === true, 'durable write is in flight');
  const staleSnapshot = makeState({ vocabulary: { old_de: word('old', 1) } });
  assert(flush(staleSnapshot) === 'skipped', 'flush during in-flight durable write is skipped');
  assert(queued.length === 0, 'no stale snapshot enqueued while durable write is in flight');
  releaseDurable();
  await pendingReset;
  assert(
    diskState.vocabulary.fresh_de?.word === 'fresh' && !diskState.vocabulary.old_de,
    'durable reset state remains on disk, not overwritten by a stale flush',
  );
  assert(flush(makeState({ vocabulary: { fresh_de: word('fresh', 2) } })) === 'queued', 'flush resumes after durable write completes');
  assert(queued.length === 1, 'only the post-durable snapshot is enqueued');

  // Real AppContext: both flushPersist and flushNow call the shared gate
  // BEFORE enqueueDesktopSave can queue a stale snapshot.
  const appContextSource = fs.readFileSync(new URL('../src/context/AppContext.tsx', import.meta.url), 'utf8');
  const flushPersistStart = appContextSource.indexOf('const flushPersist = useCallback');
  const flushNowStart = appContextSource.indexOf('const flushNow = useCallback');
  const nextEffectStart = appContextSource.indexOf('// Schedule a write after');
  assert(flushPersistStart >= 0 && flushNowStart > flushPersistStart && nextEffectStart > flushNowStart, 'flushPersist/flushNow located in AppContext.tsx');
  const flushPersistBody = appContextSource.slice(flushPersistStart, flushNowStart);
  const flushNowBody = appContextSource.slice(flushNowStart, nextEffectStart);
  const gatePattern = /if \(shouldSkipDesktopFlush\(desktop, durableInFlightRef\.current\)\) return;/;
  assert(gatePattern.test(flushPersistBody), 'flushPersist gates on durableInFlightRef before enqueuing');
  assert(
    flushPersistBody.indexOf('shouldSkipDesktopFlush') < flushPersistBody.indexOf('enqueueDesktopSave'),
    'flushPersist gate precedes enqueueDesktopSave',
  );
  assert(gatePattern.test(flushNowBody), 'flushNow gates on durableInFlightRef before enqueuing');
  assert(
    flushNowBody.indexOf('shouldSkipDesktopFlush') < flushNowBody.indexOf('enqueueDesktopSave'),
    'flushNow gate precedes enqueueDesktopSave',
  );
}

console.log('ALL EXTERNAL-SYNC ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  merge: 'union by id/key, strictly-newer updatedAt wins (tie→local), desktop-owned fields local, forbidden keys skipped, conflicts + appliedExternal reported',
  storage: 'bundle success/errors (STATE_UNREADABLE/PATH_UNSAFE), legacy load fallback, checked-save success/conflict/busy/validation mapping, browser IndexedDB fallback',
  ladder: 'conflict→merge→retry once (double conflict pauses), busy→250ms retry, read-blocked refuses',
}, null, 2));
