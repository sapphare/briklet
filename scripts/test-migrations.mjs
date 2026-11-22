// Unit tests for the AppState schema migration runner (src/lib/migrations.ts).
// Run: node scripts/test-migrations.mjs
import { assert } from './test-helpers.mjs';
import { readFileSync } from 'node:fs';
import { migrateState, runMigrations, CURRENT_SCHEMA_VERSION, normalizeAiSettings } from '../src/lib/migrations.ts';
import { createDefaultGamification } from '../src/lib/gamification.ts';

// A minimal but valid AppState-shaped blob (fields the runner checks for).
const validState = extra => ({
  texts: [{ id: 't1', title: 'T', content: 'x', language: 'en', createdAt: 1, updatedAt: 1 }],
  vocabulary: { a_en: { id: 'w1', word: 'a', translation: 'b', tags: [], status: 'new', language: 'en', createdAt: 1, updatedAt: 1 } },
  languages: [{ id: 'en', name: 'English' }],
  settings: { fontSize: 18, lineHeight: 1.6, useBookFont: true, readerMode: 'paged', ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true }, sidebarCollapsed: false, hideParentWords: false },
  readingProgress: {},
  ...extra,
});

// --- shape validation ------------------------------------------------------

assert(migrateState(null) === null, 'null input rejected');
assert(migrateState(undefined) === null, 'undefined input rejected');
assert(migrateState('text') === null, 'string input rejected');
assert(migrateState([]) === null, 'array input rejected');
assert(migrateState({}) === null, 'empty object rejected (no texts)');
assert(migrateState({ texts: [], vocabulary: {}, languages: [], settings: {} }) !== null, 'minimal AppState shape accepted');

// --- missing schemaVersion = v1 --------------------------------------------

const noVersion = migrateState(validState({}));
assert(noVersion !== null, 'unversioned state migrates');
assert(noVersion.schemaVersion === CURRENT_SCHEMA_VERSION, 'unversioned state stamped with current version');
assert(noVersion.texts[0].id === 't1', 'unversioned state data preserved');
assert(noVersion.vocabulary.a_en.word === 'a', 'unversioned vocabulary preserved');
assert(noVersion.settings.doubleTapAction === 'ignore', 'v1 state gets the default double-tap action');

const customDoubleTap = migrateState(validState({
  schemaVersion: 1,
  settings: { ...validState({}).settings, doubleTapAction: 'known' },
}));
assert(customDoubleTap.settings.doubleTapAction === 'known', 'migration preserves an existing double-tap action');

// --- already-current state --------------------------------------------------

const current = migrateState(validState({ schemaVersion: CURRENT_SCHEMA_VERSION }));
assert(current !== null && current.schemaVersion === CURRENT_SCHEMA_VERSION, 'current-version state passes through');
assert(current.texts[0].id === 't1', 'current-version data preserved');

// --- v3: persisted per-screen list filters ----------------------------------

// A v2 state has no preferences at all — it must come back with the 'all'
// defaults so no filter Select is ever uncontrolled.
const fromV2 = migrateState(validState({ schemaVersion: 2 }));
assert(fromV2.preferences !== undefined, 'v2 state gains a preferences object');
assert(fromV2.preferences.libraryLanguage === 'all', 'v3 defaults the library language filter');
assert(fromV2.preferences.libraryCompletion === 'all', 'v3 defaults the completion filter');
assert(fromV2.preferences.vocabularyStatus === 'all', 'v3 defaults the vocabulary status filter');

// Filters the user already had are kept; only the missing keys are defaulted.
const partialV2 = migrateState(validState({ schemaVersion: 2, preferences: { libraryLanguage: 'de' } }));
assert(partialV2.preferences.libraryLanguage === 'de', 'v3 keeps a saved language filter');
assert(partialV2.preferences.statsLanguage === 'all', 'v3 fills in the filters that were missing');

// Loading a current-version state that somehow lacks preferences (hand-edited
// backup, partial restore) is normalized too — normalizeState calls this on
// every load path, not just the migration.
const currentNoPrefs = migrateState(validState({ schemaVersion: CURRENT_SCHEMA_VERSION, preferences: undefined }));
assert(currentNoPrefs.preferences.libraryCompletion === 'all', 'current state without preferences is normalized');

// --- v4: interface locale ----------------------------------------------------

// A v3 state has no uiLocale — it gains 'en' (the language the UI was already
// in), so an existing user never gets silently switched to their browser locale.
const fromV3 = migrateState(validState({ schemaVersion: 3 }));
assert(fromV3.settings.uiLocale === 'en', 'v3 → v4 defaults the UI locale to English');

