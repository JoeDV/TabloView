"""Configuration and environment management for TabloView.

Two layouts:
- Source checkout (developer): everything lives next to the code, as before.
- Packaged app (PyInstaller): bundled files are read-only in the install folder; each Windows
  user's settings, cache and transcodes live in %LOCALAPPDATA%\\TabloView, and MP4 exports go
  to their Downloads\\TabloView folder.
"""

import os
import sys
import shutil
from typing import Optional
from pathlib import Path

APP_NAME = "TabloView"
APP_VERSION = "1.5.0"

# Update notices: a public URL to version.json ({"version", "download_url", "notes"}). It lives in a
# secret GitHub gist (OneDrive share links can't be downloaded without signing in); build.ps1 writes
# dist/version.json and packaging/publish-version.ps1 pushes it there. TABLOVIEW_UPDATE_URL overrides.
UPDATE_GIST = "https://gist.github.com/JoeDV/c20a68a2b91648ac12f3b106e08d37c4"
UPDATE_INFO_URL = "https://gist.githubusercontent.com/JoeDV/c20a68a2b91648ac12f3b106e08d37c4/raw/version.json"
# Where people download the installer (OneDrive folder holding every release)
RELEASE_DOWNLOAD_URL = "https://github.com/JoeDV/TabloView/releases/latest"

IS_PACKAGED = getattr(sys, "frozen", False)


def _package_family_name() -> str:
    """The MSIX package family when running as a Microsoft Store install, else ''."""
    if sys.platform != "win32":
        return ""
    try:
        import ctypes
        length = ctypes.c_uint32(0)
        # ERROR_INSUFFICIENT_BUFFER (122) means we have a package identity; 15700 means none
        if ctypes.windll.kernel32.GetCurrentPackageFamilyName(ctypes.byref(length), None) != 122:
            return ""
        buf = ctypes.create_unicode_buffer(length.value)
        if ctypes.windll.kernel32.GetCurrentPackageFamilyName(ctypes.byref(length), buf) != 0:
            return ""
        return buf.value
    except Exception:
        return ""


# Store installs update through the Store, and their AppData writes land in the package's private folder
STORE_PACKAGE = _package_family_name()
IS_STORE = bool(STORE_PACKAGE)
STORE_URL = "https://apps.microsoft.com/detail/9NCWVSC7KX2N"
# Opens TabloView's page in the Microsoft Store app (where an update shows an Update button)
STORE_LINK = "ms-windows-store://pdp/?productid=9NCWVSC7KX2N"

# Read-only resources (static UI, bundled ffmpeg)
BASE_DIR = Path(__file__).resolve().parent.parent
RESOURCE_DIR = Path(getattr(sys, "_MEIPASS", BASE_DIR))
STATIC_DIR = RESOURCE_DIR / "static"

IS_MAC_APP = IS_PACKAGED and sys.platform == "darwin"  # TabloView.app (packaging/tabloview-mac.spec)
if IS_MAC_APP:
    # The Mac app: its sign-in, cache and logs where Mac apps keep theirs (the start script's copy
    # keeps them in the folder it was unzipped to)
    _local = Path.home() / "Library" / "Application Support"
    HOME_DIR = Path(os.getenv("TABLOVIEW_HOME") or _local / APP_NAME)
    DOWNLOADS_DIR = Path.home() / "Downloads" / APP_NAME
