/**
 * Pure external-state merge for desktop live sync (Batch C, Gate C-G08).
 *
 * An external writer (the MCP server) may change the state file while the
 * desktop app is open. This merge brings those changes in without ever
 * losing either side's work:
 *  - Desktop-owned fields ALWAYS come from local: `settings`,
 *    `settingsUpdatedAt`, `preferences`, `languages`, `readingProgress`,
 *    `gamification` (MCP never writes them).
 *  - `schemaVersion` is the max of both sides (caller normalizes).
 *  - `texts` union by `id`, `vocabulary` union by key; for the same entry
 *    the strictly newer `updatedAt` wins (tie → local). Entries unique to
 *    either side survive; unrelated entries stay byte-identical.
 *  - `conflicts` records ids/keys present on both sides with differing
 *    content (informational; newer-wins is the deterministic resolution).
 *  - `appliedExternal` is true iff the merged texts/vocabulary added or
 *    changed anything relative to local.
 *
 * Prototype-safe: forbidden vocabulary keys (`__proto__`, `constructor`,
 * `prototype`) are skipped entirely and never become map keys.
 */
import type { AppState, TextContent, WordAnnotation } from '../types.ts';
import { FORBIDDEN_KEYS } from './fold.ts';
import type { CheckedSaveResult } from './storage.ts';

export interface ExternalMergeResult {
  state: AppState;
  appliedExternal: boolean;
  conflicts: string[];
}

const stamp = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

const sameEntry = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function mergeTexts(
  local: readonly TextContent[],
  external: readonly TextContent[],
  conflicts: string[],
): TextContent[] {
  const merged: TextContent[] = [];
  const byId = new Map<string, TextContent>();
  const absorb = (entries: readonly TextContent[], isExternal: boolean): void => {
    for (const entry of entries) {
      if (!entry || typeof entry.id !== 'string' || !entry.id) {
        // Id-less entries cannot be keyed (normalized states always carry
        // ids): keep both sides' entries so nothing is silently dropped.
        merged.push(entry);
        continue;
      }
      const existing = byId.get(entry.id);
      if (!existing) {
        byId.set(entry.id, entry);
        merged.push(entry);
        continue;
      }
      if (!sameEntry(existing, entry)) conflicts.push(entry.id);
      if (isExternal && stamp(entry.updatedAt) > stamp(existing.updatedAt)) {
        byId.set(entry.id, entry);
        const at = merged.indexOf(existing);
        if (at >= 0) merged[at] = entry;
      }
    }
  };
  absorb(local, false);
  absorb(external, true);
  return merged;
}

function mergeVocabulary(
  local: Record<string, WordAnnotation>,
  external: Record<string, WordAnnotation>,
  conflicts: string[],
): Record<string, WordAnnotation> {
  const merged: Record<string, WordAnnotation> = {};
  const absorb = (source: Record<string, WordAnnotation>, isExternal: boolean): void => {
    for (const key of Object.keys(source)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      const entry = source[key];
      if (!entry || typeof entry !== 'object') continue;
      if (!Object.prototype.hasOwnProperty.call(merged, key)) {
        merged[key] = entry;
        continue;
      }
      const existing = merged[key];
      if (!sameEntry(existing, entry)) conflicts.push(key);
      if (isExternal && stamp(entry.updatedAt) > stamp(existing.updatedAt)) {
        merged[key] = entry;
      }
    }
  };
  absorb(local, false);
  absorb(external, true);
  return merged;
}

export function mergeExternalState(local: AppState, external: AppState): ExternalMergeResult {
  const conflicts: string[] = [];
  const texts = mergeTexts(local.texts ?? [], external.texts ?? [], conflicts);
  const vocabulary = mergeVocabulary(local.vocabulary ?? {}, external.vocabulary ?? {}, conflicts);

  const appliedExternal =
    !sameEntry(texts, local.texts ?? []) || !sameEntry(vocabulary, local.vocabulary ?? {});

  const schemaVersion = Math.max(local.schemaVersion ?? 0, external.schemaVersion ?? 0);
  const state: AppState = {
    schemaVersion: schemaVersion || local.schemaVersion || external.schemaVersion,
    texts,
    vocabulary,
    languages: local.languages,
    settings: local.settings,
    settingsUpdatedAt: local.settingsUpdatedAt,
    preferences: local.preferences,
    readingProgress: local.readingProgress,
    gamification: local.gamification,
  };
  return { state, appliedExternal, conflicts };
}

/** Dependencies for the checked-save recovery ladder (injected so the pure
    ladder is unit-testable without a React/bridge harness). */
export interface CheckedSaveDeps {
  save: (state: AppState, expectedRevision: string | null) => Promise<CheckedSaveResult>;
  loadBundle: () => Promise<{ state: unknown; revision: string | null; error?: string }>;
  normalizeExternal: (raw: unknown) => AppState | null;
  getLocal: () => AppState;
  applyMerged: (merged: AppState) => void;
  notifyPaused: () => void;
  notifyUpdated: () => void;
  delay: (ms: number) => Promise<void>;
  getRevision: () => string | null;
  setRevision: (revision: string | null) => void;
  isReadBlocked: () => boolean;
}

/**
 * One revision-checked desktop save with the Batch C recovery ladder:
 * busy → one retry after 250 ms (with the latest local state); conflict →
 * reload the bundle, merge external into local, commit the merge and retry
 * exactly once (a second conflict pauses with local state kept); any other
 * error → pause notice, local state untouched. Returns true when the disk
 * now matches the (possibly merged) local state.
 */
export async function saveWithExternalMerge(toSave: AppState, deps: CheckedSaveDeps): Promise<boolean> {
  if (deps.isReadBlocked()) {
    deps.notifyPaused();
    return false;
  }
  let result = await deps.save(toSave, deps.getRevision());
  if (result.ok) {
    deps.setRevision(result.revision);
    return true;
  }
  if ('busy' in result && result.busy) {
    await deps.delay(250);
    result = await deps.save(deps.getLocal(), deps.getRevision());
    if (result.ok) {
      deps.setRevision(result.revision);
      return true;
    }
    if ('busy' in result && result.busy) {
      deps.notifyPaused();
      return false;
    }
  }
  if (!('conflict' in result) || !result.conflict) {
    deps.notifyPaused();
    return false;
  }
  const bundle = await deps.loadBundle();
  if (bundle.error || !bundle.state) {
    deps.notifyPaused();
    return false;
  }
  const external = deps.normalizeExternal(bundle.state);
  if (!external) {
    deps.notifyPaused();
    return false;
  }
  const merged = mergeExternalState(deps.getLocal(), external);
  deps.applyMerged(merged.state);
  deps.setRevision(bundle.revision);
  const retry = await deps.save(merged.state, bundle.revision);
  if (retry.ok) {
    deps.setRevision(retry.revision);
    if (merged.appliedExternal) deps.notifyUpdated();
    return true;
  }
  deps.notifyPaused();
  return false;
}
