"""Non-GUI unit tests for the desktop backup export (app.py save_backup).

Run (from app/):  python3 -m unittest macos/test_backup.py
or:               python3 macos/test_backup.py

Covers the strict SAFE_FILENAME_RE validation, the atomic write in the
chosen directory (contents byte-exact, no temp litter), the dialog
cancel/failure mapping, and the path-free error contract — Api.save_backup
never returns a filesystem path across the bridge.
"""

from __future__ import annotations

import sys
import tempfile
import types
import unittest
from pathlib import Path

MACOS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(MACOS_DIR))

try:
    import webview  # noqa: F401
except ImportError:
    stub = types.ModuleType("webview")
    stub.FileDialog = types.SimpleNamespace(SAVE="save", FOLDER="folder")
    sys.modules["webview"] = stub

import app as shell_app  # noqa: E402

GOOD_NAME = "briklet_backup_2026-12-15_13-05-09.json"
CONTENT = '{"schemaVersion": 2, "texts": []}'


class _FakeWindow:
    """Minimal pywebview window stub: records the dialog call, returns a preset."""

    def __init__(self, result):
        self.result = result
        self.calls = []

    def create_file_dialog(self, dialog_type, directory="", **kwargs):
        self.calls.append((dialog_type, directory, kwargs))
        return self.result


class SaveBackupToTests(unittest.TestCase):
    def test_writes_validated_file_atomically_with_exact_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = shell_app.save_backup_to(tmp, GOOD_NAME, CONTENT)
            self.assertEqual(result, {"status": "saved"})
            target = Path(tmp) / GOOD_NAME
            self.assertEqual(target.read_text(encoding="utf-8"), CONTENT)
            # Atomic temp+replace leaves no litter behind.
            self.assertEqual([p.name for p in Path(tmp).iterdir()], [GOOD_NAME])

    def test_rejects_traversal_and_unsafe_names_without_writing(self):
        bad_names = [
            "../escape.json",
            "sub/" + GOOD_NAME,
            GOOD_NAME + "/../x.json",
            "briklet_backup_2026-12-15_13-05-09.txt",
            "backup.json",
            "briklet_backup_2026-12-15_13-05-09.json ",  # trailing space
            "",
            None,
            123,
        ]
        with tempfile.TemporaryDirectory() as tmp:
            for name in bad_names:
                with self.subTest(name=name):
                    result = shell_app.save_backup_to(tmp, name, CONTENT)
                    self.assertEqual(result, {"error": "BACKUP_WRITE_FAILED"})
            self.assertEqual(list(Path(tmp).iterdir()), [])

    def test_rejects_non_string_content_and_missing_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(
                shell_app.save_backup_to(tmp, GOOD_NAME, b"bytes"),
                {"error": "BACKUP_WRITE_FAILED"},
            )
            self.assertEqual(
                shell_app.save_backup_to(Path(tmp) / "nope", GOOD_NAME, CONTENT),
                {"error": "BACKUP_WRITE_FAILED"},
            )
            # Error dicts are path-free: no local path ever crosses back.
            self.assertNotIn(tmp, repr(shell_app.save_backup_to(tmp, "../x.json", CONTENT)))


class ApiSaveBackupTests(unittest.TestCase):
    def _api_with(self, window):
        api = shell_app.Api()
        api.bind_window(window)
        return api

    def test_saved_in_chosen_directory_under_validated_name(self):
        with tempfile.TemporaryDirectory() as tmp:
            # Dialog returns the user's typed path; only its directory is
            # honored, the file always lands under the validated name.
            window = _FakeWindow((str(Path(tmp) / "whatever-the-user-typed.json"),))
            api = self._api_with(window)
            result = api.save_backup(GOOD_NAME, CONTENT)
            self.assertEqual(result, {"status": "saved"})
            self.assertEqual((Path(tmp) / GOOD_NAME).read_text(encoding="utf-8"), CONTENT)
            self.assertFalse((Path(tmp) / "whatever-the-user-typed.json").exists())
            dialog_type = window.calls[0][0]
            self.assertEqual(dialog_type, getattr(shell_app.webview.FileDialog, "SAVE", "save"))
            self.assertEqual(window.calls[0][2].get("save_filename"), GOOD_NAME)

    def test_dialog_cancelled_maps_to_cancelled(self):
        window = _FakeWindow(None)
        api = self._api_with(window)
        self.assertEqual(api.save_backup(GOOD_NAME, CONTENT), {"status": "cancelled"})

    def test_invalid_filename_never_opens_dialog(self):
        window = _FakeWindow(("x",))
        api = self._api_with(window)
        self.assertEqual(api.save_backup("../escape.json", CONTENT), {"error": "BACKUP_WRITE_FAILED"})
        self.assertEqual(window.calls, [])

    def test_no_window_is_generic_error(self):
        api = shell_app.Api()  # never bound
        self.assertEqual(api.save_backup(GOOD_NAME, CONTENT), {"error": "BACKUP_WRITE_FAILED"})


if __name__ == "__main__":
    unittest.main()
