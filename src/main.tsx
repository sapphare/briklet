/// <reference types="vite-plugin-pwa/client" />

import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {isDesktop} from './lib/storage';
import './index.css';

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
