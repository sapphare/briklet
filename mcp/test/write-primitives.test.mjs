// Batch C2a write-primitive tests (Gates B-G01, B-G02, C-G04..C-G07).
// Run: node mcp/test/write-primitives.test.mjs
// Sequential harness on node:assert/strict; exit code 1 on any failure.
// python3 is spawned ONLY here, for live Node<->Python lockdir interop
// assertions against macos/briklet_store.py (read-only from this lane).

import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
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

import { loadConfig } from '../src/config.mjs';
import {
  errorPayload,
  paginateItems,
  sha256Hex,
  successPayload,
  wrapUntrusted,
} from '../src/envelope.mjs';
import { readState } from '../src/stateStore.mjs';
import {
  acquireLockDir,
  acquireStateLock,
  atomicWriteFile,
  LOCK_DIR_NAME,
  withStateLock,
} from '../src/lock.mjs';
import { appendAuditEntry, verifyAuditLog } from '../src/auditLog.mjs';
import { canonicalPayloadHash, createConfirmStore } from '../src/confirmStore.mjs';

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

function throwsCode(fn, code) {
  assert.throws(fn, (err) => {
    assert.equal(err.code, code, `expected code ${code}, got ${err.code}: ${err.message}`);
    return true;
  });
}

async function throwsCodeAsync(fn, code) {
  await assert.rejects(fn, (err) => {
    assert.equal(err.code, code, `expected code ${code}, got ${err.code}: ${err.message}`);
    return true;
  });
}

const sleepMs = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const testDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testDir, '..', '..');
const macosDir = path.join(appRoot, 'macos');
const srcDir = path.join(appRoot, 'mcp', 'src');
const tmpRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'briklet-mcp-c2a-'));

function writeFile(file, content, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, content, { mode });
  fs.chmodSync(file, mode);
  return file;
}

function writeJson(file, value, mode = 0o600) {
  return writeFile(file, JSON.stringify(value), mode);
}

function sha256Of(data) {
  return createHash('sha256').update(data).digest('hex');
}

const CANARY = 'sk-or-v1-CANARYSECRET0123456789abcdef';
const REV_A = sha256Hex('revision-a');
const REV_B = sha256Hex('revision-b');

// --- B-G01 extended network bomb + B-G02 static scan ---

test('C2a B-G01 extended network bomb: zero outbound calls on write paths', async () => {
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
    const dir = path.join(tmpRoot, 'bomb');
    const cfgFile = writeJson(path.join(dir, 'mcp-config.json'), {
      enabled: true,
      writeEnabled: true,
      allowedCategories: ['vocabulary'],
      allowedLanguages: ['de'],
    });
    assert.equal(loadConfig({ configPath: cfgFile }).config.enabled, true);
    throwsCode(
      () => loadConfig({ configPath: path.join(dir, 'absent.json') }),
      'MCP_DISABLED',
    );
    const statePath = writeJson(path.join(dir, 'briklet_state.json'), { schemaVersion: 10 });
    assert.equal(readState({ statePath }).state.schemaVersion, 10);
    const handle = await acquireStateLock(statePath, { timeoutMs: 500 });
    assert.equal(handle.release(), true);
    await withStateLock(statePath, async () => {
      atomicWriteFile(statePath, Buffer.from(JSON.stringify({ schemaVersion: 10, touched: 1 })));
    }, { timeoutMs: 500 });
    const auditPath = path.join(dir, 'briklet-mcp-audit.jsonl');
    const entry = await appendAuditEntry(auditPath, {
      clientId: 'bomb-client',
      tool: 'add_vocabulary',
      targetIds: ['w1'],
      payloadHash: REV_A,
      revisionBefore: REV_A,
      revisionAfter: REV_B,
      outcome: 'applied',
    });
    assert.equal(verifyAuditLog(auditPath, { expectedHeadHash: entry.hash }).ok, true);
    const store = createConfirmStore();
    const payloadHash = canonicalPayloadHash({ word: 'Hallo' });
    const issued = store.issue({
      tool: 'add_vocabulary',
      payloadHash,
      expectedRevision: REV_A,
      configFingerprint: 'cfg-bomb',
    });
    assert.equal(
      store.consume({
        token: issued.token,
        tool: 'add_vocabulary',
        payloadHash,
        expectedRevision: REV_A,
        configFingerprint: 'cfg-bomb',
      }).tool,
      'add_vocabulary',
    );
    assert.equal(successPayload({ revision: REV_A, data: { ok: 1 } }).ok, true);
    assert.equal(errorPayload({ code: 'NOT_FOUND', message: 'missing' }).ok, false);
    assert.equal(wrapUntrusted({ note: 'hallo' }, { textId: 't1' }).trust, 'untrusted_data');
    assert.equal(paginateItems([1, 2, 3], { limit: 2 }).page.hasMore, true);
  } finally {
    for (const [obj, key, original] of originals) obj[key] = original;
    globalThis.fetch = originalFetch;
  }
  assert.equal(calls, 0);
});

