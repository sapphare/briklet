// Batch C2b Phase 2 gated MCP write-tools tests (Gates C-G01..C-G08,
// C-G10, B-G01, B-G02, B-G08).
// Run: node mcp/test/write-tools.test.mjs
// Integration via SDK Client + InMemoryTransport, live Python
// (macos/briklet_store.py) lock/revision interop, and a real
// child-process stdio smoke. Sequential harness, exit 1 on failure.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { createBrikletMcpServer } from '../server.mjs';
import { READ_TOOL_NAMES } from '../src/tools/read.mjs';
import { WRITE_TOOL_NAMES, assertNoForbiddenKeys } from '../src/tools/write.mjs';
import { verifyAuditLog, AUDIT_FILE_NAME } from '../src/auditLog.mjs';
import { createDefaultGamification } from '../../src/lib/gamification.ts';
import { applySrs } from '../../src/lib/srs.ts';
import { nextLearningStatus } from '../../src/lib/review.ts';
import { vocabularyKey } from '../../src/lib/vocab.ts';

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

const NOW = 1_700_000_000_000;
const CANARY = 'sk-or-v1-CANARYSECRET0123456789abcdef';
const testDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testDir, '..', '..');
const macosDir = path.join(appRoot, 'macos');
const tmpRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'briklet-mcp-c2b-'));

function writeFile(file, content, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, content, { mode });
  fs.chmodSync(file, mode);
  return file;
}

function writeJson(file, value, mode = 0o600) {
  return writeFile(file, JSON.stringify(value), mode);
}

function sha256Of(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function stateSnapshot(statePath) {
  return { sha256: sha256Of(statePath), mtimeMs: fs.statSync(statePath).mtimeMs };
}

function assertStateUnchanged(before, statePath) {
  const after = stateSnapshot(statePath);
  assert.equal(after.sha256, before.sha256, 'state bytes changed');
  assert.equal(after.mtimeMs, before.mtimeMs, 'state mtime changed');
}

function readStateFile(statePath) {
  return JSON.parse(fs.readFileSync(statePath, 'utf8'));
}

const ALL_CATEGORIES = [
  'profile', 'languages', 'preferences', 'vocabulary', 'review',
  'statistics', 'library', 'readingContext', 'activity',
];

function validConfig(overrides = {}) {
  return {
    enabled: true,
    writeEnabled: true,
    allowedCategories: [...ALL_CATEGORIES],
    allowedLanguages: ['de', 'es', 'en'],
    ...overrides,
  };
}

function entry(word, language, status, extra = {}) {
  return {
    id: `id-${word}`,
    word,
    translation: `t-${word}`,
    tags: [],
    status,
    language,
    createdAt: NOW - 100000,
    updatedAt: NOW - 90000,
    ...extra,
  };
}

function vocabOf(entries) {
  return Object.fromEntries(entries.map((e) => [vocabularyKey(e.word, e.language), e]));
}

function baseSettings() {
  return {
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: true,
    readerMode: 'paged',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false,
    reviewPolicyByLanguage: {},
    homeLanguage: 'en',
    ai: {
      enabled: false, mode: 'own-key', provider: 'openrouter',
      openRouterModel: '', anthropicModel: '', translationTarget: 'en',
    },
  };
}

function basePreferences() {
  return {
    libraryLanguage: 'all', libraryCompletion: 'all', vocabularyLanguage: 'all',
    vocabularyStatus: 'all', reviewLanguage: 'all', reviewStatus: 'all',
    reviewDueOnly: true, reviewSessionLimit: 20, statsLanguage: 'all',
  };
}

function baseState(overrides = {}) {
  const vocabulary = vocabOf([
    entry('erklären', 'de', 'learning-1', {
      id: 'id-erklaeren', translation: 'to explain', definition: 'etwas klar machen',
      tags: ['verb'], dueAt: NOW - 1000, lastReviewedAt: NOW - 86400000,
      repetitions: 2, interval: 6, easeFactor: 2.6,
      forms: [{ form: 'erklärt', context: 'ctx', addedAt: NOW - 5000 }],
    }),
    entry('erklärt', 'de', 'learning-2', {
      id: 'id-erklaert', translation: 'explains', parentId: 'id-erklaeren',
      parentWord: 'erklären', dueAt: NOW - 1000, repetitions: 1, interval: 1, easeFactor: 2.5,
    }),
    entry('ignoriert', 'de', 'ignore', { id: 'id-ignoriert', dueAt: NOW - 1000 }),
    entry('casa', 'es', 'known', { id: 'id-casa', translation: 'house' }),
    entry('haben', 'en', 'learning-1', { id: 'id-haben', translation: 'to have', dueAt: NOW - 1000 }),
  ]);
  const gamification = createDefaultGamification();
  gamification.settings.enabled = true;
  gamification.streak.current = 5;
  gamification.xp.total = 123;
  gamification.goals.daily = {
    type: 'review_cards', target: 10, current: 4, date: '2023-11-14', completed: false,
  };
  return {
    schemaVersion: 11,
    texts: [
      { id: 't1', title: 'Hallo Welt', content: 'Hallo Welt Text fuer Tests.', language: 'de', createdAt: NOW - 500000, updatedAt: NOW - 400000 },
      {
        id: 't2', title: 'Zweites Buch', content: '', language: 'de', format: 'epub',
        createdAt: NOW - 300000, updatedAt: NOW - 200000,
        chapters: [{ id: 'c1', title: 'Kapitel Eins', html: '<p>Erstes Kapitel.</p>' }],
      },
      { id: 't3', title: 'Hola Mundo', content: 'Hola mundo en espanol.', language: 'es', createdAt: NOW - 100000, updatedAt: NOW - 100000 },
    ],
    vocabulary,
    languages: [
      { id: 'de', name: 'German' }, { id: 'es', name: 'Spanish' }, { id: 'en', name: 'English' },
    ],
    settings: baseSettings(),
    preferences: basePreferences(),
    readingProgress: {},
    gamification,
    ...overrides,
  };
}

function makeCase(name, state, configOverrides) {
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const statePath = writeJson(path.join(dir, 'briklet_state.json'), state);
  const configPath = configOverrides === null
    ? path.join(dir, 'absent-config.json')
    : writeJson(path.join(dir, 'mcp-config.json'), validConfig(configOverrides));
  return { dir, statePath, configPath };
}

async function withServer(options, fn) {
  const server = createBrikletMcpServer(options);
  const client = new Client({ name: 'c2b-test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await fn(client);
  } finally {
    await client.close();
    await server.close();
  }
}

function serverOptionsFor(caseInfo, overrides = {}) {
  return {
    stateFile: caseInfo.statePath,
    configPath: caseInfo.configPath,
    now: NOW,
    ...overrides,
  };
}

async function call(client, name, args = {}) {
  return client.callTool({ name, arguments: args });
}

function payloadOf(result) {
  assert.notEqual(result.isError, true, `expected success, got: ${result.content?.[0]?.text}`);
  const payload = result.structuredContent ?? JSON.parse(result.content[0].text);
  assert.equal(payload.ok, true);
  return payload;
}

function errorPayloadOf(result) {
  assert.equal(result.isError, true, `expected error, got success: ${result.content?.[0]?.text}`);
  return JSON.parse(result.content[0].text);
}

function errorCodeOf(result) {
  return errorPayloadOf(result).error.code;
}

async function callExpectFailure(client, name, args = {}) {
  // F-2 (test oracle): keep the assertion OUTSIDE any try/catch so a
  // regression that makes a negative case succeed fails the suite loudly.
  const result = await call(client, name, args);
  assert.equal(result.isError, true, `expected failure for ${name}, got: ${result.content?.[0]?.text}`);
  return result;
}

async function preview(client, name, args, expectedRevision) {
  const payload = payloadOf(await call(client, name, { ...args, expectedRevision }));
  assert.equal(payload.preview, true, `expected preview, got: ${JSON.stringify(payload)}`);
  assert.equal(payload.requiresConfirmation, true);
  assert.equal(typeof payload.confirmationToken, 'string');
  assert.ok(payload.confirmationToken.length >= 20);
  assert.equal(typeof payload.expiresAt, 'number');
  assert.deepEqual(payload.validation, { ok: true });
  assert.equal(payload.wouldChange.trust, 'untrusted_data');
  return payload;
}

async function confirm(client, name, args, token, expectedRevision) {
  return payloadOf(await call(client, name, {
    ...args, expectedRevision, confirm: true, confirmationToken: token,
  }));
}

function auditPathFor(caseInfo) {
  return path.join(caseInfo.dir, AUDIT_FILE_NAME);
}

function readAuditEntries(caseInfo) {
  const auditPath = auditPathFor(caseInfo);
  if (!fs.existsSync(auditPath)) return [];
  const text = fs.readFileSync(auditPath, 'utf8');
  if (text.length === 0) return [];
  return text.trimEnd().split('\n').map((line) => JSON.parse(line));
}

function assertAuditVerifies(caseInfo) {
  const result = verifyAuditLog(auditPathFor(caseInfo));
  assert.equal(result.ok, true, `audit should verify: ${JSON.stringify(result)}`);
  return result;
}

function sleepMs(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

// --- Tool surface (C-G02 / B-G08) ---

test('C-G02/B-G08 default mode lists exactly 12 tools; --read-only lists exactly 8', async () => {
  const caseInfo = makeCase('surface', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort());
    for (const tool of tools) {
      assert.ok(String(tool.description).includes('untrusted data'), `${tool.name} missing untrusted warning`);
      assert.equal(tool.inputSchema?.additionalProperties, false, `${tool.name} schema must forbid extra fields`);
    }
    const writeNames = tools.filter((t) => WRITE_TOOL_NAMES.includes(t.name)).map((t) => t.name);
    assert.deepEqual(writeNames.sort(), [...WRITE_TOOL_NAMES].sort());
    assert.equal(
      tools.some((t) => /delete|clear|reset|bulk|import/i.test(t.name)),
      false,
      'no destructive/bulk tool may exist',
    );
  });
  await withServer(serverOptionsFor(caseInfo, { readOnly: true }), async (client) => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [...READ_TOOL_NAMES].sort());
    const before = stateSnapshot(caseInfo.statePath);
    await callExpectFailure(client, 'add_vocabulary', {
      word: 'neu', language: 'de', translation: 'new', expectedRevision: before.sha256,
    });
    assertStateUnchanged(before, caseInfo.statePath);
  });
});

