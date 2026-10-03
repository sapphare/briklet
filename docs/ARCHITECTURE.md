# Briklet — Architecture Guide

> **Briklet** is a language-learning app that helps you build vocabulary by
> reading. You add texts in any language (paste text, or import EPUB/FB2
> books), read them, tap unfamiliar words to save a translation, mark how well
> you know each word, and review them with spaced repetition.

This document explains **how the app is built** — from the big picture down to
each individual file — in plain language. It is written so that someone who has
never seen the codebase (and knows little about software architecture) can
understand how everything fits together. Technical terms are explained the
first time they appear.

---

## 0. Reading this document

Two maintainer documents live in `agent-instructions/`:

| File | What it is |
|---|---|
| `HANDOFF.md` | The change log + operational notes. Every feature/bug/decision is logged there with its date and how it was validated. |
| `GUIDELINES.md` | The coding conventions the project follows (think first, simple solutions, surgical changes). |

This document is the "how it's built" reference. If you want to know **why a
specific decision was made**, check the handoff; if you want to know **how a
specific file works**, this document is the map.

---

## 1. The big picture

Briklet is a **client-side** application: everything runs on the user's own
device. There is **no server, no accounts, and no cloud database**. All data
(texts, vocabulary, progress, settings) lives on the device, in the browser's
local storage or a file on disk.

The same app is packaged three ways:

```
        ┌──────────────────────────────────────────────────┐
        │              PLATFORM SHELLS (the "skin")        │
        │                                                  │
        │   Web / PWA         Android (Capacitor)          │
        │   macOS (pywebview + local HTTP + JSON file)     │
        └───────────────────────┬──────────────────────────┘
                                │  all load the SAME built app
        ┌───────────────────────▼──────────────────────────┐
        │              THE APP SHELL (App.tsx)              │
        │   routing · sidebar/bottom-tab navigation ·      │
        │   command palette · toasts · error boundary      │
        └───────────────────────┬──────────────────────────┘
                                │
        ┌───────────────────────▼──────────────────────────┐
        │              VIEWS (one screen each)             │
        │   Home · Library · Reading · Vocabulary ·        │
        │   Review · Statistics · Settings                 │
        └───────┬──────────────────────────┬───────────────┘
                │  render                 │  read/write state
        ┌───────▼───────────┐   ┌─────────▼──────────────────┐
        │   COMPONENTS      │   │   AppContext (single store)│
        │   reusable UI     │   │   holds ALL app data       │
        └───────┬───────────┘   └─────────┬──────────────────┘
                │                         │ debounced save
        ┌───────▼─────────────────────────▼──────────────────┐
        │          PURE LOGIC (src/lib/)                    │
        │   parsing, scheduling, searching, migrations —    │
        │   no React, no DOM; unit-tested                   │
        └──────────────────────────┬────────────────────────┘
                                   │
        ┌──────────────────────────▼────────────────────────┐
        │          PERSISTENCE FACADE (src/lib/storage.ts)  │
        │   Browser: IndexedDB + localStorage mirror        │
        │   Desktop: JSON file via the pywebview bridge     │
        └───────────────────────────────────────────────────┘
```

**The single most important rule in this codebase:**

> Pure logic lives in `src/lib/` — it has no React, no browser APIs, and is
> unit-tested. Views and components never touch storage directly. They read
> state from `AppContext` and change it only through its actions. The
> persistence facade is the *only* code that knows where data actually lives.

This layering is what makes the app testable and safe: you can verify the
vocabulary logic, the review scheduler, the book parsers, etc. in isolation,
without a browser, and you can swap the storage backend without touching any UI
code.

---

## 2. What is a React app, anyway? (plain-language primer)

If you are new to this stack, here are the few concepts you need:

- **React** — a JavaScript library for building user interfaces. You describe
  what the screen should look like for a given state, and React figures out
  how to update the real page when the state changes.
- **Component** — a function that returns a description of part of the UI
  (a card, a button, a whole page). Components can contain other components.
- **Props** — the inputs a component receives (like arguments to a function).
  E.g. a `Button` component receives `onClick` and `children`.
- **State** — data that changes over time (the list of texts, the current
  page, the theme). When state changes, React re-renders the affected parts.
- **Hook** — a React function (names start with `use`, like `useState`) that
  lets a component remember things, react to changes, or share data.
- **Context** — a way to make some data available to *every* component without
  passing it through props manually. Briklet uses one global context
  (`AppContext`) to hold all application data.
- **TypeScript** — JavaScript with types. It catches whole classes of bugs at
  build time (before the app even runs). The project runs TypeScript in
  **strict mode** — the strictest setting.
- **Vite** — the build tool. It takes the TypeScript/JSX source and produces
  the optimized, minified files that ship to users.
- **Tailwind CSS** — utility-first styling. Instead of writing a separate CSS
  file, you add small classes like `p-4` (padding), `rounded-xl` (rounded
  corners) directly on elements.

---

## 3. Tech stack (what we use and why)