test('C2a B-G02 static scan: production mcp/ has no credential/process/network/console paths', () => {
  const mcpRoot = path.dirname(srcDir);
  assert.ok(fs.existsSync(mcpRoot), `mcp dir missing: ${mcpRoot}`);
  // Recursively collect every production .mjs under mcp/ (excluding tests).
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'test') walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.mjs')) {
        files.push(path.relative(mcpRoot, full).split(path.sep).join('/'));
      }
    }
  };
  walk(mcpRoot);
  assert.deepEqual(files.sort(), [
    'server.mjs',
    'src/auditLog.mjs',
    'src/config.mjs',
    'src/confirmStore.mjs',
    'src/envelope.mjs',
    'src/libAdapter.mjs',
    'src/lock.mjs',
    'src/stateStore.mjs',
    'src/tools/read.mjs',
    'src/tools/write.mjs',
  ]);
  const forbiddenTokens = [
    'sessionStorage', 'localStorage', 'indexedDB', 'SecureStorage',
    'child_process', 'pywebview',
  ];
  const importSpecifiers = new Set();
  const envNames = new Set();
  for (const file of files) {
    const raw = fs.readFileSync(path.join(mcpRoot, file), 'utf8');
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('//'))
      .join('\n');
    for (const token of forbiddenTokens) {
      assert.ok(!codeOnly.includes(token), `${file} must not reference ${token}`);
    }
    assert.ok(!/keychain/i.test(codeOnly), `${file} must not reference the credential store`);
    assert.ok(!/\bsecurity\b/i.test(codeOnly), `${file} must not reference the security CLI`);
    assert.ok(!/\bconsole\s*\./.test(codeOnly), `${file} must not use console output`);
    assert.ok(!/\bfetch\s*\(/.test(codeOnly), `${file} must not call fetch`);
    assert.ok(
      !/node:(http|https|net|dns|tls|child_process)/.test(codeOnly),
      `${file} must not import network/process modules`,
    );
    assert.ok(
      !/\b(execSync|spawnSync|execFileSync|spawn|exec)\s*\(/.test(codeOnly),
      `${file} must not spawn processes`,
    );
    for (const match of codeOnly.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      importSpecifiers.add(match[1]);
    }
    for (const match of codeOnly.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g)) {
      envNames.add(match[1]);
    }
    for (const match of codeOnly.matchAll(/process\.env\[['"]([A-Za-z_][A-Za-z0-9_]*)['"]\]/g)) {
      envNames.add(match[1]);
    }
  }
  const allowedSpecifiers = new Set([
    'node:fs', 'node:path', 'node:os', 'node:crypto', 'node:url', 'zod',
  ]);
  for (const specifier of importSpecifiers) {
    assert.ok(
      allowedSpecifiers.has(specifier)
        || specifier.startsWith('@modelcontextprotocol/sdk/')
        || specifier.startsWith('.'),
      `unexpected import specifier: ${specifier}`,
    );
  }
  assert.deepEqual([...envNames].sort(), ['BRIKLET_MCP_CONFIG']);
});

// --- Lockdir protocol ---

function craftLockDir(dataDir, owner, ageMs = 0) {
  const lockDir = path.join(dataDir, LOCK_DIR_NAME);
  fs.mkdirSync(lockDir, { recursive: true, mode: 0o700 });
  writeJson(path.join(lockDir, 'owner.json'), owner);
  if (ageMs > 0) {
    const old = new Date(Date.now() - ageMs);
    fs.utimesSync(lockDir, old, old);
  }
  return lockDir;
}

function craftedOwner(overrides = {}) {
  return {
    pid: process.pid,
    host: os.hostname(),
    token: randomTokenLike(),
    acquiredAt: new Date().toISOString(),
    tool: 'crafted-test',
    ...overrides,
  };
}

function randomTokenLike() {
  return `crafted-${Math.random().toString(16).slice(2)}-${process.pid}`;
}

test('lock acquire/release writes owner.json and removes the lockdir', async () => {
  const dir = path.join(tmpRoot, 'lock-basic');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const statePath = path.join(dir, 'briklet_state.json');
  const handle = await acquireStateLock(statePath, { tool: 'test-basic' });
  const owner = JSON.parse(fs.readFileSync(path.join(dir, LOCK_DIR_NAME, 'owner.json'), 'utf8'));
  assert.equal(owner.pid, process.pid);
  assert.equal(owner.host, os.hostname());
  assert.equal(owner.token, handle.token);
  assert.equal(owner.tool, 'test-basic');
  assert.equal(typeof owner.acquiredAt, 'string');
  assert.equal(handle.release(), true);
  assert.equal(fs.existsSync(path.join(dir, LOCK_DIR_NAME)), false);
  assert.equal(handle.release(), false);
});

test('lock release is token-checked: a foreign token keeps the lock', async () => {
  const dir = path.join(tmpRoot, 'lock-token');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const statePath = path.join(dir, 'briklet_state.json');
  const handle = await acquireStateLock(statePath);
  const ownerPath = path.join(dir, LOCK_DIR_NAME, 'owner.json');
  const owner = JSON.parse(fs.readFileSync(ownerPath, 'utf8'));
  writeJson(ownerPath, { ...owner, token: 'someone-elses-token' });
  assert.equal(handle.release(), false);
  assert.equal(fs.existsSync(path.join(dir, LOCK_DIR_NAME)), true);
  assert.equal(
    JSON.parse(fs.readFileSync(ownerPath, 'utf8')).token,
    'someone-elses-token',
  );
  fs.rmSync(path.join(dir, LOCK_DIR_NAME), { recursive: true, force: true });
});

test('lock busy timeout: second acquire in-process gets STATE_BUSY', async () => {
  const dir = path.join(tmpRoot, 'lock-busy');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const statePath = path.join(dir, 'briklet_state.json');
  const first = await acquireStateLock(statePath);
  await throwsCodeAsync(
    () => acquireStateLock(statePath, { timeoutMs: 150 }),
    'STATE_BUSY',
  );
  assert.equal(first.release(), true);
  const third = await acquireStateLock(statePath, { timeoutMs: 500 });
  assert.equal(third.release(), true);
});

test('lock stale recovery: dead owner pid is replaced and cleaned', async () => {
  const dir = path.join(tmpRoot, 'lock-dead-pid');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
  const deadPid = child.pid;
  await new Promise((resolve) => { child.on('exit', resolve); });
  const lockDir = craftLockDir(dir, craftedOwner({ pid: deadPid, token: 'dead-token' }));
  const handle = await acquireStateLock(path.join(dir, 'briklet_state.json'), { timeoutMs: 1000 });
  const owner = JSON.parse(fs.readFileSync(path.join(lockDir, 'owner.json'), 'utf8'));
  assert.equal(owner.token, handle.token);
  assert.notEqual(owner.token, 'dead-token');
  assert.equal(
    fs.readdirSync(dir).filter((name) => name.includes('.stale-')).length,
    0,
    'stale lock remnants left behind',
  );
  assert.equal(handle.release(), true);
});

test('lock P2-2: live same-host pid with mtime >10s is NEVER stolen', async () => {
  const dir = path.join(tmpRoot, 'lock-old-mtime-live');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lockDir = craftLockDir(dir, craftedOwner({ token: 'old-live-token' }), 20000);
  await throwsCodeAsync(
    () => acquireStateLock(path.join(dir, 'briklet_state.json'), { timeoutMs: 200 }),
    'STATE_BUSY',
  );
  const owner = JSON.parse(fs.readFileSync(path.join(lockDir, 'owner.json'), 'utf8'));
  assert.equal(owner.token, 'old-live-token');
  assert.equal(fs.readdirSync(dir).filter((name) => name.includes('.stale-')).length, 0);
  fs.rmSync(lockDir, { recursive: true, force: true });
});

test('lock P2-2: missing/corrupt/foreign-host owner is stale only after 10s', async () => {
  // Missing owner.json, old mtime -> recovered.
  const missingDir = path.join(tmpRoot, 'lock-missing-owner');
  fs.mkdirSync(path.join(missingDir, LOCK_DIR_NAME), { recursive: true, mode: 0o700 });
  const missingLock = path.join(missingDir, LOCK_DIR_NAME);
  const oldMissing = new Date(Date.now() - 20000);
  fs.utimesSync(missingLock, oldMissing, oldMissing);
  const h1 = await acquireStateLock(path.join(missingDir, 'briklet_state.json'), { timeoutMs: 1000 });
  assert.equal(h1.release(), true);
  // Corrupt owner.json, old mtime -> recovered.
  const corruptDir = path.join(tmpRoot, 'lock-corrupt-owner');
  fs.mkdirSync(path.join(corruptDir, LOCK_DIR_NAME), { recursive: true, mode: 0o700 });
  const corruptLock = path.join(corruptDir, LOCK_DIR_NAME);
  writeFile(path.join(corruptLock, 'owner.json'), '{not json at all');
  const oldCorrupt = new Date(Date.now() - 20000);
  fs.utimesSync(corruptLock, oldCorrupt, oldCorrupt);
  const h2 = await acquireStateLock(path.join(corruptDir, 'briklet_state.json'), { timeoutMs: 1000 });
  assert.equal(h2.release(), true);
  // Corrupt owner.json, fresh mtime -> NOT stolen.
  const freshDir = path.join(tmpRoot, 'lock-corrupt-fresh');
  fs.mkdirSync(path.join(freshDir, LOCK_DIR_NAME), { recursive: true, mode: 0o700 });
  const freshLock = path.join(freshDir, LOCK_DIR_NAME);
  writeFile(path.join(freshLock, 'owner.json'), '{not json at all');
  await throwsCodeAsync(
    () => acquireStateLock(path.join(freshDir, 'briklet_state.json'), { timeoutMs: 200 }),
    'STATE_BUSY',
  );
  fs.rmSync(freshLock, { recursive: true, force: true });
  // Foreign-host owner (even with a locally-live pid), old mtime -> recovered.
  const foreignDir = path.join(tmpRoot, 'lock-foreign-host');
  fs.mkdirSync(foreignDir, { recursive: true, mode: 0o700 });
  const foreignLock = craftLockDir(
    foreignDir,
    craftedOwner({ host: 'some-other-host.invalid', token: 'foreign-token' }),
    20000,
  );
  const h3 = await acquireStateLock(path.join(foreignDir, 'briklet_state.json'), { timeoutMs: 1000 });
  const owner3 = JSON.parse(fs.readFileSync(path.join(foreignLock, 'owner.json'), 'utf8'));
  assert.notEqual(owner3.token, 'foreign-token');
  assert.equal(h3.release(), true);
  // Symlinked owner.json, old mtime -> recovered (non-regular owner).
  const symDir = path.join(tmpRoot, 'lock-symlink-owner');
  fs.mkdirSync(path.join(symDir, LOCK_DIR_NAME), { recursive: true, mode: 0o700 });
  const symLock = path.join(symDir, LOCK_DIR_NAME);
  const ownerTarget = writeJson(path.join(symDir, 'real-owner.json'), craftedOwner({ token: 'symlink-token' }));
  fs.symlinkSync(ownerTarget, path.join(symLock, 'owner.json'));
  const oldSym = new Date(Date.now() - 20000);
  fs.utimesSync(symLock, oldSym, oldSym);
  const h4 = await acquireStateLock(path.join(symDir, 'briklet_state.json'), { timeoutMs: 1000 });
  assert.equal(h4.release(), true);
});

test('lock F-1 FIFO owner.json with old mtime recovers without blocking', async () => {
  const dir = path.join(tmpRoot, 'lock-fifo-owner');
  fs.mkdirSync(path.join(dir, LOCK_DIR_NAME), { recursive: true, mode: 0o700 });
  const lockDir = path.join(dir, LOCK_DIR_NAME);
  execFileSync('mkfifo', [path.join(lockDir, 'owner.json')]);
  const old = new Date(Date.now() - 20000);
  fs.utimesSync(lockDir, old, old);
  const started = Date.now();
  const handle = await acquireStateLock(path.join(dir, 'briklet_state.json'), { timeoutMs: 1000 });
  assert.ok(Date.now() - started < 5000, 'FIFO owner blocked lock acquisition');
  assert.equal(fs.readdirSync(dir).filter((name) => name.includes('.stale-')).length, 0);
  assert.equal(handle.release(), true);
});

test('lock F-1 out-of-range pids with old mtime recover cleanly', async () => {
  for (const pid of [2 ** 31, 10 ** 30, Number.MAX_SAFE_INTEGER]) {
    const dir = path.join(tmpRoot, `lock-huge-pid-${String(pid).slice(0, 12)}`);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const lockDir = craftLockDir(dir, craftedOwner({ pid, token: 'huge-pid-token' }), 20000);
    const handle = await acquireStateLock(
      path.join(dir, 'briklet_state.json'),
      { timeoutMs: 1000 },
    );
    const owner = JSON.parse(fs.readFileSync(path.join(lockDir, 'owner.json'), 'utf8'));
    assert.notEqual(owner.token, 'huge-pid-token');
    assert.equal(handle.release(), true);
  }
});

test('lock live fresh holder is never stolen', async () => {
  const dir = path.join(tmpRoot, 'lock-live');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lockDir = craftLockDir(dir, craftedOwner({ token: 'live-token' }));
  await throwsCodeAsync(
    () => acquireStateLock(path.join(dir, 'briklet_state.json'), { timeoutMs: 200 }),
    'STATE_BUSY',
  );
  const owner = JSON.parse(fs.readFileSync(path.join(lockDir, 'owner.json'), 'utf8'));
  assert.equal(owner.token, 'live-token');
  fs.rmSync(lockDir, { recursive: true, force: true });
});

test('withStateLock runs sync/async fn and releases on success and throw', async () => {
  const dir = path.join(tmpRoot, 'lock-with');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const statePath = path.join(dir, 'briklet_state.json');
  const value = await withStateLock(statePath, async (handle) => {
    assert.equal(fs.existsSync(path.join(dir, LOCK_DIR_NAME)), true);
    assert.equal(handle.token.length > 0, true);
    return 42;
  });
  assert.equal(value, 42);
  assert.equal(fs.existsSync(path.join(dir, LOCK_DIR_NAME)), false);
  await assert.rejects(
    () => withStateLock(statePath, () => { throw new Error('fn-boom'); }),
    (err) => err.message === 'fn-boom',
  );
  assert.equal(fs.existsSync(path.join(dir, LOCK_DIR_NAME)), false);
  await throwsCodeAsync(
    () => acquireStateLock(path.join(tmpRoot, 'lock-missing-dir', 'briklet_state.json'), { timeoutMs: 100 }),
    'STATE_BUSY',
  );
  const generic = await acquireLockDir(path.join(dir, '.custom.lock'), { timeoutMs: 300 });
  assert.equal(generic.release(), true);
});

// --- Atomic writes ---

test('atomicWriteFile writes 0600 bytes, overwrites, and cleans temp files', () => {
  const dir = path.join(tmpRoot, 'atomic-basic');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = path.join(dir, 'briklet_state.json');
  const bytes1 = Buffer.from('{"v":1}', 'utf8');
  const first = atomicWriteFile(target, bytes1);
  assert.equal(first.revision, sha256Of(bytes1));
  assert.equal(first.bytesWritten, bytes1.length);
  assert.equal(fs.readFileSync(target, 'utf8'), '{"v":1}');
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  const bytes2 = Buffer.from('{"v":2,"extra":"beans"}', 'utf8');
  atomicWriteFile(target, bytes2);
  assert.equal(fs.readFileSync(target, 'utf8'), bytes2.toString('utf8'));
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['briklet_state.json']);
  const stringResult = atomicWriteFile(target, '{"v":3}');
  assert.equal(stringResult.revision, sha256Of('{"v":3}'));
  assert.equal(fs.readFileSync(target, 'utf8'), '{"v":3}');
});

