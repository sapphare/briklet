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

export async function setAiKey(provider: Provider, key: string, webSessionOptIn = false): Promise<void> {
  const trimmed = key.trim();
  const formatError = aiKeyFormatError(trimmed);
  if (formatError) throw new Error(`invalid-key:${formatError}`);
  let api = desktopApi();
  if (!api) { await waitForDesktopBridge(); api = desktopApi(); }
  if (api) { await api.set_ai_key(provider, trimmed); invalidateTranslationCache(); return; }
  if (Capacitor.getPlatform() === 'android') {
    await androidStore.set({ key: prefix + provider, value: trimmed });
    invalidateTranslationCache();
    return;
  }
  if (!webSessionOptIn) throw new Error('web-opt-in-required');
  sessionStorage.setItem(prefix + provider, trimmed);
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
  // A removed key must not leave answers behind that were produced with it.
  invalidateTranslationCache();
  if (api) return api.delete_ai_key(provider);
  if (Capacitor.getPlatform() === 'android') return androidStore.remove({ key: prefix + provider });
  sessionStorage.removeItem(prefix + provider);
}
