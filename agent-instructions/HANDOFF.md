# Briklet — Handoff & Codebase Context

> **Purpose:** This file preserves full project context so any developer (or AI agent) can pick up where the last session left off without re-exploring the codebase.
>
> **Rule — ALWAYS follow the guidelines:** every coding session MUST follow `GUIDELINES.md` (1. Think Before Coding — state assumptions, surface tradeoffs, ask when uncertain; 2. Simplicity First; 3. Surgical Changes — touch only what the request needs; 4. Goal-Driven Execution — define success criteria and verify). Read it at the start of any code-writing session. (Added Aug 14, 2026 per explicit user instruction.)
>
> **Rule — document all changes here:** every change set (feature, bug fix, refactor, decision, dependency, validation run) MUST be logged as a dated entry at the top of §0 Change Log before the session ends — what changed, which files, and how it was validated. If it touched the codebase, it goes in the log; the "Last verified" line below must match the latest state.
>
> **Last verified (Sep 26):** **The Home guide teaches per-device controls (touch: tap / long-press / double-tap / swipe — desktop: `1` `2` `3` `4` `K` `I` status keys plus navigation) and ALL packages are rebuilt with that bundle.** The guide's "While you read" block is now two device-specific cards (CSS-gated `.touch-only-hint` / `.desktop-only-hint`), and `4` is a new alias of `K` for Known in both reader engines (additive — `1`/`2`/`3`/`K`/`I` unchanged). `briklet-debug.apk` (5,637,119 B), `briklet-unsigned.ipa` (2,069,528 B), `macos/dist/Briklet.app` + `Briklet.dmg` (14,511,456 B, checksum VALID `CRC32 $D04D921A`, signature clean) and `briklet-web.zip` (547,298 B) all embed `index-tDTbLVkS.js` / `index-BAaAwzBh.css` byte-identical to `dist/`. **The macOS build must run from a clean venv outside iCloud** (`macos/.venv` has 46 evicted files — see §0 for the recipe). `npm run lint`, `npm run build`, all 11 logic suites, and Playwright at 1440×900 / 390×844 / 320×568 pass (34 passed, 8 intentional platform skips). State schema is v2.
>
> **Last verified (Sep 26, earlier):** **The word selector is a compact ring centred on the pressed word, dropdown menus are rectangular with Select-sized rows, and the light theme is glassier.** Long-pressing a word highlights it and rings it with five 36px status chips at equal 72° steps — **Familiar at the bottom (180°) and Ignore on the right (108°)** for the easiest thumb reach, Learning 252°, Solid 324°, Known 36° — each in a 48px touch target; the active chip's label floats radially outward in a clamped readout, the ring shifts to stay 8px inside any viewport, and no chip covers the word. Shared Select rows and `...` dropdown rows are 40–44px on desktop and ≥48px on touch, dropdown popups are 12px rectangles with unwrapped labels and content-driven width, and light mode paints an ambient wash behind more translucent chrome. Primary buttons are back to their original solid orange (two glassier/glossier experiments were tried and reverted). `npm run lint`, `npm run build`, all 11 logic suites, and Playwright at 1440×900 / 390×844 / 320×568 pass (30 passed, 6 intentional platform skips). Verified bundle: `index-VtpvlJ6A.js` / `index-BZovEVj8.css`. Packages were deliberately held at that point for review; they were rebuilt with the newer `index-tDTbLVkS.js` bundle in the entry above. State schema is v2.
>
> **Last verified (Aug 16):** **friend-share macOS bundle added** — `Briklet-macOS.zip` at the repo root (DMG + one-click `Open-Briklet.command` opener, install verified in /tmp) since macOS 26 removed the right-click→Open Gatekeeper bypass — then **ALL packages rebuilt with the new languages** — `briklet-debug.apk` 5.63 MB, `macos/dist/Briklet.app` signature OK, `macos/dist/Briklet.dmg` checksum VALID (`CRC32 $80E6449C`), `briklet-web.zip` 540 KB — all embedding `index-BE8atfvE.js`/`index-0ryIIHhQ.css` byte-identical across web/APK/DMG; web zip verified 6/6 from `file://`, app launch-smoke passed; see §0. **Arabic + Italian are now default languages** (dictionaries: ar → almaany.com, it → wordreference.com/enit, ru → en.openrussian.org; new PD sample texts: the Thousand and One Nights opening + Dante's Inferno opening; Arabic RTL already covered by `rtl.ts`), tsc strict clean, build OK, all 11 suites pass — see §0. **full-repo CLEANUP pass done** (junk + `__pycache__` removed, no dead exports/orphans/TODOs — tsc strict clean, build OK, all 11 suites pass), **ALL packages rebuilt with the current code** (`briklet-debug.apk` 5.4 MB, `macos/dist/Briklet.app` signature OK, `macos/dist/Briklet.dmg` checksum VALID `$23D2345A`, `briklet-web.zip` 528 KB refreshed — all embedding `index-gawh2tf9.js`/`index-0ryIIHhQ.css` byte-identical across web/APK/DMG), and **`docs/ARCHITECTURE.md` rewritten** as a 19-section beginner-friendly guide explaining every module. See §0. **mobile navigation redesigned** — the left drawer is gone below `md`, replaced by a fixed **5-tab bottom bar** (Home/Library/Vocabulary/Review/Statistics; active tab orange, due badge on Review, hidden in the reader, safe-area padded) with Settings as a gear in the mobile header; desktop sidebar (incl. the icons-only rail) unchanged; the edge-swipe gesture and hamburger-on-mobile are removed. **All packages rebuilt**: `briklet-debug.apk` + `macos/dist/Briklet.app` (signature verifies) + `macos/dist/Briklet.dmg` (checksum VALID) embedding `index-BvCmxAgZ.js`/`index-Bvf-G6G5.css` **byte-identical** across web/APK/DMG; shell test + launch smoke pass. See §0. **all nine §13 next-steps are DONE** (Aug 15, one per session, handoff updated after each): 1. save validation — no empty translation + status mandatory; 2. mobile swipe left→right opens the sidebar; 3. architecture scheme; 4. bug — Dictionary link and close cross overlap; 5. bug — Vocabulary filter row overlaps; 6. desktop burger to shrink/collapse the sidebar; 7. ignored words count toward progress; 8. **family-of-words system** (hide-parent-words switch in Vocabulary + Review; status propagates family-wide, SRS dates stay per-entry); 9. **status-disappearing bug — VERIFIED NOT REPRODUCIBLE** (11 headless-Chrome CDP scenarios across every reopen path — Vocabulary Edit, token-reader tap, chapter-reader tap, same-word reopen, fresh-annotate→reopen, quick-status-only save→reopen, persistence reload round-trip, mobile bottom sheet, visual chip styling, Enter/Esc constraints — all restore the previously chosen status; the restore path `existing?.status || 'new'` + `applySaveWord` preserving `annotation.status || existing?.status` is intact, and the user's Aug 14 packaged builds predate the dialog redesign that fixed restore-on-reopen). **the last two Aug 15 items are DONE (Aug 15, same session):** §13 #10 — unified status colors: ONE canonical ladder (Familiar = orange `#E36F1C` / Learning = yellow-400 / Solid = lime greenish-yellow / Known = green-500 / Ignore = muted / new = gray) now applies identically across the dialog chips, reader words, badges, quick-status dots, and stats chart (was two disagreeing ladders + olive Solid); §13 #11 — Review + Settings redesigned to the full-width `max-w-7xl` convention (Review deck `max-w-4xl`→`max-w-7xl`; Settings `max-w-[820px]`→`max-w-7xl` with a responsive 2-column section grid; the Review session/flashcard screens deliberately stay centered at `max-w-2xl`). **All 11 Aug 15 next-steps are now DONE.** See §0 + §13. **the full project architecture is written down in `docs/ARCHITECTURE.md`** (user: "Tell me about architecture of our application in an md file. Write all down in details" — also logged in §13 future fixes as DONE) — a 16-section detailed scheme: high-level mermaid diagram + layered data flow (shells → App.tsx → views → AppContext → lib/ → storage facade), tech stack, repository layout, data model (`AppState`, vocabulary keying), AppContext state management + debounced persistence, the storage facade's two backends (IndexedDB+localStorage mirror vs pywebview JSON file), the App shell (routing/sidebar/palette/toasts/error boundary), all seven views, the reader pipeline (token + chapter, paged/scrolled, imperative DOM), the annotation pipeline (word card → saveWord → everywhere), every `src/lib/` module, the platform shells (Android/Capacitor, macOS/pywebview + atomic JSON store), build & packaging, testing & QA (10 suites + CDP harness practice), conventions, and extension points; `README.md` links to it — see §0. **the reading-progress bar now counts ignored words as covered** (user: "progress bar fix -- ignored words should affect the progress bar as they were annotated … it's not new words basically", also logged in §13 future fixes as DONE) — `src/lib/progress.ts` `calculateTextProgress` (the single shared progress source for Library cards + Home) no longer excludes `ignore`: any annotation counts as covered, ignored included (ignoring is a deliberate annotation — known words/names — not a "new" word; an ignored-only text now reads 100%), review due counts still exclude ignored (only the progress bar changed), `scripts/test-home.mjs` updated (67%→100% assertion + new ignored-only case), `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass — see §0. **seven next-steps are logged in §13** (user: "Add to the handoff as future features or bug fixes": 1. save validation — no empty translation + status mandatory; 2. mobile swipe left→right opens the sidebar; 3. write the whole architecture as a scheme/diagram; 4. bug — Dictionary link and close cross overlap in the word-card header; 5. bug — Vocabulary filter row: "Add Word" overlaps the language/status selects when resizing and "All Languages" doesn't fit its button; 6. desktop burger to shrink/collapse the left sidebar; 7. ~~ignored words count toward progress~~ DONE — see §0; items 1–6 each grounded to the code in §13; items 1–6 no code changed). **the word annotation dialog was redesigned for the Word → Translation → Status → Save workflow on desktop AND mobile** (user: "Redesign for word card" + "Enter should be same to Save button, Esc is just escape/cancel as before") — `src/components/WordAnnotationDialog.tsx` fully rewritten: header (word prominent, `Language · from current text` subtitle shown only when truthful via new `contextLabel`/`sourceTextId` props from both readers, small Dictionary button + built-in close), Translation is the first + strongest field (h-12, autofocused), Learning Status is a single-choice segmented chip control (Familiar neutral / Learning orange / Solid amber / Known green / Ignore muted, icons Circle/CircleDot/Star/CheckCircle2/EyeOff, 5-across on desktop + balanced 3+2 grid on mobile, ≥44px chips), secondary fields moved into a collapsible **More details** section (collapsed by default for new words, auto-opens when editing an existing annotation with advanced data; Definition multiline textarea, Parent word + Image URL in a 2-col desktop row [fixed a grid-stretch bug: without `items-start` the shorter cell's rows inflated ~12px], Tags as removable chips with Enter/comma-to-add and Backspace-to-remove-last, existing data preserved untouched when collapsed), and a sticky footer (Cancel secondary + orange Save Annotation with check icon, Save dominant on mobile, safe-area padding) — desktop is a centered modal `min(900px, 100vw-48px)`, mobile is a bottom sheet (rounded top, full-width, internal scroll, sticky footer). Keyboard: **Enter = Save** via a deterministic form `onKeyDown` (implicit form submission proved unreliable in headless Chrome, so it's handled explicitly; the tags input keeps Enter = add tag, textarea keeps Enter = newline), **Esc = cancel** (base-ui default, unchanged). Verified 125/125 headless-Chrome CDP checks across 1440×900 / 1280×720 / 1024×768 / 412×915 / 390×844 / 320×568 (desktop modal geometry, mobile sheet geometry, 5-in-row vs 3+2 status layout, ≥44px touch targets, autofocus, Enter saves+closes, Esc cancels without saving, status/translation/tags restore on reopen, More details auto-expand on existing data, chips add/remove by Enter/comma/X, Dictionary opens the configured URL, no overflow); screenshots `/tmp/annotate-{desktop,mobile}.png`; `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass — see §0. **a user guide is now on the Home page** (user: "let's add a user guide to the main page" — user chose: both a first-run-prominent AND a compact always-collapsible version, covering the core loop + features tour) — new `src/components/UserGuide.tsx` (pure content, no app state): a collapsible card "How to use Briklet" with a Sparkles icon header (≥44px touch target), expanded content = a 4-step **Getting started** core loop (Add something to read → Read → Annotate words → Review) in a responsive grid (1/2/4 cols) + a 6-item **Features** tour (Tap to translate, Learning statuses, In-text search, Vocabulary, Spaced repetition, Statistics) in a 1/2/3-col grid, both on `bg-muted/30` cards with `bg-primary/10` icon chips — placed in `src/views/HomeView.tsx` twice: collapsed by default at the bottom of the returning-user Home (`<UserGuide />`) and expanded in the first-run empty state (`<UserGuide defaultOpen />` beside Import a Book / Add a Text). Verified 48/48 headless-Chrome CDP checks (30 seeded + 18 empty) at 1440×900 + 390×844 — collapsed by default on seeded Home, click expands (all 4 steps + 6 features visible), click collapses again, expanded by default in the empty state with the CTAs, no horizontal overflow anywhere, header button 56–60px tall; screenshots `/tmp/userguide-{desktop,mobile,empty-desktop,empty-mobile}.png`; `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass — see §0. **the "New" status is no longer a separate category** (user: "get rid of the 'New' category… it should just be a word the user HASN'T seen… it already has a default color") — `new` stays the internal default state for words not yet reviewed (gray default color preserved: `statusColors`/`statusDotColors`/`statusColorsReading`/`statusChartColors` untouched), but it is no longer presented as a label/filter/count anywhere: removed from the Vocabulary status filter + summary strips (desktop + mobile) and the Review status filter; a `new`-status word renders as a plain neutral gray dot instead of a "New" badge (Vocabulary table + mobile list); the annotation dialog's Learning Status picker no longer offers "New" (it's the default, not a choice); the readers' long-press quick-status menus no longer offer it and the hover tooltip hides its badge; the Stats distribution pie dropped the New slice (center now shows the Categorized total). Verified 25/25 headless-Chrome CDP checks at 1440×900 + 390×844 with a seeded 4-word vocab (new/learning-1/known/ignore): no "New" text on the vocab page, summary `Total 4 · Learning 1 · Known 1 · Ignored 1`, no New option in either filter, verstehen→dot / machen→Familiar / haben→Known, dialog buttons exactly Familiar/Learning/Solid/Known/Ignore, Stats legend Known+Learning with "Categorized" center, review filter no New, mobile mirrors desktop — see §0; `npx tsc --noEmit` clean (strict), `npm run build` succeeds, all 10 `npm test` suites pass. **a shareable single-file web build is DONE** (user: "gimme compressed file for tinyhost…") — `briklet-web.zip` (534 KB, project root) containing a self-contained `Briklet.html` (JS/CSS/fonts all inlined as data URIs; the plain `dist/` build CANNOT open from `file://` — absolute paths + Chrome blocks external module scripts on disk), verified booting to Home from `file://` with zero exceptions; **all three packages were REBUILT a FOURTH time Aug 14 with the Home page** (user: "Rebuild the Android APK and macOS app/DMG with the new Home page") — embedding everything incl. the new Home as `index-BT8JrIDa.js` + `index-DsxvL6O6.css`, verified identical across web `dist/`, the APK `assets/`, and the DMG's `webdist/` (JS SHA-256 byte-identical); app launch-smoke-tested (alive + state written via real bridge) + `macos/test_shell.py` passes; DMG checksum VALID (`CRC32 $D9F1AA53`); **the Home page for web + mobile is DONE** (seeded 40/40 + empty-state 10/10 headless-Chrome CDP checks at 1440×900 / 1280×720 / 390×844 / 320×568 — desktop: sidebar + wide Continue Reading + Review Due + 3-up Recently Opened grid + progress; mobile: off-canvas sidebar + hamburger + stacked Continue Reading card + compact Review + horizontal recent carousel + compact progress row; no horizontal overflow or clipping, CTAs ≥44px; first-time-user onboarding with Import a Book / Add a Text reusing existing flows; Start Review jumps straight into a session; reader Back returns to Home — see §0), TypeScript typecheck passes clean **WITH `strict: true`** (`npx tsc --noEmit` → exit 0, no errors), `npm run build` succeeds, **all 8 test suites pass under one `npm test`** (books/chapter/phrases/vocab/languages/srs/backup/search), the **in-text search with highlight + jump is DONE for both readers** (20/20 headless-Chrome CDP check — token + chapter paged/scrolled, auto-jump across pages, correct highlight placement; see §0), the **annotation imageUrl rendering is DONE** (14/14 CDP check — https + data URLs render in both reader tooltips + the dialog live preview, javascript:/relative URLs render nothing; ALSO fixed the chapter-reader tooltip vanishing ~150ms after hover — the sheet's transitionend was catching word-span hover transitions, see §0), **the Vocabulary-table annotation editing is DONE** (13/13 CDP check — row `...` menu → shared dialog pre-filled → saveWord; desktop table + mobile list, see §0), and **the due-count badge is DONE** (sidebar Review nav item + tappable mobile header badge — 3/3 + 2/2 sidebar checks and 8/8 + 6/6 mobile-header checks; badge matches Deck Stats "Due Now", ignored excluded, hidden at zero, see §0), the **full CLEANUP.md pass is DONE** (dead code, 13 unused Radix deps, duplicated PageHeader/test-assert helpers consolidated, docs updated; tsc/build/tests green + 3/3 PageHeader smoke — see §0) plus the **Review Deck Stats responsive sizing fix** (2/2 — card hugs content on mobile, see §0), **all 7 backlog items are DONE Aug 14** (see §13) — and the **Settings page redesign** (26/26) completes the design pass on **all five main pages**: **Library** (27/27), **Review** (32/32), **Vocabulary** (34/34), **Statistics** (21/21) headless-Chrome CDP checks, plus the **select dropdown stacking/positioning fix** (14/14 — component-wide `alignItemWithTrigger` default, see §0), the **vocab Status/Language/Tags sorting** (14/14 — ladder/display-name/joined-string comparators, see §0), the **review deck no longer includes ignored words** (6/6 — deck + Due Now both exclude `ignore`, see §0), the **reader hover-tooltip-stuck-over-dialog fix** (4/4 — tooltip cleared on word click, see §0), the **simplified Library card menu** (9/9 — Edit / Change cover / Delete only, see §0), a **full GUIDELINES.md self-review pass** (clean — no code changes needed, see §0), the **reader Escape → Library shortcut** (4/4 — guarded against dialogs/palette, see §0), the **card progress now counts phrase-covered words** (2/2 — see §0), the **Persian pre-install + RTL (Arabic-script) rendering** (7/7 — dir=rtl surfaces, paged flip, inputs, see §0) and the **pre-installed sample texts** (4/4 — one PD text per default language, see §0), **the Android APK AND the macOS app/DMG were REBUILT a SECOND time Aug 14** (user: "Now it's time to implement everything we have done today to our MacOS build and our Android application") — now embedding EVERYTHING from this session (Review + Vocabulary + Settings redesigns, Status/Language/Tags sorting, ignored-words review fix, hover-tooltip fix, simplified Library card menu, reader Escape → Library, phrase-aware card progress, Persian pre-install + RTL rendering, pre-installed sample texts) as `index-CZaSuBrD.js` + `index-CahZoUdk.css`, verified identical across web `dist/`, the APK `assets/`, and the DMG's `webdist/`; app launch-smoke-tested; DMG checksum VALID (`CRC32 $B41196B9`) — see §0), the **macOS shell end-to-end test passes** (`macos/test_shell.py` — SPA loads, bridge injected, JS→disk round-trip), and **review Phases 1–4 are done** (Phase 1: 17/17, Phase 2: 19/19 headless-Chrome CDP checks; Phase 3: strict+error boundary; Phase 4: srs/backup tests — see §15).

---

## 0. Change Log

### 26.09 / Sep 26, 2026 — Home guide now speaks per device (+ `4` = Known) and ALL packages rebuilt

**User: "Make the 'How to use Briklet' section better. Tell the mobile users about long tap and double tap. And tell the desktop users about 1 2 3 4 and i k buttons. Then rebuild the packages (All three)."**

- **`src/components/UserGuide.tsx` — the "While you read" block is now two device-specific cards** instead of one generic list: a **touch** card (Tap a word = editor, **Long-press (tap and hold)** = the quick status ring "around the word — Familiar sits at the bottom, Ignore on the right", **Double-tap** = the Settings → Reading Gestures shortcut, Swipe = page turn) and a **keyboard** card (number keys walk the ladder, `K`/`I` jump to the ends, then the nav keys). Visibility is pure CSS via the existing `.touch-only-hint` / `.desktop-only-hint` rules (`@media (hover: hover) and (pointer: fine)` / `(hover: none), (pointer: coarse)`), so each user only reads the controls they actually have — copy is honest on both. The status chips are data-driven now (`STATUS_KEYS` = `{ keys: [...] , label }`) so a status can carry more than one key, and the chip list carries `data-testid="guide-status-keys"` for a precise test target.
- **New `4` shortcut → Known, in BOTH reader engines** (`src/views/ReadingView.tsx`, `src/components/ChapterReader.tsx`): `else if (key === '4' || key === 'k') newStatus = 'known'`. The guide the user asked for ("1 2 3 4 and i k") was only true for `K`/`I` before — `4` was unbound, so it is now an additive alias of `k` (nothing removed; `1`/`2`/`3` = Familiar/Learning/Solid unchanged). The guide shows it as one chip reading `4 / K` → Known.
- **Tests.** `tests/ui/mobile-reader.spec.ts`: the Home-guide test now asserts the touch card is visible (and the keyboard card hidden) on the phone/narrow projects and vice versa on desktop — touch copy must contain Long-press / Double-tap / Swipe; desktop must contain `1`, `2`, `3`, `4`, `K`, `I` chips plus all five status labels. **New test** `desktop status keys walk the ladder and jump to Known / Ignore` hovers a reader word and presses `1 → learning-1`, `2 → learning-2`, `3 → learning-3`, `4 → known`, `i → ignore`, `k → known`, asserting the persisted `alpha_en.status` after each (desktop project only; the touch projects skip it).
- **QA (CI order):** `npm run lint` clean, `npm run build` OK, all 11 `npm test` suites pass, `npm run test:ui` **34 passed / 8 intentional platform skips** at 1440×900 / 390×844 / 320×568. Bundle: `dist/assets/index-tDTbLVkS.js` + `dist/assets/index-BAaAwzBh.css` (the button revert + glassier light theme + Select-sized dropdown rows from the entry below are included).
- **ALL packages rebuilt** with that bundle (verified byte-identical everywhere):
  - **Android:** `npx cap sync android` → `./gradlew assembleDebug` (JDK 21) → root `briklet-debug.apk`, 5,637,119 bytes, SHA-256 `63276c8b…`; its `assets/public/assets/index-tDTbLVkS.js` matches `dist/` (SHA-256 `80f84d85…`).
  - **iOS:** `npx cap sync ios` → Debug Simulator build installed + launched on the booted iPhone 18 Pro simulator (process stays alive) → Release `iphoneos` arm64 build (`CODE_SIGNING_ALLOWED=NO`) repackaged as root `briklet-unsigned.ipa`, 2,069,528 bytes, SHA-256 `9d465188…`, embedded JS/CSS byte-identical to `dist/`. Still unsigned — this host has no Apple identity.
  - **macOS:** `macos/dist/Briklet.app` rebuilt with PyInstaller + `pywebview/js` hook data, `xattr -cr` + ad-hoc `codesign --force --deep --sign -` → `codesign --verify --deep --strict` **clean**, launch smoke-tested (process alive, `briklet_state.json` rewritten through the real bridge). `macos/dist/Briklet.dmg` rebuilt with the README recipe (stage → UDRW → browsable attach → volume icon + AppleScript layout → `xattr -d com.apple.FinderInfo -r` + re-sign **inside the image** → UDZO), 14,511,456 bytes, SHA-256 `b64a8db4…`, `hdiutil verify` **VALID** (`CRC32 $D04D921A`), embedded `webdist/assets` byte-identical to `dist/`, and the app inside the mounted image verifies clean. `Briklet-macOS.zip` refreshed with the new DMG.
  - **Web:** `briklet-web.zip` (547,298 bytes, SHA-256 `fbbe1d5e…`) — single-file `Briklet.html` rebuilt from the new bundle and re-verified booting from `file://` (Guide visible → Settings opens, zero page errors, no `/assets/` references).
- **Packaging gotcha found (macOS, worth remembering):** `macos/.venv` is iCloud-evicted — **46** site-packages `.py` files read back `OSError(81, 'Need authenticator')`, including `webview/errors.py`. PyInstaller's modulegraph *silently* dropped that unreadable module, so the first build produced an app that died at start-up with `ModuleNotFoundError: No module named 'webview.errors'`; the entry-point-based hook discovery was also broken (hence the earlier `--additional-hooks-dir` shim). **Working recipe: build from a clean venv outside iCloud** — `python3 -m venv /tmp/briklet-build-venv && pip install pywebview pyinstaller`, then PyInstaller with **absolute** `--icon` / `--add-data` paths (they resolve relative to `--specpath`, so `../dist:webdist` becomes `/tmp/dist` and silently breaks) and `--distpath`/`--workpath` in `/tmp`. The two unreadable pywebview files were also restored into `macos/.venv` from the hash-verified 6.2.1 wheel (`sha256` matches its `RECORD`). Documented in `macos/README.md`.

### 26.09 / Sep 26, 2026 — Glassier light theme + Select-sized dropdown rows (primary-button experiment reverted)

**Two UI tweaks requested after the ring/menu work. Code is done and verified; native packages were deliberately NOT rebuilt — the user asked to review first.**

- **Primary buttons: experiment tried, then reverted to the original.** Two treatments were tried on the shared `default` Button variant and both rejected by the user — first a semi-transparent orange with `backdrop-filter` ("I don't like the button look. I liked the juiciness of that orange"; the alpha washed the accent out), then a full-strength `#E36F1C` with a gloss gradient and warm glow ("Make the buttons colour as it was before"). Both the `.liquid-glass-primary` and `.juicy-primary` utilities were removed from `src/index.css` and `src/components/ui/button.tsx` is back to the stock `bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm`, so the orange is byte-for-byte the original again.
- **Light theme reads much more liquid-glass.** Two changes in `src/index.css`: (1) `html:not(.dark) body` now paints a fixed ambient wash (white + orange + lime radial glows over a 158° cream gradient) instead of a flat cream field, so translucent chrome finally has something to refract; (2) the shared glass recipe got a stronger specular gradient, brighter rim/secondary highlights and `blur(24px) saturate(185%)`, and light chrome (`header`/`aside`/`nav.frosted-glass`) is tinted at only `rgba(252, 248, 239, 0.6)` so the wash shows through. Dark mode is unchanged — its override re-pins the original `blur(20px) saturate(175%) contrast(104%)` optics.
- **Dropdown menu rows now match Select option sizing.** `src/index.css` extends the dropdown popup rules to its rows (`[data-slot="dropdown-menu-item" / -sub-trigger / -checkbox-item / -radio-item]`): `min-height: 2.5rem` + `padding-block: 0.625rem` on desktop, `min-height: 3rem` + `padding-block: 0.75rem` under `(max-width: 767px)` or `(hover: none) and (pointer: coarse)` — the same numbers as `.select-item`. `tests/ui/mobile-reader.spec.ts` asserts both ranges plus the padding.
- **Test updates:** `tests/ui/product-consistency.spec.ts` was left exactly as it was before the button experiment — it still asserts the primary button computes to `rgb(227, 111, 28)` and that Start Review Session matches Export to Anki's recipe.
- **QA (CI order):** `npm run lint` clean, `npm run build` OK, all 11 `npm test` suites pass, `npm run test:ui` 30 passed / 6 intentional platform skips at 1440×900 / 390×844 / 320×568. Verified bundle: `dist/assets/index-VtpvlJ6A.js` (SHA-256 `f89974b44d7d8263bda0639e83e49fc451353c17f92c1ed8758c6bb67db839cb`) + `dist/assets/index-BZovEVj8.css` (`264bc181d2d5d21b4fcb595b467647e2f822a25df477eaae1011ee7a434602ce`).
- **Blocker for the next rebuild (macOS only):** `macos/.venv`'s site-packages files are iCloud-evicted — they carry `com.apple.fileprovider.dir#N` and `com.apple.quarantine`, and reads fail with `OSError(81, 'Need authenticator')` / `Errno 60 'Operation timed out'`. PyInstaller dies in `discover_hook_directories()` → `importlib.metadata.entry_points()`, which chokes on 5 `*.dist-info/entry_points.txt` files: `pywebview-6.2.1`, `bottle-0.13.4`, `pyinstaller_hooks_contrib-2026.6`, `macholib-1.16.4`, `pip-24.2`. Android (`cap sync` + Gradle) and iOS (Xcode) are unaffected. Fix before packaging macOS: materialize the files (`brctl download` / open them) or recreate the venv in a non-iCloud location.

### 26.09 / Sep 26, 2026 — Word-centred status ring + dropdown menu fix packaged for Android and iOS

- **Final web bundle:** `dist/assets/index-C-wvStB8.js` (SHA-256 `f89974b44d7d8263bda0639e83e49fc451353c17f92c1ed8758c6bb67db839cb`) + `dist/assets/index-Dl-TQgbz.css` (`a734f361a2cb5196493666d54d2a62faf8684b7e51f73c76a6223b884b4a0084`).
- **Android:** `npx cap sync android` → `./gradlew assembleDebug` under JDK 21 → root `briklet-debug.apk` (5,635,545 bytes; SHA-256 `870d91dc040d8997518fc46a452867a6a19b9006e413eb100c5127eac249296d`). Its `assets/public/assets/` JS and CSS are byte-identical to `dist/`.
- **iOS:** `npx cap sync ios` → Debug Simulator build installed and launched on the booted iPhone 18 Pro / iOS 27 simulator (process stays alive; screenshot `/tmp/briklet-ios-ring.png`) → Release `iphoneos` arm64 build repackaged as root `briklet-unsigned.ipa` (2,067,831 bytes; SHA-256 `278073e87338e559dde382a995cbcf582144732ff0ad979548c31e750ed298e8`). Its embedded `index-C-wvStB8.js` / `index-Dl-TQgbz.css` match `dist/` byte-for-byte. The IPA is unsigned (`codesign`: "code object is not signed at all") because this host has no Apple signing identity.
- **Not rebuilt:** the macOS `.app`/`.dmg` and `briklet-web.zip` (only Android + iOS were requested).
- **QA:** `npm run lint` clean, `npm run build` OK, all 11 `npm test` suites pass, `npm run test:ui` 30 passed / 6 intentional skips.

### 26.09 / Sep 26, 2026 — Shared Select row sizing + word-centred radial status selector + rectangular dropdown menus

**Scope:** (1) increase every shared Select option row to ~40–44px on fine-pointer desktop and a strict 48px minimum on touch, without regressing the corrected rectangular popup; (2) replace both readers' long-press status menu with one shared, compact radial selector owned by `src/components/WordStatusArc.tsx`; (3) fix the three-dot dropdown menus, which still inherited the fully-rounded control token. Manual verification then follows on Android + iOS.

- **Shared Select sizing (item 1) — no per-page work needed.** The sizes live in the shared popup rules in `src/index.css` on `[data-slot="select-content"] [data-slot="select-item"]`: desktop `min-height: 2.5rem` + `padding-block: 0.625rem`, touch/narrow (`max-width: 767px` or coarse pointer) `min-height: 3rem` + `padding-block: 0.75rem`, both at the shared 14px type. The popup geometry that must not regress — fixed 12px radius, `background-image: none`, `max-height: min(20rem, available)`, viewport max-width, internal scroll, 8px collision padding, trigger-aligned width — is unchanged. `tests/ui/product-consistency.spec.ts` already asserts 40≤height≤44 + ≥10px padding on desktop and ≥48px + ≥12px padding on phone, and `tests/ui/mobile-reader.spec.ts` asserts the popup shape/containment; all pass unchanged.
- **Status selector (item 2) — rebuilt twice from user feedback into a word-centred ring.** `src/components/WordStatusArc.tsx` was first written as large labelled pills around the word (rejected: "blocks half the paragraph, no radial geometry"), then as an arc above the word (rejected: "why is it only above? It should surround it — bottom, right, left as well"), and finally as the current **compact ring centred on the pressed word**:
  - Five **36px circular chips** at an equal **72°** step and a **62px** radius, so the choices genuinely surround the word; each sits in a **48px invisible touch target** (chip `h-9 w-9`, button `h-12 w-12`).
  - **Angles are assigned deliberately** (measured clockwise from straight up): **Familiar = 180° (bottom)** and **Ignore = 108° (right)** — the two most-used quick actions get the easiest thumb targets — with Learning 252°, Solid 324°, Known 36° completing the ladder around the ring.
  - Chips show only the **canonical status dot** (`statusDotColors`); the selected chip keeps a `ring-primary` active state. A single **label readout** floats radially outward from the active chip (hovered/focused, else the current status) and is clamped inside the viewport, so no chip ever repeats as a bubble and the readout never covers the word. Chips are `shadow-sm`, not giant pills.
  - **The pressing word is the centre**: a soft `bg-primary/20` + `ring-primary/40` highlight, no duplicate word bubble, and the ring scales out from the word's own centre (`transform-origin` at the word) in 150ms.
  - **Containment:** the whole ring is translated (shape intact) so every 48px touch target keeps an 8px viewport margin; measured at 320×568 the ring spans ~166×160px around the word, no chip overlaps the word, and the readout stays in view.
  - Normal single-tap annotation, configurable double-tap, the annotation dialog, reader paging/swipe, and hover tooltips are untouched; `ReadingView` and `ChapterReader` both render this one component.
- **Bug found while visually verifying (both readers' behaviour preserved):** pressing **Escape** with the ring open closed it *and* fired `ReadingView`'s Escape→Library shortcut. Its guard now also skips while `[data-slot="word-status-arc"]` exists, so the first Escape dismisses only the ring.
- **Three-dot dropdown menus (item 3).** The `...` menus (Settings → Languages, Vocabulary rows, Library cards) still inherited `--control-radius: 9999px`, so a tall menu rendered as a pill/blob and — sized to its 44px icon trigger — wrapped labels like "Change URL" onto two lines. `src/index.css` now applies the same rectangular treatment as Select (`[data-slot="dropdown-menu-content"]` / `-sub-content`: 12px radius, `background-image: none !important`, viewport max-width, `min(20rem, available)` cap, internal scroll, 8px item corners) and `src/components/ui/dropdown-menu.tsx` sizes the popup to its content (`w-(--anchor-width)` → `w-auto`, keeping `min-w-32`) and marks items/sub-triggers/checkbox/radio rows `whitespace-nowrap`.
- **Regression coverage** in `tests/ui/mobile-reader.spec.ts` (both reader engines, desktop/390/320): 5 `menuitemradio` choices by accessible name, visible chip height 33–41px, ≥44px item targets, full viewport containment, the word-highlight slot present and no duplicated word text in the menu, the ring having chips above/below/left/right of the word, Familiar bottom-most and Ignore right-most, current status `aria-checked` + readout text, hover renaming the readout (fine-pointer project only), immediate apply → persistence, Escape dismissing the ring without leaving the reader, and outside-tap dismissal that leaves the status unchanged. A separate check opens the Settings → Languages `...` menu and asserts a 12px radius, no gradient, content-driven width, and an unwrapped "Change URL". Also fixed a `viewport` nullability error the suite had in the new Select contract.
- **QA:** `npm run lint` clean (strict tsc), `npm run build` OK, all 11 `npm test` suites pass, `npm run test:ui` passes at 1440×900 / 390×844 / 320×568 (30 passed, 6 intentional platform skips). Geometry verified with a temporary Playwright dump (`tests/ui/__tmp_*`, removed after use). Native packaging for this change is recorded in the entry above.

### 26.09 / Sep 26, 2026 — Floating mobile glass dock + malformed Select popup fixed

- Reworked only the mobile bottom navigation in `src/App.tsx` / `src/index.css`: it is now an 8px-inset, 28px-rounded translucent glass dock with safe-area-aware bottom spacing, stronger blur/highlights/shadow, 58px minimum tab targets, 22px icons, and a raised 22px-rounded active glass capsule. Desktop navigation is unchanged. Increased scroll-area bottom clearance to match the floating dock.
- Fixed the shared Select geometry regression caused by the global fully-rounded control token leaking onto tall menus. Triggers remain pill-shaped; `[data-slot="select-content"]` now has a fixed 12px radius, no glass gradient blob, a `min(320px, available height)` maximum, viewport max-width, and internal vertical scrolling. Shared Select positioning now uses 8px collision padding. Options use 8px corners and minimum 44px touch height. The fix applies to Library, Vocabulary, Review, and Settings.
- Extended `tests/ui/mobile-reader.spec.ts` with phone-only contracts for the floating dock and Select popup: inset/safe-area geometry, blur, active elevation, rounded radii, trigger-aligned popup width, viewport containment, 320px cap, scrolling, no gradient blob, and 44px rows.
- **QA:** `npm run lint` clean, `npm run build` successful, all 11 `npm test` suites pass, and `npm run test:ui` passes at desktop / 390×844 / 320×568 (21 passed, 6 intentional platform skips). `npx cap sync ios` and the Debug iPhone Simulator build succeeded; the latest build was clean-installed and launched in the running iPhone 18 Pro simulator. The distributable IPA was not rebuilt in this follow-up.

### 26.09 / Sep 26, 2026 — iOS 27 Simulator black screen fixed + corrected IPA rebuilt

- Reproduced the Simulator failure and identified the native launch error: apps built with the iOS 27 SDK must use the UIKit scene lifecycle. The prior Capacitor shell exited before showing its WebView, which appeared to the user as a black screen.
- Added `ios/App/App/SceneDelegate.swift`, registered it in `ios/App/App.xcodeproj/project.pbxproj`, added `UIApplicationSceneManifest` to `ios/App/App/Info.plist`, and supplied the scene configuration from `ios/App/App/AppDelegate.swift`. The implementation uses Capacitor 8.3.0's available `ApplicationDelegateProxy` for URL/universal-link forwarding.
- Built and installed a clean Debug Simulator app on an iPhone 18 Pro / iOS 27 simulator. Verified the process remains alive, WebKit reaches first visually non-empty and meaningful paint, and a delayed screenshot shows Briklet's populated Library UI, header, cards, and bottom navigation (not a black or blank screen).
- Ran the required verification sequence: `npm run lint` clean, `npm run build` successful, and all 11 `npm test` suites pass. Then ran `npx cap sync ios` so the native shell contains that exact verified production bundle.
- Rebuilt the unsigned Release arm64 iPhoneOS application successfully with Xcode 27, repackaged root `briklet-unsigned.ipa`, and verified the ZIP payload. Final IPA SHA-256: `f33c906d92d7db5c3e58b4f6d08451f378185370feb782c695bf3aca43482416`. Embedded JS `index-Ds5r97-1.js` and CSS `index-DPY5mapy.css` are byte-identical to `dist/`. The IPA remains unsigned because this Mac has no valid Apple signing identity.

### 26.09 / Sep 26, 2026 — Fully rounded controls restored + iOS device app/unsigned IPA built

- Corrected only the prior control-shape choice: `--control-radius` is now `9999px`, restoring the fully rounded treatment across the existing shared controls. No card, panel, page-layout, navigation, or functional changes were made.
- Strengthened `tests/ui/product-consistency.spec.ts` so search/select/button controls must resolve to a radius at least half their height on desktop, 390px phone, and 320px phone.
- Rebuilt the production web bundle and synced it to the existing Capacitor iOS project. Xcode 27 resolved Capacitor Swift Package Manager dependencies at 8.3.0 and produced a successful Release `iphoneos` arm64 build for bundle ID `com.briklet.app` (deployment target iOS 15.0).
- Packaged the complete device app as `briklet-unsigned.ipa`; archive integrity passes, AppleDouble metadata is absent, and its embedded `index-Ds5r97-1.js` / `index-DPY5mapy.css` hashes match `dist/` byte-for-byte. The host has no valid Apple signing identities (`security find-identity`: 0), so a signed installable/App Store IPA cannot be exported until an Apple account/team and certificate are configured in Xcode.
- **Validation:** CI order passed: `npm run lint` → `npm run build` → all 11 `npm test` suites. Playwright passed 17 checks with 4 intentional platform skips. Xcode device build succeeded; IPA ZIP test succeeded. Unsigned IPA SHA-256: `f3515a02b4ec5ed44703c7ae932e9cefb076404f3d7827b5328b54b95b7782c6`.

### 25.09 / Sep 25, 2026 — Unified interactive-control rounding across desktop + mobile

- Added the shared `--control-radius: 0.75rem` design token and applied it in the base Button, Input, Textarea, Select, Dropdown Menu, and Popover implementations. Ordinary controls now resolve to the same 12px corner radius regardless of page or control size.
- Removed conflicting pill/`rounded-xl` overrides from the Settings theme selector and annotation dialog's ordinary fields/actions; the in-reader search bar now uses the shared control shape as well.
- Preserved shapes that carry a distinct UI meaning: switches/tags/badges/segmented status choices stay pill-shaped, and icon-only actions stay circular.
- Expanded `tests/ui/product-consistency.spec.ts` to verify input/select/button radii at desktop, phone, and narrow-phone widths and assert that switches remain true pills. Made the existing synthetic double-tap test deterministic under parallel host load by dispatching its event pair in one browser task (`tests/ui/mobile-reader.spec.ts`); production gesture behavior is unchanged.
- **Validation:** CI order passed: `npm run lint` → `npm run build` → all 11 `npm test` suites. Playwright passed at 1440×900 / 390×844 / 320×568: 17 passed, 4 intentional platform skips. Android was synced and rebuilt successfully with JDK 21; web/APK JS+CSS hashes match byte-for-byte. Live Cloudflare preview responds HTTP 200. APK: `briklet-debug.apk`, SHA-256 `69d5919de1c711ad7cfd4c8cd1d15773ca6df9f3d11da797c6b5a7cc137bf1db`.

### 25.09 / Sep 25, 2026 — Review due badge collision + mobile navigation interaction fix

- Root cause from the supplied screenshot: compact navigation used `absolute -top-1 -right-1` relative to the entire Review button, intentionally placing the orange due badge outside the tile. At narrow widths or the collapsed desktop rail it collided with the navigation edge/adjacent content.
- `DueBadge` now anchors to a relative wrapper around the brain icon, stays inside the button bounds, uses a compact fixed-height/min-width pill, and still caps counts at `99+`. Expanded desktop keeps the count inline; collapsed desktop and mobile use the same icon-anchored implementation.
- Mobile navigation buttons now provide `touch-manipulation`, ≥52px targets, pressed scale/background feedback, active tint, and an inset focus-visible ring. Review's accessible name announces the due count while the visual badge stays hidden from duplicate screen-reader output. The due-count hook is now called once in `AppContent` instead of once per rendered badge.
- Added browser geometry checks that the badge remains fully inside its navigation button on 1440px expanded/collapsed sidebar, 390px phone, and 320px phone; mobile touch behavior/min target are also asserted. Validation: lint/build/all 11 logic suites ✅; Playwright 17 passed / 4 intentional platform skips ✅.
- Re-synced/rebuilt `briklet-debug.apk` (SHA-256 `e5e92143cc5ec078a22ab25755b0df67295b72576ff89084bb587c7fc908fbaa`). APK `index-BeyE2_Fm.js` / `index-KSD3B2gY.css` exactly match `dist/`.

### 25.09 / Sep 25, 2026 — Review/Reading viewport clipping fixed on phone and desktop

- Root cause from the supplied phone screenshot: the active Review session and Reading view were full-height children inside a shell that still rendered the global top bar; Review also retained the fixed mobile tab bar and the setup page's previous scroll offset. That double-consumed the viewport and could start the session behind the top chrome.
- `App.tsx` now has an explicit focused-surface contract. Reading and active Review hide the global header; active Review also hides mobile tabs; the shared content viewport resets to scrollTop 0 and becomes `overflow-hidden`; its animated child receives a real `h-full` containing block. Desktop keeps its sidebar, but loses the redundant upper bar in focused modes.
- `ReviewView.tsx` reports session state to the shell, respects top/bottom safe areas, adds Exit (and Escape), keeps progress/card/actions in a min-height-safe flex layout, reduces phone card/type/button padding, and removes keyboard shortcut hints below `sm`. The completion screen also uses the focused safe-area container.
- Touch double-tap robustness: both reader engines now mark touch intent from Touch Events as well as Pointer Events, with `(pointer: coarse)` fallback. This prevents a synthetic touch click from prematurely opening the single-tap editor on WebViews that omit `pointerType`.
- Browser regression now verifies active Review has no global header/mobile tab bar and that the session plus both answer buttons remain within the viewport on 1440×900, 390×844, and 320×568; it also verifies Reading has no duplicate global header. Validation: lint/build/all 11 logic suites ✅; Playwright 14 passed / 4 intentional platform skips ✅.
- Re-synced/rebuilt `briklet-debug.apk` (5.4 MB; SHA-256 `9cf01a2cf377b050819908ac65327f9b394939d21f255c7e84b2bc0869acdb0a`). APK `index-Ck4YTbSf.js` / `index-CLujC-qB.css` exactly match `dist/`.

### 25.09 / Sep 25, 2026 — Double-tap preference corrected to touch-only

- The double-tap gesture was already deliberately touch-only, but its Settings card was mistakenly visible on Mac/desktop where mouse/trackpad clicks cannot invoke it. `SettingsView` now marks the card as touch-only and `index.css` hides it for `(hover: hover) and (pointer: fine)` devices; Android/mobile keeps the setting and behavior.
- Playwright now explicitly asserts the card is hidden on desktop and visible/functional on both 390px and 320px touch profiles. Validation: `npm run lint` ✅; `npm run build` ✅; all 11 logic suites ✅; browser suite 11 passed / 4 intentional platform skips ✅.
- Re-synced and rebuilt `briklet-debug.apk` (5.4 MB; SHA-256 `331ebbd7985d36377d712a31221c84785b95f0c7841761c5cf60307836305f62`). Embedded `index-Bs2Z-u-m.js` and `index-BU48ujTZ.css` are byte-identical to `dist/`.

### 25.09 / Sep 25, 2026 — Mobile phone-fit pass + configurable reader double-tap + APK rebuilt

- **Configurable gesture:** added `AppSettings.doubleTapAction` (`ignore` default; Familiar/Learning/Solid/Known, editor, dictionary, and none are alternatives) and a shared `useWordTap` implementation used by both `ReadingView` and `ChapterReader`. Touch single taps are deferred 280 ms solely to distinguish a double tap; mouse clicks remain immediate and long-press/drag/page gestures retain their existing behavior. Dictionary falls back to the annotation editor when a language has no configured URL.
- **Persistence:** bumped `CURRENT_SCHEMA_VERSION` 1→2 with the permanent v1→v2 migration that adds the Ignore default while preserving an existing value; migration tests cover both cases.
- **Settings:** added a phone-friendly **Reading Gestures** card with the complete double-tap action menu and an explanation of single tap/long press.
- **Phone layout:** added Capacitor 8 SystemBars CSS-inset configuration and shared safe-area utilities; compacted the mobile app/reader headers, title/back/settings controls, reader/search surfaces, paged/scrolled padding, bottom reader controls, primary page gutters, and narrow Vocabulary filters. Reader search becomes a full-width overlay below the safe header on phones. Paged chapters use 16px instead of 28px inner padding below 480px.
- **Regression coverage:** added `tests/ui/mobile-reader.spec.ts` (real touch pointer events, Ignore default, Settings→Known override, no accidental dialog, primary-page/reader overflow) and a 320×568 Playwright project. Existing desktop/mobile product and glass checks continue to pass.
- **Validation:** `npm run lint` ✅; `npm run build` ✅; `npm test` (all 11 suites) ✅; `npm run test:ui` (11 passed, 1 intentional desktop-only skip) ✅. `npx cap sync android` ✅; Gradle `assembleDebug` under JDK 21 ✅. Replaced root `briklet-debug.apk` (5.4 MB; SHA-256 `a740628636238fb666114d75f3f1de00105598870aafa0b86d05168beadbdba0`). Its `index-pv1RQs6B.js` and `index-6I_FzhNF.css` hashes exactly match `dist/`.
- **Files:** `src/types.ts`, `src/context/AppContext.tsx`, `src/lib/migrations.ts`, `src/components/useWordTap.ts`, `src/views/ReadingView.tsx`, `src/components/ChapterReader.tsx`, `src/views/SettingsView.tsx`, `src/components/ReaderSearch.tsx`, `src/components/PageLayout.tsx`, `src/views/VocabularyView.tsx`, `src/App.tsx`, `src/index.css`, `capacitor.config.ts`, `scripts/test-migrations.mjs`, `tests/ui/mobile-reader.spec.ts`, `playwright.config.ts`, synced Android assets, and `briklet-debug.apk`. No iOS files were changed.

### 25.09 / Sep 25, 2026 — Coherent desktop design system + Vocabulary/Review redesign

**User asked to make Briklet feel like one application, preserving the dark theme, orange accent, sidebar/top bar, functionality, information architecture, and minimal desktop aesthetic. Vocabulary and Review were the required deliverables.**

- **Shared layout/header:** added `src/components/PageLayout.tsx` as the single `max-w-7xl` / responsive-gutter / 24px-section-rhythm wrapper and applied it to Home, Library, Vocabulary, Review, Statistics, and Settings. Extended `PageHeader` with one 40px rounded-square icon treatment, fixed 24px title scale, consistent subtitle rhythm, and an optional right-aligned actions slot. Home and Library now use the same primitives too; the Home greeting remains a deliberate content heading below the standard page identity.
- **Vocabulary:** moved Add Word / Phrase and Export to Anki into the shared page-header action area; retained compact mobile actions. Consolidated search, Language, Status, Show Ignored, and Hide Parent Words into a calm toolbar surface. Search and both selects now use the same 40px shared primitives as Review. Summary strip and table use the common 12px-radius, subtle-border solid surface family; the table remains the dominant area and its empty state stays a restrained 128px row.
- **Review:** removed the oversized centered “Vocabulary Review” hero. The page now uses the exact Vocabulary header pattern (`Review` + description) with “How review works” as contextual help. Session Settings and Deck Stats are immediately below in a top-aligned 2:1 grid with 24px gap. Language, Learning Status, and Card Limit share one three-column control row; the two toggles share one divided surface; the primary Start Review action stays attached to Session Settings. All functionality and review-session screens are unchanged.
- **Shared controls:** default Input and Select are now consistently 40px tall, 10px-radius, 14px controls with matching padding/focus/disabled treatment. Removed the SVG-refraction class from standard outline buttons to honor the no-glassmorphism rule for content; app chrome/overlays and explicit reader/search accents retain the restrained glass implementation. Existing orange primary, neutral secondary, ghost, hover-brightness, switch, and icon behavior remain.
- **Regression coverage:** added `tests/ui/product-consistency.spec.ts`. In real dark-theme Chromium it verifies Vocabulary/Review share the exact container origin/width, header x/y/type metrics, 40px Input/Select geometry, matching three Review selects, top-aligned 2:1 cards, identical primary-button geometry/color, contextual help behavior, and no overflow; mobile navigation/overflow is also checked. Final visual inspection used temporary screenshots `/tmp/briklet-{vocabulary,review}-redesign.png`; the harness was removed.
- **Validation:** CI order passed — `npm run lint` → `npm run build` → all 11 `npm test` logic suites; `npm run test:ui` passes all 4 desktop/mobile Chromium checks. Production bundle warning remains the existing >500kB chunk advisory. No APK, DMG, web zip, or iOS shell was rebuilt.

### 25.09 / Sep 25, 2026 — Liquid Glass QA/fix + browser regression coverage + roadmap cleanup

- **`src/index.css`** — fixed the progressive SVG-refraction tier. The refracting pseudo-element previously used `z-index: -1`, which placed it behind the control's own background and could make displacement invisible. Supported fine-pointer browsers now apply the SVG backdrop filter directly to `.liquid-glass-accent`; a non-interactive inset sheen remains above the surface while child icons stay layered above it. CSS glass fallback, touch-device behavior, dark mode, and reduced-motion behavior are unchanged.
- **Browser regression coverage** — added `@playwright/test`, `playwright.config.ts`, and `tests/ui/liquid-glass.spec.ts`. The suite exercises the real Vite app in desktop and mobile Chromium: glass computed styles, light/dark recipes, hover brightening, the Add Language dialog, SVG-filter presence, mobile navigation glass, deduplicated Settings backup controls, stacked equal-width ≥44px mobile buttons, and horizontal overflow. Added `npm run test:ui`; Playwright artifacts are ignored.
- **CI/docs** — `.github/workflows/ci.yml` now accurately says 11 logic suites, installs Chromium, and runs the UI suite. Cleaned stale §10/§13/§15 claims that CI and schema migrations were missing. iOS remains explicitly paused; no APK, macOS bundle, web zip, or native shell was rebuilt.
- **Validation:** `npm run test:ui` passes in both desktop and mobile Chromium. Full CI-order validation recorded in the Last verified line above.

### 25.09 / Sep 25, 2026 — iOS work paused; web liquid-glass build opened for review

**User: “Let's pause that iOS project for now. I want to see liquid glass fully implemented on our build on npm for now.”** No source or native-project changes in this step. iOS generation/signing/export work is explicitly paused until the user resumes it. Started the Vite npm development server at `http://127.0.0.1:3000/` and opened it in the default browser for interactive liquid-glass review. Do not sync/rebuild iOS while paused unless explicitly requested.

### 25.09 / Sep 25, 2026 — Liquid-glass tier 2: progressive SVG refraction accents

**User: “Go ahead. Next steps.”** Continued the previously agreed second tier: true displacement refraction on compact desktop controls only, with touch/WebView-safe fallback.

- **`index.html`** — added one hidden, semantic-neutral SVG filter definition (`#liquid-glass-refract`): single-octave `feTurbulence` → small Gaussian softening → `feDisplacementMap` at scale 5. It is static, dependency-free, and shared by all accent surfaces rather than duplicated per component.
- **`src/index.css`** — new `.liquid-glass-accent` progressive-enhancement layer. Its refractive pseudo-layer is created only inside `@media (hover: hover) and (pointer: fine)` **and** an `@supports` check for URL-backed backdrop filters. The layer stays behind semantic content (`z-index: -1` inside an isolated stacking context), so labels/icons/focus rings remain crisp; hover raises opacity from 0.20 → 0.42 and scale to 1.01; reduced-motion disables the transition. No global `z-index` is set, so existing reader/dialog stacking remains intact.
- **Scoped use:** outline buttons receive the accent through the shared `Button` variant; the command palette, `ReaderSearch`, and the chapter reader's compact Prev/Next pill opt in explicitly. Large sticky headers, sidebar, bottom mobile bar, dialogs, and scrolling content do **not** receive displacement — they keep the CSS-only tier.
- **QA:** CI order passed — `npm run lint` → `npm run build` → all 11 `npm test` suites. Inspected emitted CSS/HTML: filter definition, fine-pointer media query, URL-filter supports gate, and accent class all survive production minification; no accidental z-index override. Synced to iOS and verified JS byte identity (`1f1d7c13…4178cfb`). APK/macOS packages were not rebuilt.

### 25.09 / Sep 25, 2026 — Liquid-glass app chrome implemented (cross-platform CSS tier)

**User linked FreeFrontend's CSS Liquid Glass collection, approved the recommended restrained approach, and said “Go ahead start.”** Implemented the production-safe CSS/backdrop tier; deliberately did not add real-time SVG displacement/WebGL to large or scrolling surfaces because those are costly in Android/iOS WebViews and would reduce text clarity.

- **`src/index.css`** — upgraded the existing `.frosted-glass` utility and added the `.liquid-glass` alias: translucent diagonal specular tint, orange ambient reflection, multi-pass inset rim highlights, restrained elevation shadow, and `blur(20px) saturate(175%) contrast(104%)` with the WebKit-prefixed equivalent. Light and dark themes have separate optical recipes. Existing semi-opaque `bg-*` classes remain underneath as functional fallbacks when backdrop compositing is unavailable. `prefers-reduced-motion: reduce` disables the surface transition.
- **Applied selectively:** existing desktop sidebar, sticky app/reader headers, mobile bottom navigation, chapter navigation pill, and reader search inherit the upgraded utility. Added it to **toasts + command palette** (`src/App.tsx`) and shared **dialogs, popovers, dropdown menus, and select menus** (`src/components/ui/{dialog,popover,dropdown-menu,select}.tsx`). Reading surfaces and ordinary Library/Settings/content cards remain opaque for hierarchy, contrast, and scroll performance.
- **QA:** CI order passed — `npm run lint` → `npm run build` → all 11 `npm test` suites. Inspected emitted production CSS to confirm the liquid-glass pipeline, dark-theme override, and reduced-motion block survived Tailwind minification. Synced the refreshed build to iOS; JS SHA-256 is byte-identical between `dist/` and `ios/App/App/public/` (`32c6acfd…d0a1f44`). The connected UI automation session exposed no browser, so no screenshot QA is claimed. APK/macOS packages were not rebuilt.

### 25.09 / Sep 25, 2026 — Shared button hover feedback lightened

**User: “Fix the UI. Make it so the buttons lighten a bit when hovered upon.”**

- **`src/components/ui/button.tsx`** — added a subtle shared `hover:brightness-105` treatment to the base button style. It applies consistently to default, outline, secondary, ghost, destructive, link, and icon buttons while preserving every variant's existing hover background, 150ms transition, focus ring, disabled state, and active press scale. No per-screen duplication was introduced.
- **QA:** CI order passed — `npm run lint` → `npm run build` → all 11 `npm test` suites. The refreshed production build was synced into the iOS shell; JS SHA-256 is byte-identical between `dist/` and `ios/App/App/public/` (`91e67bf4…63cfb83`). APK/macOS packages were not rebuilt.

### 25.09 / Sep 25, 2026 — iOS/IPA phase started: native project generated and synced

**User: “After you're done I want us to start building the .ipa version!”** The native foundation is now in the repository; producing a signed IPA is blocked only by the machine/toolchain and signing prerequisites below.

- **Dependencies:** added `@capacitor/ios@8.3.0`, matching the existing Capacitor core/CLI/Android versions; `package.json` + `package-lock.json` updated. `npm install` reports the pre-existing dependency audit total (17: 3 low, 4 moderate, 9 high, 1 critical); no blind `npm audit fix` was run because it could introduce breaking upgrades.
- **Native project:** generated `ios/` via Capacitor and synced the latest production `dist/` into `ios/App/App/public`. Project defaults: bundle ID `com.briklet.app`, marketing version 1.0, build 1, iOS deployment target 15, Swift app delegate, Swift Package Manager integration. Final JS SHA-256 is byte-identical between web `dist/` and the iOS shell (`6543b864…208db`).
- **Branding:** replaced Capacitor's placeholder app icon with `images/brand/icon-full.png`, exported as the required opaque 1024×1024 PNG (no alpha).
- **Workflow:** added `npm run ios:sync` (`npm run build && cap sync ios`) and `ios/README.md` with refresh, Xcode signing, archive, and IPA export steps.
- **Blocker:** this machine has only Apple Command Line Tools selected and `/Applications/Xcode.app` does not exist; `xcodebuild` refuses to run. A signed/distributable IPA also needs a Development Team/signing identity (normally a paid Apple Developer membership for TestFlight/App Store/distribution). No IPA is claimed or fabricated.
- **QA after all Settings + iOS changes:** CI order passed — `npm run lint` → `npm run build` → all 11 `npm test` suites; `cap sync ios` succeeded; native icon dimensions/opacity and web-asset identity verified.

### 25.09 / Sep 25, 2026 — Settings responsive cleanup + repository trash removal

**User supplied `data.jpg` + `data_storage.jpg` and asked to clean up the flawed Settings design on mobile and desktop, then begin IPA work next.**

- **`src/views/SettingsView.tsx`** — removed the duplicated standalone **Data Management** section and moved its JSON import/export controls into one compact **Backup** row inside **Data & Storage**. Data/storage is now a single coherent card: location summary, desktop-only folder/sync controls, then backup actions. Mobile storage metadata flows below the description instead of competing for the same row; cloud, folder, backup, Add Language, theme, and destructive actions become full-width ≥44px controls on narrow screens. Language action buttons are 44px touch targets. Removed redundant card rings/double outlines, tightened section/card spacing, and changed the Settings content measure from `max-w-7xl` to `max-w-5xl` so desktop rows do not stretch into large empty bands.
- **Repository cleanup** — removed the two root `.AU.*.nosync` temporary directories, project `.DS_Store` files outside packaged/virtual-environment artifacts, and `node_modules/.vite{,-temp}` caches. Preserved `node_modules`, `dist`, Android/macOS build outputs, APK/DMG/zip deliverables, and the supplied screenshots. No packaged shell was rebuilt (explicit-request policy).
- **QA:** `npm run lint` clean (strict TypeScript), `npm run build` OK, all 11 `npm test` suites pass. The connected UI browser was unavailable, so no screenshot/browser-geometry pass is claimed; responsive layout was checked from the emitted classes and production build.

### 09.09 / Sep 9, 2026 — Android APK rebuilt fresh (user: "get an up-to-date APK to show a friend")

**User asked for an up-to-date `briklet-debug.apk`** — Android only (macOS app/DMG + `briklet-web.zip` NOT rebuilt, still on the Aug 16 bundle; say the word if those need refreshing too).

- **Web:** `npm run lint` (tsc strict) clean; `npm run build` OK → new bundle `dist/assets/index-D0t_O_Ul.js` + `index-0ryIIHhQ.css` (JS hash differs from the Aug 16 `index-BE8atfvE.js` — no `src/` changes since Aug 16, so the drift is dependency/build-side, not from edits). Note: first `vite build` attempt appeared to hang (killed at the 240 s tool timeout during "transforming…"); immediate retry finished in ~31 s — cold transform cache, not a real hang.
- **Android:** `npx cap sync android` (fresh dist copied into the shell) → `./gradlew assembleDebug` with `JAVA_HOME=/opt/homebrew/opt/openjdk@21/...` (default `java` on this machine is 1.8 — Gradle needs 21) → BUILD SUCCESSFUL → copied `android/app/build/outputs/apk/debug/app-debug.apk` up to root **`briklet-debug.apk`** (5,632,172 bytes, Sep 9).
- **Identity verified:** SHA-256 of `index-D0t_O_Ul.js` identical (`07229e10…6709b6`) in `dist/assets/` and inside the APK (`assets/public/assets/`).
- **Tests:** all 11 suites pass (run individually via `node scripts/test-*.mjs` — each PASS incl. srs; a single chained `npm test` call hit the 300 s tool timeout with no output, so suites were run one-by-one instead. macOS note for next time: there is no `timeout(1)` on this machine — exit 127; just run `node` directly.)

### 16.08 / Aug 16, 2026 — Friend-share macOS bundle: one-click DMG opener (no paid Apple account needed)

**User: "бро надо чтобы именно dmg открывался"** — a friend got "file cannot be opened" after receiving the DMG over a messenger. Root cause verified on this machine: the DMG ships an **ad-hoc signed, non-notarized** app (`codesign -dv` → `Signature=adhoc`, `TeamIdentifier=not set`; `spctl -a -vv` → **rejected**), and files received over the internet get the `com.apple.quarantine` flag, which Gatekeeper blocks. Researched the 2026 landscape: **notarization requires a paid Apple Developer account ($99/yr)** — no free or third-party path exists (web search + Gravity Index checked; `notarytool` can't work without a Developer ID certificate, `security find-identity` shows 0 identities on this Mac) — and **macOS 26 (Tahoe) removed the right-click → Open Gatekeeper bypass** (swissmacuser.ch + TidBITS Talk: on 26.x the only reliable no-account bypass is stripping the quarantine flag, which works on every macOS version).

- **`macos/Open-Briklet.command`** (new) — a one-click opener/installer for non-technical friends: finds `Briklet.dmg` next to itself or in `~/Downloads`, strips `com.apple.quarantine` from the DMG, mounts it (`hdiutil attach -nobrowse`, waits for the mount), copies `Briklet.app` to `/Applications` (falls back to launching straight from the mounted DMG if there's no write permission), strips quarantine from the installed app, and launches it via `open`. No password, Gatekeeper stays on. Russian UI output; `DEST_DIR` env override (used for testing without touching `/Applications`).
- **`Briklet-macOS.zip`** (new, repo root, 13.8 MB) — the ready-to-send bundle: `Briklet.dmg` (the current Aug 16 build) + `Open-Briklet.command` + `КАК ЗАПУСТИТЬ.txt` (short Russian instructions). Exec bit on the .command preserved through the zip (verified: `-rwxr-xr-x` after unzip).
- **`macos/README.md`** — new "Share with friends (no paid Apple account)" section: how the script works, honest limits (silent zero-click opening requires Developer ID + notarization via a paid account; for Windows/phone friends `briklet-web.zip` is the universal option).

Validated in `/tmp` (repo state untouched, `/Applications` untouched): full install path (mount → copy to `$DEST_DIR` → `xattr -r` shows **no** `com.apple.quarantine` → app launches via `open`, quits cleanly via `osascript`), re-run path (skips copy, launches existing), missing-DMG path (clear Russian error, exit 1). DMG inside the zip is byte-identical to `macos/dist/Briklet.dmg` (13,809,887 bytes).

### 16.08 / Aug 16, 2026 — ALL packages rebuilt with the new languages (APK + macOS app/DMG + briklet-web.zip)

**User: "Rebuild all the packages (APK, macOS app/DMG, briklet-web.zip) so the new languages ship"** — all four share artifacts rebuilt so the new default languages (Arabic, Italian, Russian dictionary) ship everywhere. All embed `index-BE8atfvE.js` / `index-0ryIIHhQ.css` **SHA-256 byte-identical** across web `dist/`, the APK, the DMG's `webdist/` (JS `902c674f…` verified identical in all three).

- **Android:** `npx cap sync android` (must run BEFORE gradle — it copies the fresh dist) → `./gradlew assembleDebug` (JAVA_HOME = `/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`) → root **`briklet-debug.apk`** (5.63 MB).
- **macOS app:** PyInstaller via `Briklet.spec` → `macos/dist/Briklet.app`. **Sequoia seal fix:** the iCloud fileprovider daemon re-adds `com.apple.FinderInfo`/`com.apple.fileprovider.fpfs#P` to the bundle root within seconds, so sign IN A NON-SYNCED LOCATION this time: copy the app to `/tmp`, strip xattrs + `codesign --force --deep --sign -` there, verify, then copy back into `macos/dist` and re-verify (`com.apple.provenance` remains on the root but is ignored by the verifier). Signature OK. `macos/test_shell.py` passes.
- **DMG:** README recipe (stage → UDRW → browsable attach → volume icon + AppleScript styling → detach → UDZO). **This machine had ~100+ Finder windows open**, which broke the previous `open disk "Briklet"` → `tell front window` flow in subtle ways (window vanishes between separate osascript calls; -10006 on icon-size unless the view switch settles; -10000 mid-sequence). Working recipe found: ONE osascript that `open disk` → find the window by `POSIX path of (target of w)` (fallback `front window`) → `set current view … to icon view` → **delay 3 s** → bounds/icon-size → then the remaining steps as SEPARATE single-purpose osascript calls against `front window` (positions, toolbar/statusbar — these worked individually); the **background picture must be set as `(POSIX file … as alias)`** — a plain string path throws `-10000 AppleEvent handler failed` on this machine. → `macos/dist/Briklet.dmg` (13.8 MB); `hdiutil verify` checksum **VALID** (CRC32 `$80E6449C`).
- **Launch smoke (packaged app):** launched via `open -n`, alive, rewrote `briklet_state.json` through the real bridge at launch, quit cleanly. (The smoke ran against the default data folder — an EXISTING saved state — so the new sample texts/languages correctly did NOT appear in it; defaults only apply to fresh state, and the shipped bundle itself is verified to contain them.)
- **`briklet-web.zip`** (540 KB) rebuilt with the one-off inline recipe (`/tmp/build-single-file.mjs`, removed after use): JS inlined as an inline module, CSS inlined, the three Geist woff2 fonts + favicon + apple-touch-icon inlined as base64 data URIs, manifest link dropped. **Gotcha learned:** the replacement for the `<script>` tag MUST be a **function** — a string replacement expands the bundle's own `$&` sequences (its internal `String.replace` calls) into the matched tag text. **New** this round: zipped with plain `zip -r` instead of `ditto` to avoid `__MACOSX` cruft. Verified in headless Chrome from `file://` — **6/6**: boots to Home, zero runtime exceptions, no absolute `/assets/` refs, nav renders, Settings opens, Arabic + Italian listed in Settings Languages.

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 11 `npm test` suites pass (run before packaging), plus the per-artifact checks above. Dist bundle = `index-BE8atfvE.js` + `index-0ryIIHhQ.css`.

### 16.08 / Aug 16, 2026 — Russian gets a default dictionary (last default language missing one)

**User: "Check what default languages don't have a dictionary and then add a default dictionary for all of them."** — audited `defaultLanguages` in `src/context/AppContext.tsx`: **only Russian had an empty `dictionaryUrlTemplate`** (all other 7 defaults have one). Added `https://en.openrussian.org/ru/{word}` — a free, dedicated RU↔EN dictionary whose slug format takes the word directly (the `{word}` placeholder is `encodeURIComponent`'d by the callers, so Cyrillic words resolve correctly; verified `https://en.openrussian.org/ru/собака` loads the собака entry). Every default language now has a dictionary URL. Docs: HANDOFF §12 default-languages row updated. Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 11 `npm test` suites pass. Packages NOT rebuilt (policy: only on request).

### 16.08 / Aug 16, 2026 — Arabic + Italian added as default languages (dictionaries + sample texts)

**User: "Add Arabic and Italian as default languages (add sample texts for them and of course the dictionaries for languages, which don't have them)"** — two new default languages, each with a dictionary URL template and a pre-installed public-domain sample text, so fresh installs get them out of the box.

- **`src/context/AppContext.tsx`** — `defaultLanguages` gains `{ id: 'ar', name: 'Arabic', dictionaryUrlTemplate: 'https://www.almaany.com/en/dict/ar-en/{word}/' }` (Almaany, a free Arabic↔English online dictionary) and `{ id: 'it', name: 'Italian', dictionaryUrlTemplate: 'https://www.wordreference.com/enit/{word}' }` (WordReference EN↔IT, matching the existing French `enfr` template). (Russian's missing dictionary was filled separately — see the next entry.)
- **`src/lib/sampleTexts.ts`** — two new entries, one per language, following the existing "one PD text per default language" convention and the native-language title prefix (`مثال:` for Arabic, `Esempio:` for Italian): the **opening of the Thousand and One Nights** (`ألف ليلة وليلة` — King Shahryar / Shah Zaman frame story, medieval/PD) and the **opening of Dante's Inferno** (`Nel mezzo del cammin di nostra vita…`). Both are well past copyright. `createDefaultState` maps them to `sample-ar` / `sample-it` automatically — no other wiring needed.
- **Arabic RTL needed no code**: `src/lib/rtl.ts` already lists `ar` in `RTL_LANGUAGE_IDS`, so reader surfaces, paged flip, and inputs already go `dir="rtl"` for Arabic (the Persian/Arabic-script work from Aug 14 covers it).
- **Docs**: `docs/ARCHITECTURE.md` sampleTexts blurb updated (adds "the Thousand and One Nights, Dante"); HANDOFF §12 Quick Reference default-languages row updated (now 8 langs incl. ar + it).

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all **11** `npm test` suites pass; confirmed in the built bundle (`dist/assets/index-*.js`) that almaany + wordreference.com/enit + the Arabic/Italian sample titles and content are embedded. Packages NOT rebuilt (policy: only on request).

### 16.08 / Aug 16, 2026 — Full-repo cleanup (CLEANUP.md) + ALL packages rebuilt + ARCHITECTURE.md rewritten for beginners

**User: "GO through all the files with CLEANUP.md and clean the code. Then rebuild the packages. After the packages are rebuilt — rewrite the architecture.md file. Get it more detailed and explain every module…"** — three phases, all done.

**1) Cleanup pass (CLEANUP.md principles re-run over the whole repo):** removed 4 regenerated `.DS_Store` files (root, `src/`, `macos/`, `android/`; left `.venv`/`build`/`dist`/signed-`.app` copies alone) + `macos/__pycache__/`. Re-ran the dead-code scans: import-graph check — **no orphaned files** (every `src/` file reachable from `main.tsx`); unused-export check — **no dead exports** (incl. the new `migrations.ts`); no TODO/FIXME/debugger/console.log leftovers; all 17 `ui/` wrappers + `PageHeader`/`DueBadge`/`test-helpers` genuinely shared; no duplicated logic to consolidate; docs consistent (README 11 suites, ARCHITECTURE lists `migrations.ts`). Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 11 `npm test` suites pass. Pure hygiene — no behavior changes.

**2) All packages rebuilt with the current code** (incl. the `min-h-full` bottom-bar fix):
- `briklet-debug.apk` (5.4 MB) — `npx cap sync android` → `./gradlew assembleDebug` (JDK 21), BUILD SUCCESSFUL.
- `macos/dist/Briklet.app` — PyInstaller rebuild. New gotcha this round: the iCloud `fileprovider` daemon **re-adds the FinderInfo/fileprovider xattrs within seconds** of removal, so separate `xattr -d` then `codesign` commands fail with "code has no resources but signature indicates they must be present". Fix: **remove xattrs and re-sign in the SAME shell command** (one `&&` chain) — then `codesign --verify --deep --strict` passes.
- `macos/dist/Briklet.dmg` (13 MB) — staged + styled + UDZO; checksum VALID (CRC32 `$23D2345A`).
- Byte-identity: `index-gawh2tf9.js` / `index-0ryIIHhQ.css` SHA-256 **identical** across web `dist/`, APK `assets/`, DMG `webdist/`.
- Launch smoke passed (state file rewritten with `schemaVersion:1` through the real bridge, mtime = launch). `macos/test_shell.py` passes.
- **`briklet-web.zip` refreshed** with the current dist (528 KB; verified booting from `file://` in headless Chrome — 0 exceptions, fonts load).

**3) `docs/ARCHITECTURE.md` fully rewritten** (was the 16-section scheme; now a 19-section beginner-friendly guide): plain-language React/TypeScript primer (what components/props/state/context/hooks are), big-picture layered diagram (shells → App.tsx → views → AppContext → pure lib → storage facade), tech stack table with whys, folder-by-folder repo map, data model walkthrough (AppState, TextContent/BookChapter/WordAnnotation/LearningStatus/ReadingProgress, the load-bearing `${word}_${lang}` key), persistence explained (facade + IndexedDB vs localStorage mirror vs pywebview JSON file, debounced writes, schema versioning), the app shell (routing/nav/command palette/toasts/error boundary/daily backup), the single store (boot/hydration/mutations/persistence/normalizeState), all seven views, all shared components (incl. ChapterReader, WordAnnotationDialog), **every `src/lib/` module explained individually**, the reader + annotation pipelines as flow diagrams, the three platform shells, build & packaging, testing & QA (11 suites table + CI + CDP practice), conventions, extension points, and a glossary. README.md's architecture link still points at it.

### 16.08 / Aug 16, 2026 — Bug fix: mobile bottom tab bar hides page bottoms

**User: "The bottom parts of the pages are behind the menu and not visible"** — real bug: on mobile, the fixed bottom tab bar covered the last rows of tall pages (Library, Settings) even after full scroll. Root cause: the AnimatePresence `motion.div` view wrapper in `src/App.tsx` had `h-full` — it stayed pinned to the viewport height, so tall view content overflowed the wrapper INTO the scroll container's `pb-[calc(64px_+_env(safe-area-inset-bottom))]` clearance zone, and that padding never became visible space below the content. Fix: `h-full` → **`min-h-full`** (with a comment explaining why) — the wrapper now grows with its content, so the scroll container's bottom padding lands BELOW the content, clearing the bar.

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 11 `npm test` suites pass, plus a temp headless-Chrome CDP harness (removed after use) measuring the deepest visible content element vs the bar top after full scroll — **12/12** across mobile 390×844, small 320×568, and desktop 1440×900 for Home/Library/Vocabulary/Settings (last content clears the bar on all mobile pages; desktop has no bar — pass trivially). Note: the harness's desktop pass required treating a zero-height (hidden) mobile `nav` as absent. Packages NOT rebuilt (policy: on request) — the APK/DMG/`briklet-web.zip` currently predate this fix.

### 16.08 / Aug 16, 2026 — Share-ready pass: `briklet-web.zip` single-file build refreshed

**User: "i think we're almost done and ready to share it"** — the one-off `briklet-web.zip` single-file build was stale (predated the tab bar, Settings card fix, cross-chapter search, migrations). Rebuilt with the current `dist/` using the Aug 14 recipe (one-off script in `/tmp`, removed): JS inlined as an inline module, CSS inlined, the three Geist woff2 fonts + favicon + apple-touch-icon inlined as base64 data URIs, manifest link dropped. Now **528 KB** (was 534 KB). Verified in headless Chrome from `file://` — **6/6**: boots to Home, zero runtime exceptions, no absolute `/assets/` refs left, Geist font loads from the data URI, nav renders. Replaced `briklet-web.zip` at the project root.

**All four share artifacts are now current and verified:** `briklet-web.zip` (single-file, works offline/from disk — best for friends), `briklet-debug.apk` (Android), `macos/dist/Briklet.dmg` (macOS), and the `dist/` web build (deploy anywhere) — all embedding byte-identical JS/CSS (`index-CDhtsAux.js` / `index-Bvf-G6G5.css`).

### 16.08 / Aug 16, 2026 — AppState schema versioning/migrations (§13 open item) + ALL packages rebuilt

**User picked: "Schema versioning/migrations for briklet_app_state" + "Rebuild packages".** Both done.

**Schema versioning (`new src/lib/migrations.ts` + `src/types.ts` + `src/context/AppContext.tsx` + `src/lib/backup.ts`):**

- `AppState` gains optional `schemaVersion?: number` (`src/types.ts`); missing = **v1** (the original unversioned shape). `CURRENT_SCHEMA_VERSION = 1` today.
- **`src/lib/migrations.ts`** (pure, no React): `migrateState(raw)` validates the blob is AppState-shaped (returns null for corrupt/non-object data so the caller falls back to fresh state), treats missing version as v1, runs the append-only `MIGRATIONS` table in ascending order via the exported, unit-testable `runMigrations(state, from, to, table)` (each step sees the previous one's output; gaps skipped), stamps `schemaVersion` on success, and **leaves a FUTURE version untouched with a console.warn** (no silent downgrade of newer data). The table is empty until the first shape change — the framework + tests are in place.
- Wired into **all three load paths** in `AppContext` ahead of the existing `normalizeState`: the boot localStorage-mirror snapshot, the IndexedDB hydration (`loadState<unknown>()` → migrate → normalize), and `createDefaultState()` stamps the current version (backup import merges over it). Desktop states load through the same AppContext path, so the JSON file is migrated identically.
- **`src/lib/backup.ts`** — `downloadBackup` now stamps `schemaVersion` alongside the existing app `version` string.
- **`new scripts/test-migrations.mjs`** (11th suite, wired into `npm test`): shape validation (null/string/array/empty rejected, minimal AppState accepted), unversioned → stamped + data preserved, current-version passthrough, future version NOT stamped down, and sequential-runner semantics with a fake table (steps run in order, later steps see earlier output, gaps skipped, no-op when from === to). README + ARCHITECTURE.md test counts updated 10 → 11 (plus the new lib in the layout + module tables).

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all **11** `npm test` suites pass, plus a temp headless-Chrome CDP harness (removed after use) seeding a **legacy unversioned** state — **4/4** at 1440×900: sidebar renders, the legacy text appears in Library (state loads), and after a persistence cycle the mirror is re-stamped `schemaVersion: 1` with the legacy data intact. Harness note: use `aside a, nav a, button` for sidebar clicks (the desktop sidebar's Library item is a `<button>`, not an `<a>`).

**All packages rebuilt (user: "Rebuild packages"):**

- **Android:** `npx cap sync android` → `./gradlew assembleDebug` (JAVA_HOME → openjdk@21, BUILD SUCCESSFUL) → root **`briklet-debug.apk`** (5.4 MB). (First attempt was UP-TO-DATE — `cap sync` must run BEFORE gradle to copy the fresh dist.)
- **macOS app:** PyInstaller → `macos/dist/Briklet.app`; the Sequoia seal fix (xattr strip + ad-hoc re-sign) → `codesign --verify --deep --strict` **OK**. Shell e2e test passes (SPA loads, bridge injected, JS→disk round-trip).
- **DMG:** staged → UDRW → attach → Finder styling (**had to `open` the volume in Finder first** — the window doesn't exist until then; -10006 otherwise) → UDZO → **`macos/dist/Briklet.dmg`** (13 MB); `hdiutil verify` checksum **VALID** (CRC32 $F6222C24).
- **Identity:** JS `index-CDhtsAux.js` + CSS `index-Bvf-G6G5.css` **SHA-256 byte-identical** across web `dist/`, the APK `assets/public/`, and the app's `webdist/`.
- **Launch smoke:** packaged app launches, stays alive, rewrites `briklet_state.json` through the real bridge, quits cleanly — and the rewritten state carries `"schemaVersion":1`, proving migration runs in the shipped app too.

### 16.08 / Aug 16, 2026 — CI pipeline + cross-chapter search (§13 open items)

**User picked two open items: "CI for the test suites" and "Cross-chapter search".** Both done in one session.

**1. CI (`new .github/workflows/ci.yml`)** — GitHub Actions on push/PR/workflow_dispatch: `actions/checkout@v4` → `actions/setup-node@v4` (Node **24**, npm cache) → `npm ci` → `npm run lint` (tsc strict) → `npm run build` → `npm test` (all 10 suites). Node 24 because the suites import `.ts` sources directly (native type-stripping needs ≥ 23.6; local dev is v25.6.1). Note: this folder currently has **no `.git`/remote** — the workflow is ready and just needs the repo pushed to GitHub to start running.

**2. Cross-chapter search (`src/lib/search.ts` + `src/components/ChapterReader.tsx` + `scripts/test-search.mjs`)** — search no longer stops at the mounted chapter: it now spans the whole book and auto-switches chapters to reach a match.

- **`src/lib/search.ts`** — new pure `spansFromText(text)`: one token per `[\p{L}\p{M}]+` run, in document order — the EXACT tokenization the wrapped DOM produces (word spans never contain whitespace), so ranges computed against un-mounted chapters align with the DOM once that chapter mounts. Unit-tested in `test-search.mjs` (token counts, punctuation dropped, case preserved, range alignment, quoted-text edge).
- **`src/components/ChapterReader.tsx`** — new memoized `chapterSearchIndex` (per-chapter `spansFromText` over `sanitizeHtml(ch.html)` textContent); the search effect now runs `findMatches` over EVERY chapter and tags each match with its `chapter` index (the mounted DOM still supplies `searchSpanOfRef` for painting); the paint effect only paints the mounted chapter's matches; `jumpToMatch` now checks `match.chapter !== chapterIndexRef.current` → calls `goToChapter(match.chapter)` and returns — the existing auto-jump effect re-fires once that chapter's DOM mounts (searchMatches gets a new identity on `wrappedHtml` change) and lands the real jump (paged page computation or scrolled scrollIntoView). Counter shows the book-wide total (e.g. "1 / 2"), so Next/Prev cross chapters seamlessly.

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass (incl. 4 new search assertions), plus a temp headless-Chrome CDP harness (removed after use) with a seeded 2-chapter French book — **10/10** at 1440×900: "loup" (only in ch 2, twice) found from ch 1 → auto-jump to ch 2, counter "1 / 2", both matches highlighted (1 active); Next → "2 / 2"; "et" (in both chapters) from ch 2 → auto-jump BACK to ch 1 ("1 / 2"), Next crosses forward to ch 2 ("2 / 2") with highlight; **scrolled mode**: same cross-chapter jump lands + highlights (2 hits). Screenshot `/tmp/search-cross-chapter.png`. Harness notes: seeded state must include the required `content` field on `TextContent` (missing it crashed the app's Library render with a `toLowerCase` on undefined — the error boundary caught it), and CDP harnesses should capture `Runtime.exceptionThrown`/console errors to debug error-boundary crashes. No packages rebuilt (policy: only on request).

### 16.08 / Aug 16, 2026 — Settings page redesign redo (user: "it's ugly now")

**User: "i don't like what you have done to the settings page honestly. it's ugly now"** — the Aug 15 §13 #11 two-column Settings grid is reverted in favor of the app's standard card pattern. Root cause of the ugliness: the `lg:grid-cols-2` pairing sat short sections (Appearance, Anki Export) beside tall ones (Languages, Data & Storage), so the page read lopsided, and the bare non-card sections stretched awkwardly at `max-w-7xl`.

**`src/views/SettingsView.tsx`** — sections now stack as **full-width cards, single column** (the Home/Library card look: `rounded-2xl border border-hairline bg-card ring-1 ring-foreground/10`): the grid wrapper is `space-y-8` (was `grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-10`), each section's header (icon + title + description, and Languages' Add button) stays above its card, and the previously bare sections (Appearance theme row, Anki Export toggles, Data Management buttons) got the card container; Languages' and Data & Storage's existing inner cards are unchanged. Danger Zone banner stays full-width below.

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, temp headless-Chrome CDP harness (removed after use) — **13/13** at 1440×900 + 390×844: on Settings, no horizontal overflow, all 5 sections + Danger Zone present, every section renders as a card, sections stacked vertically at full width (≈1184px) on desktop, cards full width with no overflow on mobile. Screenshots `/tmp/settings-{desktop,mobile}.png`. No packages rebuilt (policy: only on request — the APK/DMG still embed the previous two-column Settings).

### 16.08 / Aug 16, 2026 — Full-repo cleanup pass (CLEANUP.md)

**User: "read the cleanup and go with it through all our directories"** — a repo-wide hygiene sweep per `agent-instructions/CLEANUP.md` (no new features):

- **Junk removal:** root/`src`/`macos`/`android` `.DS_Store` files deleted (build-output copies inside `dist/`/`.venv`/PyInstaller internals left alone — regenerated or inside the signed `.app`); `macos/__pycache__/` deleted (regenerated on next run).
- **Dead code:** `isParentWord` removed from `src/lib/vocab.ts` — exported but referenced nowhere in src or scripts (all callers use `parentWordKeys` directly). Verified with an import-graph script: **no orphaned files** in `src/` (every file reachable from `main.tsx`), and all 17 `ui/` wrappers + `PageHeader`/`DueBadge`/`test-helpers.assert` are genuinely shared. No TODOs/FIXMEs/debuggers anywhere.
- **Docs:** `README.md` test-suite count corrected 7 → **10** (was stale; ARCHITECTURE.md already correct). Verified `DESIGN.md`/`macos/README.md`/ARCHITECTURE.md have no stale references (drawer/hamburger mentions in DESIGN.md describe Apple's pattern, not our UI).
- **Duplication:** none found to consolidate — shared helpers (`parentWordKeys`, `DueBadge`, `PageHeader`, `formatLabel`, `assert`) are already the single source; test suites all import the shared `assert`; no duplicated date-formatting/phrase logic.
- **Config/metadata:** `metadata.json`, `components.json`, `scripts/gen-android-icons.py` all legit and referenced (no dead config).

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass, `macos/briklet_store.py` self-test OK + Python modules compile. No packages rebuilt (policy: only on explicit request).

### 16.08 / Aug 16, 2026 — Mobile bottom tab bar (left drawer → bottom nav) + ALL packages rebuilt

**User: "I think that we should try something like moving the left side panel to the bottom side like on the screenshot"** — the mobile redesign begins. Decisions settled WITH the user: **5 tabs (Home / Library / Vocabulary / Review / Statistics) + Settings as a gear in the mobile header**; the **left drawer is removed entirely on mobile** (hamburger + edge-swipe gesture gone below `md`; desktop sidebar untouched); scope was **nav only** (the screenshot's Home "Quick Actions" grid is deferred). All changes in `src/App.tsx`:

- **Removed the mobile off-canvas drawer wholesale:** `isSidebarOpen` state, the backdrop overlay, the capture-phase edge-swipe gesture (`edgeSwipeRef`/`swallowNextClickRef`/`syntheticCancelRef`/`EDGE_ZONE_PX`/`SWIPE_OPEN_DX`/`dispatchReaderCancel` + the four shell pointer handlers + `onClickCapture`), and the now-orphaned `DueBadgeButton` (its due count moved to the Review tab); the `useRef` import was dropped (orphaned).
- **`<aside>`** is now `hidden md:flex md:relative` — the desktop sidebar (incl. the §13 #6 icons-only rail) is unchanged; below `md` it does not exist.
- **New mobile bottom tab bar** (`md:hidden fixed bottom-0 z-40`, frosted `bg-background/90`, `pb-[env(safe-area-inset-bottom)]`): 5 tabs with icons + labels, `min-h-[52px]` hit targets, active tab `text-primary` + `aria-current="page"`, the existing `DueBadge` on the Review tab's top-right corner (hidden at 0). **Unmounted entirely in the reader** (focused surface with its own Back — scroll padding also drops there).
- **Header:** the burger is desktop-only now (`hidden md:inline-flex` — still toggles the persisted rail); the mobile due-count button is gone (badge lives on the Review tab); a **Settings gear** (`md:hidden`, `SettingsIcon`, highlighted when active) joins the theme toggle.
- **Main scroll area** gets `pb-[calc(64px_+_env(safe-area-inset-bottom))]` below `md` (not in the reader) so the fixed bar never covers content. (Note: Tailwind arbitrary calc needs `_` for spaces — `calc(64px+…)` is invalid CSS.)

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass, plus a temp headless-Chrome CDP harness (removed after use) — **21/21** at 390×844 / 320×568 / 1440×900: bar visible with exactly 5 tabs (no Settings tab), Home active by default, no hamburger, `aside` hidden on mobile, Settings gear present + navigates, all 5 tabs navigate (header label switches), Review tab shows the due badge (4), bar bottom-anchored with no horizontal overflow, 320px tabs 52px (≥44px) with no overflow, **bar unmounts in the reader** (dump: `exists:false`, h2 "Reading", 5 tokens) and returns after Back, desktop: bar hidden, sidebar w-64 with all 6 items, burger collapses the rail to w-16, sidebar nav still navigates. Screenshots `/tmp/tabbar-{home,review,reader}-mobile.png` + `/tmp/tabbar-desktop.png`.

**All packages rebuilt (user: "rebuild all the packages after you are done with this task"):**

- **Android:** `npx cap sync android` → `./gradlew assembleDebug` (JAVA_HOME → openjdk@21, BUILD SUCCESSFUL in 6s) → root **`briklet-debug.apk`** (5.4 MB).
- **macOS app:** PyInstaller via `Briklet.spec` → `macos/dist/Briklet.app`. The Sequoia seal issue this time had an extra culprit: `com.apple.fileprovider.fpfs#P` on the bundle root (project lives in an iCloud-synced Documents) in ADDITION to `FinderInfo` — the recursive `xattr -cr` misses both on the bundle root; removing them explicitly (`xattr -d … Briklet.app`) + `codesign --force --deep --sign -` → `codesign --verify --deep --strict` **OK** (`com.apple.provenance` remains but is ignored).
- **DMG:** staged → UDRW → browsable attach → volume icon → **10/10 AppleScript styling calls** → detach → UDZO → **`macos/dist/Briklet.dmg`** (13 MB); `hdiutil verify` checksum **VALID**. New gotcha learned: the icon-view-options calls throw -10006 unless the window is switched to icon view FIRST (`set current view of front window to icon view` before `set icon size of icon view options …`).
- **Identity:** JS `index-BvCmxAgZ.js` + CSS `index-Bvf-G6G5.css` **SHA-256 byte-identical** across web `dist/`, the APK `assets/public/`, and the app's `webdist/`.
- **Smoke:** `macos/test_shell.py` passes (SPA loads, bridge injected, JS→disk round-trip); packaged app launch smoke passed (process alive, `briklet_state.json` rewritten through the real bridge with all five state keys, clean quit).
- The one-off `briklet-web.zip` single-file build was NOT rebuilt (not part of the standard package set — say the word if wanted).

`docs/ARCHITECTURE.md` §7 App-shell navigation description updated to the bottom tab bar.

### 15.08 / Aug 15, 2026 — Unified status colors (§13 #10) + Review/Settings full-width redesign (§13 #11) — both DONE

**User: "Do both. Don't ask me anything cuz I won't be here. Just do it. Good luck buddy. Don't forget the guidelines!"** — the two remaining Aug 15 handoff items, done together in one session. Per the handoff's own rule: pick ONE ladder, no surface may disagree.

- **`src/lib/status.ts`** — the canonical ladder is now documented in a comment on `statusColors`: **Familiar = orange `#E36F1C` / Learning = yellow-400 / Solid = lime (greenish yellow) / Known = green-500 / Ignore = muted / new = gray**. Changed in all four maps: Solid `#808000` olive → lime (`bg-lime-400 text-lime-950` + dark variants in `statusColors`/`statusColorsReading`, `bg-lime-500` quick-status dots, `#84CC16` chart); `statusColors` Known pale `green-100` → solid `green-500` (now matches the dialog chip, dots, and chart); chart `learning-1` `#F59E0B` → `#E36F1C`. Reading-mode Known deliberately stays a soft green highlight (`green-100/50`) — a legibility variant for running text, same green hue (commented).
- **`src/components/WordAnnotationDialog.tsx`** — `STATUS_SELECTED` now matches `status.ts` exactly: Familiar neutral gray → orange `#E36F1C`, Learning orange → yellow-400, Solid yellow-400 → lime-400 (Known green-500 and Ignore muted unchanged); the stale "Familiar neutral / Learning orange / Solid amber" comment updated.
- **`src/views/ReviewView.tsx`** — deck/setup screen `max-w-4xl mx-auto` → `max-w-7xl mx-auto` (matches Home/Library/Vocabulary/Stats). The **session + Review Complete screens deliberately stay `max-w-2xl`** — they are a focused flashcard surface, not a browsable page; centering is correct there.
- **`src/views/SettingsView.tsx`** — outer `p-4 md:p-8 max-w-[820px] mx-auto` → `p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto` (matches the other pages); the section list (was `mt-8 divide-y divide-border/50` single column) is now `mt-8 grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-10 items-start` so sections pair up on desktop (Appearance | Languages, Anki Export | Data & Storage, Data Management) instead of single rows stretching ~1100px; Appearance's `first:pt-0` dropped so both top-row cells align; the Danger Zone banner stays full-width below the grid.

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass, plus a temp headless-Chrome CDP harness (removed after use) — **16/16** at 1440×900 + 390×844: Settings container 1184px wide (was 820) with Appearance + Languages side-by-side (left 288/864, same top) and no horizontal overflow; Review deck container 1184px; reader word spans show orange/yellow/lime/green per status (Solid now `bg-lime-400`); the dialog's Solid chip renders selected with a lime background and Known green-500, all five chips resolve to five distinct colors with Ignore gray; mobile Settings stacks (Appearance above Languages) with no overflow on Settings or Review. Screenshots: `/tmp/verify-settings-desktop.png`, `/tmp/verify-review-desktop.png`, `/tmp/verify-dialog-solid.png`, `/tmp/verify-settings-mobile.png`, `/tmp/verify-review-mobile.png`. Harness notes for the next CDP session: `vite preview` dies when the tool call returns — serve + run the harness in ONE shell command; bind preview with `--host 0.0.0.0` or Chrome on 127.0.0.1 can't reach it; IndexedDB is denied on `about:blank` (guard the seed script with a protocol check); CDP `Runtime.evaluate` responses nest as `result.result.value`; use a monotonic id counter, not random ids, for CDP message correlation. Also removed a leftover `scripts/tmp-emulator-deckstats.mjs` (a prior session's temp harness that the cleanup policy says shouldn't be committed). Not rebuilt (policy: only on request).

### 15.08 / Aug 15, 2026 — Two more items logged: status colors in the reader + Review/Settings page width consistency (documentation-only)

**User: "I need you to write the things that I write you next in the handoff. So we do it next"** — two new items logged (no code touched):

1. **Reader status colors don't match the colors users are used to** — in the word view while reading, choosing a status colors the word, but the palette reads wrong: the user's expected convention is **Familiar = orange, Learning = yellow, Solid = greenish yellow, Known = green** (Ignore stays muted). Current state (grounded): the DIALOG's selected-chip palette (`STATUS_SELECTED` in `src/components/WordAnnotationDialog.tsx`) is Familiar = neutral `bg-muted` gray / Learning = orange `#E36F1C` / Solid = yellow-400 / Known = green-500, while the READER word colors + badges + quick-menu dots + stats pie (`statusColorsReading` / `statusColors` / `statusDotColors` / `statusChartColors` in `src/lib/status.ts`) use a DIFFERENT ladder: Familiar = `#E36F1C` orange / Learning = yellow-400 / Solid = olive `#808000` / Known = pale green. So the dialog and the reader disagree, and neither matches the user's stated convention exactly — the fix is to pick ONE ladder (per the user: Familiar orange / Learning yellow / Solid greenish-yellow / Known green) and apply it consistently across ALL surfaces (dialog chips, reader words, badges, quick-status dots, stats chart).
2. **Inconsistent page widths — Review and Settings feel mid-centered/empty vs. the full-width pages** — Home/Library/Vocabulary/Stats all use `max-w-7xl mx-auto` (near full width), but ReviewView (`src/views/ReviewView.tsx`) is `max-w-4xl mx-auto` (deck screen; the session/empty screens are `max-w-2xl`) and SettingsView (`src/views/SettingsView.tsx`) is `max-w-[820px] mx-auto` — both sit mid-screen with lots of side empty space. Redesign the two to match the full-width convention (or otherwise justify/differ the layout) while keeping the review card + settings sections looking right at wide widths.

Both logged as §13 items #10/#11. No code changed — nothing to validate.

### 15.08 / Aug 15, 2026 — Status-disappearing bug verified NOT reproducible (§13 #9)

**User: "All of them. One by one. Update the handoff after each one you do"** — seventh and final item. Unlike the other six, #9 turned out to be **not reproducible with the current code**: the reported symptom (a previously chosen Learning Status renders unselected — falls back to `new` — when reopening the annotation dialog via Vocabulary row Edit or by tapping an annotated word) does NOT occur in the current source. No code changed.

What was verified (temp headless-Chrome CDP harnesses, removed after use; each seeded the app state and drove the real UI against `vite preview`):

1. Vocabulary row `...` → Edit on a seeded `known` word → dialog opens with **Known pressed** (and the translation restored).
2. Reader tap on an annotated word (seeded `learning-3`) → dialog opens with **Solid pressed**.
3. Same-word reopen in the reader (tap → Cancel → tap again) → status still pressed.
4. Fresh annotate: tap unannotated word → type translation → pick Learning → save → reopen via reader tap → **Learning pressed**.
5. Same fresh annotation reopened via Vocabulary row Edit → **Learning pressed**.
6. Quick-status long-press menu (saves ONLY `{status}` — the handoff's top suspect) → dialog reopen → **that status pressed** (translation empty is fine, status restored).
7. Chapter reader (seeded `data-word` text): tap annotated word → **Solid pressed**; same word via Vocabulary Edit → **Solid pressed**.
8. Persistence round-trip: annotate with status → save → `Page.reload` → reopen via reader AND Vocabulary → **status survives the reload** (localStorage/IndexedDB boot path).
9. Mobile viewport (390×844, bottom-sheet dialog): reopen shows the status pressed; Esc cancels without saving; Enter saves + closes (the §13 constraints).
10. Computed-style check: a restored chip is VISUALLY distinct from unselected (e.g. Familiar = `bg-muted` fill + `text-foreground` vs unselected transparent + `text-muted-foreground`), so the restore is not just an `aria-pressed` flag.

Each suspect from §13 was cleared: the quick-status `{status}`-only save goes through `applySaveWord` which keeps `status: annotation.status || existing?.status || 'new'` (and family propagation doesn't touch it); the readers' `onSave` merges `sourceTextId` but passes the dialog's full annotation including `status`; the dialog's populate `useEffect` re-runs on `[open, word, language]` change and reads the LIVE `vocabulary` prop, so there is no stale-`editing` window on reopen (the component stays mounted, but `open` toggling re-triggers the effect).

Why the user saw it: the Aug 14 APK/DMG predate the annotation-dialog redesign, and that redesign's own verification (125/125 CDP, "status/translation/tags restore on reopen" included) already fixed restore-on-reopen — so the bug was resolved before this report landed. Recommendation recorded in §13: if it ever resurfaces, capture the exact build + the word's stored JSON (key casing / `status` field) before assuming the model changed. Validated: `npx tsc --noEmit` clean (strict), all 10 `npm test` suites pass. Not rebuilt (policy: only on request).

### 15.08 / Aug 15, 2026 — Family-of-words system DONE (§13 #8): hide-parent-words switch + family-wide status propagation

**User: "All of them. One by one. Update the handoff after each one you do"** — sixth item completed. Two design questions were settled WITH the user (the handoff recorded them as open): the switch **hides parent/lemma rows** (the lemma stays in storage providing the family translation but is not listed/reviewed separately), and status changes propagate **both directions, family-wide** (SRS due dates stay per-entry).

- **`src/types.ts` + `src/context/AppContext.tsx`** — new `AppSettings.hideParentWords: boolean` (default false, persisted through the existing settings path).
- **`src/lib/vocab.ts`** —
  - `parentWordKeys(vocabulary)` + `isParentWord(...)`: the lemma keys (entries referenced as someone's `parentWord`) that the switch hides.
  - `propagateFamilyStatus`: called at the end of `applySaveWord` when the save explicitly sets a `status` — it syncs that status to the WHOLE family: the saved word, its lemma (walking up the parent chain), and every inflected form (walking down entries whose `parentWord` resolves to a member). Only `status` (and `updatedAt`) changes — SRS schedule fields (`repetitions`/`interval`/`easeFactor`/`dueAt`/`lastReviewedAt`) stay per-entry. Status-only quick saves and review saves now ripple across the family; SRS-only saves (no `status` field) don't.
- **`src/views/VocabularyView.tsx`** — new **Hide Parent Words** switch next to Show Ignored; the row list, sort source, and the summary strip (Total/Learning/Known/Ignored) all exclude lemma entries when on.
- **`src/views/ReviewView.tsx`** — new **Hide Parent Words** switch in Session Settings (below Only due cards); the review deck AND Deck Stats "Due Now" exclude lemma entries when on.
- **`src/App.tsx`** (`useDueCount`) + **`src/lib/home.ts`** (`deriveHomeData` now takes `hideParentWords`) + **`src/views/HomeView.tsx`** — the sidebar/mobile due badge and Home's due count use the same definition as the deck, so all due surfaces stay consistent when the switch is on.
- **`scripts/test-vocab.mjs`** — new assertions: child save propagates UP to the lemma, lemma save propagates DOWN to every form, sibling changes sync the whole family, SRS fields stay per-entry, SRS-only saves don't ripple, and `parentWordKeys` returns exactly the lemma keys. Updated the stale "quick-status saves leave parents untouched" comment (the id/link assertions still hold — only status now propagates).

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass (updated vocab assertions included), plus a temp headless-Chrome CDP harness (removed after use) — **10/10** with a seeded family (erklären lemma + erklärt/erkläre forms + standalone laufen): Vocabulary shows 4 rows + Total 4 by default; toggling Hide Parent Words drops the list to 3 rows and the summary to Total 3 (lemma hidden, forms stay); editing erklärt → Known via the row menu propagates to the lemma AND the sibling (all three show Known); Review shows the Hide Parent Words switch, Due Now counts all 4 by default, and drops to 3 after toggling (lemma excluded). Harness notes: the sidebar Review nav's textContent is "Review4" (badge), so nav probes must match startsWith, not exact; base-ui switches are `[data-slot="switch"]` buttons with no `role="switch"`; a never-reviewed word (no dueAt) counts as due — the seed's standalone `laufen` made the expected counts 4/3, not 3/2. Not rebuilt (policy: only on request).

### 15.08 / Aug 15, 2026 — Desktop burger to collapse the sidebar to an icons-only rail DONE (§13 #6)

**User: "All of them. One by one. Update the handoff after each one you do"** — fifth item completed. Chose the handoff's "icons-only rail" option (vs fully hidden) so navigation stays reachable and the reader's Back-to-Home flow keeps working.

- **`src/types.ts`** — `AppSettings.sidebarCollapsed: boolean` (default false).
- **`src/context/AppContext.tsx`** — `defaultSettings.sidebarCollapsed: false`. Persists through the existing `updateSettings` path (debounced storage) — no new persistence code.
- **`src/App.tsx`** —
  - The header burger (previously `md:hidden`, mobile-only) now shows at **all** widths: on mobile it opens the off-canvas sidebar as before; on desktop (`matchMedia '(min-width: 768px)'`) it toggles `settings.sidebarCollapsed` via `updateSettings`. `aria-label` flips Collapse/Expand sidebar.
  - The sidebar `<aside>` adds `md:w-16` when collapsed (mobile keeps `w-64` — the off-canvas drawer is always full-width). Collapsed state: the logo row centers the icon and hides the "Briklet" title (`md:hidden`), nav labels hide (`md:hidden` on the label span, buttons center their icons, `md:px-1` nav padding), and the version footer hides — all only at `md+` so the mobile drawer is never affected.
  - **`DueBadge` gets a `collapsed` prop**: in the rail the nav button is icon-centered with no label, so the badge moves from `ml-auto` to the button's top-right corner (`absolute -top-1 -right-1`; buttons are now `relative`) — the due count stays visible in the collapsed state per the handoff requirement.

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass, plus two temp headless-Chrome CDP harnesses (removed after use) — **10/10 + 4/4**: expanded w-64 with labels visible by default; burger collapses to w-64→w-16 rail with labels hidden (only visible spans = the badge); collapsed state **persists across reload**; burger expands back; mobile burger still opens the full w-64 off-canvas drawer with the backdrop; with a seeded due word, the **due badge renders inside the collapsed rail** (text=1) and the rail's Review icon still navigates to the Review page. Harness notes: nav labels are hidden by CSS (`md:hidden`), so probes must check `offsetWidth`, not `textContent`; the badge span is itself a visible short-text span, so label probes must exclude numeric-only spans. Not rebuilt (policy: only on request).

### 15.08 / Aug 15, 2026 — Vocabulary filter row overlap fixed (§13 #5)

**User: "All of them. One by one. Update the handoff after each one you do"** — fourth item completed.

- **`src/views/VocabularyView.tsx`** — two changes to the filters + actions row (`<div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">`):
  1. **`md:flex-wrap` on the outer row** — at narrow desktop widths the action buttons (Add Word / Phrase, Export) now wrap to their own row below the filters instead of colliding with the selects.
  2. **The filters group is now content-sized + `md:shrink-0`** (was `md:flex-1 md:min-w-0`). Root cause found during verification: `md:flex-1` expands to the `flex: 1 1 0%` shorthand, whose `flex-shrink: 1` overrode the `md:shrink-0` I initially added (Tailwind shorthand-vs-longhand CSS order), so the group still collapsed to ~86px at 820px while its children (search + selects) overflowed into the buttons. Dropping `flex-1` (unnecessary — `justify-between` already seats the actions right) leaves the group content-sized and non-shrinking, so the outer `flex-wrap` wraps the actions to line 2 and the group wraps internally.
  3. **Select triggers: `w-full md:w-[150px]` → `w-full md:w-auto md:min-w-[150px]`** — on desktop they're content-sized with a 150px floor, so "All Languages" no longer overflows its fixed-width button (on mobile they still fill their flex halves).

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass, plus a temp headless-Chrome CDP harness (removed after use) — **27/27** at 1440, 1024, 900, 820, 768, 700, 640, 390, 320: no button×select overlap, "All Languages" fits its trigger (scrollWidth ≤ clientWidth), no horizontal page overflow — at every width. Harness notes: the sidebar is `w-64`, so the filter row has only ~516px at 820 (the geometry probe must account for it); the earlier "filter row present" failures were the build/serve race in the combined command — build and serve must be separate tool calls. Not rebuilt (policy: only on request).

### 15.08 / Aug 15, 2026 — Dictionary / close × overlap in the word-card header fixed (§13 #4)

**User: "All of them. One by one. Update the handoff after each one you do"** — third item completed.

- **`src/components/WordAnnotationDialog.tsx`** — the header previously placed the Dictionary button in the flow at the top-right (`sm:justify-between` on the header row), exactly where `DialogContent`'s absolute close × lives (`top-2 right-2`) — the collision the handoff described at tablet/narrow widths. Per the redesign spec's allowance ("The Dictionary button may sit below the metadata if necessary"), the Dictionary button now sits **below the metadata row**: left-aligned under the word on desktop (`sm:self-start`), right-aligned on the mobile sheet (`self-end`) — the header row no longer uses `justify-between`, so the top-right corner belongs to the close × alone. Everything else in the header is unchanged (word, `Language · from current text` subtitle, spacing).

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass, plus a temp headless-Chrome CDP harness (removed after use) — **12/12** at 1440×900, 1024×900, 768×900, 412×900, 390×900, 320×900: dialog open in the reader, Dictionary and close × bounding boxes have **0px² overlap at every width**, and the Dictionary sits below the title row (t > 60) at every width. Harness note: the first run's "dialog didn't open" failures were a build/serve race in the combined command (server up before the rebuild finished) — rerunning with the built app up front passed clean. Not rebuilt (policy: only on request).

### 15.08 / Aug 15, 2026 — Mobile swipe left→right opens the sidebar DONE (§13 #2)

**User: "All of them. One by one. Update the handoff after each one you do"** — second item completed. Chose the handoff's suggested "left screen edge only" gesture zone so it never fights the reader's page-turn swipes:

- **`src/App.tsx`** — capture-phase pointer handlers on the shell root (`onPointerDownCapture`/`onPointerMoveCapture`/`onPointerUpCapture`/`onPointerCancelCapture` + `onClickCapture`): a rightward touch drag starting within the left **32px** of the screen, on a mobile viewport (`matchMedia '(min-width: 768px)'` false) with the sidebar closed, claims the gesture once it exceeds 10px rightward and is more horizontal than vertical, then opens the sidebar once it reaches 48px. Claiming stops propagation so the reader underneath never sees the moves/up (no page turn, no quick-status menu); plain taps and vertical scrolls never arm it and pass straight through; page-turn swipes starting outside the 32px edge zone are untouched. Two supporting details: (1) `dispatchReaderCancel` — the readers cancel their 450ms long-press quick-status timer from their own pointermove, which the shell swallows, so once a swipe is claimed the shell dispatches a synthetic `pointercancel` at the gesture start (bubbling to the reader's `onPointerCancel`) telling it to drop that timer; (2) `swallowNextClickRef` — a successful release lands on the backdrop overlay and would close the drawer it just opened, so the click that follows a claimed-and-opened swipe is swallowed in `onClickCapture`; it is only armed on OPEN (aborted swipes never set it) and cleared by the next pointerdown, so a later tap (e.g. the backdrop closing the sidebar, or any nav) works normally.

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass, plus a temp headless-Chrome CDP harness (removed after use) — **11/11** at 390×844: sidebar closed initially (`translate: -100%`), rightward edge swipe opens it (overlay + `translate: 0px`), realistic backdrop tap closes it, mid-screen swipe does NOT open, vertical edge swipe does NOT open, short (<48px) edge swipe does NOT open, reader reachable, tap on a reader word still opens the annotation dialog, edge swipe inside the reader opens the sidebar, mid-screen swipe inside the reader does NOT. Harness notes: CDP `Input.dispatchTouchEvent` never delivers full gesture sequences here (only the first move arrives) and `dispatchMouseEvent` reports `pointerType: 'mouse'` regardless of the touch override, so the harness dispatched synthetic `PointerEvent`s in-page (the app doesn't check `isTrusted`) — this exercises the exact React handlers a real touch would; also the backdrop-tap must land right of the `w-64` sidebar (the sidebar sits above the backdrop, z-50 vs z-40). Not rebuilt (policy: only on request).

### 15.08 / Aug 15, 2026 — Save validation DONE: no empty translation, status mandatory (§13 #1)

**User: "All of them. One by one. Update the handoff after each one you do"** (referring to §13 items #1/#2/#4/#5/#6/#8/#9). First item completed:

- **`src/components/WordAnnotationDialog.tsx`** — the Save button (`Save Annotation`) is now **disabled until the translation is non-empty AND a learning status is chosen** (chose the handoff's "clearest" option: disable Save rather than inline errors, since the primary flow is Translation → Status → Save). Added `canSave = editing.translation.trim().length > 0 && editing.status !== 'new'`; the submit button gets `disabled={!canSave}` (existing button styles gray it out via `disabled:opacity-50`), and `handleSave` guards `if (!word || !canSave) return` so **Enter = Save cannot bypass validation** (the deterministic Enter handler and the form submit both route through `handleSave`). The quick-status long-press menu is deliberately unaffected (it only ever sets a status on a real word). `new` stays the default until a real category is picked — no field errors/focus logic added (kept minimal per the handoff).

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass, plus a temp headless-Chrome CDP harness (removed after use; used the built app via `vite preview` — had to serve + run the harness in one shell command since the preview process dies when the tool call returns, and headless Chrome needed the server on `127.0.0.1`) — **9/9**: dialog opens with Save disabled (empty translation, no status, 5 chips); typing a translation alone keeps it disabled; picking Familiar enables it; Save closes the dialog; reopening the same word restores translation + status (Familiar pressed). Harness note: the chip click and the Save-button state read must be separate CDP evals with a delay — React re-renders after the synchronous click block returns. Not rebuilt (policy: only on request).

### 15.08 / Aug 15, 2026 — Two more handoff items logged: family-of-words system + status-disappearing bug (documentation-only)

**User: "also add to the handoff: 1. We need to work with family of words system … erklart and erklaren are different words … changing the status of one doesn't really affect the status of the other … we should have a switch which includes / excludes parent words in vocabulary tab and in the review session. ADD TO THE HAND OFF NO FIXING RIGHT NOW." + "Add this bug fix to the handoff as well: 1. Right now when I open the edit tab for word or when i tap on the annotated word in the text, what the status that I chose previously dissapears." + "bro i need you to write it down to the handoff. don't work on it now."** No code changed. Added as §13 items #8 and #9 in the "🎯 Next steps (agreed Aug 15, 2026)" block:

- **#8 Family-of-words system** — grounded in what already exists (`src/lib/vocab.ts` `applySaveWord` already auto-creates/resolves the parent lemma and inherits the child's status + translation; `resolveTranslation` shows the parent's translation for inflected forms) vs. what's missing (a user-facing include/exclude-parent-words switch in the Vocabulary tab AND the review session; status changes on one form don't affect the family; parent and child can both appear in review). Design questions recorded: what the switch controls (visibility vs. review inclusion), status propagation direction, and where the switch lives — keep the `parentWord` data model.
- **#9 Bug — chosen status disappears on reopening the annotation dialog** — reproduces via Vocabulary row `...` → Edit or tapping an annotated word in either reader: the previously saved status renders as unselected (falls back to `new`). Documented what *should* restore it (`WordAnnotationDialog`'s populate effect reads `existing?.status || 'new'`; `applySaveWord` preserves `annotation.status || existing?.status`), so the fix is a reproduction + finding where the status is actually dropped — NOT a model change. Constraint recorded: must not regress Enter = Save / Esc = cancel or the redesigned layout.

Validated: no code touched — nothing to run; the §13 additions were checked to parse and cross-reference correctly.

### 15.08 / Aug 15, 2026 — Full project architecture written down: `docs/ARCHITECTURE.md`

**User: "Tell me about architecture of our application in an md file. Write all down in details."** Created **`docs/ARCHITECTURE.md`** — the detailed system scheme (also marks §13 next-step #3 DONE):

- High-level mermaid diagram + the core layering rule (pure logic in `src/lib/`, views/components consume `AppContext`, only the persistence facade knows the backend).
- Tech stack, full repository layout, and the data model (`AppState`, entities, the `${word}_${lang}` vocabulary key convention).
- `AppContext` state management (boot from localStorage mirror → hydrate IndexedDB; all mutations return new state; debounced 500 ms persist + pagehide flush).
- The storage facade's two backends: IndexedDB + localStorage mirror (browser/PWA/Android) vs the pywebview JSON-file store with atomic writes and adopt-or-migrate folder switching (macOS).
- The App shell (view routing via `useState` switch, sidebar + due badge, off-canvas mobile sidebar, command palette, toasts, error boundary, daily backup, reader return tracking) and all seven views.
- The reader pipeline (token reader: memoized token stream, hover tooltips, long-press, drag-to-phrase, search; chapter reader: DOMPurify → word-wrap → imperative DOM effects, paged/scrolled) and reading progress (ignored words count as covered).
- The annotation pipeline (word card → `saveWord` → `applySaveWord` → every surface re-derives) and every `src/lib/` module with its consumers.
- Platform shells (Android/Capacitor, macOS/pywebview `Api` bridge + `briklet_store.py`), build & packaging, testing & QA (10 suites + CDP-harness practice + harness gotchas), conventions, and extension points.

`README.md` now links to it under Project conventions. No application code changed (documentation only).

### 15.08 / Aug 15, 2026 — Progress bar now counts ignored words as covered (web; shared source)

**User: "progress bar fix -- ignored words should affect the progress bar as they were annotated because ignored words are basically to known to be included or names or smth, so it's not new words basically"** + "Add it to the handoff future fixes as well."

- **`src/lib/progress.ts`** — `calculateTextProgress` (the ONE shared progress function: Library cards, Home continue-reading, Home progress) previously excluded `ignore` from the covered-word count (both the phrase set and the per-word check). Now any annotation counts as covered, **ignored included** — marking a word ignored is a deliberate annotation (already-known word, a name, not worth learning), so it is not a "new" word and should not hold the reading-progress bar back. A text whose only annotations are ignored words now reads as 100% ("nothing is new"). Docstring updated.
- **`scripts/test-home.mjs`** — the old assertion pinned the exclusion (`und` ignored → 67%); now asserts 100% with the ignored word counted, plus a new case: an ignored-only text → 100%.
- **Deliberately unchanged:** review **due counts** (sidebar/mobile due badges, Deck Stats "Due Now", review deck) still exclude `ignore` — ignored words shouldn't come back for review; only the reading-progress bar changed. Stats distribution also still excludes ignored (separate, user-approved behavior).

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass (the updated progress assertions included). Note for verification harnesses: ignored-only texts now report 100% progress, so `deriveHomeData`'s `< 100` "unfinished" filter treats them as completed.

### 15.08 / Aug 15, 2026 — New next steps logged in §13 (documentation-only; later expanded to nine items — see the family-of-words + status-disappearing-bug entry below)

**User: "Add to the handoff as future features or bug fixes" + "also add to the handoff that we should have burger to shrink the left side menu."** No code changed. Added a dated **§13 "🎯 Next steps (agreed Aug 15, 2026)"** block with the user's six items in their order, each grounded to the current code:

1. **Save validation** — the annotation dialog saves empty translations and the default `new` status; make an empty word/translation unsavable and a chosen status mandatory (options: disable Save until valid, or inline errors + focus). Notes the ambiguity ("empty word" = empty translation, since the word itself always comes from a text click) and that the long-press quick-status menu is unaffected.
2. **Mobile swipe left→right opens the sidebar** — today only the hamburger opens it; gesture must live in the App shell and not fight the reader's page-turn swipes.
3. **~~Architecture scheme/diagram~~ — DONE Aug 15** — new `docs/ARCHITECTURE.md` (16 sections: layered mermaid diagram, data flow, state model, storage backends, reader/annotation pipelines, platform shells, packaging, testing, extension points), linked from the README.
4. **Bug: Dictionary + close overlap** in the redesigned word-card header (close is absolute top-right, Dictionary sits in the flow — verify at wrapping/narrow widths; the redesign spec already permits moving Dictionary below the metadata).
5. **Bug: Vocabulary filter row** — "Add Word / Phrase" crowds the Language/Status selects at intermediate widths, and "All Languages" overflows its fixed 150px button.
6. **Desktop burger to shrink/collapse the left sidebar** — today the sidebar is always expanded on desktop (`w-64`, `md:relative`); add a burger toggle for an icons-only rail or hidden state, keep the due badge reachable, and persist the preference. Distinct from the mobile swipe item (#2).

Validated: no code touched — nothing to run; the §13 additions were checked to parse and cross-reference correctly. (Logged per the handoff rule that every change set — including documentation-only ones — goes in §0.)

### 15.08 / Aug 15, 2026 — Word annotation dialog redesigned: Word → Translation → Status → Save (desktop modal + mobile bottom sheet)

**User: "Redesign the Briklet vocabulary annotation / word editing modal for both desktop/web and mobile"** (full spec: Translation + Learning Status primary, optional metadata under a collapsible **More details**, dedicated mobile sheet layout, Enter = Save, Esc = cancel "as it was before"). The vocabulary model, saving logic, dictionary behavior, status logic, parent-word relationships, tags storage, and image-URL policy are all unchanged.

- **`src/components/WordAnnotationDialog.tsx`** — full rewrite around the primary workflow:
  - **Header:** word prominent (2xl semibold), subtitle `Language · from current text` — the context label is only shown when truthful (new `contextLabel` + `sourceTextId` props; readers pass both, so it shows for a fresh word or one already sourced from this text, and hides otherwise; VocabularyView passes neither → language only). Small pill Dictionary button (opens the existing template URL) + the built-in close ×. Mobile stacks the Dictionary below the metadata (`flex-col` → `sm:flex-row`) so nothing crowds.
  - **Translation:** first + visually strongest field (h-12 rounded-xl shadow-sm, autofocused), placeholder `Enter translation...`, existing data preserved.
  - **Learning Status:** single-choice segmented chip control with icons (Familiar=Circle neutral / Learning=CircleDot Briklet orange / Solid=Star amber / Known=CheckCircle2 green / Ignore=EyeOff muted per spec), `aria-pressed`, ≥44px chips — `grid-cols-6` with 2/2/2+3/3 spans on mobile (3+2 layout) and `sm:grid-cols-5` on desktop. 'new' stays the default, never offered.
  - **More details (collapsible):** collapsed by default for a new word; auto-opens when editing an existing annotation that has any advanced data (so nothing hides silently). Definition = multiline textarea (no "(Optional)" labels). Parent word + Image URL share a 2-col row on desktop, stack on mobile (helper text `Link this word to its original form (e.g. "hatte" → "haben")` + existing datalist autocomplete + linked/new note kept; live image preview kept). Tags become chips: Enter or comma adds, X removes, Backspace-on-empty removes the last, comma-pasted text still splits — storage stays `string[]`.
  - **Footer:** sticky (the popup is `flex flex-col overflow-hidden` with an internal scroll area, so the footer never scrolls away), Cancel secondary + orange **Save Annotation** with check icon; on mobile Save gets most of the width (`flex-[1.8]`), `pb-[max(0.75rem,env(safe-area-inset-bottom))]`.
  - **Layout:** desktop = centered modal `sm:max-w-[900px]` (collapsed state fits a laptop viewport); mobile = bottom sheet (`top-auto bottom-0 left-0 right-0 max-h-[92dvh] rounded-t-2xl rounded-b-none` restored to a centered modal at `sm:`) via twMerge-safe overrides on the shared DialogContent — same data/logic/fields, deliberate per-platform presentation.
  - **Keyboard:** Enter = Save handled deterministically on the form's `onKeyDown` (text inputs except tags; the spec/user explicitly require it and implicit form submission turned out unreliable — CDP/headless never fired it, so it's explicit); tags input keeps Enter = add tag, textarea keeps Enter = newline; **Esc = cancel** unchanged (base-ui Dialog default — closes without saving).
- **`src/views/ReadingView.tsx` + `src/components/ChapterReader.tsx`** — pass `contextLabel="from current text"` + `sourceTextId={text.id}`. `src/views/VocabularyView.tsx` unchanged (no context → language-only subtitle).
- **Bug found + fixed during verification:** the desktop 2-col Parent/Image grid stretched the shorter cell (`align-content: stretch` redistributed the extra height from the taller parent cell's helper text, inflating the image cell's label/input rows ~12px and misaligning the inputs) — `items-start` on that grid fixes it.

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass, plus a temp headless-Chrome CDP harness (removed after use) — **125/125** at 1440×900, 1280×720, 1024×768, 412×915, 390×844, 320×568: header (word + `English · from current text` + Dictionary), translation present + autofocused, 5 status chips ≥44px (one row on desktop, 3+2 on mobile), More details collapsed for new words, desktop modal ≥700px and centered, mobile sheet full-width + bottom-anchored + rounded top, sticky footer visible with ≥44px buttons (Save wider on mobile), no horizontal overflow; interactions: Learning chip selects (orange), **Enter saves + closes**, reopen restores translation+status, More details expands (Definition present, Parent+Image side-by-side), tags added by Enter/comma, chip X removes, save-with-advanced-data → reopen auto-expands More details with chips restored, **Esc cancels without saving** (value unchanged), Dictionary opens merriam-webster. Screenshots: `/tmp/annotate-{desktop,mobile}.png`. Harness notes: opened the dialog via the reader word-span click (the Library card's first button is its overflow menu, not Start Reading — target `button` containing "Reading"); placeholders are not in `innerText` (probe element existence instead); headless Chrome could not reach the vite preview server bound to `127.0.0.1` in this session (proxy/IPv4-IPv6 flakiness — used the user's live dev server on :3000 instead); Enter-key implicit form submission never fires under CDP (handled explicitly in the component, which is what the user asked for anyway). The temp e2e driver was removed after use per CLEANUP policy. Not rebuilt (policy: only on request).

### 15.08 / Aug 15, 2026 — User guide added to the Home page (collapsible for everyone + expanded on first run)

**User: "let's add a user guide to the main page"** — clarified with the user: the guide appears BOTH as a compact collapsible card at the bottom of Home for everyone AND expanded as part of the first-run onboarding empty state, covering the core loop + a features tour (not data/export details).

- **`src/components/UserGuide.tsx`** (new) — one shared component, pure content, no app state: a collapsible card with a Sparkles icon header ("How to use Briklet", `aria-expanded`, chevron rotate, `min-h-[44px]` touch target, AnimatePresence height animation matching ReviewView's "How review works" pattern). Expanded content:
  - **Getting started** — the 4-step core loop (Upload *Add something to read* → BookOpen *Read* → MousePointerClick *Annotate words* → Brain *Review*) as small `bg-muted/30` cards with numbered titles, grid 1/2/4 cols.
  - **Features** — 6 items (Tap to translate, Learning statuses Familiar→Learning→Solid→Known, In-text search, Vocabulary, Spaced repetition SM-2, Statistics) as icon-chip rows, grid 1/2/3 cols.
- **`src/views/HomeView.tsx`** — `<UserGuide />` (collapsed) at the bottom of the returning-user Home; `<UserGuide defaultOpen />` in the first-run empty state below Import a Book / Add a Text (both flows unchanged).

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass, plus a temp headless-Chrome CDP harness (removed after use) — **48/48**: seeded Home (30) — guide header present, collapsed by default (no content in innerText), header button 60px (desktop) / 56px (mobile) tall, click expands (all 4 step titles + all 6 feature titles visible), no horizontal overflow expanded, click collapses again; empty state (18) — guide present AND expanded by default, all 4 steps + 6 features visible, Import a Book / Add a Text CTAs intact, no horizontal overflow; at both 1440×900 and 390×844. Screenshots: `/tmp/userguide-{desktop,mobile,empty-desktop,empty-mobile}.png`. Harness note: the section headings use CSS `uppercase` (like the app-bar breadcrumb), so probes must compare innerText case-insensitively. The temp e2e driver was removed after use per CLEANUP policy. Not rebuilt (policy: only on request).

### 15.08 / Aug 15, 2026 — "New" status removed as a separate category (it's just the not-yet-seen default)

**User: "I want you to get rid of the 'New' category as a separate category. It should just be a word that the user HASN'T seen and it already has a default color and it shouldn't be a separate category."** `new` remains the internal default status (words never reviewed stay `new` with their neutral gray default color — `statusColors`/`statusDotColors`/`statusColorsReading`/`statusChartColors` for `new` are unchanged, and review still promotes `new` → Familiar on the first correct answer), but it is no longer surfaced as a labeled, selectable, or countable category:

- **`src/views/VocabularyView.tsx`** — removed the `New` option from the Status filter, removed the `New` count from the desktop summary strip and the mobile summary row (`fresh` dropped from the summary memo), and replaced the status badge with a new `StatusBadge` helper: `new`-status words render as a plain neutral gray dot (`h-2 w-2 rounded-full bg-gray-400 dark:bg-gray-500`), real categories keep their colored pill. Applied in both the desktop table and the mobile list.
- **`src/views/ReviewView.tsx`** — removed the `New` option from the Learning Status filter.
- **`src/components/WordAnnotationDialog.tsx`** — the Learning Status picker now maps `statusOrder.filter(s => s !== 'new')`; `new` stays the default for a fresh annotation (no button highlighted until the user assigns a real category).
- **`src/views/ReadingView.tsx` + `src/components/ChapterReader.tsx`** — the long-press quick-status menu no longer offers `new` (it's the default state, not assignable), and the hover tooltip hides its status badge for `new` words.
- **`src/views/StatsView.tsx`** — the Vocabulary Distribution pie dropped the `New` slice (like ignored words, not-yet-seen words stay out of the distribution until they get a real status); the donut center now shows the **Categorized** total (Known + Learning) instead of "Total Words".
- `src/lib/status.ts` unchanged — `statusLabels['new']` remains (required by the `Record<LearningStatus, string>` type; no longer rendered anywhere).

Validated: `npx tsc --noEmit` clean (strict), `npm run build` OK, all 10 `npm test` suites pass, plus a temp headless-Chrome CDP harness (removed after use) that seeded a 4-word vocabulary (new/learning-1/known/ignore) via document-start localStorage+IDB injection and asserted **25/25** at 1440×900 and 390×844: no "New" text anywhere on the Vocabulary page; summary `Total 4 · Learning 1 · Known 1 · Ignored 1`; status filters (Vocabulary + Review) list only Familiar/Learning/Solid/Known(/Ignore); `verstehen` (new) shows the gray dot with no badge text, `machen` → Familiar, `haben` → Known; the annotation dialog for the new word offers exactly Familiar/Learning/Solid/Known/Ignore; Stats legend = Known + Learning with "Categorized" center; mobile mirrors desktop. Note for future sessions: seeding IndexedDB from the console then reloading does NOT survive the app's `pagehide`/`beforeunload` flush (it writes the in-memory state over your seed) — seed via `Page.addScriptToEvaluateOnNewDocument` instead so the app itself boots with the data.

### 14.08 / Aug 14, 2026 — Shareable single-file web build (`briklet-web.zip` for tinyhost)

**User: "gimme compressed file for tinyhost so i can show it to my friends. include only the stuff that i need."** — user chose the web app only (not APK/DMG). Key discovery: **the normal `dist/` build cannot be opened from disk** — `index.html` uses absolute `/assets/...` paths, and Chrome blocks external ES-module scripts on `file://` (CORS, origin `null`) → blank page. A raw dist zip is therefore useless for friends who just unzip and double-click.

Solution (no repo changes — one-off script in `/tmp`): post-process `dist/` into a **single self-contained `Briklet.html`** (~1.5 MB) — the JS is inlined as an *inline* module (exempt from the file:// CORS block since nothing is fetched), the CSS is inlined, and the three Geist woff2 fonts + favicon + apple-touch-icon are inlined as base64 `data:` URIs; the manifest link is dropped. Verified in headless Chrome from `file://`: boots to Home, fonts load (`document.fonts.check('16px Geist')` → true), **zero exceptions** (the PWA registration's dynamic workbox import 404s silently and is caught — harmless). Zipped as **`briklet-web.zip`** (534 KB, deflated 66%) at the project root with a one-line `README.txt`; re-verified after a fresh unzip round-trip. Friends: unzip → open `Briklet.html` in any browser, works offline and on phones; fresh per-browser local data, starts with the pre-installed sample texts. Trade-offs: no PWA/service worker/manifest in single-file mode (expected for a demo file).

### 14.08 / Aug 14, 2026 — Home page visually verified on the Android emulator (new APK deployed)

**User: "Install the new APK on the emulator and visually check the Home page there."** The emulator daemon (`com.briklet.emulator`) was still up; `emulator-5554` flashed `offline` once (known Gradle-CPU gotcha — recovered, `boot_completed=1` on the first poll). Installed with `adb install -r briklet-debug.apk` → launched → `mFocusedApp=com.briklet.app/.MainActivity`. Verified via the WebView's CDP endpoint (`adb forward tcp:9223 localabstract:webview_devtools_remote_<pid>`): the loaded bundle is the new `index-BT8JrIDa.js` + `index-DsxvL6O6.css` (no stale service-worker cache).

The app had been left on Settings from the previous session (view state is NOT persisted — fresh launches default to Home), so the check clicked the sidebar Home nav item first. DOM checks at 412×839 (dpr 2.625): breadcrumb "Home", hamburger visible, in-page Home heading hidden (`hidden md:flex` — app bar names the page), greeting "Good evening" (real time), **Continue Reading** card with real data (Sample: The North Wind and the Sun · English · 5% read + CTA), **Review** "3 words due" + Start Review (matches the header due badge "3" and the sidebar "Review3"), **Recently Opened** heading + View all + horizontally scrollable carousel (recentScrollable:true), **Your progress** "5 words · 0 learning · 2 known" (real vocabulary), **zero horizontal overflow**, and the whole page fits above the fold (no vertical scroll at 839px — the compact mobile design). Interaction round-trip works: Continue Reading → reader (breadcrumb "Reading", Back button, text rendering) → Back → Home (greeting + Continue Reading back).

Screenshots: `/tmp/briklet-emulator-home.png` + `/tmp/briklet-emulator-home-bottom.png` (1082×2203 full screen). One probe note: the Continue Reading card's textContent reads "5% readxContinue Reading" — the "x" is the hidden base-ui `progress-value` span, invisible on screen (confirmed in the markup; no visual artifact).

### 14.08 / Aug 14, 2026 — Full rebuild #4: Android APK + macOS app/DMG (Home page shipped)

**User: "Rebuild the Android APK and macOS app/DMG with the new Home page."** Rebuilt all packages from the current web build, bundling the Home page work (desktop + mobile presentations, first-time-user onboarding, Continue Reading / Review Due / Recently Opened / progress sections).

- **Web:** `npm run build` → `dist/` now **`index-BT8JrIDa.js`** + **`index-DsxvL6O6.css`**.
- **Android:** `npx cap sync android` → `./gradlew assembleDebug` (JAVA_HOME → openjdk@21, BUILD SUCCESSFUL in 15 s) → root **`briklet-debug.apk`** (5.6 MB, 17:31).
- **macOS app:** PyInstaller rebuild → `macos/dist/Briklet.app` (fresh webdist embedded). Hit the known Sequoia seal issue again: `codesign --verify --deep --strict` failed with "resource fork, Finder information, or similar detritus not allowed" — the only remaining xattr was `com.apple.provenance` (the README-documented unremovable CLI-added one); removed FinderInfo + `xattr -cr` + ad-hoc re-signed, and both the bundle and the main executable verify as `Signature=adhoc`. **Launch smoke test passed:** app stays alive, and the state file (`~/Library/Application Support/Briklet/briklet_state.json`) was rewritten through the real bridge (mtime updated, pre-installed sample text present). Shell test also passes (`macos/test_shell.py` — SPA loads, bridge injected, JS→disk round-trip).
- **DMG:** staged → UDRW → browsable attach → volume icon + **7/7 AppleScript styling calls echoed success** (icon view, bounds 1024×683, icon size 128, background picture, app {210,300} + Applications {690,300}, toolbar/statusbar hidden last) → detach → UDZO → **`macos/dist/Briklet.dmg`** (13.8 MB, 17:34); `hdiutil verify` checksum **VALID** (`CRC32 $D9F1AA53`). No stale mounts this time.
- **Verified all three embed the identical bundle:** `index-BT8JrIDa.js` + `index-DsxvL6O6.css` in web `dist/assets/`, the APK's `assets/public/assets/`, and the DMG's `Briklet.app/Contents/Resources/webdist/assets/` — JS **SHA-256 byte-identical** (`9ef11d15…`) between `dist/` and the DMG; Home copy strings ("Continue where you left off" / "Recently Opened" / "Start learning through texts") confirmed inside the shipped JS.

### 14.08 / Aug 14, 2026 — Home page for web AND mobile — two deliberate responsive presentations, one shared data layer

**User: "implement this Home page for both the desktop/web version and the mobile version"** (full spec in the task message: real data only, no hardcoded samples, both platforms handle no-books/no-recent/no-due/missing-cover/missing-author/completed/zero-vocab, first-time-user onboarding state, proper breakpoints — not arbitrary CSS shrinking).

Architecture, matching the requested layering (data → shared components → desktop/mobile presentations):

- **`src/lib/progress.ts`** (new) — shared `readingProgress(text, vocabulary)` (percent read / learning / known). `LibraryView` now reuses it instead of its own copy.
- **`src/lib/home.ts`** (new) — shared `deriveHomeData(state)` → continue-reading (most recently opened **unfinished** text + progress + cover/placeholder + author + language), words due for review (`isDue`, ignored excluded), recently opened texts, vocabulary counts; plus `greeting()` (Good morning/afternoon/evening).
- **`src/views/HomeView.tsx`** (new) — single component, one data pass, two presentations: **desktop** (keeps the sidebar, centered `max-w` column, wide horizontal Continue Reading card, Review Due card, ~3-up Recently Opened grid, Your progress) vs **mobile** (single column, ~16px margins, full-width stacked Continue Reading card with cover on top, compact Review section, horizontally scrollable recent carousel, compact progress row; the in-page "Home" heading hides below md because the app bar already names the page). First-time-user empty state: greeting + "Start learning through texts" copy + **Import a Book / Add a Text** (side by side on desktop, stacked full-width on mobile) reusing the existing flows.
- **`src/App.tsx`** — Home is the default view; new sidebar nav item with active state; hamburger + mobile due badge wired to `go`; reader Back returns to Home (return-view tracking).
- **`src/views/ReviewView.tsx` / `src/views/LibraryView.tsx`** — one-shot props `autoStartKey` (Start Review jumps straight into a session, skipping deck setup) and `autoOpenAdd` / `autoPickImport` (Add a Text / Import a Book open their dialogs on arrival).
- **`src/components/LibraryCard.tsx`** — exports `Placeholder` + `formatLabel` so Home uses the exact same cover placeholder as Library cards.
- **`scripts/test-home.mjs`** (new, wired into `npm test`) — unit tests for `deriveHomeData` + `greeting` across every edge case (no texts, no recent reading, no due, missing covers/authors, completed books, zero vocabulary, ignored words excluded from due counts).

Layout bug found & fixed during visual verification: the empty-state buttons used `flex-1 md:flex-none` inside a `flex-col` parent — `flex-basis: 0%` makes the flex algorithm ignore the `h-12` height on mobile, collapsing the buttons to 26px (below the 44px touch target). Now `w-full md:w-auto`.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 10 `npm test` suites, and a headless-Chrome CDP check of the real built app — **seeded scenario 40/40 + empty-state 10/10** at 1440×900, 1280×720, 390×844, and 320×568: desktop shows sidebar + wide Continue Reading + Review Due + 3-up recent grid + progress; mobile hides the sidebar (off-canvas), shows hamburger + header due badge, stacked Continue Reading card, compact Review, horizontal recent carousel, compact progress row; **no horizontal overflow or clipped buttons/text anywhere; CTAs ≥44px**; interactions: View all → Library, Continue Reading → reader → Back → Home, Start Review jumps straight into a flashcard session (no setup screen), Add a Text opens the Library's New Text dialog; empty-state actions side-by-side (desktop) / stacked full-width (mobile). Screenshots: `/tmp/briklet-home-{desktop,laptop,mobile,narrow,empty-desktop,empty-mobile}.png`. The temp e2e driver was removed after use per CLEANUP policy.

### 14.08 / Aug 14, 2026 — Due-count badge now also on the mobile header (sidebar is off-canvas below md)

**User: "Show the due-count badge on the mobile header too, since the sidebar is hidden behind the hamburger there."** Follow-up to the sidebar badge: **`src/App.tsx`** — the count logic moved into a shared **`useDueCount()`** hook (vocabulary + 60s `now` tick + memo), used by the existing sidebar `DueBadge` and a new **`DueBadgeButton`**: a Review (`Brain`) icon button in the app header with the count overlaid top-right, shown **below md only** (`md:hidden`), hidden while the mobile sidebar is open (so the count never appears twice — the open sidebar carries its own badge), and **tappable → jumps to the Review page**. Desktop is unchanged: sidebar badge only. Hidden entirely at 0, same definition as before (`status !== 'ignore' && isDue`, cap `99+`).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 9 `npm test` suites, and headless-Chrome CDP checks in **both scenarios — 8/8 + 6/6** — due scenario: desktop shows only the sidebar badge (header button is `display:none` via `md:hidden`), mobile header badge shows 2, tapping it opens Review (Deck Stats "Due Now 2" matches), opening the mobile sidebar hides the header badge while the sidebar's own badge shows, closing it restores the header badge; zero scenario: no badges anywhere (desktop sidebar, mobile header, open-sidebar). Harness notes: the hamburger only OPENS the sidebar (close via the backdrop overlay); the badge is hidden by CSS on desktop, so checks must test visibility (`offsetWidth > 0`), not existence. The temp e2e driver was removed after use per CLEANUP policy.

### 14.08 / Aug 14, 2026 — Sidebar Review nav badge shows how many words are due — §13 next-step #4 DONE

**User: "Add a due-word count badge to the Review nav item in the sidebar so users see how many words are due today."** The last of the four agreed functional gaps — daily due-word visibility outside the Review page. **`src/App.tsx`**: a new **`DueBadge`** component renders inside the sidebar's Review nav button, showing the count of due words (same definition as the Review page's Deck Stats "Due Now": `status !== 'ignore' && isDue(w)` — never-reviewed words count, ignored don't). Hidden while the count is 0; caps at `99+`. It keeps its own `now` state ticked every 60s so a word whose `dueAt` passes appears while the app sits open — and it lives in its own component so that tick only re-renders the sidebar, never the whole app (the memoized token stream / chapter DOM / library cards stay untouched). Zero new persistence or lib code — `isDue` from `src/lib/srs.ts` is reused as-is.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 9 `npm test` suites, and headless-Chrome CDP checks of the real built app in **both scenarios — 3/3 + 2/2** — due scenario (past-due + never-reviewed + future + ignored seeds): badge shows **2** on the Review nav item and matches the Review page's Deck Stats "Due Now 2"; zero scenario (only future dueAt): **no badge rendered**. The temp e2e driver (run twice, `--zero` flag) was removed after use per CLEANUP policy.

### 14.08 / Aug 14, 2026 — Vocabulary table: annotations now editable from the row `...` menu — §13 next-step #1 DONE

**User: "Implement editing annotations from the Vocabulary table (row menu opens the shared annotation dialog pre-filled)."** Editing an annotation previously required opening the reader and clicking the word — the Vocabulary table showed everything but couldn't edit. All changes in **`src/views/VocabularyView.tsx`**:

- **`RowActions`** (the shared overflow menu used by the desktop table AND the mobile list) gains an **Edit** item (Pencil icon, first in the menu: Edit / Dictionary / divider / Delete) and an `onEdit` prop.
- The view holds `editingEntry: { word, language } | null`; both RowActions call sites pass `onEdit={setEditingEntry}`, and the **shared `WordAnnotationDialog`** renders at the bottom of the view, `open={!!editingEntry}`, pre-filled for that entry (the dialog already looks up `vocabulary[word_lang]`). Saving goes through the **existing `saveWord` path** — no new persistence code, and `applySaveWord` preserves the entry's `sourceTextId`/SRS fields (the edit payload doesn't touch them), so edits here (translation/definition/image/status/tags/parent) flow to the reader, review, and Anki export exactly like reader-side edits.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 9 `npm test` suites, and a headless-Chrome CDP check of the real built app **13/13** — row menu contains exactly Edit / Dictionary / Delete; Edit opens the dialog with the word + language header, translation/image/tags pre-filled, and the current status highlighted (Familiar); editing translation + status and saving updates the row (new translation + Known badge) and the imageUrl survives the save (reopening the dialog shows it); a PHRASE entry ("vor allem") opens pre-filled; the mobile list's `...` menu has Edit too. Harness notes: base-ui menu triggers are `button[data-slot="dropdown-menu-trigger"]` and the popup is `[role="menu"]` with `[role="menuitem"]` items. The temp e2e driver was removed after use per CLEANUP policy.

### 14.08 / Aug 14, 2026 — Annotation imageUrl now renders in the reader tooltips + annotation dialog preview — §13 next-step #3 DONE

**User: "Render annotation imageUrl in the reader tooltip and annotation dialog."** `WordAnnotation.imageUrl` was collected in the dialog and exported to Anki CSV but never displayed — the handoff-flagged policy question (plain user-typed URLs vs. the base64-raster-only book-HTML rule) was resolved with the user: **https/data URLs both render** (the URL is the user's own, typed for their own word; it loads in an inert `<img>` with `no-referrer` + lazy, so no script execution and no referrer leak — this does NOT relax the untrusted-book-HTML policy in `sanitize.ts`).

- **`src/lib/images.ts`** — new `isRenderableImageUrl(url)`: allows `https?://` (with content after the scheme — bare `https://` rejected) and base64-raster `data:image/(png|jpe?g|webp|gif);base64,` (same form the book allowlist accepts). Everything else — `javascript:`, `file:`/`blob:`/`chrome:` schemes, relative paths, non-image data URLs, `data:image/svg+xml` — renders nothing.
- **`src/components/AnnotationImage.tsx`** (new) — shared `<img>` wrapper used in all three spots: renders nothing for missing/invalid URLs and hides itself on load failure (a broken-image icon in a small tooltip is worse than nothing); the failure is keyed per-URL, so editing the URL in the dialog retries immediately.
- **`src/views/ReadingView.tsx` + `src/components/ChapterReader.tsx`** — hover tooltip gains the image (word → image → translation → parent → status), tooltip widened `w-48` → `w-52` to fit a `h-24 object-cover` thumbnail.
- **`src/components/WordAnnotationDialog.tsx`** — live preview under the Image URL input (`object-contain`, muted bg), updating as the user types.
- **Bug found + fixed by the e2e check — chapter-reader tooltip vanished ~150ms after hovering a word:** the paged sheet's `onTransitionEnd={() => setHoveredWord(null)}` (page-slide cleanup) also caught `transitionend` BUBBLED from word spans — `.reader-word` has a 0.15s `background-color/box-shadow` hover transition, so hovering any word ran its transition and wiped the tooltip when it ended (the synthetic-mouseover probe stayed put; only a REAL mouse move exposed it). The handler now ignores bubbled events: `if (e.target === e.currentTarget) setHoveredWord(null)` — only the sheet's own transform slide clears the hover.
- **`scripts/test-images.mjs`** (new, wired as `test:images` — now 9 suites) — pins the URL policy (https/http/data accepted; empty/relative/file:/blob:/chrome:/javascript:/svg/non-base64 rejected).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 9 `npm test` suites, and a headless-Chrome CDP check of the real built app **14/14** — token reader tooltip shows the data-URL image (right src, sized), `javascript:` and relative URLs render NO image (tooltip still shows word/translation), the annotation dialog preview shows the stored image, and the chapter reader (paged) tooltip shows the image with a timed probe confirming the tooltip persists (the transitionend fix). The temp e2e driver was removed after use per CLEANUP policy.

### 14.08 / Aug 14, 2026 — In-text search with highlight + jump implemented (both readers, both modes) — §13 next-step #2 DONE

**User: "you were implementing the in text search."** Completed and hardened the in-text search feature (the implementation was in place from the previous session but unverified; this session fixed two real bugs, added auto-jump, and validated end-to-end):

- **`src/lib/search.ts`** — shared search engine (token-stream haystack, case-insensitive, multi-word queries crossing word boundaries, no partial-word matches, word-boundary guards). Unit-tested by **`scripts/test-search.mjs`**, wired into `npm test` as `test:search` (now 8 suites).
- **`src/components/ReaderSearch.tsx`** — compact in-reader search bar (pill input + "n / total" + prev/next + close), shared by both readers; Enter/Shift+Enter = next/prev, Escape closes.
- **`src/views/ReadingView.tsx`** (token reader) — search button in the reader header, imperative highlight paint (memoized token stream never re-renders), jump-to-match scroll, wrap-around navigation. **Bug fixed: match indices were word-list positions but the DOM spans carry full token-stream `data-start`/`data-end`** — highlights and jumps landed on the WRONG words whenever punctuation/whitespace tokens preceded the match (the "North Wind" 3-hit count was a coincidence; the spans were misplaced). `searchSpans` now uses full token indices and the paint effect maps token index → word span (a phrase run is one span covering several tokens, so matches inside a phrase highlight the whole run). **Also: the header search button is now `!hasChapters`-gated** — for chaptered books it was dead weight (always 0 matches, wired to the empty token stream) AND duplicated ChapterReader's own search button.
- **`src/components/ChapterReader.tsx`** (chapter reader, paged + scrolled) — its own header search button, DOM-derived spans (phrase runs split per word so queries match inside phrases), highlight paint, and paged-mode jump that computes the match's column/page from `offsetLeft` and turns to it directly. **Added auto-jump on new query** (both readers): typing lands on the first match — in paged mode this flips to the match's page, which was previously invisible until the user pressed Next.
- **`src/index.css`** — `.search-hit` (soft primary tint + ring) and `.search-hit-active` (solid ring + outer background halo) classes; word status colors stay visible underneath.

**Search scope is the currently mounted chapter** (paged/scrolled) or the whole flat text (token reader) — matches never span chapters, which matches the mounted-DOM design. Noted as a possible future enhancement, not a bug.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all **8** `npm test` suites, and a headless-Chrome CDP check of the real built app **20/20** — token reader: 3/3 counter, 6 correctly-placed highlight spans for "North Wind", active-match emphasis, next/prev wrap-around, close clears highlights, case-insensitive "sun" with highlights on the RIGHT words; chapter reader paged: per-chapter "North Wind" 1/1 + 2 spans, "the" 3/3, next → 2/3; **auto-jump flips to the match's page (needle on page 2 of a multi-page chapter)**; scrolled mode: search works. Harness notes: the TOC popover item buttons' textContent is "<n><title>" (match by substring); the reader's display-settings gear is the `Settings2` icon (`lucide-settings-2`) — the sidebar's Settings nav button (`lucide-settings`) comes FIRST in the DOM. The temp e2e driver (`scripts/tmp-search-check.mjs`) was removed after use per CLEANUP policy.

### 14.08 / Aug 14, 2026 — Next steps agreed: four functional gaps logged in §13 (documentation-only)

**User: "add it to the handoff as our next steps."** The four functional gaps the user identified as the priority work queue are now logged as **§13 "🎯 Next steps"** (in the user's own order, each grounded to the current code): (1) edit annotations from the Vocabulary table (row `...` menu → shared WordAnnotationDialog pre-filled, via existing `saveWord`); (2) in-text search with highlight + jump (both readers); (3) render annotation `imageUrl` (collected + Anki-exported but never shown — flags the sanitization policy question for plain URLs); (4) daily due-word visibility outside Review (badge/toast/strip — count logic already exists via `isDue`). Remaining open items (CI, Android release build, schema versioning, notarization) moved to a lower-priority list below them. No code changed.

### 14.08 / Aug 14, 2026 — HANDOFF.md reference sections trimmed (stale/completed content removed; documentation-only)

**User: "clean up the handoff as well, maybe get rid of the old old things that are not there anymore."** The §0 change log (the historical record) was left intact; the reference sections were cut from 1324 → 1077 lines:

- **§9 Review Findings** — the verbose per-bug forensic write-ups (all long fixed) collapsed into a one-line "all resolved → see §0" pointer + the still-relevant design notes (vocab keying, import path style, ReadingView hooks order, readers duplication).
- **§10 Known Limitations** — updated stale claims: tests (was "minimal" — now 7 suites), sync (now documents the macOS cloud-folder sync instead of flat "no sync"), imageUrl note (annotation field only — covers DO render), AI note reworded.
- **§12 Quick Reference** — default-languages row updated (6 languages incl. ru/fa).
- **§13 Roadmap** — all-deferred-and-done lists replaced with a short "open items" list (imageUrl rendering, in-text search, vocab-table editing, CI, release build, schema versioning, notarization) + the standing decisions (storage, rebuild policy).
- **§14 Full Reader plan** ("awaiting go") — replaced with an IMPLEMENTED pointer (phases done; invariants that must not regress: no sandboxed iframes, DOMPurify-every-chapter, base64-raster-only images, chapter size cap).
- **§15 Code Review plan** — collapsed to COMPLETE status + the strengths-to-preserve list.

No code changed. Verified: the file still parses as one coherent doc (section headings checked, new §13/§14/§15 cross-refs resolve to §0/§10/§13), the change log and the notarization recipe in §10 are untouched.

### 14.08 / Aug 14, 2026 — Full cleanup pass per CLEANUP.md (code + duplication + docs + QA, packages untouched)

**User: "read the cleanup instruction and implement its instructions to all our directories excluding packages … including code cleanup, duplication removal, documentation cleanup, quality assurance and guidelines."** Full-repo cleanup sweep (web source + scripts + docs; `android/`, `macos/`, `dist/`, APK excluded per instruction). Baseline recorded first (tsc + build + 7 suites green), then every change re-verified.

**Code cleanup (dead code / orphans):**
- Deleted `src/reprotest.tsx.bak` (orphan debug component, unreferenced) and the `.DS_Store` files in `src/` and `images/` (Finder cruft; `dist/`'s is gitignored build output).
- Deleted `src/components/ui/separator.tsx` and `tabs.tsx` (zero importers — the app only uses `DropdownMenuSeparator`/`SelectSeparator`).
- Removed dead `deleteState()` from `src/lib/db.ts` (no callers; the app resets via `saveState(empty)` — grep-verified).
- **Un-exported internal-only functions** (used only within their own module — shrinking the public API surface): `normalizeLanguage`, `extractTextFromDom`, `parseEpub`, `parseFb2` (books.ts) and `phraseCandidates` (phrases.ts). Kept exports that tests or the app use (e.g. `collectDomTokens` is imported by test-phrases.mjs — caught by the test run and restored).
- Removed the 5 **unused Radix dependencies** from `package.json` (`@radix-ui/react-checkbox/dialog/dropdown-menu/label/popover/progress/scroll-area/select/separator/slider/switch/tabs/tooltip` — all 13 actually, since the ui components migrated to `@base-ui/react`; grep confirmed zero `@radix-ui` imports remain) + `npm install` pruned them from the lockfile (0 radix refs left). Renamed the package from the Vite template default `react-example` → **`briklet`** (`v1.0.0`).

**Duplication removal:**
- `src/components/PageHeader.tsx` (new, 20 lines) — the icon-circle + title + subtitle page header was copy-pasted in StatsView/SettingsView/VocabularyView; all three now use `<PageHeader icon title subtitle/>` (identical markup, same classes; Review's centered variant intentionally untouched).
- `scripts/test-helpers.mjs` (new) — the identical `const assert = (cond, msg) => …` block was copy-pasted in all 7 test suites; all now import it.
- `ReviewView.tsx` — removed its duplicate local `statusOrder` ladder; it now derives `reviewLadder = statusOrder.filter(s => s !== 'ignore')` from the canonical `src/lib/status.ts` (the old handoff note flagged this as a confusing near-duplicate).

**Documentation cleanup:**
- `README.md` — replaced the generic Vite-template README with a real Briklet README (what it is, stack, run, scripts incl. `npm test`, platform packaging, conventions).
- `macos/README.md` — fixed a stale `-nobrowse` in the DMG recipe that CONTRADICTED its own gotcha section (Finder can't style non-browsable volumes); added a heading for the PyInstaller build steps (they were `#`-level children of a `##` section).
- `agent-instructions/HANDOFF.md` §3 tech-stack table — removed the stale "Radix mix" and "strict not explicitly set" rows (project is 100% base-ui, `strict: true`). Historical change-log entries were left untouched (they're the record).
- Removed `.env.example` + its `.gitignore` exception (app reads no env vars — the file even said "not consumed by the app"; `vite.config.ts`'s `process.env.DISABLE_HMR` is a graceful default, not a requirement).

**Quality assurance:** tsc strict-clean, `npm run build`, all 7 `npm test` suites — before AND after; a headless-Chrome smoke test **3/3** confirmed the shared PageHeader renders on Statistics/Settings/Vocabulary (circle + subtitle + orange icon all present, desktop viewport). No packages rebuilt (policy: only on request).

### 14.08 / Aug 14, 2026 — Review page: Deck Stats card no longer stretches on mobile (responsive sizing fix)

**User (Review page on mobile):** the Deck Stats card became extremely tall — the four stat rows occupied only the top half, with a large empty area below. Root cause: the setup grid is `grid grid-cols-1 md:grid-cols-3` and grid items default to `stretch` — on the stacked mobile layout, Deck Stats was forced to match Session Settings' height. **`src/views/ReviewView.tsx`:** the grid now has `items-start` and the Deck Stats card gets `self-start`, so when stacked it sizes to its own content; on desktop (side-by-side) the row is already taller than the stats panel, so equal-height appearance is unchanged. No overflow-hiding tricks, no height/min-height values — the underlying sizing behavior is fixed per the brief.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome CDP check at both viewports **2/2** — mobile (411px): Deck Stats card = **351px tall with a 0px gap under the last (Known) row** (previously stretched to ~476px to match Session Settings); desktop (1280px): both cards render intact (stats 351px, settings 460px). Harness note: `group/card` is the Card component's class — select cards via `String(className).includes('group/card')` + text check; avoid regex inside template-literal-injected JS (escape-mangling cost a few cycles — use `indexOf` instead).

### 14.08 / Aug 14, 2026 — Statistics donut: ignored words excluded + clipped ring fixed (web/Android/macOS)

**User (Stats page): "i can't see the whole donut in the vocab distribution … also i don't think ignored words should be included. they're ignored for a reason."** Two fixes in `src/views/StatsView.tsx` (shared source → all platforms):

1. **Ignored excluded from Vocabulary Distribution.** The `distribution` memo drops `ignore` (skips the bucket entirely); percentages are recomputed over the **active** total so the ring stays full and internally consistent (e.g. the user's data: 8 known / 13 learning / 2 new → 35% / 57% / 9% instead of an 88%-grey ring). The center total now shows the active count (23 in that case). **Deliberately left alone (flagged to the user):** the "Total Words" KPI card and the vocab summary strip still count ALL words including ignored — they show Ignored as their own number, which the user previously approved. Offered to extend the exclusion there if wanted. The legend/ring: Known / Learning / New only.
2. **Clipped donut fixed — responsive radius.** Root cause: the pie had a FIXED `outerRadius={88}` (176px diameter), but at desktop the distribution card is only ~2/5 of the chart grid and its chart column can be ~136px wide (worst case at exactly 1024px) — recharts clips a pie that's wider than its container. Now a `ResizeObserver` measures the chart column and caps the radius at `min(88, width/2 − 8)` (floor 44), inner = outer × 0.72 — the ring always fits its column at every viewport.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome CDP check with the user's exact numbers seeded (162 ignored + 8 known + 13 learning + 2 new = 185) **6/6** — no "Ignored" anywhere in the card; Known/Learning/New legend present; recomputed % 35/57/9; center shows 23; ring bbox fits its svg at **both 1280 and 1024** (the worst case — svg 97px wide, ring 88px). Verified live on the emulator too (screenshot `/tmp/briklet-mobile-stats-donut.png`). Harness note: port 4190 got poisoned by leftover vite processes from crashed runs (uncaught-exception exits skip cleanup) — `pkill -9 -f vite` / fresh ports fixed it.

> **Note (Aug 14, 2026):** the user reorganized the docs — `HANDOFF.md`, `GUIDELINES.md`, `DESIGN.md` now live in `agent-instructions/` (plus new `CLEANUP.md` agent persona + `metadata.json`). All future handoff edits go to **`agent-instructions/HANDOFF.md`**.

### 14.08 / Aug 14, 2026 — Desktop "easy syncing": cloud-folder detection + one-click setup in Settings (option 1)

**User: "Yes, option 1 seems cool, but how could we make it easier for briklet users to sync?" → "option 1 is good enough."** Option 1 = the zero-code model: the macOS app's data folder is the sync unit — put it inside a cloud-synced folder and the user's own cloud app does the rest. This change makes that discoverable and one-click instead of a buried "Change Folder…" trick. Deliberately NOT built: a WebDAV sync engine (option 2) and a file watcher for live external-change pickup (option 3) — deferred per the user's "option 1 is good enough".

- **`macos/briklet_store.py`** — new `detect_cloud_roots()` (best-effort scan of well-known macOS cloud folders: Dropbox `~/Dropbox` + `~/Library/CloudStorage/Dropbox`, iCloud Drive `~/Library/Mobile Documents/com~apple~CloudDocs`, Google Drive / OneDrive globbed under `~/Library/CloudStorage/*-*`, Syncthing `~/Sync`) and `sync_status()` → `{root: name-or-null, roots: [{name, path}]}` telling whether the current data folder lives inside a detected root. (Real check on this machine: iCloud Drive + Google Drive detected, current folder correctly `root: null`.)
- **`macos/app.py`** — bridge gains `get_sync_status()` and `change_data_folder(path)` (direct-path variant of the existing picker flow, for the quick-pick buttons).
- **`src/lib/storage.ts`** — `DesktopApi` + `StorageInfo`-adjacent types (`CloudSyncRoot`, `SyncStatus`), `getSyncStatus()` and `changeDataFolder(path)` wrappers.
- **`src/views/SettingsView.tsx`** — Data & Storage (desktop) block now shows: the **folder path** (muted mono, was never displayed before); a status line — `✓ Syncing via {root}` (green) when inside a detected cloud root, else a muted "Not syncing — put this folder inside a cloud-synced location…" tip; **one-click quick-pick buttons** per detected root (`Use iCloud Drive`, `Use Google Drive`, …; the active root is hidden); a confirm dialog ("Sync with {name}? … this device will use that data instead" when a Briklet folder already exists there) that targets `<root>/Briklet` via the new direct bridge call; and a "How syncing works" expandable (two-device recipe). Refactored the picker flow into a shared `applyDataFolder(path)` (flush → switch → reload). Browser/web/Android untouched (kind: 'browser' path unchanged).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, `macos/test_shell.py` end-to-end still passes (SPA loads, bridge injected, JS→disk round-trip), store self-test OK, and a headless-Chrome CDP check with a **mocked pywebview bridge 8/8** — path shown; "Not syncing" + both quick-pick buttons; "Use iCloud Drive" opens the confirm dialog; confirming calls `change_data_folder` with `…/com~apple~CloudDocs/Briklet`; explainer expands; and with the mocked root set, "Syncing via iCloud Drive" shows and that root disappears from the quick-pick. Harness notes: `location.reload` can't be monkey-patched (mock returns `cancelled:true` to avoid the real reload), and pre-load scripts re-run on every navigation — use sessionStorage to flip mock state between navigations.

Deferred (noted for a future pass, per "option 1 is good enough"): (a) WebDAV/S3 sync engine for web+Android (option 2); (b) file watcher so the app picks up another device's changes while running (the one real gap in the folder model — currently changes land on next launch); (c) Windows data-folder paths when the Windows shell lands.

### 14.08 / Aug 14, 2026 — Full rebuild #3: Android APK + macOS app/DMG (mobile pass + Phrases removal shipped)

**User: "update the packages."** Rebuilt all packages from the current web build, bundling the Vocabulary mobile list redesign, the all-pages mobile-friendliness pass, and the Statistics Phrases-card removal:

- **Web:** `npm run build` → `dist/` now `index-66QRD2wN.js` + `index-BJ28M-jM.css`.
- **Android:** `npx cap sync android` → `./gradlew assembleDebug` (JAVA_HOME → openjdk@21, BUILD SUCCESSFUL in 13 s) → root **`briklet-debug.apk`** (5.4 MB, 15:01).
- **macOS app:** PyInstaller rebuild → `macos/dist/Briklet.app` (fresh webdist embedded); **launch smoke test passed** (alive 8 s+, state file written through the real bridge).
- **DMG:** staged → UDRW → Finder styling → UDZO → **`macos/dist/Briklet.dmg`** (13 MB, 15:03); `hdiutil verify` checksum **VALID** (`CRC32 $818227A1`). Styling went cleanly first try with the proven recipe (browsable attach, `open disk "Briklet"` → style `front window` with explicit `of front window` refs → hide toolbar/statusbar last, all 7 osascript calls echoed success incl. the Applications alias position). One gotcha hit: a **stale read-only mount** at `/Volumes/Briklet` (the user had double-clicked the previous DMG) — `hdiutil detach` cleared it before attaching the staging image (README gotcha #1, again).
- **Verified all three embed the identical bundle:** `index-66QRD2wN.js` in web `dist/assets/`, the APK's `assets/`, and the DMG's `Briklet.app/Contents/Resources/webdist/assets/` (CSS `index-BJ28M-jM.css` confirmed in the DMG).

### 14.08 / Aug 14, 2026 — Statistics: Phrases KPI card removed (applies to web/Android/macOS)

**User: "that 'phrases' card in statistics shouldn't be there — not on android nor on mac."** Since the KPI row is shared source, one change covers every platform (macOS picks it up at the next rebuild). `src/views/StatsView.tsx` — removed the `Phrases` entry from the `kpis` array (+ the now-unused `stats.phrases` computation, the `Quote` lucide import, and the `isPhrase` import — grep-verified they had no other use), and the KPI grid went `lg:grid-cols-5` → **`lg:grid-cols-4`** so the four remaining cards (Texts / Total Words / Known / Learning) fill the row with no empty slot. Mobile 2-col grid unaffected (2+2).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, deployed to the emulator and verified via the WebView bridge: `hasPhrases:false` while Texts/Total Words/Known/Learning all render — screenshot `/tmp/briklet-mobile-stats.png`. Root `briklet-debug.apk` still predates it (rebuild on request); macOS app/DMG likewise at the next requested rebuild.

### 14.08 / Aug 14, 2026 — Mobile-friendliness pass across all pages (post-Vocabulary-list follow-up)

**User: "let's redesign other pages in this manner as well. a lil more mobile friendly… then we'll get back to the macos version."** Lighter touch than the Vocabulary redesign — deliberate mobile layouts, no shrink-until-it-fits. Per-page audit result + fixes:

- **`src/views/LibraryView.tsx`** — toolbar already fits on mobile (search full-width, then filter + buttons wrap); only tightened the shell: `p-8 space-y-8` → `p-4 sm:p-6 lg:p-8 space-y-4 lg:space-y-6`, card grid `gap-6` → `gap-4 lg:gap-6`. No in-page header exists (starts with the toolbar) — nothing to hide.
- **`src/views/ReviewView.tsx`** — setup screen: `p-8 space-y-6` → `p-4 sm:p-6 lg:p-8 space-y-4 lg:space-y-6`; header compacted on mobile (icon `w-12 sm:w-14`, title `text-2xl sm:text-3xl`, `pt-2 sm:pt-6`); **Language + Status now always side-by-side** (`grid-cols-2`, was `grid-cols-1 sm:grid-cols-2` — the pair pattern from the Vocabulary redesign); the header title stays visible on mobile (top bar says "REVIEW", in-page says "Vocabulary Review" — not a literal duplicate, so it survives). Flashcard + complete screens: `p-8` → `p-4 sm:p-8` (and `py-12 sm:py-20` on complete, `space-y-6 sm:space-y-8` on the card screen).
- **`src/views/StatsView.tsx`** — `p-8 space-y-6` → `p-4 sm:p-6 lg:p-8 space-y-4 lg:space-y-6`; **in-page header hidden on mobile** (`hidden md:flex` — top bar already says STATISTICS, same rule as Vocabulary); KPI grid was already 2-col on mobile, charts already stack — chart grid `gap-6` → `gap-4 lg:gap-6`.
- **`src/views/SettingsView.tsx`** — container was already `p-4 md:p-8`; only the **in-page header hidden on mobile** (`hidden md:flex`). Everything else (one-column sections, stacking buttons) was already mobile-correct.
- **ReadingView** — audited, no changes: immersive reader with `px-6` header + full-height body already works at phone width.

**Mobile rule now applied consistently across the app:** in-page `[icon] PageName` headers are `hidden md:flex` on Library-less pages where the shell top bar shows the same name (Vocabulary ✓ earlier, now Statistics + Settings); Review keeps its (non-duplicate) title but compacted. Padding standard: `p-4 sm:p-6 lg:p-8`.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome CDP check at both viewports **22/22** — mobile (411×892): no horizontal overflow on ANY page (the key mobile-friendliness signal), Library cards render, Review settings+stats stacked with Language+Status side-by-side, Stats/Settings headers hidden, all sections render; desktop (1280×900): Review header + two panels, Stats header + 5 KPI cards, Settings header, no overflow anywhere. **Emulator tour** (WebView driven via CDP): screenshots of all five pages at phone size — `/tmp/briklet-mobile-{library,review,stats,settings,vocabulary}.png`. The emulator now runs this build; the root `briklet-debug.apk` still predates the mobile pass (packages rebuilt only on request).

### 14.08 / Aug 14, 2026 — Vocabulary page: deliberate mobile layout (list replaces table below md)

**User (reviewing the app on the emulator):** the desktop table was being "compressed into a phone viewport" — Export overflowing, the table squeezed to ~600px, the stats strip wrapping awkwardly, double "Vocabulary" heading. Explicit direction: **don't shrink the table — give Vocabulary a real mobile representation** (same data/filters/sorting/actions, desktop table stays on desktop). All changes in **`src/views/VocabularyView.tsx`**; the desktop UI is byte-identical in behavior.

- **In-page `[icon] Vocabulary` heading** → `hidden md:flex` (the app shell top bar already shows the page name on mobile; keeps the heading on desktop, which the user likes).
- **Page container** tightened on mobile: `p-4 sm:p-6 lg:p-8`, `space-y-4 lg:space-y-6` (less dead vertical space before content).
- **Filters:** search stays full-width on its own row; **Language + Status always side-by-side** (`flex-1` each on mobile via a `w-full md:w-auto` wrapper, trigger `w-full md:w-[150px]`) — never wrapping to a stacked pair.
- **Actions:** mobile gets `[+ Add Word / Phrase]` (flex-1) + a round `⋯` button whose menu contains **Export to Anki (CSV)** (it's a rare action — no longer half the toolbar); desktop keeps both buttons visible.
- **Summary:** desktop keeps the card strip (`hidden md:flex`); mobile gets a compact wrapped row with NO card — `6 words · ● 3 learning · ● 2 known · ● 1 new` (Ignored omitted on mobile; the Show Ignored toggle is right there).
- **Table → `hidden md:block`; new mobile list (`md:hidden`)** — vertical cards: word (bold) + status pill + `⋯` on the top row; translation muted below; a metadata line with `↳ parent` (or `PHRASE` marker when it's a phrase without a parent, plus a small PHRASE badge when a phrase HAS a parent) · language · tags, joined with `·`. Empty state gets its own lightweight card (the table's empty row is hidden on mobile).
- **Extracted a shared `RowActions` component** (Dictionary / Delete overflow menu) used by both the table rows and the list cards — touch-friendly `h-9 w-9` on mobile, `md:h-8` on desktop (identical to the old table button). The old per-row inline menu + `handleDeleteWord` were removed (`deleteWord` no longer destructured in the view).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome CDP check at **both viewports 14/14** — mobile (411×892): in-page heading hidden, table hidden, list cards visible with word+translation+status badge, phrase+parent metadata rendered, standalone Export hidden, `⋯` menu contains Export, compact summary visible; desktop (1280×900): heading visible, table visible with all headers + seeded rows, list hidden, Export button direct, card summary visible. **Also verified live on the emulator** (WebView driven via CDP, `adb forward … webview_devtools_remote_<pid>`): `onVocab ✓, pageHeadingVisible:false, tableHidden:true, listVisible:true` — screenshot `/tmp/briklet-mobile-vocab.png`. The emulator now runs this build (deployed via `npx cap run android`); the root `briklet-debug.apk` still predates it (packages only rebuilt on request per the rebuild policy).

Harness notes for future runs: `vite preview` binds IPv6 `localhost` only — pass `--host 127.0.0.1`; placeholder text is an ATTRIBUTE, not `textContent`; there are TWO `h2` elements with the page name (shell breadcrumb + in-page heading) — target the in-page one via `h2.text-2xl`.

### 14.08 / Aug 14, 2026 — Android emulator set up + app deployed on it (device-testing path unlocked)

**User: "let's get back to that idea on working with apk … i have to see how it looks beforehand so we'd need something for android developing."** Chose **Option B — a real emulator** (no Android Studio; the SDK command-line tools were already installed). The "Android iOS sim emulator" the user mentioned earlier was verified (again) to not exist on this machine — real emulators only come from the SDK/Android Studio. Full setup, from zero:

- **Installed via `sdkmanager`** (Homebrew cmdline-tools at `/opt/homebrew/share/android-commandlinetools`): `emulator` package + `system-images;android-36;google_apis;arm64-v8a` (~2 GB download, exit 0).
- **AVD:** `avdmanager create avd -n briklet -k "system-images;android-36;google_apis;arm64-v8a"` → `~/.android/avd/briklet.avd`. (The `-d pixel_7` device profile errors with "Could not load devices …/devices.xml" — the system image ships no devices.xml — but the AVD still creates fine with defaults; just omit `-d`.)
- **Booting:** the emulator must survive the shell, so it's daemonized via **`launchctl submit -l com.briklet.emulator -- …/emulator -avd briklet -no-snapshot -no-audio -no-boot-anim`** (a plain `nohup … &` is killed when the tool shell exits; `launchctl` owns it, window appears on screen, `adb` sees `emulator-5554`). First boot ~1–2 min (`sys.boot_completed=1`). Stop with `launchctl remove com.briklet.emulator`.
- **Deploy:** `npx cap run android --target emulator-5554` → deployed `app-debug.apk`, launched — `dumpsys window` shows `mFocusedApp=com.briklet.app/.MainActivity`; screenshot `/tmp/briklet-emulator.png`.

**Gotchas for future sessions (all learned live):** (1) `sdkmanager` and Gradle both need `JAVA_HOME=/opt/homebrew/opt/openjdk@21/…` — the machine default `java` is JDK 8 (sdkmanager refuses with "requires JDK 17 or later"; Gradle fails with "Unsupported class file major version 65"). (2) `npx cap run android` needs **`ANDROID_HOME` + `ANDROID_SDK_ROOT` exported** — `native-run` does NOT read `android/local.properties` (`ERR_SDK_NOT_FOUND` otherwise). (3) The emulator may flash `offline` in `adb devices` while a heavy Gradle build hammers the CPU — it recovers; poll `sys.boot_completed` rather than trusting a single check.

**Next step for the user's real goal (see changes before shipping):** the **live-reload loop** — `npx cap run android --livereload --target emulator-5554` serves the Vite dev server into the emulator's WebView, so every save hot-reloads in ~1 s with NO APK rebuild (rebuild only for final packaging). Physical-phone testing (`adb install -r` over USB debugging) remains the zero-install alternative and best fidelity.

### 14.08 / Aug 14, 2026 — Full rebuild: Android APK + macOS app/DMG (all of today's work shipped)

**User: "Now it's time to implement everything we have done today to our MacOS build and our Android application."** Rebuilt every package from the current web build — this is the SECOND Aug-14 rebuild (the first covered backlog items 1, 3, 4, 5; this one adds the Review/Vocabulary/Settings redesigns + every bug fix + Persian/RTL + sample texts). Estimated ~5–10 min machine time; actual ~15 min (DMG styling dance).

- **Web:** `npm run build` → `dist/` now `index-CZaSuBrD.js` + `index-CahZoUdk.css`.
- **Android:** `npx cap sync android` → `./gradlew assembleDebug --no-daemon` → root **`briklet-debug.apk`**. Gotcha hit: Gradle picked up a Java 8 JVM and failed (`Unsupported class file major version 65`) — the machine's default `java` is JDK 8; fix is to point `JAVA_HOME` at Homebrew's `openjdk@21` (`/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`) for the gradlew invocation.
- **macOS app:** PyInstaller rebuild → `macos/dist/Briklet.app` (fresh webdist embedded; launch smoke test passed — alive 8s+, state file written through the real bridge).
- **DMG:** rebuilt via the README recipe (stage → UDRW → Finder styling → UDZO) → **`macos/dist/Briklet.dmg`** (13 MB); `hdiutil verify` checksum **VALID** (`CRC32 $B41196B9`).
- **Verified all three embed the identical bundle:** `index-CZaSuBrD.js` in web `dist/assets/`, the APK's `assets/`, and the DMG's `Briklet.app/Contents/Resources/webdist/assets/` — all match.

**DMG styling gotchas re-confirmed this session (extend the README/handoff wisdom):** (1) Attaching with `-nobrowse` for the AppleScript step breaks EVERYTHING in subtle ways — `open "/Volumes/Briklet"` (plain-string form) throws `-10010` "Handler can't handle objects of this class", and `set icon size of icon view options …` throws `-10006`/`-1728` or even fails to COMPILE (`-2740` "A property can't go after this identifier"). Mount browsable (`hdiutil attach … -mountpoint /Volumes/Briklet`, no `-nobrowse`), then everything works. (2) Use **explicit references** — `icon size of icon view options of front window`, `position of item "Briklet.app" of front window` — bare `tell icon view options` inside `tell front window` fails to compile. (3) Working order (matches previous session): `activate` → `open disk "Briklet"` → style `front window` (icon view, bounds 1024×683, icon size 128, background picture, both icon positions — the Applications alias position works on a browsable mount) → hide toolbar/statusbar LAST → detach → UDZO. (4) `hdiutil convert -o` refuses to overwrite an existing `Briklet.dmg` — `rm` it first (the leftover was the earlier unstyled attempt from this same session).

### 14.08 / Aug 14, 2026 — Pre-installed sample texts (one public-domain text per default language)

**User: "I want free texts inside for every language (installed by default)… so when someone installs the app they already can practice."** Decision confirmed with the user: **no pre-annotations** — clean vocabulary, the user practices by annotating the sample. Also confirmed samples survive "Clear All Data" (they live in `createDefaultState`, factory-reset semantics — same as preinstalled apps).

- **`src/lib/sampleTexts.ts` (new)** — six short public-domain passages, one per default language: English (Aesop, "The North Wind and the Sun"), Spanish (Don Quixote opening, Cervantes), French ("Le corbeau et le renard", La Fontaine), German ("Der Froschkönig" opening, Grimms), Russian (Pushkin "У лукоморья"), Persian (Rumi's Masnavi opening — doubles as an instant RTL demo). No licensing risk (all authors died centuries ago).
- **`src/context/AppContext.tsx`** — `createDefaultState` now seeds `texts` from `sampleTexts` with stable ids (`sample-en`, `sample-fa`, …) and `Date.now()` timestamps. Only FRESH state gets them: existing saved states keep their own texts, and `importState` (backup import) replaces the whole `texts` array (samples included) — so neither path leaks samples into user data.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check of the real built app **4/4** — fresh profile shows all 6 sample cards; the Persian sample opens in the reader as `dir=rtl` and tokenizes; the English sample opens and tokenizes; a seeded "existing user" state shows ONLY their own text (no samples injected). (Harness note: the 6th card's button sits below a 900px viewport — `clickTrusted` now does `el.scrollIntoView({ block: 'center' })` before measuring.)

### 14.08 / Aug 14, 2026 — Persian pre-installed + RTL (Arabic-script) rendering support

**User: "I want to add Persian in the pre-install package and work on the Arab graphics in the text."** Two parts: (1) Persian in the default language list; (2) proper right-to-left rendering for Arabic-script texts — the browser shapes the letters natively (harfbuzz), the missing piece was **direction**: the app had zero `dir="rtl"` handling, so Persian text rendered shaped-but-left-aligned. Scope agreed: RTL helper + reader surfaces + inputs (font + optional polish deferred).

- **`src/context/AppContext.tsx`** — `defaultLanguages` gains `{ id: 'fa', name: 'Persian', dictionaryUrlTemplate: 'https://abadis.ir/fa-to-en/?word={word}' }`. Applies to fresh state only (existing installs keep their list — same as all default changes).
- **`src/lib/rtl.ts` (new)** — `isRtlLanguage(id)`: curated RTL script ids (ar, fa, he/iw, ur, ps, sd, dv, ckb, prs, yi).
- **`src/views/ReadingView.tsx`** — token-mode content surface gets `dir="rtl"` when the text's language is RTL.
- **`src/components/ChapterReader.tsx`** — both surfaces get `dir="rtl"` (paged sheet + scrolled content), and paged mode FLIPS its RTL-specific behavior: RTL multicol fills columns right-to-left, so the sheet transform advances the other way (`+offset` instead of `-offset`), the gutter tap zones swap (next = LEFT gutter), and swipes flip (swipe RIGHT → next page).
- **Inputs** — the Add/Edit text dialog's Title + Content inputs (`LibraryView`) and the vocab Add-word input (`VocabularyView`) get `dir="rtl"` when their language is RTL, so typing Persian feels natural. (Translation input stays LTR — it's usually the user's native language.)
- **Already working, no change needed:** tokenization (`\p{L}\p{M}` matches Arabic + Persian letters پ چ ژ گ, lowercase is a no-op for Arabic script) and phrase splitting (whitespace-based).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check of the real built app **7/7** — seeded a Persian text ("سلام دنیا. این یک متن فارسی است."): reader surface `dir=rtl` and tokenized into its words; an English text still has NO dir attribute (LTR regression); the Persian Edit dialog's title+content inputs are `rtl`; the vocab Add-word input is LTR by default and flips to `rtl` when Persian is selected in the dialog; a FRESH profile lists Persian in Settings > Languages. Deferred (noted for a future pass): Persian-friendly font (Vazirmatn) for a more intentional look, Library card title/description right-alignment for RTL books.

### 14.08 / Aug 14, 2026 — Library card progress counts words covered by annotated phrases (refinement)

**User: "What does the progress bar actually show?" → confirmed it's annotation coverage of unique words → "That's bad logic actually bro. Refine it!"** The old `calculateProgress` counted a unique word only when it had its OWN vocab entry — so a 2-word phrase (ONE entry) never moved the bar, and 98 annotated words + one annotated phrase showed 98% instead of 100%.

**`src/views/LibraryView.tsx` `calculateProgress`** now also counts a word when it's part of an **annotated (non-ignored) phrase** in that language — a word counts if it's in the phrase-covered set OR has its own non-ignored annotation. Ignored phrases don't count (consistent with ignored words). Uses the existing `isPhrase`/`phraseParts` helpers from `lib/phrases` (phrase keys are `word_lang` with spaces — the bar's tokenizer never matches them, which was the whole bug). The phrase set is built once per text inside the existing `libraryData` memo — same order of cost as before.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check of the real built app **2/2** — Card A (6 unique words: 2 individually annotated + a learning-2 phrase + an IGNORED phrase) shows **67%** (4/6 — phrase counts, ignored phrase doesn't); Card B (the user's scenario: 2 words annotated + one annotated 2-word phrase covering the rest) shows **100%**. Screenshot: `/tmp/briklet-progress-shot.png`.

### 14.08 / Aug 14, 2026 — Reader: Escape goes back to the Library (feature)

**User request: "When i'm inside a book and tap 'esc' it should go back to the library."** `src/views/ReadingView.tsx` — new `useEffect` with a `window` keydown listener (registered once, `onBack` held in a ref — the prop is an inline arrow from App, so re-subscribing on every App re-render is avoided; same ref pattern as AppContext/ChapterReader). Escape calls `onBack` (which is `setCurrentView('library')`), covering both the token reader and the chapter book surface (ChapterReader renders inside ReadingView).

**Guards so Escape never double-fires:** (1) skip when `e.target` is an input/textarea — this is what keeps the command palette safe: its search input is autofocused, so its own Escape closes the palette while the reader stays put; (2) skip when `document.querySelector('[role="dialog"]')` exists — base-ui dialogs/popovers (annotation dialog, display-settings popover) set `role="dialog"`, so the first Escape closes the overlay and the next one navigates back.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check of the real built app **4/4** — Escape in the reader → Library (card grid); Escape with the annotation dialog open → dialog closes, stays in the reader; Escape with the command palette open → palette closes, stays in the reader; a second Escape with nothing open → Library. Screenshot: `/tmp/briklet-escape-shot.png`. (Harness notes: the Library search box and palette text are `placeholder` ATTRIBUTES — textContent checks for them are false; and the card button flips "Start Reading" → "Continue" after the first open, so the open helper must match either.)

### 14.08 / Aug 14, 2026 — Full self-review pass against GUIDELINES.md (user: "go through the whole code and see if you followed the guidelines"; no questions, autonomous)

Walked the whole `src/` tree (all 6 views, LibraryCard/ChapterReader/ui primitives, select.tsx, status/srs/vocab/backup/storage/images/books/phrases libs, AppContext, App.tsx) checking the four guidelines: assumptions-stated, simplicity, surgical changes (no orphans), goal-driven verification. **Result: clean — zero code changes were needed.** Everything found was either already compliant or a pre-existing nit deliberately left alone (Surgical Changes: mention, don't fix):

**Confirmed clean:**
- **No debug leftovers:** no stray `console.log`/`debugger`/TODO/FIXME in `src` (the only `console.error`s are legit error paths: render-crash boundary, parse/persist failures).
- **No temp artifacts:** `scripts/` holds only the 7 test suites; `public/` only real assets (seed/driver files from past CDP checks were all removed).
- **No orphans from recent changes:** the removed rename/change-language flows left no dangling refs (grep: the only "Rename" strings left are Settings' language-rename toasts, unrelated); `tsc` strict + `noUnusedLocals` is clean.
- **Every task verified:** each change since the last rebuild shipped with tsc + build + all 7 suites + a headless-Chrome CDP check (27/32/34/21/26/14/6/4/9/5 — Library/Review/Vocab/Stats/Settings/dropdown/ignore/tooltip/menu/status-rename), or a pure-logic test where UI-driving lost to overlay hit-testing (family translations — documented honestly at the time).
- **Simplest-first:** sort comparators + `STATUS_RANK`, cover-upload state, menu compaction etc. are minimal, single-purpose, commented where non-obvious; no speculative abstractions found.

**Pre-existing nits noted, NOT fixed (out of scope, per Surgical Changes — logged so a future pass can decide):**
1. Edit-text dialog: `Label htmlFor="language"` has no matching `id` on the base-ui Select trigger (unassociated label; cosmetic a11y).
2. `LibraryCard` author line calls `cn('mt-1 h-4 …')` with a single class string — `cn` adds nothing there (harmless).
3. `ReviewView` keeps a local `statusOrder` ladder (no `ignore`) alongside `status.ts`'s `statusOrder` (includes `ignore`) — intentional (the review ladder excludes ignore), but the shared name could confuse readers.
4. Settings' language menu has both "Edit" and "Change dictionary URL" opening the same dialog — per the user's own Settings-redesign spec.
5. StatsView activity/growth compute O(days × vocab) — fine at real vocab sizes; not worth optimizing.

Validation (close-of-review): `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites — all green.

### 14.08 / Aug 14, 2026 — Simplified Library card overflow menu (Edit / Change cover / Delete)

**User request:** the card `...` menu was too verbose/redundant — replace the five actions with only **Edit, Change cover, Delete**, routing rename + language-change through the general Edit flow, and make the menu more compact (smaller width/padding, consistent icons, divider before Delete, red only on Delete). Keep all functionality and the existing portaled/rounded menu styling.

- **`src/components/LibraryCard.tsx`:**
  - Menu now: **Edit** (Pencil) / **Change cover** (ImagePlus) / separator / **Delete** (Trash2, destructive-only red). Removed the **Rename** (PenLine) and **Change language** (Globe) items and their `onRename`/`onChangeLanguage` props.
  - Compacted: content `w-44` → **`w-36`** (144px — the longest label "Change cover" still fits); items already use the compact base paddings (`py-1 px-1.5`, 16px icons, uniform via the shared `[&_svg]:size-4` rule), so with 3 items the menu is ~⅓ shorter than before. Dropped the now-unused `DropdownMenuGroup` import and `PenLine` (Globe still used by the language chip).
  - Positioning untouched: the content is already portaled to `body` via base-ui (`isolate z-50`), `align="end"` under the card's `...` button, auto-clamped to the viewport by the positioner — nothing was clipping it.
- **`src/views/LibraryView.tsx`:**
  - Removed the standalone **Rename dialog** and **Change language dialog** (+ their state `textToRename`/`renameTitle`/`textToChangeLang`/`newLang` and handlers) — dead code now that Edit covers both.
  - The Add/Edit dialog gains an **Author (Optional)** input (Language | Author two-column row, Source URL moved to its own row below) — Author was previously read-only (shown only for imports); it was already persisted by `handleSaveText`'s `...newText` spread, it just wasn't editable. Edit now handles title, author, language, source URL, content, and cover.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check of the real built app **9/9** — menu contains exactly Edit / Change cover / Delete; Rename + Change language gone; exactly one separator with Delete the only `data-variant=destructive` item; menu width 144px (compact); Edit opens the dialog with Title/Author/Language/Source URL/Cover and the author prefilled; editing title + author persists to the card; Delete still opens its confirm dialog. Screenshot: `/tmp/briklet-menu-shot.png`.

### 14.08 / Aug 14, 2026 — Reader hover tooltip stuck over the annotation dialog (bug fix)

**User report: "i hover over a word and that thingy appears … i tap on the word and get to that window where i write translation … and it doesn't disappear."** The hover tooltip stayed rendered on top of the annotation dialog.

**Root cause:** the tooltip (`hoveredWord` + 120 ms `hoverIntent`) only cleared on the word span's `onMouseLeave`. When the word is clicked/tapped, the annotation dialog mounts an overlay over the reader, so the pointer never leaves the word → `mouseleave` never fires → the tooltip stayed pinned (and, being `fixed z-[100]`, rendered above the dialog). Both readers shared the bug.

- **`src/views/ReadingView.tsx`** — `handleWordClick` now clears the hover tooltip state inline (setHoveredWord(null), setHoverIntent(false), clears `hoverIntentTimerRef`) alongside the existing `setQuickMenu(null)` before opening the dialog.
- **`src/components/ChapterReader.tsx`** — same fix via its existing `clearHover()` helper (it already drops hover + drag-select state; the drag-select path that calls `handleWordClick` does its own cleanup first, so this is safe).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check of the real built app **4/4** — seeded a text with an annotated word (token reader): hover shows the tooltip (word + translation + status badge) → click opens the annotation dialog → **tooltip is gone while the dialog is open** → after closing the dialog, hovering again still shows the tooltip (no regression). Screenshot: `/tmp/briklet-tooltip-shot.png`.

### 14.08 / Aug 14, 2026 — Review deck no longer includes ignored words (bug fix)

**User report: "in the review game ignored words are shown for some reason. it shouldn't be an option. they're ignored for a reason."** Root cause: the review deck filter (`startReview` in `src/views/ReviewView.tsx`) checked due-ness, language, and status — but **never excluded `ignore`**. And since the status filter dropdown has no Ignore option, "All Statuses" couldn't exclude them either. The bug bit hardest with the DEFAULT "Only due cards" ON: `isDue` treats a never-reviewed word as due (`!word.dueAt || word.dueAt <= now`), and an ignored word is typically never reviewed — so it sailed straight into the default deck.

- **`src/views/ReviewView.tsx`:**
  - `startReview` filter now drops `item.status === 'ignore'` first (before the due/language/status checks).
  - `dueNowCount` (Deck Stats "Due Now" + the empty-deck toast branch) now also excludes ignored words — `w.status !== 'ignore' && isDue(w)` — so the stats and the deck agree; "Total Vocabulary" still counts them (consistent with the vocab page summary strip, which shows Ignored as its own count).
  - `getNextStatus`'s existing `if (status === 'ignore') return 'ignore'` guard stays as defense-in-depth (unreachable now that ignored words can't enter the deck).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check of the real built app **6/6** — seeded the exact bug case (an ignored never-reviewed word — `isDue` true — plus apple(new)/banana(learning-1, past due)/cherry(known, future due)): Deck Stats Due Now = **2** (not 3); default "Only due cards" session = **0 / 2**, words {apple, banana}; "Only due cards" OFF session = **0 / 3**, words {apple, banana, cherry}; **garbage never appears in either deck**. Screenshot: `/tmp/briklet-review-ignore-shot.png`. (Harness note: a stale `vite preview` on port 4173 caused one flaky run where the seed silently failed — guard is `lsof -ti:4173 | xargs kill -9` before spawning, plus a poll until the server answers, plus a seed-sanity check on Total Vocabulary.)

### 14.08 / Aug 14, 2026 — Vocabulary: sorting for Status, Language, and Tags columns

**User request ("Why can't we sort by Status, Language and Tags in the vocab page?" → "Do it"):** the redesign had only wired `SortButton` into Word / Translation / Parent / Last Updated — the other three headers were plain text. The sort infra already supported any `keyof WordAnnotation`; the three missing columns each needed a smarter comparator than the generic string compare.

- **`src/views/VocabularyView.tsx`:**
  - New module-level `STATUS_RANK: Record<LearningStatus, number>` — ladder order `new:0 → learning-1:1 → learning-2:2 → learning-3:3 → known:4 → ignore:5` (alphabetical would give `ignore, known, learning-1…` — backwards). Unknown statuses fall back to rank 99.
  - The sort comparator got three special cases BEFORE the generic path (which is byte-identical to before, so existing columns sort exactly as they did):
    - **status** → compare ladder ranks.
    - **language** → the stored value is the raw **id** (`de`/`en`/`es`); sort by the **display name** (`languages.find(...)?.name`, lowercased, id as fallback) so the order matches what users see.
    - **tags** → it's an **array**; sort by the joined string (`join(', ')`, lowercased; empty-tag rows sort first).
  - `languages` added to the `filteredVocab` memo deps (it's read by the language comparator now — without it the sort would go stale after adding/editing a language).
  - The three headers swapped plain `font-medium` text for the existing `SortButton` (same compact icon affordance: muted `ArrowUpDown` inactive, orange `ArrowUp`/`ArrowDown` active).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check of the real built app **14/14** — all three headers show the sort affordance; **Status** asc = New, New, Familiar, Learning, Solid, Known / desc reversed (ladder, not alphabetical); **Language** asc = English×3, German×3 (display name — NOT id order, which would be `de, en, es`); **Tags** asc = untagged first, then `a`, `b, c`, `z` (joined-string order); icon cycles ArrowUpDown → ArrowUp → ArrowDown → ArrowUp; **Word sort regression still works**; and with **Show Ignored** on, the ignore row sorts last in the ladder. Screenshot: `/tmp/briklet-sort-shot.png`. (Harness notes: the `ignore` row is filtered by default — expected arrays must drop it; stable sort keeps ties in insertion order, e.g. `solid` before `neu`; lucide icons are detected via the svg `class` (`lucide-arrow-up-down`), not a `data-lucide` attribute.)

### 14.08 / Aug 14, 2026 — Settings page redesign (UI restructuring, all five main pages done)

**User request:** restructure the Settings page from `Page → Card → Inner Card → Setting` into `Page → Section → Setting` — one continuous vertical settings document (section → divider → next section), NO dashboard-of-cards. Preserve ALL settings/actions/behavior. Keep the rounded language (pill dropdowns/buttons, rounded toggles, grouped-list containers only where they communicate one grouped object). Wider content column (~`max-w-[820px]`), same architecture on mobile (controls stack, touch targets ≥44px).

- **`src/views/SettingsView.tsx`** — full rewrite, logic untouched:
  - **Page header:** `[Settings icon in orange circle] Settings` + subtitle "Manage your preferences, languages and data." (in-page, same pattern as Review/Vocabulary/Statistics).
  - **Appearance:** plain section (no card) — heading + "Customize how Briklet looks." + one right-aligned row: `Theme` label/sublabel + **pill select** (now shows "Light" — see select.tsx note below).
  - **Languages:** heading row with `+ Add Language` (secondary pill) right-aligned; all languages in **ONE unified `rounded-2xl border` list** (code circles `uppercase`, name primary, dictionary URL muted + `truncate`, consistent row height) with subtle separators — no per-language cards; per-row always-visible edit/delete icons replaced by a single `...` overflow menu (Edit / Change dictionary URL / Delete, red only inside the menu).
  - **Anki Export:** plain section, 4 toggle rows (Include Definition / Image URL / Tags / Source Text Title) — label left, orange toggle right, `divide-y` separators, ~52px touch-friendly rows.
  - **Data & Storage:** plain section; one **rounded storage block** (the grouped object): database icon chip + "Local browser storage" / "Your data is stored locally on this device." + "N MB used" right-aligned; "IndexedDB + localStorage" implementation detail no longer shown to users. `↓ Export Backup` button below.
  - **Data Management:** plain section, two side-by-side buttons (`Export Backup (JSON)` / `Import Backup`) that stack on mobile; **Danger Zone** as the final subsection — light-red rounded container with trash icon + "Clear All Data" (red) + "This action cannot be undone.", preserving the existing confirmation dialog.
  - Spacing rhythm: `space-y-10` between sections, `divide-y`/border hairlines, `max-w-[820px]` column.
- **`src/components/ui/select.tsx`** — small enhancement (fixes the theme trigger showing the raw value "light"): the `Select` wrapper now feeds a merged `items` map (its own `labels` prop + any Root-level `items`) into `SelectRoot`'s `itemToStringLabel`, so the trigger resolves friendly labels. (Same wrapper already walks `SelectItem` children for labels; this covers the Root-items case the theme select uses.)

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check of the real built app in the **light theme** **26/26** — header icon+title+subtitle; `max-w-[820px]` column; Appearance: no card wrapper, theme pill right-aligned with trigger showing "Light"; Languages: single unified list container, 5 rows (EN/ES/FR/DE/RU code circles, names + muted URLs truncated, `...` menus), `+ Add Language` aligned with the heading; Anki: 4 toggle rows all ON with dividers; Storage: rounded block with "Local browser storage" + "4.8 MB used"; Data Management: both buttons side-by-side; Danger Zone: light-red container, red Clear All Data text + "This action cannot be undone." — and the `...` overflow menu opens with Edit / Change dictionary URL / Delete (Delete red `oklch(0.577 0.245 27.325)` only inside the menu). Screenshot: `/tmp/briklet-settings-shot.png`. (Harness notes: light-theme destructive red is `oklch(0.577 0.245 27.325)`; the Danger Zone button sits below the fold — `scrollIntoView` before clicking; CSS `uppercase` makes raw codes render EN/ES/FR; the chevron glyph is part of the trigger text.)

### 14.08 / Aug 14, 2026 — Statistics page redesign (UI refinement)

**User request:** redesign the Statistics page — less empty dashboard space, more useful learning info, orange-centered visual language, consistent with the redesigned Library/Review/Vocabulary pages. The screenshot was the target (light/cream theme — the existing cream tokens were kept as requested; **no theme changes**). Full rewrite of **`src/views/StatsView.tsx`** (data sources/calculations unchanged: KPI counts, 14-day activity, 30-day cumulative growth).

- **Page header:** `[BarChart3 icon in orange circle] Statistics` + subtitle "Understand your vocabulary and learning progress." (in-page, like Review/Vocabulary).
- **KPI cards:** 5 compact cards (`p-4`, icon chip `w-9 h-9 rounded-full bg-primary/10` — **Known gets the green chip**), number emphasized `text-3xl`, subtle muted subtitle. Renamed per request: `Vocabulary` → **Total Words**, `Known Words` → **Known**; Texts/Learning/Phrases stay.
- **Vocabulary Distribution (2/5 width):** donut enlarged (inner 62 / outer 88, was 60/80 in a huge card) with **total in the center** ("131 Total Words"), and the numbers rendered as rows **beside the donut** (colored dot + label + count + %), not a legend. Rows: Known / Learning / New / **Ignored** (behavioral change: 'ignore' is now INCLUDED in the distribution — previously excluded "by design"; it shows opted-out words, per the mockup). Colors per the prose: Known green, Learning amber, New gray, Ignored slate.
- **Recent Activity (3/5 width):** summary line "**N words added · last 14 days**" (computed) in the card description; 14 orange (`#E36F1C`) bars with **today's bar at full opacity vs 0.5 for the rest**; zero-activity days stay in the data so the rhythm reads; generic blue removed.
- **Vocabulary Growth (full width):** orange `+N this month` pill badge in the header (computed from `startOfMonth`); 30-day cumulative line in orange with a **subtle gradient area fill** (`#E36F1C` 0.25 → 0) + hover dots; generic blue removed.
- **Shared understated `ChartTooltip`** (muted date/status label + bold orange value) used by all three charts — no legends, no animations/gimmicks. Fixed chart heights (`h-56`/`h-64`) so cards hug their content instead of `flex-1 min-h-[300px]`.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check of the real built app in the **light theme** **21/21** — header + icon + subtitle; 5 KPI cards with labels Texts/Total Words/Known/Learning/Phrases, values 3/131/68/37/2, Known icon green + others orange, 30px numbers; distribution rows `Known 68 52% | Learning 37 28% | New 26 20% | Ignored 0 0%` with exact dot colors (green-500/amber-500/gray-400/slate-400) and status-colored donut slices (no blue); activity summary "131 words added · last 14 days", 14 orange `#E36F1C` bars (today `fill-opacity 1`, others 0.5), no blue; growth `+131 this month` badge, orange line `#E36F1C`, gradient `#E36F1C@0.25→0`, no blue; hover tooltip shows date + word count. Screenshot: `/tmp/briklet-stats-shot.png`. (Harness note: recharts v3 renders rounded bars as `<path>` elements, and its tooltip needs a real `mouseMoved` to appear.)

### 14.08 / Aug 14, 2026 — Select dropdown stacking/positioning fix (Vocabulary filters, component-wide)

**User request:** fix the filter dropdowns — when the Language dropdown is open, UI from the adjacent Status filter (the funnel icon) appeared to render above the menu; the dropdown must stack above all sibling controls and the table, align with its complete trigger, keep the rounded styling, and keep its functionality/options unchanged.

**Root cause (found via headless-Chrome CDP diagnostics, not guesswork):** the shared `SelectContent` component (`src/components/ui/select.tsx`) defaulted `alignItemWithTrigger = true`. With that on, base-ui anchors the popup to the **selected item** rather than the trigger, which drifted the popup off its trigger — on Vocabulary the Language popup landed at x=623–773 while the trigger spans 588–738 (+35px right), so the popup's right edge overlapped the adjacent Status select (starts at 750) and its funnel icon (761–777). That collision read as "the funnel renders above the menu". The same latent bug exists wherever selects sit side by side (Review's Language+Status, Library's filter).

**Fix (one line, component-level):** in `src/components/ui/select.tsx`, `SelectContent` default `alignItemWithTrigger = true → false` (with a comment). The popup is now centered under its **complete trigger** (width = anchor width, left edges aligned), so it can never drift over a neighbor. Reverted the two temporary per-call-site `alignItemWithTrigger={false}` props that had been added to `VocabularyView` while confirming the fix (they're now redundant).

**Stacking verified (unchanged code — it was already correct):** the popup IS portaled to `body` (positioner `fixed`/`absolute` `z-50 isolate` inside a body-level wrapper div), so it paints above all sibling controls (z-auto), the table (z-auto), and base-ui's transparent full-screen inert backdrop (`rgba(0,0,0,0)`, z-auto — standard while a select is open, invisible, click-blocking only). No z-index/transform/filter/opacity/overflow stacking-context traps found on the popup chain.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check **14/14** — Vocabulary + Review: popup left edge == trigger left edge (588==588, 457==457), popup width == trigger width, **no overlap with the adjacent select** (`overlap=false`), popup z-50, portaled at body level, `rounded-lg`/10px styling preserved, `data-align-trigger=false`, popup hit-tests above its underlying content, funnel not covered, inert backdrop transparent, popup above backdrop. Screenshots: `/tmp/briklet-dropdown-vocab.png`, `/tmp/briklet-dropdown-review.png`. Functionality/options untouched.

### 14.08 / Aug 14, 2026 — Vocabulary page redesign (UI refinement)

**User request:** redesign the Briklet → Vocabulary page — cleaner, more structured, more informative, consistent with the redesigned Library/Review pages — while preserving the dark theme, orange accent, and ALL current functionality (search, language/status filters, Show Ignored, sorting, Add Word/Phrase, Anki CSV export, parent relations, statuses, tags, row actions, dates). Screenshot was the target (page title + icon, reorganized filter/action rows, summary strip, polished table). UI-only change in **`src/views/VocabularyView.tsx`**.

- **Page header:** new in-page top-left header — `[Table icon in orange-tinted circle] Vocabulary` (`w-10 h-10 rounded-full bg-primary/10` + `text-2xl font-semibold`). Kept inside the page content (the app-shell top bar, its search/⌘K/theme toggle, is untouched — stated assumption: the shell header stays shared across all views, matching how Review's header lives in-page).
- **Filters + actions reorganized:** one main row — left: pill search + **pill selects** (Language, Status — `w-[150px] rounded-full data-[size=default]:h-11` matching the search height; the `data-[size=default]:` variant is required because the base-ui trigger's own `data-[size=default]:h-8` would otherwise win) — right: **Add Word / Phrase** (outline) + **Export to Anki (CSV)** (orange primary). **Show Ignored** moved to its own row below the main row (label + switch), not crammed into the filter row.
- **Summary strip** between filters and table: one compact horizontal `rounded-2xl border bg-card px-5 py-3` container — Total Words (neutral) · orange dot Learning · green dot Known · gray dot New · EyeOff-icon Ignored, separated by `h-px bg-border/60` hairlines. Counts computed live from state (`summary` memo: learning = `status.startsWith('learning')`, known, new, ignore). Dots reuse `statusDotColors` (`learning-1` orange, `known` green-500, `new` gray-500) so they match the quick-status menu.
- **Table polish:** header row gets a subtle `bg-muted/20` for contrast; sortable heads use a new local **`SortButton`** — compact `h-3.5` icons, active direction shows `ArrowUp`/`ArrowDown` in orange, inactive shows muted `ArrowUpDown`. Column widths rebalanced (Word/Translation `w-[220px]` large, Parent `w-[140px]`, Status/Language `w-[110px]`, Tags `w-[140px]`, Last Updated `w-[140px]`, Actions `w-[50px]`). Row padding `py-2.5` via `[&_td]:py-2.5` on the Table. Parent column: muted italic with **`–`** (en-dash) fallback. Phrase badge text now **`PHRASE`** (uppercase, tiny outline). Tags column shows `–` when empty, compact chips otherwise. Status badges unchanged (`statusColors` already match the requested hierarchy: learning-1 orange, learning-2 amber, learning-3 olive, known green, new gray). Table already scrolls horizontally on narrow widths (`overflow-x-auto` on the Table container) — no responsive changes needed.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome end-to-end check of the real built app **34/34** — header + icon; 2 pill selects at 44px/equal y; search pill; Add (outline) + Export (orange `rgb(227,111,28)`); Show Ignored on its own row, toggle off; summary strip 12/5/4/2/1 with orange/green/gray dots + EyeOff + 4 hairlines; 8 heads; 11 rows; Word column widest; parent italic `bezeichnen` + `–` fallback; PHRASE badge; tag chip + `–`; `Aug 14, 2026`; learning-1 badge `rgb(227,111,28)`, known `green-900/20` (dark), new gray; sort click cycles ArrowUp (orange) → ArrowDown. Screenshot saved at `/tmp/briklet-vocab-shot.png`. (Harness notes reused: Tailwind v4 emits `oklch()`/`oklab()` for green/gray tokens, and `data-[size=default]:h-11` needed on trigger overrides.)

### 14.08 / Aug 14, 2026 — Review / Vocabulary Review page redesign (UI refinement)

**User request:** redesign the Review setup page — more compact, stronger hierarchy, aligned controls, better Deck Stats — while preserving the dark theme, orange accent, rounded/pill language, and ALL existing behavior (filters, card limit, due-only toggle, stats, SM-2 logic, sidebar, search, theme toggle). The provided screenshot was the target (compact subtitle + "How review works" expandable, Card Limit on its own row, color-coded stats rows). UI-only change in **`src/views/ReviewView.tsx`** (setup screen); review logic, flashcard screen, complete screen, sidebar, and top nav untouched.

- **Header:** orange brain icon (slightly smaller), title, compact subtitle **"Review your vocabulary with spaced repetition."** replacing the long SM-2 paragraph; the details moved into an expandable **"How review works"** ghost pill button (Info icon + rotating chevron, `AnimatePresence` height animation — same `motion` lib already imported). Vertical padding reduced (`py-8`→`pt-6`, `space-y-8`→`space-y-6`).
- **Session Settings card:** two-column **Language + Learning Status** row (both selects `w-full data-[size=default]:h-10 rounded-full` — pill; the `data-[size=default]:` variant is required because the base-ui trigger's own `data-[size=default]:h-8` would otherwise win the cascade), then **Card Limit on its own compact row** (`w-44` pill) below; labels down to `text-sm`; `px-6` card padding. The only-due row now reads **"Review words currently scheduled for review."** inside a `rounded-2xl border-hairline bg-muted/30 px-5 py-4` container with the orange toggle.
- **Deck Stats:** subtitle "Available for review" under a header divider (`border-b`); four rows with subtle lucide icons (Clock / BookOpen / RotateCw / CheckCircle2) separated by `divide-y divide-border/50` (v4 `divide-y` = border-bottom on all but the last child); values color-coded — Due Now `text-primary` (orange), Total neutral, Learning `text-amber-400`, Known `text-green-500`.
- **CTA:** unchanged pill/orange `Start Review Session` button (already `rounded-full`), full width of the card, keeps the Brain icon. `ChevronRight` import dropped (Card Limit label now uses `Layers`); added `Info/ChevronDown/Clock/BookOpen/RotateCw/Layers`.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome end-to-end check of the real built app **32/32** — title + compact subtitle; "How review works" expands (SM-2 text) with the chevron rotating and collapses again; 3 pill selects (computed radius ≈ `calc(infinity*1px)`), Language+Status identical height (40px) / width (241px) / y-alignment, Card Limit compact (176px); only-due row copy + toggle ON + 18px radius + 20px padding; stats 5/6/3/1 with Due Now `rgb(227,111,28)` orange, Learning amber `oklch(0.828 0.189 84.429)`, Known green `oklch(0.723 0.219 149.579)`, dividers between rows; CTA pill/orange/full-card-width with brain icon; panel bottoms aligned (786 vs 786px). Screenshot saved at `/tmp/briklet-review-shot.png`. (Harness note: Tailwind v4 emits `oklch()` for amber/green, so color assertions must compare those strings, and `divide-y` puts borders on the bottom of rows 1–N.)

### 14.08 / Aug 14, 2026 — Status rename: New → Familiar → Learning → Solid → Known (backlog item 2 ✅ — ALL 7 ITEMS DONE)

**User request (brainstormed):** replace 'Learning 1'/'Learning 2'/'Learning 3' — user picked **Familiar / Learning / Solid** ("Solid is good enough"). Full ladder: **New → Familiar → Learning → Solid → Known** (Ignore unchanged).

- **`src/lib/status.ts` `statusLabels`:** `learning-1` → 'Familiar', `learning-2` → 'Learning', `learning-3` → 'Solid'. **Internal ids unchanged** (`learning-1` …) — no data migration, all lookups/colors/SRS untouched. This map feeds the reader tooltips, the long-press quick-status menu, the annotation dialog, the stats pie legend, and now the vocab badge (below).
- **`src/views/ReviewView.tsx`:** status filter `SelectItem` labels + the "Vocabulary Review" description line (`Familiar → Learning → Solid → Known`).
- **`src/views/VocabularyView.tsx`:** status filter `SelectItem` labels; **bonus fix in scope** — the vocab table badge rendered the raw internal key (`learning-1`) instead of the label; now shows `statusLabels[item.status]` (Familiar/Learning/Solid…).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check **5/5**: no "Learning 1/2/3" anywhere; "Familiar" and "Solid" render in the table badges; the status filter lists Familiar/Learning/Solid/New/Known/Ignore.

### 14.08 / Aug 14, 2026 — 'Change cover' shortcut in the card "..." menu

**User request: "Add a 'Change cover' shortcut to the card's ... menu for quick cover swaps."** Follow-up to the cover-upload work — a fast path that skips the Edit dialog.

- **`src/components/LibraryCard.tsx`:** new `onChangeCover` prop; a **"Change cover"** menu item (ImagePlus icon) sits between "Change language" and the separator/Delete in the overflow menu.
- **`src/views/LibraryView.tsx`:** a shared hidden `input[type=file][accept=image/*]` + `cardCoverTargetRef` (which text the picker is for). Clicking the menu item opens the picker directly; `handleCardCoverUpload` downscales via `downscaleImageToDataUrl(600)` and saves **immediately** through `updateText(id, { coverUrl })` with a "Cover updated" toast (errors → toast). No dialog hop; the card's cover updates in place.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome end-to-end check **6/6**: menu shows "Change cover" → click opens the picker → real PNG set via `DOM.setFileInputFiles` → the card shows the new cover immediately at the fixed h-44 geometry.

### 14.08 / Aug 14, 2026 — Cover upload UI in the Add/Edit text dialog (backlog item 6 ✅ — all 7 items done)

**User request: "Implement backlog item 6: add a cover upload UI to the Add/Edit text dialog."** Done following GUIDELINES.md (assumptions stated up front, minimal surgical change).

- **`src/views/LibraryView.tsx`:**
  - New **"Cover (Optional)"** section in the Add/Edit dialog (between Title and Language): hidden `input[type=file][accept=image/*]` + a 14×20 preview thumbnail (renders the current cover — imported EPUB/FB2 covers included — or a dashed placeholder), an **Upload cover / Replace cover** button (with a spinner while decoding), and a **Remove** button (only when a cover exists).
  - New state: `coverFile` (data URL of a newly chosen cover), `coverRemoved` (explicit removal), `isUploadingCover`. Reset on dialog open/close.
  - `handleCoverUpload`: `downscaleImageToDataUrl(file, 600)` (existing `src/lib/images.ts` helper — same WebP/JPEG pipeline imported covers already use) → `coverFile`; errors surface as a toast.
  - **`handleSaveText` cover resolution:** newly uploaded cover wins → else explicit removal clears it → else keep the existing `coverUrl` (imported covers survive content edits; user covers are kept too). Applied to both add and edit paths. **Decision (stated, reversible):** covers are stored as data URLs in the state — no external file storage.
- **Cover-update policy:** content edits keep the cover (matches the "chapters/fonts are stale" exception — a cover is user/import-chosen metadata, not derived from content).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome end-to-end check **10/10**: seeded coverless text → placeholder card → card "..." menu → Edit dialog shows the cover section → real PNG set on the hidden input via CDP `DOM.setFileInputFiles` → preview renders as a `data:image/webp` URL, button flips to "Replace cover", Remove appears → Save → the Library card shows the uploaded cover at the fixed h-44 media geometry. Harness note: the default headless viewport is only 469 px tall — card rows below the fold made `elementFromPoint` miss; fix is `Emulation.setDeviceMetricsOverride` to a 1280×900 window.

### 14.08 / Aug 14, 2026 — Standing rule added: always follow GUIDELINES.md when writing code

**User instruction: "Add instruction to the handoff — always follow the guidelines when writing the code."** A new permanent rule block at the top of this file (next to the Purpose/Change-log rules): every coding session MUST follow `GUIDELINES.md` (Think Before Coding — state assumptions, surface tradeoffs, ask when uncertain; Simplicity First; Surgical Changes; Goal-Driven Execution — verify). Prompted by an honest self-check during the cover-upload task: the last several features were implemented without surfacing design assumptions/choices first (§1 is the one guideline that was being skipped). The rule is now the first thing any future session reads.

### 14.08 / Aug 14, 2026 — Library language filter (backlog item 7 ✅) + rebuild policy note

**User request: "Let's do that language filter now."** Also asked whether updates propagate to the macOS/Android packages — answered + policy recorded: **source changes always apply everywhere; the packaged binaries (APK, `.app`, `.dmg`) are ONLY rebuilt when the user explicitly asks.** The Aug 14 rebuild logged below (items 1, 3, 4, 5) stays current for now; future source changes are logged in §0 and bundled at the next requested rebuild.

**Item 7 — `src/views/LibraryView.tsx`:** a **language filter** select now sits next to the search pill in the Library toolbar (pill-styled like the search input: `h-11 rounded-full border-hairline bg-background`, `w-40`):
- Options: "All languages" + one entry per configured language (`useApp().languages`).
- `langFilter` state (default `'all'`); `onValueChange` wrapped (`val ?? 'all'` — base-ui passes `null` on clear, same class as §9 item 18).
- `libraryData` memo filters `texts` by `t.language === langFilter` (ANDed with the existing title/content search); `langFilter` added to the memo deps.
- Toolbar row restructured: search + filter wrap together (`flex flex-wrap items-center gap-3`), search width `md:w-96` → `md:w-80` to make room.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check against the real app **6/6**: seeded state (English Alpha + German Beta) renders both cards; filter select visible; opens; German option present; picking German leaves only the Beta card (trigger shows "German"). Seeding note for future runs: `Page.addScriptToEvaluateOnNewDocument` (runs before the app modules) beats the IndexedDB hydration race that clobbered every direct-seed attempt — localStorage AND IDB are both written pre-boot.

### 14.08 / Aug 14, 2026 — Android APK + macOS app/DMG rebuilt from the current build (items 1, 3, 4, 5 shipped)

**User question: "When we do updates, do you also update the macOS version and Android version?"** — answered: source changes always apply everywhere, but the packaged binaries are only refreshed when explicitly rebuilt. This session rebuilt all of them after shipping backlog items 1, 3, 4 and 5:

- **Android:** `npm run build` → `npx cap sync android` → `./gradlew assembleDebug` (JDK 21, `--no-daemon`, BUILD SUCCESSFUL in 23 s) → root **`briklet-debug.apk`** (5.6 MB, Aug 14 10:16).
- **macOS:** PyInstaller rebuild → `macos/dist/Briklet.app` (embedded webdist current; **launch smoke test passed** — alive 6 s+); DMG rebuilt via the README recipe (stage → UDRW → Finder styling via AppleScript against `front window` of the opened volume — the `disk`-object variant and hidden-toolbar-first order fail on Sequoia, the working order is: `activate` → `open disk` → style `front window` → then hide toolbar/statusbar → detach → UDZO convert) → **`macos/dist/Briklet.dmg`** (13.8 MB), `hdiutil verify` checksum **VALID** (`CRC32 $1C3D08D4`).
- **Verified all three embed the identical current build:** web `dist/`, the APK's `assets/`, and the DMG's `Briklet.app/Contents/Resources/webdist/assets/` all contain `index-BjmqQgsa.js` + `index-n59asQwZ.css` (cream light theme tokens + parent-resolution logic + 'Continue' label confirmed inside).

### 14.08 / Aug 14, 2026 — Creamier light theme (backlog item 5 ✅)

**User request: "Light theme colours are too bright right now. Maybe make them a lil bit creamier instead?"** The light theme was a stark near-white (`--background: #FFFDF5`) with near-black text (`#1A1A1A`) — it read bright/harsh. `src/index.css` `:root` block rebalanced into a warm cream family; **every dark-theme token and the orange `#E36F1C` accent are untouched**:

- `--background`: `#FFFDF5` → **`#F7F0E1`** (warm cream; noticeably warmer/more saturated, no longer stark white)
- `--card` / `--popover`: **`#FBF6EA`** (lighter cream surfaces so cards still lift off the background)
- `--foreground` / `--card-foreground` / `--popover-foreground`: `#1A1A1A` → **`#2A241C`** (warm charcoal — never pure black, softer contrast)
- `--secondary` / `--muted` / `--accent`: **`#EFE4CC`** (deeper butter tone for chips/badges/surfaces)
- `--muted-foreground`: **`#6E675D`** (warm taupe)
- `--border` / `--input`: `rgba(0,0,0,0.06)` → **`rgba(93, 71, 41, 0.14)`** (warm brown cast)
- `--sidebar`: cream `rgba(239, 228, 204, 0.88)`; `--sidebar-foreground` warm charcoal; `--sidebar-accent` **`#E6DABF`**; `--sidebar-border` warm cast
- Charts/ring/primary/secondary-foreground/accent-foreground/destructive: unchanged.

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites, and a headless-Chrome check against the built app in light mode (theme set via the real `briklet-theme` localStorage key — not `vite-ui-theme`) verified 4/4: light class applied, body `rgb(247,240,225)` warm cream, card token `#fbf6ea`, text `rgb(42,36,28)` warm charcoal. Dark-theme tokens confirmed intact in the compiled CSS (`--background:#1a1a1f`).

### 14.08 / Aug 14, 2026 — Family groups: translations attach to the parent + card button 'Continue' (backlog items 3 & 4 ✅)

**User request: "Continue reading —> Continue. And that family translation stuff."** Two backlog items shipped:

**Item 4 — `src/components/LibraryCard.tsx`:** started-cards action button now reads **'Continue'** (was 'Continue Reading'); untouched cards keep 'Start Reading'.

**Item 3 — Family groups (`src/lib/vocab.ts`):**
- **`applySaveWord` now ATTACHES the translation to the parent.** When annotating an inflected form ('does') with a translation + parent ('do'): a NEW parent is auto-created WITH that translation; an EXISTING parent with an empty translation receives the child's; an existing parent that already has a translation is never overwritten (the lemma stays the source of truth). The child keeps its own translation as a fallback.
- **New `resolveTranslation(vocabulary, annotation)` helper** — a word that has a `parentWord` shows the parent's translation for display when it has one (parent wins over the child's own, so the whole family reads as one unit); falls back to the word's own translation; no-op for standalone words. Wired into every display point: **reader tooltips** (`ReadingView` + `ChapterReader`), the **Vocabulary table** + **search** + **Anki CSV export** (`VocabularyView`), and the **Review flashcard** (`ReviewView`). The annotation dialog still shows/edits the word's own stored translation.
- **Tests** (`scripts/test-vocab.mjs`, now also imports `resolveTranslation`): new parent created with the child's translation + child resolves it; existing empty parent backfilled; existing parent translation preserved (child keeps its more-specific one, display prefers the parent's); standalone words unaffected; missing annotation → ''. Summary JSON gained the 4 family entries.

Validation: `npx tsc --noEmit` strict-clean, `npm run build` succeeds, **all 7 `npm test` suites pass**, and the compiled bundle confirmed (`Continue Reading` gone, `Continue` + parent-resolution logic present). Note: a full headless-Chrome UI click-through of the family flow was attempted but the harness kept losing to invisible overlay hit-testing + IndexedDB hydration clobbering seeded state — the pure-logic tests cover the behavior; the display wiring is a straightforward `resolveTranslation` substitution reviewed per call site.

### 14.08 / Aug 14, 2026 — 'New' status colour is now neutral gray (backlog item 1 ✅)

**User request (backlog item 1): "Colour of 'New' should be the default grayish colour and not the colour of 'Learning 1'."** `new` and `learning-1` previously shared the SAME brand orange (`#E36F1C`) in every color map, so an untouched word was visually identical to a learning-1 word. All four maps in `src/lib/status.ts` updated so `new` reads as neutral gray while `learning-1` stays orange:

- `statusColors` (vocabulary badge): `bg-gray-100 text-gray-600` / `dark:bg-gray-500/25 dark:text-gray-300`.
- `statusColorsReading` (reader underline/highlight + hover badge): subtle gray — `bg-gray-100/70 text-gray-600 border-gray-400` / `dark:bg-gray-800/50 dark:text-gray-300 dark:border-gray-500` (clearly distinct from the orange learning-1 highlight and from unannotated words' default gray).
- `statusDotColors` (long-press quick-status menu dot): `bg-gray-400` / `dark:bg-gray-500`.
- `statusChartColors` (Stats pie): `#9CA3AF` neutral gray (ignore is excluded from the pie, so no clash).
- `new` vs `ignore` remain distinguishable (ignore stays `bg-muted text-muted-foreground` — warm cream/gray in light theme vs the new badge's cooler light-gray).

Validation: `npx tsc --noEmit` strict-clean, `npm run build`, all 7 `npm test` suites pass, and a temporary headless-Chrome probe (compiled CSS applied to the exact class strings from `status.ts`, removed after) verified: new badge bg light gray (`oklch 0.967/0.003`), learning-1 badge stays orange (`rgb(227,111,28)`), new text gray (`oklch 0.446/0.03`), and new ≠ ignore backgrounds.

### 14.08 / Aug 14, 2026 — 7 user-reported bugs/nice-to-haves logged as a deferred backlog (§13)

**User request: "Add these bug-fixes/nice-to-haves to the Handoff."** No code changed — documentation only. New **§13 "Deferred backlog (Aug 14, 2026)"** entry with all 7 items, each grounded to the current code: (1) 'New' status colour should be gray, not `learning-1`'s orange (`src/lib/status.ts` — all three color maps give them the same `#E36F1C`; overlaps §9 item 10); (2) rename 'Learning 1'/'Learning 2' — **blocked on user brainstorm**; (3) family groups — translation should attach to the parent word (builds on the Aug 13 parent-link/auto-create work in `src/lib/vocab.ts`); (4) 'Continue reading' → 'Continue' on `LibraryCard`; (5) light theme too bright → creamier tokens (`src/index.css` `:root`); (6) cover uploads — `TextContent.coverUrl` + rendering already exist (EPUB/FB2 import), only the upload UI is missing; (7) library language filter — `LibraryView` has search-only filtering today (memo at ~line 269). Cross-pointer added under §9 "Open bugs / deferred requests".

### 14.08 / Aug 14, 2026 — Library card redesign: single reusable `LibraryCard` (media area + placeholder + `...` menu)

**User request (with spec + screenshot):** library items looked inconsistent depending on whether they had a cover image; redesign into ONE standardized card system where both states share identical geometry. Full spec: fixed media/cover area on every card (real cover via `object-fit: cover`, designed placeholder otherwise — no fake artwork), standardized content area below (chips → title → author → 2–3-line clamped description → progress → button), strict vertical alignment across a row, a `...` overflow menu replacing always-visible edit/delete controls, and a clean reusable component instead of separate book/text cards. Dark navy/charcoal + orange `#E36F1C` visual language preserved; no redesign of the rest of the page.

- **`src/components/LibraryCard.tsx` (new)** — the single reusable card, structured exactly as the spec's tree: `MediaArea` (`ImageCover` when the item has an image, `Placeholder` otherwise), `Metadata` row (language + type chips, `...` overflow menu on the right), `Title`, reserved author line (empty `min-h` slot when there's no author — keeps the title/description grid stable), clamped description (`line-clamp-2`), `Progress` (thin bar + right-aligned %), and the full-width action button. Key details:
  - **Media area is a fixed `h-44` block** on every card. Real covers render with `object-fit: cover` + `object-position: center`; the placeholder is a subtle dark **linear gradient** with a faint wavy-top accent, a centered document icon (muted, does not compete with covers), and a small uppercase type badge (`Text` / `Article` / `PDF` / `EPUB` …) in the top-right corner — no fake artwork.
  - **Chips:** language chip (`🌐 <name>`) + type chip, subtle pill styling; the row is `items-start` so the `...` overflow menu (`DropdownMenu`) sits at the top-right regardless of chip count.
  - **Progress** sits below a `flex-1` spacer (footer anchored at the card bottom), thin bar with the existing orange accent, % right-aligned.
  - **Action button:** `Continue reading` for started items, `Start reading` for untouched ones (preserves existing behavior); full-width, outlined, orange — visually secondary to the title/cover.
  - **Strict alignment:** the card is a fixed-height flex column with the metadata row `min-h`-stabilized, description clamped to 2 lines, and the footer pinned via `mt-auto` — so chips/title/description/progress/button land at identical Y positions across a row whether or not an item has an author/description/image.
- **`src/views/LibraryView.tsx`** — grid now renders `<LibraryCard>` for every item (image + placeholder cases unified through one component); card menu wired to real actions: **Edit** (opens the existing edit dialog), **Rename** (new small dialog — title-only rename), **Change language** (new dialog with the existing language select), **Delete** (existing confirm dialog, destructive styling only inside the opened menu).
- **Validation:** `npx tsc --noEmit` strict-clean, `npm run build` succeeds, **all 7 `npm test` suites pass**, and a temporary CDP driver against the real app (seed data → headless Chrome, driver + `public/seed-library.html` removed after) verified **27/27 checks**: media height identical (176 px) across image + placeholder cards, title/author/description/progress/footer/card tops all have **0 px cross-card spread** in a row, `object-fit: cover` on the cover card, placeholder icon + type badge + gradient on every cover-less card, correct chips (`German/Text`, `English/EPUB`), `Continue reading` vs `Start reading` by progress, and the `...` menu opening with exactly Edit / Rename / Change language / Delete (Delete styled destructive inside the menu, Rename opens its dialog).

### 13.08 / Aug 13, 2026 — Android launcher icon fixed: off-center B + circle-mask clipping

**User report: "the B on the [Android] icon was not centered actually".** Root-caused in `scripts/gen-android-icons.py` with pixel-level probes:

- **🐛 Centering bug:** the adaptive foreground cropped the mark with `getchannel("A").getbbox()` on RAW alpha. The mark source (`images/brand/icon.png`) carries a faint ASYMMETRIC near-transparent halo (soft glow): the alpha>0 bbox centered at (710,591) while the VISIBLE mark (alpha>16) centers at (628,624) on the 1254² canvas. Cropping the off-center window and re-centering it shifted the B ~**82 px left / 34 px down** (~8%/3%) — the off-center look on the launcher. (Legacy icons were unaffected — they use `icon-full.png`, whose orange mark is already dead-center: bbox center (512,510) vs (512,512).)
- **🐛 Clipping bug (found while fixing):** the old "mark = 58% of canvas width" rule sized a TALL mark (927×727 px) to 62.6×79.9 dp — **22.9% of its pixels fell outside the 72 dp circle mask**, clipping the B's top/bottom on circle-masked launchers (Pixel).
- **Fix (`scripts/gen-android-icons.py`):** (1) threshold the alpha (`ALPHA_THRESHOLD = 16` — any of 8–128 gives the same stable bbox) before `getbbox()` so the crop matches the visible mark; (2) size the mark to fit inside the mask circle with a 2 dp safety margin — `scale = 2*(36−2) / hypot(w,h)` dp per source px — instead of a fixed width fraction. Docstring updated.
- **Verified (all 5 densities):** mark center off ≤ 0.33 dp; bbox corner ~34 dp vs the 36 dp circle radius → FITS. Rendered the launcher icon as Android composites it (dark bg + fg, circle-masked): visible B bbox center = exact canvas center; full B visible. Preview at `/tmp/briklet-icon-preview.png` (ephemeral).
- **APK rebuilt:** `./gradlew assembleDebug` → BUILD SUCCESSFUL in 13 s → root `briklet-debug.apk` (5.6 MB), apksigner-verified; the packaged `res/mipmap-xxxhdpi-v4/ic_launcher_foreground.png` byte-matches the corrected source.

### 13.08 / Aug 13, 2026 — Android debug APK rebuilt with the review-phase fixes

**User ask: "update the APK version as well"** (follow-up to the macOS app/DMG rebuild) — the root `briklet-debug.apk` was stale (14:39, pre-review-fixes). Rebuilt via the documented pipeline:

- `npx cap sync android` → `./gradlew assembleDebug` (JDK 21, `--no-daemon`) → **BUILD SUCCESSFUL in 30s** → copied `android/app/build/outputs/apk/debug/app-debug.apk` → project root `briklet-debug.apk` (**5.6 MB**, up from 5.4 — the new build carries the Phase 1–4 code).
- **Verified:** `apksigner verify --print-certs` → Android debug cert (SHA-256 `11b1b182…`); unzipped check — the APK embeds `assets/public/index.html` (759 B) + `assets/index-Fu18v3Qq.js`, **exactly matching the current `dist/` build** (all review fixes incl. strict-mode hardening + error boundary).

### 13.08 / Aug 13, 2026 — macOS app + DMG rebuilt with the review-phase fixes

**User ask: "did you fix the mac dmg and app?"** — they were STALE: the packaged `Briklet.app` and `Briklet.dmg` were built at 14:00, before the Phase 1–4 code-review fixes (which landed ~20:39). Rebuilt both from the current web build:

- **`macos/dist/Briklet.app`** — rebuilt via PyInstaller (embeds today's `dist/`, all review fixes incl. the Phase-1/2 bug fixes, strict-mode hardening, error boundary). **Launch smoke test passed:** stays alive 6s+ and boots, writing the 673 B default state file through the real bridge (React → `window.pywebview.api` → Python → disk) — proves the fresh embedded `webdist` round-trip. Main executable ad-hoc signed (`Signature=adhoc`), required for Apple Silicon.
- **Sealing note (unchanged known limitation):** `codesign --verify --deep --strict` still can't pass in this CLI environment — macOS 15.6 stamps the unremovable `com.apple.provenance` xattr on every CLI-created file (138 in the bundle; `xattr -d` returns 0 but it reappears, even on fresh `cp`). The bundle is ad-hoc signed and runs fine; a fully sealed build needs a non-Terminal build context or a real Developer ID cert (see `macos/README.md`).
- **`macos/dist/Briklet.dmg` (14.5 MB)** — rebuilt from the signed app with the styled drag-to-install layout (app + `/Applications` symlink + banner background + volume icon). **Verified:** `hdiutil verify` → checksum VALID (CRC32 `$0B7843F2`); mounted read-only — volume name **Briklet**, contents correct, embedded `webdist/index.html` (759 B) + `assets/index-Fu18v3Qq.js` match the current `dist/` build exactly; **detached cleanly after** (no leftover mount).
- **Obstacles hit & resolved (worth knowing for future rebuilds):** (1) The PREVIOUS session left the old `Briklet.dmg` mounted — after `rm -f` of its backing file it became a zombie mount that made `hdiutil detach`/`convert` fail with "Resource busy" (cleared this session: `hdiutil detach /dev/disk4 -force` after the temp image was out of the way). (2) `-nobrowse` mounts can't be addressed as Finder `disk` objects for the AppleScript styling ("Can't get disk …") — mount into `/Volumes/` instead. (3) With a name-colliding stale mount present, rename the volume to a staging name (`diskutil rename … BrikletStaging`), run the styling against that, then rename back to `Briklet` before detaching.

### 13.08 / Aug 13, 2026 — Code review Phase 4 DONE (srs + backup unit tests, unified `npm test`)

Executing §15 Phase 4 (findings-adjacent test coverage):

- **`scripts/test-srs.mjs` (new)** — `npm run test:srs`: `applySrs`/`isDue` edge cases on a fixed clock (`now` param): first-review correct/incorrect, the 1d → 6d → interval×ease ladder, `Math.round(interval × ease)` from the 3rd repetition, interval floor at 1 day, ease +0.1/−0.2 with the 1.3 floor, lapsed-then-correct restart, and `isDue` for never-reviewed/past/exactly-now/future `dueAt`.
- **`scripts/test-backup.mjs` (new)** — `npm run test:backup`: stubs the browser globals `backup.ts` touches (in-memory `localStorage`, `document.createElement('a')` fake link, `URL.createObjectURL`) and asserts: `getLastBackupTime` returns 0 for missing/garbage/future (clock-skew clamp) timestamps and the stored value for valid ones; `downloadBackup` emits the exact payload shape (texts + vocabulary + languages + settings + version `1.0.0` + `exportedAt` — **and deliberately NOT `readingProgress`**, locking in the documented "import never restores positions" behavior), the `briklet_backup_YYYY-MM-DD.json` filename, the link click, and the once-per-24h gate timestamp.
- **`package.json`** — new `test` script runs **all 7 suites** in one command: `npm run test:books && … && test:srs && test:backup` (per-suite scripts kept).
- **`src/lib/srs.ts` + `src/lib/backup.ts`** — `import { WordAnnotation }` / `import { AppState }` → `import type` (matches the `vocab.ts`/`languages.ts` convention; Node's type-stripping needs it when the module is imported by the new direct-import test scripts).

Validation: `npm test` (7/7 suites green), `npx tsc --noEmit` (still strict-clean), `npm run build`.

### 13.08 / Aug 13, 2026 — Code review Phase 3 DONE (`strict: true` + error boundary)

Executing §15 Phase 3 (findings 11–12):

- **`tsconfig.json`** — `strict: true` enabled. **`npx tsc --noEmit` surfaced exactly 5 errors**, all fixed:
  - **`src/lib/storage.ts`** — 3× "possibly undefined" on `api.load_state()` / `save_state()` / `get_storage_info()`: the `DesktopApi` interface marked each method optional, but `macos/app.py`'s `Api` class always defines all five. Methods are now **required** on `DesktopApi` (absence of the bridge is modeled by `api?` on the window object); `getDesktopApi`'s `typeof load_state === 'function'` runtime guard unchanged.
  - **`src/views/LibraryView.tsx`** — (1) `language: langMatch ? book.language : …` — `book.language` is `string | undefined`, and TS can't narrow through the `langMatch` boolean; now `book.language || languages[0]?.id || 'en'`. (2) base-ui Select `onValueChange` passed raw `val` (`string | null`) into `newText.language` (`string`); now `val ?? newText.language` (clearing keeps the current selection).
- **`src/App.tsx`** — **minimal `ErrorBoundary` class** around `<AppContent />`: any render crash shows a styled "Something went wrong" screen with a **Reload** button instead of unmounting the whole app to a blank page (the §9 item 19 crash class). Logs to console via `componentDidCatch`.
- **`src/lib/srs.ts` + `src/lib/backup.ts`** — plain type imports → `import type` (see Phase 4 entry; same convention).

Validation: `npx tsc --noEmit` → exit 0 WITH `strict: true` (this was the phase's goal — it would have caught the Phase 1/2 bug classes at build time), all 5 pre-existing test suites pass, `npm run build` succeeds.

### 13.08 / Aug 13, 2026 — Code review Phase 2 DONE (consistency + dead-code sweep, verified in headless Chrome)

Executing §15 Phase 2 (findings 5–10 + the select-label bonus). All verified via a temporary CDP driver (19/19 checks against the real built app; driver + `dist/seed.html` removed after). Test-driver note: seed test data through a same-origin `seed.html` redirect page (writes localStorage then redirects to `/`) — the app's IndexedDB hydration clobbers direct localStorage seeding; and base-ui selects must be OPENED with an untrusted `.click()` (a trusted press+release opens on mousedown then dismisses on mouseup — the trigger sits outside the popup) but options CLICKED with trusted events (they ignore synthetic clicks).

- **`src/lib/status.ts`** — new `statusChartColors` (same hue families as `statusColors`, distinct shades so adjacent learning steps stay distinguishable in a pie): new `#E36F1C`, learning-1 `#F59E0B`, learning-2 `#EAB308`, learning-3 `#808000`, known `#22C55E`, ignore `#94A3B8`.
- **`src/views/StatsView.tsx`** — deleted the local `COLORS` palette (it contradicted the design system: `new`=blue, `learning-1`=yellow, `learning-2`=orange, `learning-3`=red — the pie was the ONE chart ignoring `status.ts`); pie cells now use `statusChartColors`. Dropped the dead `COLORS['ignore']` entry and the computed-but-never-rendered `activityData.learnedWords`.
- **`src/components/ui/select.tsx`** — **select triggers now show friendly labels, not raw values.** base-ui's `Select.Value` resolves text from the Root's `items`/`itemToStringLabel`; the `label` prop on `Select.Item` only feeds keyboard typeahead, so the port showed "all" / "20" / "es". The popup (and its items) is lazy-mounted — no eager registration — so the shadcn `Select` wrapper now derives value→label by WALKING its children element tree for `SelectItem` elements at render time (React elements exist whether or not the portal mounts them) and `SelectValue` renders through that map. Generic `Select<Value, Multiple>` keeps call-site value types. Element children (theme select's icon+text rows) still fall back to the raw value, unchanged. Verified: Review setup shows "All Languages" / "All Statuses" / "20 cards" and updates to "Spanish" after selection.
- **`android/app/src/main/res/drawable/ic_launcher_background.xml`** — deleted (unreferenced teal-grid template cruft; the adaptive icon uses `@color/ic_launcher_background`).
- **`src/components/ThemeProvider.tsx`** — `useTheme`'s throw was dead code (context defaulted to `initialState`, never undefined). Context now defaults to `undefined` so the guard is real; unused `initialState` removed.
- **`.gitignore`** — root `briklet-debug.apk` now ignored (was covered only inside `android/`).
- **`src/App.tsx`** — auto-backup effect: documented why `readingProgress` is deliberately omitted from the deps array (changes on every scroll save; would reset the 8s timer; stale positions are harmless since import never restores them).
- **`src/views/VocabularyView.tsx`** — sort is now numeric-aware for numeric keys (`updatedAt` compared as numbers, not strings).

Validation: `npm run lint`, `npm run build`, all 5 test scripts, CDP click-through 19/19.

### 13.08 / Aug 13, 2026 — Code review Phase 1 DONE (4 bugs fixed, verified in headless Chrome)

Executing §15 Phase 1 (from the GUIDELINES.md-driven review). All 4 fixes, then verified via a temporary CDP driver (17/17 UI checks pass in headless Chrome against the real built app — driver removed after the run, same pattern as prior temp scripts):

- **`src/views/SettingsView.tsx`** — danger-zone "Clear All Data" dialog: **Cancel button was inert** (uncontrolled Dialog, no onClick). Wrapped it in the existing `DialogClose` (imported from `../components/ui/dialog`) — same pattern the dialog's own X button uses. Verified: dialog closes on Cancel.
- **`src/views/ReviewView.tsx`** — 3 base-ui Selects passed raw state setters (`onValueChange={setLangFilter}` / `{setStatusFilter}` / `{setLimit}`) — the same latent strict-mode error class §9 item 18 fixed in VocabularyView (hidden because `strict` is off). Wrapped: `(val) => setLangFilter(val ?? 'all')` (status: `?? 'all'`, limit: `?? '20'`). Verified: choosing Spanish updates the trigger to `es`.
- **`src/App.tsx`** — command palette **text results never opened the text** (click/Enter just navigated to Library). `CommandPalette` gained an `onOpenText` prop (wired to `handleOpenText`); text-result click and Enter on a text result now open the text directly (Enter still prefers the first nav match). Verified: ⌘K → type → click result → Reading view opens.
- **`src/views/VocabularyView.tsx`** — empty-state `colSpan={7}` → `8` (table has 8 columns). Verified: empty state renders.
- **Test-driver notes (for future CDP runs):** the app's IndexedDB hydration clobbers seeded localStorage state — create test data through the UI instead; base-ui Select items ignore synthetic `.click()` (needs trusted CDP mouse events); the palette overlay (`fixed inset-0 z-[200]`) swallows trusted clicks if left open — close it (Escape) between test sections; the Library empty-state "Add Text" button collides with the dialog footer's — scope clicks to `[data-slot=dialog-content]`.
- **Bonus observation (not fixed, not in Phase 1 scope):** base-ui Select triggers show the raw VALUE ("all", "20", "es") instead of friendly placeholder/label text ("All Languages", "20 cards", "Spanish") — cosmetic; worth folding into Phase 2's consistency pass.

Validation: `npm run lint` (exit 0), `npm run build` (success), all 5 test scripts pass, CDP click-through 17/17.

### 13.08 / Aug 13, 2026 — Full code review (per GUIDELINES.md) + phased plan logged in §15

**User request: "check the GUIDELINES.md for you to review the whole code afterwards. Read the file and add plan with phases into handoff".** Read `GUIDELINES.md` (behavioral contract: state assumptions, simplicity first, surgical changes, goal-driven verification) and reviewed the entire codebase against it: `src/` (types, AppContext, all 8 lib modules, App shell, all 6 views, ChapterReader/WordAnnotationDialog/ThemeProvider, ui primitives), `macos/` (app.py, briklet_store.py, test_shell.py), `android/`, `scripts/`, and configs. No code changes in this pass (review only). Findings + phased plan: **§15 — Code Review**. Summary: codebase is in notably good shape — 2 real UI bugs, 1 latent strict-mode error class, dead code/inconsistencies, and robustness gaps, each with a verification step in the plan.

### 13.08 / Aug 13, 2026 — Android launcher icon: brand mark replaces the default Capacitor teal icon

**User report: "the apk doesn't have a logo for some reason"** — the Aug 13 branding work had covered web + macOS but never Android, so the APK shipped the default Capacitor icon (teal grid + logo, `#26A69A`).

- **`scripts/gen-android-icons.py` (new)** — one-shot generator (Pillow, run with `macos/.venv/bin/python`) that writes straight into `android/app/src/main/res/`:
  - **Legacy icons (API < 26):** `mipmap-{mdpi..xxxhdpi}/ic_launcher.png` + `ic_launcher_round.png` = `images/brand/icon-full.png` (full-bleed app-dark `#1A1A1F` + orange mark) at 48/72/96/144/192 px.
  - **Adaptive icons (API 26+):** `ic_launcher_foreground.png` per density (108/162/216/324/432 px canvases) = the logo mark (`images/brand/icon.png`) cropped to its content bbox (the raw source has asymmetric padding — 17% left / 4% top — which would have rendered the mark off-center), scaled to ~58% of the canvas (inside the circle-mask safe zone), centered on transparent.
  - `values/ic_launcher_background.xml` → `#1A1A1F` (the app dark token). Manifest already pointed at `@mipmap/ic_launcher`/`ic_launcher_round`, so no manifest change. (The teal-grid `drawable/ic_launcher_background.xml` is unreferenced template cruft — left in place.)
- **Rebuilt:** `./gradlew assembleDebug` → new `briklet-debug.apk` (5.2 MB) at project root. Verified the packaged `res/mipmap-xxxhdpi-v4/ic_launcher.png` is 192² with corner `(26,26,31)` = `#1A1A1F` and orange mark pixels at center.

### 13.08 / Aug 13, 2026 — Android debug APK built (`briklet-debug.apk`)

**User request: "I want an apk file".** First Android build on this machine — the whole toolchain was missing:

- **Toolchain installed (Homebrew, system-wide):** `openjdk@17` then `openjdk@21` (Capacitor 8 targets Java 21 — JDK 17 fails with `invalid source release: 21`) + `android-commandlinetools` cask (SDK root `/opt/homebrew/share/android-commandlinetools`). SDK packages via `sdkmanager`: `platform-tools`, `platforms;android-36` (matches `android/variables.gradle` compileSdk/targetSdk 36), `build-tools;36.0.0`. Licenses accepted.
- **🐛 FIXED — `android/gradle/wrapper/gradle-wrapper.jar` was CORRUPT** (truncated — central directory missing, `unzip -t` fails, `java -jar` → "Invalid or corrupt jarfile"). Replaced with the official jar from the Gradle repo (`raw.githubusercontent.com/gradle/gradle/v8.14.3/...` — version matches `gradle-wrapper.properties`).
- **Build env:** `android/local.properties` written with `sdk.dir=/opt/homebrew/share/android-commandlinetools` (gitignored); `JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`; `gradlew` chmod +x.
- **Pipeline:** `npm run build` (PWA precaches 12 entries) → `npx cap sync android` → `./gradlew assembleDebug --no-daemon` → **BUILD SUCCESSFUL**. `briklet-debug.apk` (4.9 MB) copied to project root; `apksigner verify` confirms the Android debug cert (installable by sideloading — "install unknown apps" permission needed on device).
- Note: `dist/` was rebuilt and `cap sync` updated `android/app/src/main/assets/public` (gitignored) — the APK embeds today's web build. To rebuild after web changes: `npm run build && npx cap sync android && cd android && ./gradlew assembleDebug`.

### 13.08 / Aug 13, 2026 — In-app logo: sidebar header now shows the brand mark (was a generic orange "B")

**User report (screenshot):** "why didn't you use our logo there" — the sidebar header still showed a generic orange circle with a white "B".

- **`public/logo.png` (new)** — `images/brand/icon.png` downscaled to 256px (29 KB; the 1254² source is 463 KB — too heavy for a 36px avatar). Added to `vite.config.ts` `includeAssets` so the PWA precaches it (offline-safe).
- **`src/App.tsx`** — the sidebar header's `<div>` avatar (orange circle + "B") replaced with `<img src="/logo.png" class="w-9 h-9 rounded-full object-cover">` next to the "Briklet" title.
- **Rebuilt everything:** `npm run lint` clean, `npm run build`, `Briklet.app` (PyInstaller — logo bundled in `webdist`, launch smoke-tested), and **`Briklet.dmg` re-created** with the updated app (styling AppleScript applied cleanly this time; checksum VALID).
- Note: the DMG and app are now current; the user's running vite dev server picks up the change on reload.

### 13.08 / Aug 13, 2026 — Notarization: DEFERRED (no Apple Developer account); full how-to logged in §10

**User request: "Make the DMG notarized so it can be shared without Gatekeeper warnings".** User decided to **skip for now** ("let's skip for now") and asked that all info be logged for later.

Machine state verified at the time: `xcrun notarytool` IS available (Xcode CLT 26.2); **0 codesigning identities** in the keychain (no Developer ID Application/Installer cert); app is ad-hoc signed (`TeamIdentifier not set`). The only blocker is the **paid Apple Developer account + certs** — Apple does not notarize without one. Full step-by-step (cert creation in Xcode → hardened-runtime re-sign → DMG sign → notarytool submit (API key or Apple ID auth) → staple → verify) is in **§10 — Notarizing the macOS app**. `macos/README.md` unchanged (its "not notarized — fine for personal use" note remains accurate).

### 13.08 / Aug 13, 2026 — Distributable DMG (`macos/dist/Briklet.dmg`)

**User request: "Now a dmg".** Built a drag-to-install disk image from the signed app:

- **Contents:** `Briklet.app` (signed build) + `/Applications` symlink + `.background/background.png` (brand `banner-wide.png` downscaled to 1024×683) + `.VolumeIcon.icns` (the app icon, with `SetFile -a C` custom-icon flag).
- **Layout (baked via Finder AppleScript into the image):** icon view, toolbar/statusbar hidden, window 1024×683, icon size 128, background picture set, app icon at {210,300} and Applications at {690,300}. (First attempt hit an AppleScript syntax error on the `background picture` coercion — applying the steps as separate `osascript` calls worked.)
- **Built:** `hdiutil create` RW → mount → style → `hdiutil convert` to UDZO. `hdiutil verify` → checksum VALID. 13.7 MB.
- **`macos/README.md`** — added the full DMG recipe (staging → UDRW → mount → Finder styling → UDZO convert).
- Verified: mounted and opened (volume shows the styled window). Not notarized — fine for personal use.

### 13.08 / Aug 13, 2026 — New logo/branding from user's images + macOS app now fully codesigned

**User request:** "I added images to images folder… tweak them colour-wise so it's like our application, and use it as logo and all that."

- **`images/`** — 3 ChatGPT-generated PNGs (added by user Aug 13). Analyzed: all orange-on-dark; the orange was off-brand (~#e04000–#e08000, fully saturated) and backgrounds pure black.
- **`images/brand/` (new)** — tweaked masters: `icon.png` (1254² square, the logo mark), `icon-full.png` (1024² full-bleed dark, for maskable/mac icon), `banner-wide.png` (1536×1024), `banner-alt.png` (1448×1086). **Tweak** (PIL, HSV): orange-family pixels remapped onto the exact brand `#E36F1C` (hue/sat/value normalized to the image's median orange, preserving shading gradients), near-black → app dark `#1A1A1F`. Originals untouched.
- **`public/`** — new icons: `favicon.png` (64), `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (filled-bg variant).
- **`index.html`** — favicon + apple-touch-icon now point at the PNGs; `theme-color` `#111111` → `#1A1A1F` (the app's real dark background token).
- **`vite.config.ts`** — PWA manifest icons: PNG entries (192 any / 512 any / 512 maskable) replacing the SVG; `theme_color`/`background_color` `#111111` → `#1A1A1F`; `includeAssets` updated.
- **macOS** — `macos/icon.icns` regenerated from `icon-full.png`; `Briklet.app` rebuilt (new icon + new webdist).
- **Signing RESOLVED:** the earlier "Sequoia seal fails" finding was wrong — the actual culprit was `com.apple.FinderInfo` on the `.app` bundle directory (Finder's custom-icon flag, added when Finder displays the bundle). It IS removable: `xattr -d com.apple.FinderInfo -r` + `xattr -cr` + `codesign --force --deep --sign -` → `codesign --verify --deep --strict` passes (**"satisfies its Designated Requirement"**). The app now ships fully sealed. README updated with the fix.
- **Verified:** `npm run build` (PWA precaches the new icons), PyInstaller rebuild, launch smoke test (alive 8s), bridge state-file write (673 B default state recreated after deleting it), new icons present in the bundle.

### 13.08 / Aug 13, 2026 — macOS app verified end-to-end (window, data folder, Settings in the shell)

**Validation run** on the packaged `Briklet.app` (user: "launch it and use it — check the window, data folder, Settings in the native shell"):

- **Launch:** the app boots, opens its window, and stays alive (20s+ probe); stable. (Note: the tool environment reaps backgrounded processes when a command ends — launches for inspection must be kept inside one command.)
- **Native data folder / bridge:** launching the frozen app created `~/Library/Application Support/Briklet/briklet_state.json` (673 B default state) — proving the real React → `window.pywebview.api` → Python → disk path inside the bundle (the same "app_persisted" assertion test_shell.py makes, now against the frozen binary).
- **Served build is current:** the app's local server (127.0.0.1:<random port>) serves the bundled `webdist`; the bundle contains today's language-code strings ("Already in use by", "Language Code (Optional)").
- **Settings UI:** driven via Chrome headless + CDP against the app's served URL (temp `tmp-cdp-check.mjs`, since removed): clicked the sidebar Settings button → full Settings renders (heading, Languages, Anki Export, Data & Storage, Data Management). With a mocked `window.pywebview.api` injected pre-load, the **desktop** Data & Storage card renders with the real path, size, **Change Folder…** and **Show in Finder** buttons. (The mock only simulates the bridge for the UI check — the real bridge itself was already proven via the state-file write.)
- Cleanup: temp script + Chrome profiles removed; no stray Briklet processes; the app's real data folder now exists at `~/Library/Application Support/Briklet/` with default state.

### 13.08 / Aug 13, 2026 — macOS Application bundle (`Briklet.app` via PyInstaller)

**User request: "I want a macOS Application!"** — a real double-clickable `.app`. Built and verified on this Mac (arm64, macOS 15.x):

- **`macos/app.py`** — `DIST_DIR` is now **frozen-aware**: when frozen by PyInstaller it serves the bundled web build from `sys._MEIPASS/webdist` (shipped via `--add-data "../dist:webdist"`); the dev path (`../dist`) is unchanged. The README's old recipe was actually broken — the old `DIST_DIR` computed `Contents/dist` inside a frozen bundle and the app would have 404'd.
- **`macos/icon.icns` (new, checked in)** — generated from `public/icon.svg` (qlmanage 1024px render → sips 10-size iconset → `iconutil`).
- **`macos/README.md`** — packaging section rewritten with the working recipe (build web → pip install pyinstaller → PyInstaller flags incl. `--osx-bundle-identifier com.briklet.app`) + the Sequoia signing caveat; the stale "iOS home-screen icon gap" bullet updated (`.icns` now exists).
- **Build command used:** `macos/.venv/bin/python -m PyInstaller --noconfirm --clean --windowed --name Briklet --icon icon.icns --add-data "../dist:webdist" --osx-bundle-identifier com.briklet.app app.py` → `macos/dist/Briklet.app` (PyInstaller's own dist dir, separate from the repo-root web build).
- **Verified:** main executable is ad-hoc signed (`codesign -dv` → `Signature=adhoc`, required to run on Apple Silicon); the app **launches** both by running the binary directly AND via `open`/double-click (smoke-tested: window opened, stayed alive, then killed).
- **Known limitation (documented in README):** macOS 15.6 adds the `com.apple.provenance` xattr to every Terminal/CLI-created file; it's **unremovable** (`xattr -d` returns 0 but the attr reappears) and makes `codesign` reject the final **bundle-seal** step ("resource fork… detritus not allowed"). Cosmetic for local personal use — the binary itself is validly signed and Gatekeeper sealing only applies to quarantined/downloaded apps. A fully-sealed build needs a non-Terminal build context or a real Developer ID cert.

### 13.08 / Aug 13, 2026 — macOS shell verified end-to-end (pywebview bridge)

- **`macos/.venv` set up** (Python 3.12) with `pywebview 6.2.1` from `requirements.txt` — this resolves the "pywebview not installed" caveat in the desktop-shell entry below.
- **`macos/test_shell.py`** (written by the crashed session, never logged or run until now): boots the real server + `Api` bridge in a HIDDEN pywebview window against a **temp** data dir (real data untouched), then asserts: SPA actually loads (`#root` present, `document.title == "Briklet"`), `window.pywebview.api` bridge is injected, the running app persisted its boot state through the bridge (proves the real hydration path), and a JS-initiated `save_state` lands in the data file — the full JS → bridge → Python → disk round-trip. `store.default_data_dir` is rebound to the temp dir (module-level, same trick the store self-test uses).
- **Verified on this Mac — both pass:** `macos/.venv/bin/python test_shell.py` → `shell test OK — SPA loads, bridge injected, JS->disk round-trip works` (title 'Briklet', temp dir path, exit 0); `macos/.venv/bin/python briklet_store.py` → `briklet_store self-test OK`.
- The desktop-shell caveat below ("bridge itself is untested end-to-end until the shell is run on a Mac") is now **resolved** — the only remaining manual step is the user launching the shell itself (`python app.py`) for a visual check.

### 13.08 / Aug 13, 2026 — Language short codes: duplicate guard + edit the code of existing languages

**User request (follow-up to the language-code feature):** (1) warn when an added language's short code is already in use; (2) allow editing the short code of existing languages (add-only was a gap).

- **`src/lib/languages.ts` (new)** — pure helpers, same pattern as `vocab.ts`: `normalizeLanguageCode` (trim → lowercase → `_`→`-` → strip non-`[a-z0-9-]`; `null` when nothing usable), `deriveLanguageId(name, code?)` (short code wins, else name-derived kebab — now shared by add + edit), and `applyUpdateLanguage(languages, texts, vocabulary, id, changes)` — the edit transition: name/URL-only edits keep the id; renaming the CODE re-keys every `${word}_${oldId}` vocabulary entry to `${word}_${newId}` (language field updated, all other fields preserved) and re-tags texts, in ONE atomic state change (a vocabulary can never be half-migrated). Returns `null` (no-op) when the language is missing or the new id collides with another configured language.
- **`src/context/AppContext.tsx`** — `addLanguage` now uses `deriveLanguageId` and no-ops when the id already exists (safety net behind the UI warning); new `updateLanguage(id, changes)` action delegates to `applyUpdateLanguage`.
- **`src/views/SettingsView.tsx`** — **Add Language dialog:** live warning under the code field when the effective id is taken (*"Already in use by \"X\" — pick a different code"*); Add button disabled while the name is empty or the id duplicates. **Each language row gained a pencil button** → Edit dialog (name/code/URL pre-filled; same duplicate guard excluding the language being edited; Save disabled on collision); saving a code change shows a toast with the retagged word count (e.g. *"Renamed Italian → ita — 12 words retagged"*). Editing is available even for the last remaining language (delete stays disabled at 1).
- **Tests:** `npm run test:languages` (`scripts/test-languages.mjs`) — code normalization (trim/lowercase/underscore→hyphen/invalid-strip/fallback), name-only edits keep id + preserve untouched URL, rename migrates vocab + texts atomically with fields preserved, other-language entries untouched, duplicate-id and unknown-language guards return `null`.

Validation: `npm run lint`, `npm run build`, `npm run test:books`, `npm run test:chapter`, `npm run test:phrases`, `npm run test:vocab`, `npm run test:languages` — all pass.

### 13.08 / Aug 13, 2026 — Add-language dialog accepts a short code (en, ru, fr, ua …)

**User request:** when adding a language, also allow entering its short form so words get tagged with a real code instead of a name-derived slug.

- **`src/views/SettingsView.tsx`** — the "Add New Language" dialog gained a **"Language Code (Optional)"** input (placeholder `e.g., it, fa, ua`) with hint text: *"Short form used to tag words (e.g. `{word}_it`). Leave empty to derive from the name."* `handleAddLanguage` passes it through as the third arg.
- **`src/context/AppContext.tsx`** — `addLanguage(name, dictionaryUrlTemplate?, code?)`: the supplied short code is normalized (trim → lowercase → strip non-`[a-z0-9-]`) and used as the language **`id`** — vocabulary keys are `${word.toLowerCase()}_${language}`, and texts/reading/Review/Stats/Anki all key off `id`, so the short form flows through everywhere automatically. Empty/garbage code falls back to the old name-derived kebab-case id.
- **`src/types.ts`** — unchanged by design: the short form IS the `id`; `LanguageConfig` needs no separate `code` field.
- Note: this source change was written at ~11:20 but the session died before validation/logging (the crash that left this entry unwritten); lint + build + tests were run to close it out.

Validation: `npm run lint`, `npm run build`, `npm run test:books`, `npm run test:chapter`, `npm run test:phrases`, `npm run test:vocab` — all pass.

### 13.08 / Aug 13, 2026 — macOS desktop shell (Python + pywebview) + Settings "Data & Storage"

**User decision (confirmed Aug 13): stay local-only for now; a proper backend comes later** (logged in §13 Storage). Also confirmed: the macOS app is **Python + pywebview** (user's choice — lighter than Electron, uses the system WKWebView; PyInstaller for packaging), and Settings should show the data folder **and let the user change it** (adopt-or-migrate, see below).

- **`src/lib/storage.ts` (new)** — unified persistence facade. Same `loadState`/`saveState` surface, two backends picked at runtime: **browser** (IndexedDB + localStorage via `db.ts`, unchanged) and **desktop** (pywebview bridge `window.pywebview.api`). Plus `getStorageInfo()` (kind/path/file/sizeBytes), `chooseDataFolder()`, `revealInFinder()`, `isDesktop()`. Browser info uses `navigator.storage.estimate()` (guarded — WKWebView lacks it).
- **`src/context/AppContext.tsx`** — persistence now routes through the facade; new `flushNow()` (awaited immediate write) used before switching the desktop data folder so Python's copy is guaranteed current (normal persistence is debounced 500 ms).
- **`src/main.tsx`** — PWA service-worker registration skipped when `isDesktop()` (WKWebView has no service workers; localhost server, not installed PWA).
- **`src/App.tsx`** — daily auto-backup download gated off on desktop (the data folder IS the backup; WKWebView can't trigger browser-style downloads).
- **`src/views/SettingsView.tsx`** — new **"Data & Storage"** card (between Anki Export and Data Management): shows the storage location (desktop: real `path/file` in mono; web: "This browser (IndexedDB + localStorage)"), size used, and desktop-only **"Change Folder…"** (native picker → `flushNow()` → Python adopt-or-migrates → toast → `location.reload()` so every module reads the new location) + **"Show in Finder"**.
- **`macos/` (new)** — `briklet_store.py` (pure stdlib, no webview import: atomic tmp-write + rename; default `~/Library/Application Support/Briklet`; `change_data_folder` **adopts** an existing state file or **copies** the current one, choice persisted in `config.json` next to the default folder; writability probe; self-test `python3 macos/briklet_store.py`), `app.py` (pywebview shell: serves `dist/` on `127.0.0.1:<random port>` — Vite's absolute `/assets/` paths break file:// — `Api` class exposed via `js_api` = `window.pywebview.api.*`, `webview.start(private_mode=False)` so the localStorage mirror survives relaunches, `OPEN_EXTERNAL_LINKS_IN_BROWSER` default keeps dictionary links out of the webview), `requirements.txt` (`pywebview>=5.0`), `README.md` (run + PyInstaller packaging + known limitations).
- **Known desktop limitations:** no SW/offline-PWA story; manual Export Backup download also won't work in the shell (copy `briklet_state.json` instead); PyInstaller `.app` is unsigned (Gatekeeper "Open anyway").

Validation: `npm run lint`, `npm run build`, all 4 test scripts, `python3 macos/briklet_store.py` self-test + `py_compile` — all pass. (pywebview was installed into `macos/.venv` and the bridge is now verified — see the entry above.)

### 13.08 / Aug 13, 2026 — Aug 11 deferred items shipped (bugs 13–19 + features A/B)

**All deferred bugs and features from Aug 11 were implemented (details in §9 + §13).**

- ✅ **19 — Vocab "…" menu crash FIXED.** `VocabularyView` wraps the dropdown content in `DropdownMenuGroup` (base-ui `Menu.GroupLabel` requires a `Menu.Group` ancestor — the crash root cause). Select `onValueChange` handlers wrapped (`(val) => set…(val ?? 'all')`).
- ✅ **18 — strict-mode TS errors FIXED.** `ReadingView` keyboard effect guards `if (!text) return;` + optional-chained deps; `VocabularyView` Select handlers typed. (`strict` still off, but those were the flagged lines.)
- ✅ **15 — hover over 'ignore' words FIXED (both readers).** `status === 'ignore'` is treated as unannotated for the tooltip + rect read (`hoverShown` gate); click / long-press / quick-status unchanged.
- ✅ **A — Stats pie excludes 'ignore' FIXED.** `statusData` memo drops `item.status === 'ignore'`; top stat cards / totals unaffected.
- ✅ **B — Library card redesign DONE.** Progress moved out of `CardHeader` into its own section behind a `flex-1` spacer (anchored at the bottom of every card, aligned across the grid); bar thickened to 10 px (`[&_[data-slot=progress-track]]:h-2.5`); Continue button is now `h-11` full-width in the `CardFooter` (border-t + muted bg, orange outline #E36F1C), clearly secondary to "Add New Text".
- ✅ **14 — paged status colors FIXED.** The coloring effect's deps now include `dims` — the full pass re-runs once the paged sheet renders (previously it ran once on mount against an empty container and never again). Diff optimization for later vocab changes retained.
- ✅ **16 — hover flicker FIXED (both readers).** Tooltip requires a ~120 ms hover-intent timer (`hoverIntent`); `hoverRect` is memoized + intent-gated so word-to-word sweeps / page turns / vocab saves don't re-read the rect (each read is a full layout pass in paged mode); the tooltip uses a stable `key` so moving between adjacent words updates in place instead of re-running the enter/exit fade per word.
- ✅ **17 — paged left-edge drift FIXED (root cause found + verified in headless Chrome).** The sheet was `width: max-content` — CSS multicol sizes its columns from the content's max-content (intrinsic) width, so a wide image OR a long sentence makes **every** column wider than pageW, and the transform step (`pageW + PAGE_GAP`) drifts right each turn. Now `width: 100%` (definite) pins columns to exactly pageW; `.reader-prose img` clamps to the column via `--briklet-col-w` (set on the sheet) so wide images stay inside their column; `pre` now wraps (`pre-wrap`). Verified in headless Chrome: hostile content (807 px max-content lines + 900 px image) lays out at exact 582 px pitch, 0 drift, exact pageCount.
- ✅ **13 — Chapters popover transparency FIXED.** Root cause: the ScrollArea viewport is `size-full` (h:100%), but the root's height is content-driven (`max-h` only) → the viewport stays content-height and paints lower list items past the popup's solid background, letting the book text show through. Fix: the max-height now applies to the VIEWPORT itself (`[&_[data-slot=scroll-area-viewport]]:max-h-[50vh]`), plus `overflow-hidden bg-popover` on the ScrollArea root and `overflow-hidden` on the popup.

Validation: `npm run lint`, `npm run test:books`, `npm run test:chapter`, `npm run build` all pass.

### 13.08 / Aug 13, 2026 — multi-word phrases + true root cause of the paged color bug

**New feature: multi-word phrases** (user request — "vor allem", phrasal verbs):
- `src/lib/phrases.ts` — `isPhrase` / `phraseParts` / `phraseCandidates` / `findPhraseMatches` (fuzzy word-token matching, case/punctuation-insensitive, paragraph-break + `<br>`/`<img>` boundaries respected, longest-match, greedy run claiming) + `collectDomTokens` (TreeWalker over the injected chapter DOM) + `applyPhraseMarks` (sets/clears `data-phrase` on `span[data-word]`, returns only spans whose membership changed).
- A phrase is just a `WordAnnotation` whose `word` has spaces (key stays `word_language`) — review/SRS/stats/Anki all work automatically. Status colors read `data-phrase` first (phrase wins over single words); phrase runs get `reader-word-phrase` / `token-phrase` (dotted underline + `box-decoration-break: clone` so the underline runs through wrapped lines).
- **ReadingView (token mode):** token stream grouped into runs (text / single word / whole phrase); a saved phrase renders as ONE interactive unit (hover tooltip, click, long-press quick-status, right-click known, keyboard `1/2/3/k/i` all target the phrase). **Drag-select** (mouse/pen): drag across a contiguous word range → orange `token-selected` highlight → annotation dialog opens pre-filled with the phrase; touch keeps the long-press menu.
- **ChapterReader:** `applyPhraseMarks` in the coloring effect (full + diff paths); all handlers resolve `data-phrase` via `wordFromSpan`. **Drag-select** on the injected DOM spans (`reader-word-selected` highlight); in paged mode a drag that starts ON A WORD selects (page swipes remain for background drags + touch).
- **VocabularyView:** "Add Word / Phrase" button + dialog (word/language/translation); phrase entries show a small "phrase" badge.
- **StatsView:** new "Phrases" stat card (grid → 5 cols).
- **Tests:** `npm run test:phrases` (`scripts/test-phrases.mjs` — matching, longest-match, paragraph/br/img boundaries, DOM marking add/remove, per-language scoping).

**🐛 REAL root cause of bug 14 found (paged status colors) — a React 19 footgun:** the sheet's `dangerouslySetInnerHTML={{ __html: wrappedHtml }}` was an INLINE OBJECT LITERAL. React's `updateProperties` compares that prop by identity (`propKey !== lastProp`) and re-applies `innerHTML` whenever it differs — a fresh object per render means ANY re-render (pageCount update, `document.fonts.ready` re-measure, …) re-parsed the whole chapter and wiped every DOM mutation (status colors, data-phrase, className). The earlier "add dims to deps" fix only made colors flash in before the next re-render wiped them. **Fix: memoize the object** — `const sheetHtml = useMemo(() => ({ __html: wrappedHtml }), [wrappedHtml])` — so innerHTML is untouched between renders and the effect's DOM work persists. Verified in headless Chrome: colors + phrase marks survive re-renders in paged mode. Same fix applied to the scrolled-mode content div.

**Verified in a real browser (headless Chrome via CDP):** token reader — saved phrase renders as one unit (both "vor allem" and capitalized "Vor allem"), dialog opens pre-filled on click; chapter reader (paged) — 4 spans carry `data-phrase`, phrase spans colored orange (learning-1) with `reader-word-phrase`, "kommt" stays green (known), click inside the phrase opens the phrase dialog, hover shows the phrase tooltip.

Validation: `npm run lint`, `npm run test:books`, `npm run test:chapter`, `npm run test:phrases`, `npm run build` all pass.

### 13.08 / Aug 13, 2026 — free-typed parent words now resolve to REAL vocabulary entries

**Bug (user report):** typing a parent word that doesn't exist yet (e.g. `Vorgänge` → parent `Vorgang`, while `Vorgang` isn't in the dictionary) made the UI show `Parent: Vorgang` — implying a real lemma link — but it was stored as an unconnected string. When `Vorgang` later appeared in a text it showed as an unknown word.

**Fix (auto-create/resolve the canonical entry):**
- **`src/lib/vocab.ts` (new)** — pure state transitions extracted from `AppContext`: `applySaveWord` / `applyDeleteWord`. `applySaveWord` now resolves free-typed parents: if the parent key (`${parent.toLowerCase()}_${language}`) has no entry, it **auto-creates one** inheriting the child's status (so the lemma and its inflected forms read as the same "family" in the text) and stores the child's `parentWord` trimmed. An **existing** parent is left untouched (no duplicate, its own state/identity preserved) — later occurrences of it resolve to that same entity. Self-parents create nothing extra; status-only/quick-status saves (no `parentWord` field) never touch the parent entry or link.
- **`src/context/AppContext.tsx`** — `saveWord`/`deleteWord` now delegate to the pure functions (same behavior as before, plus the parent resolution).
- **`src/components/WordAnnotationDialog.tsx`** — live hint under the Parent Word field: *"Linked to an existing dictionary entry"* vs. *"Not in your dictionary yet — it will be added and linked when you save"* (orange), so a typed parent can never silently look linked.
- **Tests:** `npm run test:vocab` (`scripts/test-vocab.mjs`) — parent auto-create + status inheritance, existing-parent preservation/no-duplicate, quick-status no-op, trim, self-parent, phrases-as-parents, save/delete merge basics.

**Verified in a real browser (headless Chrome, UI-driven):** Vorgänge → Learning 1 → typed parent `Vorgang` → hint shown → save → `vorgang_de` auto-created with `status: learning-1`, `vorgänge_de.parentWord = "Vorgang"`, and the later `Vorgang` occurrence in the reader is colored learning-1 (`bg-[#E36F1C]`).

Validation: `npm run lint`, `npm run test:books`, `npm run test:chapter`, `npm run test:phrases`, `npm run test:vocab`, `npm run build` all pass.

### 11.08 / Aug 11, 2026 — performance + paged padding

### Performance — reading large books (Russian "Three Musketeers"-sized texts)

- ✅ **`src/lib/chapterHtml.ts` — `wrapWordsInHtml` rewritten as string building.** Word spans are emitted as HTML strings and parsed once per text node (`esc()` for non-word runs) instead of per-word `createElement`/`replaceChild` (tens of thousands of DOM calls on a big chapter). Same output — tests confirm.
- ✅ **`src/lib/books.ts` — new `chunkPlainText(content, title)`.** Oversized plain pastes auto-split into chapters at paragraph boundaries (~`MAX_CHAPTER_CHARS` = 28 KB, hard-split fallback, `Part N` titles) so they open in the bounded paged chapter reader instead of a 100k+ word-span token stream.
- ✅ **`src/views/LibraryView.tsx` — auto-chunk on save.** Oversized plain texts get chunked on new adds AND on content edits; edited book content drops its (now-stale) chapters/fonts.
- ✅ **`src/context/AppContext.tsx` — load migration + debounced persistence.** `normalizeState` (runs on boot and JSON import) re-chunks existing oversized chapter-less texts, so already-imported books get fixed without re-importing. **State persistence is now debounced** (500 ms coalesce; synchronous flush on `pagehide`/`beforeunload`/`visibilitychange`) — previously EVERY page turn / scroll save / annotation serialized the entire library (books + chapters + images + fonts, multiple MB) to IndexedDB **and** localStorage on the main thread.
- ✅ **`src/components/ChapterReader.tsx` — hover + coloring perf.** The hover tooltip's `getBoundingClientRect()` is only read for annotated words (no full-chapter layout pass per hover); status coloring is diff-based — a full `querySelectorAll` + re-class pass only when the chapter DOM is replaced (first mount / new chapter / mode switch), otherwise only spans whose word's status actually changed.
- ✅ **Tests:** `scripts/test-books.mjs` extended with `chunkPlainText` assertions (paragraph split, hard-split fallback, idempotency).

### UI fix — paged reader page padding

- ✅ **`src/components/ChapterReader.tsx` — text no longer sits flush against / overflowing the paged page border.** The page card now has inner padding (`PAGE_PADDING = 28`), and the multicol geometry is re-keyed to the inner width via a shared `pageInnerW()` helper (used identically by `columnWidth`, the page-turn `translateX` step, and `measurePages`' pageCount) so the three can't drift. This fixes the border-vs-text mismatch when resizing the window / changing font size. **Verified in a real browser:** 28 px padding computed, first word ~32 px inside the top border, last word ~40 px inside the bottom, page count re-measures on resize, page turns land correctly. (Temporary `public/seed.html` test artifact removed.)

### Deferred / logged for later (see §9 items 13–18 and §13)

- 🐛 Nav overlay transparency (ChapterReader "Chapters" popover), 🐛 book-reader status colors not applied in paged mode (root cause found), 🐛 hover should skip 'ignore' words, 🐛 word flicker on hover, 🐛 paged left-edge drift on page turns, 🐛 IDE strict-mode TS errors (`ReadingView` Ln 73; `VocabularyView` Ln 147/160 — hidden because `strict` is off).
- 🎨 Deferred feature requests: Stats "Vocabulary Distribution" graph should exclude ignored words; **Library card redesign** (full brief logged: anchored progress at bottom, thicker progress bar, Continue button in a defined footer, uniform card structure — orange **confirmed #E36F1C**, not #f46700).

### Validation

- ✅ `npm run lint` (tsc --noEmit), `npm run test:books`, `npm run test:chapter`, `npm run build` — all pass after every change set today.

---

## 1. What is Briklet?

A **client-side language learning tool** for building vocabulary through reading. Users paste foreign-language texts **or import `.epub`/`.fb2` books** (title/author/language auto-filled), read them with inline word annotations, and build a vocabulary deck they can review (SM-2 spaced repetition) and export to Anki.

- **Everything runs in the browser. No backend.** All data lives in `localStorage`.
- Ships as a **PWA** (Vite + React + `vite-plugin-pwa` — installable + offline) and has a **Capacitor Android** wrapper (`com.briklet.app`).

---

## 2. Quick Start

```bash
npm install
npm run dev        # Vite dev server on port 3000 (LAN-accessible, --host=0.0.0.0)
npm run build      # Production build → dist/
npm run preview    # Preview the production build
npm run lint       # TypeScript typecheck only (tsc --noEmit)
npm run test:books   # Book-import parser smoke test (self-generating EPUB/FB2 fixtures)
npm run test:chapter # Chapter-reader pipeline test (DOMPurify sanitize + word wrapping)
npm run test:vocab   # Vocabulary state transitions (saveWord/deleteWord, parent auto-resolution)
npm run test:languages # Language short codes + code-rename migration
npm run clean        # rm -rf dist
```

- **Tests:** `test:books` (parser) + `test:chapter` (reader HTML pipeline) — Node 23.6+/25 runs TS directly via type-stripping; `linkedom` provides `DOMParser` for parsing tests, `jsdom` is the DOMPurify-supported DOM for the sanitize/wrap tests.

- **Env vars:** none required. (`.env.example` is a leftover template and is not consumed by the app.)
- **Android:** Capacitor project in `android/`. `npx cap sync` + `npx cap open android` after building.

---

## 3. Tech Stack

| Layer | Choice |
|---|---|
| Framework | React 19 + TypeScript (`strict: true`, `noUnusedLocals/Parameters` on) |
| Build | Vite 6 (`@tailwindcss/vite` plugin, `@` alias → `src/`) |
| Styling | Tailwind CSS v4 + `shadcn` (Base UI) + `tw-animate-css` |
| UI primitives | `@base-ui/react` (button, input, dialog, select, popover, slider, menu, etc.) — `src/components/ui/*` are shadcn-generated |
| Animation | `motion` (framer-motion successor) |
| Charts | `recharts` |
| Utils | `uuid`, `date-fns`, `clsx` + `tailwind-merge` (`cn()`) |
| Mobile | Capacitor 8 (Android only so far) |
| PWA | `vite-plugin-pwa` (autoUpdate, SVG icons, offline) |
| Book import | `@zip.js/zip.js` (`lib/zip-native.js` — native DecompressionStream, no wasm/worker assets) — BSD-3-Clause |
| Sanitization | `dompurify` (MIT) — explicit tag allowlist + img→alt hook for chapter HTML |
| Tests | `linkedom` (dev) + `jsdom` (dev, DOMPurify's supported Node env) + `scripts/test-books.mjs` + `scripts/test-chapter.mjs` |
| Fonts | Geist Variable (`@fontsource-variable/geist`) |

---

## 4. Architecture & File Map

```
src/
├── main.tsx                        # Entry: StrictMode → App
├── App.tsx                         # App shell: sidebar, header, view router, CommandPalette, Toasts, ⌘K
├── types.ts                        # ALL domain types (single source of truth)
├── index.css                       # Tailwind v4 theme, CSS vars, Apple-inspired utilities
├── context/
│   └── AppContext.tsx              # Global state: texts, vocabulary, languages, settings + CRUD + localStorage
├── components/
│   ├── ThemeProvider.tsx           # light/dark/system theme on <html> class
│   ├── WordAnnotationDialog.tsx    # Shared annotation dialog (token reader + chapter reader)
│   ├── ChapterReader.tsx           # Chapter reader: sanitized HTML, word wrapping, TOC, prev/next
│   └── ui/                         # shadcn primitives (button, card, dialog, select, table, ...)
├── lib/
│   ├── utils.ts                    # cn() class combiner
│   ├── backup.ts                   # downloadBackup / getLastBackupTime (auto + manual backup)
│   ├── srs.ts                      # SM-2 scheduling: applySrs / isDue
│   ├── status.ts                   # Shared status maps: labels/colors/reading-colors/dots/order
│   ├── vocab.ts                    # Pure saveWord/deleteWord transitions (parent-word auto-resolution)
│   ├── sanitize.ts                 # DOMPurify wrapper for untrusted chapter HTML (img→alt hook)
│   ├── chapterHtml.ts              # wrapWordsInHtml: word-wraps chapter HTML into data-word spans
│   └── books.ts                    # Book import parser: parseBookFile (EPUB + FB2) + per-chapter HTML
├── scripts/
│   ├── test-books.mjs              # Parser smoke test (`npm run test:books`)
│   ├── test-chapter.mjs            # Sanitize + word-wrap pipeline test (`npm run test:chapter`)
│   └── test-vocab.mjs              # Vocab transitions + parent auto-resolution (`npm run test:vocab`)
```
└── views/                          # One file per screen (no router lib — state-based switching)
    ├── LibraryView.tsx             # Text library grid + add/delete/search + progress %
    ├── ReadingView.tsx             # Tokenized reading surface + word annotation + display settings
    ├── VocabularyView.tsx          # Filterable/sortable vocab table + Anki CSV export
    ├── ReviewView.tsx              # Flashcard review sessions (flip cards, correct/incorrect queue)
    ├── StatsView.tsx               # recharts dashboard (distribution, activity, growth)
    └── SettingsView.tsx            # Theme, languages, Anki fields, data import/export/clear
```

**Routing:** No router library. `AppContent` holds `currentView` state and renders the matching view; "reading" additionally requires `selectedTextId`. Command palette and sidebar both navigate by setting this state.

---

## 5. Data Model (`src/types.ts`)

```ts
type LearningStatus = 'new' | 'learning-1' | 'learning-2' | 'learning-3' | 'known' | 'ignore';

interface WordAnnotation {
  id: string; word: string; translation: string; definition?: string;
  imageUrl?: string; tags: string[]; status: LearningStatus; language: string;
  sourceTextId?: string; parentWord?: string;   // lemma/base-form link (e.g. "hatte" → "haben")
  repetitions?: number; interval?: number;      // SRS (SM-2): consecutive-correct count, days till next review
  easeFactor?: number; dueAt?: number;          // SRS: easiness factor (2.5 default, 1.3 floor), epoch ms next-due
  lastReviewedAt?: number;                      // SRS: epoch ms of last review answer
  createdAt: number; updatedAt: number;         // epoch ms
}

interface BookChapter { id; title; html }               // sanitized-at-render per-chapter HTML
interface TextContent { id; title; content; language; sourceUrl?;
  format?; fileName?; author?; coverUrl?; chapters?: BookChapter[]; createdAt; updatedAt }
// format: 'text' (default) | 'epub' | 'fb2' — chapters only for imported books; `content` stays as fallback
// coverUrl: downscaled data URL of the book cover (imported books, see lib/images.ts)
interface ReadingProgress { chapterIndex; scrollTop; updatedAt }
// chapterIndex: -1 = flat/token mode, >= 0 = chapter reader index
interface LanguageConfig { id; name; dictionaryUrlTemplate? }   // '{word}' placeholder
interface AppSettings {
  fontSize; lineHeight;
  ankiExportFields: { definition; imageUrl; tags; sourceText }  // all boolean
}
interface AppState {
  texts: TextContent[];
  vocabulary: Record<string, WordAnnotation>;   // KEY = `${word.toLowerCase()}_${language}`
  languages: LanguageConfig[];
  settings: AppSettings;
  readingProgress: Record<string, ReadingProgress>; // textId → last position (resume-on-open)
}
```

### Persistence (`AppContext.tsx`)
- Single `localStorage` key: **`briklet_app_state`**.
- State initialized lazily from storage with defaults (4 seed languages: en/es/fr/de with dictionary URL templates).
- Every state change is written back wholesale via `useEffect` on `[state]`. Fine at this scale; no schema versioning/migration yet.

### Context API (`useApp()`)
`addText`, `updateText`, `deleteText`, `saveWord(word, language, partial)`, `deleteWord(word, language)`, `updateSettings(partial)`, `addLanguage(name, urlTemplate, code?)` (optional short code becomes the language id; duplicate id = no-op), `updateLanguage(id, {name, code?, dictionaryUrlTemplate?})` (code rename re-keys vocabulary + re-tags texts), `deleteLanguage(id)`, `importState(state)`, `resetData()`, `saveReadingProgress(textId, chapterIndex, scrollTop)` — plus all raw state. State persists to `localStorage` automatically via effect. `readingProgress` is **deliberately NOT restored** from JSON backups (positions would be stale against restored content — SettingsView import passes `readingProgress: {}`).

---

## 6. App Shell (`App.tsx`)

- **Layout:** fixed frosted-glass sidebar (collapses to overlay on mobile) + sticky header + animated view transitions (`AnimatePresence`).
- **View router:** state-based `switch` in `renderView()`. `onOpenText(id)` → sets `selectedTextId` + `currentView='reading'`.
- **Command Palette:** `⌘K` / `Ctrl+K`, searches nav items + text titles; `Esc` closes.
- **Toast system:** local `ToastProvider` + `useToast()` hook (exported from `App.tsx`) — success/error/info pills, auto-dismiss 3s, `addToast` memoized with `useCallback`. **Used by LibraryView, VocabularyView, SettingsView, and the auto-backup.**
- **Auto-backup:** `src/lib/backup.ts` — `downloadBackup(state)` (JSON → `briklet_backup_YYYY-MM-DD.json`, records `briklet_last_backup_ts`) + `getLastBackupTime()`. AppContent auto-downloads **max once per 24h**, debounced 8s after last activity, with an info toast. Manual export in Settings uses the same helper.
- **Theme:** `ThemeProvider` (`briklet-theme` storage key) + header toggle button.
- **Keyboard shortcuts:** `⌘K` palette; `Esc` closes palette.

---

## 7. Views — Responsibilities & Key Details

### LibraryView
- Grid of text cards: language badge (+ EPUB/FB2 format badge for imported books), title, author (imported books), snippet, progress bar, "Read Now", hover-reveal edit (pencil) + delete buttons.
- **Book import:** "Import File" button + hidden `<input type=file accept=".epub,.fb2">` (spinner while parsing) + **drag-drop** anywhere on the page (depth-counter, dashed outline). On success the add/edit dialog pre-fills with parsed title/content/language (auto-detected; toast if the language isn't configured)/author/fileName/format. Parses via `parseBookFile` (`src/lib/books.ts`).
- Add/Edit Text dialog: one controlled dialog in dual mode (`editingText` state) — add resets the form, edit pre-fills it and saves via `updateText(id, partial)`.
- **Delete confirmation + opt-in cascade:** the trash button opens a confirm dialog (`textToDelete` state) — "Delete this text? ..." — with Cancel (`autoFocus`, safe default) + destructive Delete; Escape/overlay/X cancel safely. When the text has word annotations, a **"Also delete its N word annotations"** checkbox appears (default unchecked — vocabulary is preserved unless you opt in); checking it calls `deleteText(id, { cascadeVocab: true })`.
- **Progress** = % of unique words in the text (case-insensitive, unicode-aware tokenization) that have a non-`ignore` annotation for the text's language.
- Add Text dialog (title/language/source URL/content), search filter, delete with toast.

### ReadingView  ← core feature
- **Chapter mode:** if `text.chapters?.length` → renders `<ChapterReader>` (see below) instead of the flat token view; the header + display-settings popover + annotation dialog are shared by both modes.
- Tokenizes `text.content` into words/non-words via `/[\p{L}\p{M}]+/gu` (unicode-aware).
- Each word span: click → annotation dialog; hover → tooltip (pointer-events-none); **right-click → mark 'known'** instantly; **long-press (~450ms) → quick-status menu** (touch + mouse; menu closes on tap-away or scroll).
- **Keyboard quick-status:** while a word is hovered (desktop only), press `1`/`2`/`3`/`k`/`i` → learning-1/2/3/known/ignore.
- Annotation dialog: translation, definition, status grid, image URL, parent word (with `<datalist>` suggestions from existing vocab), comma-separated tags, dictionary link (opens `dictionaryUrlTemplate` with `{word}` substituted).
- Display settings popover: global font size (12–32px) + line height (1–2.5) sliders → persisted via `updateSettings`. Reading surface uses `fontFamily: 'serif'`.

### ChapterReader (component, imported books only)
- **Pipeline per chapter:** `wrapWordsInHtml(sanitizeHtml(chapter.html))` — DOMPurify (explicit tag allowlist, scripts/styles/iframes force-removed, `<img>` kept only when its src is a `data:image/` URL — otherwise swapped for its alt text) then every word wrapped in `span[data-word][data-display].reader-word` (memorized per chapter). Inline book images render directly (rounded, centered — see `.reader-prose img` in index.css). Status colors applied in an effect via `querySelectorAll('span[data-word]')` (`statusColorsReading` for annotated, gray for unannotated — border color comes from utilities, see index.css comment).
- **Interactions** (event delegation — injected DOM has no React handlers): click → annotation dialog; hover → fixed-position tooltip (annotated words only); long-press (~450ms) → quick-status menu; right-click → known; keyboard `1/2/3/k/i` on hovered word. Navigation depends on `readerMode`: **paged** → `←`/`→`/`Space`/`PageUp`/`PageDown` turn pages (crossing chapter boundaries), swipe + tap zones also turn pages; **scrolled** → `←`/`→` flip chapters (see Phase 3 note below).
- **TOC:** "Chapters" popover (ScrollArea list, jump + scroll-to-top); bottom-center frosted pill: Prev / `i / n` / Next. `hoveredWord.el` is cleared on chapter change (DOM replacement) and on scroll.
- Annotation dialog + status maps are shared with ReadingView (`WordAnnotationDialog`, `lib/status.ts`).

### VocabularyView
- Table with search, language filter, status filter, "Show Ignored" switch, sortable columns (word/translation/parent/updatedAt).
- Row actions: dictionary link, delete.
- **Anki export:** CSV of currently-filtered rows, respecting `settings.ankiExportFields`; quoted/escaped fields, `Source Text` resolves to text title via `sourceTextId`. Filename `briklet_anki_export_YYYY-MM-DD.csv`.

### ReviewView
- Session setup: language filter, status filter (note: **no 'ignore' option**, but "All Statuses" includes ignored words), card limit (10/20/50/100/1000).
- Flashcard: tap to flip (word → translation/definition/tags), Correct/Incorrect buttons.
- **Keyboard shortcuts (during a session):** `Space` flips the card, `←` marks incorrect, `→` marks correct. Guards: ignored when typing in an input, when a button is focused (answer buttons `blur()` on click so Space keeps working right after a mouse click), and `e.repeat` (no held-key spam). Hint row with `<kbd>` chips shown above the answer buttons.
- **Algorithm:** incorrect answers requeue the card at the end of the queue; correct removes it. Session stats shown on completion.
- **Status progression:** `getNextStatus(status, correct)` walks the ladder `new → learning-1 → learning-2 → learning-3 → known` — Correct promotes one step, Incorrect demotes one step (floor at `new`), `ignore` untouched. Status saves go through `saveWord`; `handleAnswer` reads the **live** status from `vocabulary` (the deck is a snapshot) and the save guard compares `newStatus !== liveStatus`. Completion screen shows "X words leveled up".
- **SRS (spaced repetition):** `src/lib/srs.ts` — `applySrs(prev, correct)` implements SM-2-style scheduling: Correct → 1 day → 6 days → `round(interval × ease)` with `ease += 0.1`; Incorrect → `repetitions` reset, due again in 1 day, `ease -= 0.2` (floor 1.3). `isDue()` treats missing `dueAt` as due (never reviewed = always due). Setup has an **"Only due cards"** toggle (default ON) and the Deck Stats card shows **Due Now**. Every answer saves the SRS fields via `saveWord` (merge uses `??` so a legit `0` survives).

### StatsView
- Stat cards: total texts, vocab count, known words, learning words.
- Charts: pie (status distribution), bar (new words / last 14 days), line (cumulative growth, last 30 days). Recharts themed with CSS vars.

### SettingsView
- Appearance (theme: light/dark/system — stored in `briklet-theme`, separate from `AppSettings.theme` which is unused in the UI).
- Language management: add (name + optional `{word}` URL template), delete — now behind a confirm dialog showing affected counts (language delete cascades: texts + word annotations removed), trash disabled at 1 language.
- Anki export field toggles.
- Data management: JSON backup export, JSON import (validated via `isValidState` + merged with defaults, goes through `importState()` — no page reload), danger-zone clear-all (via `resetData()`; confirmed by the dialog, no native `confirm()`).

---

## 8. Design System

- **Reference spec:** `DESIGN.md` — an Apple-store-inspired design analysis (Action Blue #0066cc, parchment #f5f5f7, near-black tiles, SF Pro typography tokens). The app implements a warm variant: **cream background `#FFFDF5`, primary orange `#E36F1C`** (light + dark themes).
- **index.css** defines: CSS-variable theme tokens (`:root` / `.dark`), `@theme inline` Tailwind v4 mappings, shadcn radius scale, Apple-style base typography (body 17px/1.47, headings with negative tracking), and utilities:
  - `.frosted-glass` — `backdrop-filter: saturate(180%) blur(20px)`
  - `.border-hairline` — 1px `rgba(0,0,0,0.06)` (dark: white 10%)
  - `.press-effect` — `scale(0.95)` press state
  - `.tracking-tight-apple` / `-lg` — negative letter-spacing
- Buttons are **pill-shaped** by default (shadcn Base UI button, `rounded-full`).
- **Status color language:** `new`/`learning-1` share the same orange; `learning-2` yellow, `learning-3` olive, `known` green, `ignore` muted. ✅ **DEDUPLICATED** — `src/lib/status.ts` now holds `statusLabels`, `statusColors` (badge), `statusColorsReading` (underline), `statusDotColors`, `statusOrder`; ReadingView/VocabularyView/StatsView import from it.

---

## 9. Review Findings

> All findings from the Aug 13 code review are **RESOLVED** — bug fixes, dead-code sweep, strict-mode hardening, and test coverage are done and verified (see §0 change log for each). This section is kept only for the still-relevant design notes below.

### ⚠️ Design notes / risks (still relevant)
- **Vocabulary keying:** `${word.toLowerCase()}_${language}` — `toLowerCase()` without locale can misbehave for some scripts (e.g., Turkish İ); language ids are kebab-cased.
- **Import path style is inconsistent:** `../App` (no extension) vs `./App.tsx` (with extension). `allowImportingTsExtensions` is enabled; Vite handles both, but pick one convention.
- **ReadingView hooks order:** the keyboard-shortcut `useEffect` references `text.id`/`text.language` before the `if (!text) return` guard. Safe in practice (App only renders ReadingView with a valid id), but worth a guard inside the effect if ever touched.
- **Books/readers duplication:** ReadingView + ChapterReader implement parallel reader logic (tooltip, quick-status, drag-select, keyboard). Both are well-factored individually; a shared "word surface" abstraction would help long-term but is a risky refactor — deliberately NOT planned.

### ⚠️ Design notes / risks
0. ✅ **RESOLVED — `@types/react` + `@types/react-dom` were MISSING from package.json/node_modules** (discovered Aug 11 2026 when `npx tsc` suddenly failed with `Property 'key' does not exist on type 'ChapterReaderProps'`). Root cause: an earlier `npm install -D jsdom` silently **pruned** packages not listed in package.json — including the React type packages — and `tsc` had been passing only by accident (`allowJs` + missing types = everything `any`). Fix: re-added `@types/react@19.2.18` + `@types/react-dom@19.2.4` as devDeps, which surfaced 4 REAL type errors previously hidden behind `any`: (1) unused React import in `scroll-area.tsx`; (2) `LibraryView.openEditDialog` assigned `TextFormat` ('text'|'epub'|'fb2') to `BookFormat` ('epub'|'fb2') — plain texts now set `format: undefined`; (3) `SettingsView.importState` missing required `readingProgress` field → `readingProgress: {}`; (4) Base UI `Button` has NO `asChild` — the "Import Backup" button switched from `<Button asChild><label>` to a native hidden `<input ref>` + `onClick={() => ref.current?.click()}` (same pattern as LibraryView's file input). Also cleaned the last `(val: any)` (theme select → proper cast). **Lesson: after ANY `npm install`, run `npx tsc --noEmit` — if the type-package count changes, `tsc` may silently stop typechecking.**
7. **ReadingView hooks order:** the `useEffect` for keyboard shortcuts references `text.id`/`text.language` and runs *before* the `if (!text) return` guard. Safe in practice (App only renders ReadingView with a valid id), but if `text` were ever undefined the effect body would throw. Consider guarding inside the effect.
8. ✅ **ADDRESSED — Quick-status keyboard shortcuts were hover-based** (non-functional on touch). The long-press quick-status menu in ReadingView now covers touch (see §13 item 4).
9. ✅ **ADDRESSED — Cascade deletes.** `deleteText(id, { cascadeVocab })` optionally removes annotations whose `sourceTextId` is the deleted text (opt-in checkbox in the Library delete dialog, default OFF — vocabulary preserved by default). `deleteLanguage(id)` now always cascades (language + its texts + its word annotations), guarded by a confirm dialog in Settings showing the affected counts.
10. **Vocabulary keying:** `${word.toLowerCase()}_${language}` — `toLowerCase()` without locale can misbehave for some scripts (e.g., Turkish İ); language ids are kebab-cased. Also `new` and `learning-1` statuses are visually identical (same color), which may confuse users.
11. **Import path style is inconsistent:** `../App` (no extension) vs `./App.tsx` (with extension). `allowImportingTsExtensions` is enabled; Vite handles both, but pick one convention.
12. **No `strict: true` in tsconfig** — `noUnusedLocals`/`noUnusedParameters` are now enabled, but strict null checks etc. are still off.

---

## 10. Known Limitations / Future Work

### Notarizing the macOS app (for real distribution — deferred Aug 13, 2026)

Goal: ship `Briklet.dmg` without Gatekeeper "unidentified developer" warnings. Everything below is ready to run once the credentials exist — the machine already has `notarytool` (Xcode 26.2) and the app bundle id is `com.briklet.app`.

**Hard requirement:** a **paid Apple Developer account** ($99/yr). Apple does not notarize without it. With an account, create two certificates in **Xcode → Settings → Accounts → (team) → Manage Certificates → "+"** (or export/import a `.p12` from another machine):
- **Developer ID Application** (signs the `.app`)
- **Developer ID Installer** (signs the `.dmg`)

Then (from `macos/`):

1. **Build** the app (see "Package it" in `macos/README.md`; it's already fully sealed after the FinderInfo fix).
2. **Sign the app** with the Developer ID identity + **hardened runtime** (required for notarization):
   ```bash
   codesign --force --options runtime --deep --sign "Developer ID Application: <Your Name> (TEAMID)" dist/Briklet.app
   codesign --verify --deep --strict dist/Briklet.app   # → "satisfies its Designated Requirement"
   ```
   (If the seal complains about detritus again, first `xattr -d com.apple.FinderInfo -r Briklet.app && xattr -cr Briklet.app` — see `macos/README.md` signing section.)
3. **Rebuild the DMG** (recipe in `macos/README.md`) so it embeds the signed app.
4. **Sign the DMG** (unsigned DMGs are rejected by the notary service):
   ```bash
   codesign --force --sign "Developer ID Installer: <Your Name> (TEAMID)" dist/Briklet.dmg
   ```
5. **Submit** to Apple's notary service — pick one auth method:
   - App Store Connect **API key** (preferred; create under Users & Access → Keys, "Notary" capability → `.p8` + key ID + issuer ID):
     ```bash
     xcrun notarytool submit dist/Briklet.dmg --key AuthKey_XXXX.p8 --key-id KEYID --issuer-id ISSUERID --wait
     ```
   - Apple ID + **app-specific password** (from appleid.apple.com; Team ID from the developer portal):
     ```bash
     xcrun notarytool submit dist/Briklet.dmg --apple-id you@example.com --password app-specific-pw --team-id TEAMID --wait
     ```
   `--wait` polls to completion; status also via `xcrun notarytool history` and `xcrun notarytool log <submission-id>`. Success = `status: Accepted`.
6. **Staple** the ticket into the DMG so Gatekeeper passes even offline:
   ```bash
   xcrun stapler staple dist/Briklet.dmg
   xcrun stapler validate dist/Briklet.dmg
   ```
7. **Sanity check** on a clean Mac: download → double-click → no warning.

Notes: Team ID comes from the cert's `TeamIdentifier`. To notarize the bare `.app` instead of a DMG, submit `Briklet.app` and staple it the same way. Distribution without notarization stays fine for personal use.

---

- **No real multi-device sync:** web/Android stay single-device (local storage + daily backup). The macOS desktop app supports *folder-based* sync — point its data folder at a cloud-synced location (Dropbox/iCloud Drive/Google Drive via Settings → Data & Storage) and the user's own cloud app syncs the state file. No built-in WebDAV/cloud engine, and no file watcher (external changes land on next launch).
- **SRS is session-agnostic, not SM-2-pure:** incorrect words still requeue within the session (deliberate — see it again before the session ends) and are re-scheduled for tomorrow; there is no partial-recognition quality grading (only correct/incorrect). A due-count badge sits in the sidebar's Review nav item (hidden at 0), and the full deck breakdown is inside the Review setup screen.
- **No AI features** (auto-translation, definition lookup) — the Gemini dependency was removed as unused; re-add if ever wanted.
- **Annotation images render only https/data: URLs:** `imageUrl` shows in the reader hover tooltips + the annotation dialog's live preview, but only for `https?://` or base64-raster `data:` URLs (policy: user-typed own-annotation URLs; `no-referrer` + lazy). `javascript:`, relative, `blob:` etc. render nothing. Book HTML *covers* are a different field (base64-raster-only, sanitize.ts).
- **Schema migrations exist:** `CURRENT_SCHEMA_VERSION` and append-only migrations live in `src/lib/migrations.ts`, with deterministic coverage in `scripts/test-migrations.mjs`. Any future schema change must append a migration and bump the version.
- **Test coverage:** 11 deterministic Node logic suites run under `npm test`; Playwright covers the responsive Liquid Glass/Settings contract in desktop and mobile Chromium. GitHub Actions runs typecheck → build → logic tests → browser tests. Broad interaction coverage for every view is still an incremental opportunity, not a missing test foundation.
- **Android system-bar verification remains:** the mobile bottom navigation and content clearance use `env(safe-area-inset-bottom)`, but status/navigation-bar behavior still needs verification on current physical Android devices before a release build.

---

## 11. Conventions to Follow

- Import UI primitives from `../components/ui/*` (relative) or `@/components/ui/*` — both work.
- Use `cn()` from `@/lib/utils` for conditional classes.
- Follow the existing **Apple-inspired visual language** (cream/orange palette, hairline borders, frosted glass, pill buttons, tight headline tracking) — see `DESIGN.md` + `index.css` utilities.
- Add view state via `AppContent` in `App.tsx`; add global data only through `AppContext` actions.
- Domain types live in `src/types.ts` — update there first, then propagate.
- Keep views self-contained; shared UI logic (e.g., `statusColors`, tokenization) should eventually move to `src/lib/`.

---

## 12. Quick Reference — Key Strings & Keys

| Item | Value |
|---|---|
| localStorage state key | `briklet_app_state` |
| backup timestamp key | `briklet_last_backup_ts` |
| PWA manifest / SW | `manifest.webmanifest` + `sw.js` (generated in `dist/` by `vite-plugin-pwa`) |
| theme storage key | `briklet-theme` |
| Vocabulary record key | `${word.toLowerCase()}_${language}` |
| Language helpers | `src/lib/languages.ts` — `deriveLanguageId(name, code?)`, `applyUpdateLanguage(...)` (code rename migrates vocab + texts) |
| Language test | `npm run test:languages` (`scripts/test-languages.mjs`) |
| Word tokenization regex | `/[\p{L}\p{M}]+/gu` |
| Dictionary URL placeholder | `{word}` |
| Android app id | `com.briklet.app` |
| Default languages | en (Merriam-Webster), es (spanishdict), fr (wordreference), de (dict.cc), ru (en.openrussian.org), fa (Persian, abadis.ir), ar (Arabic, almaany.com), it (Italian, wordreference) |
| Anki export filename | `briklet_anki_export_YYYY-MM-DD.csv` |
| Book import parser | `src/lib/books.ts` (`parseBookFile`) |
| Book parser test | `npm run test:books` (`scripts/test-books.mjs`) |
| Chapter pipeline test | `npm run test:chapter` (`scripts/test-chapter.mjs`, jsdom) |
| Chapter size cap | `MAX_CHAPTER_CHARS` = 28 000 (`src/lib/books.ts` `chunkChapters` — applied at import + on load) |
| Chapter sanitizer | `src/lib/sanitize.ts` (`sanitizeHtml`) — `<img>` allowed but only `data:image/` srcs render; others → `[alt]` text via `uponSanitizeElement` (config-level hooks removed in dompurify 3.x) |
| Embedded fonts | `src/lib/books.ts` `extractEpubFonts` → `TextContent.fontCss` (data: URLs) + `fontFamily`; injected by ChapterReader as `<style id="briklet-fonts-{textId}">`; `AppSettings.useBookFont` toggles (default ON) |
| Word wrapping | `src/lib/chapterHtml.ts` (`wrapWordsInHtml`) — `span[data-word][data-display].reader-word` |
| Resume position | `AppState.readingProgress[textId] = {chapterIndex, scrollTop, pageIndex?, updatedAt}` (`-1` = token mode; `pageIndex` = paged-mode page) |
| Cover downscale | `src/lib/images.ts` `downscaleImageToDataUrl(blob, 600)` → data URL on `TextContent.coverUrl` |

---

## 13. Roadmap — What's Left

> Historical note: everything decided "for later" in the Aug 11 / Aug 14 deferred lists is now **DONE** — the 7 user-reported backlog items (New color, status rename, family translations, Continue label, creamier theme, cover uploads, language filter), the full reader (EPUB/FB2), the emulator/device testing setup, the reader performance work, and the review phases. Each item's fix + validation is in the §0 change log. Only the genuinely open items below remain.

### 🎯 Next steps (agreed Aug 14, 2026 — "add it to the handoff as our next steps")

The four functional gaps the user picked as the priority work queue. Order = as listed by the user:

1. **~~Edit annotations from the Vocabulary table~~ — DONE Aug 14** (row `...` menu → shared annotation dialog pre-filled, saving through `saveWord`; see §0).
2. **~~In-text search~~ — DONE Aug 14** (highlight + jump in both readers, both modes, per-chapter scope; see §0).
3. **~~Render annotation images~~ — DONE Aug 14** (https + data URLs render in the reader tooltips and the annotation dialog preview; policy decided with the user — see §0).
4. **~~Daily "due" visibility outside Review~~ — DONE Aug 14** (due-count badge on the sidebar Review nav item AND a tappable badge in the mobile header, refreshed every 60s, hidden at 0 — same definition as Deck Stats "Due Now"; see §0).

### Open items (everything else, not yet prioritized)

- **~~CI + browser UI regression coverage~~ — DONE Sep 25** (11 logic suites plus desktop/mobile Playwright checks; see §0).
- **Android release build** — physical-device system-bar/inset QA, signing, release AAB, and Play Store readiness. Packaging only on explicit request.
- **~~Schema versioning/migrations~~ — DONE Aug 16** (`CURRENT_SCHEMA_VERSION`, append-only migrations, and the migrations suite).
- **macOS notarization** — blocked on a paid Apple Developer account; full recipe in §10.
- **iOS/IPA** — scaffold exists but the track is paused by the user; do not resume or sync/rebuild until explicitly requested.
- **Optional product work:** richer SRS quality grading (for example Again/Hard/Good/Easy) remains a product decision, not an agreed task.

### 🎯 Next steps (agreed Aug 15, 2026 — "add to the handoff as future features or bug fixes")

The user's current priority list, in their own order (features #1–3, bug fixes #4–5). Grounded to the code as of the annotation-dialog redesign:

1. **~~Save validation: no empty annotation, status mandatory~~ — DONE Aug 15** (chose "disable Save until translation non-empty AND a status chosen" — the clearest option; Enter cannot bypass since `handleSave` guards too; quick-status menu unaffected). `WordAnnotationDialog` — Save disabled until valid. See §0.
2. **~~Mobile: swipe left→right opens the left sidebar menu~~ — DONE Aug 15** (chose the "left screen edge only" zone: rightward touch drag from the left 32px, mobile-only, sidebar closed; claimed via capture-phase stopPropagation so the reader never page-turns underneath; synthetic pointercancel + click-swallow keep the reader's long-press menu and the backdrop from firing; taps/vertical scrolls/page-turn swipes outside the edge zone untouched). `src/App.tsx`. See §0.
3. **~~Write down the whole project architecture as a scheme/diagram~~ — DONE Aug 15** (user: "Tell me about architecture of our application in an md file. Write all down in details") — new **`docs/ARCHITECTURE.md`** (16 sections: high-level mermaid diagram + layered data flow, tech stack, repository layout, data model, AppContext state management, persistence facade + both backends, App shell, all seven views, the reader pipeline (token + chapter), the annotation pipeline, every `lib/` module, platform shells, build/packaging, testing/QA, conventions, extension points); `README.md` links to it. See §0.
4. **~~Bug: word card header — Dictionary link and close cross overlap~~ — DONE Aug 15** (Dictionary moved below the metadata row per the redesign spec's allowance — left under the word on desktop, right-aligned on the mobile sheet — so the top-right corner belongs to the close × alone; 0px² overlap verified at 1440/1024/768/412/390/320). `WordAnnotationDialog`. See §0.
5. **~~Bug: Vocabulary filter row — "Add Word" overlaps the language/status selects when the window is resized, and "All Languages" doesn't fit its button~~ — DONE Aug 15** (outer row `md:flex-wrap` + filters group content-sized and `md:shrink-0` — root cause: `flex-1`'s `flex:1 1 0%` shorthand overrode `shrink-0` and collapsed the group under the buttons; select triggers content-sized with a 150px floor so "All Languages" fits). `VocabularyView`. See §0.
6. **~~Desktop: a burger to shrink/collapse the left sidebar~~ — DONE Aug 15** (chose the icons-only w-16 rail: header burger now toggles `settings.sidebarCollapsed` on desktop — persisted via existing settings — collapsing to a rail with icon-centered nav, hidden labels/version, and the due badge moved to the Review button's top-right corner; mobile keeps the full off-canvas drawer; nav + Back-to-Home work collapsed). `types.ts` + `AppContext` + `App.tsx`. See §0.
7. **~~Progress bar: ignored words must count as covered~~ — DONE Aug 15** (user: "ignored words should affect the progress bar as they were annotated because ignored words are basically known … or names … so it's not new words") — `calculateTextProgress` (src/lib/progress.ts, the single shared progress source for Library cards + Home) no longer excludes `ignore` from the covered count: any annotation counts, ignored included (a consciously ignored word is not a "new" word). Review due counts still exclude ignored — only the reading-progress bar changed. See §0.
8. **~~Family of words system~~ — DONE Aug 15** (user decisions: the switch **hides parent/lemma rows** in the Vocabulary list + Review deck (lemma stays in storage providing the family translation); status changes propagate **both directions, family-wide** — lemma → all forms, any form → lemma + siblings — while SRS due dates stay per-entry). `hideParentWords` setting + `parentWordKeys`/`propagateFamilyStatus` in `src/lib/vocab.ts`; switches in VocabularyView + ReviewView; due counts (badge/Home) kept consistent. Kept the existing `parentWord` model. See §0.
9. **~~Bug: previously chosen Learning Status disappears when reopening the annotation dialog~~ — VERIFIED NOT REPRODUCIBLE Aug 15** (user: "Right now when I open the edit tab for word or when i tap on the annotated word in the text, what the status that I chose previously dissapears. It shouldnt be like this!") — the reported symptom (status renders unselected / falls back to `new` on reopen) does NOT occur with the current source. The restore path is intact and was verified end-to-end with 11 headless-Chrome CDP scenarios (all pass): Vocabulary row Edit on a seeded `known` word → Known pressed; reader tap on a seeded `learning-3` word → Solid pressed; same-word reopen in the reader; fresh annotate (Learning) → save → reopen via reader AND via Vocabulary Edit; quick-status long-press save (status-only payload) → dialog reopen shows that status; chapter-reader tap + chapter word via Vocabulary Edit; full persistence round-trip (save → app reload → reopen both paths); mobile bottom-sheet reopen; computed-style check that a restored chip is visually distinct from unselected (Familiar `bg-muted` fill vs transparent unselected); Enter = Save + Esc = cancel constraints intact. Each handoff suspect was cleared: quick-status `{status}`-only saves preserve `existing` status in `applySaveWord`; the readers' `onSave` merges `sourceTextId` but keeps `status`; the dialog's populate effect re-runs on `open`/`word`/`language` change and reads the LIVE `vocabulary` prop (no stale `editing` on reopen). Root cause of the user's report is almost certainly build age: the Aug 14 APK/DMG predate the annotation-dialog redesign, whose own verification (125/125 CDP) already covered "status/translation/tags restore on reopen" — so the bug was fixed by that redesign before the report. No code change; must NOT regress "Enter = Save / Esc = cancel" or the redesigned layout. See §0.
10. **~~Status colors in the reader don't match the colors users are used to~~ — DONE Aug 15** (user: "In word view when I read a text 'Familiar', 'Learning', 'Solid', 'Known', 'Ignore' status are coloured when I choose them. It's cool, I like the idea, but honestly it got nothing in common with the colours our users are used to: Familiar — orange, Learning — yellow, Solid — greenish yellow, known — green") — the expected ladder is **Familiar = orange / Learning = yellow / Solid = greenish yellow / Known = green** (Ignore = muted), applied consistently everywhere a status shows a color. Today the code has TWO different ladders: the annotation dialog's selected-chip palette (`STATUS_SELECTED`, `src/components/WordAnnotationDialog.tsx`) = Familiar neutral `bg-muted` gray / Learning orange `#E36F1C` / Solid yellow-400 / Known green-500, while the reader word colors + Vocabulary badges + quick-menu dots + Stats pie (`statusColorsReading`/`statusColors`/`statusDotColors`/`statusChartColors`, `src/lib/status.ts`) = Familiar `#E36F1C` orange / Learning yellow-400 / Solid olive `#808000` / Known pale green. Fix: pick ONE ladder (per the user's convention) and align all five surfaces — dialog chips, reader words, badges, quick-status dots, stats chart — no surface may disagree. See §0.
11. **~~Review + Settings pages are mid-centered/narrow while every other page is near full-width~~ — DONE Aug 15** (user: "Some pages are almost full width, but some (only review and settings) are mid-centered and have a lot of empty spaces inbetween. I think you should redesign the two latter in the proper way") — Home/Library/Vocabulary/Stats all use `max-w-7xl mx-auto`; ReviewView (`src/views/ReviewView.tsx`) uses `max-w-4xl mx-auto` for the deck (and `max-w-2xl` for the session + empty screens) and SettingsView (`src/views/SettingsView.tsx`) uses `max-w-[820px] mx-auto`. Redesign Review and Settings to follow the same full-width convention as the other pages (or deliberately justify a narrower layout), keeping the review cards and settings sections well-formed at wide widths. See §0.

### Standing decisions (do not reverse without asking)

- **Storage:** local-only for now (IndexedDB + localStorage mirror + auto-backup); macOS can sync via a cloud-synced data folder. No backend until the user says so.
- **Rebuild policy:** APKs/DMGs are rebuilt only on explicit request.

## 14. Full Reader — File Import (EPUB + FB2)

> **IMPLEMENTED.** The plan below was fully executed — all four phases are done (import pipeline, chapter reader, full fidelity incl. covers/images/fonts/pagination, resume). Nothing here is "awaiting go" anymore. The current implementation lives in `src/lib/books.ts` (parsers), `src/lib/sanitize.ts` (DOMPurify allowlist), `src/lib/chapterHtml.ts` (word wrapping), and `src/components/ChapterReader.tsx` (chapter reader with paged/scrolled modes); tests are `npm run test:books` + `test:chapter`. Implementation milestones + validation are in the §0 change log.

Key invariants that still hold (do not regress):

- **No sandboxed iframes in the reader** — book content renders in the app's own DOM so the word-annotation pipeline keeps working.
- **Every chapter is DOMPurified** on import (untrusted input); `dangerouslySetInnerHTML` is never used unsanitized.
- **Inline images are base64-raster-only** (`data:image/(png|jpeg|webp|gif);base64,`) — anything else degrades to `[alt]` text (no remote fetching).
- **Chapter size is bounded** by `MAX_CHAPTER_CHARS` (28 KB) via `chunkChapters` at import and on load.

## 15. Code Review — Findings & Phased Plan (reviewed Aug 13, 2026, per GUIDELINES.md)

> **COMPLETE.** All four phases of the Aug 13 code review are done and verified — the fixes, dead-code sweep, `strict: true` hardening, and test coverage expansion (details + CDP verification in the §0 change log). The individual findings are historical; only the strengths below are worth preserving.

### ✅ Strengths worth preserving (do not regress)

- Pure state transitions in `lib/` with test scripts per domain (`test:books/chapter/phrases/vocab/languages`).
- Memoized hot paths (token stream, library cards, hover rect) + diff-based DOM coloring + debounced persistence.
- Security posture: DOMPurify allowlist, base64-raster-only `<img>`, no remote fetches, atomic state-file writes, frozen-app serving.
- Every `useEffect` with non-obvious deps carries a comment explaining why.

### Status of the phases

1. ✅ **Phase 1 — bugs fixed** (Aug 13): Clear-All-Data Cancel button, Review select handlers, command-palette text opening, empty-state colSpan. Verified 17/17 CDP.
2. ✅ **Phase 2 — consistency & dead-code sweep** (Aug 13): `statusChartColors` from `status.ts`, launcher-background cruft, ThemeProvider dead guard, .gitignore APK, auto-backup deps comment, numeric sort. Verified 19/19 CDP.
3. ✅ **Phase 3 — hardening** (Aug 13): `strict: true` enabled (5 surfaced errors fixed) + `ErrorBoundary` around `AppContent`. Verified: `tsc --noEmit` exit 0 strict-clean, all suites pass.
4. ✅ **Phase 4 — test coverage** (Aug 13–Sep 25): 11 logic suites under `npm test`, plus Playwright desktop/mobile UI regression coverage; all run in CI.
5. **Phase 5 — distribution work:** Android physical-device inset QA/release signing and macOS notarization remain; iOS is paused. Product features `imageUrl` rendering and in-text search are complete.