test('atomicWriteFile rejects symlink, FIFO, world-writable, symlinked parent', () => {
  const dir = path.join(tmpRoot, 'atomic-reject');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Symlink target: link and its content stay untouched.
  const realTarget = writeFile(path.join(dir, 'real.json'), 'ORIGINAL');
  const linkTarget = path.join(dir, 'link.json');
  fs.symlinkSync(realTarget, linkTarget);
  throwsCode(() => atomicWriteFile(linkTarget, Buffer.from('REPLACED')), 'PATH_UNSAFE');
  assert.equal(fs.readFileSync(realTarget, 'utf8'), 'ORIGINAL');
  assert.equal(fs.lstatSync(linkTarget).isSymbolicLink(), true);
  // FIFO target.
  const fifo = path.join(dir, 'a-fifo');
  execFileSync('mkfifo', [fifo]);
  throwsCode(() => atomicWriteFile(fifo, Buffer.from('X')), 'PATH_UNSAFE');
  assert.equal(fs.lstatSync(fifo).isFIFO(), true);
  // World-writable existing target.
  const world = writeFile(path.join(dir, 'world.json'), 'ORIGINAL', 0o666);
  throwsCode(() => atomicWriteFile(world, Buffer.from('REPLACED')), 'PATH_UNSAFE');
  assert.equal(fs.readFileSync(world, 'utf8'), 'ORIGINAL');
  assert.equal(fs.statSync(world).mode & 0o777, 0o666);
  fs.chmodSync(world, 0o600);
  // Symlinked parent directory.
  const realDir = path.join(dir, 'realdir');
  writeJson(path.join(realDir, 'briklet_state.json'), { v: 1 });
  const linkDir = path.join(dir, 'linkdir');
  fs.symlinkSync(realDir, linkDir, 'dir');
  throwsCode(
    () => atomicWriteFile(path.join(linkDir, 'briklet_state.json'), Buffer.from('{"v":2}')),
    'PATH_UNSAFE',
  );
  assert.equal(fs.readFileSync(path.join(realDir, 'briklet_state.json'), 'utf8'), '{"v":1}');
  // Relative and traversal targets fail before any write.
  throwsCode(() => atomicWriteFile('relative.json', Buffer.from('X')), 'PATH_INVALID');
  throwsCode(
    () => atomicWriteFile(`${dir}/sub/../briklet_state.json`, Buffer.from('X')),
    'PATH_INVALID',
  );
  throwsCode(
    () => atomicWriteFile(path.join(dir, 'no-such-dir', 'f.json'), Buffer.from('X')),
    'PATH_MISSING',
  );
  assert.equal(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')).length, 0);
});

test('atomicWriteFile crash before rename keeps old bytes and cleans temp', () => {
  const dir = path.join(tmpRoot, 'atomic-crash');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = writeFile(path.join(dir, 'briklet_state.json'), 'OLD-BYTES');
  const originalRename = fs.renameSync;
  fs.renameSync = (from, to) => { throw new Error(`simulated crash ${from} -> ${to}`); };
  try {
    assert.throws(
      () => atomicWriteFile(target, Buffer.from('NEW-BYTES')),
      (err) => err.code === 'PATH_UNSAFE'
        && !err.message.includes(target)
        && !err.message.includes(dir)
        && !err.message.includes('NEW-BYTES'),
    );
  } finally {
    fs.renameSync = originalRename;
  }
  assert.equal(fs.readFileSync(target, 'utf8'), 'OLD-BYTES');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['briklet_state.json']);
  throwsCode(() => atomicWriteFile(target, 42), 'VALIDATION_ERROR');
  assert.equal(fs.readFileSync(target, 'utf8'), 'OLD-BYTES');
});

