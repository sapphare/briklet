// Step 0 baseline (BRK initiative, ARCHITECTURE-SPEC §5.1 item 4), updated
// for Batch A: a literal schemaVersion 10 backup payload with
// hideParentWords true/false still passes isValidBackupState, and
// migrateState now maps it to the v11 per-language review policy
// ('forms-only' / 'both') and strips the legacy boolean.
// Run: npm run test:backup-v10
import { isValidBackupState } from '../src/lib/backup.ts';
import { migrateState, CURRENT_SCHEMA_VERSION } from '../src/lib/migrations.ts';
import { createDefaultGamification } from '../src/lib/gamification.ts';
import { assert } from './test-helpers.mjs';

assert(CURRENT_SCHEMA_VERSION === 11, `current schema is v11 (got ${CURRENT_SCHEMA_VERSION})`);

const payloadV10 = hideParentWords => ({
  schemaVersion: 10,
  version: '1.0.0',
  exportedAt: 1_700_000_000_000,
  texts: [{
    id: 'text-1', title: 'Beispiel', content: 'Ein Beispieltext.', language: 'de',
    createdAt: 1_690_000_000_000, updatedAt: 1_690_000_000_000,
  }],
  vocabulary: {
    'beispiel_de': {
      id: 'id-beispiel', word: 'beispiel', language: 'de', translation: 'example',
      tags: ['noun'], status: 'learning-1', repetitions: 2, interval: 6, easeFactor: 2.6,
      dueAt: 1_700_000_000_000, createdAt: 1_690_000_000_000, updatedAt: 1_690_000_000_000,
    },
  },
  languages: [{ id: 'de', name: 'German', dictionaryUrlTemplate: 'https://example.org/{word}' }],
  settings: {
    uiLocale: 'en',
    fontSize: 20,
    lineHeight: 1.6,
    hideParentWords,
    ai: {
      enabled: false, mode: 'own-key', provider: 'anthropic',
      openRouterModel: '', anthropicModel: 'claude-test', translationTarget: 'en',
    },
  },
  gamification: createDefaultGamification(),
  readingProgress: {},
});

// Both legacy boolean values round-trip through the gate and migrate to the
// v11 policy mapping (the import path JSON-parses the file, gates with
// isValidBackupState, then migrateState/AppContext normalization run).
for (const hideParentWords of [true, false]) {
  const payload = JSON.parse(JSON.stringify(payloadV10(hideParentWords)));
  assert(payload.schemaVersion === 10, `v10 literal payload (hideParentWords=${hideParentWords})`);
  assert(isValidBackupState(payload) === true, `v10 payload passes the schema gate (hideParentWords=${hideParentWords})`);

  const restored = migrateState(payload);
  assert(restored !== null, 'v10 payload migrates (never null)');
  assert(restored.schemaVersion === 11, `schema advances to 11 after migrate (hideParentWords=${hideParentWords})`);
  assert(restored.settings.hideParentWords === undefined,
    `legacy hideParentWords stripped in v11 (got ${restored.settings.hideParentWords})`);
  const expectedPolicy = hideParentWords ? 'forms-only' : 'both';
  assert(restored.settings.reviewPolicyByLanguage.de === expectedPolicy,
    `hideParentWords=${hideParentWords} maps to ${expectedPolicy} (got ${restored.settings.reviewPolicyByLanguage.de})`);
  assert(restored.settings.fontSize === 20, 'unrelated settings survive the every-path normalization');
  assert(restored.settings.ai.enabled === false, 'AI opt-out survives migration');
  assert(restored.vocabulary['beispiel_de']?.word === 'beispiel', 'vocabulary survives the v10 round-trip');
  assert(restored.vocabulary['beispiel_de']?.repetitions === 2, 'SRS survives the v10 round-trip');
  assert(restored.texts[0]?.id === 'text-1', 'texts survive the v10 round-trip');
}

console.log('ALL BACKUP-V10 ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  schemaVersion: 11,
  migratedFrom: 10,
  hideParentWordsMapping: { true: 'forms-only', false: 'both' },
}, null, 2));
