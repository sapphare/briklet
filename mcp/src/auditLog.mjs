// Append-only tamper-evident audit log for MCP writes (Batch C2a,
// Gate C-G06 / MCP-W06). JSONL file (mode 0o600) in the canonical data
// directory, serialized by a short .briklet-audit.lock lockdir. Every
// entry carries only metadata (ids, hashes, revisions, outcome) - never
// payload or content bodies - and is secret-scanned before writing.
// Hash chain: prevHash is 'GENESIS' for seq 1 and the previous entry's
// hash afterwards; hash = sha256(stableStringify(entry without hash)).
// Verification detects edits, deletions, insertions, reordering and
// truncation, plus expectedHeadHash mismatches against a known anchor.

import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs';
import path from 'node:path';
import {
  McpError,
  scanForSecrets,
  sha256Hex,
  stableStringify,
  stripControlChars,
} from './envelope.mjs';
import {
  assertNoParentSegments,
  assertSafeExistingFile,
  assertSafePathComponents,
  readSafeFileBytes,
} from './stateStore.mjs';
import { acquireLockDir } from './lock.mjs';

export const AUDIT_FILE_NAME = 'briklet-mcp-audit.jsonl';
export const AUDIT_LOCK_NAME = '.briklet-audit.lock';
export const DEFAULT_MAX_AUDIT_BYTES = 64 * 1024 * 1024;
export const GENESIS_HASH = 'GENESIS';

const HEX64_RE = /^[a-f0-9]{64}$/i;
const ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const OUTCOME_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/;
// Assignment-shaped sensitive fields beyond the envelope patterns.
const SENSITIVE_ASSIGNMENT_RE = /\b(password|passwd|pwd|token|api[_-]?key|authorization|x-api-key)\b\s*[:=]/i;

const RECORD_KEYS = new Set([
  'clientId', 'tool', 'targetIds', 'payloadHash',
  'revisionBefore', 'revisionAfter', 'outcome', 'errorCode',
]);
const ENTRY_KEYS = new Set([
  'seq', 'ts', 'clientId', 'tool', 'targetIds', 'payloadHash',
  'revisionBefore', 'revisionAfter', 'outcome', 'errorCode',
  'prevHash', 'hash',
]);
const REQUIRED_ENTRY_KEYS = [
  'seq', 'ts', 'clientId', 'tool', 'targetIds', 'payloadHash',
  'revisionBefore', 'revisionAfter', 'outcome', 'prevHash', 'hash',
];

function setOwnDataProperty(obj, key, value) {
  Object.defineProperty(obj, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function assertAuditPathString(auditPath) {
  if (typeof auditPath !== 'string' || auditPath.length === 0 || /[\u0000-\u001F\u007F]/.test(auditPath)) {
    throw new McpError('PATH_INVALID', 'Audit log path must be a non-empty string without control characters.');
  }
  if (!path.isAbsolute(auditPath)) {
    throw new McpError('PATH_INVALID', 'Audit log path must be absolute.');
  }
  assertNoParentSegments(auditPath, 'Audit log path');
}

function collectStrings(value, out) {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      out.push(key);
      collectStrings(val, out);
    }
  }
  return out;
}

function assertNoSensitiveMaterial(candidate) {
  if (scanForSecrets(candidate).length > 0) {
    throw new McpError('SECRET_DETECTED', 'Secret-like material detected in audit record.');
  }
  for (const text of collectStrings(candidate, [])) {
    if (SENSITIVE_ASSIGNMENT_RE.test(text)) {
      throw new McpError('SECRET_DETECTED', 'Secret-like material detected in audit record.');
    }
  }
}

function cleanShortString(value, what, maxChars = 256) {
  if (typeof value !== 'string') {
    throw new McpError('VALIDATION_ERROR', `${what} must be a string.`);
  }
  const cleaned = stripControlChars(value).trim();
  if (cleaned.length === 0 || cleaned.length > maxChars) {
    throw new McpError('VALIDATION_ERROR', `${what} must be a non-empty string within the length limit.`);
  }
  return cleaned;
}

function cleanHashOrNull(value, what) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !HEX64_RE.test(value)) {
    throw new McpError('VALIDATION_ERROR', `${what} must be a SHA-256 hex string or null.`);
  }
  return value.toLowerCase();
}

/**
 * Validate and clean a caller-supplied audit record. Only the fixed
 * metadata fields are accepted: unknown fields (including any
 * payload/content body fields) are rejected, strings are
 * control-stripped, and secret-shaped material is blocked.
 */
function validateAuditRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new McpError('VALIDATION_ERROR', 'Audit record must be an object.');
  }
  for (const key of Object.keys(record)) {
    if (!RECORD_KEYS.has(key)) {
      throw new McpError('VALIDATION_ERROR', 'Audit record contains an unsupported field.');
    }
  }
  const clientId = cleanShortString(record.clientId, 'Audit clientId');
  const tool = cleanShortString(record.tool, 'Audit tool');
  const outcomeRaw = cleanShortString(record.outcome, 'Audit outcome', 64);
  if (!OUTCOME_RE.test(outcomeRaw)) {
    throw new McpError('VALIDATION_ERROR', 'Audit outcome is invalid.');
  }
  if (!Array.isArray(record.targetIds) || record.targetIds.length > 100) {
    throw new McpError('VALIDATION_ERROR', 'Audit targetIds must be an array within the length limit.');
  }
  const targetIds = record.targetIds.map((id) => cleanShortString(id, 'Audit target id'));
  const candidate = {
    clientId,
    tool,
    targetIds,
    payloadHash: cleanHashOrNull(record.payloadHash, 'Audit payloadHash'),
    revisionBefore: cleanHashOrNull(record.revisionBefore, 'Audit revisionBefore'),
    revisionAfter: cleanHashOrNull(record.revisionAfter, 'Audit revisionAfter'),
    outcome: outcomeRaw,
  };
  if (record.errorCode !== undefined && record.errorCode !== null) {
    const errorCode = cleanShortString(record.errorCode, 'Audit errorCode', 64);
    if (!ERROR_CODE_RE.test(errorCode)) {
      throw new McpError('VALIDATION_ERROR', 'Audit errorCode is invalid.');
    }
    candidate.errorCode = errorCode;
  }
  assertNoSensitiveMaterial(candidate);
  return candidate;
}

function entryWithoutHash(entry) {
  const out = {};
  for (const [key, val] of Object.entries(entry)) {
    if (key !== 'hash') setOwnDataProperty(out, key, val);
  }
  return out;
}

function isValidEntrySchema(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  for (const key of Object.keys(entry)) {
    if (!ENTRY_KEYS.has(key)) return false;
  }
  for (const key of REQUIRED_ENTRY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(entry, key)) return false;
  }
  if (typeof entry.ts !== 'string' || Number.isNaN(Date.parse(entry.ts))) return false;
  for (const key of ['clientId', 'tool', 'outcome']) {
    if (typeof entry[key] !== 'string' || entry[key].length === 0 || entry[key].length > 256) return false;
    if (CONTROL_RE.test(entry[key])) return false;
  }
  if (!Array.isArray(entry.targetIds) || entry.targetIds.length > 100) return false;
  for (const id of entry.targetIds) {
    if (typeof id !== 'string' || id.length === 0 || id.length > 256 || CONTROL_RE.test(id)) return false;
  }
  for (const key of ['payloadHash', 'revisionBefore', 'revisionAfter']) {
    const val = entry[key];
    if (val !== null && (typeof val !== 'string' || !HEX64_RE.test(val))) return false;
  }
  if (entry.errorCode !== undefined
    && (typeof entry.errorCode !== 'string' || !ERROR_CODE_RE.test(entry.errorCode))) {
    return false;
  }
  if (typeof entry.prevHash !== 'string' || entry.prevHash.length === 0) return false;
  if (typeof entry.hash !== 'string' || !HEX64_RE.test(entry.hash)) return false;
  return true;
}

function parseAndVerifyBytes(bytes) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, count: 0, headHash: GENESIS_HASH, error: 'AUDIT_INVALID', failedLine: 1 };
  }
  if (text.length === 0) {
    return { ok: true, count: 0, headHash: GENESIS_HASH };
  }
  const truncated = !text.endsWith('\n');
  const rawLines = truncated ? text.split('\n') : text.slice(0, -1).split('\n');
  // A truncated final line is never validated: an append either lands
  // whole (newline included) or the log is treated as tampered.
  const linesToCheck = truncated ? rawLines.slice(0, -1) : rawLines;
  let prevHash = GENESIS_HASH;
  let count = 0;
  for (let i = 0; i < linesToCheck.length; i += 1) {
    const lineNo = i + 1;
    const line = linesToCheck[i];
    const fail = (error) => ({ ok: false, count, headHash: prevHash, error, failedLine: lineNo });
    if (line.length === 0) return fail('AUDIT_INVALID');
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return fail('AUDIT_INVALID');
    }
    if (!isValidEntrySchema(entry)) return fail('AUDIT_INVALID');
    if (entry.seq !== lineNo) return fail('SEQ_MISMATCH');
    if (entry.prevHash !== prevHash) return fail('PREV_HASH_MISMATCH');
    const expectedHash = sha256Hex(stableStringify(entryWithoutHash(entry)));
    if (expectedHash !== entry.hash) return fail('HASH_MISMATCH');
    if (scanForSecrets(entry).length > 0) return fail('SECRET_DETECTED');
    for (const str of collectStrings(entry, [])) {
      if (SENSITIVE_ASSIGNMENT_RE.test(str)) return fail('SECRET_DETECTED');
    }
    prevHash = entry.hash;
    count += 1;
  }
  if (truncated) {
    return {
      ok: false,
      count,
      headHash: prevHash,
      error: 'AUDIT_TRUNCATED',
      failedLine: rawLines.length,
    };
  }
  return { ok: true, count, headHash: prevHash };
}

