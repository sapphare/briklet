# AGENTS.md

Client-side language-learning app (read → annotate words → SM-2 review). No backend; all data local.

## Commands

- `npm run dev` — Vite dev server (port 3000). `npm run build` — production build to `dist/`.
- `npm run lint` — this is **only `tsc --noEmit`** (strict). There is no ESLint/Prettier.
- `npm test` — all 31 pure-logic suites. Single suite: `npm run test:<name>` (`package.json` lists all names). `npm run test:mcp` — all 4 local stdio MCP suites.
- Verify order (matches CI in `.github/workflows/ci.yml`): `lint` → `build` / `build:pages` → `test` → `test:mcp` → `python3 -m unittest discover -s macos -p "test_*.py"`.
- Path alias: `@/*` → `src/*` (`vite.config.ts`, `tsconfig.json`).

## Tests

- Suites are plain Node scripts in `scripts/test-*.mjs` — no test framework. Shared `assert` in `scripts/test-helpers.mjs`.
- They import TS sources **directly with explicit `.ts` extensions** (`import … from '../src/lib/srs.ts'`). Keep that style; needs Node ≥ 23.6 (CI pins Node 24).
- Run with `npm run test:<name>`; keep deterministic (fixed clocks, seeded state) like existing suites.

## Architecture

- Entry: `src/main.tsx` → `src/App.tsx` (shell: `useState<View>` routing, **no router library**; `go(view)` = forward nav and `goBack()` = one step back are the only nav entry points). Every forward step also pushes a tagged History entry (`{ brikletView, brikletIndex }`) and `popstate` applies it, so the system/browser Back button retraces the path the user walked (Home → Review → Back → Home, Vocabulary → Review → Back → Vocabulary); the Android `backButton` listener calls the same `goBack()`. Transient state — a running review session, a flipped or half-swiped card — never adds an entry, so Back cannot step through card states or grade/advance a card (it just unmounts the surface).
- State: single store `src/context/AppContext.tsx` (`useApp()`). Components **never touch storage** — mutate only via context actions, which return new state objects.
- `src/lib/` = pure logic (no React/DOM), unit-tested. `src/views/` = one screen per file. `src/components/` = shared UI; `ui/` = base-ui wrappers.
- Full map: `docs/ARCHITECTURE.md`. Team workflow: read `agent-instructions/GUIDELINES.md` before coding; log every change in `agent-instructions/HANDOFF.md` §0.

## Load-bearing conventions

- Vocab key is `` `${word.toLowerCase()}_${language}` `` — every surface derives it; never change without a migration.
- Status ladder (`src/lib/status.ts`) is canonical everywhere: Familiar orange `#E36F1C` / Learning yellow / Solid lime / Known green / Ignore muted / new gray. No surface may disagree.
- Schema changes: bump `CURRENT_SCHEMA_VERSION` in `src/lib/migrations.ts`, append a migration (never edit old ones), cover in `scripts/test-migrations.mjs`. Missing `schemaVersion` = v1; never downgrade newer data.
- Book HTML is untrusted: always via DOMPurify allowlist (`src/lib/sanitize.ts`); inline `<img>` only as base64 raster `data:` URLs. `ChapterReader` injects via `dangerouslySetInnerHTML` and updates imperatively (not React-reconciled) — only re-class changed words.
- Persistence: `src/lib/storage.ts` facade picks backend via `isDesktop()` (`window.pywebview.api`). Browser = IndexedDB source of truth + `localStorage` mirror for fast boot; macOS = `briklet_state.json`. Writes debounced (~500ms) + flush on hide/close. `readingProgress` excluded from backup auto-save deps.
- Per-screen list filters live in `state.preferences` (`src/lib/preferences.ts`, `updatePreferences`) — NEVER in component state: Library/Vocabulary/Review/Stats each remember their own language (+ status/completion) across navigation and restart. Search text, dialogs and selections stay transient.
- Reading positions: `readingProgress[textId]` = `{ chapterIndex, scrollTop, pageIndex?, anchor?, updatedAt }`. `anchor` is the stable character offset of the first visible word (see `src/lib/readingAnchor.ts`) and WINS over `scrollTop` on resume, so a font/viewport reflow can't lose the spot. Token mode uses `-1` as its chapter index; saves are debounced and the unmount save falls back to the last measured position when the DOM is already detached.
- Book word-processing status (`Not started / In progress / Finished`, `src/lib/bookStatus.ts`) is derived ONLY from `textWordCoverage` — never from reading position.

## Gotchas

- Tailwind arbitrary `calc()` needs underscores for spaces: `pb-[calc(64px_+_env(safe-area-inset-bottom))]`.
- Scroll wrapper in `App.tsx` must stay `min-h-full`, not `h-full`, or tall pages hide their last rows behind the mobile bottom bar.
- Mobile (<`md`): bottom 5-tab bar, Settings is a header gear, bar unmounts in reader. Desktop (≥`md`): sidebar collapses to `w-16` rail via `settings.sidebarCollapsed`.
- `tsconfig` has `noUnusedLocals` + `noUnusedParameters` — unused imports/vars fail `lint`.
- CDP/harness scripts are temp-only: keep in `/tmp`, never commit to `scripts/` (only the 13 suites + helpers live there).

## Packaging — only on explicit request

Never rebuild `briklet-debug.apk`, `macos/dist/*`, or `briklet-web.zip` unprompted. When asked: web `npm run build` first; Android needs `npx cap sync android` **before** `./gradlew assembleDebug` (JDK 21); macOS recipe + signing/xattr pitfalls in `macos/README.md`; all shells must embed byte-identical JS/CSS (verify SHA-256 across `dist/`, APK assets, DMG `webdist/`).
