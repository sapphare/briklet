# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for the macOS shell.

Paths are resolved from this spec's location, so the build always packages the
checkout it runs in (the previous hardcoded /Users/.../Documents/Briklet-main
paths silently packaged a different tree). Run from the repo root:

    macos/.venv/bin/pyinstaller --noconfirm --distpath macos/dist \
        --workpath macos/build macos/Briklet.spec
"""

import os
from pathlib import Path

ROOT = Path(SPECPATH).resolve().parent
MACOS = ROOT / "macos"

a = Analysis(
    [str(MACOS / 'app.py')],
    pathex=[],
    binaries=[],
    datas=[(str(ROOT / 'dist'), 'webdist'), (str(MACOS / 'briklet_store.py'), '.')],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='Briklet',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=[str(MACOS / 'icon.icns')],
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='Briklet',
)
app = BUNDLE(
    coll,
    name='Briklet.app',
    icon=str(MACOS / 'icon.icns'),
    bundle_identifier=None,
)
