"""End-to-end macOS shell test.

Boots the real server + Api bridge (same code the app uses) in a HIDDEN
pywebview window, then asserts:

  1. the built SPA actually loads (`#root` present, real document title),
  2. the pywebview JS bridge is injected (`window.pywebview.api`),
  3. a state save triggered FROM JAVASCRIPT lands in the data file (round-trip
     through the full JS -> bridge -> Python -> disk path).

The store is redirected to a temp dir so your real data is never touched.

Run (from macos/, after `npm run build`):
    source .venv/bin/activate
    python test_shell.py
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import webview

import briklet_store as store
from app import DIST_DIR, Api, start_server

results: dict = {}


def finish(window) -> None:
    try:
        results["loaded"] = window.evaluate_js("document.querySelector('#root') !== null")
        results["title"] = window.evaluate_js("document.title")
        results["bridge"] = window.evaluate_js("typeof window.pywebview.api")
    except Exception as exc:  # noqa: BLE001 - test harness
        results["error"] = repr(exc)
    finally:
        # The React app saves its boot state once (hydration). Let that settle,
        # then write the marker from a quiet JS side.
        threading.Timer(1.5, write_marker, args=[window]).start()


def write_marker(window) -> None:
    # Before overwriting: confirm the app itself persisted its boot state
    # through the bridge (proves the real hydration path works end to end).
    try:
        parsed = json.loads(store.load_state() or "null")
        results["app_persisted"] = bool(
            isinstance(parsed, dict) and "vocabulary" in parsed and "languages" in parsed
        )
    except ValueError:
        results["app_persisted"] = False
    # Save a marker FROM JAVASCRIPT through the bridge.
    try:
        window.evaluate_js(
            "window.pywebview.api.save_state(JSON.stringify({hello: 'js-bridge'}))"
        )
    except Exception as exc:  # noqa: BLE001 - test harness
        results["error"] = repr(exc)
    threading.Timer(0.8, verify_and_destroy, args=[window]).start()


def verify_and_destroy(window) -> None:
    saved = store.load_state()
    try:
        parsed = json.loads(saved) if saved else None
    except ValueError:
        parsed = None
    results["roundtrip"] = parsed == {"hello": "js-bridge"}
    window.destroy()


def main() -> int:
    if not DIST_DIR.exists():
        print("FAIL: dist/ not found — run `npm run build` first.")
        return 1

    tmp = tempfile.mkdtemp(prefix="briklet-shell-test-")
    store.default_data_dir = lambda: Path(tmp)  # redirect store away from real data

    url = start_server(DIST_DIR)
    api = Api()
    window = webview.create_window("Briklet Shell Test", url, js_api=api, hidden=True)
    api.bind_window(window)
    window.events.loaded += finish
    webview.start(private_mode=False)

    # ---- assertions (after the GUI loop exits) --------------------------
    fails = []
    if results.get("error"):
        fails.append(f"JS evaluation error: {results['error']}")
    if not results.get("loaded"):
        fails.append("SPA did not load: #root missing")
    if results.get("bridge") != "object":
        fails.append(f"bridge missing: typeof window.pywebview.api = {results.get('bridge')!r}")
    if results.get("title") != "Briklet":
        fails.append(f"unexpected document.title: {results.get('title')!r}")

    # The running app must have persisted its boot state through the bridge…
    if not results.get("app_persisted"):
        fails.append("app never persisted its boot state through the bridge")
    # …and the JS-initiated marker save must have landed in the data file.
    if not results.get("roundtrip"):
        fails.append("JS->bridge->disk round-trip failed")

    info = api.get_storage_info()
    if info.get("path") != str(Path(tmp)):
        fails.append(f"storage_info path mismatch: {info.get('path')!r}")

    if fails:
        print("SHELL TEST FAILED:")
        for f in fails:
            print("  -", f)
        return 1
    print("shell test OK — SPA loads, bridge injected, JS->disk round-trip works")
    print(f"  title={results.get('title')!r} data_dir={tmp}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
