# Briklet for macOS

A native macOS shell for the Briklet web app, built with **Python + pywebview**
(system WKWebView — no bundled Chromium, so it's light). The app itself is the
same React/Vite codebase; only the shell and storage layer are new.

## Why this exists

- The app runs exactly as on the web, in a real macOS window.
- **Data is a real, visible file.** Everything (texts, vocabulary, settings,
  reading progress) lives in one JSON file — `briklet_state.json` — inside a
  data folder you can see, open, and back up yourself.
  Default: `~/Library/Application Support/Briklet/`
- **Settings → Data & Storage** shows the path, the current file size,
  "Show in Finder", and "Change Folder…" (a native folder picker). Changing
  the folder migrates your data into it — or, if the new folder already has a
  Briklet state file, the app simply adopts that data instead.

## Run it

```bash
# 1. Build the web app (one time, and after any web-side change)
npm run build

# 2. Set up Python (one time)
cd macos
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# 3. Launch
python app.py
```

## Package it (optional)

Produces a double-clickable `Briklet.app` in `macos/dist/` (PyInstaller's own
dist dir — separate from the web build at the repo root). The built web app
is bundled INSIDE the app (`--add-data "../dist:webdist"`), and `app.py`
locates it via `sys._MEIPASS` when frozen (`DIST_DIR` in `app.py`).

### Make a distributable .dmg

`macos/dist/Briklet.dmg` is built from the app with a drag-to-install layout
(app icon + `/Applications` symlink + `images/brand/banner-wide.png` as the
window background + the app `.icns` as the volume icon). Recipe:

```bash
stage=/tmp/briklet-dmg-stage
rm -rf $stage && mkdir -p $stage/.background
cp -R macos/dist/Briklet.app $stage/
ln -s /Applications $stage/Applications
sips -z 683 1024 images/brand/banner-wide.png --out $stage/.background/background.png
hdiutil create -volname Briklet -srcfolder $stage -ov -format UDRW /tmp/Briklet-tmp.dmg
# Attach BROWSABLE (no -nobrowse): Finder can't address non-browsable volumes
# as `disk` objects, which breaks the AppleScript styling step below.
hdiutil attach /tmp/Briklet-tmp.dmg -mountpoint /Volumes/Briklet
cp macos/icon.icns /Volumes/Briklet/.VolumeIcon.icns && SetFile -a C /Volumes/Briklet
# Finder: icon view, no toolbar/statusbar, window 1024x683, icon size 128,
# background picture .background/background.png, icon positions ~{210,300}/{690,300}
# (AppleScript against the mounted volume — bakes the layout into the image;
# see HANDOFF for the exact script. Attach browsable, use explicit `of front
# window` references, hide toolbar/statusbar last.)
hdiutil detach /Volumes/Briklet
hdiutil convert /tmp/Briklet-tmp.dmg -format UDZO -o macos/dist/Briklet.dmg
```

Not notarized — fine for personal use.

**Rebuild gotchas (learned the hard way, Aug 13, 2026):**

1. **Eject any previously mounted Briklet DMG first** — a leftover mount (e.g.
   from the last time you opened the DMG) makes `hdiutil detach`/`convert`
   fail with "Resource busy". Worse, if the old DMG's file was deleted while
   still mounted it becomes a zombie that only `hdiutil detach <dev> -force`
   (after nothing else holds disk images) or a reboot clears. Check with
   `mount | grep -i briklet` and `hdiutil info` before rebuilding.
2. **Don't attach with `-nobrowse` if you style via AppleScript** — Finder
   can't address non-browsable volumes as `disk` objects ("Can't get disk …").
   Mount into `/Volumes/` for the styling step.
3. **Name collisions:** if the volume name is taken by a stale mount, rename
   the volume to a staging name (`diskutil rename /Volumes/X BrikletStaging`),
   run the AppleScript against `disk "BrikletStaging"`, then rename back to
   `Briklet` before detaching — the name persists into the image.

### Share with friends (no paid Apple account)

macOS blocks a downloaded, unsigned app with the **quarantine** flag:
Gatekeeper refuses to open it ("file cannot be opened" / "damaged"). Since
macOS 26 the classic "right-click → Open" bypass is gone, so the reliable
no-account fix is stripping the quarantine flag — which is exactly what
`Open-Briklet.command` does in one double-click:

1. Finds `Briklet.dmg` next to itself (or in `~/Downloads`).
2. Strips `com.apple.quarantine` from the DMG, mounts it, copies
   `Briklet.app` to `/Applications` (falls back to launching straight from
   the DMG if there's no write permission), strips quarantine from the app,
   and launches it. No password, Gatekeeper stays on.

The ready-to-send bundle is `Briklet-macOS.zip` at the repo root (DMG +
script + short instructions). Keep `Open-Briklet.command` and the DMG in
the same folder when sending.

**Gotcha: the script itself arrives quarantined too.** The quarantine
flag propagates from the downloaded zip to the extracted `.command`, so
on first run the friend may get "…is damaged and can't be opened" — the
file is fine. Fix: right-click → Open on the script once, or strip the
flag in Terminal (`xattr -d com.apple.quarantine Open-Briklet.command`
— the bundled `КАК ЗАПУСТИТЬ.txt` explains this step by step).

Honest limits: the only way to make the DMG open silently, with zero
clicks, on any Mac is a paid Apple Developer account ($99/yr) — sign with
a Developer ID certificate and notarize (`xcrun notarytool`). Without it,
the friend always has to run the script once. For friends on Windows /
phones / Chromebooks, `briklet-web.zip` (single-file HTML) is the
universal option.

### Build the app with PyInstaller

```bash
# 1. Build the web app first (the bundle embeds it)
npm run build

# 2. One-time: install PyInstaller into the venv
cd macos
.venv/bin/python -m pip install pyinstaller

# 3. Build the .app
.venv/bin/python -m PyInstaller --noconfirm --clean --windowed \
  --name Briklet --icon icon.icns \
  --add-data "../dist:webdist" \
  --osx-bundle-identifier com.briklet.app \
  app.py
```

`icon.icns` is checked in (generated from `public/icon.svg` → 1024px PNG →
`iconutil`).

**Gotcha (Sep 26, 2026): the repo venv can be unusable from iCloud.** If this
repo lives in iCloud Drive, `macos/.venv` files get evicted and read back
`OSError(81, 'Need authenticator')` — PyInstaller then *silently* drops the
unreadable modules (a build "succeeds" but the app dies at launch with
`ModuleNotFoundError`), and entry-point hook discovery breaks too. Build from a
**clean venv outside iCloud** instead:

```bash
python3 -m venv /tmp/briklet-build-venv
/tmp/briklet-build-venv/bin/pip install pywebview pyinstaller
cd macos
/tmp/briklet-build-venv/bin/pyinstaller --noconfirm --clean --windowed --name Briklet \
  --icon "$PWD/icon.icns" --add-data "$(cd .. && pwd)/dist:webdist" \
  --osx-bundle-identifier com.briklet.app \
  --distpath /tmp/pyi-out/dist --workpath /tmp/pyi-out/build --specpath /tmp/pyi-out app.py
```

Pass `--icon` / `--add-data` as **absolute** paths: they resolve relative to
`--specpath`, so `../dist:webdist` becomes `/tmp/dist` and fails. Then copy
`/tmp/pyi-out/dist/Briklet` + `Briklet.app` into `macos/dist/`, `xattr -cr` them
and ad-hoc sign (below).

### Signing (macOS 15.6 Sequoia)

PyInstaller ad-hoc signs the main executable (required to run on Apple
Silicon) and seals the bundle. If the final seal step fails with
*"resource fork, Finder information, or similar detritus not allowed"*, the
typical cause on Sequoia is `com.apple.FinderInfo` on the `.app` bundle
directory (Finder's custom-icon flag — added the moment Finder displays the
bundle) — and that xattr IS removable:

```bash
xattr -d com.apple.FinderInfo -r Briklet.app
xattr -cr Briklet.app
codesign --force --deep --sign - Briklet.app
codesign --verify --deep --strict Briklet.app   # → "satisfies its Designated Requirement"
```

Verified Aug 13, 2026: after this cleanup the bundle verifies clean and the
app launches normally. (Some CLI environments also add the unremovable
`com.apple.provenance` xattr to files — if the seal still fails after the
step above, rebuild from a non-Terminal context or sign with a real Developer
ID cert; the app itself runs regardless, since the main executable is always
ad-hoc signed.)

## How it's wired

| Web side | Python side |
|---|---|
| `src/lib/storage.ts` — picks the backend at runtime (`window.pywebview.api` present = desktop) | `macos/app.py` — `Api` class exposed via `js_api` |
| Desktop: `loadState`/`saveState` read/write the JSON file through the bridge | `macos/briklet_store.py` — pure-stdlib file store (atomic writes, adopt-or-migrate folder switching) |

The browser/PWA/Android versions are untouched: they keep IndexedDB +
localStorage and never see the Python bridge.

## Known limitations (desktop shell)

- **No service worker / offline PWA behavior** — the app is served from a local
  server inside the window; it works offline because everything is local, but
  there's no install/push story.
- **Daily auto-backup download is disabled** (WKWebView can't trigger file
  downloads). It's unnecessary anyway — the data folder *is* the backup.
  Manual "Export Backup" in Settings also won't produce a download; copy
  `briklet_state.json` (or the whole folder) instead.
- **Icon:** `icon.icns` is generated from `public/icon.svg` (see "Package it").
  No notarization — fine for personal use; Gatekeeper may prompt "Open anyway"
  if the app is moved between machines/downloaded.
- Book import (`<input type=file>`) and long-press quick-status work in
  WKWebView, but anything relying on Chromium-only APIs will not — file a
  bug if something misbehaves in the shell but works in Chrome.

## Data safety

- Writes are **atomic** (write temp file, then rename) so a crash can't
  corrupt `briklet_state.json`.
- A custom data folder choice is remembered in `config.json` next to the
  default folder.
- The file is plain JSON — identical shape to the web app's
  `briklet_app_state`/IndexedDB blob, so an Export Backup from the web app can
  be dropped in as the desktop state file (and vice versa) by hand if ever
  needed.