elif IS_PACKAGED:
    _local = Path(os.getenv("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    HOME_DIR = Path(os.getenv("TABLOVIEW_HOME") or _local / APP_NAME)
    DOWNLOADS_DIR = Path.home() / "Downloads" / APP_NAME
else:
    # Developer checkout: credentials may come from .env next to the code
    from dotenv import load_dotenv
    load_dotenv(BASE_DIR / ".env")
    HOME_DIR = Path(os.getenv("TABLOVIEW_HOME") or BASE_DIR)
    DOWNLOADS_DIR = HOME_DIR / "downloads"


def real_home_dir() -> Path:
    """Where HOME_DIR really is, to show people. A Store copy's writes to its AppData\\Local folder are
    redirected by Windows to the package's own LocalCache\\Local, so the path TabloView uses doesn't
    exist in File Explorer (a forum user, Store 1.3.8, looking for settings.json)."""
    if IS_STORE and IS_PACKAGED and not os.getenv("TABLOVIEW_HOME"):
        try:
            redirected = _local / "Packages" / STORE_PACKAGE / "LocalCache" / "Local" / HOME_DIR.relative_to(_local)
            if redirected.is_dir():
                return redirected
        except ValueError:
            pass
    return HOME_DIR


DATA_DIR = HOME_DIR / "data"
TRANSCODE_DIR = HOME_DIR / "transcode"
LOG_DIR = HOME_DIR / "logs"
IMAGE_CACHE_DIR = DATA_DIR / "images"

for _d in (DATA_DIR, TRANSCODE_DIR, DOWNLOADS_DIR, IMAGE_CACHE_DIR, LOG_DIR):
    _d.mkdir(exist_ok=True, parents=True)

CONFIG_FILE = DATA_DIR / "config.json"
SETTINGS_FILE = DATA_DIR / "settings.json"
DB_FILE = DATA_DIR / "tablo_cache.db"

# The Store copy's package family (fixed by its signing): an installed copy finds the Store copy's
# folder by it
STORE_FAMILY = "JoeDelVecchio.TabloViewforTabloTV_g5wdpq6xj85dj"
# What's carried over: sign-in, settings (keys too), the library and what TabloView has found in it.
# Not pictures, previews or logs: they come back by themselves.
CARRIED_FILES = ("config.json", "settings.json", "lan_activity.json")


def carry_over_from_store(data_dir: Path = DATA_DIR, local: Optional[Path] = None) -> bool:
    """A copy from the installer starting for the first time, with the Store copy used on this PC:
    takes the Store copy's settings, sign-in and library, so nothing is set up again (a forum user
    moving from the Store copy to the GitHub one, 2026-12-01). The two can't share a folder: Windows
    keeps the Store copy's in its package. Done once, only when this copy has nothing of its own."""
    if (data_dir / "settings.json").exists() or (data_dir / "config.json").exists():
        return False
    local = local or Path(os.getenv("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    src = local / "Packages" / STORE_FAMILY / "LocalCache" / "Local" / APP_NAME / "data"
    if not any((src / f).is_file() for f in CARRIED_FILES):
        return False
    import sqlite3
    for f in CARRIED_FILES:
        if (src / f).is_file():
            shutil.copyfile(src / f, data_dir / f)
    db = src / "tablo_cache.db"
    if db.is_file() and not (data_dir / db.name).exists():
        # SQLite's own copy: whole and consistent even if the Store copy is running
        s = d = None
        try:
            s = sqlite3.connect(f"{db.as_uri()}?mode=ro", uri=True)
            d = sqlite3.connect(data_dir / db.name)
            s.backup(d)
        except sqlite3.Error:
            if d:
                d.close()
                d = None
            (data_dir / db.name).unlink(missing_ok=True)  # the library is read from the Tablo again
        finally:
            for c in (s, d):
                if c:
                    c.close()
    return True


CARRIED_OVER = IS_PACKAGED and not IS_STORE and sys.platform == "win32" and carry_over_from_store()

# Only for running app.main directly; the launcher and start scripts choose (localhost unless network access is on)
HOST = os.getenv("HOST", "127.0.0.1")
PORT = int(os.getenv("PORT", "7070"))

# Only honoured in a developer checkout; packaged users sign in through the UI
TABLO_EMAIL = "" if IS_PACKAGED else os.getenv("TABLO_EMAIL", "")
TABLO_PASSWORD = "" if IS_PACKAGED else os.getenv("TABLO_PASSWORD", "")


def find_ffmpeg() -> str:
    """Locate ffmpeg: bundled copy first, then PATH, then the WinGet install location."""
    bundled = RESOURCE_DIR / "ffmpeg" / ("ffmpeg.exe" if sys.platform == "win32" else "ffmpeg")
    if bundled.is_file():
        return str(bundled)

    found = shutil.which("ffmpeg")
    if found:
        return found

    # Homebrew's, for a Mac app started from Finder (its PATH doesn't have Homebrew's folders)
    for brew in ("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"):
        if sys.platform == "darwin" and os.path.isfile(brew):
            return brew

    user_profile = os.getenv("USERPROFILE", "")
    if user_profile:
        winget_path = Path(user_profile) / "AppData/Local/Microsoft/WinGet/Packages"
        if winget_path.exists():
            for p in winget_path.glob("**/ffmpeg.exe"):
                if p.is_file():
                    return str(p)

    return "ffmpeg"


FFMPEG_PATH = find_ffmpeg()
