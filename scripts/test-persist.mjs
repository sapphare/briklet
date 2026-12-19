// Unit tests for the hydration settings merge (src/lib/persistMerge.ts):
// rapid-exit recency, ties, legacy records and AI opt-out. Pure module, no DOM.
import { assert } from './test-helpers.mjs';
import { mergeSettingsByRecency, reconcileHydratedState, settingsStamp } from '../src/lib/persistMerge.ts';
import { loadState as dbLoadState, saveState as dbSaveState, resetDbForTests } from '../src/lib/db.ts';

/** Minimal state-shaped fixture; stamp omitted = legacy record. */
const state = (enabled, stamp, fontSize = 18) => ({
  settings: { ai: { enabled }, fontSize },
  ...(stamp === undefined ? {} : { settingsUpdatedAt: stamp }),
});

// 1. Rapid exit: the mirror is strictly newer -> its whole settings object wins.
const mirrorWins = mergeSettingsByRecency(state(true, 100), state(true, 200, 24));
assert(mirrorWins.usedMirror === true, 'strictly newer mirror wins');
assert(mirrorWins.settings.fontSize === 24, 'mirror settings object kept as a whole');
assert(mirrorWins.settingsUpdatedAt === 200, 'converged stamp is the newest');

// 2. Newer IndexedDB record wins over an older mirror.
const idbWins = mergeSettingsByRecency(state(true, 300, 18), state(true, 200, 24));
assert(idbWins.usedMirror === false, 'newer IDB wins');
assert(idbWins.settings.fontSize === 18, 'IDB settings kept');
assert(idbWins.settingsUpdatedAt === 300, 'stamp stays newest');

// 3. Equal stamps -> IDB wins (source of truth).
const tied = mergeSettingsByRecency(state(true, 200, 18), state(true, 200, 24));
assert(tied.usedMirror === false, 'tie prefers IDB');
assert(tied.settings.fontSize === 18, 'tie keeps IDB settings');

// 4. Both legacy (no stamp) -> IDB wins, stamp 0.
const legacy = mergeSettingsByRecency(state(true), state(true, undefined, 24));
assert(legacy.usedMirror === false, 'legacy tie prefers IDB');
assert(legacy.settingsUpdatedAt === 0, 'legacy stamp is 0');

// 5. Legacy IDB (0) vs stamped mirror -> mirror wins; old saves get fixed too.
const legacyIdb = mergeSettingsByRecency(state(true), state(true, 1, 24));
assert(legacyIdb.usedMirror === true, 'stamped mirror beats legacy IDB');
assert(legacyIdb.settingsUpdatedAt === 1, 'legacy IDB does not add recency');

// 6. AI opt-out wins from the newer mirror (consent travels with settings).
const optOut = mergeSettingsByRecency(state(true, 100), state(false, 200));
assert(optOut.usedMirror === true, 'newer mirror wins');
assert(optOut.settings.ai.enabled === false, 'AI opt-out from the mirror is kept');

// 7. A stale mirror can never re-enable AI over a newer opt-out in IDB.
const staleConsent = mergeSettingsByRecency(state(false, 300), state(true, 200));
assert(staleConsent.usedMirror === false, 'older mirror loses');
assert(staleConsent.settings.ai.enabled === false, 'stale consent does not re-enable AI');

// 8. Malformed stamps are treated as 0, never as newest.
assert(settingsStamp({ settingsUpdatedAt: Number.NaN }) === 0, 'NaN stamp = 0');
assert(settingsStamp({ settingsUpdatedAt: Number.POSITIVE_INFINITY }) === 0, 'Infinity stamp = 0');
assert(settingsStamp({ settingsUpdatedAt: '200' }) === 0, 'string stamp = 0');
assert(settingsStamp(undefined) === 0, 'missing state = 0');
assert(settingsStamp({}) === 0, 'missing field = 0');

