# -*- mode: python ; coding: utf-8 -*-


a = Analysis(
    ['/Users/safarghiyasov/Documents/Briklet-main/macos/app.py'],
    pathex=[],
    binaries=[],
    datas=[('/Users/safarghiyasov/Documents/Briklet-main/dist', 'webdist'), ('/Users/safarghiyasov/Documents/Briklet-main/macos/briklet_store.py', '.')],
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
    icon=['/Users/safarghiyasov/Documents/Briklet-main/macos/icon.icns'],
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
    icon='/Users/safarghiyasov/Documents/Briklet-main/macos/icon.icns',
    bundle_identifier=None,
)
