/**
 * AppState schema versioning + migrations.
 *
 * The whole AppState is one JSON blob persisted in IndexedDB (with a
 * localStorage mirror) and, on desktop, in a JSON file. Before this module
 * existed the shape was read as-is: a future shape change would silently
 * break every saved state with no upgrade path. Now every load path funnels
 * the raw blob through `migrateState`, which stamps a `schemaVersion` and
 * runs any needed migrations in order.
 *
 * Versioning rules:
 * - The original unversioned states ARE v1, so a missing `schemaVersion`
 *   means v1.
 * - A migration is a pure (state) => state function keyed by the version it
 *   PRODUCES: MIGRATIONS[2] turns a v1 state into v2, MIGRATIONS[3] turns v2
 *   into v3, etc. They run in ascending order, each seeing the previous one's
 *   output.
 * - Migrations must be permanent: never remove or reorder an entry — a user
 *   could still be on any earlier version. Append-only.
 * - The migrated `schemaVersion` is persisted with the state on the next
 *   debounced save, so migration happens once and stays stamped.
 */

import type { AiSettings, AppState } from '../types';
import { normalizeViewPreferences } from './preferences.ts';
import { createDefaultGamification } from './gamification.ts';

/** The schema version this build writes. Bump when the shape changes. */
export const CURRENT_SCHEMA_VERSION = 8;

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: false,
  mode: 'own-key',
  provider: 'openrouter',
  openRouterModel: 'google/gemini-3.1-flash-lite',
  anthropicModel: 'claude-haiku-4-5',
  translationTarget: 'en',
};

/** AI settings with the v8 translation target derived from the state's home
    language. One place for the rule, so migrations, hydration and backup
    import cannot drift: an explicit target always wins, otherwise the home
    language, otherwise English. Never mutates the caller's object. */
export function normalizeAiSettings(ai: Partial<AiSettings> | undefined, homeLanguage?: string): AiSettings {
  return {
    ...DEFAULT_AI_SETTINGS,
    ...ai,
    translationTarget: ai?.translationTarget ?? homeLanguage ?? 'en',
  };
}

/** A migration step: transforms a state of version N into version N+1. */
export type StateMigration = (state: AppState) => AppState;

/**
 * The migration table — keyed by the version each step produces.
 * Example (append-only):
 *   const MIGRATIONS: Record<number, StateMigration> = {
 *     2: state => ({ ...state, newField: defaultFor(state) }),
 *   };
 */
const MIGRATIONS: Record<number, StateMigration> = {
  2: state => ({
    ...state,
    settings: {
      ...state.settings,
      doubleTapAction: state.settings.doubleTapAction ?? 'ignore',
    },
  }),
  // v3: persisted per-screen list filters. Older states have none — fill them
  // in with the 'all' defaults so no Select comes back uncontrolled.
  3: state => ({
    ...state,
    preferences: normalizeViewPreferences((state as Partial<AppState>).preferences),
  }),
  // v4: interface locale. Existing users get English (the language the UI was
  // already in); a FRESH install leaves it unset so the browser detector picks.
  4: state => ({
    ...state,
    settings: {
      ...state.settings,
      uiLocale: state.settings.uiLocale ?? 'en',
    },
  }),
  // v5: gamification system. Initialize with defaults for all existing users.
  5: state => ({
    ...state,
    gamification: createDefaultGamification(),
  }),
  // v6: AI settings. AI remains off until the user opts in; existing choices survive.
  6: state => ({ ...state, settings: { ...state.settings, ai: { ...DEFAULT_AI_SETTINGS, ...state.settings.ai } } }),
  // v7: optional streak freeze. Preserve any existing opt-in and streak data.
  7: state => {
    const gamification = state.gamification ?? createDefaultGamification();
    const streakSettings = gamification.settings ?? createDefaultGamification().settings;
    return {
      ...state,
      gamification: {
        ...gamification,
        streak: {
          ...createDefaultGamification().streak,
          ...gamification.streak,
          freezeAvailable: gamification.streak?.freezeAvailable ?? false,
        },
        settings: {
          ...createDefaultGamification().settings,
          ...streakSettings,
          streakFreeze: streakSettings.streakFreeze ?? false,
        },
      },
    };
  },
  // v8: explicit target language for AI translations. Existing users get their
  // home language (or English) instead of deriving it from the UI locale; a
  // choice that already exists is preserved untouched.
  8: state => ({
    ...state,
    settings: {
      ...state.settings,
      ai: normalizeAiSettings(state.settings.ai, state.settings.homeLanguage),
    },
  }),
};

/**
 * Run a migration chain from `from` up to `to` using `table`. Pure and
 * exported so the sequential-runner logic is unit-testable with a fake table
 * (the real table is empty until the first shape change).
 */
export function runMigrations(
  state: AppState,
  from: number,
  to: number,
  table: Record<number, StateMigration>,
): AppState {
  let next = state;
  for (let v = from + 1; v <= to; v++) {
    const step = table[v];
    if (step) next = step(next);
  }
  return next;
}

/**
 * Migrate any loaded blob to the current schema. Returns null when the input
 * is not an AppState-shaped object (corrupt data / wrong document) so the
 * caller can fall back to fresh state instead of rendering garbage.
 *
 * - Missing `schemaVersion` → treated as v1 (the original shape).
 * - A FUTURE version (written by a newer build) is left untouched — the app
 *   does not stamp it down or attempt a downgrade; it warns and passes it
 *   through so the newer data isn't silently rewritten as older.
 */
export function migrateState(raw: unknown): AppState | null {
  if (!raw || typeof raw !== 'object') return null;
  const input = raw as Record<string, unknown>;
  if (
    !Array.isArray(input.texts) ||
    input.vocabulary === undefined ||
    input.vocabulary === null ||
    !Array.isArray(input.languages) ||
    input.settings === undefined ||
    input.settings === null
  ) {
    return null;
  }

  const from =
    typeof input.schemaVersion === 'number' && Number.isFinite(input.schemaVersion)
      ? Math.floor(input.schemaVersion)
      : 1;

  if (from > CURRENT_SCHEMA_VERSION) {
    console.warn(
      `[briklet] saved state has schema v${from}, newer than this build (v${CURRENT_SCHEMA_VERSION}) — ` +
        'leaving it untouched. Update Briklet to read it safely.',
    );
    return raw as AppState;
  }

  const migrated = runMigrations(raw as AppState, from, CURRENT_SCHEMA_VERSION, MIGRATIONS);
  // Per-screen filters are normalized on EVERY path, not just the v2 → v3 step:
  // a current-version blob that lost them (hand-edited backup, partial restore)
  // must still come back with valid 'all' defaults rather than undefined.
  return {
    ...migrated,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    preferences: normalizeViewPreferences(migrated.preferences),
    settings: {
      ...migrated.settings,
      uiLocale: migrated.settings.uiLocale ?? 'en',
      // Also repairs current-version blobs that lost the field (hand-edited backup,
      // partial restore): the user's home language is the honest default.
      ai: normalizeAiSettings(migrated.settings.ai, migrated.settings.homeLanguage),
    },
  };
}
