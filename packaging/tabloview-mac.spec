# PyInstaller spec for the Mac app, TabloView.app (Apple Silicon, or Intel with TABLOVIEW_ARCH=x86_64). Built on GitHub's Macs by
# .github/workflows/mac.yml, which stages FFmpeg, the icon and the TV app in build/stage first.
import os
import re
from PyInstaller.utils.hooks import collect_submodules

ROOT = os.path.abspath(os.path.join(SPECPATH, '..'))
STAGE = os.path.join(ROOT, 'build', 'stage')
with open(os.path.join(ROOT, 'app', 'config.py'), encoding='utf-8') as f:
    VERSION = re.search(r'APP_VERSION = "(.+?)"', f.read()).group(1)

a = Analysis(
    [os.path.join(ROOT, 'tabloview.py')],
    pathex=[ROOT],
    datas=[
        (os.path.join(ROOT, 'static'), 'static'),
        (os.path.join(STAGE, 'ffmpeg'), 'ffmpeg'),
        (os.path.join(ROOT, 'LICENSE'), '.'),
        # The TV app, handed out at /app
        (os.path.join(STAGE, 'TabloView-TV.apk'), 'tvapp'),
    ],
    # uvicorn picks its loop/protocol implementations dynamically; pystray picks its backend
    hiddenimports=collect_submodules('uvicorn') + ['pystray._darwin', 'app.main'],
    excludes=['tkinter', 'unittest', 'pydoc_data'],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='TabloView',
    console=False,
    target_arch=os.environ.get('TABLOVIEW_ARCH', 'arm64'),
    upx=False,
)

coll = COLLECT(exe, a.binaries, a.datas, name='TabloView', upx=False)

app = BUNDLE(
    coll,
    name='TabloView.app',
    icon=os.path.join(STAGE, 'tabloview.icns'),
    bundle_identifier='io.github.joedv.tabloview',
    version=VERSION,
    info_plist={
        'CFBundleName': 'TabloView',
        'CFBundleDisplayName': 'TabloView',
        'CFBundleShortVersionString': VERSION,
        'CFBundleVersion': VERSION,
        'LSMinimumSystemVersion': '12.0',
        # A menu bar app, as on Windows it's a tray icon: no Dock icon or menu
        'LSUIElement': True,
        # macOS asks before an app talks to devices on the home network (the Tablo)
        'NSLocalNetworkUsageDescription': 'TabloView talks to your Tablo on your home network.',
        'NSHumanReadableCopyright': 'TabloView by JoeDV',
    },
)
