/**
 * Settings recency merge for hydration.
 *
 * IndexedDB is the source of truth, but the pagehide flush writes the
 * localStorage mirror synchronously while its IndexedDB write is best-effort.
 * A change made less than the 500 ms persist debounce before a full unload can
 * therefore leave the mirror newer than IndexedDB; booting from IndexedDB alone
 * silently reverted that change (data13 #3 fixed readingProgress only).
 *
 * The merge is deliberately settings-only. Whole-state recency would risk
 * resurrecting deleted texts/vocabulary, and readingProgress already carries a
 * per-text updatedAt.
 */
import type { AppState } from '../types';

/** Finite numeric stamp, else 0. Legacy states (and malformed imports) are oldest. */
export const settingsStamp = (
  state: Pick<AppState, 'settingsUpdatedAt'> | null | undefined,
): number => {
  const value = state?.settingsUpdatedAt;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
};

export interface SettingsMerge {
  settings: AppState['settings'];
  settingsUpdatedAt: number;
  /** True when the boot snapshot (mirror) held the newer settings. */
  usedMirror: boolean;
}

/**
 * Pick settings between the IndexedDB record and the boot snapshot.
 *
 * - Mirror STRICTLY newer → mirror wins (the rapid-exit case).
 * - Equal stamps → IndexedDB wins: both describe the same change, and IDB is
 *   authoritative.
 * - Legacy records without a stamp (0) → a stamped mirror wins; with neither
 *   stamped, IDB wins.
 *
 * AI consent is part of `settings`, so a newer mirror carrying
 * `ai.enabled: false` wins as a whole object; an older mirror can never
 * re-enable AI over a newer IndexedDB record.
 */
export function mergeSettingsByRecency(
  idb: Pick<AppState, 'settings' | 'settingsUpdatedAt'>,
  boot: Pick<AppState, 'settings' | 'settingsUpdatedAt'>,
): SettingsMerge {
  const idbStamp = settingsStamp(idb);
  const bootStamp = settingsStamp(boot);
  const usedMirror = bootStamp > idbStamp;
  return {
    settings: usedMirror ? boot.settings : idb.settings,
    // Stamp the converged state so the next write carries the newest recency.
    settingsUpdatedAt: Math.max(idbStamp, bootStamp),
    usedMirror,
  };
}

export interface HydrationReconcile {
  state: AppState;
  /** True when the reconciled state must be written back to IndexedDB now
      (the mirror held the winning/full state and IDB still has the old one). */
  convergeIdb: boolean;
}

/**
 * Reconcile the IndexedDB record with the boot snapshot at hydration.
 *
 * Normal case: settings merge by recency (see above) and readingProgress
 * merges per text by `updatedAt`; everything else comes from IndexedDB.
 *
 * Authoritative-mirror case (P2-2): a durable import/reset whose IndexedDB
 * write failed fell back to the localStorage mirror, which is then the ONLY
 * copy of the new full state. The fallback stamps the mirror with the
 * state's `settingsUpdatedAt` (the authoritative stamp). When the boot
 * snapshot really came from that mirror and its stamp is at least the
 * authoritative stamp, the WHOLE mirror state wins — texts, vocabulary,
 * languages, gamification, preferences, settings and readingProgress — so
 * no stale IndexedDB field (old library after an import, resurrected data
 * after a clear) can leak back. Callers converge IDB from it immediately.
 */
export function reconcileHydratedState(
  idbState: AppState,
  bootState: AppState,
  options: { bootedFromMirror: boolean; mirrorAuthoritativeStamp?: number },
): HydrationReconcile {
  const authStamp = options.mirrorAuthoritativeStamp ?? 0;
  if (
    options.bootedFromMirror
    && Number.isFinite(authStamp)
    && authStamp > 0
    && settingsStamp(bootState) >= authStamp
  ) {
    return { state: bootState, convergeIdb: true };
  }
  const mergedProgress = { ...idbState.readingProgress };
  for (const [id, entry] of Object.entries(bootState.readingProgress)) {
    const current = mergedProgress[id];
    if (!current || (entry.updatedAt ?? 0) > (current.updatedAt ?? 0)) mergedProgress[id] = entry;
  }
  const mergedSettings = options.bootedFromMirror
    ? mergeSettingsByRecency(idbState, bootState)
    : { settings: idbState.settings, settingsUpdatedAt: settingsStamp(idbState), usedMirror: false };
  return {
    state: {
      ...idbState,
      settings: mergedSettings.settings,
      settingsUpdatedAt: mergedSettings.settingsUpdatedAt,
      readingProgress: mergedProgress,
    },
    convergeIdb: mergedSettings.usedMirror,
  };
}
