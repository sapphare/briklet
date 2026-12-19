import type { Plugin } from '@capacitor/core';
import { registerPlugin } from '@capacitor/core';
import type { AppSettings, AppState, GamificationState, ReadingProgress, StreakAction, TextContent, WordAnnotation, XpEvent } from '../types';
import { createDefaultGamification } from './gamification.ts';
import { CURRENT_SCHEMA_VERSION, normalizeAiSettings } from './migrations.ts';
import { isNativeAndroid } from './platform.ts';
import { detectParentCycle } from './vocab.ts';
import { foldForLookup } from './fold.ts';
import { isDesktop, saveDesktopBackup } from './storage.ts';
import type { DesktopBackupSaveResult } from './storage.ts';

export const BACKUP_STORAGE_KEY = 'briklet_last_backup_ts';

export type BackupState = Pick<
  AppState,
  'texts' | 'vocabulary' | 'languages' | 'settings' | 'gamification'
> & {
  /** Portable reading positions (Batch C). Optional so legacy callers keep
      compiling; exports fall back to {} and imports of older backups
      without the field restore {} cleanly. */
  readingProgress?: AppState['readingProgress'];
};

export type BackupExportOutcome = 'shared' | 'cancelled' | 'downloaded';

export interface BackupExportResult {
  outcome: BackupExportOutcome;
  filename: string;
}

export interface BackupShareOptions {
  filename: string;
  content: string;
  title?: string;
}

/** Native bridge contract implemented by BackupSharePlugin.java on Android. */
export type BackupNativeShare = (
  options: BackupShareOptions,
) => Promise<{ status: 'shared' | 'cancelled' }>;

/** Desktop SAVE-dialog contract (macos/app.py `Api.save_backup`). */
export type BackupDesktopSave = (
  filename: string,
  content: string,
) => Promise<DesktopBackupSaveResult | null>;

export interface ExportBackupOptions {
  /** Export timestamp used for the filename and the payload exportedAt. */
  now?: Date;
  /** Share-sheet title. Callers pass a localized settings label. */
  title?: string;
  /** Explicit native-share override (tests); defaults to the Android plugin. */
  nativeShare?: BackupNativeShare;
  /** Explicit desktop-save override (tests); defaults to the pywebview bridge. */
  desktopSave?: BackupDesktopSave;
}

interface NativeBackupShare extends Plugin {
  shareBackup(options: BackupShareOptions): Promise<{ status: 'shared' | 'cancelled' }>;
}

const backupShareNative = registerPlugin<NativeBackupShare>('BackupSharePlugin');

