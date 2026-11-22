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

import { AppState } from '../types';
import { loadState as idbLoad, saveState as idbSave } from './db';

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
  open_external: (url: string) => Promise<void>;
}

const getDesktopApi = (): DesktopApi | null => {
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
