"""One library per Tablo: an account with several Tablos keeps each one's recordings, guide, commercial
breaks, profiles' watching and the rest apart, so switching between them is quick and loses nothing.

The first Tablo TabloView used (the "home" one) keeps the data folder as it always was: tablo_cache.db
and the files beside it, so nothing moves for anyone with one Tablo and an older version still finds
everything. Any other Tablo gets data/tablos/<its id>/ with the same files. Shared by all: settings,
the profiles themselves (the home database's profiles table, attached to the others' connections:
app/database.get_connection), the PIN, exports already made.

Which Tablo work belongs to: the one in use (tablo_manager.device), unless the work was bound to one.
Each web request is bound to the Tablo in use when it arrives (app/main.request_guard), and what it
starts (a sync, an export, a background task, a thread) carries that along, as do the background
workers' jobs (bind()). So a commercial search or an export still running when someone switches
finishes against its own Tablo, its recording and its database, rather than writing into the other's.

Imports nothing from the app but config: database.py and tablo_client.py both use it."""

import contextlib
import contextvars
import functools
import json
import re
import threading
from pathlib import Path
from typing import Callable, Iterator, List, Optional

from .config import DATA_DIR

HOME_FILE = DATA_DIR / "tablos.json"  # {"home": "<sid>"}
OTHERS_DIR = DATA_DIR / "tablos"
DB_NAME = "tablo_cache.db"

_active: Optional[str] = None  # the Tablo in use (tablo_manager.device.sid)
_bound: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar("tablo", default=None)
_home: dict = {"sid": None, "read": False}
_lock = threading.Lock()
_on_switch: List[Callable[[], None]] = []


def _read_home() -> Optional[str]:
    with _lock:
        if not _home["read"]:
            try:
                _home["sid"] = json.loads(HOME_FILE.read_text(encoding="utf-8")).get("home") or None
            except (OSError, ValueError, AttributeError):
                _home["sid"] = None
            _home["read"] = True
        return _home["sid"]


def home() -> Optional[str]:
    """The Tablo whose data is in the data folder itself (None before any sign-in)."""
    return _read_home()


def set_active(sid: Optional[str]) -> None:
    """tablo_manager's device changed (sign-in, the saved one at start, a switch, sign-out: None).
    The first Tablo ever used becomes the home one: the library already in the data folder is its."""
    global _active
    _active = sid or None
    if _active and not _read_home():
        with _lock:
            _home["sid"] = _active
            try:
                HOME_FILE.parent.mkdir(parents=True, exist_ok=True)
                HOME_FILE.write_text(json.dumps({"home": _active}), encoding="utf-8")
            except OSError as e:
                print(f"[Tablos] Couldn't save which Tablo is the first: {e}")


def active() -> Optional[str]:
    return _active


def bound_to() -> Optional[str]:
    """The Tablo this work was bound to, if any."""
    return _bound.get()


def current() -> Optional[str]:
    """The Tablo this work is for: the one it was bound to, else the one in use."""
    return _bound.get() or _active


def is_home(sid: Optional[str] = None) -> bool:
    sid = sid if sid is not None else current()
    h = home()
    return not sid or not h or sid == h


def _safe(sid: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "_", sid)[:80] or "tablo"


def data_dir(sid: Optional[str] = None) -> Path:
    """Where this Tablo's files go: the data folder for the home one, data/tablos/<id>/ for others."""
    sid = sid if sid is not None else current()
    if is_home(sid):
        return DATA_DIR
    path = OTHERS_DIR / _safe(sid)
    path.mkdir(parents=True, exist_ok=True)
    return path


def db_file(sid: Optional[str] = None) -> Path:
    return data_dir(sid) / DB_NAME


def home_db() -> Path:
    return DATA_DIR / DB_NAME


def all_db_files() -> List[Path]:
    """Every Tablo's database that exists (the home one first)."""
    files = [home_db()]
    if OTHERS_DIR.is_dir():
        files += sorted(p for p in OTHERS_DIR.glob(f"*/{DB_NAME}") if p.is_file())
    return files


@contextlib.contextmanager
def bind(sid: Optional[str] = None) -> Iterator[Optional[str]]:
    """Work in this block (and what it starts) is for this Tablo, default the one in use now,
    whatever is switched to meanwhile."""
    sid = sid or current()
    token = _bound.set(sid)
    try:
        yield sid
    finally:
        _bound.reset(token)


def keeps_its_tablo(fn):
    """For an async function that runs a while (a sync, a job): all of it is for the Tablo current
    when it starts."""
    @functools.wraps(fn)
    async def run(*args, **kwargs):
        with bind():
            return await fn(*args, **kwargs)
    return run


def bind_request() -> None:
    """A web request belongs to the Tablo in use when it arrives (app/main.request_guard)."""
    _bound.set(_active)


def on_switch(fn: Callable[[], None]) -> Callable[[], None]:
    """Run fn after a switch to another Tablo: caches of the old one's channels and listings."""
    _on_switch.append(fn)
    return fn


def switched() -> None:
    for fn in list(_on_switch):
        try:
            fn()
        except Exception as e:
            print(f"[Tablos] Couldn't clear something kept from the other Tablo: {e!r}")


def _reset_for_tests() -> None:
    global _active
    _active = None
    with _lock:
        _home.update(sid=None, read=False)
