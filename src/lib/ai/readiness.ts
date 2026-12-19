/** Shared AI readiness (§12). One honest answer to "can this feature talk to
    the provider right now, and how much do we actually know?" — used by
    Brikky, translation, story/cards/cloze, roleplay and Settings instead of
    each dialog re-deriving enabled + key + online + model.

    Design rules:
    - Never touches the network on mount. A probe runs only when a caller
      explicitly asks (Settings "Test connection") or reports a real error.
    - A stored key is not proof that generation works: `verification` says
      whether this session actually checked the key, and `ready` never claims
      more than that.
    - Results are session-cached per provider + model + key generation, so a
      provider/model/key change cannot reuse a stale verdict.
    - This module is React-free so node tests can import it directly. The
      hook lives in ./useAiReadiness.ts. */
import type { AiSettings } from '../../types.ts';
import { verifyKey, AiClientError } from './aiClient.ts';
import type { AiErrorCode, AiKeyCheckResult } from './aiClient.ts';
import { getAiKeyPresence, getAiKey, aiKeyVersion, subscribeAiKeyChange } from './secureKey.ts';

/** Every state a surface may render. Deliberately finer than AiErrorCode so
    the UI can tell "no key yet" from "key rejected" from "model unknown". */
export type AiReadinessCode =
  | 'ai-disabled'
  | 'not-configured'
  | 'key-missing'
  | 'key-unverified'
  | 'checking'
  | 'invalid-key'
  | 'key-forbidden'
  | 'model-unavailable'
  | 'offline'
  | 'rate-limited'
  | 'provider-busy'
  | 'credits'
  | 'provider-error'
  | 'ready';

export interface AiReadiness {
  code: AiReadinessCode;
  /** Advisory, not a hard gate: dialogs may still attempt a request the user
      explicitly retries when the state is transient (rate-limited/busy). */
  canRequest: boolean;
  /** Whether a key is stored for the active provider (session-cached read). */
  keyPresent: boolean;
  /** 'key' only when this session verified the credential itself. A stored
      key alone is 'none'. */
  verification: 'none' | 'key';
  checkedAt: number | null;
  /** Raw provider-facing error that downgraded the state, when there was one. */
  errorCode?: AiErrorCode;
  provider: AiSettings['provider'];
  model: string;
}

export interface ReadinessInput {
  settings: AiSettings;
  keyPresent: boolean;
  checking?: boolean;
  /** Result of this session's key check for the active provider+model. */
  check?: AiKeyCheckResult | null;
  checkedAt?: number | null;
  /** Last meaningful request failure, cleared on success or recheck. */
  lastError?: AiErrorCode | null;
}

export function activeAiModel(settings: AiSettings): string {
  return settings.provider === 'anthropic' ? settings.anthropicModel : settings.openRouterModel;
}

/** Pure derivation. Exported so tests and Settings can reason about a state
    without mounting the hook. */
export function deriveAiReadiness({
  settings,
  keyPresent,
  checking = false,
  check = null,
  checkedAt = null,
  lastError = null,
}: ReadinessInput): AiReadiness {
  const base = {
    provider: settings.provider,
    model: activeAiModel(settings),
    keyPresent,
    checkedAt: null as number | null,
    verification: 'none' as 'none' | 'key',
  };
  if (!settings.enabled) return { ...base, code: 'ai-disabled', canRequest: false };
  // 'managed' exists in the type but has no shipped transport; never claim it
  // is ready. Failure is honest and local, with no network request.
  if (settings.mode !== 'own-key') return { ...base, code: 'not-configured', canRequest: false };
  if (!keyPresent) return { ...base, code: 'key-missing', canRequest: false };
  if (checking) return { ...base, code: 'checking', canRequest: true };

  if (check && !check.ok) {
    const downgrade: AiReadinessCode = check.code === 'unauthorized'
      ? 'invalid-key'
      : check.code === 'forbidden'
        ? 'key-forbidden'
        : check.code === 'offline' || check.code === 'timeout'
          ? 'offline'
          : 'provider-error';
    return { ...base, code: downgrade, canRequest: downgrade === 'offline' || downgrade === 'provider-error' };
  }
  const verified = check?.ok === true;
  const verifiedAt = verified ? checkedAt : null;

  // A real request failure is newer evidence than a successful key check:
  // the key can be valid while the model is gone, credits are out, or the
  // provider is rate limiting. Never hide it behind "ready".
  if (lastError) {
    const mapped = readinessFromError(lastError);
    if (mapped) {
      return {
        ...base,
        code: mapped.code,
        canRequest: mapped.canRequest,
        verification: verified ? 'key' : 'none',
        checkedAt: verifiedAt,
        errorCode: lastError,
      };
    }
  }
  if (verified) return { ...base, code: 'ready', canRequest: true, verification: 'key', checkedAt: verifiedAt };
  return { ...base, code: 'key-unverified', canRequest: true };
}

