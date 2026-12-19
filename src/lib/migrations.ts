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

import type { AiSettings, AppSettings, AppState, LanguageConfig, ReviewPolicy, WordAnnotation } from '../types';
import { normalizeLibraryLayout, normalizeViewPreferences } from './preferences.ts';
import { normalizeAtmosphereSettings } from './atmosphere.ts';
import { createDefaultGamification } from './gamification.ts';
import { foldForLookup, isForbiddenKey } from './fold.ts';
import { vocabularyKey } from './vocab.ts';

/** The schema version this build writes. Bump when the shape changes. */
export const CURRENT_SCHEMA_VERSION = 11;

const REVIEW_POLICIES: readonly ReviewPolicy[] = ['parents-only', 'forms-only', 'both'];

/**
 * Normalize v11 review settings (BRK-04): strip the legacy global
 * `hideParentWords`, preserve every valid existing per-language policy,
 * and fill each configured + vocabulary language from the legacy mapping
 * (`hideParentWords === true` → 'forms-only', otherwise 'both'). One rule
 * shared by the v10→v11 migration, AppContext normalization and backup
 * import, so a v10 backup can never lose its meaning on the way in.
 * Never mutates the caller's settings object.
 */
export function normalizeReviewSettings(
  settings: (Partial<AppSettings> & { hideParentWords?: unknown }) | undefined | null,
  languages: (LanguageConfig | string)[] | undefined | null,
  vocabularyLanguages: Iterable<string> | undefined | null,
): AppSettings {
  const source = (settings && typeof settings === 'object' ? settings : {}) as Record<string, unknown>;
  const legacyFormsOnly = source.hideParentWords === true;
  const policies: Record<string, ReviewPolicy> = {};

  const existing = source.reviewPolicyByLanguage;
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    for (const [language, value] of Object.entries(existing as Record<string, unknown>)) {
      if (!language || isForbiddenKey(language)) continue;
      if (typeof value === 'string' && (REVIEW_POLICIES as readonly string[]).includes(value)) {
        policies[language] = value as ReviewPolicy;
      }
    }
  }

  const languageIds: string[] = [];
  const addLanguage = (id: unknown) => {
    if (typeof id === 'string' && id.length > 0 && !isForbiddenKey(id) && !languageIds.includes(id)) {
      languageIds.push(id);
    }
  };
  for (const language of languages ?? []) addLanguage(typeof language === 'string' ? language : language?.id);
  for (const language of vocabularyLanguages ?? []) addLanguage(language);

  for (const language of languageIds) {
    if (!policies[language]) policies[language] = legacyFormsOnly ? 'forms-only' : 'both';
  }

  // Rebuild in source key order (reviewPolicyByLanguage keeps its slot when
  // present, appends when absent) so migrateState stays stringify-idempotent.
  const rest: Record<string, unknown> = {};
  let insertedPolicy = false;
  for (const [key, value] of Object.entries(source)) {
    if (key === 'hideParentWords') continue;
    // F-2 (A-G13/C-G09): never let an attacker-supplied own `__proto__`
    // (or constructor/prototype) hit the plain-object assignment below and
    // swap the normalized settings prototype.
    if (isForbiddenKey(key)) continue;
    if (key === 'reviewPolicyByLanguage') {
      rest.reviewPolicyByLanguage = policies;
      insertedPolicy = true;
      continue;
    }
    rest[key] = value;
  }
  if (!insertedPolicy) rest.reviewPolicyByLanguage = policies;
  return rest as unknown as AppSettings;
}

const vocabularyLanguagesOf = (vocabulary: AppState['vocabulary'] | undefined | null): string[] => {
  if (!vocabulary || typeof vocabulary !== 'object') return [];
  const languages = new Set<string>();
  for (const entry of Object.values(vocabulary)) {
    if (entry && typeof entry.language === 'string' && entry.language.length > 0) {
      languages.add(entry.language);
    }
  }
  return [...languages].sort();
};

/**
 * v10 → v11 parent-link derivation: resolve legacy `parentWord` labels to
 * authoritative same-language `parentId`s in sorted-key order, breaking
 * any legacy cycle deterministically (the rejected entry keeps its
 * parentWord as a plain label). Entries, statuses and SRS are never
 * deleted or rewritten.
 */
