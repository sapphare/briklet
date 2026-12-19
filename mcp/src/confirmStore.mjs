// Preview confirmation tokens for MCP writes (Batch C2a, Gates C-G05
// and C-G07 / MCP-W05, MCP-W08). A token is issued after validation and
// preview, bound to the canonical payload hash, the expected state
// revision and a config fingerprint, with a short TTL (default 5 min).
// Consumption is atomic and single-use: the first consume attempt with
// a known token removes it whether it succeeds or fails, so replay and
// tampered retries can never succeed. Tokens are compared with
// crypto.timingSafeEqual. Disabling or changing the config invalidates
// pending tokens (invalidateAll / invalidateIfConfigChanged); callers
// re-check config gates again under the state lock before committing.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { McpError, sha256Hex, stableStringify, stripControlChars } from './envelope.mjs';

export const FORBIDDEN_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);
export const DEFAULT_CONFIRM_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_MAX_PENDING_CONFIRMS = 256;

const FORBIDDEN_KEY_SET = new Set(FORBIDDEN_KEYS);
const HEX64_RE = /^[a-f0-9]{64}$/i;

function validatePayloadValue(value, stack) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new McpError('VALIDATION_ERROR', 'Payload numbers must be finite.');
    }
    return;
  }
  if (typeof value !== 'object') {
    throw new McpError('VALIDATION_ERROR', 'Payload contains a non-JSON value.');
  }
  if (stack.has(value)) {
    throw new McpError('VALIDATION_ERROR', 'Payload must not contain cycles.');
  }
  stack.add(value);
  try {
    if (Array.isArray(value)) {
      for (const item of value) validatePayloadValue(item, stack);
      return;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new McpError('VALIDATION_ERROR', 'Payload objects must be plain JSON objects.');
    }
    for (const [key, val] of Object.entries(value)) {
      if (FORBIDDEN_KEY_SET.has(key)) {
        throw new McpError('VALIDATION_ERROR', 'Payload contains a forbidden key.');
      }
      validatePayloadValue(val, stack);
    }
  } finally {
    stack.delete(value);
  }
}

/**
 * SHA-256 of the canonical stable serialization of a JSON payload.
 * Recursively rejects forbidden keys (__proto__, constructor,
 * prototype), cycles, non-finite numbers and non-JSON values.
 */
export function canonicalPayloadHash(payload) {
  validatePayloadValue(payload, new Set());
  return sha256Hex(stableStringify(payload));
}

function safeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function cleanRequiredString(value, what, maxChars = 256) {
  if (typeof value !== 'string') {
    throw new McpError('VALIDATION_ERROR', `${what} must be a string.`);
  }
  const cleaned = stripControlChars(value).trim();
  if (cleaned.length === 0 || cleaned.length > maxChars) {
    throw new McpError('VALIDATION_ERROR', `${what} must be a non-empty string within the length limit.`);
  }
  return cleaned;
}

function cleanExpectedRevision(value) {
  if (value === null) return null;
  return cleanRequiredString(value, 'Expected revision', 128);
}

/**
 * Create an in-memory confirmation store. Options: ttlMs (default
 * 5 min), now (clock function returning epoch ms, default Date.now),
 * maxPending (default 256). All state is per-process memory: tokens do
 * not survive a restart, which fails closed (a fresh preview is needed).
 */
