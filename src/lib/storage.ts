/**
 * Unified persistence facade.
 *
 * One storage surface, two backends:
 *
 * - Browser / PWA / Android: IndexedDB (source of truth) + localStorage mirror —
 *   see db.ts. Data lives inside the browser and the user can't see a path.
 *
 * - Desktop (macOS, pywebview shell): the whole AppState is one real JSON file
 *   (briklet_state.json) in a user-visible data folder (default
 *   ~/Library/Application Support/Briklet). The Python side exposes the same
 *   load/save surface over window.pywebview.api, plus folder management:
 *   choosing a new folder migrates (or adopts) the data, and the user can
 *   reveal it in Finder.
 *
 * The frontend never needs to know which backend is live — it calls loadState /
 * saveState / getStorageInfo and the facade routes.
 */

import type { AppState } from '../types.ts';
import { loadState as idbLoad, saveState as idbSave } from './db.ts';
import {
  LatestWinsWriter,
  isStateShape,
  classifyStorageError,
  parseRecoveryEnvelope,
  type LoadResult,
  type SaveResult,
} from './durable.ts';

export interface StorageInfo {
  kind: 'desktop' | 'browser';
  path?: string;       // desktop: absolute path of the data folder
  file?: string;       // desktop: state file name inside the folder
  sizeBytes?: number;  // desktop: state file size on disk; browser: best-effort estimate
  canChangeFolder: boolean;
}

/** Desktop only — one detected cloud-sync root (Dropbox, iCloud Drive, …). */
export interface CloudSyncRoot {
  name: string;
  path: string;
}

/** Desktop only — where the data folder sits relative to the user's cloud folders. */
export interface SyncStatus {
  root: string | null;                 // name of the cloud root the data folder lives inside, if any
  roots: CloudSyncRoot[];              // every cloud root detected on this machine
}

/** The surface the Python (pywebview) side exposes as window.pywebview.api.
 *  All methods are required — macos/app.py's Api class defines every one;
 *  absence of the bridge itself is modeled by `api?` on the window object. */
interface DesktopApi {
  load_state: () => Promise<string | null>;
  save_state: (json: string) => Promise<void>;
  get_storage_info: () => Promise<{ path: string; file: string; size_bytes: number }>;
  get_sync_status: () => Promise<{ root: string | null; roots: Array<{ name: string; path: string }> }>;
  change_data_folder: (path: string) => Promise<{ cancelled: boolean; adopted?: boolean; error?: string }>;
  choose_data_folder: () => Promise<{ cancelled: boolean; adopted?: boolean; error?: string }>;
  reveal_in_finder: () => Promise<void>;
}

const getDesktopApi = (): DesktopApi | null => {
  const api = (window as unknown as { pywebview?: { api?: DesktopApi } }).pywebview?.api;
  return api && typeof api.load_state === 'function' ? api : null;
};

/** True when running inside the macOS pywebview shell. */
export const isDesktop = (): boolean => getDesktopApi() !== null;

/**
 * One bounded recovery slot. It holds the most recent CONFIRMED save (written
 * only after the primary store reported success). `localStorage` is chosen
 * because it is available on every backend (browser, desktop webview, Android
 * webview) and needs no new native API; if it is full or blocked the recovery
 * copy is skipped — never the primary save.
 */
const RECOVERY_KEY = 'briklet_recovery_state';

const readRecovery = <T>(): ReturnType<typeof parseRecoveryEnvelope<T>> => {
  try {
    return parseRecoveryEnvelope<T>(localStorage.getItem(RECOVERY_KEY));
  } catch {
    return null; // localStorage blocked — no recovery copy is available
  }
};

const writeRecovery = (state: AppState): void => {
  try {
    localStorage.setItem(RECOVERY_KEY, JSON.stringify({ savedAt: Date.now(), state }));
  } catch {
    // Quota/blocked: the primary write already succeeded, so this is only a
    // lost safety net, not a failed save.
  }
};

/** Exposed for tests and diagnostics; bounded to exactly one slot. */
export const RECOVERY_STORAGE_KEY = RECOVERY_KEY;

/**
 * When the primary blob is unreadable and no recovery copy exists, keep one
 * bounded copy of the unreadable blob so the next save cannot destroy the only
 * evidence of what was there. Best-effort (quota/blocked is tolerated).
 */
export const CORRUPT_STORAGE_KEY = 'briklet_corrupt_state';

const preserveCorruptPrimary = (raw: unknown): void => {
  try {
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
    if (text) localStorage.setItem(CORRUPT_STORAGE_KEY, text);
  } catch {
    // Quota/blocked: nothing else can be done without a new storage backend.
  }
};