// --- Audit log ---

function auditRecord(overrides = {}) {
  return {
    clientId: 'test-client',
    tool: 'add_vocabulary',
    targetIds: ['word-1'],
    payloadHash: REV_A,
    revisionBefore: REV_A,
    revisionAfter: REV_B,
    outcome: 'applied',
    ...overrides,
  };
}

async function buildAuditLog(name, count = 3) {
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'briklet-mcp-audit.jsonl');
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    entries.push(await appendAuditEntry(file, auditRecord({
      targetIds: [`word-${i + 1}`],
      payloadHash: sha256Hex(`payload-${i}`),
    }), { now: 1700000000000 + i * 1000 }));
  }
  return { dir, file, entries, content: fs.readFileSync(file, 'utf8') };
}

function writeAuditVariant(name, content) {
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return writeFile(path.join(dir, 'briklet-mcp-audit.jsonl'), content);
}

test('audit append builds a hash chain with 0600 mode and verifies', async () => {
  const { file, entries } = await buildAuditLog('audit-basic', 3);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(entries[0].seq, 1);
  assert.equal(entries[0].prevHash, 'GENESIS');
  assert.equal(entries[1].seq, 2);
  assert.equal(entries[1].prevHash, entries[0].hash);
  assert.equal(entries[2].prevHash, entries[1].hash);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(lines.length, 3);
  for (const [i, line] of lines.entries()) {
    const parsed = JSON.parse(line);
    assert.equal(parsed.seq, i + 1);
    assert.equal(parsed.hash, entries[i].hash);
    assert.equal(parsed.tool, 'add_vocabulary');
  }
  assert.deepEqual(verifyAuditLog(file), { ok: true, count: 3, headHash: entries[2].hash });
  assert.equal(verifyAuditLog(file, { expectedHeadHash: entries[2].hash }).ok, true);
  assert.equal(verifyAuditLog(file, { expectedHeadHash: REV_A }).error, 'HEAD_HASH_MISMATCH');
  assert.deepEqual(
    verifyAuditLog(path.join(tmpRoot, 'audit-absent', 'briklet-mcp-audit.jsonl')),
    { ok: true, count: 0, headHash: 'GENESIS' },
  );
});