// 9. F1: a defaults boot snapshot (no readable mirror) has no stamp and can
// never outrank saved IndexedDB settings.
const defaultsBoot = mergeSettingsByRecency(state(true, 100, 18), {
  settings: { ai: { enabled: false }, fontSize: 16 },
});
assert(defaultsBoot.usedMirror === false, 'defaults boot does not win by recency');
assert(defaultsBoot.settings.fontSize === 18, 'IDB settings survive a defaults boot');
assert(defaultsBoot.settingsUpdatedAt === 100, 'defaults boot adds no recency');

// 11. P2-2 hydrate reconcile: an authoritative mirror (durable import/reset
// that fell back from IndexedDB) wins wholesale; ordinary boots keep the
// settings-only + per-text progress merge exactly.
const fullState = (overrides = {}) => ({
  texts: [{ id: 't1' }],
  vocabulary: { w_en: { word: 'w' } },
  languages: [{ id: 'en' }],
  settings: { ai: { enabled: false }, fontSize: 18 },
  preferences: { libraryLanguage: 'en' },
  gamification: { xp: 1 },
  readingProgress: {},
  ...overrides,
});
const progressEntry = updatedAt => ({ chapterIndex: 0, scrollTop: 0, updatedAt });

// 11a. Mirror-fallback import: stamped mirror replaces the stale IDB library.
{
  const idb = fullState({ texts: [{ id: 'OLD' }], settingsUpdatedAt: 100 });
  const boot = fullState({ texts: [{ id: 'NEW' }], settingsUpdatedAt: 200 });
  const r = reconcileHydratedState(idb, boot, { bootedFromMirror: true, mirrorAuthoritativeStamp: 200 });
  assert(r.state.texts.length === 1 && r.state.texts[0].id === 'NEW', 'P2-2: authoritative mirror import texts win');
  assert(r.convergeIdb === true, 'P2-2: authoritative mirror converges IDB');
}

// 11b. Mirror-fallback reset: zero resurrection of texts/vocab/progress.
{
  const idb = fullState({
    texts: [{ id: 'OLD' }],
    vocabulary: { old_en: { word: 'old' } },
    readingProgress: { OLD: progressEntry(50) },
    settingsUpdatedAt: 100,
  });
  const boot = fullState({
    texts: [{ id: 'SAMPLE' }],
    vocabulary: {},
    readingProgress: {},
    settingsUpdatedAt: 300,
  });
  const r = reconcileHydratedState(idb, boot, { bootedFromMirror: true, mirrorAuthoritativeStamp: 300 });
  assert(r.state.texts.length === 1 && r.state.texts[0].id === 'SAMPLE', 'P2-2: reset mirror texts only, no IDB resurrection');
  assert(Object.keys(r.state.vocabulary).length === 0, 'P2-2: reset mirror drops IDB vocabulary');
  assert(Object.keys(r.state.readingProgress).length === 0, 'P2-2: reset mirror drops IDB readingProgress');
  assert(r.convergeIdb === true, 'P2-2: reset mirror converges IDB');
}

// 11c. Mirror-fallback followed by a newer ordinary edit: stamp still >=
// authoritative stamp, so the full (edited) mirror state wins.
{
  const idb = fullState({ texts: [{ id: 'OLD' }], settingsUpdatedAt: 100 });
  const imported = fullState({ texts: [{ id: 'NEW' }], settingsUpdatedAt: 200 });
  const edited = { ...imported, settings: { ...imported.settings, fontSize: 24 }, settingsUpdatedAt: 5200 };
  const r = reconcileHydratedState(idb, edited, { bootedFromMirror: true, mirrorAuthoritativeStamp: 200 });
  assert(r.state.texts[0].id === 'NEW', 'P2-2: post-fallback edit keeps imported texts');
  assert(r.state.settings.fontSize === 24, 'P2-2: post-fallback edit settings kept');
  assert(r.convergeIdb === true, 'P2-2: post-fallback edit converges IDB');
}

