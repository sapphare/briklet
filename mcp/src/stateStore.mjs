// Canonical read-only state store for the MCP server (Batch B1, Phase 1).
// Mirrors macos/briklet_store.py resolution (default data dir + config.json
// data_dir) but NEVER creates directories or files and never writes.
// Path hardening (Gate B-G06): component-wise symlink rejection (with the
// macOS system aliases /var, /tmp, /etc tolerated), regular-file, owner,
// world-writable, size and JSON-depth checks. Error messages never echo
// absolute paths outside the authorized data directory.

import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpError, sha256Hex } from './envelope.mjs';

export const DEFAULT_MAX_STATE_BYTES = 50 * 1024 * 1024;
export const MAX_JSON_DEPTH = 64;
export const STATE_FILE_NAME = 'briklet_state.json';
export const DESKTOP_CONFIG_NAME = 'config.json';

// macOS system aliases: component -> canonical target. These are the only
// symlink components tolerated; every deeper component must be a real
// directory/file component.
const SYSTEM_ALIASES = new Map([
  ['/var', '/private/var'],
  ['/tmp', '/private/tmp'],
  ['/etc', '/private/etc'],
]);

function hasControlChars(text) {
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001F\u007F]/.test(text);
}

function assertCleanPathString(value, what) {
  if (typeof value !== 'string' || value.length === 0 || hasControlChars(value) || value.includes('\0')) {
    throw new McpError('PATH_INVALID', `${what} must be a non-empty string without control characters.`);
  }
}

/** Reject `..` segments in the raw (pre-resolution) path text. */
export function assertNoParentSegments(rawPath, what = 'Path') {
  assertCleanPathString(rawPath, what);
  const segments = rawPath.split(/[\\/]+/);
  if (segments.includes('..')) {
    throw new McpError('PATH_INVALID', `${what} must not contain '..' segments.`);
  }
}

export function expandLeadingTilde(rawPath) {
  if (rawPath === '~') return os.homedir();
  if (rawPath.startsWith('~/') || rawPath.startsWith('~\\')) {
    // Concatenate without path.join normalization so '..' segments survive
    // for assertNoParentSegments to reject (path.join would collapse them).
    const home = os.homedir().replace(/[\\/]+$/, '');
    return `${home}/${rawPath.slice(2)}`;
  }
  return rawPath;
}

export function defaultDataDir(homeDir) {
  const home = homeDir ?? os.homedir();
  assertCleanPathString(home, 'Home directory');
  return path.join(home, 'Library', 'Application Support', 'Briklet');
}

/**
 * Walk every component of an absolute path with lstat. Symlink components
 * fail closed except the macOS system aliases above. Missing trailing
 * components stop the walk (existence is the caller's concern).
 * Returns the realpath when the full path exists, else null.
 */
export function assertSafePathComponents(absPath) {
  let current = path.parse(absPath).root;
  const parts = absPath.split(path.sep).filter((part) => part.length > 0);
  for (const part of parts) {
    current = path.join(current, part);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw new McpError('PATH_UNSAFE', 'Path component could not be inspected.');
    }
    if (stat.isSymbolicLink()) {
      const target = SYSTEM_ALIASES.get(current);
      let real = null;
      try { real = fs.realpathSync(current); } catch { real = null; }
      if (!target || real !== target) {
        throw new McpError('PATH_UNSAFE', 'Path contains a symbolic link.');
      }
    }
  }
  try {
    return fs.realpathSync(absPath);
  } catch {
    return null;
  }
}

/**
 * Validate an existing file: safe components, regular file (not FIFO,
 * device, directory or socket), current-UID ownership, not
 * world-writable, size cap. Returns { stat, realPath } from lstat.
 */
