import { Capacitor, registerPlugin } from '@capacitor/core';
import type { Plugin } from '@capacitor/core';
import type { AiSettings } from '../../types.ts';
import { invalidateTranslationCache } from './aiClient.ts';

interface NativeSecureStore extends Plugin {
  set(options: { key: string; value: string }): Promise<void>;
  get(options: { key: string }): Promise<{ value: string | null }>;
  remove(options: { key: string }): Promise<void>;
}
const androidStore = registerPlugin<NativeSecureStore>('SecureStoragePlugin');
const prefix = 'briklet_ai_key_';
type Provider = AiSettings['provider'];
interface DesktopKeyApi {
  set_ai_key(provider: string, key: string): Promise<void>;
  get_ai_key(provider: string): Promise<string | null>;
  delete_ai_key(provider: string): Promise<void>;
}

function desktopApi(): DesktopKeyApi | undefined {
  return (globalThis as { pywebview?: { api?: DesktopKeyApi } }).pywebview?.api;
}

/** The macOS shell injects `window.__BRIKLET_DESKTOP__` into the served HTML
    (macos/app.py), so we know a pywebview bridge is expected even before
    `window.pywebview` appears. */
function desktopHostExpected(): boolean {
  if (typeof window === 'undefined') return false;
  if ((globalThis as { __BRIKLET_DESKTOP__?: boolean }).__BRIKLET_DESKTOP__) return true;
  if (typeof navigator !== 'undefined' && /pywebview/i.test(navigator.userAgent)) return true;
  return !!(globalThis as { pywebview?: unknown }).pywebview;
}

let bridgeWait: Promise<boolean> | null = null;

/** pywebview injects `window.pywebview.api` only after the page has loaded.
    A save/read before that silently falls through to the browser store (and
    then looks like "no key stored"). Wait briefly, once per page load, and
    only when a desktop host is expected, so ordinary web builds never pay
    the delay. */
export function waitForDesktopBridge(timeoutMs = 2500): Promise<boolean> {
  if (desktopApi()) return Promise.resolve(true);
  if (!desktopHostExpected()) return Promise.resolve(false);
  if (!bridgeWait) {
    bridgeWait = new Promise<boolean>(resolve => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.removeEventListener('pywebviewready', finish);
        resolve(!!desktopApi());
      };
      window.addEventListener('pywebviewready', finish);
      setTimeout(finish, timeoutMs);
    });
  }
  return bridgeWait;
}

/** Local sanity check before a key is written. Deliberately structure-only:
    the provider is the authority on whether a key is valid (see verifyKey in
    aiClient), so this never rejects an unusual but working key. */
export function aiKeyFormatError(key: string): 'empty' | 'whitespace' | 'short' | null {
  const trimmed = key.trim();
  if (!trimmed) return 'empty';
  if (/\s/.test(trimmed)) return 'whitespace';
  if (trimmed.length < 20) return 'short';
  return null;
}

/** Session caches read by the shared readiness service (§12): a key-presence
    lookup and a generation counter. The counter is part of every cached
    readiness verdict, so writing or removing a key can never reuse a check
    made against the previous key. Nothing here ever holds the key itself. */
const keyPresence = new Map<Provider, boolean>();
const keyVersions = new Map<Provider, number>();

function bumpKeyVersion(provider: Provider): void {
  keyVersions.set(provider, (keyVersions.get(provider) ?? 0) + 1);
}

/** Live key-change broadcast (P2-1): successful writes/removals notify
    subscribers (the readiness service invalidates its cached probes) so
    mounted dialogs and Settings update immediately instead of keeping a
    stale verdict for a key that no longer exists. Failed writes/deletes
    never notify. React-free; listeners are snapshotted and throws isolated. */
const keyChangeListeners = new Set<(provider: Provider) => void>();

export function subscribeAiKeyChange(listener: (provider: Provider) => void): () => void {
  keyChangeListeners.add(listener);
  return () => { keyChangeListeners.delete(listener); };
}

function notifyAiKeyChange(provider: Provider): void {
  for (const listener of [...keyChangeListeners]) {
    try { listener(provider); } catch { /* a broken listener must not fail the write */ }
  }
}

/** Monotonic per-provider key generation; changes on every save/remove. */
export function aiKeyVersion(provider: Provider): number {
  return keyVersions.get(provider) ?? 0;
}

/** Cached "is a key stored" answer. One storage read per provider per key
    generation, so mounting several AI dialogs does not repeat the lookup. */
export async function getAiKeyPresence(provider: Provider): Promise<boolean> {
  const cached = keyPresence.get(provider);
  if (cached !== undefined) return cached;
  const key = await getAiKey(provider);
  const present = !!key;
  keyPresence.set(provider, present);
  return present;
}

/** Test hook: forget presence/versions so suites start from a clean slate.
    `keyChangeListeners` intentionally survives: the readiness module's
    module-level subscription must keep working across test resets. */
export function resetAiKeyStateForTests(): void {
  keyPresence.clear();
  keyVersions.clear();
}

export async function setAiKey(provider: Provider, key: string, webSessionOptIn = false): Promise<void> {
  const trimmed = key.trim();
  const formatError = aiKeyFormatError(trimmed);
  if (formatError) throw new Error(`invalid-key:${formatError}`);
  // Presence/version change only after the write succeeds: a failed or
  // opt-in-refused save must not make readiness claim a key exists.
  const markWritten = () => { keyPresence.set(provider, true); bumpKeyVersion(provider); notifyAiKeyChange(provider); };
  let api = desktopApi();
  if (!api) { await waitForDesktopBridge(); api = desktopApi(); }
  if (api) { await api.set_ai_key(provider, trimmed); markWritten(); invalidateTranslationCache(); return; }
  if (Capacitor.getPlatform() === 'android') {
    await androidStore.set({ key: prefix + provider, value: trimmed });
    markWritten();
    invalidateTranslationCache();
    return;
  }
  if (!webSessionOptIn) throw new Error('web-opt-in-required');
  sessionStorage.setItem(prefix + provider, trimmed);
  markWritten();
  invalidateTranslationCache();
}

export async function getAiKey(provider: Provider): Promise<string | null> {
  let api = desktopApi();
  if (!api) { await waitForDesktopBridge(); api = desktopApi(); }
  if (api) {
    try { return await api.get_ai_key(provider); } catch { return null; }
  }
  if (Capacitor.getPlatform() === 'android') {
    try { return (await androidStore.get({ key: prefix + provider })).value; } catch { return null; }
  }
  return sessionStorage.getItem(prefix + provider);
}

export async function deleteAiKey(provider: Provider): Promise<void> {
  let api = desktopApi();
  if (!api) { await waitForDesktopBridge(); api = desktopApi(); }
  // Presence/generation change only after removal succeeds: a failed delete
  // must leave readiness reporting the key that is still stored (§F7).
  const markDeleted = () => {
    keyPresence.set(provider, false);
    bumpKeyVersion(provider);
    invalidateTranslationCache();
    notifyAiKeyChange(provider);
  };
  if (api) return api.delete_ai_key(provider).then(markDeleted);
  if (Capacitor.getPlatform() === 'android') return androidStore.remove({ key: prefix + provider }).then(markDeleted);
  sessionStorage.removeItem(prefix + provider);
  markDeleted();
}
