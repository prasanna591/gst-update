# -*- mode: python ; coding: utf-8 -*-

# Build the FastAPI backend with PyInstaller (onedir).
# Run from the project root:  python -m PyInstaller GSTClientApp.spec --noconfirm --clean

hiddenimports = [
    'app',
    'uvicorn',
    'uvicorn.logging',
    'uvicorn.loops.auto',
    'uvicorn.loops.asyncio',
    'uvicorn.protocols.http.auto',
    'uvicorn.protocols.http.httptools_impl',
    'uvicorn.protocols.http.h11_impl',
    'uvicorn.protocols.websockets.auto',
    'uvicorn.protocols.websockets.websockets_impl',
    'uvicorn.lifespan.on',
    'email_validator',
    'multipart',
]

# The backend only needs stdlib + fastapi/sqlalchemy/pydantic/uvicorn/httpx.
# Exclude unrelated heavyweight packages that may be installed globally so the
# packaged backend (and the installer) stays small.
excludes = [
    'PyQt5', 'PyQt6', 'PySide2', 'PySide6',
    'matplotlib', 'numpy', 'scipy', 'pandas', 'PIL', 'Pillow',
    'IPython', 'ipykernel', 'ipywidgets', 'jedi', 'jupyter',
    'jupyter_client', 'jupyter_core', 'notebook', 'nbconvert', 'nbformat',
    'zmq', 'pyzmq', 'tornado', 'traitlets',
    'win32', 'win32com', 'win32comext', 'pythonwin', 'Pythonwin', 'pywin',
    'tkinter', '_tkinter', 'tcl', 'tk',
    'psycopg2', 'yaml', 'regex', 'watchfiles',
]

a = Analysis(
    ['backend/run_server.py'],
    pathex=['backend'],
    binaries=[],
    datas=[],
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='GSTClientApp',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='GSTClientApp',
)