// --- C-G01 write opt-in ---

test('C-G01 writeEnabled false/absent denies before state access; absent/malformed config creates no files', async () => {
  const off = makeCase('wo-off', baseState(), { writeEnabled: false });
  const offBefore = stateSnapshot(off.statePath);
  await withServer(serverOptionsFor(off), async (client) => {
    const args = { word: 'neu', language: 'de', translation: 'new', expectedRevision: offBefore.sha256 };
    assert.equal(errorCodeOf(await call(client, 'add_vocabulary', args)), 'WRITE_DISABLED');
    assert.equal(errorCodeOf(await call(client, 'submit_review_result', {
      id: 'id-erklaeren', correct: true, expectedRevision: offBefore.sha256,
    })), 'WRITE_DISABLED');
  });
  assertStateUnchanged(offBefore, off.statePath);
  // Denials against a valid enabled config are audited (C-G06).
  const entries = readAuditEntries(off);
  assert.ok(entries.length >= 2);
  assert.ok(entries.every((e) => e.outcome === 'denied' && e.errorCode === 'WRITE_DISABLED'));
  assertAuditVerifies(off);

  const missingKey = makeCase('wo-missing', baseState());
  const cfg = JSON.parse(fs.readFileSync(missingKey.configPath, 'utf8'));
  delete cfg.writeEnabled;
  writeJson(missingKey.configPath, cfg);
  const missingBefore = stateSnapshot(missingKey.statePath);
  await withServer(serverOptionsFor(missingKey), async (client) => {
    assert.equal(errorCodeOf(await call(client, 'add_text', {
      title: 'T', language: 'de', content: 'Text', expectedRevision: missingBefore.sha256,
    })), 'WRITE_DISABLED');
  });
  assertStateUnchanged(missingBefore, missingKey.statePath);

  const absent = makeCase('wo-absent', baseState(), null);
  const absentBefore = stateSnapshot(absent.statePath);
  await withServer(serverOptionsFor(absent), async (client) => {
    assert.equal(errorCodeOf(await call(client, 'add_vocabulary', {
      word: 'neu', language: 'de', translation: 'new', expectedRevision: absentBefore.sha256,
    })), 'MCP_DISABLED');
  });
  assertStateUnchanged(absentBefore, absent.statePath);
  assert.deepEqual(fs.readdirSync(absent.dir).sort(), ['briklet_state.json'], 'disabled MCP must create no files');

  const malformed = makeCase('wo-malformed', baseState());
  writeFile(malformed.configPath, '{not json');
  const malformedBefore = stateSnapshot(malformed.statePath);
  await withServer(serverOptionsFor(malformed), async (client) => {
    assert.equal(errorCodeOf(await call(client, 'add_vocabulary', {
      word: 'neu', language: 'de', translation: 'new', expectedRevision: malformedBefore.sha256,
    })), 'CONFIG_INVALID');
  });
  assertStateUnchanged(malformedBefore, malformed.statePath);
  assert.equal(fs.existsSync(auditPathFor(malformed)), false, 'invalid config must create no audit file');
});

// --- add_vocabulary happy path + preview integrity ---

test('add_vocabulary preview writes nothing and issues a token; confirm commits exactly one entry', async () => {
  const caseInfo = makeCase('add-vocab', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev0 = sha256Of(caseInfo.statePath);
    const before = stateSnapshot(caseInfo.statePath);
    const args = {
      word: 'laufen', language: 'de', translation: 'to run', definition: 'rennen',
      tags: ['verb'], usageContext: 'Ich laufe.', parentId: 'id-erklaeren',
      forms: [{ form: 'läuft', context: 'ctx' }, { form: 'LÄUFT' }],
      sourceTextId: 't1',
    };
    const prev = await preview(client, 'add_vocabulary', args, rev0);
    assert.equal(prev.revision, rev0);
    const would = prev.wouldChange.data;
    assert.equal(would.entry.word, 'laufen');
    assert.equal(would.entry.status, 'learning-1');
    assert.equal(would.entry.parentId, 'id-erklaeren');
    assert.equal(would.entry.parentWord, 'erklären');
    assert.equal(would.entry.forms.length, 1, 'forms must be folded-deduped');
    assertStateUnchanged(before, caseInfo.statePath);
    assert.equal(fs.existsSync(path.join(caseInfo.dir, '.briklet.lock')), false, 'preview must not take the lock');
    // Audit: one preview entry, metadata only.
    let entries = readAuditEntries(caseInfo);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].outcome, 'preview');
    assert.equal(entries[0].tool, 'add_vocabulary');
    const auditText = fs.readFileSync(auditPathFor(caseInfo), 'utf8');
    assert.ok(!auditText.includes('laufen'), 'audit must not contain learner bodies');
    assert.ok(!auditText.includes(prev.confirmationToken), 'audit must not contain the token');
    assertAuditVerifies(caseInfo);

    const applied = await confirm(client, 'add_vocabulary', args, prev.confirmationToken, rev0);
    assert.equal(applied.applied, true);
    assert.notEqual(applied.revision, rev0);
    assert.equal(applied.revision, sha256Of(caseInfo.statePath));
    const state = readStateFile(caseInfo.statePath);
    const stored = state.vocabulary[vocabularyKey('laufen', 'de')];
    assert.ok(stored, 'new entry stored under the vocabulary key');
    assert.match(stored.id, /^[0-9a-f]{8}-[0-9a-f-]{27,}$/);
    assert.equal(applied.data.data.entry.id, stored.id);
    assert.equal(stored.status, 'learning-1');
    assert.equal(stored.createdAt, NOW);
    assert.equal(stored.updatedAt, NOW);
    assert.equal(stored.parentId, 'id-erklaeren');
    assert.equal(stored.parentWord, 'erklären');
    assert.equal(stored.forms.length, 1);
    assert.equal(stored.forms[0].addedAt, NOW);
    assert.equal('dueAt' in stored, false, 'new entry must carry no SRS fields');
    assert.equal('repetitions' in stored, false);
    assert.equal(state.vocabulary[vocabularyKey('erklären', 'de')].updatedAt, NOW - 90000, 'parent untouched');
    entries = readAuditEntries(caseInfo);
    assert.deepEqual(entries.map((e) => e.outcome), ['preview', 'applied']);
    assert.equal(entries[1].revisionBefore, rev0);
    assert.equal(entries[1].revisionAfter, applied.revision);
    assert.deepEqual(entries[1].targetIds, [stored.id]);
    assertAuditVerifies(caseInfo);
    assert.equal(fs.statSync(auditPathFor(caseInfo)).mode & 0o777, 0o600);
    assert.equal(fs.statSync(caseInfo.statePath).mode & 0o777, 0o600);
    assert.equal(fs.existsSync(path.join(caseInfo.dir, '.briklet.lock')), false, 'lock released after commit');
    assert.ok(fs.readdirSync(caseInfo.dir).every((f) => !f.endsWith('.tmp')), 'no temp files left behind');
  });
});