function fsyncDirBestEffort(dirPath) {
  let fd;
  try {
    fd = fs.openSync(dirPath, fsConstants.O_RDONLY);
    fs.fsyncSync(fd);
  } catch {
    // Best-effort on filesystems that reject directory fsync.
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function resolveAuditNow(options) {
  const raw = typeof options.now === 'function' ? options.now() : (options.now ?? Date.now());
  const date = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new McpError('VALIDATION_ERROR', 'Audit timestamp is invalid.');
  }
  return date;
}

/**
 * Append one entry under the short audit lock and fsync before return.
 * The existing log (if any) is re-verified first; a broken chain refuses
 * the append. Returns the written entry (including its hash).
 */
export async function appendAuditEntry(auditPath, record, options = {}) {
  assertAuditPathString(auditPath);
  const candidate = validateAuditRecord(record);
  const maxAuditBytes = Number.isInteger(options.maxAuditBytes) && options.maxAuditBytes > 0
    ? options.maxAuditBytes
    : DEFAULT_MAX_AUDIT_BYTES;
  const parentDir = path.dirname(auditPath);
  const lockDir = path.join(parentDir, AUDIT_LOCK_NAME);
  const handle = await acquireLockDir(lockDir, {
    timeoutMs: options.lockTimeoutMs ?? 2000,
    staleMs: options.lockStaleMs,
    tool: 'briklet-audit',
    expectedUid: options.expectedUid,
    nowFn: options.nowFn,
    sleepFn: options.sleepFn,
  });
  try {
    let existingBytes = null;
    let existed = false;
    let checkedStat = null;
    try {
      // Identity of the pre-verified file: the append fd below must be
      // this same dev/ino (closes the read-then-append swap window).
      checkedStat = assertSafeExistingFile(auditPath, {
        maxBytes: maxAuditBytes,
        expectedUid: options.expectedUid,
      }).stat;
      existingBytes = readSafeFileBytes(auditPath, {
        maxBytes: maxAuditBytes,
        expectedUid: options.expectedUid,
        unreadableCode: 'PATH_UNSAFE',
        unreadableMessage: 'Audit log could not be read safely.',
      });
      existed = true;
    } catch (err) {
      if (!(err instanceof McpError && err.code === 'PATH_MISSING')) throw err;
    }
    let seq = 1;
    let prevHash = GENESIS_HASH;
    if (existed && existingBytes.length > 0) {
      const checked = parseAndVerifyBytes(existingBytes);
      if (!checked.ok) {
        throw new McpError('AUDIT_INVALID', 'Existing audit log failed verification; refusing to append.', {
          error: checked.error,
          failedLine: checked.failedLine,
        });
      }
      seq = checked.count + 1;
      prevHash = checked.headHash;
    }
    const entryWithout = {
      seq,
      ts: resolveAuditNow(options).toISOString(),
      clientId: candidate.clientId,
      tool: candidate.tool,
      targetIds: candidate.targetIds,
      payloadHash: candidate.payloadHash,
      revisionBefore: candidate.revisionBefore,
      revisionAfter: candidate.revisionAfter,
      outcome: candidate.outcome,
      ...(candidate.errorCode ? { errorCode: candidate.errorCode } : {}),
      prevHash,
    };
    const hash = sha256Hex(stableStringify(entryWithout));
    const entry = { ...entryWithout, hash };
    assertNoSensitiveMaterial(entry);
    const bytes = Buffer.from(`${JSON.stringify(entry)}\n`, 'utf8');
    const flags = existed
      ? fsConstants.O_WRONLY | fsConstants.O_APPEND | (fsConstants.O_NOFOLLOW ?? 0)
      : fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0);
    let fd;
    try {
      fd = fs.openSync(auditPath, flags, 0o600);
    } catch {
      throw new McpError('PATH_UNSAFE', 'Audit log could not be opened safely.');
    }
    try {
      if (existed) {
        // F-2: re-verify the opened fd against the pre-verified file
        // (regular file, current UID, same dev/ino), refuse a
        // world-writable log untouched, and tighten any looser mode
        // (e.g. a copied/restored 0o644) to 0o600 before appending.
        const opened = fs.fstatSync(fd);
        const expectedUid = options.expectedUid
          ?? (typeof process.getuid === 'function' ? process.getuid() : undefined);
        if (!opened.isFile()
          || opened.dev !== checkedStat.dev
          || opened.ino !== checkedStat.ino
          || (expectedUid !== undefined && opened.uid !== expectedUid)
          || (opened.mode & 0o002) !== 0) {
          throw new McpError('PATH_UNSAFE', 'Audit log failed safety checks.');
        }
        fs.fchmodSync(fd, 0o600);
      }
      let offset = 0;
      while (offset < bytes.length) {
        // No explicit position: with O_APPEND the OS writes at end-of-file;
        // an explicit offset would overwrite earlier entries on macOS.
        offset += fs.writeSync(fd, bytes, offset, bytes.length - offset);
      }
      fs.fsyncSync(fd);
    } catch (err) {
      if (err instanceof McpError) throw err;
      throw new McpError('PATH_UNSAFE', 'Audit log write failed safely.');
    } finally {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
    if (!existed) fsyncDirBestEffort(parentDir);
    return entry;
  } finally {
    handle.release();
  }
}

/**
 * Verify the audit log at auditPath without modifying it. Returns
 * { ok, count, headHash, error?, failedLine? }; an absent log verifies
 * as an empty chain (count 0, headHash 'GENESIS'). Unsafe paths fail
 * closed with ok:false and no content read beyond the safe-read gate.
 */
export function verifyAuditLog(auditPath, options = {}) {
  try {
    assertAuditPathString(auditPath);
    assertSafePathComponents(path.dirname(auditPath));
  } catch (err) {
    return {
      ok: false,
      count: 0,
      headHash: null,
      error: err instanceof McpError ? err.code : 'PATH_UNSAFE',
    };
  }
  const maxAuditBytes = Number.isInteger(options.maxAuditBytes) && options.maxAuditBytes > 0
    ? options.maxAuditBytes
    : DEFAULT_MAX_AUDIT_BYTES;
  // F-2 (Gate C-G06): an existing log with any group/other permission
  // bits fails closed — the audit log must be owner-only (0o600).
  try {
    const checked = assertSafeExistingFile(auditPath, {
      maxBytes: maxAuditBytes,
      expectedUid: options.expectedUid,
    });
    if ((checked.stat.mode & 0o077) !== 0) {
      return { ok: false, count: 0, headHash: null, error: 'PATH_UNSAFE' };
    }
  } catch (err) {
    if (err instanceof McpError && err.code === 'PATH_MISSING') {
      if (options.expectedHeadHash !== undefined && options.expectedHeadHash !== GENESIS_HASH) {
        return { ok: false, count: 0, headHash: GENESIS_HASH, error: 'HEAD_HASH_MISMATCH' };
      }
      return { ok: true, count: 0, headHash: GENESIS_HASH };
    }
    return {
      ok: false,
      count: 0,
      headHash: null,
      error: err instanceof McpError ? err.code : 'PATH_UNSAFE',
    };
  }
  let bytes;
  try {
    bytes = readSafeFileBytes(auditPath, {
      maxBytes: maxAuditBytes,
      expectedUid: options.expectedUid,
      unreadableCode: 'PATH_UNSAFE',
      unreadableMessage: 'Audit log could not be read safely.',
    });
  } catch (err) {
    if (err instanceof McpError && err.code === 'PATH_MISSING') {
      if (options.expectedHeadHash !== undefined && options.expectedHeadHash !== GENESIS_HASH) {
        return { ok: false, count: 0, headHash: GENESIS_HASH, error: 'HEAD_HASH_MISMATCH' };
      }
      return { ok: true, count: 0, headHash: GENESIS_HASH };
    }
    return {
      ok: false,
      count: 0,
      headHash: null,
      error: err instanceof McpError ? err.code : 'PATH_UNSAFE',
    };
  }
  const checked = parseAndVerifyBytes(bytes);
  if (!checked.ok) {
    return {
      ok: false,
      count: checked.count,
      headHash: checked.headHash,
      error: checked.error,
      failedLine: checked.failedLine,
    };
  }
  if (options.expectedHeadHash !== undefined && options.expectedHeadHash !== checked.headHash) {
    return { ok: false, count: checked.count, headHash: checked.headHash, error: 'HEAD_HASH_MISMATCH' };
  }
  return { ok: true, count: checked.count, headHash: checked.headHash };
}
