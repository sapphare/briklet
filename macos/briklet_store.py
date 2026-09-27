"""Briklet desktop data store — pure stdlib, no pywebview dependency.

The macOS app persists the whole AppState as one JSON file
(briklet_state.json) inside a *user-visible* data folder, so the user can
always see exactly where their data lives (Settings → Data & Storage shows the
path, can reveal it in Finder, and can relocate it).

Default folder: ~/Library/Application Support/Briklet
A custom choice is remembered in config.json, which always lives next to the
*default* folder (so the app can always find its own config).

Self-test: python3 briklet_store.py
"""

from __future__ import annotations

import json
import os
import shutil
import tempfile
from pathlib import Path

APP_NAME = "Briklet"
STATE_FILE = "briklet_state.json"
CONFIG_FILE = "config.json"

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
    uses this for the "Syncing via Dropbox ✓" status and the one-click
    quick-pick buttons.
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


def load_config() -> dict:
    try:
        with open(config_path(), encoding="utf-8") as f:
            cfg = json.load(f)
        return cfg if isinstance(cfg, dict) else {}
    except Exception:
        return {}


def save_config(cfg: dict) -> None:
    p = config_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    _atomic_write(p, json.dumps(cfg, indent=2))


def data_dir() -> Path:
    custom = load_config().get("data_dir")
    if isinstance(custom, str) and custom.strip():
        p = Path(custom).expanduser()
        p.mkdir(parents=True, exist_ok=True)
        return p
    return default_data_dir()


def state_path() -> Path:
    return data_dir() / STATE_FILE


def load_state() -> str | None:
    p = state_path()
    if not p.exists():
        return None
    try:
        return p.read_text(encoding="utf-8")
    except OSError as exc:
        print(f"[briklet-store] load_state error: {exc}")
        return None


def save_state(data: str) -> None:
    p = state_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    _atomic_write(p, data)


def _atomic_write(target: Path, data: str) -> None:
    """Write data atomically: temp file in the same directory, then rename.

    The temp name is unique per call (mkstemp) so two concurrent writers
    (e.g. the app's hydration save racing a debounced flush — both arrive as
    separate bridge threads) can never clobber each other's temp file.
    """
    fd, tmp_name = tempfile.mkstemp(dir=target.parent, prefix=".briklet-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(data)
        os.replace(tmp_name, target)  # atomic rename — never a torn file
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def storage_info() -> dict:
    p = state_path()
    try:
        size = p.stat().st_size if p.exists() else 0
    except OSError:
        size = 0
    return {"path": str(data_dir()), "file": STATE_FILE, "size_bytes": size}


def _writable(d: Path) -> bool:
    try:
        probe = d / ".briklet-write-test"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
        return True
    except OSError:
        return False


def change_data_folder(new_dir: str) -> dict:
    """Adopt-or-migrate when the user picks a new data folder (Settings).

    - If the new folder already has a state file, we ADOPT it — the app simply
      switches to that data (pointing at an existing or synced folder works).
    - Otherwise the current state file is COPIED there so nothing is lost.
    - The choice is persisted in config.json so future launches use it.

    Returns {"cancelled": True, "error"?} on failure (picker handled by caller),
    or {"cancelled": False, "adopted": bool, "path": str} on success.
    """
    d = Path(new_dir).expanduser()
    try:
        d.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        return {"cancelled": True, "error": str(exc)}
    if not _writable(d):
        return {"cancelled": True, "error": "the folder is not writable"}

    target = d / STATE_FILE
    src = state_path()
    adopted = False
    if target.exists():
        adopted = True
    elif src.exists():
        try:
            shutil.copy2(src, target)
        except OSError as exc:
            return {"cancelled": True, "error": str(exc)}

    cfg = load_config()
    cfg["data_dir"] = str(d)
    try:
        save_config(cfg)
    except OSError as exc:
        return {"cancelled": True, "error": str(exc)}

    return {"cancelled": False, "adopted": adopted, "path": str(d)}


if __name__ == "__main__":
    # Smoke test — run: python3 briklet_store.py
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        # Redirect the store into the temp dir for the duration of the test.
        default_data_dir = lambda: tmp_path  # type: ignore[assignment]

        # Round-trip
        save_state('{"hello": "world"}')
        assert load_state() == '{"hello": "world"}', "round-trip failed"
        assert storage_info()["size_bytes"] > 0, "size not reported"
        assert storage_info()["path"] == str(tmp_path)

        # Switch to a new folder: no state there yet -> migrate (copy)
        second = tmp_path / "second"
        res = change_data_folder(str(second))
        assert res["cancelled"] is False and res["adopted"] is False, res
        assert (second / STATE_FILE).exists(), "state not copied"
        assert load_state() == '{"hello": "world"}', "migration lost data"
        assert load_config()["data_dir"] == str(second), "choice not persisted"

        # Switch to a folder that already has a state file -> adopt it
        third = tmp_path / "third"
        third.mkdir()
        (third / STATE_FILE).write_text('{"adopted": true}', encoding="utf-8")
        res = change_data_folder(str(third))
        assert res["adopted"] is True, res
        assert load_state() == '{"adopted": true}', "adoption failed"

        # Unwritable/error targets are rejected without corrupting the config
        bad = tmp_path / "afile"
        bad.write_text("x", encoding="utf-8")
        res = change_data_folder(str(bad))
        assert res["cancelled"] is True and "error" in res, res
        assert load_config()["data_dir"] == str(third), "bad choice leaked into config"

    print("briklet_store self-test OK")