test('add_vocabulary validation matrix: duplicates, parents, source text, forbidden keys, secrets', async () => {
  const caseInfo = makeCase('add-vocab-matrix', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = () => sha256Of(caseInfo.statePath);
    const before = stateSnapshot(caseInfo.statePath);

    const dup = errorPayloadOf(await call(client, 'add_vocabulary', {
      word: 'ERKLÄREN', language: 'de', translation: 'to explain', expectedRevision: rev(),
    }));
    assert.equal(dup.error.code, 'DUPLICATE_ENTRY');
    assert.equal(dup.error.details.id, 'id-erklaeren');

    // Same spelling in a different language is a different entry: preview ok.
    const esPrev = await preview(client, 'add_vocabulary', {
      word: 'erklären', language: 'es', translation: 'explicar',
    }, rev());
    assert.equal(esPrev.preview, true);

    const parentMissing = await call(client, 'add_vocabulary', {
      word: 'neuwort', language: 'de', translation: 'new word', parentId: 'id-ghost', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(parentMissing), 'PARENT_NOT_FOUND');

    const parentCross = await call(client, 'add_vocabulary', {
      word: 'neuwort', language: 'de', translation: 'new word', parentId: 'id-casa', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(parentCross), 'PARENT_NOT_FOUND');

    const sourceMissing = await call(client, 'add_vocabulary', {
      word: 'neuwort', language: 'de', translation: 'new word', sourceTextId: 'ghost', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(sourceMissing), 'NOT_FOUND');

    const sourceCross = await call(client, 'add_vocabulary', {
      word: 'neuwort', language: 'es', translation: 'new word', sourceTextId: 't1', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(sourceCross), 'NOT_FOUND');

    const forbiddenWord = await call(client, 'add_vocabulary', {
      word: '__proto__', language: 'de', translation: 'x', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(forbiddenWord), 'VALIDATION_ERROR');

    const blankWord = await call(client, 'add_vocabulary', {
      word: '   ', language: 'de', translation: 'x', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(blankWord), 'VALIDATION_ERROR');

    const blankTranslation = await call(client, 'add_vocabulary', {
      word: 'neuwort', language: 'de', translation: '  ', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(blankTranslation), 'VALIDATION_ERROR');

    const badLanguage = await call(client, 'add_vocabulary', {
      word: 'neuwort', language: 'fr', translation: 'x', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(badLanguage), 'LANGUAGE_NOT_ALLOWED');

    // Unknown fields and oversized arrays die at the strict schema.
    await callExpectFailure(client, 'add_vocabulary', {
      word: 'neuwort', language: 'de', translation: 'x', expectedRevision: rev(), evil: 1,
    });
    await callExpectFailure(client, 'add_vocabulary', {
      word: 'neuwort', language: 'de', translation: 'x',
      tags: Array.from({ length: 21 }, (_, i) => `t${i}`), expectedRevision: rev(),
    });
    // F-2: top-level own __proto__ sent through the SDK is either rejected or
    // stripped by the protocol-layer record parse before the handler (inert
    // preview only). Full persistence checks + the direct handler guard live
    // in the dedicated F-2 test below.
    const protoArgs = JSON.parse('{"word":"neuwort","language":"de","translation":"x","expectedRevision":"abc","__proto__":{"p":1}}');
    protoArgs.expectedRevision = rev();
    const protoResult = await call(client, 'add_vocabulary', protoArgs);
    assert.equal({}.p, undefined, 'prototype must stay clean');
    assert.equal(Object.prototype.p, undefined, 'Object.prototype has no polluted key');
    if (protoResult.isError === true) {
      const protoErr = JSON.parse(protoResult.content[0].text);
      assert.ok(protoErr?.error?.code, 'rejected top-level own __proto__ returns a structured error code');
    } else {
      const protoPayload = payloadOf(protoResult);
      assert.equal(protoPayload.preview, true, 'top-level own __proto__ stripped before handler → inert preview only');
      assert.ok(
        !protoResult.content[0].text.includes('"__proto__"') && !protoResult.content[0].text.includes('polluted'),
        'top-level own __proto__ payload is not echoed',
      );
    }
    const stateAfterProto = fs.readFileSync(caseInfo.statePath, 'utf8');
    assert.ok(
      !stateAfterProto.includes('"__proto__"') && !stateAfterProto.includes('polluted'),
      'zero __proto__/polluted keys persisted from top-level own __proto__',
    );

    // Secret-shaped input is rejected, never stored, echoed, or audited.
    const canaryResult = await call(client, 'add_vocabulary', {
      word: 'neuwort', language: 'de', translation: CANARY, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(canaryResult), 'SECRET_DETECTED');
    assert.ok(!canaryResult.content[0].text.includes(CANARY));
    assert.ok(!fs.readFileSync(auditPathFor(caseInfo), 'utf8').includes(CANARY));

    assertStateUnchanged(before, caseInfo.statePath);
    assertAuditVerifies(caseInfo);
  });
});

// --- update_vocabulary ---

test('update_vocabulary commits only the target, preserves SRS, clears and re-links parents', async () => {
  const caseInfo = makeCase('update-vocab', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = () => sha256Of(caseInfo.statePath);
    const childKey = vocabularyKey('erklärt', 'de');
    const parentKey = vocabularyKey('erklären', 'de');

    // Update child translation + definition; parent and child SRS untouched.
    let prev = await preview(client, 'update_vocabulary', {
      id: 'id-erklaert', changes: { translation: 'explains (updated)', definition: 'sagt aus' },
    }, rev());
    let applied = await confirm(client, 'update_vocabulary', {
      id: 'id-erklaert', changes: { translation: 'explains (updated)', definition: 'sagt aus' },
    }, prev.confirmationToken, rev());
    assert.equal(applied.applied, true);
    let state = readStateFile(caseInfo.statePath);
    assert.equal(state.vocabulary[childKey].translation, 'explains (updated)');
    assert.equal(state.vocabulary[childKey].definition, 'sagt aus');
    assert.equal(state.vocabulary[childKey].repetitions, 1);
    assert.equal(state.vocabulary[childKey].interval, 1);
    assert.equal(state.vocabulary[childKey].updatedAt, NOW);
    assert.equal(state.vocabulary[parentKey].translation, 'to explain');
    assert.equal(state.vocabulary[parentKey].updatedAt, NOW - 90000);

    // Status change on the parent must not propagate to the child (D3).
    prev = await preview(client, 'update_vocabulary', {
      id: 'id-erklaeren', changes: { status: 'known' },
    }, rev());
    await confirm(client, 'update_vocabulary', {
      id: 'id-erklaeren', changes: { status: 'known' },
    }, prev.confirmationToken, rev());
    state = readStateFile(caseInfo.statePath);
    assert.equal(state.vocabulary[parentKey].status, 'known');
    assert.equal(state.vocabulary[childKey].status, 'learning-2', 'child status must not follow the parent');

    // Clear parent link with null.
    prev = await preview(client, 'update_vocabulary', {
      id: 'id-erklaert', changes: { parentId: null },
    }, rev());
    await confirm(client, 'update_vocabulary', {
      id: 'id-erklaert', changes: { parentId: null },
    }, prev.confirmationToken, rev());
    state = readStateFile(caseInfo.statePath);
    assert.equal('parentId' in state.vocabulary[childKey], false);
    assert.equal('parentWord' in state.vocabulary[childKey], false);

    // Re-link to the same parent mirrors parentWord.
    prev = await preview(client, 'update_vocabulary', {
      id: 'id-erklaert', changes: { parentId: 'id-erklaeren' },
    }, rev());
    await confirm(client, 'update_vocabulary', {
      id: 'id-erklaert', changes: { parentId: 'id-erklaeren' },
    }, prev.confirmationToken, rev());
    state = readStateFile(caseInfo.statePath);
    assert.equal(state.vocabulary[childKey].parentId, 'id-erklaeren');
    assert.equal(state.vocabulary[childKey].parentWord, 'erklären');

    // Clear definition with null; set usageContext then clear it.
    prev = await preview(client, 'update_vocabulary', {
      id: 'id-erklaert', changes: { definition: null, usageContext: 'im Satz' },
    }, rev());
    await confirm(client, 'update_vocabulary', {
      id: 'id-erklaert', changes: { definition: null, usageContext: 'im Satz' },
    }, prev.confirmationToken, rev());
    state = readStateFile(caseInfo.statePath);
    assert.equal('definition' in state.vocabulary[childKey], false);
    assert.equal(state.vocabulary[childKey].usageContext, 'im Satz');

    assertAuditVerifies(caseInfo);
  });
});

test('update_vocabulary validation: cycles, cross-language parent, missing entry, empty/SRS changes', async () => {
  const caseInfo = makeCase('update-matrix', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = () => sha256Of(caseInfo.statePath);
    const before = stateSnapshot(caseInfo.statePath);

    const cycle = await call(client, 'update_vocabulary', {
      id: 'id-erklaeren', changes: { parentId: 'id-erklaert' }, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(cycle), 'CYCLE_DETECTED');

    const self = await call(client, 'update_vocabulary', {
      id: 'id-erklaeren', changes: { parentId: 'id-erklaeren' }, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(self), 'CYCLE_DETECTED');

    const cross = await call(client, 'update_vocabulary', {
      id: 'id-erklaeren', changes: { parentId: 'id-casa' }, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(cross), 'PARENT_NOT_FOUND');

    const ghostParent = await call(client, 'update_vocabulary', {
      id: 'id-erklaeren', changes: { parentId: 'id-ghost' }, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(ghostParent), 'PARENT_NOT_FOUND');

    const missing = await call(client, 'update_vocabulary', {
      id: 'id-ghost', changes: { translation: 'x' }, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(missing), 'NOT_FOUND');

    const emptyChanges = await call(client, 'update_vocabulary', {
      id: 'id-erklaeren', changes: {}, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(emptyChanges), 'VALIDATION_ERROR');

    const emptyTranslation = await call(client, 'update_vocabulary', {
      id: 'id-erklaeren', changes: { translation: '   ' }, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(emptyTranslation), 'VALIDATION_ERROR');

    // SRS fields and identity fields are not writable through changes.
    await callExpectFailure(client, 'update_vocabulary', {
      id: 'id-erklaeren', changes: { repetitions: 9 }, expectedRevision: rev(),
    });
    await callExpectFailure(client, 'update_vocabulary', {
      id: 'id-erklaeren', changes: { word: 'hack' }, expectedRevision: rev(),
    });
    await callExpectFailure(client, 'update_vocabulary', {
      id: 'id-erklaeren', changes: { createdAt: 0 }, expectedRevision: rev(),
    });
    // F-2: nested own __proto__ / constructor in changes are rejected.
    const nestedProtoArgs = JSON.parse(`{"id":"id-erklaeren","changes":{"__proto__":{"polluted":true}},"expectedRevision":"${rev()}"}`);
    await callExpectFailure(client, 'update_vocabulary', nestedProtoArgs);
    const nestedCtorArgs = JSON.parse(`{"id":"id-erklaeren","changes":{"constructor":{"polluted":true}},"expectedRevision":"${rev()}"}`);
    await callExpectFailure(client, 'update_vocabulary', nestedCtorArgs);
    assert.equal({}.polluted, undefined, 'nested forbidden keys leave Object.prototype clean');
    assert.equal(Object.prototype.polluted, undefined, 'Object.prototype has no polluted field');

    assertStateUnchanged(before, caseInfo.statePath);
  });
});

test('F-2 top-level own __proto__ is inert or rejected; direct handler guard rejects raw forbidden keys', async () => {
  // Handler-level guard on raw JSON-parsed own-__proto__ / nested objects.
  const rawOwnProto = JSON.parse('{"word":"x","language":"de","translation":"y","__proto__":{"polluted":true}}');
  assert.throws(
    () => assertNoForbiddenKeys(rawOwnProto),
    (err) => err && err.code === 'VALIDATION_ERROR',
    'assertNoForbiddenKeys rejects a raw own __proto__ object',
  );
  const rawNestedCtor = JSON.parse('{"changes":{"constructor":1}}');
  assert.throws(
    () => assertNoForbiddenKeys(rawNestedCtor),
    (err) => err && err.code === 'VALIDATION_ERROR',
    'assertNoForbiddenKeys rejects a raw nested own constructor',
  );
  assert.equal({}.polluted, undefined, 'Object.prototype stays clean after direct guard checks');

  const caseInfo = makeCase('top-level-own-proto', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const before = stateSnapshot(caseInfo.statePath);
    const rev0 = before.sha256;
    const rawJson = `{"word":"neuproto","language":"de","translation":"new","expectedRevision":"${rev0}","__proto__":{"polluted":true}}`;
    const args = JSON.parse(rawJson);
    let result;
    try {
      result = await call(client, 'add_vocabulary', args);
    } catch (err) {
      // Protocol-level rejection is acceptable; assert no side effects below.
      result = { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'PROTOCOL_REJECTED' } }) }] };
    }
    assert.equal({}.polluted, undefined, 'Object.prototype clean after SDK top-level own __proto__ call');
    const diskAfterCall = fs.readFileSync(caseInfo.statePath, 'utf8');
    assert.ok(
      !diskAfterCall.includes('"__proto__"') && !diskAfterCall.includes('polluted'),
      'preview/attempt persists zero forbidden or polluted keys',
    );
    if (result.isError === true) {
      const errPayload = JSON.parse(result.content[0].text);
      assert.ok(errPayload?.error?.code, 'rejection returns a structured error code');
      assertStateUnchanged(before, caseInfo.statePath);
    } else {
      const prev = payloadOf(result);
      assert.equal(prev.preview, true, 'SDK strips top-level own __proto__ into an inert preview');
      const applied = await confirm(client, 'add_vocabulary', {
        word: 'neuproto', language: 'de', translation: 'new',
      }, prev.confirmationToken, sha256Of(caseInfo.statePath));
      assert.equal(applied.applied, true, 'legitimate confirm still commits');
      const state = readStateFile(caseInfo.statePath);
      const key = vocabularyKey('neuproto', 'de');
      assert.ok(state.vocabulary[key], 'legitimate entry persisted');
      assert.equal(Object.prototype.hasOwnProperty.call(state.vocabulary, '__proto__'), false, 'no own __proto__ vocabulary key persisted');
      const proto = Object.getPrototypeOf(state.vocabulary);
      assert.ok(proto === Object.prototype || proto === null, 'persisted vocabulary has a clean prototype');
      assert.ok(!('polluted' in state) && !('polluted' in state.vocabulary[key]), 'no polluted data persisted');
      assert.equal({}.polluted, undefined, 'Object.prototype remains clean after confirm');
    }
  });
});

// --- add_text ---

test('add_text commits content and chapters; preview mirrors appear nowhere with bodies', async () => {
  const caseInfo = makeCase('add-text', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = () => sha256Of(caseInfo.statePath);
    const MARKER = 'MARKERBODY-UNIQUE-12345';
    const before = stateSnapshot(caseInfo.statePath);
    const vocabBefore = JSON.stringify(readStateFile(caseInfo.statePath).vocabulary);

    const prev = await preview(client, 'add_text', {
      title: 'Neues Kapitelbuch', language: 'de', author: 'Autor',
      sourceUrl: 'https://example.com/book',
      chapters: [
        { title: 'Eins', html: `<p>${MARKER}</p>` },
        { title: 'Zwei', html: '<p>Zwei Text.</p>' },
      ],
    }, rev());
    assert.equal(prev.wouldChange.data.text.format, 'epub');
    assert.equal(prev.wouldChange.data.text.chapterCount, 2);
    assert.ok(!JSON.stringify(prev).includes(MARKER), 'preview must not echo chapter html');
    assert.ok(!fs.existsSync(auditPathFor(caseInfo)) || !fs.readFileSync(auditPathFor(caseInfo), 'utf8').includes(MARKER));
    assertStateUnchanged(before, caseInfo.statePath);

    const applied = await confirm(client, 'add_text', {
      title: 'Neues Kapitelbuch', language: 'de', author: 'Autor',
      sourceUrl: 'https://example.com/book',
      chapters: [
        { title: 'Eins', html: `<p>${MARKER}</p>` },
        { title: 'Zwei', html: '<p>Zwei Text.</p>' },
      ],
    }, prev.confirmationToken, rev());
    assert.equal(applied.applied, true);
    let state = readStateFile(caseInfo.statePath);
    assert.equal(state.texts.length, 4);
    const added = state.texts.find((t) => t.title === 'Neues Kapitelbuch');
    assert.ok(added);
    assert.equal(added.format, 'epub');
    assert.equal(added.content, '');
    assert.equal(added.chapters.length, 2);
    assert.ok(added.chapters.every((c) => typeof c.id === 'string' && c.id.length > 0));
    assert.notEqual(added.chapters[0].id, added.chapters[1].id);
    assert.equal(added.chapters[0].html, `<p>${MARKER}</p>`);
    assert.equal(added.createdAt, NOW);
    assert.equal(JSON.stringify(state.vocabulary), vocabBefore, 'vocabulary untouched by add_text');
    assert.ok(!fs.readFileSync(auditPathFor(caseInfo), 'utf8').includes(MARKER), 'audit must not contain bodies');

    // Plain content text + control-stripped title.
    const prev2 = await preview(client, 'add_text', {
      title: 'Bad\u0007Title ', language: 'es', content: `Hola ${MARKER}`,
    }, rev());
    const applied2 = await confirm(client, 'add_text', {
      title: 'Bad\u0007Title ', language: 'es', content: `Hola ${MARKER}`,
    }, prev2.confirmationToken, rev());
    assert.equal(applied2.applied, true);
    state = readStateFile(caseInfo.statePath);
    const flat = state.texts.find((t) => t.title === 'BadTitle');
    assert.ok(flat, 'title must be control-stripped and trimmed');
    assert.equal(flat.format, 'text');
    assert.equal(flat.content, `Hola ${MARKER}`);
    assertAuditVerifies(caseInfo);
  });
});

test('add_text validation: needs body, caps, url scheme, language allowlist', async () => {
  const caseInfo = makeCase('add-text-matrix', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = () => sha256Of(caseInfo.statePath);
    const before = stateSnapshot(caseInfo.statePath);

    const noBody = await call(client, 'add_text', {
      title: 'Leer', language: 'de', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(noBody), 'VALIDATION_ERROR');

    const badUrl = await call(client, 'add_text', {
      title: 'T', language: 'de', content: 'Text', sourceUrl: 'ftp://example.com/x', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(badUrl), 'VALIDATION_ERROR');

    const notUrl = await call(client, 'add_text', {
      title: 'T', language: 'de', content: 'Text', sourceUrl: 'not a url', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(notUrl), 'VALIDATION_ERROR');

    const badLang = await call(client, 'add_text', {
      title: 'T', language: 'fr', content: 'Text', expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(badLang), 'LANGUAGE_NOT_ALLOWED');

    const hugeHtml = Array.from({ length: 8 }, () => 'x'.repeat(200000));
    const capped = await call(client, 'add_text', {
      title: 'Gross', language: 'de', expectedRevision: rev(),
      chapters: hugeHtml.map((html, i) => ({ title: `K${i}`, html })),
    });
    assert.equal(errorCodeOf(capped), 'VALIDATION_ERROR');

    await callExpectFailure(client, 'add_text', {
      title: 'T', language: 'de', content: 'x'.repeat(200001), expectedRevision: rev(),
    });
    await callExpectFailure(client, 'add_text', {
      title: 'T', language: 'de', expectedRevision: rev(), chapters: [],
    });

    assertStateUnchanged(before, caseInfo.statePath);
  });
});

// --- submit_review_result ---

test('submit_review_result applies shared SRS + ladder to the target only', async () => {
  const caseInfo = makeCase('submit-review', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = () => sha256Of(caseInfo.statePath);
    const key = vocabularyKey('erklären', 'de');
    const beforeState = readStateFile(caseInfo.statePath);
    const targetBefore = beforeState.vocabulary[key];
    const expectedSrs = applySrs(targetBefore, true, NOW);
    const expectedStatus = nextLearningStatus(targetBefore.status, true);

    const prev = await preview(client, 'submit_review_result', { id: 'id-erklaeren', correct: true }, rev());
    assert.equal(prev.wouldChange.data.after.status, expectedStatus);
    assert.equal(prev.wouldChange.data.after.repetitions, expectedSrs.repetitions);
    const before = stateSnapshot(caseInfo.statePath);
    assertStateUnchanged(before, caseInfo.statePath);

    const applied = await confirm(client, 'submit_review_result', {
      id: 'id-erklaeren', correct: true,
    }, prev.confirmationToken, rev());
    assert.equal(applied.applied, true);
    const state = readStateFile(caseInfo.statePath);
    const target = state.vocabulary[key];
    assert.equal(target.repetitions, expectedSrs.repetitions);
    assert.equal(target.interval, expectedSrs.interval);
    assert.equal(target.easeFactor, expectedSrs.easeFactor);
    assert.equal(target.dueAt, expectedSrs.dueAt);
    assert.equal(target.lastReviewedAt, NOW);
    assert.equal(target.status, expectedStatus);
    assert.equal(target.updatedAt, NOW);
    assert.equal(target.word, targetBefore.word);
    assert.equal(target.translation, targetBefore.translation);
    // Every other entry and the gamification block keep their values.
    for (const [otherKey, otherBefore] of Object.entries(beforeState.vocabulary)) {
      if (otherKey === key) continue;
      assert.equal(state.vocabulary[otherKey].status, otherBefore.status, `${otherKey} status changed`);
      assert.equal(state.vocabulary[otherKey].updatedAt, otherBefore.updatedAt, `${otherKey} updatedAt changed`);
    }
    assert.equal(state.gamification.xp.total, beforeState.gamification.xp.total);
    assert.equal(state.gamification.streak.current, beforeState.gamification.streak.current);

    // Incorrect answer on the child demotes and resets per applySrs.
    const childKey = vocabularyKey('erklärt', 'de');
    const childBefore = readStateFile(caseInfo.statePath).vocabulary[childKey];
    const expectedIncorrect = applySrs(childBefore, false, NOW);
    const prev2 = await preview(client, 'submit_review_result', { id: 'id-erklaert', correct: false }, rev());
    await confirm(client, 'submit_review_result', { id: 'id-erklaert', correct: false }, prev2.confirmationToken, rev());
    const childAfter = readStateFile(caseInfo.statePath).vocabulary[childKey];
    assert.equal(childAfter.repetitions, expectedIncorrect.repetitions);
    assert.equal(childAfter.dueAt, expectedIncorrect.dueAt);
    assert.equal(childAfter.status, nextLearningStatus(childBefore.status, false));
    assert.equal(childAfter.parentId, 'id-erklaeren', 'parent link preserved');
    assertAuditVerifies(caseInfo);
  });
});

test('C-G05 submit_review_result binds the preview clock into commit (mutable clock)', async () => {
  const caseInfo = makeCase('submit-clock-mutable', baseState());
  let clock = NOW;
  await withServer(serverOptionsFor(caseInfo, { now: () => clock }), async (client) => {
    const rev0 = sha256Of(caseInfo.statePath);
    const prev = await preview(client, 'submit_review_result', { id: 'id-erklaeren', correct: true }, rev0);
    const previewReviewedAt = prev.wouldChange.data.reviewedAt;
    const previewDueAt = prev.wouldChange.data.after.dueAt;
    assert.equal(previewReviewedAt, NOW, 'preview reviewedAt uses the preview clock');
    assert.equal(prev.wouldChange.data.after.lastReviewedAt, previewReviewedAt, 'preview after.lastReviewedAt matches reviewedAt');

    clock += 5000; // advance between preview and confirm with reviewedAt omitted
    const applied = await confirm(client, 'submit_review_result', { id: 'id-erklaeren', correct: true }, prev.confirmationToken, rev0);
    assert.equal(applied.data.data.entry.lastReviewedAt, previewReviewedAt, 'committed lastReviewedAt equals previewed reviewedAt');
    assert.equal(applied.data.data.entry.dueAt, previewDueAt, 'committed dueAt equals previewed after.dueAt');
    const stored = readStateFile(caseInfo.statePath).vocabulary[vocabularyKey('erklären', 'de')];
    assert.equal(stored.lastReviewedAt, previewReviewedAt, 'stored lastReviewedAt equals previewed reviewedAt');
    assert.equal(stored.dueAt, previewDueAt, 'stored dueAt equals previewed after.dueAt');
    assert.equal(stored.updatedAt, previewReviewedAt, 'stored updatedAt uses the bound preview clock');
    assertAuditVerifies(caseInfo);
  });
});

test('C-G05 submit_review_result preview equals commit on real Date.now clock', async () => {
  const caseInfo = makeCase('submit-clock-real', baseState());
  await withServer(serverOptionsFor(caseInfo, { now: undefined }), async (client) => {
    const rev0 = sha256Of(caseInfo.statePath);
    const prev = await preview(client, 'submit_review_result', { id: 'id-erklaeren', correct: true }, rev0);
    const previewReviewedAt = prev.wouldChange.data.reviewedAt;
    const previewDueAt = prev.wouldChange.data.after.dueAt;
    await sleepMs(35); // real clock advances between preview and confirm
    const applied = await confirm(client, 'submit_review_result', { id: 'id-erklaeren', correct: true }, prev.confirmationToken, rev0);
    assert.equal(applied.data.data.entry.lastReviewedAt, previewReviewedAt, 'real clock: committed lastReviewedAt equals preview');
    assert.equal(applied.data.data.entry.dueAt, previewDueAt, 'real clock: committed dueAt equals preview');
    const stored = readStateFile(caseInfo.statePath).vocabulary[vocabularyKey('erklären', 'de')];
    assert.equal(stored.lastReviewedAt, previewReviewedAt, 'real clock: stored lastReviewedAt equals preview');
    assert.equal(stored.dueAt, previewDueAt, 'real clock: stored dueAt equals preview');
    assert.equal(stored.updatedAt, previewReviewedAt, 'real clock: stored updatedAt equals preview clock');
    assertAuditVerifies(caseInfo);
  });
});

test('submit_review_result validation: reviewedAt window, ignore status, missing id, stale replay', async () => {
  const caseInfo = makeCase('submit-matrix', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = () => sha256Of(caseInfo.statePath);
    const before = stateSnapshot(caseInfo.statePath);

    const ghost = await call(client, 'submit_review_result', {
      id: 'id-ghost', correct: true, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(ghost), 'NOT_FOUND');

    const ignored = await call(client, 'submit_review_result', {
      id: 'id-ignoriert', correct: true, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(ignored), 'VALIDATION_ERROR');

    const backdated = await call(client, 'submit_review_result', {
      id: 'id-erklaeren', correct: true, reviewedAt: NOW - 2 * 86400000, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(backdated), 'VALIDATION_ERROR');

    const future = await call(client, 'submit_review_result', {
      id: 'id-erklaeren', correct: true, reviewedAt: NOW + 10 * 60 * 1000, expectedRevision: rev(),
    });
    assert.equal(errorCodeOf(future), 'VALIDATION_ERROR');

    await callExpectFailure(client, 'submit_review_result', {
      id: 'id-erklaeren', correct: true, reviewedAt: NOW + 0.5, expectedRevision: rev(),
    });

    // Explicit in-window reviewedAt commits with that timestamp.
    const explicit = NOW - 3600000;
    const prev = await preview(client, 'submit_review_result', {
      id: 'id-erklaeren', correct: true, reviewedAt: explicit,
    }, rev());
    await confirm(client, 'submit_review_result', {
      id: 'id-erklaeren', correct: true, reviewedAt: explicit,
    }, prev.confirmationToken, rev());
    const target = readStateFile(caseInfo.statePath).vocabulary[vocabularyKey('erklären', 'de')];
    assert.equal(target.lastReviewedAt, explicit);

    // Replaying the same call shape with the pre-commit revision is stale.
    const replay = await call(client, 'submit_review_result', {
      id: 'id-erklaeren', correct: true, reviewedAt: explicit, expectedRevision: before.sha256,
    });
    assert.equal(errorCodeOf(replay), 'STALE_REVISION');
    assert.equal(errorPayloadOf(replay).error.details.currentRevision, sha256Of(caseInfo.statePath));
  });

  // The backdated/future/ignore attempts above wrote nothing before the
  // one explicit commit: only the final entry reflects reviewedAt.
  const finalTarget = readStateFile(caseInfo.statePath).vocabulary[vocabularyKey('erklären', 'de')];
  assert.equal(finalTarget.lastReviewedAt, NOW - 3600000);
});

// --- Token lifecycle (C-G05 / C-G07) ---

test('C-G05 token rules: required, preview-token rejected, tamper burns, reuse and restart fail', async () => {
  const caseInfo = makeCase('token-rules', baseState());
  let firstToken;
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = () => sha256Of(caseInfo.statePath);
    const args = { word: 'springen', language: 'de', translation: 'to jump' };
    const before = stateSnapshot(caseInfo.statePath);

    const noToken = await call(client, 'add_vocabulary', { ...args, expectedRevision: rev(), confirm: true });
    assert.equal(errorCodeOf(noToken), 'CONFIRMATION_REQUIRED');

    const withPreviewToken = await call(client, 'add_vocabulary', {
      ...args, expectedRevision: rev(), confirmationToken: 'whatever-token-value',
    });
    assert.equal(errorCodeOf(withPreviewToken), 'VALIDATION_ERROR');
    assertStateUnchanged(before, caseInfo.statePath);

    // Tampered payload burns the token: neither the tampered nor the
    // original retry may commit.
    const prev = await preview(client, 'add_vocabulary', args, rev());
    firstToken = prev.confirmationToken;
    const tampered = await call(client, 'add_vocabulary', {
      ...args, translation: 'CHANGED', expectedRevision: rev(), confirm: true, confirmationToken: firstToken,
    });
    assert.equal(errorCodeOf(tampered), 'CONFIRMATION_INVALID');
    const retry = await call(client, 'add_vocabulary', {
      ...args, expectedRevision: rev(), confirm: true, confirmationToken: firstToken,
    });
    assert.equal(errorCodeOf(retry), 'CONFIRMATION_INVALID');
    assertStateUnchanged(before, caseInfo.statePath);

    // Happy confirm, then reusing the consumed token at the new revision.
    const prev2 = await preview(client, 'add_vocabulary', args, rev());
    await confirm(client, 'add_vocabulary', args, prev2.confirmationToken, rev());
    const reuse = await call(client, 'add_vocabulary', {
      ...args, word: 'huepfen', expectedRevision: rev(), confirm: true, confirmationToken: prev2.confirmationToken,
    });
    // Payload differs too, but the consumed token must not validate either way.
    assert.ok(['CONFIRMATION_INVALID', 'STALE_REVISION'].includes(errorCodeOf(reuse)));
    const state = readStateFile(caseInfo.statePath);
    assert.ok(state.vocabulary[vocabularyKey('springen', 'de')], 'exactly the confirmed entry exists');
    assert.equal(state.vocabulary[vocabularyKey('huepfen', 'de')], undefined);
  });

  // Tokens are per-process memory: a restarted server cannot redeem one.
  const pending = makeCase('token-restart', baseState());
  let orphanToken;
  let orphanRev;
  await withServer(serverOptionsFor(pending), async (client) => {
    orphanRev = sha256Of(pending.statePath);
    const prev = await preview(client, 'add_vocabulary', {
      word: 'springen', language: 'de', translation: 'to jump',
    }, orphanRev);
    orphanToken = prev.confirmationToken;
  });
  await withServer(serverOptionsFor(pending), async (client) => {
    const result = await call(client, 'add_vocabulary', {
      word: 'springen', language: 'de', translation: 'to jump',
      expectedRevision: orphanRev, confirm: true, confirmationToken: orphanToken,
    });
    assert.equal(errorCodeOf(result), 'CONFIRMATION_INVALID');
    assert.equal(readStateFile(pending.statePath).vocabulary[vocabularyKey('springen', 'de')], undefined);
  });
});

test('C-G05/C-G07 expiry, stale revision, disable-between-preview-and-confirm, config-change invalidation', async () => {
  // Expiry with an injected mutable clock.
  {
    const caseInfo = makeCase('token-expiry', baseState());
    let clock = NOW;
    await withServer(serverOptionsFor(caseInfo, { now: () => clock }), async (client) => {
      const rev = sha256Of(caseInfo.statePath);
      const args = { word: 'springen', language: 'de', translation: 'to jump' };
      const prev = await preview(client, 'add_vocabulary', args, rev);
      clock = NOW + 6 * 60 * 1000;
      const expired = await call(client, 'add_vocabulary', {
        ...args, expectedRevision: rev, confirm: true, confirmationToken: prev.confirmationToken,
      });
      assert.equal(errorCodeOf(expired), 'CONFIRMATION_EXPIRED');
      assert.equal(readStateFile(caseInfo.statePath).vocabulary[vocabularyKey('springen', 'de')], undefined);
    });
  }

  const caseInfo = makeCase('token-revocations', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = () => sha256Of(caseInfo.statePath);
    const args = { word: 'klettern', language: 'de', translation: 'to climb' };
    const before = stateSnapshot(caseInfo.statePath);

    // Stale preview revision.
    const stale = await call(client, 'add_vocabulary', { ...args, expectedRevision: '0'.repeat(64) });
    assert.equal(errorCodeOf(stale), 'STALE_REVISION');
    assert.equal(errorPayloadOf(stale).error.details.currentRevision, before.sha256);

    // External save between preview and confirm -> STALE_REVISION, external wins.
    const prev = await preview(client, 'add_vocabulary', args, rev());
    const external = readStateFile(caseInfo.statePath);
    external.texts[0].title = 'Extern Gespeichert';
    writeJson(caseInfo.statePath, external);
    const externalRev = rev();
    const clash = await call(client, 'add_vocabulary', {
      ...args, expectedRevision: before.sha256, confirm: true, confirmationToken: prev.confirmationToken,
    });
    assert.equal(errorCodeOf(clash), 'STALE_REVISION');
    assert.equal(errorPayloadOf(clash).error.details.currentRevision, externalRev);
    assert.equal(readStateFile(caseInfo.statePath).texts[0].title, 'Extern Gespeichert');
    assert.equal(readStateFile(caseInfo.statePath).vocabulary[vocabularyKey('klettern', 'de')], undefined);

    // Disable (enabled:false) between preview and confirm.
    const prev2 = await preview(client, 'add_vocabulary', args, rev());
    const auditCountWhileEnabled = readAuditEntries(caseInfo).length;
    writeJson(caseInfo.configPath, validConfig({ enabled: false }));
    const disabled = await call(client, 'add_vocabulary', {
      ...args, expectedRevision: rev(), confirm: true, confirmationToken: prev2.confirmationToken,
    });
    assert.equal(errorCodeOf(disabled), 'MCP_DISABLED');
    assert.equal(readAuditEntries(caseInfo).length, auditCountWhileEnabled, 'disabled attempts create no audit');
    writeJson(caseInfo.configPath, validConfig());
    const afterReenable = await call(client, 'add_vocabulary', {
      ...args, expectedRevision: rev(), confirm: true, confirmationToken: prev2.confirmationToken,
    });
    assert.equal(errorCodeOf(afterReenable), 'CONFIRMATION_INVALID', 'disable must invalidate pending tokens');

    // writeEnabled flip between preview and confirm.
    const prev3 = await preview(client, 'add_vocabulary', args, rev());
    writeJson(caseInfo.configPath, validConfig({ writeEnabled: false }));
    const writesOff = await call(client, 'add_vocabulary', {
      ...args, expectedRevision: rev(), confirm: true, confirmationToken: prev3.confirmationToken,
    });
    assert.equal(errorCodeOf(writesOff), 'WRITE_DISABLED');
    writeJson(caseInfo.configPath, validConfig());
    const afterFlip = await call(client, 'add_vocabulary', {
      ...args, expectedRevision: rev(), confirm: true, confirmationToken: prev3.confirmationToken,
    });
    assert.equal(errorCodeOf(afterFlip), 'CONFIRMATION_INVALID');

    // Any config change (allowlist narrowing) invalidates via fingerprint.
    const prev4 = await preview(client, 'add_vocabulary', args, rev());
    writeJson(caseInfo.configPath, validConfig({ allowedLanguages: ['de', 'es'] }));
    const narrowed = await call(client, 'add_vocabulary', {
      ...args, expectedRevision: rev(), confirm: true, confirmationToken: prev4.confirmationToken,
    });
    assert.equal(errorCodeOf(narrowed), 'CONFIRMATION_INVALID');
    assert.equal(readStateFile(caseInfo.statePath).vocabulary[vocabularyKey('klettern', 'de')], undefined);
    assertAuditVerifies(caseInfo);
  });
});

// --- C-G06 audit chain behaviour at the tool boundary ---

test('C-G06 tampered audit chain blocks commit; world-writable audit stays untouched', async () => {
  const caseInfo = makeCase('audit-guard', baseState());
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = () => sha256Of(caseInfo.statePath);
    const args = { word: 'schwimmen', language: 'de', translation: 'to swim' };
    const prev = await preview(client, 'add_vocabulary', args, rev());
    assertAuditVerifies(caseInfo);

    // Tamper with the preview entry (JSON stays valid, hash breaks).
    const auditPath = auditPathFor(caseInfo);
    const original = fs.readFileSync(auditPath, 'utf8');
    fs.writeFileSync(auditPath, original.replace('"preview"', '"appliedpassword"'.replace('password', 'x')));
    fs.chmodSync(auditPath, 0o600);
    const check = verifyAuditLog(auditPath);
    assert.equal(check.ok, false);

    const before = stateSnapshot(caseInfo.statePath);
    const blocked = await call(client, 'add_vocabulary', {
      ...args, expectedRevision: rev(), confirm: true, confirmationToken: prev.confirmationToken,
    });
    assert.equal(errorCodeOf(blocked), 'AUDIT_INVALID');
    assertStateUnchanged(before, caseInfo.statePath);
  });

  const worldWritable = makeCase('audit-ww', baseState());
  await withServer(serverOptionsFor(worldWritable), async (client) => {
    const rev = sha256Of(worldWritable.statePath);
    const prev = await preview(client, 'add_vocabulary', {
      word: 'schwimmen', language: 'de', translation: 'to swim',
    }, rev);
    assert.equal(prev.preview, true);
    const auditPath = auditPathFor(worldWritable);
    fs.chmodSync(auditPath, 0o666);
    const bytesBefore = fs.readFileSync(auditPath);
    const stateBefore = stateSnapshot(worldWritable.statePath);
    const result = await call(client, 'add_vocabulary', {
      word: 'tauchen', language: 'de', translation: 'to dive', expectedRevision: rev,
    });
    assert.equal(result.isError, true, 'world-writable audit must block the preview append');
    assertStateUnchanged(stateBefore, worldWritable.statePath);
    assert.deepEqual(fs.readFileSync(auditPath), bytesBefore, 'world-writable log untouched');
    assert.equal(fs.statSync(auditPath).mode & 0o777, 0o666);
  });
});

// --- Category gate for writes (C-G01 scope) ---

test('write category gates: library/vocabulary/review removal denies only its tools', async () => {
  const caseInfo = makeCase('cat-gates', baseState(), {
    allowedCategories: ALL_CATEGORIES.filter((c) => c !== 'library' && c !== 'review'),
  });
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = sha256Of(caseInfo.statePath);
    const before = stateSnapshot(caseInfo.statePath);
    assert.equal(errorCodeOf(await call(client, 'add_text', {
      title: 'T', language: 'de', content: 'Text', expectedRevision: rev,
    })), 'CATEGORY_NOT_ALLOWED');
    assert.equal(errorCodeOf(await call(client, 'submit_review_result', {
      id: 'id-erklaeren', correct: true, expectedRevision: rev,
    })), 'CATEGORY_NOT_ALLOWED');
    // Vocabulary writes still work with the vocabulary category present.
    const prev = await preview(client, 'add_vocabulary', {
      word: 'rennen', language: 'de', translation: 'to run',
    }, rev);
    assert.equal(prev.preview, true);
    assertStateUnchanged(before, caseInfo.statePath);
  });
});

// --- B-G01 network bomb across write paths ---

test('B-G01 zero outbound calls on write preview/confirm/denied paths', async () => {
  const caseInfo = makeCase('net-bomb', baseState());
  let calls = 0;
  const bomb = () => { calls += 1; throw new Error('network access attempted'); };
  const originals = [
    [net.Socket.prototype, 'connect', net.Socket.prototype.connect],
    [net, 'connect', net.connect],
    [net, 'createConnection', net.createConnection],
    [http, 'request', http.request],
    [http, 'get', http.get],
    [https, 'request', https.request],
    [https, 'get', https.get],
    [tls, 'connect', tls.connect],
    [dns, 'lookup', dns.lookup],
    [dns.promises, 'lookup', dns.promises.lookup],
  ];
  const originalFetch = globalThis.fetch;
  for (const [obj, key] of originals) obj[key] = bomb;
  globalThis.fetch = bomb;
  try {
    await withServer(serverOptionsFor(caseInfo), async (client) => {
      const rev = sha256Of(caseInfo.statePath);
      const args = { word: 'fliegen', language: 'de', translation: 'to fly' };
      const prev = await preview(client, 'add_vocabulary', args, rev);
      const applied = await confirm(client, 'add_vocabulary', args, prev.confirmationToken, rev);
      assert.equal(applied.applied, true);
      const denied = await call(client, 'add_vocabulary', {
        word: 'fliegen', language: 'de', translation: 'again', expectedRevision: sha256Of(caseInfo.statePath),
      });
      assert.equal(errorCodeOf(denied), 'DUPLICATE_ENTRY');
    });
  } finally {
    for (const [obj, key, original] of originals) obj[key] = original;
    globalThis.fetch = originalFetch;
  }
  assert.equal(calls, 0);
});

// --- Future schema writes fail closed ---

test('future schema state rejects writes with STATE_UNSUPPORTED and changes nothing', async () => {
  const caseInfo = makeCase('future-schema', baseState({ schemaVersion: 99 }));
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const before = stateSnapshot(caseInfo.statePath);
    const result = await call(client, 'add_vocabulary', {
      word: 'neu', language: 'de', translation: 'new', expectedRevision: before.sha256,
    });
    assert.equal(errorCodeOf(result), 'STATE_UNSUPPORTED');
    assertStateUnchanged(before, caseInfo.statePath);
  });
});

// --- Live Python interop (C-G04) ---

function setupDesktopMirror(name, caseInfo) {
  const base = path.join(tmpRoot, name);
  const homeDir = path.join(base, 'home');
  const defaultDir = path.join(homeDir, 'Library', 'Application Support', 'Briklet');
  writeJson(path.join(defaultDir, 'config.json'), { data_dir: caseInfo.dir });
  return homeDir;
}

function runPythonSync(code, argv, homeDir) {
  const result = spawnSync('python3', ['-c', code, ...argv], {
    encoding: 'utf8',
    env: { ...process.env, HOME: homeDir },
    timeout: 20000,
  });
  assert.equal(result.error, undefined, `python spawn failed: ${result.error}`);
  assert.equal(result.status, 0, `python exited ${result.status}: ${result.stderr}`);
  return result.stdout;
}

async function waitForFile(file, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) return;
    await sleepMs(50);
  }
  throw new Error(`timed out waiting for ${path.basename(file)}`);
}

