# Briklet

[![License: MIT](https://img.shields.io/badge/License-MIT-E36F1C.svg)](LICENSE)
[![CI](https://github.com/sapphare/briklet/actions/workflows/ci.yml/badge.svg)](https://github.com/sapphare/briklet/actions/workflows/ci.yml)
[![Live Web App](https://img.shields.io/badge/Web_App-GitHub_Pages-2ea44f.svg)](https://sapphare.github.io/briklet/)

A local-first language learning app for building vocabulary through reading. Read texts in any language, annotate words and expressions as you go, and review them with spaced repetition (SM-2). No backend, no accounts, and no required cloud services.

## Live web app

Try Briklet directly in your browser on **[GitHub Pages](https://sapphare.github.io/briklet/)**. Everything runs client-side, and your texts, vocabulary, and progress stay on your device.

## Features

- **Local-first reading** — paste texts or import EPUB/FB2 books, with sanitized HTML rendering and persistent reading anchors.
- **Word & expression annotation** — tap individual words or select multi-word expressions, track knowledge status, and link encountered forms to parent lemmas.
- **Spaced repetition (SM-2)** — focused review queue with language/status filters, undo, and inline context editing.
- **Multi-language libraries & RTL** — separate language libraries, proper right-to-left layout support, and English/Russian UI localization.
- **Reading atmospheres** — subtle bundled language backgrounds with adjustable opacity, blur, and tint.
- **Optional Brikky AI assistant** — bring your own OpenRouter or Anthropic API key for chat, word help, card drafting, cloze exercises, and story practice. Data is only sent directly to the provider you configure.
- **Optional local stdio MCP server** — connect desktop AI clients to your local Briklet state with default-deny allowlists and preview-then-confirm writes ([`mcp/README.md`](mcp/README.md)).
- **Backups & exports** — versioned JSON backups (schema v11) and Anki CSV vocabulary export.

## Tech stack

- **React 19 + TypeScript** (strict), built with **Vite** and **vite-plugin-pwa**
- **Tailwind CSS 4** with dark/light themes (`#E36F1C` accent)
- **base-ui** headless components, **recharts** for statistics, **motion** for animations
- Local persistence in **IndexedDB** (web/Android) or `briklet_state.json` (macOS desktop shell)
- **Capacitor** for Android/iOS and **pywebview** + PyInstaller for macOS

## Run locally

Requirements: Node.js 24+ (for running the Node test suites that import TypeScript directly).

```sh
npm install
npm run dev
```

Then open http://localhost:3000.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Vite dev server (port 3000, host `0.0.0.0`) |
| `npm run build` | Production build to `dist/` (root `/` base path) |
| `npm run build:pages` | Production build to `dist/` for GitHub Pages (`/briklet/` base path) |
| `npm run preview` | Preview the production build |
| `npm run lint` | TypeScript typecheck (`tsc --noEmit`, strict) |
| `npm test` | All 31 pure-logic test suites |
| `npm run test:mcp` | All 4 local stdio MCP server test suites |
| `npm run test:ui` | Playwright browser regression suite |

Python macOS shell tests run with:

```sh
python3 -m unittest discover -s macos -p "test_*.py"
```

## Repository structure

| Path | Contents |
|---|---|
| `src/` | React app (`views/`, `components/`, `hooks/`, `context/`, `i18n/`, `locales/`, `assets/`, pure logic in `lib/`) |
| `public/` | Static icons, bundled atmosphere images, and font licenses |
| `docs/` | Architecture guides, API notes, release checklist, and roadmap docs |
| `mcp/` | Optional local stdio Model Context Protocol server and tests |
| `android/` | Capacitor Android project and native bridge plugins |
| `macos/` | pywebview desktop shell, store hardening, and PyInstaller recipe |
| `ios/` | Capacitor iOS project |
| `scripts/` | Pure-logic Node test suites (`test-*.mjs`) |
| `tests/ui/` | Playwright end-to-end UI regression tests |
| `assets/brand/` | Brand icons and banner source assets |
| `tools/` | Maintainer utilities |

## Platform packaging

Release archives and installers are published as GitHub Release assets rather than committed to the repository. See [`docs/RELEASING.md`](docs/RELEASING.md) for the release checklist.

- **Android** — Capacitor (`android/`), built with Gradle after `npx cap sync android`.
- **macOS** — pywebview shell (`macos/README.md`), packaged with PyInstaller.
- **iOS** — Capacitor (`ios/README.md`).

## Documentation & community

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system architecture, state model, storage backends, and pipelines
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — repository hygiene, checks, and PR guidelines
- [`SECURITY.md`](SECURITY.md) — vulnerability reporting and local-first data model
- [`CHANGELOG.md`](CHANGELOG.md) — notable user-facing changes
- [`agent-instructions/`](agent-instructions/) — contributor conventions and operational handoff notes

## License

Briklet is released under the [MIT License](LICENSE) (`Copyright (c) 2026 Safar Ghiyasov`).

Third-party font and dependency notices are listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
