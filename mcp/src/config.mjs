// MCP config loading (Batch B1). Loaded fresh on EVERY request with zero
// persistent cache, so disable/revoke takes effect on the very next call
// (Gate B-G07). STRICT DEFAULT-DENY (RECONCILED-SPEC D6 / Gate B-G03):
// an absent config denies all access (MCP_DISABLED); an empty or malformed
// config fails closed (CONFIG_INVALID). No environment variable can widen
// the allowlists or enable writes.

import fs from 'node:fs';
import path from 'node:path';
import { McpError } from './envelope.mjs';
import { defaultDataDir, readSafeFileBytes } from './stateStore.mjs';

export const CATEGORIES = Object.freeze([
  'profile',
  'languages',
  'preferences',
  'vocabulary',
  'review',
  'statistics',
  'library',
  'readingContext',
  'activity',
]);

export const DEFAULT_DENY_CONFIG = Object.freeze({
  enabled: false,
  writeEnabled: false,
  allowedCategories: Object.freeze([]),
  allowedLanguages: Object.freeze([]),
});

export const MCP_CONFIG_FILE_NAME = 'mcp-config.json';
export const DISABLED_MARKER_NAME = 'mcp.disabled';

const ALLOWED_KEYS = new Set(['enabled', 'writeEnabled', 'allowedCategories', 'allowedLanguages']);

/**
 * Resolve where the MCP config lives: explicit option (CLI --config),
 * then the BRIKLET_MCP_CONFIG environment variable (location only — it can
 * never widen permissions), then <defaultDataDir>/mcp-config.json.
 */
export function resolveConfigPath(options = {}) {
  const explicit = options.configPath
    ?? (options.env && typeof options.env.BRIKLET_MCP_CONFIG === 'string' && options.env.BRIKLET_MCP_CONFIG.length > 0
      ? options.env.BRIKLET_MCP_CONFIG
      : undefined)
    ?? (options.env === undefined && process.env.BRIKLET_MCP_CONFIG
      ? process.env.BRIKLET_MCP_CONFIG
      : undefined);
  if (explicit !== undefined) {
    if (typeof explicit !== 'string' || explicit.trim().length === 0) {
      throw new McpError('CONFIG_INVALID', 'MCP config path is invalid.');
    }
    return path.resolve(explicit.trim());
  }
  const base = options.defaultDataDir ?? defaultDataDir(options.homeDir);
  return path.join(base, MCP_CONFIG_FILE_NAME);
}

function invalid(message) {
  return new McpError('CONFIG_INVALID', message);
}

function validateConfigObject(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw invalid('MCP config root must be a JSON object.');
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) {
      throw invalid(`Unknown MCP config key: ${key}.`);
    }
  }
  if (typeof raw.enabled !== 'boolean') {
    throw invalid('MCP config "enabled" must be a boolean.');
  }
  let writeEnabled = false;
  if (raw.writeEnabled !== undefined) {
    if (typeof raw.writeEnabled !== 'boolean') {
      throw invalid('MCP config "writeEnabled" must be a boolean.');
    }
    writeEnabled = raw.writeEnabled;
  }
  let allowedCategories = [];
  if (raw.allowedCategories !== undefined) {
    if (!Array.isArray(raw.allowedCategories)) {
      throw invalid('MCP config "allowedCategories" must be an array.');
    }
    for (const category of raw.allowedCategories) {
      if (typeof category !== 'string' || !CATEGORIES.includes(category)) {
        throw invalid(`Unknown MCP category in config: ${String(category)}.`);
      }
    }
    allowedCategories = [...new Set(raw.allowedCategories)];
  }
  let allowedLanguages = [];
  if (raw.allowedLanguages !== undefined) {
    if (!Array.isArray(raw.allowedLanguages)) {
      throw invalid('MCP config "allowedLanguages" must be an array.');
    }
    for (const language of raw.allowedLanguages) {
      if (typeof language !== 'string' || language.trim().length === 0 || /[\u0000-\u001F\u007F]/.test(language)) {
        throw invalid('MCP config "allowedLanguages" entries must be non-empty strings.');
      }
    }
    allowedLanguages = [...new Set(raw.allowedLanguages)];
  }
  return {
    enabled: raw.enabled,
    writeEnabled,
    allowedCategories,
    allowedLanguages,
  };
}