export const getLastBackupTime = (): number => {
  const raw = localStorage.getItem(BACKUP_STORAGE_KEY);
  const ts = raw ? parseInt(raw, 10) : 0;
  // Clamp: a future/clock-skewed timestamp would disable auto-backup forever
  return Number.isFinite(ts) && ts <= Date.now() ? ts : 0;
};

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** Descriptive local-time export name: briklet_backup_YYYY-MM-DD_HH-MM-SS.json. */
export const backupFilename = (date: Date = new Date()): string =>
  `briklet_backup_${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
  + `_${pad2(date.getHours())}-${pad2(date.getMinutes())}-${pad2(date.getSeconds())}.json`;

/**
 * The durable backup payload. Screen filters are device-local UI state, not
 * part of a backup, so callers don't have to supply the rest of AppState.
 * Reading positions ARE portable (Batch C): they ride along and are
 * sanitized against the imported texts on restore (sanitizeImportedReadingProgress).
 */
const buildBackupPayload = (state: BackupState, exportedAt: number) => ({
  texts: state.texts,
  vocabulary: state.vocabulary,
  languages: state.languages,
  settings: state.settings,
  gamification: state.gamification,
  readingProgress: state.readingProgress ?? {},
  schemaVersion: CURRENT_SCHEMA_VERSION,
  version: '1.0.0',
  exportedAt,
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(v => typeof v === 'string');

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const MAX_DATE_MS = 8_640_000_000_000_000;

const validDateMs = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_DATE_MS
    ? value
    : undefined;

const READING_STATUSES = ['not-started', 'in-progress', 'completed'] as const;

/** Text ids that must never become keys of the sanitized progress map:
    writing `__proto__` into an object invokes the prototype setter, and
    `constructor`/`prototype` are the rest of the prototype-chain surface
    downstream merges (e.g. `mergedProgress[id] = entry`) would touch. */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** True when `value` has an own forbidden key (covers JSON-parsed `__proto__`
    own data properties that ordinary property reads would not see). */
const hasForbiddenOwnKey = (value: object): boolean =>
  Object.getOwnPropertyNames(value).some((key) => FORBIDDEN_KEYS.has(key));

/**
 * Sanitize a backup's readingProgress against the texts being imported
 * (Batch C portable progress): orphan text ids are dropped, chapterIndex
 * is forced to -1 for flat texts and clamped for chaptered ones,
 * progressPercent is clamped to 0..100, and non-finite fields fall back
 * to safe defaults. Missing/invalid input returns {} so older backups
 * without readingProgress import cleanly. The result map is built with a
 * null prototype (and prototype-chain text ids are skipped outright) so
 * untrusted keys can neither mutate a prototype in memory nor downstream.
 */
export const sanitizeImportedReadingProgress = (
  raw: unknown,
  texts: TextContent[],
): AppState['readingProgress'] => {
  if (!isPlainObject(raw)) return Object.create(null) as AppState['readingProgress'];
  const textsById = new Map<string, TextContent>();
  for (const text of Array.isArray(texts) ? texts : []) {
    if (text && typeof text.id === 'string') textsById.set(text.id, text);
  }
  const sanitized = Object.create(null) as AppState['readingProgress'];
  for (const [textId, entry] of Object.entries(raw)) {
    if (FORBIDDEN_KEYS.has(textId)) continue;
    const text = textsById.get(textId);
    if (!text || !isPlainObject(entry)) continue;
    const chapters = Array.isArray(text.chapters) ? text.chapters : [];
    let chapterIndex: number;
    if (chapters.length === 0) {
      chapterIndex = -1;
    } else {
      const rawChapter = finiteNumber(entry.chapterIndex);
      chapterIndex = rawChapter === undefined
        ? 0
        : Math.min(Math.max(-1, Math.trunc(rawChapter)), chapters.length - 1);
    }
    const scrollTop = finiteNumber(entry.scrollTop);
    const result: ReadingProgress = {
      chapterIndex,
      scrollTop: scrollTop !== undefined && scrollTop > 0 ? scrollTop : 0,
      updatedAt: finiteNumber(entry.updatedAt) ?? Date.now(),
    };
    const pageIndex = finiteNumber(entry.pageIndex);
    if (pageIndex !== undefined && pageIndex >= 0) result.pageIndex = pageIndex;
    const anchor = finiteNumber(entry.anchor);
    if (anchor !== undefined && anchor >= 0) result.anchor = anchor;
    const furthestAnchor = finiteNumber(entry.furthestAnchor);
    if (furthestAnchor !== undefined && furthestAnchor >= 0) result.furthestAnchor = furthestAnchor;
    const progressPercent = finiteNumber(entry.progressPercent);
    if (progressPercent !== undefined) {
      result.progressPercent = Math.min(100, Math.max(0, progressPercent));
    }
    if (typeof entry.status === 'string'
      && (READING_STATUSES as readonly string[]).includes(entry.status)) {
      result.status = entry.status as ReadingProgress['status'];
    }
    const completedAt = finiteNumber(entry.completedAt);
    if (completedAt !== undefined && completedAt >= 0) result.completedAt = completedAt;
    sanitized[textId] = result;
  }
  return sanitized;
};

/**
 * PRIV-03 consent guard for backup import: normalize the imported AI
 * settings, then never let an import flip AI on when it is currently off
 * on this device. When AI is already on locally, the backup's normalized
 * `enabled` choice is preserved.
 */
export const applyImportAiConsent = (
  importedSettings: AppSettings,
  currentAiEnabled: boolean,
): AppSettings => {
  const normalizedAi = normalizeAiSettings(importedSettings.ai, importedSettings.homeLanguage);
  return {
    ...importedSettings,
    ai: {
      ...normalizedAi,
      enabled: currentAiEnabled ? Boolean(normalizedAi.enabled) : false,
    },
  };
};

/**
 * F-6 desktop persistence gate: a debounced/pagehide flush must never enqueue
 * a stale pre-import snapshot while an explicit import/reset durable write is
 * in flight. Kept pure so scripts/test-external-sync.mjs can prove the
 * ordering behavior alongside the AppContext wiring.
 */
export const shouldSkipDesktopFlush = (desktop: boolean, durableInFlight: boolean): boolean =>
  desktop && durableInFlight;

const XP_EVENT_SOURCES = new Set<XpEvent['source']>([
  'review',
  'reading',
  'annotate',
  'add_word',
  'streak_bonus',
  'achievement',
]);

const isValidXpEvent = (e: unknown): e is XpEvent =>
  isPlainObject(e)
  && validDateMs(e.timestamp) !== undefined
  && finiteNumber(e.amount) !== undefined
  && typeof e.source === 'string'
  && XP_EVENT_SOURCES.has(e.source as XpEvent['source'])
  && typeof e.description === 'string';

const isValidGamificationInput = (g: unknown): boolean => {
  if (!isPlainObject(g)) return false;
  if (g.streak !== undefined) {
    if (!isPlainObject(g.streak)) return false;
    if (g.streak.history !== undefined && !isStringArray(g.streak.history)) return false;
    if (g.streak.lastActiveDate !== undefined && typeof g.streak.lastActiveDate !== 'string') return false;
    if (g.streak.current !== undefined && finiteNumber(g.streak.current) === undefined) return false;
    if (g.streak.longest !== undefined && finiteNumber(g.streak.longest) === undefined) return false;
    if (g.streak.freezeAvailable !== undefined && typeof g.streak.freezeAvailable !== 'boolean') return false;
  }
  if (g.xp !== undefined) {
    if (!isPlainObject(g.xp)) return false;
    if (g.xp.history !== undefined && (!Array.isArray(g.xp.history) || !g.xp.history.every(isValidXpEvent))) return false;
    if (g.xp.total !== undefined && finiteNumber(g.xp.total) === undefined) return false;
    if (g.xp.level !== undefined && finiteNumber(g.xp.level) === undefined) return false;
    if (g.xp.currentLevelXp !== undefined && finiteNumber(g.xp.currentLevelXp) === undefined) return false;
    if (g.xp.nextLevelXp !== undefined && finiteNumber(g.xp.nextLevelXp) === undefined) return false;
  }
  if (g.achievements !== undefined) {
    if (!isPlainObject(g.achievements)) return false;
    if (g.achievements.unlocked !== undefined && !isStringArray(g.achievements.unlocked)) return false;
    if (g.achievements.progress !== undefined && (
      !isPlainObject(g.achievements.progress)
      || !Object.entries(g.achievements.progress).every(([k, v]) => !FORBIDDEN_KEYS.has(k) && finiteNumber(v) !== undefined)
    )) return false;
  }
  if (g.goals !== undefined) {
    if (!isPlainObject(g.goals)) return false;
    if (g.goals.daily !== undefined) {
      if (!isPlainObject(g.goals.daily)) return false;
      if (g.goals.daily.type !== undefined && typeof g.goals.daily.type !== 'string') return false;
      if (g.goals.daily.date !== undefined && typeof g.goals.daily.date !== 'string') return false;
      if (g.goals.daily.target !== undefined && finiteNumber(g.goals.daily.target) === undefined) return false;
      if (g.goals.daily.current !== undefined && finiteNumber(g.goals.daily.current) === undefined) return false;
      if (g.goals.daily.completed !== undefined && typeof g.goals.daily.completed !== 'boolean') return false;
    }
    if (g.goals.weekly !== undefined) {
      if (!isPlainObject(g.goals.weekly)) return false;
      if (g.goals.weekly.type !== undefined && typeof g.goals.weekly.type !== 'string') return false;
      if (g.goals.weekly.weekStart !== undefined && typeof g.goals.weekly.weekStart !== 'string') return false;
      if (g.goals.weekly.target !== undefined && finiteNumber(g.goals.weekly.target) === undefined) return false;
      if (g.goals.weekly.current !== undefined && finiteNumber(g.goals.weekly.current) === undefined) return false;
      if (g.goals.weekly.completed !== undefined && typeof g.goals.weekly.completed !== 'boolean') return false;
    }
  }
  if (g.settings !== undefined) {
    if (!isPlainObject(g.settings)) return false;
    if (g.settings.enabled !== undefined && typeof g.settings.enabled !== 'boolean') return false;
    if (g.settings.streakFreeze !== undefined && typeof g.settings.streakFreeze !== 'boolean') return false;
    if (g.settings.notifications !== undefined && typeof g.settings.notifications !== 'boolean') return false;
    if (g.settings.streakActions !== undefined && !isStringArray(g.settings.streakActions)) return false;
    if (g.settings.dailyGoal !== undefined) {
      if (!isPlainObject(g.settings.dailyGoal)) return false;
      if (g.settings.dailyGoal.type !== undefined && typeof g.settings.dailyGoal.type !== 'string') return false;
      if (g.settings.dailyGoal.target !== undefined && finiteNumber(g.settings.dailyGoal.target) === undefined) return false;
    }
    if (g.settings.weeklyGoal !== undefined) {
      if (!isPlainObject(g.settings.weeklyGoal)) return false;
      if (g.settings.weeklyGoal.type !== undefined && typeof g.settings.weeklyGoal.type !== 'string') return false;
      if (g.settings.weeklyGoal.target !== undefined && finiteNumber(g.settings.weeklyGoal.target) === undefined) return false;
    }
  }
  return true;
};

const REVIEW_POLICIES = new Set(['parents-only', 'forms-only', 'both']);

const isValidEncounteredForm = (f: unknown): boolean =>
  isPlainObject(f)
  && typeof f.form === 'string' && f.form.length > 0 && f.form.length <= 100
  && (f.sourceTextId === undefined || typeof f.sourceTextId === 'string')
  && (f.context === undefined || (typeof f.context === 'string' && f.context.length <= 300))
  && validDateMs(f.addedAt) !== undefined;

const isValidVocabEntry = (w: unknown): boolean => {
  if (!isPlainObject(w)) return false;
  if (typeof w.word !== 'string' || w.word.length === 0) return false;
  if (typeof w.language !== 'string' || w.language.length === 0) return false;
  if (typeof w.translation !== 'string') return false;
  if (!isStringArray(w.tags)) return false;
  if (typeof w.status !== 'string' || w.status.length === 0) return false;
  if (w.id !== undefined && (typeof w.id !== 'string' || w.id.length === 0)) return false;
  for (const field of ['parentWord', 'definition', 'imageUrl', 'usageContext', 'sourceTextId'] as const) {
    if (w[field] !== undefined && typeof w[field] !== 'string') return false;
  }
  if (w.parentId !== undefined && (typeof w.parentId !== 'string' || w.parentId.length === 0)) return false;
  if (w.forms !== undefined && (!Array.isArray(w.forms) || w.forms.length > 20 || !w.forms.every(isValidEncounteredForm))) return false;
  for (const field of ['createdAt', 'updatedAt', 'dueAt', 'lastReviewedAt'] as const) {
    if (w[field] !== undefined && validDateMs(w[field]) === undefined) return false;
  }
  for (const field of ['repetitions', 'interval', 'easeFactor'] as const) {
    if (w[field] !== undefined && finiteNumber(w[field]) === undefined) return false;
  }
  return true;
};

/**
 * Schema gate for backup import (P2-2 / R-P2-1 / R2-P2-1): malformed backups —
 * including nested malformed text, chapter, language, vocabulary,
 * settings, or gamification values (such as xp.history entries or out-of-range
 * Date timestamps) — must be rejected as invalid files BEFORE `importState`
 * runs so normalization/render throws never misreport as save failures or
 * persist an unrenderable screen crash. Pure and React-free so unit tests
 * pin the exact matrix SettingsView relies on.
 */
export const isValidBackupState = (data: unknown): data is AppState => {
  if (!isPlainObject(data)) return false;
  const d = data;
  if (!Array.isArray(d.texts) || !d.texts.every(t =>
    isPlainObject(t)
    && typeof t.id === 'string' && t.id.length > 0
    && typeof t.title === 'string'
    && typeof t.content === 'string'
    && typeof t.language === 'string' && t.language.length > 0
    && (t.author === undefined || typeof t.author === 'string')
    && (t.createdAt === undefined || validDateMs(t.createdAt) !== undefined)
    && (t.updatedAt === undefined || validDateMs(t.updatedAt) !== undefined)
    && (t.chapters === undefined
      || (Array.isArray(t.chapters)
        && t.chapters.every(c =>
          isPlainObject(c)
          && typeof c.id === 'string' && c.id.length > 0
          && typeof c.title === 'string'
          && typeof c.html === 'string'))),
  )) return false;
  if (!Array.isArray(d.languages) || !d.languages.every(l =>
    isPlainObject(l)
    && typeof l.id === 'string' && l.id.length > 0
    && typeof l.name === 'string' && l.name.length > 0
    && (l.dictionaryUrlTemplate === undefined || typeof l.dictionaryUrlTemplate === 'string'),
  )) return false;
  if (!isPlainObject(d.vocabulary)) return false;
  if (!Object.entries(d.vocabulary).every(([key, w]) => !FORBIDDEN_KEYS.has(key) && isValidVocabEntry(w))) {
    return false;
  }
  if (!isPlainObject(d.settings)) return false;
  // F-2 (A-G13/C-G09): reject own FORBIDDEN_KEYS on settings and its nested
  // plain objects before any normalization can copy them.
  if (hasForbiddenOwnKey(d.settings)) return false;
  if (d.settings.ankiExportFields !== undefined && (
    !isPlainObject(d.settings.ankiExportFields)
    || hasForbiddenOwnKey(d.settings.ankiExportFields)
  )) return false;
  if (d.settings.atmosphere !== undefined && (
    !isPlainObject(d.settings.atmosphere)
    || hasForbiddenOwnKey(d.settings.atmosphere)
  )) return false;
  if (d.settings.ai !== undefined && !(
    isPlainObject(d.settings.ai)
    && !hasForbiddenOwnKey(d.settings.ai)
    && (d.settings.ai.openRouterModel === undefined || typeof d.settings.ai.openRouterModel === 'string')
    && (d.settings.ai.anthropicModel === undefined || typeof d.settings.ai.anthropicModel === 'string')
    && (d.settings.ai.translationTarget === undefined || typeof d.settings.ai.translationTarget === 'string')
  )) return false;
  if (d.settings.homeLanguage !== undefined && typeof d.settings.homeLanguage !== 'string') return false;
  if (d.settings.uiLocale !== undefined && typeof d.settings.uiLocale !== 'string') return false;
  // v11 review policies: legacy hideParentWords (boolean) stays importable and
  // is mapped at normalize time; a present policy map must be a plain object
  // of known policies on non-forbidden language ids.
  if (d.settings.hideParentWords !== undefined && typeof d.settings.hideParentWords !== 'boolean') return false;
  if (d.settings.reviewPolicyByLanguage !== undefined && !(
    isPlainObject(d.settings.reviewPolicyByLanguage)
    && !hasForbiddenOwnKey(d.settings.reviewPolicyByLanguage)
    && Object.entries(d.settings.reviewPolicyByLanguage).every(([language, policy]) =>
      language.length > 0
      && !FORBIDDEN_KEYS.has(language)
      && typeof policy === 'string'
      && REVIEW_POLICIES.has(policy))
  )) return false;
  if (!(d.gamification === undefined || d.gamification === null || isValidGamificationInput(d.gamification))) {
    return false;
  }
  // v11 parent links: a present parentId must resolve to a same-language
  // entry (cross-language or dangling links are rejected), self-links are
  // rejected, and the resolved parent graph must be cycle-free at any depth.
  // Legacy parentWord-only links resolve same-language by construction;
  // dangling legacy labels stay importable (treated as standalone).
  const vocabulary = d.vocabulary as Record<string, WordAnnotation>;
  const byIdLanguage = new Map<string, WordAnnotation>();
  for (const entry of Object.values(vocabulary)) {
    if (entry && typeof entry.id === 'string' && entry.id && typeof entry.language === 'string') {
      const mapKey = `${entry.id}\u0000${entry.language}`;
      if (!byIdLanguage.has(mapKey)) byIdLanguage.set(mapKey, entry);
    }
  }
  for (const entry of Object.values(vocabulary)) {
    if (!entry || entry.parentId === undefined) continue;
    const parent = byIdLanguage.get(`${entry.parentId}\u0000${entry.language}`);
    if (!parent || parent === entry) return false;
  }
  if (detectParentCycle(vocabulary)) return false;
  return true;
};

/** Fill missing timestamps on valid legacy backup texts without mutating valid entries. */
export const sanitizeImportedTexts = (texts: TextContent[]): TextContent[] => {
  const now = Date.now();
  return texts.map((text) => {
    const hasCreated = validDateMs(text.createdAt) !== undefined;
    const hasUpdated = validDateMs(text.updatedAt) !== undefined;
    if (hasCreated && hasUpdated) return text;
    return {
      ...text,
      createdAt: hasCreated ? text.createdAt : now,
      updatedAt: hasUpdated ? text.updatedAt : now,
    };
  });
};

/** Normalize validated vocabulary into a null-prototype map, filling optional legacy metadata. */
export const sanitizeImportedVocabulary = (
  raw: AppState['vocabulary'],
): AppState['vocabulary'] => {
  const now = Date.now();
  const sanitized = Object.create(null) as AppState['vocabulary'];
  if (!isPlainObject(raw)) return sanitized;
  for (const [key, entry] of Object.entries(raw)) {
    if (FORBIDDEN_KEYS.has(key) || !isPlainObject(entry)) continue;
    const w = entry as Partial<WordAnnotation>;
    const hasId = typeof w.id === 'string' && w.id.length > 0;
    const hasCreated = validDateMs(w.createdAt) !== undefined;
    const hasUpdated = validDateMs(w.updatedAt) !== undefined;
    const language = typeof w.language === 'string' ? w.language : '';
    // v11 fields: preserve a well-formed parentId; rebuild forms deduped by
    // folded surface (cap 20, form ≤100, context ≤300), dropping malformed
    // items instead of failing an otherwise-valid legacy import.
    const parentId = typeof w.parentId === 'string' && w.parentId.length > 0 ? w.parentId : undefined;
    let forms: WordAnnotation['forms'];
    if (Array.isArray(w.forms)) {
      const seen = new Set<string>();
      const cleaned: NonNullable<WordAnnotation['forms']> = [];
      for (const candidate of w.forms) {
        if (cleaned.length >= 20 || !isPlainObject(candidate) || typeof candidate.form !== 'string') continue;
        const form = candidate.form.trim().slice(0, 100);
        if (!form) continue;
        const folded = foldForLookup(form, language);
        if (seen.has(folded)) continue;
        seen.add(folded);
        cleaned.push({
          form,
          ...(typeof candidate.sourceTextId === 'string' && candidate.sourceTextId.length > 0
            ? { sourceTextId: candidate.sourceTextId }
            : {}),
          ...(typeof candidate.context === 'string' && candidate.context.length > 0
            ? { context: candidate.context.slice(0, 300) }
            : {}),
          addedAt: validDateMs(candidate.addedAt) ?? now,
        });
      }
      forms = cleaned.length > 0 ? cleaned : undefined;
    }
    sanitized[key] = {
      ...(w as WordAnnotation),
      id: hasId ? w.id! : key,
      ...(parentId !== undefined ? { parentId } : {}),
      ...(forms !== undefined ? { forms } : {}),
      createdAt: hasCreated ? w.createdAt! : now,
      updatedAt: hasUpdated ? w.updatedAt! : now,
    };
    if (parentId === undefined && 'parentId' in sanitized[key]) delete sanitized[key].parentId;
    if (forms === undefined && 'forms' in sanitized[key]) delete sanitized[key].forms;
  }
  return sanitized;
};

/** Deep-merge validated gamification onto defaults so partial backup sub-objects stay renderable. */
export const sanitizeImportedGamification = (raw: unknown): GamificationState => {
  const defaults = createDefaultGamification();
  if (!isPlainObject(raw)) return defaults;
  const g = raw as Partial<GamificationState>;
  const streak = isPlainObject(g.streak) ? (g.streak as Partial<GamificationState['streak']>) : undefined;
  const xp = isPlainObject(g.xp) ? (g.xp as Partial<GamificationState['xp']>) : undefined;
  const achievements = isPlainObject(g.achievements)
    ? (g.achievements as Partial<GamificationState['achievements']>)
    : undefined;
  const goals = isPlainObject(g.goals) ? (g.goals as Partial<GamificationState['goals']>) : undefined;
  const daily = goals && isPlainObject(goals.daily)
    ? (goals.daily as Partial<GamificationState['goals']['daily']>)
    : undefined;
  const weekly = goals && isPlainObject(goals.weekly)
    ? (goals.weekly as Partial<GamificationState['goals']['weekly']>)
    : undefined;
  const gSettings = isPlainObject(g.settings)
    ? (g.settings as Partial<GamificationState['settings']>)
    : undefined;
  const dailyGoal = gSettings && isPlainObject(gSettings.dailyGoal)
    ? (gSettings.dailyGoal as Partial<GamificationState['settings']['dailyGoal']>)
    : undefined;
  const weeklyGoal = gSettings && isPlainObject(gSettings.weeklyGoal)
    ? (gSettings.weeklyGoal as Partial<GamificationState['settings']['weeklyGoal']>)
    : undefined;

  const progress = { ...defaults.achievements.progress };
  if (achievements && isPlainObject(achievements.progress)) {
    for (const [k, v] of Object.entries(achievements.progress)) {
      const n = finiteNumber(v);
      if (!FORBIDDEN_KEYS.has(k) && n !== undefined) progress[k] = n;
    }
  }

  return {
    ...defaults,
    ...(g as GamificationState),
    streak: {
      ...defaults.streak,
      ...streak,
      history: Array.isArray(streak?.history)
        ? streak.history.filter((d): d is string => typeof d === 'string')
        : defaults.streak.history,
    },
    xp: {
      ...defaults.xp,
      ...xp,
      history: Array.isArray(xp?.history)
        ? xp.history.filter(isValidXpEvent)
        : defaults.xp.history,
    },
    achievements: {
      ...defaults.achievements,
      ...achievements,
      unlocked: Array.isArray(achievements?.unlocked)
        ? achievements.unlocked.filter((id): id is string => typeof id === 'string')
        : defaults.achievements.unlocked,
      progress,
    },
    goals: {
      daily: { ...defaults.goals.daily, ...daily },
      weekly: { ...defaults.goals.weekly, ...weekly },
    },
    settings: {
      ...defaults.settings,
      ...gSettings,
      streakActions: Array.isArray(gSettings?.streakActions)
        ? gSettings.streakActions.filter((a): a is StreakAction => typeof a === 'string')
        : defaults.settings.streakActions,
      dailyGoal: { ...defaults.settings.dailyGoal, ...dailyGoal },
      weeklyGoal: { ...defaults.settings.weeklyGoal, ...weeklyGoal },
    },
  };
};

const stampLastBackup = (): void => {
  try {
    localStorage.setItem(BACKUP_STORAGE_KEY, String(Date.now()));
  } catch {
    // The timestamp only gates the daily auto-backup; if storage refuses the
    // write the export still succeeded and the gate simply retries later.
  }
};

const triggerDownload = (content: string, filename: string): void => {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  // Cleanup is DEFERRED as one unit (anchor removal + URL revoke): removing
  // the anchor synchronously after click() cancels the not-yet-started
  // download in Safari/Firefox-class engines, and revoking early can cancel
  // it in Chromium before commit — either way the caller then reports
  // 'downloaded' while no file ever lands (Safar, 2026-12-15: "Backup
  // downloaded!" but no file anywhere on the machine). Giving the browser
  // a generous window to take the blob makes the download real; unref()
  // keeps Node unit tests from lingering on the timer.
  const cleanup = setTimeout(() => {
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, 5000);
  (cleanup as unknown as { unref?: () => void }).unref?.();
};

const isAbortError = (err: unknown): boolean =>
  err instanceof DOMException
    ? err.name === 'AbortError'
    : (err as { name?: unknown } | null)?.name === 'AbortError';

/**
 * Download a JSON backup via a plain <a download>. Kept synchronous for the
 * existing daily auto-backup caller; interactive export goes through
 * exportBackup, which routes to the platform share flow instead.
 */
export const downloadBackup = (
  state: BackupState,
  options?: { now?: Date },
): BackupExportResult => {
  const now = options?.now ?? new Date();
  const filename = backupFilename(now);
  const content = JSON.stringify(buildBackupPayload(state, now.getTime()), null, 2);
  triggerDownload(content, filename);
  stampLastBackup();
  return { outcome: 'downloaded', filename };
};

/**
 * Export a complete backup through the best available route:
 * the native SAVE dialog on desktop (WKWebView ignores <a download>),
 * the native Android share sheet on Capacitor Android, Web Share Level 2
 * (files) where supported, or an <a download> otherwise. Contract:
 * - AbortError / dialog cancel -> 'cancelled' (silent, never stamped).
 * - A non-abort Web Share failure falls back to the <a download> route
 *   instead of rejecting (Safari/Chromium share stacks fail transiently).
 * - The timestamp is stamped only on 'shared'/'downloaded'.
 * - Desktop write failures and native-share failures reject with a
 *   generic error so callers surface them (never silently fake success).
 */
export const exportBackup = async (
  state: BackupState,
  options?: ExportBackupOptions,
): Promise<BackupExportResult> => {
  const now = options?.now ?? new Date();
  const filename = backupFilename(now);
  const content = JSON.stringify(buildBackupPayload(state, now.getTime()), null, 2);
  const { title } = options ?? {};

  // Desktop first: inside pywebview, <a download> is silently ignored and
  // navigator.share is unreliable, so the native SAVE dialog is the only
  // honest route. An older shell without save_backup errors loudly
  // instead of reporting a download that never happened.
  const desktopSave = options?.desktopSave ?? (isDesktop() ? saveDesktopBackup : undefined);
  if (desktopSave) {
    let desktopResult: DesktopBackupSaveResult | null;
    try {
      desktopResult = await desktopSave(filename, content);
    } catch {
      throw new Error('BACKUP_WRITE_FAILED');
    }
    if (desktopResult && 'status' in desktopResult && desktopResult.status === 'saved') {
      stampLastBackup();
      return { outcome: 'downloaded', filename };
    }
    if (desktopResult && 'status' in desktopResult && desktopResult.status === 'cancelled') {
      return { outcome: 'cancelled', filename };
    }
    throw new Error('BACKUP_WRITE_FAILED');
  }

  const nativeShare = options?.nativeShare
    ?? (isNativeAndroid ? (shareOptions: BackupShareOptions) => backupShareNative.shareBackup(shareOptions) : undefined);
  if (nativeShare) {
    const result = await nativeShare({ filename, content, title });
    if (result?.status === 'shared') {
      stampLastBackup();
      return { outcome: 'shared', filename };
    }
    return { outcome: 'cancelled', filename };
  }

  if (
    typeof navigator !== 'undefined'
    && typeof navigator.share === 'function'
    && typeof navigator.canShare === 'function'
  ) {
    const file = new File([content], filename, { type: 'application/json' });
    let canShareFiles = false;
    try {
      canShareFiles = navigator.canShare({ files: [file] });
    } catch {
      canShareFiles = false;
    }
    if (canShareFiles) {
      try {
        await navigator.share({ files: [file], title });
        stampLastBackup();
        return { outcome: 'shared', filename };
      } catch (err) {
        if (isAbortError(err)) {
          return { outcome: 'cancelled', filename };
        }
        // Non-abort share failures (desktop Safari/Chrome, transient
        // share-stack errors) fall through to the <a download> route
        // below instead of rejecting into an error toast.
      }
    }
  }

  triggerDownload(content, filename);
  stampLastBackup();
  return { outcome: 'downloaded', filename };
};
