// Cross-language state lockdir and atomic file writes (Batch C2a).
// Protocol shared with macos/briklet_store.py and ARCHITECTURE-SPEC 4.5:
// the lock is the directory <dataDir>/.briklet.lock, created with atomic
// mkdir; inside it owner.json carries { pid, host, token, acquiredAt,
// tool }. Backoff is 20 ms growing by 1.5x to a 100 ms cap with a 2000 ms
// default timeout. Binding staleness rule (identical in Python): inspect
// owner.json first; a valid same-host owner with integer pid > 0 is
// NEVER stolen while that pid is alive (even past 10 s), and is stale
// immediately when that pid is dead (ESRCH). Otherwise (owner missing,
// corrupt, non-regular, or a foreign host) the lock is stale only when
// the lock directory mtime is older than 10 s. Stale locks are recovered
// by atomic rename to .briklet.lock.stale-<rand> and cleanup. Release
// is token-checked. Error messages never echo absolute paths.

import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { McpError, sha256Hex, stripControlChars } from './envelope.mjs';
import {
  assertNoParentSegments,
  assertSafeExistingFile,
  assertSafePathComponents,
} from './stateStore.mjs';

export const LOCK_DIR_NAME = '.briklet.lock';
export const DEFAULT_LOCK_TIMEOUT_MS = 2000;
export const DEFAULT_LOCK_STALE_MS = 10000;
export const LOCK_INITIAL_DELAY_MS = 20;
export const LOCK_MAX_DELAY_MS = 100;
export const LOCK_BACKOFF_FACTOR = 1.5;

const MAX_OWNER_BYTES = 64 * 1024;
// Owner pids outside the C-int range are unusable (mtime fallback),
// never probed: process.kill would throw RangeError, not ESRCH.
export const MAX_LOCK_PID = 2147483647;

function hasControlChars(text) {
  return /[\u0000-\u001F\u007F]/.test(text);
}

function assertCleanAbsolutePath(value, what) {
  if (typeof value !== 'string' || value.length === 0 || hasControlChars(value) || value.includes('\0')) {
    throw new McpError('PATH_INVALID', `${what} must be a non-empty string without control characters.`);
  }
  if (!path.isAbsolute(value)) {
    throw new McpError('PATH_INVALID', `${what} must be an absolute path.`);
  }
  assertNoParentSegments(value, what);
}

function validateLockOptions(options) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
  const staleMs = options.staleMs ?? DEFAULT_LOCK_STALE_MS;
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new McpError('VALIDATION_ERROR', 'Lock timeout must be a non-negative number.');
  }
  if (typeof staleMs !== 'number' || !Number.isFinite(staleMs) || staleMs <= 0) {
    throw new McpError('VALIDATION_ERROR', 'Lock stale threshold must be a positive number.');
  }
  const tool = options.tool ?? 'briklet-mcp';
  if (typeof tool !== 'string' || tool.trim().length === 0 || tool.length > 256 || hasControlChars(tool)) {
    throw new McpError('VALIDATION_ERROR', 'Lock tool name is invalid.');
  }
  return { timeoutMs, staleMs, tool: stripControlChars(tool) };
}

/**
 * Validate an existing parent directory: safe components (system aliases
 * excepted), real directory, current-user ownership, not world-writable.
 * Throws PATH_MISSING when absent and PATH_UNSAFE otherwise (generic).
 */
export function assertSafeParentDirectory(dirPath, options = {}) {
  assertCleanAbsolutePath(dirPath, 'Directory path');
  assertSafePathComponents(dirPath);
  let stat;
  try {
    stat = fs.lstatSync(dirPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new McpError('PATH_MISSING', 'Directory does not exist.');
    }
    throw new McpError('PATH_UNSAFE', 'Directory could not be inspected.');
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new McpError('PATH_UNSAFE', 'Path is not a directory.');
  }
  const expectedUid = options.expectedUid
    ?? (typeof process.getuid === 'function' ? process.getuid() : undefined);
  if (expectedUid !== undefined && stat.uid !== expectedUid) {
    throw new McpError('PATH_UNSAFE', 'Directory is not owned by the current user.');
  }
  if ((stat.mode & 0o002) !== 0) {
    throw new McpError('PATH_UNSAFE', 'Directory is world-writable.');
  }
  return stat;
}