test('C-G04 Python holds .briklet.lock -> MCP confirm STATE_BUSY, then succeeds after release', async () => {
  const caseInfo = makeCase('py-lock-contention', baseState());
  const homeDir = setupDesktopMirror('py-lock-home', caseInfo);
  const readyFlag = path.join(caseInfo.dir, 'py-ready');
  const releaseFlag = path.join(caseInfo.dir, 'py-release');
  const code = [
    'import pathlib, sys, time',
    'sys.path.insert(0, sys.argv[2])',
    'import briklet_store as s',
    'data_dir = pathlib.Path(sys.argv[1])',
    "token = s._acquire_lock(data_dir, tool='c2b-py-holds')",
    'pathlib.Path(sys.argv[3]).write_text("ready")',
    'deadline = time.time() + 25',
    'while time.time() < deadline and not pathlib.Path(sys.argv[4]).exists():',
    '    time.sleep(0.05)',
    's._release_lock(data_dir, token)',
    "print('RELEASED', flush=True)",
  ].join('\n');
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = sha256Of(caseInfo.statePath);
    const args = { word: 'segeln', language: 'de', translation: 'to sail' };
    const prev = await preview(client, 'add_vocabulary', args, rev);
    const child = spawn(
      'python3',
      ['-c', code, caseInfo.dir, macosDir, readyFlag, releaseFlag],
      { env: { ...process.env, HOME: homeDir }, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stderrText = '';
    child.stderr.on('data', (chunk) => { stderrText += chunk; });
    const exitPromise = new Promise((resolve) => { child.on('exit', (c) => resolve(c)); });
    try {
      await waitForFile(readyFlag);
      const before = stateSnapshot(caseInfo.statePath);
      const busy = await call(client, 'add_vocabulary', {
        ...args, expectedRevision: rev, confirm: true, confirmationToken: prev.confirmationToken,
      });
      assert.equal(errorCodeOf(busy), 'STATE_BUSY');
      assertStateUnchanged(before, caseInfo.statePath);
    } finally {
      writeFile(releaseFlag, 'go');
    }
    const exitCode = await Promise.race([
      exitPromise,
      sleepMs(15000).then(() => { child.kill('SIGKILL'); throw new Error(`python holder did not exit: ${stderrText}`); }),
    ]);
    assert.equal(exitCode, 0, `python holder exit ${exitCode}: ${stderrText}`);
    // The token was never consumed (lock comes first): retry commits.
    const applied = await confirm(client, 'add_vocabulary', args, prev.confirmationToken, rev);
    assert.equal(applied.applied, true);
    assert.ok(readStateFile(caseInfo.statePath).vocabulary[vocabularyKey('segeln', 'de')]);
    assertAuditVerifies(caseInfo);
  });
});