// A locale the user already chose survives the migration.
const keepLocale = migrateState(validState({
  schemaVersion: 3,
  settings: { ...validState({}).settings, uiLocale: 'ru' },
}));
assert(keepLocale.settings.uiLocale === 'ru', 'v4 keeps an already-chosen UI locale');

// Unversioned (v1) states get stamped through every step, uiLocale included.
assert(noVersion.settings.uiLocale === 'en', 'unversioned state gains the default UI locale');

// v6: AI remains off until the user opts in; existing AI choices survive.
const fromV5 = migrateState(validState({ schemaVersion: 5 }));
assert(fromV5.settings.ai.enabled === false, 'AI defaults off');
assert(fromV5.gamification.settings.streakFreeze === false, 'partial state without gamification gets freeze defaults');
assert(fromV5.settings.ai.mode === 'own-key', 'own-key default');
assert(fromV5.settings.ai.openRouterModel === 'google/gemini-3.1-flash-lite', 'default OpenRouter model');
const customAi = migrateState(validState({
  schemaVersion: 5,
  settings: { ...validState({}).settings, ai: { enabled: true, provider: 'anthropic' } },
}));
assert(customAi.settings.ai.enabled === true && customAi.settings.ai.provider === 'anthropic', 'v6 preserves choices');

// v7: streak freeze defaults off, with availability derived from the opt-in.
const fromV6 = migrateState(validState({
  schemaVersion: 6,
  gamification: (() => {
    const g = createDefaultGamification();
    delete g.streak.freezeAvailable;
    delete g.settings.streakFreeze;
    g.streak.current = 4;
    g.xp.total = 123;
    return g;
  })(),
}));
assert(fromV6.schemaVersion === CURRENT_SCHEMA_VERSION, 'v6 state stamped to the current version');
assert(fromV6.gamification.settings.streakFreeze === false && fromV6.gamification.streak.freezeAvailable === false, 'v7 defaults freeze off and unavailable for existing users');
assert(fromV6.gamification.streak.current === 4 && fromV6.gamification.xp.total === 123, 'v7 preserves gamification progress');

const optedIn = createDefaultGamification();
optedIn.settings.streakFreeze = true;
delete optedIn.streak.freezeAvailable;
const keepFreeze = migrateState(validState({ schemaVersion: 6, gamification: optedIn }));
assert(keepFreeze.gamification.settings.streakFreeze === true && keepFreeze.gamification.streak.freezeAvailable === false, 'v7 preserves an opt-in without inventing freeze availability');

const partial = migrateState(validState({ schemaVersion: 6, gamification: {
  ...createDefaultGamification(),
  settings: { enabled: false, streakActions: ['reading'] },
  streak: { current: 4, longest: 4, lastActiveDate: '2026-01-01', history: [] },
} }));
assert(partial.gamification.settings.enabled === false && partial.gamification.settings.streakActions.join() === 'reading', 'v7 preserves partial existing preferences');
assert(partial.gamification.settings.streakFreeze === false && partial.gamification.streak.freezeAvailable === false, 'v7 fills missing freeze fields with false');

const earnedFreeze = createDefaultGamification();
earnedFreeze.settings.streakFreeze = true;
earnedFreeze.streak.freezeAvailable = true;
const earnedUpgrade = migrateState(validState({ schemaVersion: 6, gamification: earnedFreeze }));
assert(earnedUpgrade.gamification.streak.freezeAvailable && earnedUpgrade.gamification.settings.streakFreeze, 'v7 preserves an earned freeze and opt-in');
assert(JSON.stringify(migrateState(earnedUpgrade)) === JSON.stringify(earnedUpgrade), 'freeze migration is idempotent');

const fromV4 = migrateState(validState({ schemaVersion: 4 }));
assert(fromV4.gamification.settings.streakFreeze === false && typeof fromV4.gamification.streak.freezeAvailable === 'boolean', 'pre-v5 state gains freeze fields through v5→v7');

// --- v8: explicit AI translation target ------------------------------------

const fromV7 = migrateState(validState({
  schemaVersion: 7,
  settings: { ...validState({}).settings, homeLanguage: 'de' },
}));
assert(fromV7.schemaVersion === 8, 'v7 state stamped to v8');
assert(fromV7.settings.ai.translationTarget === 'de', 'v8 defaults the translation target to the home language');
assert(fromV7.settings.homeLanguage === 'de', 'v8 keeps the home language');
assert(fromV7.settings.ai.enabled === false && fromV7.settings.ai.provider === 'openrouter', 'v8 keeps AI defaults off');
assert(fromV7.texts[0].id === 't1' && fromV7.vocabulary.a_en.word === 'a', 'v8 preserves user data');