// 11d. Ordinary boot, no authoritative flag: settings-only mirror merge +
// per-text newest readingProgress, IDB texts/vocab untouched.
{
  const idb = fullState({
    texts: [{ id: 'OLD' }],
    settings: { ai: { enabled: false }, fontSize: 18 },
    readingProgress: { t1: progressEntry(10), t2: progressEntry(5) },
    settingsUpdatedAt: 100,
  });
  const boot = fullState({
    texts: [{ id: 'NEW' }],
    settings: { ai: { enabled: false }, fontSize: 24 },
    readingProgress: { t1: progressEntry(20), t3: progressEntry(1) },
    settingsUpdatedAt: 200,
  });
  const r = reconcileHydratedState(idb, boot, { bootedFromMirror: true });
  assert(r.state.settings.fontSize === 24, 'P2-2: ordinary boot newer mirror settings win');
  assert(r.state.texts[0].id === 'OLD', 'P2-2: ordinary boot IDB texts stay');
  assert(r.state.readingProgress.t1.updatedAt === 20, 'P2-2: ordinary boot newest progress entry wins');
  assert(r.state.readingProgress.t2.updatedAt === 5 && r.state.readingProgress.t3.updatedAt === 1, 'P2-2: ordinary boot progress union kept');
  assert(r.convergeIdb === true, 'P2-2: ordinary boot mirror-settings converge flagged');
}

// 11e. Flag stamp NEWER than the boot mirror stamp: not authoritative (the
// mirror is not the fallback copy) — ordinary recency merge applies.
{
  const idb = fullState({ texts: [{ id: 'OLD' }], settingsUpdatedAt: 100 });
  const boot = fullState({
    texts: [{ id: 'NEW' }],
    settings: { ai: { enabled: false }, fontSize: 24 },
    settingsUpdatedAt: 200,
  });
  const r = reconcileHydratedState(idb, boot, { bootedFromMirror: true, mirrorAuthoritativeStamp: 9999 });
  assert(r.state.texts[0].id === 'OLD', 'P2-2: future authoritative stamp ignored');
  assert(r.state.settings.fontSize === 24, 'P2-2: recency settings merge still applies');
}

// 11f. bootedFromMirror false: a stray flag is ignored entirely, IDB wins.
{
  const idb = fullState({
    texts: [{ id: 'OLD' }],
    settings: { ai: { enabled: false }, fontSize: 18 },
    settingsUpdatedAt: 100,
  });
  const boot = fullState({
    texts: [{ id: 'NEW' }],
    settings: { ai: { enabled: false }, fontSize: 24 },
    settingsUpdatedAt: 200,
  });
  const r = reconcileHydratedState(idb, boot, { bootedFromMirror: false, mirrorAuthoritativeStamp: 200 });
  assert(r.state.texts[0].id === 'OLD', 'P2-2: no-mirror boot ignores stray flag (texts)');
  assert(r.state.settings.fontSize === 18, 'P2-2: no-mirror boot IDB settings win');
  assert(r.convergeIdb === false, 'P2-2: no-mirror boot does not converge');
}

console.log('ALL PERSIST-MERGE ASSERTIONS PASSED');

// 10. DATA-01: synthetic IndexedDB proves withStore resolves ONLY on
// tx.oncomplete (never on req.onsuccess), tx.onabort/tx.onerror reject, and
// a rejected open resets the cached dbPromise so a retry can succeed.
const flushMicrotasks = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const makeFakeDb = env => {
  const db = {
    onclose: null,
    onversionchange: null,
    closed: false,
    objectStoreNames: { contains: () => true },
    createObjectStore: () => ({}),
    close() { db.closed = true; },
    transaction() {
      const tx = { oncomplete: null, onerror: null, onabort: null, error: null, objectStore: () => store };
      const store = {
        put(value, key) {
          const req = { result: undefined, error: null, onsuccess: null, onerror: null };
          env.putReqs.push(req);
          env.savedValue = value;
          env.savedKey = key;
          queueMicrotask(() => {
            if (env.failPut) { req.error = new Error('put-boom'); req.onerror?.(); return; }
            req.result = key;
            req.onsuccess?.();
          });
          return req;
        },
        get() {
          const req = { result: undefined, error: null, onsuccess: null, onerror: null };
          env.getReqs.push(req);
          queueMicrotask(() => { req.result = env.getValue; req.onsuccess?.(); });
          return req;
        },
      };
      env.txs.push(tx);
      return tx;
    },
  };
  return db;
};

