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

export interface StorageInfo {
  kind: 'desktop' | 'browser';
  path?: string;       // desktop: absolute path of the data folder
  file?: string;       // desktop: state file name inside the folder
  sizeBytes?: number;  // desktop: state file size on disk; browser: best-effort estimate
  revision?: string | null; // desktop: sha256 revision of the state file bytes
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
/** Bridge save result (Batch C): success / conflict / busy / structured error. */
export type DesktopSaveResult =
  | { revision?: string | null }
  | { conflict: true; revision: string | null }
  | { busy: true; error: string }
  | { error: string };

interface DesktopApi {
  load_state: () => Promise<string | null>;
  /** Batch C bundle read (older shells may lack it — callers fall back). */
  load_state_bundle?: () => Promise<{ state: string | null; revision: string | null } | { error: string }>;
  save_state: (json: string, expected_revision?: string | null) => Promise<DesktopSaveResult | void>;
  get_storage_info: () => Promise<{ path: string; file: string; size_bytes: number; revision?: string | null }>;
  get_sync_status: () => Promise<{ root: string | null; roots: Array<{ name: string; path: string }> }>;
  change_data_folder: (path: string) => Promise<{ cancelled: boolean; adopted?: boolean; error?: string }>;
  choose_data_folder: () => Promise<{ cancelled: boolean; adopted?: boolean; error?: string }>;
  reveal_in_finder: () => Promise<void>;
  open_external: (url: string) => Promise<void>;
  /** Backup export (newer shells): native SAVE dialog + atomic write. */
  save_backup?: (filename: string, content: string) => Promise<DesktopBackupSaveResult>;
}

/** Bridge result for a desktop backup save: no paths ever cross back. */
export type DesktopBackupSaveResult =
  | { status: 'saved' }
  | { status: 'cancelled' }
  | { error: string };

const getDesktopApi = (): DesktopApi | null => {
  if (typeof window === 'undefined') return null;
  const api = (window as unknown as { pywebview?: { api?: DesktopApi } }).pywebview?.api;
  return api && typeof api.load_state === 'function' ? api : null;
};

/** True when running inside the macOS pywebview shell. */
export const isDesktop = (): boolean => getDesktopApi() !== null;

/** Load the stored state (desktop: JSON file; browser: IndexedDB), or null. */
export const loadState = async <T = AppState>(): Promise<T | null> => {
  const api = getDesktopApi();
  if (api) {
    const raw = await api.load_state();
    if (!raw) return null;
    return JSON.parse(raw) as T;
  }
  return idbLoad<T>();
};

/** Persist the state (desktop: atomic write to the JSON file; browser: IndexedDB). */
export const saveState = async (state: AppState): Promise<void> => {
  const api = getDesktopApi();
  if (api) {
    await api.save_state(JSON.stringify(state));
    return;
  }
  await idbSave(state);
};

export interface StateBundle<T> {
  state: T | null;
  revision: string | null;
  error?: string;
}

/**
 * Load state together with the on-disk revision (Batch C live sync).
 * Desktop uses `load_state_bundle` when the shell provides it (state +
 * sha256 revision of the exact bytes read) and falls back to legacy
 * `load_state` with a null revision. A JSON parse failure or a bridge
 * error surfaces as a structured `error` (never a throw, never partial
 * state) so callers can refuse to clobber the disk. Browser returns the
 * IndexedDB state with a null revision.
 */
export const loadStateBundle = async <T = AppState>(): Promise<StateBundle<T>> => {
  const api = getDesktopApi();
  if (api) {
    try {
      if (typeof api.load_state_bundle === 'function') {
        const bundle = await api.load_state_bundle();
        if ('error' in bundle && typeof bundle.error === 'string') {
          return { state: null, revision: null, error: bundle.error };
        }
        const raw = (bundle as { state: string | null }).state;
        if (!raw) return { state: null, revision: null };
        try {
          return { state: JSON.parse(raw) as T, revision: (bundle as { revision?: string | null }).revision ?? null };
        } catch {
          return { state: null, revision: null, error: 'STATE_UNREADABLE' };
        }
      }
      const raw = await api.load_state();
      if (!raw) return { state: null, revision: null };
      try {
        return { state: JSON.parse(raw) as T, revision: null };
      } catch {
        return { state: null, revision: null, error: 'STATE_UNREADABLE' };
      }
    } catch {
      return { state: null, revision: null, error: 'STATE_UNREADABLE' };
    }
  }
  return { state: await idbLoad<T>(), revision: null };
};

export type CheckedSaveResult =
  | { ok: true; revision: string | null }
  | { ok: false; conflict: true; revision: string | null }
  | { ok: false; busy: true; error: string }
  | { ok: false; error: string };

/**
 * Revision-checked save (Batch C): desktop passes the expected on-disk
 * revision so a concurrent external write is reported as a conflict
 * instead of being overwritten; a legacy bridge that returns nothing is
 * treated as an unconditional success with a null revision. Browser
 * reduces to the plain IndexedDB save its caller already uses.
 */
export const saveStateChecked = async (
  state: AppState,
  expectedRevision: string | null,
): Promise<CheckedSaveResult> => {
  const api = getDesktopApi();
  if (api) {
    if (typeof api.save_state !== 'function') {
      return { ok: false, error: 'STATE_UNREADABLE' };
    }
    let result: DesktopSaveResult | void;
    try {
      result = await api.save_state(JSON.stringify(state), expectedRevision);
    } catch {
      return { ok: false, error: 'STATE_UNREADABLE' };
    }
    if (result === undefined || result === null) {
      return { ok: true, revision: null };
    }
    if ('busy' in result && result.busy) return { ok: false, busy: true, error: result.error || 'STATE_BUSY' };
    if ('conflict' in result && result.conflict) return { ok: false, conflict: true, revision: result.revision ?? null };
    if ('error' in result && typeof result.error === 'string') return { ok: false, error: result.error };
    return { ok: true, revision: ('revision' in result ? result.revision ?? null : null) };
  }
  await idbSave(state);
  return { ok: true, revision: null };
};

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
      revision: info.revision ?? null,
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

/**
 * Desktop backup export through the native SAVE dialog (macos/app.py
 * `Api.save_backup`): pywebview's WKWebView silently ignores
 * `<a download>`, so the browser download route would fake success.
 * Returns null when there is no desktop bridge method to call (older
 * shells) so the caller can decide; bridge failures surface as a
 * generic path-free error, never a throw with local details.
 */
export const saveDesktopBackup = async (
  filename: string,
  content: string,
): Promise<DesktopBackupSaveResult | null> => {
  const api = getDesktopApi();
  if (!api?.save_backup) return null;
  try {
    const result = await api.save_backup(filename, content);
    if (result && typeof result === 'object' && 'status' in result) {
      if (result.status === 'saved') return { status: 'saved' };
      if (result.status === 'cancelled') return { status: 'cancelled' };
    }
    return { error: 'BACKUP_WRITE_FAILED' };
  } catch {
    return { error: 'BACKUP_WRITE_FAILED' };
  }
};

/** Desktop only: reveal the data folder (state file) in Finder. No-op elsewhere. */
export const revealInFinder = async (): Promise<void> => {
  const api = getDesktopApi();
  if (!api?.reveal_in_finder) return;
  await api.reveal_in_finder();
};

/**
 * Open an external URL (dictionary links).
 *
 * Desktop routes through the native bridge: WKWebView's JS `window.open()`
 * never reaches pywebview's external-link handler (it only catches real
 * `<a target="_blank">` activations), so `window.open` silently did nothing
 * in the macOS app. Everywhere else it falls back to a normal new tab.
 */
export const openExternalUrl = (url: string): void => {
  if (!url) return;
  const api = getDesktopApi();
  if (api?.open_external) {
    void api.open_external(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
};