/**
 * Load and validate the MCP config from disk RIGHT NOW (no caching).
 * Returns { config, configPath, configDir } only when MCP access is
 * enabled. Throws McpError MCP_DISABLED (absent config, kill-switch
 * marker, or enabled !== true) or CONFIG_INVALID (empty/malformed/
 * unsafe config). Never touches the state file.
 */
export function loadConfig(options = {}) {
  const configPath = resolveConfigPath(options);
  const configDir = path.dirname(configPath);
  // Kill switch first: any marker file (even a dangling link) disables.
  let markerPresent = false;
  try {
    fs.lstatSync(path.join(configDir, DISABLED_MARKER_NAME));
    markerPresent = true;
  } catch (err) {
    if (!err || err.code !== 'ENOENT') {
      throw invalid('MCP disabled marker could not be inspected.');
    }
  }
  if (markerPresent) {
    throw new McpError('MCP_DISABLED', 'MCP access is disabled (kill-switch marker present).');
  }
  let rawText;
  let configBytes;
  try {
    // Shared safe read (O_NOFOLLOW + fstat TOCTOU guard): no
    // check-then-read-by-path window for the config file either.
    configBytes = readSafeFileBytes(configPath, {
      maxBytes: 1024 * 1024,
      unreadableCode: 'CONFIG_INVALID',
      unreadableMessage: 'MCP config could not be read.',
    });
  } catch (err) {
    if (err instanceof McpError && err.code === 'PATH_MISSING') {
      throw new McpError('MCP_DISABLED', 'MCP config is absent; access is denied by default.');
    }
    if (err instanceof McpError) {
      throw invalid('MCP config path is unsafe.');
    }
    throw invalid('MCP config could not be read.');
  }
  try {
    rawText = new TextDecoder('utf-8', { fatal: true }).decode(configBytes);
  } catch {
    throw invalid('MCP config is not valid UTF-8.');
  }
  if (rawText.trim().length === 0) {
    throw invalid('MCP config file is empty.');
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw invalid('MCP config is not valid JSON.');
  }
  const config = validateConfigObject(parsed);
  if (config.enabled !== true) {
    throw new McpError('MCP_DISABLED', 'MCP access is disabled in config.');
  }
  return { config, configPath, configDir };
}

export function assertCategoryAllowed(config, category) {
  if (typeof category !== 'string' || !CATEGORIES.includes(category)) {
    throw new McpError('CATEGORY_NOT_ALLOWED', `Unknown MCP category: ${String(category)}.`);
  }
  if (!config || !Array.isArray(config.allowedCategories) || !config.allowedCategories.includes(category)) {
    throw new McpError('CATEGORY_NOT_ALLOWED', `MCP category is not allowed: ${category}.`);
  }
}

export function assertLanguageAllowed(config, language) {
  if (typeof language !== 'string' || language.trim().length === 0 || /[\u0000-\u001F\u007F]/.test(language)) {
    throw new McpError('LANGUAGE_NOT_ALLOWED', 'Language must be a non-empty string.');
  }
  const allowed = config && Array.isArray(config.allowedLanguages) ? config.allowedLanguages : [];
  if (allowed.includes('*')) return;
  if (!allowed.includes(language)) {
    throw new McpError('LANGUAGE_NOT_ALLOWED', `MCP language is not allowed: ${language}.`);
  }
}

/** Config allowlist ∩ the state's configured languages (order-preserving). */
export function effectiveLanguages(config, configuredIds) {
  const configured = Array.isArray(configuredIds) ? configuredIds : [];
  const allowed = config && Array.isArray(config.allowedLanguages) ? config.allowedLanguages : [];
  if (allowed.includes('*')) return [...configured];
  return configured.filter((id) => allowed.includes(id));
}

export function assertWriteEnabled(config) {
  if (!config || config.writeEnabled !== true) {
    throw new McpError('WRITE_DISABLED', 'MCP structured writes are disabled.');
  }
}
