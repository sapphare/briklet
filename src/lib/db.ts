/**
 * Minimal IndexedDB persistence for the app state.
 *
 * localStorage's ~5 MB cap was the bottleneck once books started carrying
 * downscaled cover + chapter images as data URLs. IndexedDB has no practical
 * size limit, so it becomes the source of truth; localStorage is demoted to a
 * one-time migration source (existing users) and a fallback when IDB is
 * unavailable (private browsing, some webviews).
 *
 * Hand-rolled on purpose (single key, one store) — no `idb` dependency needed.
 */

const DB_NAME = 'briklet-db';
const DB_VERSION = 1;
const STORE = 'state';
const KEY = 'app';

let dbPromise: Promise<IDBDatabase> | null = null;

const openDb = (): Promise<IDBDatabase> => {
  if (dbPromise) return dbPromise;
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (e) {
      reject(e);
      return;
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // A closed or upgraded-away connection must not stay cached forever:
      // drop the promise so the next open reopens a fresh connection.
      db.onclose = () => {
        if (dbPromise === promise) dbPromise = null;
      };
      db.onversionchange = () => {
        try { db.close(); } catch { /* already closing */ }
        if (dbPromise === promise) dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      if (dbPromise === promise) dbPromise = null;
      reject(req.error ?? new Error('Failed to open IndexedDB'));
    };
  });
  dbPromise = promise;
  // A rejected open must never stay cached: clear the promise (registered
  // before any caller handler, so retries always see a clean cache). This
  // also covers the synchronous-throw / unavailable branches above.
  promise.catch(() => {
    if (dbPromise === promise) dbPromise = null;
  });
  return dbPromise;
};

/** Test hook: drop the cached connection promise between synthetic runs. */
export const resetDbForTests = (): void => {
  dbPromise = null;
};

const withStore = <T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> =>
  openDb().then(
    db =>
      new Promise<T>((resolve, reject) => {
        // Resolve ONLY when the transaction commits (tx.oncomplete): a
        // request can succeed and the transaction still abort afterwards,
        // and resolving at req.onsuccess used to report durability that
        // never landed. `settled` guarantees at-most-once settlement across
        // the request/transaction handlers.
        let settled = false;
        let result: T;
        const settleResolve = () => {
          if (settled) return;
          settled = true;
          resolve(result);
        };
        const settleReject = (e: unknown) => {
          if (settled) return;
          settled = true;
          reject(e ?? new Error('IndexedDB request failed'));
        };
        const tx = db.transaction(STORE, mode);
        tx.oncomplete = settleResolve;
        tx.onerror = () => settleReject(tx.error ?? new Error('IndexedDB transaction failed'));
        tx.onabort = () => settleReject(tx.error ?? new Error('IndexedDB transaction aborted'));
        const req = fn(tx.objectStore(STORE));
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => settleReject(req.error ?? new Error('IndexedDB request failed'));
      }),
  );

/** Load the stored state, or null when empty/unavailable. */
export const loadState = <T>(): Promise<T | null> =>
  withStore<T | undefined>('readonly', store => store.get(KEY)).then(v => v ?? null);

/** Persist the state (structured-clone safe: plain objects/arrays/strings). */
export const saveState = (state: unknown): Promise<void> =>
  withStore('readwrite', store => store.put(state, KEY)).then(() => undefined);