/**
 * 'alive' when kill(0) succeeds or is refused (EPERM); 'dead' only on
 * ESRCH; 'unusable' for a non-safe-integer or out-of-C-int-range pid
 * (RangeError/TypeError can never crash or pin the lock: the owner is
 * treated as unusable and staleness falls back to mtime).
 */
function pidLiveness(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1 || pid > MAX_LOCK_PID) return 'unusable';
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (err) {
    if (err && err.code === 'ESRCH') return 'dead';
    if (err && (err.code === 'ERR_OUT_OF_RANGE' || err instanceof RangeError || err instanceof TypeError)) {
      return 'unusable';
    }
    return 'alive';
  }
}

/**
 * Read owner.json through an O_NOFOLLOW fd with an fstat regular-file
 * and size check, so a symlinked or swapped owner file is never
 * followed. A pre-open lstat rejects FIFO/dir/socket/device owners
 * before any open can block, and O_NONBLOCK on the open protects
 * against a swap after the lstat (fstat then requires dev/ino to
 * match the pre-checked file). Returns the parsed object or null.
 */
function readLockOwner(lockDir) {
  const ownerPath = path.join(lockDir, 'owner.json');
  let checked;
  try {
    checked = fs.lstatSync(ownerPath);
  } catch {
    return null;
  }
  if (checked.isSymbolicLink() || !checked.isFile() || checked.size > MAX_OWNER_BYTES) return null;
  let fd;
  try {
    fd = fs.openSync(ownerPath, fsConstants.O_RDONLY
      | (fsConstants.O_NOFOLLOW ?? 0)
      | (fsConstants.O_NONBLOCK ?? 0));
    const opened = fs.fstatSync(fd);
    if (!opened.isFile()
      || opened.size > MAX_OWNER_BYTES
      || opened.dev !== checked.dev
      || opened.ino !== checked.ino) return null;
    const buffer = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < opened.size) {
      const bytesRead = fs.readSync(fd, buffer, offset, opened.size - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const parsed = JSON.parse(buffer.subarray(0, offset).toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function lockIsStale(lockDir, staleMs, nowFn) {
  let stat;
  try {
    stat = fs.lstatSync(lockDir);
  } catch {
    return true;
  }
  const mtimeStale = nowFn() - stat.mtimeMs > staleMs;
  // Binding rule: a valid same-host owner with a safe-integer pid in
  // [1, MAX_LOCK_PID] decides staleness by pid liveness alone, inspected
  // BEFORE the mtime check. A live holder is never stolen, even with an
  // old mtime; a dead holder is stale immediately, even with a fresh
  // mtime. Out-of-range/non-integer pids make the owner unusable.
  if (!stat.isSymbolicLink() && stat.isDirectory()) {
    const owner = readLockOwner(lockDir);
    if (owner
      && typeof owner.host === 'string'
      && owner.host === os.hostname()
      && Number.isSafeInteger(owner.pid)
      && owner.pid >= 1
      && owner.pid <= MAX_LOCK_PID) {
      const liveness = pidLiveness(owner.pid);
      if (liveness !== 'unusable') return liveness === 'dead';
    }
  }
  // Otherwise (owner missing/corrupt/non-regular/symlink, foreign host,
  // or the lock path itself is not a real directory): stale by mtime.
  return mtimeStale;
}

function cleanupPath(targetPath) {
  let stat;
  try {
    stat = fs.lstatSync(targetPath);
  } catch {
    return;
  }
  try {
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      fs.rmSync(targetPath, { recursive: true, force: true });
    } else {
      fs.unlinkSync(targetPath);
    }
  } catch {
    // Best-effort cleanup of a recovered stale lock.
  }
}

function recoverStaleLock(lockDir) {
  const stalePath = `${lockDir}.stale-${randomBytes(6).toString('hex')}`;
  try {
    fs.renameSync(lockDir, stalePath);
  } catch {
    return false;
  }
  cleanupPath(stalePath);
  return true;
}

function fsyncDirBestEffort(dirPath) {
  let fd;
  try {
    fd = fs.openSync(dirPath, fsConstants.O_RDONLY);
    fs.fsyncSync(fd);
  } catch {
    // Directory fsync is best-effort on some filesystems.
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function writeOwnerJson(lockDir, owner) {
  const tmpPath = path.join(lockDir, `.owner-${process.pid}-${randomBytes(6).toString('hex')}.tmp`);
  let fd;
  try {
    const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL
      | (fsConstants.O_NOFOLLOW ?? 0);
    fd = fs.openSync(tmpPath, flags, 0o600);
    const bytes = Buffer.from(JSON.stringify(owner), 'utf8');
    let offset = 0;
    while (offset < bytes.length) {
      offset += fs.writeSync(fd, bytes, offset, bytes.length - offset, offset);
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmpPath, path.join(lockDir, 'owner.json'));
    fsyncDirBestEffort(lockDir);
  } catch (err) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    throw err;
  }
}

/**
 * Token-checked release: remove owner.json and rmdir only when the
 * on-disk owner token still matches. Returns true when released.
 */
export function releaseLockDir(lockDir, token) {
  if (typeof lockDir !== 'string' || typeof token !== 'string' || token.length === 0) return false;
  const owner = readLockOwner(lockDir);
  if (!owner || owner.token !== token) return false;
  try { fs.unlinkSync(path.join(lockDir, 'owner.json')); } catch { /* already gone */ }
  try {
    fs.rmdirSync(lockDir);
    return true;
  } catch {
    return false;
  }
}

function defaultSleep(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

/**
 * Acquire the lock directory at lockDir (async: the wait uses timers so
 * concurrent work in this process is not blocked while retrying).
 * Resolves to { lockDir, token, release() }. Throws STATE_BUSY after the
 * timeout when a live, fresh holder owns the lock.
 */
export async function acquireLockDir(lockDir, options = {}) {
  assertCleanAbsolutePath(lockDir, 'Lock path');
  const { timeoutMs, staleMs, tool } = validateLockOptions(options);
  const nowFn = typeof options.nowFn === 'function' ? options.nowFn : Date.now;
  const sleepFn = typeof options.sleepFn === 'function' ? options.sleepFn : defaultSleep;
  const parentDir = path.dirname(lockDir);
  try {
    assertSafeParentDirectory(parentDir, options);
  } catch (err) {
    if (err instanceof McpError && err.code === 'PATH_MISSING') {
      throw new McpError('STATE_BUSY', 'State directory does not exist for locking.');
    }
    throw err;
  }
  const token = randomUUID();
  const deadline = nowFn() + timeoutMs;
  let delay = LOCK_INITIAL_DELAY_MS;
  for (;;) {
    let created = false;
    try {
      fs.mkdirSync(lockDir, { mode: 0o700 });
      created = true;
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        if (lockIsStale(lockDir, staleMs, nowFn) && recoverStaleLock(lockDir)) {
          continue;
        }
        const remaining = deadline - nowFn();
        if (remaining <= 0) {
          throw new McpError('STATE_BUSY', 'State lock is held by another process; try again shortly.');
        }
        await sleepFn(Math.min(delay, remaining));
        delay = Math.min(delay * LOCK_BACKOFF_FACTOR, LOCK_MAX_DELAY_MS);
        continue;
      }
      if (err && err.code === 'ENOENT') {
        throw new McpError('STATE_BUSY', 'State directory does not exist for locking.');
      }
      throw new McpError('PATH_UNSAFE', 'State lock could not be acquired safely.');
    }
    if (created) {
      const owner = {
        pid: process.pid,
        host: os.hostname(),
        token,
        acquiredAt: new Date(nowFn()).toISOString(),
        tool,
      };
      try {
        writeOwnerJson(lockDir, owner);
      } catch {
        cleanupPath(lockDir);
        throw new McpError('STATE_BUSY', 'State lock owner could not be recorded.');
      }
      let released = false;
      return {
        lockDir,
        token,
        release: () => {
          if (released) return false;
          released = true;
          return releaseLockDir(lockDir, token);
        },
      };
    }
  }
}

/** Lock directory for a state file: <dirname(statePath)>/.briklet.lock. */
export function lockDirForStatePath(statePath) {
  assertCleanAbsolutePath(statePath, 'State path');
  return path.join(path.dirname(statePath), LOCK_DIR_NAME);
}

/** Acquire the .briklet.lock for the directory holding statePath. */
export async function acquireStateLock(statePath, options = {}) {
  const lockDir = lockDirForStatePath(statePath);
  const handle = await acquireLockDir(lockDir, options);
  return {
    ...handle,
    statePath,
    dataDir: path.dirname(statePath),
  };
}

/** Run fn (sync or async) under the state lock for statePath. */
export async function withStateLock(statePath, fn, options = {}) {
  if (typeof fn !== 'function') {
    throw new McpError('VALIDATION_ERROR', 'withStateLock requires a function.');
  }
  const handle = await acquireStateLock(statePath, options);
  try {
    return await fn(handle);
  } finally {
    handle.release();
  }
}

/**
 * Atomically replace targetPath with dataBytes: unique temp file in the
 * same directory (O_CREAT|O_EXCL|O_WRONLY|O_NOFOLLOW, mode 0o600), write
 * all bytes, fsync, close, rename over the target, best-effort directory
 * fsync. The parent directory and any existing target are validated
 * first (symlinks except macOS system aliases, regular file, current
 * UID, not world-writable). The temp file is cleaned on any failure and
 * raw filesystem errors surface as generic McpErrors without path echo.
 * Returns { revision, bytesWritten } where revision is the SHA-256 hex
 * of the exact bytes written.
 */
export function atomicWriteFile(targetPath, dataBytes, options = {}) {
  assertCleanAbsolutePath(targetPath, 'Target path');
  let bytes;
  if (typeof dataBytes === 'string') {
    bytes = Buffer.from(dataBytes, 'utf8');
  } else if (Buffer.isBuffer(dataBytes)) {
    bytes = dataBytes;
  } else if (dataBytes instanceof Uint8Array) {
    bytes = Buffer.from(dataBytes.buffer, dataBytes.byteOffset, dataBytes.byteLength);
  } else {
    throw new McpError('VALIDATION_ERROR', 'Atomic write data must be bytes or a string.');
  }
  const parentDir = path.dirname(targetPath);
  assertSafeParentDirectory(parentDir, options);
  // Validate any existing target through the shared regular-file gate.
  try {
    assertSafeExistingFile(targetPath, {
      maxBytes: options.maxBytes,
      expectedUid: options.expectedUid,
    });
  } catch (err) {
    if (!(err instanceof McpError && err.code === 'PATH_MISSING')) {
      throw err;
    }
  }
  const tmpPath = path.join(
    parentDir,
    `.briklet-mcp-${process.pid}-${randomBytes(8).toString('hex')}.tmp`,
  );
  let fd;
  try {
    const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL
      | (fsConstants.O_NOFOLLOW ?? 0);
    fd = fs.openSync(tmpPath, flags, 0o600);
    let offset = 0;
    while (offset < bytes.length) {
      offset += fs.writeSync(fd, bytes, offset, bytes.length - offset, offset);
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    if (err instanceof McpError) throw err;
    throw new McpError('PATH_UNSAFE', 'Atomic write failed safely.');
  }
  fsyncDirBestEffort(parentDir);
  return { revision: sha256Hex(bytes), bytesWritten: bytes.length };
}