export function createConfirmStore(options = {}) {
  const ttlMs = options.ttlMs ?? DEFAULT_CONFIRM_TTL_MS;
  const maxPending = options.maxPending ?? DEFAULT_MAX_PENDING_CONFIRMS;
  const nowFn = options.now ?? Date.now;
  if (typeof ttlMs !== 'number' || !Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new McpError('VALIDATION_ERROR', 'Confirmation TTL must be a positive number.');
  }
  if (!Number.isInteger(maxPending) || maxPending < 1) {
    throw new McpError('VALIDATION_ERROR', 'Confirmation pending limit must be a positive integer.');
  }
  if (typeof nowFn !== 'function') {
    throw new McpError('VALIDATION_ERROR', 'Confirmation clock must be a function.');
  }
  const pending = new Map();

  function purgeExpired(nowMs) {
    let removed = 0;
    for (const [token, record] of pending) {
      if (nowMs >= record.expiresAt) {
        pending.delete(token);
        removed += 1;
      }
    }
    return removed;
  }

  function validateBinding(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new McpError('VALIDATION_ERROR', 'Confirmation binding must be an object.');
    }
    const tool = cleanRequiredString(input.tool, 'Confirmation tool');
    if (typeof input.payloadHash !== 'string' || !HEX64_RE.test(input.payloadHash)) {
      throw new McpError('VALIDATION_ERROR', 'Confirmation payload hash must be a SHA-256 hex string.');
    }
    return {
      tool,
      payloadHash: input.payloadHash.toLowerCase(),
      expectedRevision: cleanExpectedRevision(input.expectedRevision),
      configFingerprint: cleanRequiredString(input.configFingerprint, 'Confirmation config fingerprint'),
    };
  }

  function invalidateAllPending() {
    const count = pending.size;
    pending.clear();
    return count;
  }

  return {
    /**
     * Issue a single-use token bound to tool + payloadHash +
     * expectedRevision + configFingerprint. Returns { token,
     * expiresAt, tool, payloadHash, expectedRevision,
     * configFingerprint, previewSummary? }.
     */
    issue(input = {}) {
      const binding = validateBinding(input);
      let previewSummary;
      if (input.previewSummary !== undefined) {
        if (typeof input.previewSummary !== 'string' || input.previewSummary.length > 2000) {
          throw new McpError('VALIDATION_ERROR', 'Confirmation preview summary is invalid.');
        }
        previewSummary = stripControlChars(input.previewSummary);
      }
      let previewNow;
      if (input.previewNow !== undefined) {
        if (typeof input.previewNow !== 'number'
          || !Number.isFinite(input.previewNow)
          || !Number.isInteger(input.previewNow)
          || input.previewNow < 0) {
          throw new McpError('VALIDATION_ERROR', 'Confirmation preview clock is invalid.');
        }
        previewNow = input.previewNow;
      }
      const nowMs = nowFn();
      purgeExpired(nowMs);
      if (pending.size >= maxPending) {
        throw new McpError('LIMIT_EXCEEDED', 'Too many pending confirmations; complete or expire one first.');
      }
      let token = randomBytes(32).toString('base64url');
      while (pending.has(token)) {
        token = randomBytes(32).toString('base64url');
      }
      const record = {
        ...binding,
        ...(previewSummary !== undefined ? { previewSummary } : {}),
        ...(previewNow !== undefined ? { previewNow } : {}),
        issuedAt: nowMs,
        expiresAt: nowMs + ttlMs,
      };
      pending.set(token, record);
      return { token, ...record };
    },

    /**
     * Atomically consume a token: a known token is removed on the first
     * attempt regardless of outcome. Throws CONFIRMATION_REQUIRED when
     * no token is supplied, CONFIRMATION_INVALID for unknown/tampered
     * bindings, CONFIRMATION_EXPIRED past the TTL, and STALE_REVISION
     * when the expected revision no longer matches the issued binding.
     */
    consume(input = {}) {
      const token = input && typeof input === 'object' ? input.token : undefined;
      if (token === undefined || token === null || token === '') {
        throw new McpError(
          'CONFIRMATION_REQUIRED',
          'A confirmation token from preview is required before committing.',
        );
      }
      if (typeof token !== 'string') {
        throw new McpError('CONFIRMATION_INVALID', 'Confirmation token is invalid.');
      }
      let foundToken = null;
      let foundRecord = null;
      for (const [storedToken, record] of pending) {
        if (safeEqualString(token, storedToken)) {
          foundToken = storedToken;
          foundRecord = record;
        }
      }
      if (!foundRecord) {
        throw new McpError('CONFIRMATION_INVALID', 'Confirmation token is invalid.');
      }
      // Single-use: remove now, before any binding checks, so no retry
      // of this token can ever succeed.
      pending.delete(foundToken);
      const nowMs = nowFn();
      if (nowMs >= foundRecord.expiresAt) {
        throw new McpError('CONFIRMATION_EXPIRED', 'Confirmation token has expired; preview again.');
      }
      const binding = validateBinding(input);
      if (binding.tool !== foundRecord.tool) {
        throw new McpError('CONFIRMATION_INVALID', 'Confirmation does not match the previewed tool.');
      }
      if (!safeEqualString(binding.payloadHash, foundRecord.payloadHash)) {
        throw new McpError('CONFIRMATION_INVALID', 'Confirmation payload does not match the preview.');
      }
      if (binding.expectedRevision !== foundRecord.expectedRevision) {
        throw new McpError('STALE_REVISION', 'Confirmation revision no longer matches the preview.', {
          expectedRevision: foundRecord.expectedRevision,
        });
      }
      if (!safeEqualString(binding.configFingerprint, foundRecord.configFingerprint)) {
        throw new McpError('CONFIRMATION_INVALID', 'Confirmation config no longer matches the preview.');
      }
      return { ...foundRecord };
    },

    /** Drop every pending token (disable/revoke). Returns the count dropped. */
    invalidateAll() {
      return invalidateAllPending();
    },

    /**
     * Drop tokens issued under any other config fingerprint. An
     * unusable fingerprint fails closed: all pending tokens drop.
     * Returns the count dropped.
     */
    invalidateIfConfigChanged(currentFingerprint) {
      const fingerprint = typeof currentFingerprint === 'string'
        ? stripControlChars(currentFingerprint).trim()
        : '';
      if (fingerprint.length === 0) {
        return invalidateAllPending();
      }
      let removed = 0;
      for (const [token, record] of pending) {
        if (!safeEqualString(record.configFingerprint, fingerprint)) {
          pending.delete(token);
          removed += 1;
        }
      }
      return removed;
    },

    /** Number of live (unexpired) pending tokens. */
    pendingCount() {
      purgeExpired(nowFn());
      return pending.size;
    },
  };
}