const installFakeIndexedDB = () => {
  const env = {
    failOpen: false, failPut: false, throwOpen: false,
    openReqs: [], txs: [], putReqs: [], getReqs: [],
    db: null, getValue: undefined, savedValue: undefined, savedKey: undefined,
  };
  globalThis.indexedDB = {
    open() {
      if (env.throwOpen) throw new Error('sync-open-boom');
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      env.openReqs.push(req);
      queueMicrotask(() => {
        if (env.failOpen) { req.error = new Error('open-boom'); req.onerror?.(); return; }
        env.db = makeFakeDb(env);
        req.result = env.db;
        req.onsuccess?.();
      });
      return req;
    },
  };
  resetDbForTests();
  return env;
};

const assertRejects = async (p, msg) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error(`ASSERT FAILED: ${msg}`);
};

await (async () => {
  // 10a. saveState stays pending after req.onsuccess, resolves on tx.oncomplete.
  {
    const env = installFakeIndexedDB();
    let settled = false;
    const p = dbSaveState({ v: 1 }).then(() => { settled = true; });
    await flushMicrotasks();
    assert(env.putReqs.length === 1, 'DATA-01: put request issued');
    assert(env.savedValue?.v === 1 && env.savedKey === 'app', 'DATA-01: put carries the state under the app key');
    assert(settled === false, 'DATA-01: saveState must not resolve on req.onsuccess before tx.oncomplete');
    env.txs[0].oncomplete();
    await p;
    assert(settled === true, 'DATA-01: saveState resolves after tx.oncomplete');
  }

  // 10b. loadState likewise resolves only at commit, with the captured result.
  {
    const env = installFakeIndexedDB();
    env.getValue = { hello: 'world' };
    let settled = false;
    const p = dbLoadState().then(v => { settled = true; return v; });
    await flushMicrotasks();
    assert(env.getReqs.length === 1, 'DATA-01: get request issued');
    assert(settled === false, 'DATA-01: loadState must not resolve before tx.oncomplete');
    env.txs[0].oncomplete();
    const v = await p;
    assert(settled === true && v?.hello === 'world', 'DATA-01: loadState returns the captured result after commit');
  }

  // 10c. tx.onabort after req.onsuccess rejects saveState.
  {
    const env = installFakeIndexedDB();
    const p = dbSaveState({ v: 2 });
    const rejection = assertRejects(p, 'DATA-01: tx.onabort rejects saveState');
    await flushMicrotasks();
    env.txs[0].error = new Error('abort-boom');
    env.txs[0].onabort();
    const err = await rejection;
    assert(err?.message === 'abort-boom', 'DATA-01: abort error propagates');
  }

  // 10d. tx.onerror rejects saveState.
  {
    const env = installFakeIndexedDB();
    const p = dbSaveState({ v: 3 });
    const rejection = assertRejects(p, 'DATA-01: tx.onerror rejects saveState');
    await flushMicrotasks();
    env.txs[0].error = new Error('tx-boom');
    env.txs[0].onerror();
    const err = await rejection;
    assert(err?.message === 'tx-boom', 'DATA-01: tx error propagates');
  }

  // 10e. A failed request (req.onerror) rejects saveState.
  {
    const env = installFakeIndexedDB();
    env.failPut = true;
    const err = await assertRejects(dbSaveState({ v: 4 }), 'DATA-01: req.onerror rejects saveState');
    assert(err?.message === 'put-boom', 'DATA-01: request error propagates');
  }

  // 10f. A rejected open resets dbPromise: the next save reopens and succeeds
  // WITHOUT resetDbForTests() help.
  {
    const env = installFakeIndexedDB();
    env.failOpen = true;
    const err = await assertRejects(dbLoadState(), 'DATA-01: failed open rejects');
    assert(err?.message === 'open-boom', 'DATA-01: open error propagates');
    env.failOpen = false;
    let settled = false;
    const p = dbSaveState({ v: 5 }).then(() => { settled = true; });
    await flushMicrotasks();
    assert(env.openReqs.length === 2, 'DATA-01: retry after failed open opens a fresh connection');
    assert(env.putReqs.length === 1, 'DATA-01: retry issues the put');
    env.txs[0].oncomplete();
    await p;
    assert(settled === true, 'DATA-01: retry save resolves after commit');
  }

  // 10g. db.onversionchange closes the db and drops the cached promise.
  {
    const env = installFakeIndexedDB();
    const first = dbSaveState({ v: 6 });
    await flushMicrotasks();
    env.txs[0].oncomplete();
    await first;
    assert(env.openReqs.length === 1, 'DATA-01: first save opens once');
    env.db.onversionchange();
    assert(env.db.closed === true, 'DATA-01: versionchange closes the db');
    const second = dbSaveState({ v: 7 });
    await flushMicrotasks();
    assert(env.openReqs.length === 2, 'DATA-01: save after versionchange reopens');
    env.txs[1].oncomplete();
    await second;
  }

  // 10h. db.onclose drops the cached promise: the next save reopens.
  {
    const env = installFakeIndexedDB();
    const first = dbSaveState({ v: 10 });
    await flushMicrotasks();
    env.txs[0].oncomplete();
    await first;
    assert(env.openReqs.length === 1, 'DATA-01: first save opens once (onclose case)');
    env.db.onclose();
    const second = dbSaveState({ v: 11 });
    await flushMicrotasks();
    assert(env.openReqs.length === 2, 'DATA-01: save after onclose reopens');
    assert(env.putReqs.length === 2, 'DATA-01: save after onclose issues its put');
    env.txs[1].oncomplete();
    await second;
  }

  // 10i. indexedDB.open throwing synchronously rejects AND resets the cache:
  // the retry succeeds with no resetDbForTests() help.
  {
    const env = installFakeIndexedDB();
    env.throwOpen = true;
    const err = await assertRejects(dbSaveState({ v: 12 }), 'DATA-01: sync open throw rejects saveState');
    assert(err?.message === 'sync-open-boom', 'DATA-01: sync open throw propagates');
    env.throwOpen = false;
    const p = dbSaveState({ v: 13 });
    await flushMicrotasks();
    assert(env.putReqs.length === 1, 'DATA-01: retry after sync-throw open issues its put');
    env.txs[0].oncomplete();
    await p;
  }

  // 10j. Double-settle guard: req.onerror settles first; a later tx.onabort
  // must not change the outcome.
  {
    const env = installFakeIndexedDB();
    env.failPut = true;
    const p = dbSaveState({ v: 14 });
    const rejection = assertRejects(p, 'DATA-01: first settle wins');
    await flushMicrotasks();
    env.txs[0].error = new Error('abort-after-error');
    env.txs[0].onabort();
    const err = await rejection;
    assert(err?.message === 'put-boom', 'DATA-01: req error wins over later tx abort (settled once)');
  }

  // 10k. IndexedDB unavailable rejects, and restoring it recovers without
  // resetDbForTests() help (cache was cleared on rejection).
  {
    const env = installFakeIndexedDB();
    const fake = globalThis.indexedDB;
    delete globalThis.indexedDB;
    resetDbForTests();
    const err = await assertRejects(dbLoadState(), 'DATA-01: missing indexedDB rejects');
    assert(/not available/.test(err?.message ?? ''), 'DATA-01: missing indexedDB message');
    globalThis.indexedDB = fake;
    const p = dbSaveState({ v: 15 });
    await flushMicrotasks();
    assert(env.putReqs.length === 1, 'DATA-01: save works after indexedDB restored');
    env.txs[0].oncomplete();
    await p;
  }
})().catch(e => {
  console.error(e);
  process.exit(1);
});

console.log('ALL PERSIST ASSERTIONS PASSED');