test('audit blocks canaries, secret-shaped fields and payload bodies', async () => {
  const { file, content } = await buildAuditLog('audit-canary', 1);
  await throwsCodeAsync(
    () => appendAuditEntry(file, auditRecord({ clientId: CANARY })),
    'SECRET_DETECTED',
  );
  await throwsCodeAsync(
    () => appendAuditEntry(file, auditRecord({ targetIds: ['password=hunter2secret'] })),
    'SECRET_DETECTED',
  );
  await throwsCodeAsync(
    () => appendAuditEntry(file, auditRecord({ tool: 'Bearer abcdefgh12345678' })),
    'SECRET_DETECTED',
  );
  await throwsCodeAsync(
    () => appendAuditEntry(file, auditRecord({ token: CANARY })),
    'VALIDATION_ERROR',
  );
  await throwsCodeAsync(
    () => appendAuditEntry(file, auditRecord({ content: 'full learner text body' })),
    'VALIDATION_ERROR',
  );
  await throwsCodeAsync(
    () => appendAuditEntry(file, auditRecord({ payload: { word: 'Hallo' } })),
    'VALIDATION_ERROR',
  );
  assert.equal(fs.readFileSync(file, 'utf8'), content);
  assert.ok(!content.includes(CANARY));
  assert.equal(verifyAuditLog(file).ok, true);
});

test('audit verification detects edit, delete, reorder, insert, truncate', async () => {
  const { content } = await buildAuditLog('audit-tamper-base', 3);
  const lines = content.trim().split('\n');
  // Edited byte inside line 1.
  const edited = writeAuditVariant(
    'audit-tamper-edit',
    `${lines[0].replace('add_vocabulary', 'add_vocabularyX')}\n${lines[1]}\n${lines[2]}\n`,
  );
  const editResult = verifyAuditLog(edited);
  assert.equal(editResult.ok, false);
  assert.equal(editResult.failedLine, 1);
  // Deleted middle line.
  const deleted = writeAuditVariant('audit-tamper-delete', `${lines[0]}\n${lines[2]}\n`);
  const deleteResult = verifyAuditLog(deleted);
  assert.equal(deleteResult.ok, false);
  assert.equal(deleteResult.failedLine, 2);
  // Reordered lines.
  const reordered = writeAuditVariant(
    'audit-tamper-reorder',
    `${lines[1]}\n${lines[0]}\n${lines[2]}\n`,
  );
  const reorderResult = verifyAuditLog(reordered);
  assert.equal(reorderResult.ok, false);
  assert.equal(reorderResult.failedLine, 1);
  // Inserted forged line with a bogus hash.
  const forged = JSON.stringify({
    seq: 4,
    ts: new Date().toISOString(),
    clientId: 'forger',
    tool: 'add_vocabulary',
    targetIds: ['word-x'],
    payloadHash: REV_A,
    revisionBefore: REV_A,
    revisionAfter: REV_B,
    outcome: 'applied',
    prevHash: REV_A,
    hash: REV_A,
  });
  const inserted = writeAuditVariant('audit-tamper-insert', `${content}${forged}\n`);
  assert.equal(verifyAuditLog(inserted).ok, false);
  // Truncated final line (no newline).
  const truncated = writeAuditVariant('audit-tamper-truncate', content.slice(0, -12));
  const truncateResult = verifyAuditLog(truncated);
  assert.equal(truncateResult.ok, false);
  assert.equal(truncateResult.error, 'AUDIT_TRUNCATED');
  assert.equal(truncateResult.failedLine, 3);
});

