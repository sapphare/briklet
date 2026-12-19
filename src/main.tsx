/// <reference types="vite-plugin-pwa/client" />

import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {isDesktop, openExternalUrl} from './lib/storage';
import './index.css';

// Imported books and pasted texts keep their own <a href>. A same-window
// navigation would leave the app origin — and, in the desktop shell, expose
// the page that then holds the pywebview bridge. Open every external link in
// the system browser instead; the app itself never navigates away.
document.addEventListener('click', event => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest('a[href]');
  if (!anchor) return;
  // Download anchors are exempt: they never navigate, and their blob:/data:
  // URLs MUST reach the browser's download handling. Without this early
  // return the protocol check below preventDefault()ed every blob download
  // (backup JSON, vocab CSV) before it could start — the app reported
  // success while no file ever landed (Badbin-verified root cause,
  // 2026-12-15, batch-browser-backup-download-verification-receipt.md).
  if (anchor.hasAttribute('download')) return;
  const rawHref = anchor.getAttribute('href') ?? '';
  if (!rawHref || rawHref.startsWith('#')) return;
  let url: URL;
  try {
    url = new URL(rawHref, window.location.href);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    event.preventDefault();
    return;
  }
  if (url.origin === window.location.origin) return;
  event.preventDefault();
  openExternalUrl(url.toString());
}, true);

// Register the PWA service worker (auto-updates when a new build is published).
// Skipped in the macOS desktop shell — WKWebView has no service workers and the
// app there is served from a local 127.0.0.1 server, not installed as a PWA.
if (!isDesktop()) {
  registerSW({immediate: true});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