/** AiErrorCode → readiness, for states a request (not a key check) revealed.
    Returns null for codes that say nothing about readiness. */
function readinessFromError(code: AiErrorCode): { code: AiReadinessCode; canRequest: boolean } | null {
  switch (code) {
    case 'unauthorized': return { code: 'invalid-key', canRequest: false };
    case 'forbidden': return { code: 'key-forbidden', canRequest: false };
    case 'model-unavailable': return { code: 'model-unavailable', canRequest: true };
    case 'credits': return { code: 'credits', canRequest: true };
    case 'offline': return { code: 'offline', canRequest: true };
    case 'timeout': return { code: 'offline', canRequest: true };
    case 'rate-limited': return { code: 'rate-limited', canRequest: true };
    case 'provider-busy': return { code: 'provider-busy', canRequest: true };
    case 'bad-request':
    case 'unavailable':
    case 'invalid-response':
    case 'truncated': return { code: 'provider-error', canRequest: true };
    // Cancellation, disabled and not-configured are caller/policy states, not
    // provider evidence; they must not rewrite readiness.
    default: return null;
  }
}

interface ProbeRecord {
  check: AiKeyCheckResult | null;
  checkedAt: number | null;
  lastError: AiErrorCode | null;
}

const probes = new Map<string, ProbeRecord>();
const probeKey = (provider: AiSettings['provider'], model: string) => `${provider}\u0000${model}\u0000${aiKeyVersion(provider)}`;

function record(settings: AiSettings): ProbeRecord {
  const key = probeKey(settings.provider, activeAiModel(settings));
  const found = probes.get(key);
  if (found) return found;
  const created: ProbeRecord = { check: null, checkedAt: null, lastError: null };
  probes.set(key, created);
  return created;
}

/** Read the cached probe for the active provider+model+key generation. */
export function cachedProbe(settings: AiSettings): { check: AiKeyCheckResult | null; checkedAt: number | null; lastError: AiErrorCode | null } {
  return { ...record(settings) };
}

/** Live subscription (PRIV-04): mounted surfaces re-read readiness when any
    other surface records a key check, reports/clears an error, or drops
    cached verdicts. React-free so the hook and node tests share it. */
const readinessListeners = new Set<() => void>();

export function subscribeAiReadiness(listener: () => void): () => void {
  readinessListeners.add(listener);
  return () => { readinessListeners.delete(listener); };
}

function notifyAiReadinessListeners(): void {
  for (const listener of [...readinessListeners]) {
    try { listener(); } catch { /* a broken surface must not break the reporter */ }
  }
}

/** Store an explicit key-check result (Settings test, or a recheck).

    `generation` is the `aiKeyVersion` captured when the check STARTED. When
    given, a verdict that resolves after the key was replaced is refused
    (returns false): the check tested a key that no longer exists (§F6). */
export function recordAiKeyCheck(settings: AiSettings, check: AiKeyCheckResult, at = Date.now(), generation?: number): boolean {
  if (generation !== undefined && generation !== aiKeyVersion(settings.provider)) return false;
  const entry = record(settings);
  entry.check = check;
  entry.checkedAt = at;
  // A successful key check only disproves credential/network failures. It is
  // not evidence about credits, the model id or rate limits, so those stay.
  if (check.ok && entry.lastError && KEY_CHECK_CLEARS.has(entry.lastError)) entry.lastError = null;
  notifyAiReadinessListeners();
  return true;
}

/** Errors a successful credential check genuinely rules out. */
const KEY_CHECK_CLEARS = new Set<AiErrorCode>(['unauthorized', 'forbidden', 'offline', 'timeout', 'bad-request', 'unavailable']);

/** Store a meaningful request failure so every surface sees the same state.
    Accepts the thrown value so callsites need one line. */
export function reportAiError(settings: AiSettings, error: unknown): AiErrorCode | null {
  const code = error instanceof AiClientError
    ? error.code
    : typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: AiErrorCode }).code
      : null;
  if (!code) return null;
  if (code === 'cancelled' || code === 'disabled' || code === 'not-configured') return null;
  const entry = record(settings);
  entry.lastError = code;
  notifyAiReadinessListeners();
  return code;
}

/** A successful generation is evidence the configured path works: clear the
    last error, keep the verified-at stamp when there was one. */
export function clearAiError(settings: AiSettings): void {
  record(settings).lastError = null;
  notifyAiReadinessListeners();
}

