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
  const attempt = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
  // A failed open must not be cached forever (a transient failure — e.g. the
  // browser was reconnecting to its storage — would otherwise disable
  // persistence for the rest of the session).
  dbPromise = attempt.catch(error => {
    dbPromise = null;
    throw error;
  });
  return dbPromise;
};

const withStore = <T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> =>
  openDb().then(
    db =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        // Resolve only when the transaction COMMITS: a write is not durable
        // when the request merely succeeded (the transaction can still abort).
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error ?? req.error ?? new Error('IndexedDB transaction failed'));
        tx.onabort = () => reject(tx.error ?? req.error ?? new Error('IndexedDB transaction aborted'));
      }),
  );

/** Load the stored state, or null when empty. Rejects when storage fails. */
export const loadState = <T>(): Promise<T | null> =>
  withStore<T | undefined>('readonly', store => store.get(KEY)).then(v => v ?? null);

/** Persist the state (structured-clone safe: plain objects/arrays/strings). */
export const saveState = (state: unknown): Promise<void> =>
  withStore('readwrite', store => store.put(state, KEY)).then(() => undefined);

