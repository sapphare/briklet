"""Batch C1 unittest suite for briklet_store.py + app.py Api bridge.

Run (from app/):  python3 -m unittest macos/test_store.py
or:               python3 macos/test_store.py

Covers the ARCH §4.5 lockdir protocol across real processes, stale-lock
recovery, busy timeouts, revision-checked saves, atomic-write crash
safety, canonical path hardening, and the pywebview Api contract.
"""

from __future__ import annotations

import hashlib
import inspect
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
from pathlib import Path
from unittest import mock

MACOS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(MACOS_DIR))

import briklet_store as store  # noqa: E402

# app.py imports pywebview at module load; stub it when the GUI dependency
# is absent (headless CI) — the Api state methods never touch webview.
try:
    import webview  # noqa: F401
except ImportError:  # pragma: no cover - environment dependent
    stub = types.ModuleType("webview")
    stub.settings = {}
    stub.FileDialog = object
    sys.modules["webview"] = stub

import app as shell_app  # noqa: E402

HOLDER_SCRIPT = '''
import sys, time
from pathlib import Path
sys.path.insert(0, sys.argv[4])
import briklet_store as store
directory = Path(sys.argv[1])
token = store._acquire_lock(directory, tool="test-holder")
Path(sys.argv[2]).write_text(token)
time.sleep(float(sys.argv[3]))
store._release_lock(directory, token)
'''

CONFLICT_CHILD_SCRIPT = '''
import json, sys, time
from pathlib import Path
sys.path.insert(0, sys.argv[4])
import briklet_store as store
store.default_data_dir = lambda: Path(sys.argv[1])
bundle = store.load_state_bundle()
Path(sys.argv[2]).write_text(bundle["revision"] or "")
go = Path(sys.argv[3])
for _ in range(600):
    if go.exists():
        break
    time.sleep(0.02)
try:
    store.save_state("{\\"child\\": true}", expected_revision=bundle["revision"])
    print(json.dumps({"ok": True}))
except store.StateConflictError as exc:
    print(json.dumps({"ok": False, "conflict": exc.current_revision}))
'''


def wait_for(path: Path, timeout: float = 15.0) -> str:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if path.exists():
            return path.read_text(encoding="utf-8")
        time.sleep(0.02)
    raise AssertionError(f"timed out waiting for {path}")


class StoreTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="briklet-store-test-")
        self.tmp = Path(self._tmp.name)
        self._orig_default_data_dir = store.default_data_dir
        self._orig_lock_timeout = store.LOCK_TIMEOUT_SECONDS
        store.default_data_dir = lambda: self.tmp
        self.state_file = self.tmp / store.STATE_FILE

    def tearDown(self):
        store.default_data_dir = self._orig_default_data_dir
        store.LOCK_TIMEOUT_SECONDS = self._orig_lock_timeout
        self._tmp.cleanup()

    @staticmethod
    def _stop(proc):
        if proc.poll() is None:
            proc.kill()
        try:
            proc.wait(timeout=10)
        except Exception:
            pass
        for stream in (proc.stdout, proc.stderr):
            if stream is not None:
                stream.close()

    def spawn_holder(self, directory: Path, ready: Path, seconds: float):
        script = self.tmp / f"holder-{ready.name}.py"
        script.write_text(HOLDER_SCRIPT, encoding="utf-8")
        proc = subprocess.Popen(
            [sys.executable, str(script), str(directory), str(ready), str(seconds), str(MACOS_DIR)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.addCleanup(self._stop, proc)
        wait_for(ready)
        return proc

    def write_lock(self, owner: dict, age_seconds: float = 0.0):
        lock_dir = self.tmp / store.LOCK_DIR_NAME
        lock_dir.mkdir(exist_ok=True)
        (lock_dir / "owner.json").write_text(json.dumps(owner), encoding="utf-8")
        if age_seconds:
            past = time.time() - age_seconds
            os.utime(lock_dir, (past, past))
        return lock_dir


class BundleAndCheckedSaveTests(StoreTestCase):
    def test_missing_state_bundle_is_none_pair(self):
        self.assertEqual(store.load_state_bundle(), {"state": None, "revision": None})
        self.assertIsNone(store.load_state())

    def test_round_trip_revision_parity_and_mode(self):
        result = store.save_state('{"hello": "world"}')
        expected = hashlib.sha256(b'{"hello": "world"}').hexdigest()
        self.assertEqual(result, {"revision": expected})
        self.assertEqual(store.load_state_bundle(), {"state": '{"hello": "world"}', "revision": expected})
        self.assertEqual(store.load_state(), '{"hello": "world"}')
        info = store.storage_info()
        self.assertEqual(info["revision"], expected)
        self.assertEqual(info["path"], str(self.tmp))
        mode = os.stat(self.state_file).st_mode & 0o777
        self.assertEqual(mode, 0o600)

    def test_checked_save_accepts_current_and_rejects_stale(self):
        rev1 = store.save_state('{"v": 1}')["revision"]
        with self.assertRaises(store.StateConflictError) as ctx:
            store.save_state('{"v": 2}', expected_revision="0" * 64)
        self.assertEqual(ctx.exception.current_revision, rev1)
        self.assertEqual(ctx.exception.currentRevision, rev1)
        self.assertEqual(store.load_state(), '{"v": 1}')
        rev2 = store.save_state('{"v": 2}', expected_revision=rev1)["revision"]
        self.assertNotEqual(rev2, rev1)
        self.assertEqual(store.load_state(), '{"v": 2}')

    def test_checked_save_against_missing_file_conflicts_with_none(self):
        with self.assertRaises(store.StateConflictError) as ctx:
            store.save_state('{"v": 1}', expected_revision="abc")
        self.assertIsNone(ctx.exception.current_revision)
        self.assertFalse(self.state_file.exists())

    def test_empty_expected_revision_is_a_mismatch_not_unconditional(self):
        rev1 = store.save_state('{"v": 1}')["revision"]
        with self.assertRaises(store.StateConflictError) as ctx:
            store.save_state('{"v": 2}', expected_revision="")
        self.assertEqual(ctx.exception.current_revision, rev1)

    def test_thread_race_same_revision_exactly_one_wins(self):
        rev1 = store.save_state('{"v": 1}')["revision"]
        outcomes = []

        def attempt(payload):
            try:
                outcomes.append(("ok", store.save_state(payload, expected_revision=rev1)["revision"]))
            except store.StateConflictError as exc:
                outcomes.append(("conflict", exc.current_revision))

        threads = [
            threading.Thread(target=attempt, args=('{"writer": "a"}',)),
            threading.Thread(target=attempt, args=('{"writer": "b"}',)),
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=10)
        self.assertEqual(sorted(kind for kind, _ in outcomes), ["conflict", "ok"])
        final = store.load_state()
        self.assertIn(final, ('{"writer": "a"}', '{"writer": "b"}'))
        self.assertEqual(
            store.load_state_bundle()["revision"],
            hashlib.sha256(final.encode("utf-8")).hexdigest(),
        )


class AtomicWriteTests(StoreTestCase):
    def test_crash_before_replace_keeps_old_json_and_cleans_temp(self):
        store.save_state('{"v": 1}')
        before = sorted(p.name for p in self.tmp.iterdir())
        real_replace = os.replace

        def flaky_replace(src, dst):
            # Crash only the state-file replace (the lock-owner atomic
            # write also uses os.replace and must keep working).
            if str(dst).endswith(store.STATE_FILE):
                raise OSError("simulated crash")
            return real_replace(src, dst)

        with mock.patch("os.replace", side_effect=flaky_replace):
            with self.assertRaises(store.StateIOError) as ctx:
                store.save_state('{"v": 2}')
        self.assertNotIn(str(self.tmp), str(ctx.exception))
        self.assertEqual(store.load_state(), '{"v": 1}')
        self.assertEqual(sorted(p.name for p in self.tmp.iterdir()), before)
        self.assertEqual(list(self.tmp.glob(".briklet-*.tmp")), [])
        self.assertFalse((self.tmp / store.LOCK_DIR_NAME).exists())


class LockProtocolTests(StoreTestCase):
    def test_dead_pid_stale_lock_is_recovered(self):
        dead = subprocess.Popen([sys.executable, "-c", "pass"])
        dead.wait(timeout=10)
        lock_dir = self.write_lock({
            "pid": dead.pid,
            "host": socket.gethostname(),
            "token": "stale-token",
            "acquiredAt": "2026-01-01T00:00:00+00:00",
            "tool": "dead-writer",
        })
        result = store.save_state('{"recovered": true}')
        self.assertIn("revision", result)
        self.assertEqual(store.load_state(), '{"recovered": true}')
        self.assertFalse(lock_dir.exists())
        self.assertEqual(list(self.tmp.glob(".briklet.lock.stale-*")), [])

    def test_live_pid_lock_with_expired_mtime_is_not_stolen(self):
        # Binding P2-2 rule: a live same-host pid decides staleness by
        # liveness alone; an old lock-dir mtime never steals it.
        lock_dir = self.write_lock({
            "pid": os.getpid(),
            "host": socket.gethostname(),
            "token": "old-token",
            "acquiredAt": "2026-01-01T00:00:00+00:00",
            "tool": "slow-writer",
        }, age_seconds=11.0)
        store.LOCK_TIMEOUT_SECONDS = 0.4
        with self.assertRaises(store.StateBusyError):
            store.save_state('{"recovered": true}')
        self.assertFalse(self.state_file.exists())
        owner = json.loads((lock_dir / "owner.json").read_text(encoding="utf-8"))
        self.assertEqual(owner["token"], "old-token")
        self.assertEqual(list(self.tmp.glob(".briklet.lock.stale-*")), [])

    def test_missing_or_corrupt_owner_with_expired_mtime_is_recovered(self):
        for case in ("missing", "corrupt"):
            with self.subTest(case=case):
                lock_dir = self.tmp / store.LOCK_DIR_NAME
                lock_dir.mkdir(exist_ok=True)
                if case == "corrupt":
                    (lock_dir / "owner.json").write_text("{not json", encoding="utf-8")
                past = time.time() - 11.0
                os.utime(lock_dir, (past, past))
                store.save_state('{"recovered": true}')
                self.assertEqual(store.load_state(), '{"recovered": true}')
                self.assertFalse(lock_dir.exists())
                self.assertEqual(list(self.tmp.glob(".briklet.lock.stale-*")), [])

    def test_corrupt_owner_fresh_lock_is_not_stolen(self):
        lock_dir = self.tmp / store.LOCK_DIR_NAME
        lock_dir.mkdir()
        (lock_dir / "owner.json").write_text("{not json", encoding="utf-8")
        store.LOCK_TIMEOUT_SECONDS = 0.4
        with self.assertRaises(store.StateBusyError):
            store.save_state('{"blocked": true}')
        self.assertTrue(lock_dir.exists())
        self.assertFalse(self.state_file.exists())

    def test_foreign_host_owner_with_expired_mtime_is_recovered(self):
        lock_dir = self.write_lock({
            "pid": os.getpid(),
            "host": "other-host.invalid",
            "token": "foreign-token",
            "acquiredAt": "2026-01-01T00:00:00+00:00",
            "tool": "foreign-writer",
        }, age_seconds=11.0)
        store.save_state('{"recovered": true}')
        self.assertEqual(store.load_state(), '{"recovered": true}')
        self.assertFalse(lock_dir.exists())
        self.assertEqual(list(self.tmp.glob(".briklet.lock.stale-*")), [])

    def test_fifo_owner_with_expired_mtime_is_recovered_without_blocking(self):
        # F-1: a FIFO owner.json must be rejected by lstat before any
        # open can block; old mtime then recovers the lock quickly.
        lock_dir = self.tmp / store.LOCK_DIR_NAME
        lock_dir.mkdir()
        os.mkfifo(lock_dir / "owner.json")
        past = time.time() - 11.0
        os.utime(lock_dir, (past, past))
        started = time.monotonic()
        store.save_state('{"recovered": true}')
        self.assertLess(time.monotonic() - started, 5.0)
        self.assertEqual(store.load_state(), '{"recovered": true}')
        self.assertEqual(list(self.tmp.glob(".briklet.lock.stale-*")), [])

    def test_out_of_range_pid_owner_with_expired_mtime_is_recovered(self):
        # F-1: pids outside the C-int range make the owner unusable
        # (mtime fallback) instead of raising OverflowError.
        for pid in (2**31, 10**30):
            with self.subTest(pid=pid):
                lock_dir = self.write_lock({
                    "pid": pid,
                    "host": socket.gethostname(),
                    "token": "huge-pid-token",
                    "acquiredAt": "2026-01-01T00:00:00+00:00",
                    "tool": "corrupt-writer",
                }, age_seconds=11.0)
                store.save_state('{"recovered": true}')
                self.assertEqual(store.load_state(), '{"recovered": true}')
                self.assertFalse(lock_dir.exists())
                self.assertEqual(list(self.tmp.glob(".briklet.lock.stale-*")), [])

    def test_symlinked_owner_with_expired_mtime_is_recovered_and_cleaned(self):
        lock_dir = self.tmp / store.LOCK_DIR_NAME
        lock_dir.mkdir()
        real_owner = self.tmp / "real-owner.json"
        real_owner.write_text(json.dumps({
            "pid": os.getpid(),
            "host": socket.gethostname(),
            "token": "symlinked-token",
            "acquiredAt": "2026-01-01T00:00:00+00:00",
            "tool": "symlink-writer",
        }), encoding="utf-8")
        (lock_dir / "owner.json").symlink_to(real_owner)
        past = time.time() - 11.0
        os.utime(lock_dir, (past, past))
        store.save_state('{"recovered": true}')
        self.assertEqual(store.load_state(), '{"recovered": true}')
        self.assertTrue(real_owner.exists())
        self.assertEqual(list(self.tmp.glob(".briklet.lock.stale-*")), [])

    def test_wrong_token_release_keeps_lock(self):
        token = store._acquire_lock(self.tmp, tool="test-wrong-token")
        self.addCleanup(lambda: store._release_lock(self.tmp, token))
        lock_dir = self.tmp / store.LOCK_DIR_NAME
        store._release_lock(self.tmp, "wrong-token")
        self.assertTrue(lock_dir.exists())
        store._release_lock(self.tmp, token)
        self.assertFalse(lock_dir.exists())

    def test_locked_same_dir_is_reentrant(self):
        lock_dir = self.tmp / store.LOCK_DIR_NAME
        with store._locked(self.tmp, tool="test-reentrant") as outer_token:
            self.assertTrue(lock_dir.exists())
            with store._locked(self.tmp, tool="test-reentrant") as inner_token:
                self.assertEqual(inner_token, outer_token)
                self.assertTrue(lock_dir.exists())
            self.assertTrue(lock_dir.exists())
        self.assertFalse(lock_dir.exists())

    def test_live_holder_blocks_until_timeout_then_busy_and_recovers_after_kill(self):
        ready = self.tmp / "holder-ready.txt"
        proc = self.spawn_holder(self.tmp, ready, seconds=30)
        store.LOCK_TIMEOUT_SECONDS = 0.4
        started = time.monotonic()
        with self.assertRaises(store.StateBusyError):
            store.save_state('{"blocked": true}')
        self.assertLess(time.monotonic() - started, 5.0)
        self.assertFalse(self.state_file.exists())
        proc.kill()
        proc.wait(timeout=10)
        # Holder died without releasing: dead-PID stale recovery unblocks us.
        store.save_state('{"after": "kill"}')
        self.assertEqual(store.load_state(), '{"after": "kill"}')

    def test_two_process_expected_revision_conflict_preserves_winner(self):
        rev1 = store.save_state('{"parent": 1}')["revision"]
        script = self.tmp / "conflict-child.py"
        script.write_text(CONFLICT_CHILD_SCRIPT, encoding="utf-8")
        rev_seen = self.tmp / "child-revision.txt"
        go = self.tmp / "child-go.txt"
        proc = subprocess.Popen(
            [sys.executable, str(script), str(self.tmp), str(rev_seen), str(go), str(MACOS_DIR)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.addCleanup(self._stop, proc)
        self.assertEqual(wait_for(rev_seen).strip(), rev1)
        rev2 = store.save_state('{"parent": 2}', expected_revision=rev1)["revision"]
        go.write_text("go", encoding="utf-8")
        out, err = proc.communicate(timeout=20)
        self.assertEqual(proc.returncode, 0, err)
        payload = json.loads(out.strip().splitlines()[-1])
        self.assertEqual(payload, {"ok": False, "conflict": rev2})
        self.assertEqual(store.load_state(), '{"parent": 2}')


class ChangeDataFolderTests(StoreTestCase):
    def test_migrate_then_adopt_returns_revision(self):
        rev1 = store.save_state('{"v": 1}')["revision"]
        second = self.tmp / "second"
        switched = store.change_data_folder(str(second))
        self.assertEqual(switched["cancelled"], False)
        self.assertEqual(switched["adopted"], False)
        self.assertEqual(switched["revision"], rev1)
        self.assertEqual(store.load_state(), '{"v": 1}')
        third = self.tmp / "third"
        third.mkdir()
        (third / store.STATE_FILE).write_text('{"adopted": true}', encoding="utf-8")
        switched = store.change_data_folder(str(third))
        self.assertEqual(switched["adopted"], True)
        self.assertEqual(switched["revision"], hashlib.sha256(b'{"adopted": true}').hexdigest())
        self.assertEqual(store.load_state(), '{"adopted": true}')
        self.assertEqual(store._load_desktop_config()["data_dir"], str(third))

    def test_change_folder_busy_under_foreign_lock_cancels_without_switching(self):
        store.save_state('{"v": 1}')
        ready = self.tmp / "holder-ready.txt"
        proc = self.spawn_holder(self.tmp, ready, seconds=30)
        store.LOCK_TIMEOUT_SECONDS = 0.4
        target = self.tmp / "elsewhere"
        switched = store.change_data_folder(str(target))
        self.assertEqual(switched["cancelled"], True)
        self.assertIn("error", switched)
        proc.kill()
        proc.wait(timeout=10)
        self.assertNotEqual(store._load_desktop_config().get("data_dir"), str(target))
        self.assertEqual(store.load_state(), '{"v": 1}')


    def test_writable_probe_does_not_follow_prefixed_symlink(self):
        # P2-1: a pre-existing .briklet-write-test symlink in the picked
        # folder must neither be followed (victim overwritten) nor removed.
        rev1 = store.save_state('{"v": 1}')["revision"]
        picked = self.tmp / "picked"
        picked.mkdir()
        victim = picked / "victim.txt"
        victim.write_text("PRECIOUS", encoding="utf-8")
        probe = picked / ".briklet-write-test"
        probe.symlink_to(victim)
        switched = store.change_data_folder(str(picked))
        self.assertEqual(switched["cancelled"], False)
        self.assertEqual(switched["adopted"], False)
        self.assertEqual(switched["revision"], rev1)
        self.assertEqual(victim.read_text(encoding="utf-8"), "PRECIOUS")
        self.assertTrue(probe.is_symlink())
        self.assertEqual(os.readlink(probe), str(victim))
        self.assertEqual(list(picked.glob(".briklet-write-test-*.tmp")), [])

    def test_change_folder_symlinked_state_target_rejected(self):
        store.save_state('{"v": 1}')
        picked = self.tmp / "picked-link-state"
        picked.mkdir()
        victim = picked / "victim.json"
        victim.write_text('{"victim": true}', encoding="utf-8")
        (picked / store.STATE_FILE).symlink_to(victim)
        switched = store.change_data_folder(str(picked))
        self.assertTrue(switched["cancelled"])
        self.assertIn("error", switched)
        self.assertEqual(victim.read_text(encoding="utf-8"), '{"victim": true}')
        self.assertNotEqual(store._load_desktop_config().get("data_dir"), str(picked))
        self.assertEqual(store.load_state(), '{"v": 1}')

    def test_change_folder_dangling_symlink_state_target_replaced_without_following(self):
        rev1 = store.save_state('{"v": 1}')["revision"]
        picked = self.tmp / "picked-dangling"
        picked.mkdir()
        victim = picked / "victim.json"
        (picked / store.STATE_FILE).symlink_to(victim)
        switched = store.change_data_folder(str(picked))
        self.assertEqual(switched["cancelled"], False)
        self.assertEqual(switched["adopted"], False)
        self.assertEqual(switched["revision"], rev1)
        self.assertFalse(victim.exists())
        target = picked / store.STATE_FILE
        self.assertFalse(target.is_symlink())
        self.assertEqual(target.read_text(encoding="utf-8"), '{"v": 1}')
        self.assertEqual(store.load_state(), '{"v": 1}')


class PathHardeningTests(StoreTestCase):
    def test_symlinked_state_file_rejected_and_target_untouched(self):
        target = self.tmp / "secret-target.json"
        target.write_text('{"secret": true}', encoding="utf-8")
        self.state_file.symlink_to(target)
        with self.assertRaises(ValueError):
            store.load_state_bundle()
        with self.assertRaises(ValueError):
            store.save_state('{"v": 2}')
        self.assertEqual(target.read_text(encoding="utf-8"), '{"secret": true}')
        self.assertTrue(self.state_file.is_symlink())

    def test_symlinked_parent_and_config_fail_closed(self):
        real_dir = self.tmp / "real-data"
        real_dir.mkdir()
        (real_dir / store.STATE_FILE).write_text('{"v": 1}', encoding="utf-8")
        link_dir = self.tmp / "link-data"
        link_dir.symlink_to(real_dir, target_is_directory=True)
        (self.tmp / store.CONFIG_FILE).write_text(
            json.dumps({"data_dir": str(link_dir)}), encoding="utf-8")
        with self.assertRaises(ValueError):
            store.data_dir()

        # Symlinked desktop config.json itself must fail closed too.
        (self.tmp / store.CONFIG_FILE).unlink()
        real_cfg = self.tmp / "real-config.json"
        real_cfg.write_text(json.dumps({"data_dir": str(real_dir)}), encoding="utf-8")
        (self.tmp / store.CONFIG_FILE).symlink_to(real_cfg)
        with self.assertRaises(ValueError):
            store.data_dir()

    def test_traversal_and_relative_data_dir_rejected(self):
        for bad in ("../../etc", "~/../../etc", "relative/dir"):
            (self.tmp / store.CONFIG_FILE).write_text(
                json.dumps({"data_dir": bad}), encoding="utf-8")
            with self.assertRaises(ValueError, msg=bad):
                store.data_dir()

    def test_change_folder_rejects_traversal_nul_relative_and_file_targets(self):
        for bad in ("../../etc", "relative/path", "bad\x00dir", "bad\x07dir"):
            switched = store.change_data_folder(bad)
            self.assertTrue(switched["cancelled"], bad)
            self.assertIn("error", switched)
        a_file = self.tmp / "a-file"
        a_file.write_text("x", encoding="utf-8")
        switched = store.change_data_folder(str(a_file))
        self.assertTrue(switched["cancelled"])

    def test_world_writable_state_and_wrong_uid_rejected(self):
        store.save_state('{"v": 1}')
        os.chmod(self.state_file, 0o666)
        with self.assertRaises(ValueError):
            store.load_state_bundle()
        with self.assertRaises(ValueError):
            store.save_state('{"v": 2}')
        os.chmod(self.state_file, 0o600)
        with mock.patch.object(os, "getuid", return_value=os.getuid() + 1):
            with self.assertRaises(ValueError):
                store.load_state_bundle()

    def test_fifo_state_target_rejected(self):
        os.mkfifo(self.state_file)
        with self.assertRaises(ValueError):
            store.load_state_bundle()

    def test_unreadable_state_raises_generic_typed_error_without_path(self):
        store.save_state('{"v": 1}')
        os.chmod(self.state_file, 0o000)
        try:
            with self.assertRaises(store.StateIOError) as ctx:
                store.load_state_bundle()
            self.assertNotIn(str(self.state_file), str(ctx.exception))
            self.assertNotIn(str(self.tmp), str(ctx.exception))
            with self.assertRaises(store.StateIOError) as ctx2:
                store.save_state('{"v": 2}')
            self.assertNotIn(str(self.state_file), str(ctx2.exception))
        finally:
            os.chmod(self.state_file, 0o600)
        self.assertEqual(store.load_state(), '{"v": 1}')
        self.assertFalse((self.tmp / store.LOCK_DIR_NAME).exists())

    def test_unreadable_desktop_config_fails_closed(self):
        config = self.tmp / store.CONFIG_FILE
        config.write_text(json.dumps({"data_dir": str(self.tmp / "other")}), encoding="utf-8")
        os.chmod(config, 0o000)
        try:
            with self.assertRaises(store.StateIOError) as ctx:
                store.data_dir()
            self.assertNotIn(str(config), str(ctx.exception))
            with self.assertRaises(store.StateIOError):
                store.load_state_bundle()
        finally:
            os.chmod(config, 0o600)

    def test_corrupt_desktop_config_keeps_legacy_fallback(self):
        config = self.tmp / store.CONFIG_FILE
        config.write_text("{not json", encoding="utf-8")
        self.assertEqual(store.data_dir(), self.tmp)
        config.write_bytes(b"\xff\xfe{}")
        self.assertEqual(store.data_dir(), self.tmp)

    def test_oversized_desktop_config_is_state_io_error_not_path_unsafe(self):
        # F-3: size-cap failures are StateIOError (bridge STATE_UNREADABLE),
        # strictly distinct from ValueError path-safety failures.
        config = self.tmp / store.CONFIG_FILE
        config.write_bytes(b" " * (store.MAX_CONFIG_BYTES + 1) + b"{}")
        with self.assertRaises(store.StateIOError):
            store.data_dir()

    def test_storage_info_does_not_follow_symlinked_state(self):
        target = self.tmp / "secret-target.json"
        target.write_text('{"secret": "' + "x" * 64 + '"}', encoding="utf-8")
        self.state_file.symlink_to(target)
        info = store.storage_info()
        self.assertEqual(info["size_bytes"], 0)
        self.assertIsNone(info["revision"])
        self.assertEqual(
            target.read_text(encoding="utf-8"), '{"secret": "' + "x" * 64 + '"}'
        )

    def test_world_writable_change_target_rejected(self):
        target = self.tmp / "open-data"
        target.mkdir()
        os.chmod(target, 0o777)
        try:
            switched = store.change_data_folder(str(target))
            self.assertTrue(switched["cancelled"])
        finally:
            os.chmod(target, 0o755)


class ApiBridgeTests(StoreTestCase):
    def setUp(self):
        super().setUp()
        self.api = shell_app.Api()

    def test_bundle_and_save_return_contract(self):
        self.assertEqual(self.api.load_state_bundle(), {"state": None, "revision": None})
        saved = self.api.save_state('{"v": 1}')
        rev1 = hashlib.sha256(b'{"v": 1}').hexdigest()
        self.assertEqual(saved, {"revision": rev1})
        self.assertEqual(self.api.load_state(), '{"v": 1}')
        self.assertEqual(self.api.load_state_bundle()["revision"], rev1)
        conflict = self.api.save_state('{"v": 2}', "0" * 64)
        self.assertEqual(conflict, {"conflict": True, "revision": rev1})
        self.assertEqual(self.api.load_state(), '{"v": 1}')
        saved2 = self.api.save_state('{"v": 2}', rev1)
        self.assertEqual(saved2["revision"], hashlib.sha256(b'{"v": 2}').hexdigest())

    def test_busy_returns_structured_dict_never_raises(self):
        rev1 = store.save_state('{"v": 1}')["revision"]
        ready = self.tmp / "holder-ready.txt"
        proc = self.spawn_holder(self.tmp, ready, seconds=30)
        store.LOCK_TIMEOUT_SECONDS = 0.4
        result = self.api.save_state('{"v": 2}', rev1)
        self.assertEqual(result, {"busy": True, "error": "STATE_BUSY"})
        proc.kill()
        proc.wait(timeout=10)
        self.assertEqual(self.api.load_state(), '{"v": 1}')

    def test_api_unreadable_state_returns_generic_error_without_path(self):
        store.save_state('{"v": 1}')
        os.chmod(self.state_file, 0o000)
        try:
            bundle = self.api.load_state_bundle()
            saved = self.api.save_state('{"v": 2}')
        finally:
            os.chmod(self.state_file, 0o600)
        self.assertEqual(bundle, {"error": "STATE_UNREADABLE"})
        self.assertEqual(saved, {"error": "STATE_UNREADABLE"})
        blob = json.dumps(bundle) + json.dumps(saved)
        self.assertNotIn(str(self.state_file), blob)
        self.assertNotIn(str(self.tmp), blob)
        self.assertEqual(self.api.load_state(), '{"v": 1}')

    def test_api_symlinked_state_returns_path_unsafe(self):
        target = self.tmp / "secret-target.json"
        target.write_text('{"secret": true}', encoding="utf-8")
        self.state_file.symlink_to(target)
        self.assertEqual(self.api.load_state_bundle(), {"error": "PATH_UNSAFE"})
        self.assertEqual(self.api.save_state('{"v": 2}'), {"error": "PATH_UNSAFE"})
        self.assertEqual(target.read_text(encoding="utf-8"), '{"secret": true}')

    def test_api_save_never_raises_for_out_of_range_pid_lock(self):
        # F-1: a corrupt huge-pid lock must recover by mtime, never
        # propagate OverflowError across the bridge.
        self.write_lock({
            "pid": 10**30,
            "host": socket.gethostname(),
            "token": "huge-pid-token",
            "acquiredAt": "2026-01-01T00:00:00+00:00",
            "tool": "corrupt-writer",
        }, age_seconds=11.0)
        saved = self.api.save_state('{"v": 1}')
        self.assertIn("revision", saved)
        self.assertEqual(self.api.load_state(), '{"v": 1}')

    def test_api_invalid_utf8_state_returns_state_unreadable(self):
        # F-3: UnicodeDecodeError subclasses ValueError, so it must be
        # caught first and classified as STATE_UNREADABLE, not PATH_UNSAFE.
        self.state_file.write_bytes(b"\xff\xfe{}")
        self.assertEqual(self.api.load_state_bundle(), {"error": "STATE_UNREADABLE"})

    def test_api_lone_surrogate_save_returns_validation_error(self):
        # F-3: lone-surrogate input fails UTF-8 encoding on save and
        # must surface as VALIDATION_ERROR with nothing written.
        with self.assertRaises(UnicodeEncodeError):
            store.save_state('{"x": "\ud800"}')
        result = self.api.save_state('{"x": "\ud800"}')
        self.assertEqual(result, {"error": "VALIDATION_ERROR"})
        self.assertFalse(self.state_file.exists())

    def test_keychain_and_external_methods_unchanged(self):
        self.assertIn("add-generic-password", inspect.getsource(shell_app.Api.set_ai_key))
        self.assertIn("security", inspect.getsource(shell_app.Api.set_ai_key))
        self.assertIn("find-generic-password", inspect.getsource(shell_app.Api.get_ai_key))
        self.assertIn("delete-generic-password", inspect.getsource(shell_app.Api.delete_ai_key))
        self.assertIn("http://", inspect.getsource(shell_app.Api.open_external))


if __name__ == "__main__":
    unittest.main(verbosity=2)