/** A corrupt/empty primary falls back to the recovery slot when it is valid. */
const recoverOrFail = <T>(
  reason: 'corrupt' | 'unavailable' | 'error' | 'quota',
  message: string,
  raw?: unknown,
): LoadResult<T> => {
  const recovered = readRecovery<T>();
  if (recovered) return { status: 'recovered', state: recovered.state, savedAt: recovered.savedAt };
  if (raw !== undefined) preserveCorruptPrimary(raw);
  return { status: 'corrupt', reason, message };
};

/**
 * Load the stored state with an explicit outcome.
 *
 * The primary store (desktop JSON file / IndexedDB) is authoritative. A
 * missing, unparseable or wrong-shaped primary is NOT treated as "fresh
 * install": the single recovery slot is offered first, and when neither is
 * usable the caller learns the data is corrupt instead of silently starting
 * over and overwriting it on the next save.
 */
export const loadStateWithRecovery = async <T = AppState>(): Promise<LoadResult<T>> => {
  let raw: unknown;
  try {
    const api = getDesktopApi();
    if (api) {
      const text = await api.load_state();
      if (!text) {
        const recovered = readRecovery<T>();
        return recovered
          ? { status: 'recovered', state: recovered.state, savedAt: recovered.savedAt }
          : { status: 'empty' };
      }
      try {
        raw = JSON.parse(text);
      } catch {
        return recoverOrFail<T>('corrupt', 'The saved data file is not valid JSON.', text);
      }
    } else {
      raw = await idbLoad<T>();
    }
  } catch (error) {
    const classified = classifyStorageError(error);
    return recoverOrFail<T>(classified.reason, classified.message);
  }

  if (raw === null || raw === undefined) {
    const recovered = readRecovery<T>();
    return recovered
      ? { status: 'recovered', state: recovered.state, savedAt: recovered.savedAt }
      : { status: 'empty' };
  }
  if (!isStateShape(raw)) {
    return recoverOrFail<T>('corrupt', 'The saved data does not look like a Briklet library.', raw);
  }
  return { status: 'ok', state: raw as T };
};

/**
 * Persist the state (desktop: atomic write to the JSON file; browser:
 * IndexedDB) through the serialized latest-wins writer. The returned result is
 * the truth about durability: never report "saved" without `ok: true`.
 */
const stateWriter = new LatestWinsWriter<AppState>(async state => {
  const api = getDesktopApi();
  if (api) {
    await api.save_state(JSON.stringify(state));
  } else {
    await idbSave(state);
  }
  writeRecovery(state);
});

export const saveState = (state: AppState): Promise<SaveResult> => stateWriter.save(state);

/** The newest state confirmed durable by the backend (null before any save). */
export const getLastConfirmedState = (): AppState | null => stateWriter.getLastConfirmed();

/** Wait for queued writes to drain (tests / pre-folder-switch). */
export const whenStorageIdle = (): Promise<void> => stateWriter.whenIdle();

/** Where the data lives + how big it is — shown in Settings → Data & Storage. */
export const getStorageInfo = async (): Promise<StorageInfo> => {
  const api = getDesktopApi();
  if (api) {
    const info = await api.get_storage_info();
    return {
      kind: 'desktop',
      path: info.path,
      file: info.file,
      sizeBytes: info.size_bytes,
      canChangeFolder: true,
    };
  }
  // Browser: best-effort storage estimate (not available in every webview).
  let sizeBytes: number | undefined;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      sizeBytes = est.usage ?? undefined;
    }
  } catch {
    // ignore — the estimate is informational only
  }
  return { kind: 'browser', sizeBytes, canChangeFolder: false };
};

/**
 * Desktop only: which cloud-sync folders exist and whether the current data
 * folder lives inside one. Powers the "☁️ Syncing via Dropbox" status and the
 * one-click quick-pick buttons in Settings → Data & Storage.
 */
export const getSyncStatus = async (): Promise<SyncStatus> => {
  const api = getDesktopApi();
  if (!api?.get_sync_status) return { root: null, roots: [] };
  return api.get_sync_status();
};

/** Desktop only: point the data folder at an explicit path (no native picker). */
export const changeDataFolder = async (
  path: string,
): Promise<{ cancelled: boolean; adopted?: boolean; error?: string }> => {
  const api = getDesktopApi();
  if (!api?.change_data_folder) return { cancelled: true };
  return api.change_data_folder(path);
};

/**
 * Desktop only: prompt for a new data folder. Python migrates (copies the
 * current state file) or adopts an existing one, then persists the choice.
 * Returns { cancelled: true } when the user closes the picker.
 */
export const chooseDataFolder = async (): Promise<{ cancelled: boolean; adopted?: boolean; error?: string }> => {
  const api = getDesktopApi();
  if (!api?.choose_data_folder) return { cancelled: true };
  return api.choose_data_folder();
};

/** Desktop only: reveal the data folder (state file) in Finder. No-op elsewhere. */
export const revealInFinder = async (): Promise<void> => {
  const api = getDesktopApi();
  if (!api?.reveal_in_finder) return;
  await api.reveal_in_finder();
};