test('audit symlink/world-writable fail closed; broken chain refuses append', async () => {
  const { dir, file } = await buildAuditLog('audit-paths', 1);
  const linkFile = path.join(dir, 'linked-audit.jsonl');
  fs.symlinkSync(file, linkFile);
  const linkResult = verifyAuditLog(linkFile);
  assert.equal(linkResult.ok, false);
  assert.equal(linkResult.error, 'PATH_UNSAFE');
  const beforeBytes = fs.readFileSync(file);
  await throwsCodeAsync(
    () => appendAuditEntry(linkFile, auditRecord()),
    'PATH_UNSAFE',
  );
  assert.deepEqual(fs.readFileSync(file), beforeBytes);
  const worldFile = writeAuditVariant('audit-world', fs.readFileSync(file, 'utf8'));
  fs.chmodSync(worldFile, 0o666);
  assert.equal(verifyAuditLog(worldFile).ok, false);
  assert.equal(verifyAuditLog(worldFile).error, 'PATH_UNSAFE');
  await throwsCodeAsync(
    () => appendAuditEntry(worldFile, auditRecord()),
    'PATH_UNSAFE',
  );
  fs.chmodSync(worldFile, 0o600);
  // Tamper the live log: append must refuse and leave bytes unchanged.
  const tampered = fs.readFileSync(file, 'utf8').replace('add_vocabulary', 'add_vocabularyX');
  writeFile(file, tampered);
  await throwsCodeAsync(
    () => appendAuditEntry(file, auditRecord()),
    'AUDIT_INVALID',
  );
  assert.equal(fs.readFileSync(file, 'utf8'), tampered);
});

test('audit F-2 pre-existing 0644 log fails verify, append repairs to 0600', async () => {
  const { content } = await buildAuditLog('audit-f2-base', 2);
  const looseFile = writeAuditVariant('audit-f2-loose', content);
  fs.chmodSync(looseFile, 0o644);
  const looseResult = verifyAuditLog(looseFile);
  assert.equal(looseResult.ok, false);
  assert.equal(looseResult.error, 'PATH_UNSAFE');
  const entry = await appendAuditEntry(looseFile, auditRecord({ targetIds: ['word-3'] }));
  assert.equal(entry.seq, 3);
  assert.equal(fs.statSync(looseFile).mode & 0o777, 0o600);
  const repaired = verifyAuditLog(looseFile, { expectedHeadHash: entry.hash });
  assert.equal(repaired.ok, true);
  assert.equal(repaired.count, 3);
  // 0640 (group-readable) is repaired the same way.
  const groupFile = writeAuditVariant('audit-f2-group', fs.readFileSync(looseFile, 'utf8'));
  fs.chmodSync(groupFile, 0o640);
  assert.equal(verifyAuditLog(groupFile).error, 'PATH_UNSAFE');
  await appendAuditEntry(groupFile, auditRecord({ targetIds: ['word-4'] }));
  assert.equal(fs.statSync(groupFile).mode & 0o777, 0o600);
  assert.equal(verifyAuditLog(groupFile).ok, true);
});

test('audit F-2 pre-existing 0666 world-writable log fails closed unchanged', async () => {
  const { content } = await buildAuditLog('audit-f2-world-base', 1);
  const worldFile = writeAuditVariant('audit-f2-world', content);
  fs.chmodSync(worldFile, 0o666);
  const result = verifyAuditLog(worldFile);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'PATH_UNSAFE');
  await throwsCodeAsync(
    () => appendAuditEntry(worldFile, auditRecord()),
    'PATH_UNSAFE',
  );
  assert.equal(fs.readFileSync(worldFile, 'utf8'), content);
  assert.equal(fs.statSync(worldFile).mode & 0o777, 0o666);
});

// --- Confirmation store ---

test('canonicalPayloadHash is order-stable and rejects forbidden keys/cycles', () => {
  assert.equal(
    canonicalPayloadHash({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } }),
    canonicalPayloadHash({ a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 }),
  );
  assert.notEqual(
    canonicalPayloadHash({ word: 'Hallo' }),
    canonicalPayloadHash({ word: 'Welt' }),
  );
  throwsCode(
    () => canonicalPayloadHash(JSON.parse('{"x":{"__proto__":{"polluted":true}}}')),
    'VALIDATION_ERROR',
  );
  throwsCode(() => canonicalPayloadHash({ constructor: 1 }), 'VALIDATION_ERROR');
  throwsCode(() => canonicalPayloadHash({ nested: [{ prototype: 1 }] }), 'VALIDATION_ERROR');
  const cyclic = { a: 1 };
  cyclic.self = cyclic;
  throwsCode(() => canonicalPayloadHash(cyclic), 'VALIDATION_ERROR');
  throwsCode(() => canonicalPayloadHash({ n: Number.NaN }), 'VALIDATION_ERROR');
  throwsCode(() => canonicalPayloadHash({ n: undefined }), 'VALIDATION_ERROR');
  assert.equal({}.polluted, undefined);
});

