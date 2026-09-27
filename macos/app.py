"""Briklet for macOS — pywebview shell around the built web app.

The React app in ../dist runs inside a native WKWebView window. Python owns the
data: the whole AppState is one JSON file in a user-visible folder (see
briklet_store.py), and the web app talks to Python through
window.pywebview.api.* (load_state / save_state / get_storage_info /
choose_data_folder / reveal_in_finder).

Run:
    npm run build
    python3 -m venv .venv && source .venv/bin/activate
    pip install -r requirements.txt
    python app.py

Package into a .app (optional, for personal distribution):
    pip install pyinstaller
    pyinstaller --windowed --name Briklet --icon icon.icns app.py
"""

from __future__ import annotations

import subprocess
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import webview

import briklet_store as store

if getattr(sys, "frozen", False):
    # Frozen by PyInstaller: the built web app ships INSIDE the .app bundle
    # (--add-data "../dist:webdist"), unpacked next to the binary.
    DIST_DIR = Path(sys._MEIPASS) / "webdist"
else:
    DIST_DIR = Path(__file__).resolve().parent.parent / "dist"
APP_TITLE = "Briklet"


def start_server(dist_dir: Path) -> str:
    """Serve the built SPA on 127.0.0.1:<random port>; return its URL.

    Vite builds reference /assets/* with absolute paths, so file:// won't
    work — a tiny local server (bound to localhost only) is the standard
    approach for a pywebview SPA shell.
    """

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(dist_dir), **kwargs)

        def log_message(self, fmt, *args):  # keep the console quiet
            pass

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    port = httpd.server_address[1]
    return f"http://127.0.0.1:{port}/"


class Api:
    """Exposed to the web app as window.pywebview.api.<method>."""

    def __init__(self) -> None:
        self._window = None

    def bind_window(self, window) -> None:
        self._window = window

    # -- state file ---------------------------------------------------------

    def load_state(self):
        """Return the AppState JSON string, or None on first run."""
        return store.load_state()

    def save_state(self, data: str) -> None:
        store.save_state(data)

    def get_storage_info(self) -> dict:
        return store.storage_info()

    def get_sync_status(self) -> dict:
        """Which cloud-sync root (Dropbox/iCloud/…) the data folder lives in."""
        return store.sync_status()

    # -- data folder --------------------------------------------------------

    def change_data_folder(self, path: str) -> dict:
        """Direct-path variant (no native picker) — used by the Settings
        one-click cloud buttons, which target a specific <root>/Briklet folder."""
        return store.change_data_folder(path)

    def choose_data_folder(self) -> dict:
        """Native folder picker; on confirm, adopt-or-migrate the data."""
        if self._window is None:
            return {"cancelled": True, "error": "window not ready"}
        chosen = self._window.create_file_dialog(
            webview.FileDialog.FOLDER, directory=str(Path.home())
        )
        if not chosen:
            return {"cancelled": True}
        return store.change_data_folder(chosen[0])

    def reveal_in_finder(self) -> None:
        p = store.state_path()
        target = p if p.exists() else store.data_dir()
        try:
            subprocess.run(["open", "-R", str(target)], check=False)
        except OSError as exc:
            print(f"[briklet] reveal_in_finder error: {exc}")


def main() -> int:
    if not DIST_DIR.exists():
        print("dist/ not found — run `npm run build` first.", file=sys.stderr)
        return 1

    # Dictionary links (target=_blank) open in the system browser — the app
    # itself never navigates away. (True is already the default; explicit.)
    webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True

    url = start_server(DIST_DIR)
    api = Api()
    window = webview.create_window(
        APP_TITLE,
        url,
        js_api=api,
        width=1200,
        height=800,
        min_size=(900, 600),
        background_color="#FFFDF5",  # matches the app's cream background
    )
    api.bind_window(window)
    # private_mode=False keeps the localStorage mirror (used for fast boot)
    # across launches instead of wiping it every session.
    webview.start(private_mode=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
