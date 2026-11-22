/**
 * Backup restore pipeline: parse → validate → migrate → repair relationships →
 * preview.
 *
 * Restoring replaces the whole library, so this module is deliberately strict
 * and side-effect free: it never touches app state. The caller shows the
 * preview to the user and only commits `state` after an explicit confirmation
 * (and takes a pre-restore snapshot first).
 *
 * - Malformed JSON / wrong shapes are rejected before anything is migrated.
 * - A backup from a NEWER schema version is rejected (never downgraded or
 *   stamped with this build's version).
 * - Older supported backups go through the same `migrateState` chain as saved
 *   state, so future migrations cannot be bypassed by importing a file.
 * - A MISSING notebook/note/study-set collection means "this backup predates
 *   them" and the device's current collections are kept. An explicitly EMPTY
 *   collection means "the author had none" and replaces it. The preview names
 *   which of the two happened.
 * - Relationships are repaired with the documented rules in
 *   `src/lib/notebooks.ts`; unresolved references are dropped and counted,
 *   never silently merged or fabricated.
 */

import type { AppState, ViewPreferences } from '../types';
import { CURRENT_SCHEMA_VERSION, migrateState } from './migrations.ts';
import { emptyCollections, repairCollections, type NotebookCollections } from './notebooks.ts';

/** Pre-read guard: refuse absurd files before FileReader runs. */
export const MAX_BACKUP_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

export const checkBackupFileSize = (
  size: number,
): { ok: true; size: number } | { ok: false; size: number; max: number } =>
  size <= MAX_BACKUP_FILE_SIZE ? { ok: true, size } : { ok: false, size, max: MAX_BACKUP_FILE_SIZE };

export interface RestoreCounts {
  texts: number;
  words: number;
  languages: number;
  notebooks: number;
  notes: number;
  studySets: number;
  readingPositions: number;
}

export type RestoreRejection =
  | { ok: false; reason: 'malformed' }
  | { ok: false; reason: 'invalid' }
  | { ok: false; reason: 'future'; version: number };

export type ParsedBackup =
  | {
      ok: true;
      state: AppState;
      /** What the restored library will contain, for the confirmation dialog. */
      counts: RestoreCounts;
      /** Schema version as written in the file (1 when absent). */
      fromVersion: number;
      /** True when the migration chain had to upgrade the file. */
      migrated: boolean;
      /** Collections absent from the file whose device-local data is kept. */
      preservedCollections: Array<'notebooks' | 'notes' | 'studySets'>;
      /** References dropped by the relationship repair (documented rules). */
      dropped: { notes: number; studySetLinks: number };
    }
  | RestoreRejection;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

const isText = (value: unknown): boolean => {
  if (!isPlainObject(value)) return false;
  if (!isString(value.id) || !value.id) return false;
  if (!isString(value.title) || !isString(value.content) || !isString(value.language)) return false;
  if (value.chapters !== undefined) {
    if (!Array.isArray(value.chapters)) return false;
    const validChapter = (c: unknown) =>
      isPlainObject(c) && isString(c.id) && isString(c.title) && isString(c.html);
    if (!value.chapters.every(validChapter)) return false;
  }
  return true;
};

const isLanguage = (value: unknown): boolean =>
  isPlainObject(value) && isString(value.id) && !!value.id && isString(value.name);

const isVocabulary = (value: unknown): boolean => {
  if (!isPlainObject(value)) return false;
  return Object.values(value).every(entry =>
    isPlainObject(entry) &&
    isString(entry.word) &&
    isString(entry.language) &&
    isString(entry.status),
  );
};

/** A collection is a record keyed by id; arrays are a common corrupt export. */
const isCollectionRecord = (value: unknown): boolean => isPlainObject(value);

const isValidProgress = (value: unknown, chapters: unknown): boolean => {
  if (!isPlainObject(value)) return false;
  const chapterCount = Array.isArray(chapters) ? chapters.length : 0;
  if (!Number.isInteger(value.chapterIndex)) return false;
  const chapterIndex = value.chapterIndex as number;
  if (chapterIndex < -1) return false;
  if (chapterIndex >= 0 && chapterIndex >= chapterCount) return false;
  if (typeof value.scrollTop !== 'number' || !Number.isFinite(value.scrollTop) || value.scrollTop < 0) return false;
  if (typeof value.updatedAt !== 'number' || !Number.isFinite(value.updatedAt) || value.updatedAt < 0) return false;
  if (value.pageIndex !== undefined && (!Number.isInteger(value.pageIndex) || (value.pageIndex as number) < 0)) return false;
  if (value.anchor !== undefined && (!Number.isInteger(value.anchor) || (value.anchor as number) < 0)) return false;
  return true;
};