test('confirm store lifecycle: issue, consume once, replay and tamper fail', () => {
  const store = createConfirmStore({ ttlMs: 60000 });
  const payloadHash = canonicalPayloadHash({ word: 'Hallo', language: 'de' });
  const issued = store.issue({
    tool: 'add_vocabulary',
    payloadHash,
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
    previewSummary: 'add Hallo (de)',
  });
  assert.equal(typeof issued.token, 'string');
  assert.ok(issued.token.length >= 32);
  assert.equal(issued.previewSummary, 'add Hallo (de)');
  const consumed = store.consume({
    token: issued.token,
    tool: 'add_vocabulary',
    payloadHash,
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
  });
  assert.equal(consumed.payloadHash, payloadHash);
  throwsCode(() => store.consume({
    token: issued.token,
    tool: 'add_vocabulary',
    payloadHash,
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
  }), 'CONFIRMATION_INVALID');
  // Tampered payload: first attempt burns the token.
  const tamperedIssue = store.issue({
    tool: 'add_vocabulary',
    payloadHash,
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
  });
  throwsCode(() => store.consume({
    token: tamperedIssue.token,
    tool: 'add_vocabulary',
    payloadHash: canonicalPayloadHash({ word: 'Other' }),
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
  }), 'CONFIRMATION_INVALID');
  throwsCode(() => store.consume({
    token: tamperedIssue.token,
    tool: 'add_vocabulary',
    payloadHash,
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
  }), 'CONFIRMATION_INVALID');
  // Wrong tool binding.
  const wrongTool = store.issue({
    tool: 'add_vocabulary',
    payloadHash,
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
  });
  throwsCode(() => store.consume({
    token: wrongTool.token,
    tool: 'update_vocabulary',
    payloadHash,
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
  }), 'CONFIRMATION_INVALID');
  throwsCode(() => store.consume({
    tool: 'add_vocabulary',
    payloadHash,
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
  }), 'CONFIRMATION_REQUIRED');
  throwsCode(() => store.consume({
    token: 'not-a-real-token',
    tool: 'add_vocabulary',
    payloadHash,
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
  }), 'CONFIRMATION_INVALID');
  throwsCode(() => store.issue({
    tool: 'add_vocabulary',
    payloadHash: 'not-hex',
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
  }), 'VALIDATION_ERROR');
});

test('confirm store expiry, stale revision, config invalidation, limits', () => {
  let now = 1000000;
  const store = createConfirmStore({ ttlMs: 60000, now: () => now, maxPending: 2 });
  const payloadHash = canonicalPayloadHash({ word: 'Hallo' });
  const binding = {
    tool: 'add_vocabulary',
    payloadHash,
    expectedRevision: REV_A,
    configFingerprint: 'cfg-1',
  };
  const expiring = store.issue(binding);
  now += 61000;
  throwsCode(
    () => store.consume({ token: expiring.token, ...binding }),
    'CONFIRMATION_EXPIRED',
  );
  const stale = store.issue(binding);
  throwsCode(
    () => store.consume({ token: stale.token, ...binding, expectedRevision: REV_B }),
    'STALE_REVISION',
  );
  const wrongCfg = store.issue(binding);
  throwsCode(
    () => store.consume({ token: wrongCfg.token, ...binding, configFingerprint: 'cfg-2' }),
    'CONFIRMATION_INVALID',
  );
  // Config flip drops only tokens from other fingerprints.
  const keep = store.issue(binding);
  const drop = store.issue({ ...binding, configFingerprint: 'cfg-old' });
  assert.equal(store.pendingCount(), 2);
  assert.equal(store.invalidateIfConfigChanged('cfg-1'), 1);
  assert.equal(store.pendingCount(), 1);
  throwsCode(
    () => store.consume({ token: drop.token, ...binding, configFingerprint: 'cfg-old' }),
    'CONFIRMATION_INVALID',
  );
  assert.equal(store.consume({ token: keep.token, ...binding }).tool, 'add_vocabulary');
  assert.equal(store.pendingCount(), 0);
  // Pending cap is fail-closed; freeing a slot allows issuing again.
  const one = store.issue(binding);
  store.issue(binding);
  throwsCode(() => store.issue(binding), 'LIMIT_EXCEEDED');
  assert.equal(store.invalidateAll(), 2);
  throwsCode(
    () => store.consume({ token: one.token, ...binding }),
    'CONFIRMATION_INVALID',
  );
  // Unusable fingerprint invalidates everything (fail closed).
  store.issue(binding);
  assert.equal(store.invalidateIfConfigChanged(''), 1);
  assert.equal(store.pendingCount(), 0);
});

// --- Live Node <-> Python interop (macos/briklet_store.py, read-only) ---

function setupDesktopMirror(name) {
  const base = path.join(tmpRoot, name);
  const homeDir = path.join(base, 'home');
  const dataDir = path.join(base, 'data');
  const defaultDir = path.join(homeDir, 'Library', 'Application Support', 'Briklet');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  writeJson(path.join(defaultDir, 'config.json'), { data_dir: dataDir });
  return { base, homeDir, dataDir, statePath: path.join(dataDir, 'briklet_state.json') };
}

function pythonEnv(homeDir) {
  return { ...process.env, HOME: homeDir };
}