const noHome = migrateState(validState({ schemaVersion: 7 }));
assert(noHome.settings.ai.translationTarget === 'en', 'v8 falls back to English without a home language');

const chosenTarget = migrateState(validState({
  schemaVersion: 7,
  settings: {
    ...validState({}).settings,
    homeLanguage: 'de',
    ai: { enabled: true, mode: 'own-key', provider: 'anthropic', openRouterModel: 'm', anthropicModel: 'a', translationTarget: 'fr' },
  },
}));
assert(chosenTarget.settings.ai.translationTarget === 'fr', 'v8 preserves an existing translation target');
assert(chosenTarget.settings.ai.provider === 'anthropic' && chosenTarget.settings.ai.enabled, 'v8 preserves AI choices');

// A current-version blob that lost the field (hand-edited backup, partial
// restore) is repaired on load instead of leaving an undefined target.
const repairedTarget = migrateState(validState({
  schemaVersion: CURRENT_SCHEMA_VERSION,
  settings: {
    ...validState({}).settings,
    homeLanguage: 'it',
    ai: { enabled: true, mode: 'own-key', provider: 'openrouter', openRouterModel: 'm', anthropicModel: 'a' },
  },
}));
assert(repairedTarget.settings.ai.translationTarget === 'it', 'current-version state regains a translation target from homeLanguage');

// --- v8 AI default also applies to backup import / hydration (fix 1) --------

assert(normalizeAiSettings({ enabled: true, mode: 'own-key', provider: 'openrouter', openRouterModel: 'm', anthropicModel: 'a' }, 'de').translationTarget === 'de', 'import rule derives the target from homeLanguage');
assert(normalizeAiSettings({ translationTarget: 'fr' }, 'de').translationTarget === 'fr', 'import rule keeps an explicit target');
assert(normalizeAiSettings(undefined, undefined).translationTarget === 'en', 'import rule falls back to English');
assert(normalizeAiSettings({ enabled: true }, 'de').enabled === true, 'import rule keeps existing AI choices');
const appContextSource = readFileSync(new URL('../src/context/AppContext.tsx', import.meta.url), 'utf8');
assert(appContextSource.includes('normalizeAiSettings(raw.settings.ai'), 'backup import / hydration goes through the shared AI rule');

// --- future version (newer build) left untouched ----------------------------

const future = migrateState(validState({ schemaVersion: 11 }));
assert(future !== null, 'future-version state accepted');
assert(future.schemaVersion === 11, 'future version NOT stamped down');
assert(future.texts[0].id === 't1', 'future-version data preserved untouched');

// --- sequential runner with a fake table ------------------------------------

const fakeTable = {
  2: s => ({ ...s, migratedTo2: true }),
  3: s => ({ ...s, migratedTo3: true, sum: (s.migratedTo2 ? 1 : 0) + 1 }),
};

// from v1 → v3: both steps run, in order (step 3 sees step 2's output).
const seq = runMigrations(validState({}), 1, 3, fakeTable);
assert(seq.migratedTo2 === true, 'step 2 ran');
assert(seq.migratedTo3 === true, 'step 3 ran');
assert(seq.sum === 2, 'step 3 saw step 2 output (sum = 2)');

// from v2 → v3: only step 3 runs.
const seq2 = runMigrations(validState({}), 2, 3, fakeTable);
assert(seq2.migratedTo2 === undefined, 'step 2 skipped when already past it');
assert(seq2.migratedTo3 === true, 'step 3 still runs from v2');

// from v1 → v1: nothing runs, data intact.
const seq3 = runMigrations(validState({ x: 1 }), 1, 1, fakeTable);
assert(seq3.x === 1 && seq3.migratedTo2 === undefined, 'no-op chain when from === to');

// gaps in the table are skipped (missing key), data still flows.
const seq4 = runMigrations(validState({ y: 2 }), 1, 4, { 2: s => ({ ...s, s2: true }), 4: s => ({ ...s, s4: true }) });
assert(seq4.s2 === true && seq4.s4 === true && seq4.y === 2, 'gap (missing step 3) skipped, both present steps ran');

console.log('ALL MIGRATION ASSERTIONS PASSED ✅');