| Concern | Choice | Why |
|---|---|---|
| UI framework | **React 19 + TypeScript** (strict) | Industry standard; the type system catches mistakes before runtime. |
| Build tool | **Vite** (`vite.config.ts`, `@/` alias → `src/`) | Fast dev server + production builds; the PWA plugin is integrated. |
| Styling | **Tailwind CSS 4** via `@tailwindcss/vite` | Utility classes on a design system defined in `src/index.css`. |
| Headless components | **base-ui** (`@base-ui/react`) | Accessible dialog/menu/select/tooltip/etc. primitives that we style ourselves (Radix was fully removed). |
| Charts | **recharts** (Statistics page) | Declarative chart components. |
| Animation | **motion** (`motion/react`) | Page transitions, card entrances. |
| Utility libs | **date-fns**, **uuid**, **DOMPurify**, **clsx**/**tailwind-merge** | Dates, IDs, HTML sanitization (security), class merging. |
| File archives | **@zip.js/zip.js** | Read EPUB files (which are zips). |
| PWA | **vite-plugin-pwa** | Offline support + auto-updates in the web build (skipped in the macOS shell). |
| Testing | 13 Node logic suites in `scripts/` + Playwright UI tests in `tests/ui/` | Logic suites use plain assertions; browser regressions use Playwright. |
| Icons | **lucide-react** | A consistent icon set. |

**Notable:** there is no backend, no database server, no auth. All storage is
local to the device (see §6).

---

## 4. Repository layout (a map of every folder)

```
├── src/                        ← THE whole web app lives here
│   ├── main.tsx                ← entry point: renders <App/> into the page,
│   │                              registers the PWA service worker
│   ├── App.tsx                 ← the app shell: navigation, routing, toasts,
│   │                              command palette, error boundary
│   ├── index.css               ← Tailwind + design tokens + reader styles
│   ├── types.ts                ← ALL shared data types (the "shape" of data)
│   ├── context/
│   │   └── AppContext.tsx      ← the single state store + all mutations
│   ├── views/                  ← one component per screen
│   │   ├── HomeView.tsx        │   dashboard
│   │   ├── LibraryView.tsx     │   texts grid + import/add/edit/delete
│   │   ├── ReadingView.tsx     │   reader for flat pasted texts
│   │   ├── VocabularyView.tsx  │   word table/list, filters, Anki export
│   │   ├── ReviewView.tsx      │   spaced-repetition flashcards
│   │   ├── StatsView.tsx       │   charts and KPIs
│   │   └── SettingsView.tsx    │   theme, languages, Anki fields, data
│   ├── components/             ← shared (non-page) components
│   │   ├── ChapterReader.tsx   │   reader for imported books (paged/scrolled)
│   │   ├── WordAnnotationDialog.tsx  │ the word card (the core workflow)
│   │   ├── LibraryCard.tsx     │   library card (+ Placeholder, formatLabel)
│   │   ├── UserGuide.tsx       │   "how to use" collapsible card
│   │   ├── ReaderSearch.tsx    │   in-reader search bar
│   │   ├── AnnotationImage.tsx │   image renderer with URL safety policy
│   │   ├── PageHeader.tsx      │   standard page header (desktop only)
│   │   ├── ThemeProvider.tsx   │   light/dark/system theme
│   │   └── ui/                 │   base-ui wrappers (button, dialog, select…)
│   └── lib/                    ← PURE LOGIC — no React, unit-tested
│       ├── storage.ts          │   persistence facade (browser vs desktop)
│       ├── db.ts               │   IndexedDB implementation
│       ├── migrations.ts       │   schema versioning + migration runner
│       ├── books.ts            │   EPUB/FB2 parsing + chapter chunking
│       ├── sanitize.ts         │   DOMPurify allowlist for untrusted HTML
│       ├── chapterHtml.ts      │   wrap book HTML words into spans
│       ├── phrases.ts          │   multi-word phrase detection + marking
│       ├── vocab.ts            │   vocabulary read/write helpers
│       ├── srs.ts              │   spaced-repetition (SM-2) scheduling
│       ├── status.ts           │   learning-status ladder + colors
│       ├── search.ts           │   in-text search engine
│       ├── progress.ts         │   reading-progress calculation
│       ├── home.ts             │   Home dashboard derivation + greeting
│       ├── images.ts           │   cover downscaling + image-URL policy
│       ├── rtl.ts              │   right-to-left (Arabic script) detection
│       ├── languages.ts        │   language id derivation + renames
│       ├── backup.ts           │   JSON backup download / tracking
│       ├── sampleTexts.ts      │   pre-installed public-domain samples
│       └── utils.ts            │   cn() (clsx + tailwind-merge)
├── public/                     ← static assets shipped with the web app
├── assets/brand/               ← source brand artwork used for packaging
├── scripts/                    ← 13 Node logic test suites + helpers
├── tests/ui/                   ← Playwright browser regression tests
├── tools/                      ← maintainer utilities (sharing + icon generation)
├── android/                    ← Capacitor Android project (Gradle)
├── macos/                      ← pywebview shell + data store + packaging
│   ├── app.py                  │   WKWebView window + local HTTP + bridge
│   ├── briklet_store.py        │   JSON-file data store (atomic writes)
│   ├── test_shell.py           │   end-to-end shell test
│   └── Briklet.spec            │   PyInstaller packaging spec
├── docs/ARCHITECTURE.md        ← this document
└── agent-instructions/         ← HANDOFF.md (change log), GUIDELINES.md,
                                   and AGENTS.md (repository conventions)
```

---

## 5. The data model (`src/types.ts`)

`types.ts` defines the **shape of every piece of data** in the app. It is the
contract that all other modules agree on.

### The whole state is one object

```ts
interface AppState {
  schemaVersion?: number;                  // which data format this is (see migrations)
  texts: TextContent[];                    // the reading materials
  vocabulary: Record<string, WordAnnotation>; // every word the user annotated
  languages: LanguageConfig[];             // configured languages + dictionary links
  settings: AppSettings;                   // user preferences
  readingProgress: Record<string, ReadingProgress>; // textId → last position
}
```

### The main entities

- **`TextContent`** — one reading material. A pasted text has a `content`
  string. An imported book has `chapters` (per-chapter HTML), `coverUrl`
  (downscaled data URL), `fontCss`/`fontFamily` (embedded EPUB fonts), and a
  `format` (`text` | `epub` | `fb2`).

- **`BookChapter`** — one chapter of a book: `id`, `title`, and `html` (raw
  markup from the file — it is **sanitized at render time**, never trusted).

- **`WordAnnotation`** — one vocabulary entry: the `word`, its `translation`,
  optional `definition`/`imageUrl`/`tags`/`parentWord`, a **LearningStatus**,
  the source text it came from, and SM-2 scheduling fields
  (`repetitions`, `interval`, `easeFactor`, `dueAt`, `lastReviewedAt`).

- **`LearningStatus`** — the learning ladder:
  `'new'` (default, not yet seen) → `'learning-1'` (Familiar) →
  `'learning-2'` (Learning) → `'learning-3'` (Solid) → `'known'` (Known),
  plus `'ignore'` (deliberately skipped for review).

- **`ReadingProgress`** — where the user left off in a text:
  `chapterIndex` (`-1` = flat text), `scrollTop`, optional `pageIndex`
  (paged reader), `updatedAt`. Powers resume-on-open, "Continue Reading",
  and "Recently Opened".

### The load-bearing key convention

Vocabulary is keyed as **`${word.toLowerCase()}_${language}`**
(e.g. `corbeau_fr`). Every consumer (readers, review, stats, export) derives
the same key, so an annotation saved anywhere is visible everywhere. **Never
change this convention without a migration** — it is load-bearing.

---

## 6. Where data lives (persistence)

### The facade (`src/lib/storage.ts`)

`storage.ts` is the **only** module that knows which storage backend is live.
It exposes `loadState()` / `saveState()` / `getStorageInfo()` plus desktop-only
helpers. The decision is made at runtime by checking whether the app is running
inside the macOS shell (`isDesktop()` — true when
`window.pywebview?.api` exists).

| | Browser / PWA / Android | macOS desktop shell |
|---|---|---|
| Store | **IndexedDB** (`briklet-db`) + **localStorage mirror** | one JSON file **`briklet_state.json`** |
| Location | invisible (browser-managed) | `~/Library/Application Support/Briklet` (relocatable) |
| Write | debounced by the provider | same debounce, routed over the bridge |
| Extra API | — | folder picker, adopt-or-migrate, cloud-sync detection, reveal in Finder |

- **`src/lib/db.ts`** — the hand-rolled IndexedDB implementation (one store,
  one key — deliberately no `idb` dependency). IndexedDB is the source of
  truth because it has no practical size limit (localStorage caps at ~5 MB,
  which books with images blow through).
- **localStorage mirror** (`briklet_app_state`) — a synchronous copy used for
  the instant first paint (boot reads it before IndexedDB hydrates) and as a
  fallback when IndexedDB is unavailable (private browsing).
- **Desktop** — `macos/app.py` exposes `window.pywebview.api.*` (load/save
  state, storage info, folder management) backed by `macos/briklet_store.py`,
  which writes **atomically** (temp file + `os.replace`) so a torn file can
  never happen, and supports **adopt-or-migrate** when the user moves the data
  folder.

### Why debounced writes?

The whole state (books with cover/chapter images) can be megabytes. Writing on
every keystroke froze reading. Instead, writes coalesce into one pass ~500 ms
after the last change, with an immediate flush on tab close/hide so nothing is
lost.

### Schema versioning (`src/lib/migrations.ts`)

The state blob now carries a `schemaVersion` (missing = **v1**, the original
shape). `migrateState(raw)` validates any loaded blob, runs an **append-only
migration table** in ascending order (each step sees the previous one's
output), stamps the version, and **refuses to downgrade** data written by a
newer build. Every load path (localStorage snapshot, IndexedDB hydration,
backup import, desktop JSON) funnels through it. The table is empty today —
the framework and its tests are the insurance for the future.

---

## 7. The app shell (`src/App.tsx`)

`App.tsx` is the skeleton every screen sits inside.

- **Routing** — a plain `useState<View>` switch (`home | library | reading |
  vocabulary | review | stats | settings`), no router library. `go(view)` is
  the only navigation entry point.
- **Navigation** —
  - **Desktop (≥ md):** a fixed `w-64` frosted sidebar (collapsible to an
    icons-only `w-16` rail via the header burger, persisted in settings) with
    nav items, an active highlight, and a **due-count badge** on Review.
  - **Mobile (< md):** no sidebar — a fixed **bottom tab bar** with the five
    main destinations (Home / Library / Vocabulary / Review / Statistics),
    the due badge on Review, safe-area padding, hidden entirely in the
    reader. **Settings** is a gear in the header.
  - A key detail: the scroll container's view wrapper is `min-h-full` (not
    `h-full`) so tall pages grow and the bottom padding — which clears the
    fixed tab bar — lands *below* the content (an `h-full` wrapper let tall
    views overflow into the padding zone and hide their last rows behind the
    bar; fixed Aug 16).
- **Command palette** — `⌘K` / `Ctrl+K` jumps to any view or text (Escape
  closes).
- **Toasts** — a tiny `useToast` context with auto-dismiss, used app-wide
  (e.g. "Backup downloaded!").
- **Error boundary** — a class component wrapping the app; on an unexpected
  crash it shows a "reload, your data is saved locally" screen instead of a
  blank page.
- **Daily backup** (browser only) — silently downloads a JSON snapshot at most
  once per day, debounced 8 s after changes (skipped on desktop, where the data
  folder is the backup).
- **Reader return tracking** — the reader's Back lands on whichever view
  opened it (Home's Continue Reading, Library, or the palette).

`main.tsx` is the true entry point: it renders `<App/>` inside
`<StrictMode>` and registers the PWA service worker (skipped in the macOS
shell, which has no service workers).

---

## 8. The single store (`src/context/AppContext.tsx`)

One provider, one `useState<AppState>`, exposed via the `useApp()` hook. This
is the app's "brain": every screen reads state from it, and every change goes
through its actions.

- **Boot:** reads the localStorage mirror synchronously for an instant first
  paint, then hydrates from IndexedDB (the source of truth) in an effect.
  `migrateState` → `normalizeState` handle versioning, oversized chapters,
  and missing defaults. A fresh state (nothing stored) gets the pre-installed
  sample texts.
- **Mutations:** every action (`addText`, `saveWord`, `updateLanguage`,
  `importState`, …) returns a **new** state object through `setState` — it
  never mutates in place. Pure reducer-like helpers live in `src/lib/vocab.ts`
  and `src/lib/languages.ts`.
- **Persistence:** one debounced `flushPersist` (500 ms) serializes the whole
  state; a `pagehide`/`beforeunload`/`visibilitychange` handler flushes
  immediately so nothing is lost on tab close. `flushNow()` is the awaited
  variant used before switching the desktop data folder.
- **`normalizeState`** — re-chunks oversized chapters (idempotent perf
  migration), auto-chunks novel-sized plain texts into chapters (so the reader
  never renders 100k word spans), and merges settings defaults so older saved
  states never see undefined fields.

**Rule:** components never call `loadState`/`saveState` — they read `useApp()`
and call actions. Only the provider touches persistence.

---

## 9. The views (one screen per file)

Each file in `src/views/` is one screen. Views consume state from `useApp()`
and render it; they never reach into storage.

| View | What it does |
|---|---|
| **Home** (`HomeView`) | The dashboard. One data pass via `lib/home.ts` `deriveHomeData` drives: a time-of-day greeting, **Continue Reading** (most recent *unfinished* text + progress), **Review due** count, **Recently Opened**, **Your progress** counts, and the collapsible **UserGuide**. Two deliberate presentations: desktop (wide cards, 3-up recent grid) and mobile (stacked card, horizontal recent carousel). First-run empty state = onboarding + Import/Add. |
| **Library** (`LibraryView`) | All texts as cards (`LibraryCard`): cover/placeholder, language + format chips, progress bar, Edit / Change cover / Delete menu. Add New Text dialog (paste, language, RTL-aware), Import File (EPUB/FB2/HTML via `lib/books.ts`), search/filter by language. |
| **Reading** (`ReadingView`) | The reader host for **flat pasted texts**: a memoized token stream of clickable word spans, hover tooltips, long-press quick-status menu, drag-select → phrase, in-text search. Owns resume + progress saving. Chaptered books mount **ChapterReader** instead. |
| **Vocabulary** (`VocabularyView`) | The word table (desktop) / card list (mobile): search, language + status filters, Show Ignored toggle, sortable columns (status by ladder, language by name, tags), summary strips, **Export to Anki (CSV)**, add word/phrase dialog, and per-row `...` menu (Edit → shared annotation dialog / Dictionary / Delete). |
| **Review** (`ReviewView`) | Spaced-repetition sessions. Setup screen (language, learning status, card limit, due-only toggle + **Deck Stats**), then flashcards: flip (Space), correct/incorrect (←/→), SM-2 re-scheduling via `lib/srs.ts`, status ladder advance, end-of-session stats. Home's "Start Review" jumps straight in. |
| **Statistics** (`StatsView`) | recharts: KPI cards, Vocabulary Distribution donut (Known/Learning — `new` and ignored stay out), Recent Activity (14-day bar), Vocabulary Growth (30-day area). |
| **Settings** (`SettingsView`) | Appearance (theme), Languages (add/edit/delete with cascading re-tags), Anki export fields, **Data & Storage** (storage info; desktop: change folder / reveal in Finder / cloud-sync quick-picks + "How syncing works"), Data Management (JSON backup import/export), Danger Zone (clear all). |

---

## 10. The shared components (`src/components/`)

Reusable pieces used by more than one screen.

- **`ChapterReader.tsx`** (~1150 lines, the biggest component) — the reader for
  imported books. Takes sanitized per-chapter HTML, wraps every word in a
  `span[data-word]` (via `lib/chapterHtml.ts`), and injects it. Supports
  **paged mode** (CSS multicol columns with measured page counts, swipe/tap
  turns, per-page resume, RTL flip direction) and **scrolled mode**. Status
  coloring, phrase marks, search highlights, and drag-selection run as
  imperative effects over the injected DOM (which is *not* React-reconciled —
  only changed words are re-classed for performance). Search now spans the
  **whole book** (cross-chapter): a memoized per-chapter token index lets
  `jumpToMatch` switch chapters when the match lives elsewhere.
- **`WordAnnotationDialog.tsx`** — the heart of the product: the word card.
  Word → Translation → Learning Status → Save. Desktop is a centered modal,
  mobile a bottom sheet. Status is a single-choice segmented chip control in
  the canonical colors. Secondary fields (definition, parent word, image URL,
  tags) live in a collapsible "More details". Keyboard: **Enter = Save**,
  **Esc = cancel**.
- **`LibraryCard.tsx`** — the standardized library card (+ `Placeholder`
  cover art and `formatLabel`).
- **`UserGuide.tsx`** — the collapsible "How to use Briklet" card (4-step
  getting-started loop + 6-item features tour). Pure content, no app state.
- **`ReaderSearch.tsx`** — the compact in-reader search bar (pill input +
  "n / total" + prev/next + close), shared by both readers.
- **`AnnotationImage.tsx`** — renders an annotation `imageUrl` with a broken-
  image fallback.
- **`PageHeader.tsx`** — the standard desktop page header (icon + title +
  subtitle), hidden on mobile where the app bar names the page.
- **`ThemeProvider.tsx`** — light/dark/system theme via a `dark` class on
  `<html>`.
- **`ui/`** — thin wrappers around base-ui primitives (button, dialog, select,
  dropdown-menu, tooltip, scroll-area, switch, slider, progress, card, badge,
  input, label, table, textarea, checkbox). All 17 are used.

---

## 11. The pure-logic library (`src/lib/`), module by module

This is where the "brains" live. Every module is pure (no React, no DOM
where possible), which is what makes them unit-testable in plain Node.

### `storage.ts` / `db.ts` — persistence
See §6. The facade (browser vs desktop) and the IndexedDB implementation.

### `migrations.ts` — schema versioning
See §6. `CURRENT_SCHEMA_VERSION`, `migrateState`, and the append-only
migration table + `runMigrations` (exported for testing).

### `books.ts` — book import parsing
Turns an uploaded **EPUB** (a zip) or **FB2** (an XML) file into
`ParsedBook`: title/author/language, plain text, per-chapter HTML, cover
image (downscaled to a data URL in the browser), and embedded fonts (EPUB
`@font-face` CSS → safe `@font-face` rules with data: URLs).
`MAX_CHAPTER_CHARS` (28 KB) bounds every chapter via `chunkChapters` /
`chunkPlainText` so the reader never renders a whole book's DOM at once.
Security notes: chapter HTML is serialized and **sanitized at render time**
(never trusted), and images become `data:` URLs we build ourselves.

### `sanitize.ts` — untrusted HTML hardening
Wraps **DOMPurify** with an explicit allowlist: text-formatting tags only,
scripts/styles/iframes/forms/etc. are force-removed with their subtrees.
Inline `<img>` is allowed **only** as base64 raster `data:` URLs (what the
canvas produces at import) — anything else degrades to `[alt]` text, so a
book can never hotlink or execute anything. This is the security boundary for
all imported book content.

### `chapterHtml.ts` — word wrapping
`wrapWordsInHtml(html)` wraps every word (`[\p{L}\p{M}]+` run) in a
`<span class="reader-word" data-word data-display>`, preserving inline
formatting so the chapter reader's click/hover/status pipeline works exactly
like the plain-text reader. Built as strings + one `innerHTML` parse per text
node (not per word) for performance on big chapters.

### `phrases.ts` — multi-word phrases
A phrase is just a `WordAnnotation` whose `word` contains spaces
(e.g. "vor allem"). `findPhraseMatches` locates every saved phrase in a token
stream (fuzzy on word tokens, case/punctuation-insensitive, never across
paragraph breaks or `<br>`/`<img>` boundaries, longest wins, no overlaps).
`applyPhraseMarks` (re)marks the chapter DOM's word spans that belong to a
phrase so click/hover/status resolve to the phrase.

### `vocab.ts` — vocabulary read/write
- `resolveTranslation` — a word in a family shows its **parent's** (lemma's)
  translation when its own is empty.
- `parentWordKeys` — the vocabulary keys that are *parents* (lemmas); the
  "hide parent words" switch hides exactly these.
- `applySaveWord` — the pure reducer for `saveWord`. Resolves free-typed
  parent words into real entries, attaches family translations to the lemma,
  and **propagates status family-wide** (lemma + all forms share one learning
  status; SRS dates stay per-entry).
- `applyDeleteWord` — pure reducer for deletion.

### `srs.ts` — spaced repetition (SM-2)
`applySrs(prev, correct)` schedules a card: correct → promote (1 day → 6 days
→ interval × ease, ease +0.1); incorrect → reset, due in 1 day, ease −0.2
(floor 1.3). `isDue` says whether a card is due (never reviewed, or dueAt
passed). Shared by Review, the due badge, and Home.

### `status.ts` — the learning ladder + colors
The canonical status order, labels, and **four color maps** — all aligned to
one user-defined convention: Familiar = orange, Learning = yellow, Solid =
lime, Known = green, Ignore = muted, new = gray. `statusColors` (badges),
`statusColorsReading` (reader words), `statusDotColors` (quick menu dots),
`statusChartColors` (stats pie). Keeping one ladder everywhere was a deliberate
project: no surface may disagree.

### `search.ts` — in-text search engine
`findMatches(query, spans)` works on the **token stream** (words joined with
spaces), case-insensitive, word-boundary-guarded (no "cat" inside
"cathedral"), multi-word queries crossing word boundaries. `spansFromText`
tokenizes plain text exactly like the wrapped DOM — the key that makes
cross-chapter search ranges align with the DOM once a chapter mounts.

### `progress.ts` — reading progress
`calculateTextProgress` — the **single** source for the percent-read bar: the
share of unique words covered by annotations (phrases cover their parts;
**ignored words count as covered** — ignoring is a deliberate annotation, not
a "new" word). Used by Library cards and Home so they can never disagree.

### `home.ts` — Home dashboard derivation
`deriveHomeData` computes everything Home shows in one place (greeting,
continue-reading, due count, recent, counts, hasTexts) so desktop and mobile
presentations can never disagree. `greetingFor` picks Good morning/afternoon/
evening/night by the hour.

### `images.ts` — image policy + downscaling
`isRenderableImageUrl` — the annotation image-URL policy: `http(s)` (the user
chose the URL themselves for their own word) and base64 raster `data:` URLs
render; anything else (relative, `javascript:`, garbage) renders nothing.
`downscaleImageToDataUrl` — canvas downscale of book covers (WebP → JPEG
fallback) so covers stay light in storage.

### `rtl.ts` — right-to-left detection
`isRtlLanguage` — is the language's script RTL (Arabic, Persian, Hebrew, …)?
The app sets `dir="rtl"` on reader surfaces and inputs; the browser's bidi
engine does the rest.

### `languages.ts` — language identity + renames
`deriveLanguageId` — the language id is the short code when provided, else a
name slug. `applyUpdateLanguage` — the pure reducer for renaming a language:
changing the **code** re-keys every vocabulary entry and re-tags texts in one
atomic state change (returns null on collision).

### `backup.ts` — JSON backups
`downloadBackup` exports the state (texts/vocab/languages/settings +
`schemaVersion`) as a timestamped JSON file and records the last-backup time
(drives the silent daily auto-backup). Backups deliberately do **not** restore
`readingProgress` (stale positions).

### `sampleTexts.ts` — pre-installed samples
One short public-domain passage per default language (Aesop, Cervantes, La
Fontaine, Grimms, Pushkin, Rumi, the Thousand and One Nights, Dante), seeded
only into **fresh** state so a new user has something to read immediately.

### `utils.ts` — `cn()`
The one-liner that merges Tailwind classes (`clsx` + `tailwind-merge`),
used by every component for conditional classes.

---

## 12. The reader pipeline (how reading works)

Two readers share the same vocabulary, search, tooltip, and annotation dialog.

### Token reader (`ReadingView`, flat pasted texts)

```
text.content → tokens (unicode-aware regex)
             → phrase matches (findPhraseMatches, longest wins)
             → runs (plain text | word | phrase)
             → memoized React spans (data-start/data-end token indices)
```

- Status colors derive from `statusColorsReading`; the token stream is
  memoized so hover/search changes never re-render the whole text.
- **Hover tooltip** (annotated, non-ignored words) with image, translation,
  parent, status — rendered outside the stream.
- **Long-press** (touch) opens the quick-status menu; **drag-select** across
  words creates a phrase; right-click marks Known.
- **Search** highlights imperatively via `data-start/data-end` and auto-jumps
  to the first match.

### Chapter reader (`ChapterReader`, imported books)

```
book HTML → DOMPurify sanitize (strict allowlist, base64-raster images only)
         → wrapWordsInHtml (every word becomes span[data-word])
         → injected via dangerouslySetInnerHTML (memoized object)
         → paged (CSS multicol) or scrolled mode
```

- The injected DOM is **not React-reconciled**: status coloring, phrase marks,
  search highlights, and drag-selection run as imperative effects that diff
  against the previous vocabulary (only changed words are re-classed).
- **Paged mode**: CSS multicol with measured page counts, swipe/tap turns,
  resume per page, RTL flip direction.
- **Cross-chapter search**: a memoized per-chapter token index (via
  `spansFromText`) lets one query span the whole book — matches carry their
  chapter, and `jumpToMatch` switches chapters to reach them.

### Reading progress
`lib/progress.ts` is the single source for the percent-read bar, shared by
Library cards and Home's Continue Reading.

---

## 13. The annotation pipeline (the word card)

The word card is the heart of the product — redesigned around
**Word → Translation → Status → Save**.

```
reader word click / vocab row Edit
        │
        ▼
WordAnnotationDialog (shared component)
  · header: word + "Language · from current text" + Dictionary + ×
  · Translation (autofocused, strongest field)
  · Learning Status (single-choice segmented chips, canonical colors)
  · More details (collapsible): Definition · Parent word · Image URL · Tags
  · sticky footer: Cancel | Save Annotation (orange)
        │  onSave(word, {...editing})
        ▼
saveWord(word, language, patch)      ← AppContext action
        ▼
applySaveWord (lib/vocab.ts)         ← pure reducer, key `${word}_${lang}`
        ▼
new AppState → debounced persist     → every surface re-derives from context:
   readers re-color the word · vocab table updates · review re-schedules ·
   stats/history update · Anki export includes it · progress bar moves
```

- **Keyboard:** Enter = Save, Esc = cancel.
- **Parent word:** plain text linked to a real vocabulary entry (a new parent
  is auto-created on save; family translations attach to the lemma).
- **Image URL:** policy-checked (`lib/images.ts`), live preview in the dialog
  and reader tooltips.
- **Save always goes through `saveWord`** — there is no second persistence
  path.

---

## 14. The platform shells

### Web / PWA
`dist/` can be deployed anywhere static; the service worker auto-updates when
a new build is published. Also, a **single-file build** (`briklet-web.zip`,
root) post-processes `dist/` into one self-contained `Briklet.html` (JS/CSS/
fonts/icons inlined as data URIs) that opens from disk (`file://`) in any
browser — used for sharing demos with friends. Trade-off: no PWA/manifest in
single-file mode.

### Android (`android/` — Capacitor)
`capacitor.config.ts` points at `dist/`. `npx cap sync android` copies the
fresh build into the native project; `./gradlew assembleDebug` (JDK 21)
produces `briklet-debug.apk`. The WebView runs the same SPA; persistence uses
IndexedDB (no bridge involved). Verification happens via the WebView's CDP
endpoint.

### macOS (`macos/` — pywebview)
`app.py` serves the built SPA from a tiny local HTTP server (`127.0.0.1:<random>`)
inside a native WKWebView window. The `Api` class is exposed to JS as
`window.pywebview.api.*`, mirroring the storage facade (load/save state,
storage info, folder management, sync status, reveal in Finder).
`briklet_store.py` is the pure-stdlib data store: one JSON file, atomic
writes, adopt-or-migrate folder switching, cloud-sync-root detection.
Packaging: PyInstaller (`Briklet.spec`) → a signed `.app`; the DMG is staged
and styled with `hdiutil` + AppleScript.

**Persistence decision matrix:** `isDesktop()` picks the backend; browser
builds never ship the bridge, desktop builds never touch IndexedDB. The
localStorage mirror is still used on desktop for the fast-boot snapshot.

---

## 15. Build & packaging

```
npm run build            → dist/ (vite build + PWA precache)
   │
   ├─ web:                deploy dist/ anywhere static; SW auto-updates
   ├─ single-file:        post-process dist/ → briklet-web.zip (shareable)
   ├─ Android:            npx cap sync android → ./gradlew assembleDebug → briklet-debug.apk
   ├─ macOS .app:         pyinstaller (webdist embedded) → macos/dist/Briklet.app
   └─ macOS DMG:          hdiutil stage → style → UDZO → Briklet.dmg
```

Policy: **packages are rebuilt only on explicit request** (logged in the
handoff). All shells embed the *identical* built JS bundle, verified by
SHA-256 byte-identity across web dist, APK assets, and DMG webdist.

---

## 16. Testing & QA

### Unit tests (`npm test` — 13 suites, plain Node assertions)

| Suite | Covers |
|---|---|
| `test-books` | EPUB/FB2 parsing, chapter chunking, `MAX_CHAPTER_CHARS` |
| `test-chapter` | chapter pipeline invariants (sanitize → wrap → chunk) |
| `test-phrases` | phrase detection/matching rules |
| `test-vocab` | `applySaveWord`/`applyDeleteWord`/family propagation |
| `test-languages` | id derivation + rename re-keying |
| `test-srs` | SM-2 scheduling + due calculation |
| `test-backup` | backup shape/round-trip |
| `test-search` | search engine + `spansFromText` tokenization |
| `test-images` | image-URL policy |
| `test-home` | Home derivation + shared progress |
| `test-migrations` | schema migration runner |

The suites import the `.ts` sources directly (Node type-stripping; internal
imports use explicit `.ts` extensions). `scripts/test-helpers.mjs` provides
the shared `assert`.

### CI (`.github/workflows/ci.yml`)
GitHub Actions on push/PR: `npm ci` → `npm run lint` (tsc strict) →
`npm run build` → `npm test`. (This repo folder currently has no `.git` —
the workflow is ready for when the project is pushed.)

### Visual/interaction checks (session practice)
Headless-Chrome CDP harnesses drive the real built app at multiple viewports
(1440 / 1280 / 1024 / 412 / 390 / 320) and assert DOM geometry, touch targets
(≥ 44 px), overflow, and interaction flows. Harnesses are temporary — they are
removed after use (per the CLEANUP policy). Screenshots land in `/tmp`.

---

## 17. Conventions to follow

- **Layering:** `lib/` = pure logic (unit-testable, no React); `views/` = one
  component per screen; `components/` = shared UI; `ui/` = base-ui wrappers.
- **One source of truth:** shared calculations (progress, due counts, status
  colors, search, Home data) live in one module and are reused everywhere —
  never duplicated in a view.
- **State changes** go through AppContext actions → new state object →
  everything re-derives. No component writes storage directly.
- **Keying:** vocabulary is keyed `${word.toLowerCase()}_${language}`; never
  change this without a migration.
- **Untrusted input:** every book chapter passes DOMPurify at render; images
  are base64-raster data URLs only; annotation image URLs are policy-checked.
- **Schema changes:** bump `CURRENT_SCHEMA_VERSION`, add an append-only
  migration, test it in `test-migrations.mjs`.
- **Design system:** cream/charcoal surfaces, orange `#E36F1C` accent, pill
  controls, ≥ 44 px touch targets, deliberate desktop vs mobile presentations
  (never just shrink).
- **Every change** is logged in `agent-instructions/HANDOFF.md` §0 with how it
  was validated; "Last verified" must match the latest state.

---

## 18. Extension points (where new features plug in)

- **New dashboard widget** → `lib/home.ts` (derive) + `HomeView` (present both
  breakpoints).
- **New annotation field** → `types.ts` → `WordAnnotationDialog` →
  `applySaveWord`/export lists → reader tooltip.
- **New status behavior** → `lib/status.ts` ladder/colors + `lib/srs.ts`.
- **New import format** → `lib/books.ts` parser + Library import switch.
- **New platform shell** → reuse the storage facade pattern: implement the
  `DesktopApi`-shaped bridge on the native side, `isDesktop()`-style
  detection, and package the same `dist/`.
- **Schema change** → `lib/migrations.ts` (bump version + append migration).

---

## 19. Glossary

| Term | Meaning |
|---|---|
| **PWA** | Progressive Web App — a website that can be installed and work offline. |
| **Service worker** | A script the browser runs in the background that enables offline caching + updates. |
| **IndexedDB** | A key-value database built into browsers, with no practical size limit. |
| **localStorage** | A small (~5 MB) synchronous browser storage area. |
| **Capacitor** | A tool that wraps a web app in a native Android/iOS shell. |
| **pywebview** | A Python library that wraps a web app in a native desktop window (WKWebView on macOS). |
| **PyInstaller** | Bundles a Python app into a double-clickable `.app`. |
| **SM-2** | A spaced-repetition algorithm: schedule reviews at increasing intervals. |
| **Lemma** | The base/dictionary form of a word (e.g. "go" is the lemma of "goes"). |
| **Bidi / RTL** | Bidirectional text / right-to-left scripts (Arabic, Hebrew, Persian). |
| **Data URL** | An image (or font) embedded directly as a base64 string instead of a file. |
| **DOMPurify** | A library that removes dangerous HTML (scripts, event handlers) from untrusted input. |
| **CDP** | Chrome DevTools Protocol — lets scripts drive and inspect a real browser. |
