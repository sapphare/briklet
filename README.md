# Briklet

A client-side language learning tool for building vocabulary through reading. Read texts in any language, annotate words as you go, and review them with spaced repetition (SM-2).

## Tech stack

- **React 19 + TypeScript** (strict), built with **Vite**
- **Tailwind CSS 4** with a dark/light theme (orange `#E36F1C` accent)
- **base-ui** (Radix-compatible) headless components
- **recharts** for statistics, **motion** for animations
- Data is stored locally in **IndexedDB** (web) or a JSON file (desktop shells)

## Run locally

1. Install dependencies: `npm install`
2. Run the dev server: `npm run dev` (Vite on port 3000)
3. Open http://localhost:3000

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Vite dev server (port 3000, host 0.0.0.0) |
| `npm run build` | Production build to `dist/` |
| `npm run preview` | Preview the production build |
| `npm run lint` | TypeScript typecheck (`tsc --noEmit`, strict) |
| `npm test` | All 11 test suites (books / chapter / phrases / vocab / languages / srs / backup / search / images / home / migrations) |

## Platform packaging

The same web app is wrapped as native apps:

- **Android** — Capacitor (`android/`), APK built with Gradle → `briklet-debug.apk`
- **macOS** — pywebview shell (`macos/`), packaged with PyInstaller → `Briklet.dmg`

See `macos/README.md` for the desktop shell build recipe. Packages are rebuilt only on request.

## Project conventions

- Source lives in `src/` — views in `src/views`, shared components in `src/components`, pure logic in `src/lib/`.
- **Full system architecture:** see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (layers, data flow, state model, storage backends, reader/annotation pipelines, platform shells, packaging, testing).
- Every change is logged in `agent-instructions/HANDOFF.md` (see the guidelines there and in `agent-instructions/GUIDELINES.md`).