/** Drop cached verdicts, optionally for one provider only. */
export function invalidateAiReadiness(scope?: { provider?: AiSettings['provider'] }): void {
  if (!scope?.provider) probes.clear();
  else {
    for (const key of [...probes.keys()]) {
      if (key.startsWith(`${scope.provider}\u0000`)) probes.delete(key);
    }
  }
  notifyAiReadinessListeners();
}

/** Tests share the module cache by design; reset between sections. */
export function resetAiReadinessForTests(): void {
  probes.clear();
}

// P2-1: any successful key save/removal (including a direct `deleteAiKey`
// call that bypasses Settings) drops this provider's cached probes and
// notifies every subscribed surface immediately. Registered once at module
// load; failed writes/deletes never reach `subscribeAiKeyChange`.
subscribeAiKeyChange(provider => invalidateAiReadiness({ provider }));

/** Identity of the outgoing request a probe was started for. A verdict
    captured under one identity must never overwrite readiness after the
    learner switched provider, model, mode, or enabled state (PRIV-04).
    Shared by the React hook and the guarded-recheck runner/tests. */
export function aiSettingsIdentityKey(settings: AiSettings): string {
  return `${settings.enabled}|${settings.mode}|${settings.provider}|${settings.openRouterModel}|${settings.anthropicModel}`;
}

export interface RecheckSettlement {
  /** Whether the finished probe may overwrite the surface's readiness. */
  commitReadiness: boolean;
  /** Whether this sequence may clear the surface's `checking` flag. */
  clearChecking: boolean;
}

/** Pure settlement predicate for a finished recheck probe (P2-3): commit
    only when mounted, still the latest sequence, and the settings identity
    is unchanged; clear `checking` only for the latest sequence while
    mounted (identity changes still settle `checking`, they just discard
    the verdict). */
export function evaluateRecheckSettlement(input: {
  seq: number;
  activeSeq: number;
  capturedIdentity: string;
  currentIdentity: string;
  mounted: boolean;
}): RecheckSettlement {
  const isActiveSeq = input.seq === input.activeSeq;
  return {
    commitReadiness: input.mounted && isActiveSeq && input.capturedIdentity === input.currentIdentity,
    clearChecking: input.mounted && isActiveSeq,
  };
}

export interface GuardedRecheckDeps {
  /** Mutable sequence counter shared with the caller (the hook's ref). */
  seqRef: { current: number };
  /** Settings snapshot taken when the recheck starts. */
  captureSettings: () => AiSettings;
  /** Settings read again at settlement, for the identity guard. */
  currentSettings: () => AiSettings;
  /** False after unmount: neither readiness nor `checking` is touched. */
  isMounted: () => boolean;
  /** Probe to run; defaults to `checkAiReadiness` (the only network path). */
  probe?: (settings: AiSettings) => Promise<AiReadiness>;
  /** Called with the verdict only when the settlement allows a commit. */
  onCommit: (next: AiReadiness) => void;
  /** Called with `true` at start and `false` only when settlement allows. */
  onCheckingChange: (checking: boolean) => void;
}

/** One guarded recheck run (P2-3): claims the next sequence, captures the
    settings identity, probes, and settles through
    `evaluateRecheckSettlement`. The hook and the Node race tests share this
    exact implementation, so the tested race logic is the shipped logic. */
export async function runGuardedRecheck(deps: GuardedRecheckDeps): Promise<AiReadiness> {
  const seq = ++deps.seqRef.current;
  const captured = deps.captureSettings();
  const capturedIdentity = aiSettingsIdentityKey(captured);
  if (deps.isMounted()) deps.onCheckingChange(true);
  const settlementNow = (): RecheckSettlement => evaluateRecheckSettlement({
    seq,
    activeSeq: deps.seqRef.current,
    capturedIdentity,
    currentIdentity: aiSettingsIdentityKey(deps.currentSettings()),
    mounted: deps.isMounted(),
  });
  let settlement: RecheckSettlement | null = null;
  try {
    const next = await (deps.probe ?? checkAiReadiness)(captured);
    settlement = settlementNow();
    if (settlement.commitReadiness) deps.onCommit(next);
    return next;
  } finally {
    const finalSettlement = settlement ?? settlementNow();
    if (finalSettlement.clearChecking) deps.onCheckingChange(false);
  }
}

/** Injection seam: node tests and Storybook-like hosts have no secure store.
    Production callers pass nothing and get secureKey's real implementations. */
export interface ReadinessDeps {
  keyPresent?: boolean;
  readKey?: (provider: AiSettings['provider']) => Promise<string | null>;
  /** Key generation source, overridable so a test can replace the key while a
      probe is in flight and prove the stale verdict is refused. */
  keyVersion?: (provider: AiSettings['provider']) => number;
}

