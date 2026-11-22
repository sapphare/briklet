/**
 * Backup export.
 *
 * The payload is the user's durable data only — screen filters, theme and AI
 * keys stay device-local (an API key is never part of a backup). Reading
 * positions ARE included now: a round trip preserves every text id and its
 * content verbatim, so the saved anchors remain valid. The restore pipeline
 * drops positions for texts that are not in the incoming backup.
 */

import type { AppState } from '../types';
import { CURRENT_SCHEMA_VERSION } from './migrations.ts';

export type BackupSource = Pick<
  AppState,
  | 'texts'
  | 'vocabulary'
  | 'languages'
  | 'settings'
  | 'readingProgress'
  | 'notebooks'
  | 'notes'
  | 'studySets'
>;

export interface BackupResult {
  status: 'written' | 'cancelled' | 'error';
  /** Which platform path produced the file. */
  via?: 'download' | 'share';
  fileName?: string;
  message?: string;
}

export const BACKUP_STORAGE_KEY = 'briklet_last_backup_ts';

export const getLastBackupTime = (): number => {
  try {
    const raw = localStorage.getItem(BACKUP_STORAGE_KEY);
    const ts = raw ? parseInt(raw, 10) : 0;
    // Clamp: a future/clock-skewed timestamp would disable auto-backup forever
    return Number.isFinite(ts) && ts <= Date.now() ? ts : 0;
  } catch {
    return 0;
  }
};

/**
 * Automatic downloads only work in an ordinary browser. Desktop (the data
 * folder IS the backup) and Capacitor shells (blob downloads are unreliable in
 * WebViews) must not pretend an automatic backup happened.
 */
export const canAttemptAutoBackup = (desktop: boolean, native: boolean): boolean =>
  !desktop && !native;

/** True inside a Capacitor (Android/iOS) shell. Safe in Node/tests. */
export const isNativeShell = (): boolean => {
  try {
    const capacitor = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return typeof capacitor?.isNativePlatform === 'function' ? capacitor.isNativePlatform() : false;
  } catch {
    return false;
  }
};

const backupFileName = (): string =>
  `briklet_backup_${new Date().toISOString().split('T')[0]}.json`;

/** The exact JSON payload written to disk (pure, unit-testable). */
export const buildBackupPayload = (state: BackupSource): Record<string, unknown> => ({
  texts: state.texts,
  vocabulary: state.vocabulary,
  languages: state.languages,
  settings: state.settings,
  readingProgress: state.readingProgress,
  notebooks: state.notebooks,
  notes: state.notes,
  studySets: state.studySets,
  schemaVersion: CURRENT_SCHEMA_VERSION,
  version: '1.0.0',
  exportedAt: Date.now(),
});

export const serializeBackup = (state: BackupSource): string =>
  JSON.stringify(buildBackupPayload(state), null, 2);

const recordBackupWritten = (): void => {
  try {
    localStorage.setItem(BACKUP_STORAGE_KEY, String(Date.now()));
  } catch {
    // A blocked/full localStorage only loses the "last backup" reminder.
  }
};

/**
 * Write a backup. Resolves only after the platform path actually succeeded;
 * callers must not show "saved" for a non-`written` result.
 *
 * - Browser: Blob + download link (the browser owns the completion).
 * - Native shell: Web Share with a real File when the platform supports it
 *   (user saves to Files/Drive); otherwise an explicit, honest error — no
 *   fake "saved to Downloads" in a WebView that cannot download.
 */
export const downloadBackup = async (state: BackupSource): Promise<BackupResult> => {
  const json = serializeBackup(state);
  const fileName = backupFileName();

  try {
    if (isNativeShell()) {
      const nav = typeof navigator === 'undefined' ? undefined : navigator;
      const file = typeof File === 'undefined' ? null : new File([json], fileName, { type: 'application/json' });
      if (nav && file && typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
        await nav.share({ files: [file], title: 'Briklet backup' });
        recordBackupWritten();
        return { status: 'written', via: 'share', fileName };
      }
      return {
        status: 'error',
        message: 'This device cannot write a backup file directly. Use Settings → Data & Storage on a computer, or copy your data folder.',
      };
    }

    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
      return { status: 'error', message: 'Backup downloads are not available in this environment.' };
    }

    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    // Revoke on the next tick so the download has a chance to start.
    setTimeout(() => URL.revokeObjectURL(url), 0);
    recordBackupWritten();
    return { status: 'written', via: 'download', fileName };
  } catch (error) {
    const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
    if (name === 'AbortError') {
      return { status: 'cancelled', message: 'Backup was cancelled before it was saved.' };
    }
    const message = error instanceof Error ? error.message : 'Unknown backup error';
    return { status: 'error', message: `Could not create the backup: ${message}` };
  }
};