export function assertSafeExistingFile(absPath, options = {}) {
  assertCleanPathString(absPath, 'Path');
  if (!path.isAbsolute(absPath)) {
    throw new McpError('PATH_INVALID', 'Path must be absolute.');
  }
  // Every entry point enforces the no-traversal invariant, including
  // direct readState({ statePath }) callers that bypass resolveStatePath.
  assertNoParentSegments(absPath, 'Path');
  const realPath = assertSafePathComponents(absPath);
  let stat;
  try {
    stat = fs.lstatSync(absPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new McpError('PATH_MISSING', 'File does not exist.');
    }
    throw new McpError('PATH_UNSAFE', 'File could not be inspected.');
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new McpError('PATH_UNSAFE', 'Path is not a regular file.');
  }
  const expectedUid = options.expectedUid ?? (typeof process.getuid === 'function' ? process.getuid() : undefined);
  if (expectedUid !== undefined && stat.uid !== expectedUid) {
    throw new McpError('PATH_UNSAFE', 'File is not owned by the current user.');
  }
  if ((stat.mode & 0o002) !== 0) {
    throw new McpError('PATH_UNSAFE', 'File is world-writable.');
  }
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_STATE_BYTES;
  if (stat.size > maxBytes) {
    throw new McpError('STATE_TOO_LARGE', 'State file exceeds the maximum size.', { bytes: stat.size, maxBytes });
  }
  return { stat, realPath: realPath ?? absPath };
}

/**
 * Bounded safe read shared by the state file and the config files:
 * assertSafeExistingFile checks, then open with O_NOFOLLOW, fstat the
 * opened file and require dev/ino/size/uid/mode to match the inspected
 * file (TOCTOU guard), then read exactly the inspected size. Raw
 * filesystem errors are wrapped in a generic McpError (options.
 * unreadableCode / unreadableMessage) that never echoes the path;
 * PATH_MISSING and other typed checks from assertSafeExistingFile
 * propagate unchanged so callers can map absence themselves.
 * Returns the exact Buffer read. Creates/modifies nothing.
 */
export function readSafeFileBytes(absPath, options = {}) {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_STATE_BYTES;
  const checked = assertSafeExistingFile(absPath, { maxBytes, expectedUid: options.expectedUid });
  const unreadable = () => new McpError(
    options.unreadableCode ?? 'PATH_UNSAFE',
    options.unreadableMessage ?? 'File could not be read safely.',
  );
  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  let fd;
  try {
    fd = fs.openSync(absPath, fsConstants.O_RDONLY | noFollow);
  } catch {
    throw unreadable();
  }
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile()
      || opened.dev !== checked.stat.dev
      || opened.ino !== checked.stat.ino
      || opened.size !== checked.stat.size
      || opened.uid !== checked.stat.uid
      || (opened.mode & 0o777) !== (checked.stat.mode & 0o777)) {
      throw new McpError('PATH_UNSAFE', 'File changed during inspection.');
    }
    const buffer = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < opened.size) {
      const bytesRead = fs.readSync(fd, buffer, offset, opened.size - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return offset === opened.size ? buffer : buffer.subarray(0, offset);
  } catch (err) {
    if (err instanceof McpError) throw err;
    throw unreadable();
  } finally {
    try { fs.closeSync(fd); } catch { /* best effort close */ }
  }
}

/**
 * Resolve the state path. Explicit --state-file must be absolute (never
 * relative, never from tool arguments). Otherwise mirror the desktop
 * store: <defaultDataDir>/config.json may carry an absolute `data_dir`.
 */