function runPythonSync(code, argv, homeDir) {
  const result = spawnSync('python3', ['-c', code, ...argv], {
    encoding: 'utf8',
    env: pythonEnv(homeDir),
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

test('interop: Python holds .briklet.lock -> Node STATE_BUSY, then succeeds', async () => {
  const { base, homeDir, dataDir, statePath } = setupDesktopMirror('interop-py-holds');
  const readyFlag = path.join(base, 'py-ready');
  const releaseFlag = path.join(base, 'py-release');
  const code = [
    'import pathlib, sys, time',
    'sys.path.insert(0, sys.argv[2])',
    'import briklet_store as s',
    'data_dir = pathlib.Path(sys.argv[1])',
    "token = s._acquire_lock(data_dir, tool='interop-py-holds')",
    'pathlib.Path(sys.argv[3]).write_text("ready")',
    'deadline = time.time() + 20',
    'while time.time() < deadline and not pathlib.Path(sys.argv[4]).exists():',
    '    time.sleep(0.05)',
    's._release_lock(data_dir, token)',
    "print('RELEASED', flush=True)",
  ].join('\n');
  const child = spawn(
    'python3',
    ['-c', code, dataDir, macosDir, readyFlag, releaseFlag],
    { env: pythonEnv(homeDir), stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stderrText = '';
  child.stderr.on('data', (chunk) => { stderrText += chunk; });
  const exitPromise = new Promise((resolve) => { child.on('exit', (codeExit) => resolve(codeExit)); });
  try {
    await waitForFile(readyFlag);
    await throwsCodeAsync(
      () => acquireStateLock(statePath, { timeoutMs: 300 }),
      'STATE_BUSY',
    );
  } finally {
    writeFile(releaseFlag, 'go');
  }
  const exitCode = await Promise.race([
    exitPromise,
    sleepMs(10000).then(() => { child.kill('SIGKILL'); throw new Error(`python holder did not exit: ${stderrText}`); }),
  ]);
  assert.equal(exitCode, 0, `python holder exit ${exitCode}: ${stderrText}`);
  const handle = await acquireStateLock(statePath, { timeoutMs: 1000 });
  assert.equal(handle.release(), true);
});

test('interop: Node holds .briklet.lock -> Python StateBusyError, then succeeds', async () => {
  const { homeDir, statePath } = setupDesktopMirror('interop-node-holds');
  const busyCode = [
    'import pathlib, sys',
    'sys.path.insert(0, sys.argv[2])',
    'import briklet_store as s',
    's.LOCK_TIMEOUT_SECONDS = 0.3',
    'try:',
    "    token = s._acquire_lock(pathlib.Path(sys.argv[1]), tool='interop-expect-busy')",
    'except s.StateBusyError:',
    "    print('BUSY')",
    'else:',
    '    s._release_lock(pathlib.Path(sys.argv[1]), token)',
    "    print('ACQUIRED-UNEXPECTED')",
  ].join('\n');
  const handle = await acquireStateLock(statePath, { tool: 'interop-node-holds' });
  let busyOut = '';
  try {
    const dataDir = path.dirname(statePath);
    busyOut = runPythonSync(busyCode, [dataDir, macosDir], homeDir);
  } finally {
    handle.release();
  }
  assert.ok(busyOut.includes('BUSY'), `expected BUSY, got: ${busyOut}`);
  assert.ok(!busyOut.includes('ACQUIRED-UNEXPECTED'));
  const okCode = [
    'import pathlib, sys',
    'sys.path.insert(0, sys.argv[2])',
    'import briklet_store as s',
    's.LOCK_TIMEOUT_SECONDS = 0.5',
    "token = s._acquire_lock(pathlib.Path(sys.argv[1]), tool='interop-after-release')",
    's._release_lock(pathlib.Path(sys.argv[1]), token)',
    "print('ACQUIRED')",
  ].join('\n');
  const okOut = runPythonSync(okCode, [path.dirname(statePath), macosDir], homeDir);
  assert.ok(okOut.includes('ACQUIRED'));
});

test('interop: Node atomicWriteFile -> Python load_state_bundle revision and 0600', () => {
  const { homeDir, dataDir, statePath } = setupDesktopMirror('interop-node-write');
  const stateObj = { schemaVersion: 10, vocabulary: {}, texts: [{ id: 't1', title: 'Hallo' }] };
  const bytes = Buffer.from(JSON.stringify(stateObj), 'utf8');
  const result = atomicWriteFile(statePath, bytes);
  assert.equal(result.revision, sha256Of(bytes));
  assert.equal(fs.statSync(statePath).mode & 0o777, 0o600);
  const code = [
    'import sys',
    'sys.path.insert(0, sys.argv[1])',
    'import briklet_store as s',
    'bundle = s.load_state_bundle()',
    "print(bundle['revision'])",
    "print(bundle['state'])",
  ].join('\n');
  const out = runPythonSync(code, [macosDir], homeDir);
  const [revisionLine, stateLine] = out.trim().split('\n');
  assert.equal(revisionLine.trim(), result.revision);
  assert.equal(revisionLine.trim(), sha256Of(bytes));
  assert.equal(stateLine.trim(), bytes.toString('utf8'));
  assert.equal(path.dirname(statePath), dataDir);
});

test('interop: Python save_state -> Node readState revision', () => {
  const { homeDir, statePath } = setupDesktopMirror('interop-py-write');
  const stateObj = { schemaVersion: 10, vocabulary: { h_de: { id: 'h' } }, texts: [] };
  const jsonText = JSON.stringify(stateObj);
  const code = [
    'import sys',
    'sys.path.insert(0, sys.argv[1])',
    'import briklet_store as s',
    'result = s.save_state(sys.argv[2])',
    "print(result['revision'])",
  ].join('\n');
  const out = runPythonSync(code, [macosDir, jsonText], homeDir);
  const pyRevision = out.trim().split('\n')[0].trim();
  assert.equal(pyRevision, sha256Of(jsonText));
  const loaded = readState({ statePath });
  assert.equal(loaded.revision, pyRevision);
  assert.deepEqual(loaded.state, stateObj);
  const mirrored = readState({ homeDir });
  assert.equal(mirrored.revision, pyRevision);
  assert.equal(mirrored.statePath, statePath);
});

// --- runner ---

let passed = 0;
const failures = [];
try {
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed += 1;
      console.log(`ok - ${name}`);
    } catch (err) {
      failures.push({ name, err });
      console.error(`FAIL - ${name}\n${err && err.stack ? err.stack : err}`);
    }
  }
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failures.length} failed, ${tests.length} total`);
if (failures.length > 0) {
  process.exitCode = 1;
}
