"""Briklet desktop data store — pure stdlib, no pywebview dependency.

The macOS app persists the whole AppState as one JSON file
(briklet_state.json) inside a *user-visible* data folder, so the user can
always see exactly where their data lives (Settings → Data & Storage shows the
path, can reveal it in Finder, and can relocate it).

Default folder: ~/Library/Application Support/Briklet
A custom choice is remembered in config.json, which always lives next to the
*default* folder (so the app can always find its own config).

Batch C1 hardening (BRK initiative):
- Cross-process advisory lockdir (<dataDir>/.briklet.lock, owner.json with
  pid/host/token) shared with the MCP server protocol, plus a module-level
  threading.RLock serializing pywebview bridge threads in-process.
  Staleness (binding rule, mirrored in mcp/src/lock.mjs): a valid
  same-host owner with a live pid is never stolen, even past 10 s; a dead
  same-host pid is stale immediately; otherwise stale only by mtime.
  Filesystem read/write failures surface as StateIOError with generic,
  path-free messages.
- Revision-checked saves: every save runs under the lock, re-reads the
  current revision (SHA-256 of the exact state-file bytes), and refuses to
  overwrite a newer file when expected_revision is supplied
  (StateConflictError). expected_revision=None keeps the legacy
  unconditional (but still locked) write.
- Atomic writes: temp file in the same directory, flush + fsync, mode
  0o600, os.replace, best-effort directory fsync.
- Canonical path checks: symlink components (macOS /var, /tmp, /etc system
  aliases excepted), '..' traversal, NUL/control characters, non-regular
  files, wrong-UID ownership and world-writable targets fail closed.

Self-test: python3 briklet_store.py
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
import shutil
import socket
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

APP_NAME = "Briklet"
STATE_FILE = "briklet_state.json"
CONFIG_FILE = "config.json"

LOCK_DIR_NAME = ".briklet.lock"
LOCK_TIMEOUT_SECONDS = 2.0
LOCK_STALE_SECONDS = 10.0

MAX_STATE_BYTES = 50 * 1024 * 1024
MAX_CONFIG_BYTES = 1024 * 1024
MAX_LOCK_OWNER_BYTES = 64 * 1024
# Owner PIDs outside the C-int range are unusable (mtime fallback), never probed.
MAX_LOCK_PID = 2_147_483_647

# macOS system symlink aliases tolerated by the path checks: the textual
# prefix (as written in paths under /var, /tmp or /etc) mapped to its
# canonical target. Any other symlink component fails closed.
_SYSTEM_ALIASES = {
    "/var": "/private/var",
    "/tmp": "/private/tmp",
    "/etc": "/private/etc",
}

# Serializes bridge threads inside this process; the lockdir arbitrates
# between processes. _locked() holds both (thread lock outermost).
_THREAD_LOCK = threading.RLock()
_lock_local = threading.local()


class StateConflictError(Exception):
    """expected_revision did not match the on-disk revision; nothing written."""

    def __init__(self, current_revision=None, message=None):
        self.current_revision = current_revision
        super().__init__(
            message or "State file was modified by another writer; refusing to overwrite."
        )

    @property
    def currentRevision(self):  # noqa: N802 - JS-facing alias
        return self.current_revision


class StateBusyError(Exception):
    """The cross-process state lock could not be acquired within the timeout."""


class StateIOError(Exception):
    """A filesystem read/write failed safely (generic message, no path echo)."""


# Well-known cloud-sync folders (macOS). "Easy syncing" = put the data folder
# inside one of these and the user's own cloud client does the rest. Detection
# is best-effort: each entry is (name, list of candidate paths); a candidate
# counts if it exists.
CLOUD_ROOTS: dict[str, list[str]] = {
    "Dropbox": ["~/Dropbox", "~/Library/CloudStorage/Dropbox"],
    "iCloud Drive": ["~/Library/Mobile Documents/com~apple~CloudDocs"],
    "Google Drive": ["~/Library/CloudStorage/GoogleDrive-*"],
    "OneDrive": ["~/Library/CloudStorage/OneDrive-*"],
    "Syncthing": ["~/Sync"],
}


def detect_cloud_roots() -> list[dict]:
    """Return [{name, path}] for every cloud-sync root present on this machine.

    Glob patterns (Google Drive / OneDrive are account-named folders) are
    expanded; the first match wins per service.
    """
    home = Path.home()
    found: list[dict] = []
    for name, candidates in CLOUD_ROOTS.items():
        for cand in candidates:
            expanded = Path(cand).expanduser() if not cand.endswith("*") else home / cand.replace("~/", "")
            if "*" in cand:
                matches = sorted(home.glob(cand.replace("~/", "")))
                if matches:
                    found.append({"name": name, "path": str(matches[0])})
                    break
            elif expanded.exists():
                found.append({"name": name, "path": str(expanded)})
                break
    return found


def sync_status() -> dict:
    """Which cloud root (if any) the current data folder lives inside.

    Returns {"root": name-or-None, "roots": [{name, path}, ...]} — the web UI
    uses this to show the user's own cloud client does the rest. Detection
    is best-effort: each entry is (name, list of candidate paths); a candidate
    counts if it exists.
    """
    roots = detect_cloud_roots()
    current = str(data_dir()).rstrip("/")
    inside = next(
        (r["name"] for r in roots if current == str(r["path"]).rstrip("/") or current.startswith(str(r["path"]).rstrip("/") + "/")),
        None,
    )
    return {"root": inside, "roots": roots}


def default_data_dir() -> Path:
    base = Path.home() / "Library" / "Application Support"
    d = base / APP_NAME
    d.mkdir(parents=True, exist_ok=True)
    return d


def config_path() -> Path:
    return default_data_dir() / CONFIG_FILE


# --- canonical path hardening ----------------------------------------------


def _assert_clean_path_string(raw) -> str:
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("path must be a non-empty string")
    if "\x00" in raw or any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in raw):
        raise ValueError("path contains control characters")
    return raw


def _assert_no_parent_segments(raw: str) -> None:
    if ".." in re.split(r"[\\/]+", raw):
        raise ValueError("path must not contain '..' segments")


def _assert_safe_path_components(path: Path) -> None:
    """Reject symlink components (macOS system aliases excepted).

    Walks existing prefixes only; a missing tail is the caller's concern
    (creation flows check again after mkdir).
    """
    current = path.anchor or "/"
    for part in path.parts:
        if part in ("/", "\\"):
            continue
        current = os.path.join(current, part)
        try:
            st = os.lstat(current)
        except FileNotFoundError:
            return
        except OSError as exc:
            raise ValueError("path component could not be inspected") from exc
        if _is_symlink_mode(st.st_mode):
            real = os.path.realpath(current)
            if _SYSTEM_ALIASES.get(current) != real:
                raise ValueError("path contains a symbolic link")


def _is_symlink_mode(mode: int) -> bool:
    import stat as _stat

    return _stat.S_ISLNK(mode)


def _assert_safe_existing_file(path: Path) -> os.stat_result:
    """Regular-file, ownership and permission gate for an existing file."""
    _assert_safe_path_components(path)
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        raise
    except OSError as exc:
        raise ValueError("file could not be inspected") from exc
    import stat as _stat

    if _stat.S_ISLNK(st.st_mode) or not _stat.S_ISREG(st.st_mode):
        raise ValueError("path is not a regular file")
    if hasattr(os, "getuid") and st.st_uid != os.getuid():
        raise ValueError("file is not owned by the current user")
    if st.st_mode & 0o002:
        raise ValueError("file is world-writable")
    return st


def _assert_safe_existing_dir(path: Path) -> os.stat_result:
    """Directory counterpart of _assert_safe_existing_file."""
    _assert_safe_path_components(path)
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        raise
    except OSError as exc:
        raise ValueError("directory could not be inspected") from exc
    import stat as _stat

    if _stat.S_ISLNK(st.st_mode) or not _stat.S_ISDIR(st.st_mode):
        raise ValueError("path is not a directory")
    if hasattr(os, "getuid") and st.st_uid != os.getuid():
        raise ValueError("directory is not owned by the current user")
    if st.st_mode & 0o002:
        raise ValueError("directory is world-writable")
    return st


def _safe_read_bytes(path: Path, max_bytes: int = MAX_STATE_BYTES) -> bytes:
    """Bounded safe read shared by the state file and desktop config.

    Pre-checks with _assert_safe_existing_file (lstat), then opens with
    O_RDONLY|O_NOFOLLOW and fstats the opened fd, requiring regular-file
    dev/ino/size/uid/mode to match the pre-check stat (TOCTOU guard),
    enforces the max-bytes cap, and reads exactly the inspected size.
    FileNotFoundError propagates for an absent file; ValueError only
    for an unsafe path (symlink/ownership/mode/regular-file safety);
    size-cap, TOCTOU-change and raw OSError surface as StateIOError
    with a generic message and no path echo.
    """
    import stat as _stat

    checked = _assert_safe_existing_file(Path(path))
    if checked.st_size > max_bytes:
        raise StateIOError("file exceeds maximum size")
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
    except FileNotFoundError:
        raise
    except OSError as exc:
        raise StateIOError("file could not be read safely") from None
    try:
        try:
            opened = os.fstat(fd)
            if (
                not _stat.S_ISREG(opened.st_mode)
                or opened.st_dev != checked.st_dev
                or opened.st_ino != checked.st_ino
                or opened.st_size != checked.st_size
                or opened.st_uid != checked.st_uid
                or (opened.st_mode & 0o7777) != (checked.st_mode & 0o7777)
            ):
                raise StateIOError("file changed during inspection")
            if opened.st_size > max_bytes:
                raise StateIOError("file exceeds maximum size")
            chunks = []
            remaining = opened.st_size
            while remaining > 0:
                chunk = os.read(fd, min(1024 * 1024, remaining))
                if not chunk:
                    break
                chunks.append(chunk)
                remaining -= len(chunk)
            return b"".join(chunks)
        except StateIOError:
            raise
        except OSError as exc:
            raise StateIOError("file could not be read safely") from None
    finally:
        with contextlib.suppress(OSError):
            os.close(fd)


def _load_desktop_config() -> dict:
    """Read <default>/config.json.

    Missing file and corrupt JSON/UTF-8 content keep the legacy leniency
    ({}), but fail closed on an unsafe file (ValueError) and on any
    other read error for an existing file (StateIOError) instead of
    silently falling back to the default data dir.
    """
    p = config_path()
    try:
        raw = _safe_read_bytes(p, max_bytes=MAX_CONFIG_BYTES)
    except FileNotFoundError:
        return {}
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return {}
    try:
        cfg = json.loads(text)
    except ValueError:
        return {}
    return cfg if isinstance(cfg, dict) else {}


def load_config() -> dict:
    return _load_desktop_config()


def save_config(cfg: dict) -> None:
    p = config_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    with _THREAD_LOCK:
        _atomic_write(p, json.dumps(cfg, indent=2))


def data_dir() -> Path:
    custom = _load_desktop_config().get("data_dir")
    if custom is not None and custom != "":
        if not isinstance(custom, str) or not custom.strip():
            raise ValueError("configured data directory is invalid")
        _assert_clean_path_string(custom)
        _assert_no_parent_segments(custom)
        expanded = Path(custom.strip()).expanduser()
        _assert_no_parent_segments(str(expanded))
        if not expanded.is_absolute():
            raise ValueError("configured data directory must be absolute")
        p = Path(os.path.normpath(str(expanded)))
        _assert_safe_path_components(p)
        if p.exists():
            _assert_safe_existing_dir(p)
        return p
    d = default_data_dir()
    _assert_safe_path_components(d)
    if d.exists():
        _assert_safe_existing_dir(d)
    return d


def _state_path() -> Path:
    return data_dir() / STATE_FILE


def state_path() -> Path:
    return _state_path()


# --- cross-process lockdir (shared protocol with the MCP server) ----------


def _lock_dir_for(directory: Path) -> Path:
    return Path(directory) / LOCK_DIR_NAME


def _pid_alive(pid) -> bool:
    # Never raise for corrupt owner data: a non-int or out-of-C-int-range
    # pid is unusable (classified dead here; _lock_is_stale range-checks
    # before probing and falls back to mtime for such owners).
    if type(pid) is not int or pid < 1 or pid > MAX_LOCK_PID:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except (OverflowError, ValueError, TypeError):
        return False
    except OSError:
        return True
    return True


def _read_lock_owner(lock_dir: Path):
    """Read owner.json via O_NOFOLLOW + fstat (regular file, bounded size).

    A symlinked or non-regular owner file is never followed; any failure
    (missing, corrupt, oversized) returns None.
    """
    import stat as _stat

    owner_path = Path(lock_dir) / "owner.json"
    # Pre-open lstat: a FIFO/dir/socket/device owner must never block on
    # open; only a regular non-symlink file is usable. O_NONBLOCK below
    # additionally protects against a swap after this check.
    try:
        checked = os.lstat(owner_path)
    except OSError:
        return None
    if _stat.S_ISLNK(checked.st_mode) or not _stat.S_ISREG(checked.st_mode):
        return None
    if checked.st_size > MAX_LOCK_OWNER_BYTES:
        return None
    try:
        fd = os.open(
            owner_path,
            os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0),
        )
    except OSError:
        return None
    try:
        opened = os.fstat(fd)
        if (
            not _stat.S_ISREG(opened.st_mode)
            or opened.st_size > MAX_LOCK_OWNER_BYTES
            or opened.st_dev != checked.st_dev
            or opened.st_ino != checked.st_ino
        ):
            return None
        chunks = []
        remaining = opened.st_size
        while remaining > 0:
            chunk = os.read(fd, min(65536, remaining))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        owner = json.loads(b"".join(chunks).decode("utf-8"))
        return owner if isinstance(owner, dict) else None
    except (OSError, ValueError, UnicodeDecodeError):
        return None
    finally:
        with contextlib.suppress(OSError):
            os.close(fd)


def _lock_is_stale(lock_dir: Path) -> bool:
    """Binding staleness rule (identical in mcp/src/lock.mjs).

    Inspect owner.json BEFORE the mtime check: a valid same-host owner
    with integer pid > 0 is NOT stale while that pid is alive, even when
    the lock-dir mtime is older than LOCK_STALE_SECONDS, and IS stale
    immediately when that pid is dead. Otherwise (owner missing,
    corrupt, non-regular/symlink, or host differs) the lock is stale
    only when the lock-dir mtime is older than LOCK_STALE_SECONDS.
    """
    import stat as _stat

    try:
        st = os.lstat(lock_dir)
    except OSError:
        return True
    mtime_stale = time.time() - st.st_mtime > LOCK_STALE_SECONDS
    if _stat.S_ISDIR(st.st_mode):
        owner = _read_lock_owner(lock_dir)
        if owner is not None:
            pid = owner.get("pid")
            if (
                str(owner.get("host")) == socket.gethostname()
                and type(pid) is int
                and 1 <= pid <= MAX_LOCK_PID
            ):
                return not _pid_alive(pid)
    return mtime_stale


def _recover_stale_lock(lock_dir: Path) -> bool:
    import stat as _stat

    stale = lock_dir.parent / f"{LOCK_DIR_NAME}.stale-{uuid.uuid4().hex[:8]}"
    try:
        os.rename(lock_dir, stale)
    except OSError:
        return False
    try:
        st = os.lstat(stale)
        if _stat.S_ISDIR(st.st_mode) and not _stat.S_ISLNK(st.st_mode):
            shutil.rmtree(stale, ignore_errors=True)
        else:
            # Renamed symlink/file (e.g. the lock path itself was a link):
            # unlink it instead of leaving it behind after rmtree.
            with contextlib.suppress(OSError):
                os.unlink(stale)
    except OSError:
        pass
    return True


def _write_lock_owner(lock_dir: Path, owner: dict) -> None:
    """Atomically write owner.json (mkstemp 0o600 + fsync + os.replace),
    matching mcp/src/lock.mjs so a partially written owner is never seen."""
    fd, tmp_name = tempfile.mkstemp(
        dir=str(lock_dir), prefix=".owner-", suffix=".tmp"
    )
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(json.dumps(owner).encode("utf-8"))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, lock_dir / "owner.json")
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp_name)
        raise


def _acquire_lock(directory: Path, tool: str = "briklet-store") -> str:
    """Acquire <directory>/.briklet.lock; returns the ownership token."""
    directory = Path(directory)
    lock_dir = _lock_dir_for(directory)
    token = uuid.uuid4().hex
    deadline = time.monotonic() + LOCK_TIMEOUT_SECONDS
    delay = 0.02
    while True:
        try:
            os.mkdir(lock_dir, 0o700)
        except FileExistsError:
            if _lock_is_stale(lock_dir) and _recover_stale_lock(lock_dir):
                continue
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise StateBusyError(
                    "state lock is held by another process; try again shortly"
                )
            time.sleep(min(delay, remaining))
            delay = min(delay * 1.5, 0.1)
            continue
        except FileNotFoundError as exc:
            raise StateBusyError("state directory does not exist for locking") from exc
        try:
            owner = {
                "pid": os.getpid(),
                "host": socket.gethostname(),
                "token": token,
                "acquiredAt": datetime.now(timezone.utc).isoformat(),
                "tool": tool,
            }
            _write_lock_owner(lock_dir, owner)
        except OSError:
            with contextlib.suppress(OSError):
                os.rmdir(lock_dir)
            raise StateBusyError("state lock owner could not be recorded")
        return token


def _release_lock(directory: Path, token: str) -> None:
    """Remove the lock only when owner.json still carries our token."""
    lock_dir = _lock_dir_for(Path(directory))
    owner = _read_lock_owner(lock_dir)
    if not owner or owner.get("token") != token:
        return
    with contextlib.suppress(OSError):
        os.unlink(lock_dir / "owner.json")
    with contextlib.suppress(OSError):
        os.rmdir(lock_dir)


@contextlib.contextmanager
def _locked(directory: Path, tool: str = "briklet-store"):
    """Hold the in-process RLock and the cross-process lockdir for directory.

    Re-entrant for the holding thread (nested public calls share the lock);
    other threads serialize on the RLock, other processes on the lockdir.
    """
    directory = Path(directory)
    with _THREAD_LOCK:
        depth = getattr(_lock_local, "depth", 0)
        if depth > 0 and getattr(_lock_local, "directory", None) == str(directory):
            _lock_local.depth = depth + 1
            try:
                yield getattr(_lock_local, "token", None)
            finally:
                _lock_local.depth -= 1
            return
        token = _acquire_lock(directory, tool=tool)
        _lock_local.depth = 1
        _lock_local.token = token
        _lock_local.directory = str(directory)
        try:
            yield token
        finally:
            _lock_local.depth = 0
            _lock_local.token = None
            _lock_local.directory = None
            _release_lock(directory, token)


# --- state io ----------------------------------------------------------------


def _revision_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _read_state_bytes(path: Path):
    """Exact current bytes after safety checks, or None when absent.

    Uses the shared O_NOFOLLOW + fstat safe read; unsafe paths raise
    ValueError and I/O failures raise StateIOError (both path-free).
    """
    try:
        return _safe_read_bytes(Path(path), max_bytes=MAX_STATE_BYTES)
    except FileNotFoundError:
        return None


def load_state_bundle() -> dict:
    """Return {"state": str|None, "revision": str|None} for the exact bytes read."""
    with _THREAD_LOCK:
        path = _state_path()
        raw = _read_state_bytes(path)
        if raw is None:
            return {"state": None, "revision": None}
        return {"state": raw.decode("utf-8"), "revision": _revision_of(raw)}


def load_state() -> str | None:
    try:
        return load_state_bundle()["state"]
    except (OSError, StateIOError):
        print("[briklet-store] load_state error: state file could not be read safely")
        return None
    except UnicodeDecodeError:
        print("[briklet-store] load_state error: state file is not valid UTF-8")
        return None


def save_state(data: str, expected_revision: str | None = None) -> dict:
    """Locked atomic save. Returns {"revision": new_revision}.

    With expected_revision set, refuses to overwrite when it does not match
    the on-disk revision (raises StateConflictError, nothing written).
    None keeps the legacy unconditional (still locked) write.
    """
    if not isinstance(data, str):
        raise TypeError("state data must be a string")
    directory = data_dir()
    target = directory / STATE_FILE
    with _locked(directory, tool="save_state"):
        raw = _read_state_bytes(target)
        current_revision = _revision_of(raw) if raw is not None else None
        if expected_revision is not None and expected_revision != current_revision:
            raise StateConflictError(current_revision)
        _atomic_write(target, data)
        return {"revision": _revision_of(data.encode("utf-8"))}


def _atomic_write(target: Path, data: str) -> None:
    _atomic_write_bytes(Path(target), data.encode("utf-8"))


def _atomic_write_bytes(target: Path, data: bytes) -> None:
    """Temp file in the same directory + fsync + os.replace + dir fsync.

    Raw OSError surfaces as StateIOError with a generic, path-free
    message; non-OSError failures (interrupts etc.) propagate unchanged
    after temp cleanup.
    """
    try:
        fd, tmp_name = tempfile.mkstemp(dir=str(target.parent), prefix=".briklet-", suffix=".tmp")
    except OSError as exc:
        raise StateIOError("file could not be written safely") from None
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, target)
    except OSError as exc:
        with contextlib.suppress(OSError):
            os.unlink(tmp_name)
        raise StateIOError("file could not be written safely") from None
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp_name)
        raise
    # Best-effort directory fsync so the rename itself is durable.
    try:
        dir_fd = os.open(str(target.parent), os.O_RDONLY)
        try:
            os.fsync(dir_fd)
        finally:
            os.close(dir_fd)
    except OSError:
        pass


def storage_info() -> dict:
    # Size comes only from the validated safe read (lstat pre-check +
    # O_NOFOLLOW/fstat): a symlinked state file reports size 0 / no
    # revision instead of leaking its target's size via stat().
    p = _state_path()
    size = 0
    revision = None
    try:
        raw = _read_state_bytes(p)
        if raw is not None:
            size = len(raw)
            revision = _revision_of(raw)
    except (OSError, ValueError, StateIOError):
        size = 0
        revision = None
    return {"path": str(data_dir()), "file": STATE_FILE, "size_bytes": size, "revision": revision}


def _writable(d: Path) -> bool:
    """Probe writability with a unique mkstemp file (O_EXCL, never follows
    a pre-existing symlink at any predictable probe name, and never
    clobbers a regular file the user happens to keep in the folder)."""
    fd = None
    tmp_name = None
    try:
        fd, tmp_name = tempfile.mkstemp(
            dir=str(d), prefix=".briklet-write-test-", suffix=".tmp"
        )
        os.write(fd, b"ok")
        os.close(fd)
        fd = None
        return True
    except OSError:
        return False
    finally:
        if fd is not None:
            with contextlib.suppress(OSError):
                os.close(fd)
        if tmp_name is not None:
            with contextlib.suppress(OSError):
                os.unlink(tmp_name)


def change_data_folder(new_dir: str) -> dict:
    """Adopt-or-migrate when the user picks a new data folder (Settings).

    - If the new folder already has a state file, we ADOPT it — the app simply
      switches to that data (pointing at an existing or synced folder works).
    - Otherwise the current state file is COPIED there so nothing is lost.

    The whole switch runs under the state lock for the current data
    directory. Returns {"cancelled": True, "error"?} on failure (picker handled
    by caller) or {"cancelled": False, "adopted": bool, "path": str,
    "revision": str|None}.
    """
    try:
        _assert_clean_path_string(new_dir)
        _assert_no_parent_segments(new_dir)
        expanded = Path(new_dir.strip()).expanduser()
        _assert_no_parent_segments(str(expanded))
        if not expanded.is_absolute():
            raise ValueError("data directory must be absolute")
        d = Path(os.path.normpath(str(expanded)))
        _assert_safe_path_components(d)
        current_dir = data_dir()
    except (ValueError, FileNotFoundError, StateIOError) as exc:
        return {"cancelled": True, "error": str(exc)}
    try:
        with _locked(current_dir, tool="change_data_folder"):
            try:
                d.mkdir(parents=True, exist_ok=True)
            except OSError:
                return {"cancelled": True, "error": "data directory could not be created"}
            try:
                _assert_safe_existing_dir(d)
            except (ValueError, FileNotFoundError) as exc:
                return {"cancelled": True, "error": str(exc)}
            if not _writable(d):
                return {"cancelled": True, "error": "the folder is not writable"}

            target = d / STATE_FILE
            adopted = False
            revision = None
            try:
                if target.exists():
                    _assert_safe_existing_file(target)
                    adopted = True
                    raw = _read_state_bytes(target)
                    revision = _revision_of(raw) if raw is not None else None
                else:
                    src = _state_path()
                    if src.exists():
                        raw = _read_state_bytes(src)
                        if raw is not None:
                            _atomic_write_bytes(target, raw)
                            revision = _revision_of(raw)
            except (OSError, ValueError, StateIOError) as exc:
                return {"cancelled": True, "error": str(exc) if isinstance(exc, ValueError) else "state file could not be read safely"}

            cfg = _load_desktop_config()
            cfg["data_dir"] = str(d)
            save_config(cfg)
            return {"cancelled": False, "adopted": adopted, "path": str(d), "revision": revision}
    except StateBusyError as exc:
        return {"cancelled": True, "error": str(exc)}


if __name__ == "__main__":
    # Smoke test — run: python3 briklet_store.py
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        # Redirect the store into the temp dir for the duration of the test.
        default_data_dir = lambda: tmp_path  # type: ignore[assignment]

        # Round-trip (unconditional legacy write still works, now locked+checked)
        result = save_state('{"hello": "world"}')
        assert result["revision"] == hashlib.sha256(b'{"hello": "world"}').hexdigest()
        assert load_state() == '{"hello": "world"}', "round-trip failed"
        bundle = load_state_bundle()
        assert bundle["state"] == '{"hello": "world"}'
        assert bundle["revision"] == result["revision"]
        assert storage_info()["size_bytes"] > 0, "size not reported"
        assert storage_info()["revision"] == result["revision"]
        assert storage_info()["path"] == str(tmp_path)

        # Checked save: stale revision refuses without writing
        try:
            save_state('{"hello": "stale"}', expected_revision="0" * 64)
            raise AssertionError("stale save should have raised StateConflictError")
        except StateConflictError as conflict:
            assert conflict.current_revision == result["revision"]
        assert load_state() == '{"hello": "world"}'

        # Switch to a new folder: no state there yet -> migrate (copy)
        second = tmp_path / "second"
        switched = change_data_folder(str(second))
        assert switched["cancelled"] is False and switched["adopted"] is False, switched
        assert switched["revision"] == result["revision"], switched
        assert (second / STATE_FILE).exists(), "state not copied"
        assert load_state() == '{"hello": "world"}', "migration lost data"
        assert _load_desktop_config()["data_dir"] == str(second), "choice not persisted"

        # Switch to a folder that already has a state file -> adopt it
        third = tmp_path / "third"
        third.mkdir()
        (third / STATE_FILE).write_text('{"adopted": true}', encoding="utf-8")
        switched = change_data_folder(str(third))
        assert switched["cancelled"] is False and switched["adopted"] is True, switched
        assert load_state() == '{"adopted": true}', "adoption failed"

        # Unwritable/error targets are rejected without corrupting the config
        bad = tmp_path / "afile"
        bad.write_text("x", encoding="utf-8")
        switched = change_data_folder(str(bad))
        assert switched["cancelled"] is True and "error" in switched, switched
        assert _load_desktop_config()["data_dir"] == str(third), "bad choice leaked into config"

    print("briklet_store self-test OK")