/** Async availability probe ("checking" until it settles). Network-free when
    the policy already forbids a request. `fetchImpl` keeps tests off the wire. */
export async function checkAiReadiness(
  settings: AiSettings,
  fetchImpl?: typeof fetch,
  deps?: ReadinessDeps,
): Promise<AiReadiness> {
  if (!settings.enabled) return deriveAiReadiness({ settings, keyPresent: false });
  if (settings.mode !== 'own-key') return deriveAiReadiness({ settings, keyPresent: false });
  const keyPresent = deps?.keyPresent ?? await presenceOrFalse(settings.provider);
  if (!keyPresent) return deriveAiReadiness({ settings, keyPresent: false });
  const versionOf = deps?.keyVersion ?? aiKeyVersion;
  // Captured now, compared after the network settles: a key replaced mid-probe
  // must not have the old key's verdict stored as evidence for the new one.
  const versionAtStart = versionOf(settings.provider);
  if (fetchImpl === undefined) {
    const pending = inFlightProbe(settings);
    if (pending) return pending;
  }
  const run = (async () => {
    const key = deps?.readKey ? await deps.readKey(settings.provider) : await readKey(settings);
    if (!key) return deriveAiReadiness({ settings, keyPresent: false });
    const check = await verifyKey(settings, key, fetchImpl);
    const at = Date.now();
    const stillCurrent = versionOf(settings.provider) === versionAtStart;
    if (stillCurrent) recordAiKeyCheck(settings, check, at, versionAtStart);
    // A stale probe reports the newest verdict that is actually valid, never
    // its own result for a key the user no longer has.
    if (!stillCurrent) {
      // The key was replaced or deleted mid-probe: never assume a key is
      // present. Re-read current presence so a deletion reports key-missing
      // instead of dressing the stale verdict up as the new key's state.
      let currentKeyPresent = false;
      try {
        currentKeyPresent = deps?.readKey ? Boolean(await deps.readKey(settings.provider)) : await presenceOrFalse(settings.provider);
      } catch { currentKeyPresent = false; }
      if (!currentKeyPresent) return deriveAiReadiness({ settings, keyPresent: false });
      const probe = cachedProbe(settings);
      return deriveAiReadiness({
        settings,
        keyPresent: true,
        check: probe.check,
        checkedAt: probe.checkedAt,
        lastError: probe.lastError,
        checking: false,
      });
    }
    const probe = { check, checkedAt: at, lastError: cachedProbe(settings).lastError };
    return deriveAiReadiness({
      settings,
      keyPresent: true,
      check: probe.check,
      checkedAt: probe.checkedAt,
      lastError: probe.lastError,
      checking: false,
    });
  })();
  if (fetchImpl === undefined) storeInFlight(settings, run);
  try {
    return await run;
  } finally {
    if (fetchImpl === undefined) clearInFlight(settings, run);
  }
}

/** A storage exception (node tests, locked private mode) is "no key", never a
    crash: readiness is a status query and must not take a screen down. */
async function presenceOrFalse(provider: AiSettings['provider']): Promise<boolean> {
  try { return await getAiKeyPresence(provider); } catch { return false; }
}

/** One probe per provider+model+key generation: several mounted dialogs must
    not start several credential checks. */
const probesInFlight = new Map<string, Promise<AiReadiness>>();

function inFlightProbe(settings: AiSettings): Promise<AiReadiness> | null {
  return probesInFlight.get(probeKey(settings.provider, activeAiModel(settings))) ?? null;
}
function storeInFlight(settings: AiSettings, run: Promise<AiReadiness>): void {
  probesInFlight.set(probeKey(settings.provider, activeAiModel(settings)), run);
}
function clearInFlight(settings: AiSettings, run: Promise<AiReadiness>): void {
  const key = probeKey(settings.provider, activeAiModel(settings));
  if (probesInFlight.get(key) === run) probesInFlight.delete(key);
}

/** Key read used only by an explicit probe. Presence was already cached by
    getAiKeyPresence, so this repeats one storage read by design (the probe
    needs the key material, which is never cached). */
async function readKey(settings: AiSettings): Promise<string | null> {
  try { return await getAiKey(settings.provider); } catch { return null; }
}

/** Convenience for feature modules: readiness suitable for a dialog that has
    not probed yet (never touches the network). */
export async function readAiReadiness(settings: AiSettings): Promise<AiReadiness> {
  const keyPresent = await presenceOrFalse(settings.provider);
  const probe = cachedProbe(settings);
  return deriveAiReadiness({
    settings,
    keyPresent,
    check: probe.check,
    checkedAt: probe.checkedAt,
    lastError: probe.lastError,
  });
}