export const countsOf = (
  state: Pick<AppState, 'texts' | 'vocabulary' | 'languages' | 'notebooks' | 'notes' | 'studySets' | 'readingProgress'>,
): RestoreCounts => ({
  texts: state.texts.length,
  words: Object.keys(state.vocabulary).length,
  languages: state.languages.length,
  notebooks: Object.keys(state.notebooks).length,
  notes: Object.keys(state.notes).length,
  studySets: Object.keys(state.studySets).length,
  readingPositions: Object.keys(state.readingProgress).length,
});

/**
 * Parse and validate a backup file.
 *
 * `preferences` are device-local and are kept. `currentCollections` supply the
 * device's existing notebooks/notes/study sets for the "field missing from an
 * older backup" case; pass them so an older file cannot erase that data.
 */
export const parseBackupFile = (
  raw: string,
  preferences: ViewPreferences,
  currentCollections?: Partial<NotebookCollections>,
): ParsedBackup => {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'malformed' };
  }

  if (!isPlainObject(data)) return { ok: false, reason: 'invalid' };

  // Check the version BEFORE the shape: a newer build may add/change fields,
  // and the honest answer there is "update the app", not "corrupt file".
  const rawVersion = data.schemaVersion;
  if (rawVersion !== undefined && (typeof rawVersion !== 'number' || !Number.isFinite(rawVersion))) {
    return { ok: false, reason: 'invalid' };
  }
  const fromVersion = rawVersion === undefined ? 1 : Math.floor(rawVersion);
  if (fromVersion > CURRENT_SCHEMA_VERSION) {
    return { ok: false, reason: 'future', version: fromVersion };
  }

  if (!Array.isArray(data.texts) || !data.texts.every(isText)) {
    return { ok: false, reason: 'invalid' };
  }
  if (!isVocabulary(data.vocabulary)) return { ok: false, reason: 'invalid' };
  if (!Array.isArray(data.languages) || !data.languages.every(isLanguage)) {
    return { ok: false, reason: 'invalid' };
  }
  if (!isPlainObject(data.settings)) return { ok: false, reason: 'invalid' };

  // Distinguish "older backup without this collection" from "explicitly empty".
  const present = {
    notebooks: 'notebooks' in data,
    notes: 'notes' in data,
    studySets: 'studySets' in data,
  };
  for (const key of ['notebooks', 'notes', 'studySets'] as const) {
    if (present[key] && !isCollectionRecord(data[key])) return { ok: false, reason: 'invalid' };
  }

  if (data.readingProgress !== undefined && !isPlainObject(data.readingProgress)) {
    return { ok: false, reason: 'invalid' };
  }

  const migrated = migrateState(data);
  if (!migrated) return { ok: false, reason: 'invalid' };

  const preservedCollections: Array<'notebooks' | 'notes' | 'studySets'> = [];
  const rawCollections: Record<string, unknown> = {};
  for (const key of ['notebooks', 'notes', 'studySets'] as const) {
    if (present[key]) {
      rawCollections[key] = data[key];
    } else if (currentCollections) {
      rawCollections[key] = currentCollections[key];
      preservedCollections.push(key);
    }
  }

  const { collections, repaired } = repairCollections(
    Object.keys(rawCollections).length > 0
      ? (rawCollections as Partial<NotebookCollections>)
      : emptyCollections(),
  );

  const textsById = new Map(
    (data.texts as Array<{ id: string; chapters?: unknown[] }>).map(text => [text.id, text]),
  );
  const readingProgress: AppState['readingProgress'] = {};
  if (isPlainObject(data.readingProgress)) {
    for (const [textId, value] of Object.entries(data.readingProgress)) {
      const text = textsById.get(textId);
      if (text && isValidProgress(value, text.chapters)) {
        readingProgress[textId] = value as AppState['readingProgress'][string];
      }
    }
  }

  const state: AppState = {
    ...migrated,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    // Screen filters are device-local; reading positions are restored only for
    // texts that exist in this backup and have a valid shape.
    preferences,
    readingProgress,
    ...collections,
  };

  return {
    ok: true,
    state,
    counts: countsOf(state),
    fromVersion,
    migrated: fromVersion < CURRENT_SCHEMA_VERSION,
    preservedCollections,
    dropped: repaired,
  };
};
