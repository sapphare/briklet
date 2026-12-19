/** React binding for the shared readiness service (§12). React-free logic
    lives in ./readiness.ts so node suites import it directly.

    Contract for consumers (Brikky, translation, story/cards/cloze, roleplay):
    - `readiness.canRequest` is advisory. Render the reason when false.
    - Mounting never starts a credential check. `recheck()` is the explicit
      "Test connection" action; it is single-flight per provider+model.
    - After a real request fails, call `reportAiError(settings.ai, error)` so
      the next surface sees the same state. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import type { AiSettings } from '../../types';
import {
  aiSettingsIdentityKey,
  deriveAiReadiness,
  readAiReadiness,
  runGuardedRecheck,
  subscribeAiReadiness,
  type AiReadiness,
} from './readiness';

export interface UseAiReadinessResult {
  readiness: AiReadiness;
  /** True only while `recheck()` (or an explicit probe) is running. */
  checking: boolean;
  /** Explicit availability probe. The only path here that may hit the network. */
  recheck: () => Promise<AiReadiness>;
}

const loadingReadiness = (settings: AiSettings): AiReadiness =>
  deriveAiReadiness({ settings, keyPresent: false, checking: true });

/** Identity of the outgoing request a probe was started for (shared pure
    helper in readiness.ts, also used by the guarded-recheck runner). */
const settingsIdentityKey = aiSettingsIdentityKey;

export function useAiReadiness(): UseAiReadinessResult {
  const { settings } = useApp();
  const ai = settings.ai;
  const aiRef = useRef(ai);
  aiRef.current = ai;
  const mountedRef = useRef(true);
  const [readiness, setReadiness] = useState<AiReadiness>(() => loadingReadiness(ai));
  const [checking, setChecking] = useState(false);
  const recheckSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    // Show "checking" only until the cached verdict is read; this never
    // touches the network and settles in one storage read per provider.
    setReadiness(loadingReadiness(aiRef.current));
    void readAiReadiness(aiRef.current)
      .then(next => { if (active) setReadiness(next); })
      .catch(() => { if (active) setReadiness(deriveAiReadiness({ settings: aiRef.current, keyPresent: false })); });
    return () => { active = false; };
    // Any input that changes the outgoing request identity re-reads readiness.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai.enabled, ai.mode, ai.provider, ai.openRouterModel, ai.anthropicModel]);

  // Live sync (PRIV-04): another mounted surface (or Settings) recording a
  // key check or a real request outcome re-reads the shared cache here, so
  // every dialog shows the same state without remounting. Network-free.
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeAiReadiness(() => {
      if (!active || !mountedRef.current) return;
      const captured = aiRef.current;
      const capturedKey = settingsIdentityKey(captured);
      void readAiReadiness(captured)
        .then(next => {
          if (active && mountedRef.current && settingsIdentityKey(aiRef.current) === capturedKey) setReadiness(next);
        })
        .catch(() => {
          if (active && mountedRef.current && settingsIdentityKey(aiRef.current) === capturedKey) {
            setReadiness(deriveAiReadiness({ settings: captured, keyPresent: false }));
          }
        });
    });
    return () => { active = false; unsubscribe(); };
  }, []);

  // The sequence/identity/mount settlement lives in readiness.ts
  // (`runGuardedRecheck`) so Node race tests exercise this exact code.
  const recheck = useCallback(() => runGuardedRecheck({
    seqRef: recheckSeqRef,
    captureSettings: () => aiRef.current,
    currentSettings: () => aiRef.current,
    isMounted: () => mountedRef.current,
    onCommit: setReadiness,
    onCheckingChange: setChecking,
  }), []);

  return { readiness, checking, recheck };
}