test('C-G04 concurrent Python write between preview and confirm -> STALE_REVISION; Python reads MCP commits', async () => {
  const caseInfo = makeCase('py-concurrent', baseState());
  const homeDir = setupDesktopMirror('py-concurrent-home', caseInfo);
  await withServer(serverOptionsFor(caseInfo), async (client) => {
    const rev = () => sha256Of(caseInfo.statePath);
    const args = { word: 'tauchen', language: 'de', translation: 'to dive' };
    const prev = await preview(client, 'add_vocabulary', args, rev());
    const code = [
      'import json, sys',
      'sys.path.insert(0, sys.argv[1])',
      'import briklet_store as s',
      'bundle = s.load_state_bundle()',
      "obj = json.loads(bundle['state'])",
      "obj['vocabulary']['pythonwort_de'] = {'id': 'py-1', 'word': 'pythonwort', 'translation': 'python word', 'tags': [], 'status': 'new', 'language': 'de', 'createdAt': 1700000000000, 'updatedAt': 1700000000000}",
      'result = s.save_state(json.dumps(obj))',
      "print(result['revision'])",
    ].join('\n');
    const pyRevision = runPythonSync(code, [macosDir], homeDir).trim().split('\n')[0].trim();
    assert.equal(pyRevision, rev(), 'python bundle revision must track the file bytes');

    const clash = await call(client, 'add_vocabulary', {
      ...args, expectedRevision: prev.revision, confirm: true, confirmationToken: prev.confirmationToken,
    });
    assert.equal(errorCodeOf(clash), 'STALE_REVISION');
    assert.equal(errorPayloadOf(clash).error.details.currentRevision, pyRevision);
    let state = readStateFile(caseInfo.statePath);
    assert.ok(state.vocabulary.pythonwort_de, 'python write preserved');
    assert.equal(state.vocabulary[vocabularyKey('tauchen', 'de')], undefined, 'stale MCP write rejected');

    // Fresh preview at the python revision commits; python then reads it back.
    const prev2 = await preview(client, 'add_vocabulary', args, rev());
    const applied = await confirm(client, 'add_vocabulary', args, prev2.confirmationToken, rev());
    assert.equal(applied.applied, true);
    const readCode = [
      'import sys',
      'sys.path.insert(0, sys.argv[1])',
      'import briklet_store as s',
      'bundle = s.load_state_bundle()',
      "print(bundle['revision'])",
      "print(bundle['state'])",
    ].join('\n');
    const out = runPythonSync(readCode, [macosDir], homeDir);
    const [revisionLine, stateLine] = out.trim().split('\n');
    assert.equal(revisionLine.trim(), applied.revision);
    const pyState = JSON.parse(stateLine.trim());
    assert.ok(pyState.vocabulary[vocabularyKey('tauchen', 'de')], 'python bundle sees the MCP commit');
    assert.ok(pyState.vocabulary.pythonwort_de, 'python entry survived the MCP commit');
    state = readStateFile(caseInfo.statePath);
    assert.ok(state.vocabulary.pythonwort_de, 'MCP commit preserved the python entry');
    assertAuditVerifies(caseInfo);
  });
});