export function resolveStatePath(options = {}) {
  if (options.stateFileArg !== undefined && options.stateFileArg !== null) {
    const raw = options.stateFileArg;
    assertCleanPathString(raw, '--state-file path');
    assertNoParentSegments(raw, '--state-file path');
    if (!path.isAbsolute(raw)) {
      throw new McpError('PATH_INVALID', '--state-file must be an absolute path.');
    }
    return path.resolve(raw);
  }
  const home = options.homeDir ?? os.homedir();
  const baseDir = defaultDataDir(home);
  const configFile = path.join(baseDir, DESKTOP_CONFIG_NAME);
  let dataDir = baseDir;
  let rawConfig = null;
  try {
    // Present-but-unsafe config fails closed via the shared safe read
    // (O_NOFOLLOW + fstat TOCTOU guard). Only a genuinely absent config
    // falls back to the default dir; any non-ENOENT read failure (e.g.
    // EACCES) fails closed as STATE_INVALID instead of silently
    // falling back.
    const bytes = readSafeFileBytes(configFile, {
      maxBytes: 1024 * 1024,
      unreadableCode: 'STATE_INVALID',
      unreadableMessage: 'Desktop config file could not be read.',
    });
    try {
      rawConfig = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new McpError('STATE_INVALID', 'Desktop config file is not valid UTF-8.');
    }
  } catch (err) {
    if (err instanceof McpError && err.code === 'PATH_MISSING') {
      rawConfig = null;
    } else if (err instanceof McpError) {
      throw err;
    } else {
      throw new McpError('STATE_INVALID', 'Desktop config file could not be read.');
    }
  }
  if (rawConfig !== null && rawConfig.trim().length > 0) {
    let parsed;
    try {
      parsed = JSON.parse(rawConfig);
    } catch {
      throw new McpError('STATE_INVALID', 'Desktop config file is not valid JSON.');
    }
    const custom = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed.data_dir : undefined;
    if (custom !== undefined && custom !== null && custom !== '') {
      if (typeof custom !== 'string' || custom.trim().length === 0) {
        throw new McpError('PATH_INVALID', 'Configured data directory is invalid.');
      }
      const trimmed = custom.trim();
      // Reject traversal in the raw value BEFORE tilde expansion (so
      // "~/../x" cannot be collapsed away), and again after expansion.
      assertNoParentSegments(trimmed, 'Configured data directory');
      const expanded = expandLeadingTilde(trimmed);
      assertNoParentSegments(expanded, 'Configured data directory');
      if (!path.isAbsolute(expanded)) {
        throw new McpError('PATH_INVALID', 'Configured data directory must be absolute.');
      }
      dataDir = path.resolve(expanded);
    }
  }
  return path.join(dataDir, STATE_FILE_NAME);
}

export function jsonDepth(value) {
  let max = 0;
  const stack = [{ node: value, depth: 1 }];
  while (stack.length > 0) {
    const { node, depth } = stack.pop();
    if (depth > max) max = depth;
    if (Array.isArray(node)) {
      for (const item of node) stack.push({ node: item, depth: depth + 1 });
    } else if (node && typeof node === 'object') {
      for (const item of Object.values(node)) stack.push({ node: item, depth: depth + 1 });
    }
  }
  return max;
}

/**
 * Read and parse the canonical state file read-only.
 * Returns { rawBytes, state, revision, statePath } where revision is the
 * sha256 hex of the exact bytes read. Creates/modifies nothing.
 */
export function readState(options = {}) {
  const statePath = options.statePath ?? resolveStatePath(options);
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_STATE_BYTES;
  let rawBytes;
  try {
    // Shared safe read: asserts components/regular/owner/mode/size and
    // '..' segments, opens with O_NOFOLLOW, fstat TOCTOU guard. Raw fs
    // errors (e.g. EACCES) surface as generic typed McpErrors from the
    // helper, never as plain Errors echoing the absolute path.
    rawBytes = readSafeFileBytes(statePath, { maxBytes, expectedUid: options.expectedUid });
  } catch (err) {
    if (err instanceof McpError && err.code === 'PATH_MISSING') {
      throw new McpError('STATE_NOT_FOUND', 'State file not found; open and save Briklet desktop once.');
    }
    throw err;
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  } catch {
    throw new McpError('STATE_INVALID', 'State file is not valid UTF-8.');
  }
  let state;
  try {
    state = JSON.parse(text);
  } catch (err) {
    if (err instanceof RangeError) {
      throw new McpError('STATE_INVALID', 'State file JSON nesting is too deep.');
    }
    throw new McpError('STATE_INVALID', 'State file is not valid JSON.');
  }
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    throw new McpError('STATE_INVALID', 'State file root must be a JSON object.');
  }
  if (jsonDepth(state) > MAX_JSON_DEPTH) {
    throw new McpError('STATE_INVALID', 'State file JSON nesting exceeds the maximum depth.', { maxDepth: MAX_JSON_DEPTH });
  }
  return {
    rawBytes,
    state,
    revision: sha256Hex(rawBytes),
    statePath,
  };
}
