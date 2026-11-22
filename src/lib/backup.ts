import type { AppState } from '../types';
import { CURRENT_SCHEMA_VERSION } from './migrations.ts';

export const BACKUP_STORAGE_KEY = 'briklet_last_backup_ts';

export const getLastBackupTime = (): number => {
  const raw = localStorage.getItem(BACKUP_STORAGE_KEY);
  const ts = raw ? parseInt(raw, 10) : 0;
  // Clamp: a future/clock-skewed timestamp would disable auto-backup forever
  return Number.isFinite(ts) && ts <= Date.now() ? ts : 0;
};

/**
 * Download a JSON backup. Only the durable data is written — screen filters
 * and reading positions are device-local UI state, not part of a backup, so
 * callers don't have to supply the rest of AppState.
 */
export const downloadBackup = (
  state: Pick<AppState, 'texts' | 'vocabulary' | 'languages' | 'settings' | 'gamification'>,
) => {
  const data = {
    texts: state.texts,
    vocabulary: state.vocabulary,
    languages: state.languages,
    settings: state.settings,
    gamification: state.gamification,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    version: '1.0.0',
    exportedAt: Date.now(),
  };

  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `briklet_backup_${new Date().toISOString().split('T')[0]}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  localStorage.setItem(BACKUP_STORAGE_KEY, String(Date.now()));
};