const deriveVocabularyParentIds = (
  vocabulary: AppState['vocabulary'],
): AppState['vocabulary'] => {
  if (!vocabulary || typeof vocabulary !== 'object') return vocabulary;
  const keys = Object.keys(vocabulary).sort();
  const idLanguage = new Map<string, string>();
  for (const key of keys) {
    const entry = vocabulary[key] as WordAnnotation | undefined;
    if (entry && typeof entry.id === 'string' && entry.id && typeof entry.language === 'string') {
      const mapKey = `${entry.id}\u0000${entry.language}`;
      if (!idLanguage.has(mapKey)) idLanguage.set(mapKey, key);
    }
  }

  const accepted = new Map<string, string>();
  const createsCycle = (childKey: string, candidateKey: string): boolean => {
    const seen = new Set<string>([childKey]);
    let current: string | undefined = candidateKey;
    let steps = 0;
    while (current !== undefined) {
      if (current === childKey) return true;
      if (seen.has(current)) return false;
      seen.add(current);
      if (++steps > 32) return true;
      current = accepted.get(current);
    }
    return false;
  };

  const findFoldCandidate = (parentWord: string, language: string, selfKey: string) => {
    const folded = foldForLookup(parentWord, language);
    for (const key of keys) {
      if (key === selfKey) continue;
      const entry = vocabulary[key] as WordAnnotation | undefined;
      if (entry && entry.language === language && typeof entry.word === 'string'
        && foldForLookup(entry.word, language) === folded) {
        return { key, entry };
      }
    }
    return undefined;
  };

  const result: AppState['vocabulary'] = { ...vocabulary };
  for (const key of keys) {
    const entry = vocabulary[key] as WordAnnotation | undefined;
    if (!entry || typeof entry !== 'object') continue;

    if (typeof entry.parentId === 'string' && entry.parentId.length > 0) {
      const candidateKey = idLanguage.get(`${entry.parentId}\u0000${entry.language}`);
      const candidate = candidateKey ? (vocabulary[candidateKey] as WordAnnotation | undefined) : undefined;
      if (
        candidateKey && candidate && candidate.language === entry.language
        && typeof candidate.id === 'string' && candidate.id
        && candidateKey !== key && !createsCycle(key, candidateKey)
      ) {
        accepted.set(key, candidateKey);
        result[key] = { ...entry, parentId: candidate.id, parentWord: candidate.word };
      } else {
        // Dangling/self/cyclic/cross-language id: break the link, keep the label.
        result[key] = { ...entry, parentId: undefined };
      }
      continue;
    }

    const parentWord = typeof entry.parentWord === 'string' ? entry.parentWord.trim() : '';
    if (!parentWord || isForbiddenKey(parentWord)) continue;
    const exactKey = vocabularyKey(parentWord, entry.language);
    let candidateKey: string | undefined;
    let candidate = Object.prototype.hasOwnProperty.call(vocabulary, exactKey)
      ? (vocabulary[exactKey] as WordAnnotation | undefined)
      : undefined;
    if (candidate && candidate.language === entry.language) {
      candidateKey = exactKey;
    } else {
      const folded = findFoldCandidate(parentWord, entry.language, key);
      candidate = folded?.entry;
      candidateKey = folded?.key;
    }
    if (
      candidateKey && candidate && candidate.language === entry.language
      && typeof candidate.id === 'string' && candidate.id
      && candidateKey !== key && !createsCycle(key, candidateKey)
    ) {
      accepted.set(key, candidateKey);
      result[key] = { ...entry, parentId: candidate.id, parentWord: candidate.word };
    }
    // Unresolvable or cyclic legacy label: entry kept exactly as-is.
  }
  return result;
};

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
  // v9: Library layout memory. Older states have no choice yet — the bookshelf
  // grid is the default every install starts from; an existing 'list' choice
  // (written by a build ahead of this migration) is preserved.
  9: state => ({
    ...state,
    settings: {
      ...state.settings,
      libraryLayout: normalizeLibraryLayout(state.settings.libraryLayout),
    },
  }),
  // v10: homepage Reading Atmosphere. Older states have no choice yet — the
  // 'match' default applies; an unsafe custom image (remote/SVG/oversized,
  // e.g. from a hand-edited blob) is dropped to null by the normalizer.
  10: state => ({
    ...state,
    settings: {
      ...state.settings,
      atmosphere: normalizeAtmosphereSettings(state.settings.atmosphere),
    },
  }),
  // v11: per-language review policies replace the global hideParentWords
  // switch (hide=true → 'forms-only', false/missing → 'both' for every
  // configured + vocabulary language); legacy parentWord links gain an
  // authoritative parentId with cycles broken deterministically. No entry,
  // status or SRS field is deleted or rewritten.
  11: state => ({
    ...state,
    settings: normalizeReviewSettings(state.settings, state.languages, vocabularyLanguagesOf(state.vocabulary)),
    vocabulary: deriveVocabularyParentIds(state.vocabulary),
    preferences: normalizeViewPreferences(state.preferences, state.languages),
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
  const reviewSettings = normalizeReviewSettings(
    migrated.settings,
    migrated.languages,
    vocabularyLanguagesOf(migrated.vocabulary),
  );
  return {
    ...migrated,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    preferences: normalizeViewPreferences(migrated.preferences, migrated.languages),
    settings: {
      ...reviewSettings,
      // Same every-path repair as preferences: a current-version blob that
      // lost the layout (hand-edited backup, partial restore) regains the
      // bookshelf default instead of rendering an unknown layout.
      libraryLayout: normalizeLibraryLayout(reviewSettings.libraryLayout),
      // Same every-path repair: a current-version blob that lost (or carries
      // an unsafe) atmosphere regains the safe 'match' default instead of
      // rendering a remote/SVG custom background.
      atmosphere: normalizeAtmosphereSettings(reviewSettings.atmosphere),
      uiLocale: reviewSettings.uiLocale ?? 'en',
      // Also repairs current-version blobs that lost the field (hand-edited backup,
      // partial restore): the user's home language is the honest default.
      ai: normalizeAiSettings(reviewSettings.ai, reviewSettings.homeLanguage),
    },
  };
}