// --- Real stdio child-process smoke (Phase 2 mode) ---

function waitForResponse(responses, id, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const check = () => {
      const found = responses.find((msg) => msg.id === id);
      if (found) {
        resolve(found);
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error(`timed out waiting for response id=${id}`));
        return;
      }
      setTimeout(check, 25);
    };
    check();
  });
}

test('C2b stdio smoke: default child lists 12 tools, preview+confirm over raw JSON-RPC only', async () => {
  const caseInfo = makeCase('stdio-write', baseState());
  const child = spawn(
    process.execPath,
    [
      path.join(appRoot, 'mcp', 'server.mjs'),
      '--stdio',
      '--state-file', caseInfo.statePath,
      '--config', caseInfo.configPath,
    ],
    { cwd: appRoot, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const rawLines = [];
  const responses = [];
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line.length > 0) {
        rawLines.push(line);
        try {
          responses.push(JSON.parse(line));
        } catch {
          responses.push({ unparsed: line });
        }
      }
      newline = buffer.indexOf('\n');
    }
  });
  const send = (msg) => { child.stdin.write(`${JSON.stringify(msg)}\n`); };
  try {
    send({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'c2b-smoke', version: '1.0.0' } },
    });
    const init = await waitForResponse(responses, 1);
    assert.ok(init.result, `initialize failed: ${JSON.stringify(init)}`);
    send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const listed = await waitForResponse(responses, 2);
    assert.deepEqual(
      listed.result.tools.map((t) => t.name).sort(),
      [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort(),
    );
    const rev = sha256Of(caseInfo.statePath);
    const vocabArgs = { word: 'sprinten', language: 'de', translation: 'to sprint', expectedRevision: rev };
    send({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'add_vocabulary', arguments: vocabArgs },
    });
    const previewed = await waitForResponse(responses, 3);
    const previewPayload = JSON.parse(previewed.result.content[0].text);
    assert.equal(previewPayload.preview, true);
    assert.equal(sha256Of(caseInfo.statePath), rev, 'stdio preview wrote nothing');
    send({
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: {
        name: 'add_vocabulary',
        arguments: { ...vocabArgs, confirm: true, confirmationToken: previewPayload.confirmationToken },
      },
    });
    const confirmed = await waitForResponse(responses, 4);
    const appliedPayload = JSON.parse(confirmed.result.content[0].text);
    assert.equal(appliedPayload.applied, true);
    assert.equal(appliedPayload.revision, sha256Of(caseInfo.statePath));
    assert.ok(readStateFile(caseInfo.statePath).vocabulary[vocabularyKey('sprinten', 'de')]);
    for (const line of rawLines) {
      const parsed = JSON.parse(line);
      assert.equal(parsed.jsonrpc, '2.0', `non-JSON-RPC stdout line: ${line}`);
    }
  } finally {
    child.stdin.end();
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => { child.on('exit', resolve); }),
      new Promise((resolve) => { setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000); }),
    ]);
  }
  assertAuditVerifies(caseInfo);
});

// --- runner ---

let passed = 0;
const failures = [];
try {
  for (const fn of tests) {
    try {
      await fn.fn();
      passed += 1;
      console.log(`ok - ${fn.name}`);
    } catch (err) {
      failures.push({ name: fn.name, err });
      console.error(`FAIL - ${fn.name}\n${err && err.stack ? err.stack : err}`);
    }
  }
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failures.length} failed, ${tests.length} total`);
if (failures.length > 0) {
  process.exitCode = 1;
}
