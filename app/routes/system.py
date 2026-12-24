"""System status, hard drive storage metrics, library refresh, and export tracking."""

import asyncio
import collections
import httpx
import os
import re
import shutil
import subprocess
import sys
import socket
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Literal, Optional
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from ..config import APP_NAME, APP_VERSION, IS_PACKAGED, IS_STORE, FFMPEG_PATH, HOME_DIR, DOWNLOADS_DIR, real_home_dir
from ..settings import load_settings, save_settings, exports_dir
from ..updates import check_for_update
from .. import background, backup, commercials, dropouts, encoders, lanauth, mdns, netcheck, notifications, presence, startup, tablos, whatsnew
from ..tablo_client import tablo_manager
from ..sync_service import sync_service
from ..database import get_sync_meta, get_export_jobs, delete_export_job, get_storage_by_show

router = APIRouter(prefix="/api", tags=["system"])


# Home's sections (static/app.js HOME_SECTIONS; TV view has the first four)
HomeSection = Literal["continue", "onnow", "recent", "soon", "alerts", "back", "premieres", "primetime"]


class SettingsUpdate(BaseModel):
    allow_lan: Optional[bool] = None
    auto_sync_minutes: Optional[int] = Field(default=None, ge=0, le=1440)
    notifications: Optional[bool] = None
    video_quality: Optional[Literal["auto", "best", "fastest"]] = None
    smooth_motion: Optional[bool] = None
    video_encoder: Optional[Literal["auto", "nvenc", "qsv", "amf", "vaapi", "vaapi_lp", "videotoolbox", "cpu"]] = None
    stop_after_search: Optional[bool] = None
    away_picture: Optional[Literal["full", "720", "480"]] = None
    extra_playlist_url: Optional[str] = Field(default=None, max_length=2000)
    extra_guide_url: Optional[str] = Field(default=None, max_length=2000)
    tailscale_no_pin: Optional[bool] = None
    logo_style: Optional[Literal["color", "white"]] = None
    export_format: Optional[Literal["smaller", "original"]] = None
    export_show_folders: Optional[bool] = None
    export_nfo: Optional[bool] = None
    export_cut_breaks: Optional[bool] = None
    export_chapters: Optional[bool] = None
    export_captions: Optional[bool] = None
    tuner_enabled: Optional[bool] = None
    rerecord_failed: Optional[bool] = None
    sports_extra_minutes: Optional[Literal[0, 30, 60]] = None
    tvmaze: Optional[bool] = None
    skip_commercials: Optional[bool] = None
    commercial_all_shows: Optional[bool] = None
    skip_dropouts: Optional[bool] = None
    find_dropouts: Optional[bool] = None
    home_order: Optional[List[HomeSection]] = Field(default=None, max_length=20)
    home_hidden: Optional[List[HomeSection]] = Field(default=None, max_length=20)


PRIVATE_SETTINGS = ("lan_pin", "lan_secret", "plex_token", "plex_server", "claude_api_key", "tmdb_key")
MAX_PICTURE_SHAPES = 500  # far more channels than a lineup has; keeps settings.json small


class PictureShapeRequest(BaseModel):
    channel: str = Field(min_length=1, max_length=80)  # the Tablo's channel identifier (or call sign)
    shape: Literal["auto", "4:3", "16:9", "zoom"]


class ExportFolderRequest(BaseModel):
    path: Optional[str] = None  # None = back to the default (Downloads\\TabloView)


class PinRequest(BaseModel):
    pin: str = Field(min_length=4, max_length=6)


class StartupUpdate(BaseModel):
    enabled: bool


def _lan_ip() -> Optional[str]:
    """This PC's address on the home network (no packets are sent by a UDP connect)."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            ip = s.getsockname()[0]
            return None if ip.startswith("127.") else ip
    except OSError:
        return None


_ffmpeg_version: dict = {}


def ffmpeg_version() -> Optional[str]:
    """The FFmpeg in use, as it names itself ("9.0.1-essentials_build-www.gyan.dev"), for Help's
    credits: the bundled one changes with each build. Asked once."""
    if "v" not in _ffmpeg_version:
        _ffmpeg_version["v"] = None
        try:
            out = subprocess.run([FFMPEG_PATH, "-hide_banner", "-version"], capture_output=True, text=True,
                                 timeout=10, creationflags=encoders.NO_WINDOW).stdout
            if out.startswith("ffmpeg version "):
                _ffmpeg_version["v"] = out.split()[2]
        except Exception:
            pass
    return _ffmpeg_version["v"]


@router.get("/system/info")
async def system_info(request: Request):
    """App version, where it is listening, and whether FFmpeg is available."""
    runtime = getattr(request.app.state, "runtime", None) or {}
    host = runtime.get("host")
    port = runtime.get("port") or request.url.port
    lan_ip = _lan_ip()
    return {
        "app": APP_NAME,
        "version": APP_VERSION,
        "tablo": tablos.active(),  # the Tablo in use (TV view reloads when it changes)
        "packaged": IS_PACKAGED,
        "store": IS_STORE,
        "mac_app": IS_PACKAGED and sys.platform == "darwin",
        "ffmpeg_found": Path(FFMPEG_PATH).is_file() or shutil.which(FFMPEG_PATH) is not None,
        "ffmpeg_version": await asyncio.to_thread(ffmpeg_version),
        "listening_on_network": host not in ("127.0.0.1", "localhost") if host else None,
        "network_url": f"http://{lan_ip}:{port}" if lan_ip and port else None,
        # http://tabloview.local:7070, while TabloView answers for that name (app/mdns.py)
        "local_name_url": f"http://{mdns.name()}:{port}" if mdns.name() and port else None,
        "lan_pin_set": lanauth.pin_set(),
        "data_dir": str(real_home_dir()),
        "downloads_dir": str(exports_dir()),
        "default_downloads_dir": str(DOWNLOADS_DIR),
        # The page is open on the computer running TabloView (only that one may stop it)
        "this_computer": lanauth.from_this_pc(request),
        # (Settings on other devices names it: "Change this on <PC>")
        "pc_name": socket.gethostname(),
        # The PC's time zone right now: the page warns when the browser's differs (times show in the
        # browser's, so a wrong zone there, or a VPN extension's, put every time hours off)
        **pc_time_zone(),
    }


def pc_time_zone(now: Optional[datetime] = None) -> dict:
    """The PC's current UTC offset in minutes and its zone's name ("Central Standard Time")."""
    local = now if now is not None and now.tzinfo is not None else (now or datetime.now()).astimezone()
    offset = local.utcoffset()
    return {"pc_utc_offset": round(offset.total_seconds() / 60) if offset is not None else None,
            "pc_time_zone": local.tzname() or ""}


@router.post("/system/stop")
async def stop_tabloview(request: Request):
    """Stop TabloView, as Ctrl+C in its window would: for copies run from a start script (Mac, Linux,
    or from source), which have no tray icon to quit from. Only from the computer running it."""
    if IS_PACKAGED:
        raise HTTPException(status_code=400, detail="Quit TabloView from its icon in the menu bar" if sys.platform == "darwin"
                            else "Quit TabloView from its icon in the system tray")
    if not lanauth.from_this_pc(request):
        raise HTTPException(status_code=403, detail="TabloView can only be stopped on the computer running it")
    print("[System] Stopping TabloView (Stop TabloView on the Settings page)")
    request_stop()
    return {"stopping": True}


def request_stop() -> None:
    """Half a second from now (after answering): the same signal as Ctrl+C, so uvicorn shuts down
    cleanly (streams stopped, FFmpeg ended) and the start script ends."""
    import signal
    asyncio.get_running_loop().call_later(0.5, signal.raise_signal, signal.SIGINT)


@router.get("/lan/status")
async def lan_status(request: Request):
    """Whether this device is the PC itself, whether a PIN is set, and whether this device is signed in."""
    local = lanauth.from_this_pc(request)
    return {"local": local, "pin_set": lanauth.pin_set(),
            "signed_in": local or lanauth.token_ok(request.cookies.get(lanauth.COOKIE))
                         or lanauth.tailscale_skips_pin(request.client.host if request.client else None, request.headers),
            # The computer's name (already visible on the home network), so the TV app can say which
            # computer it found before using it
            "pc": socket.gethostname()}


@router.post("/lan/login")
async def lan_login(req: PinRequest, request: Request):
    """Another device signs in with the PIN and is remembered for a while."""
    if not lanauth.pin_set():
        raise HTTPException(status_code=401, detail="Set a PIN on the PC running TabloView first (Settings page).")
    address, ua = lanauth.client_address(request) or "?", request.headers.get("user-agent")
    ok, wait = await asyncio.to_thread(lanauth.check_pin, req.pin, address)  # not on the server's loop
    if not ok:
        lanauth.note_event(address, ua, "locked_out" if wait else "wrong_pin", wait)
        raise HTTPException(status_code=429 if wait else 401,
                            detail=f"Too many wrong PINs. Try again in {_wait_text(wait)}." if wait else "That PIN isn't right.")
    lanauth.note_event(address, ua, "signed_in")
    resp = JSONResponse({"success": True})
    resp.set_cookie(lanauth.COOKIE, lanauth.make_token(), max_age=lanauth.REMEMBER_DAYS * 86400,
                    httponly=True, samesite="strict")
    return resp


def _only_this_pc(request: Request) -> None:
    if not lanauth.from_this_pc(request):
        raise HTTPException(status_code=403, detail="This can only be changed on the PC running TabloView.")


@router.post("/lan/pin")
async def lan_set_pin(req: PinRequest, request: Request):
    """Set or change the PIN (on this PC only). Other devices have to sign in again."""
    _only_this_pc(request)
    if not lanauth.valid_pin(req.pin):
        raise HTTPException(status_code=400, detail="The PIN must be 4 to 6 digits.")
    lanauth.set_pin(req.pin)
    return {"success": True}


@router.post("/lan/signout")
async def lan_sign_out_all(request: Request):
    """Every other device has to enter the PIN again."""
    _only_this_pc(request)
    lanauth.sign_out_all()
    return {"success": True}


def _wait_text(seconds: int) -> str:
    return f"{seconds} seconds" if seconds < 120 else f"{round(seconds / 60)} minutes"


DIAGNOSTICS_LOG_LINES = 300


@router.get("/system/diagnostics")
async def diagnostics(request: Request):
    """A summary for a forum post or an issue: versions, the Tablo, network access, the library, the
    database check and the end of the log. Without sign-in tokens, the account's email or the Windows
    user name (app/redact.py). On this PC only."""
    _only_this_pc(request)
    import platform
    from ..config import LOG_DIR
    from ..database import get_connection
    s = load_settings()
    dev = tablo_manager.device
    try:
        with get_connection() as conn:
            db_check = conn.execute("PRAGMA quick_check").fetchone()[0]
    except Exception as e:
        db_check = f"couldn't check: {e}"
    hw = await asyncio.to_thread(encoders.detect)
    lines = [
        f"TabloView {APP_VERSION} ({'Microsoft Store' if IS_STORE else 'installer' if IS_PACKAGED else 'start script / source'})",
        f"System: {platform.platform()}, Python {platform.python_version()}",
        f"FFmpeg: {await asyncio.to_thread(ffmpeg_version) or 'not found'}; graphics-chip encoders: {', '.join(hw) or 'none'}",
        f"Tablo: {dev.name + ' at ' + dev.local_url if dev else 'not signed in'}"
        f"{'; not responding' if tablo_manager.tablo_unreachable else ''}"
        f"{'; sign-in problem: ' + tablo_manager.auth_problem if tablo_manager.auth_problem else ''}",
        f"Library: {get_sync_meta('total_shows') or 0} shows, {get_sync_meta('total_episodes') or 0} recordings; "
        f"last sync {get_sync_meta('last_sync') or 'never'}{'; ' + str(sync_service.last_error) if sync_service.last_error else ''}",
        f"Network access: {'on' if s.get('allow_lan') else 'off'}, PIN {'set' if lanauth.pin_set() else 'not set'}",
        f"Settings: video quality {s.get('video_quality')}, smooth motion {s.get('smooth_motion')}, "
        f"exports {s.get('export_format')}, auto-sync every {s.get('auto_sync_minutes')} min",
        f"Database check: {db_check}",
    ]
    log = LOG_DIR / "tabloview.log"
    if log.is_file():
        with open(log, encoding="utf-8", errors="replace") as f:
            tail = list(collections.deque(f, maxlen=DIAGNOSTICS_LOG_LINES))
        lines += ["", f"Last {len(tail)} lines of the log:", "".join(tail).rstrip()]
    else:
        lines += ["", "No log file: TabloView runs from a start script here, so its messages are in that terminal window."]
    from .. import redact
    return {"text": redact.scrub_paths(redact.scrub("\n".join(lines)))}


@router.get("/lan/activity")
async def lan_activity(request: Request):
    """Other devices that used TabloView, and sign-ins and wrong PINs (on this PC only)."""
    _only_this_pc(request)
    return lanauth.activity()


@router.post("/lan/activity/clear")
async def lan_activity_clear(request: Request):
    _only_this_pc(request)
    lanauth.clear_activity()
    return {"success": True}


def _network_path(path: str) -> str:
    """A folder on a mapped network drive (Z:\\TV) as its network path (\\\\NAS\\Plex\\TV): drive letters
    belong to one Windows sign-in and are reconnected only when someone opens them, so after a restart
    TabloView might not find Z: at all, while \\\\NAS\\Plex always works."""
    if sys.platform != "win32" or len(path) < 2 or path[1] != ":":
        return path
    import ctypes
    buf, size = ctypes.create_unicode_buffer(1024), ctypes.c_ulong(1024)
    if ctypes.windll.mpr.WNetGetConnectionW(path[:2], buf, ctypes.byref(size)) != 0:
        return path  # a local drive (or not connected)
    return buf.value.rstrip("\\") + path[2:]


@router.post("/system/export_folder")
async def set_export_folder(req: ExportFolderRequest, request: Request):
    """Choose where MP4 exports are saved (on this PC only). The folder is created if needed and must
    be writable."""
    _only_this_pc(request)
    path = (req.path or "").strip().strip('"')
    if path:
        p = Path(_network_path(path)).expanduser()
        if not p.is_absolute():
            raise HTTPException(status_code=400, detail="Use a full folder path, like D:\\Videos\\Tablo")
        try:
            p.mkdir(parents=True, exist_ok=True)
            probe = p / ".tabloview-write-test"
            probe.write_bytes(b"")
            probe.unlink()
        except OSError as e:
            hint = (" If it's a network drive, use its network path instead, like \\\\NAS\\Plex\\TV"
                    if sys.platform == "win32" and len(path) > 1 and path[1] == ":" else "")
            raise HTTPException(status_code=400, detail=f"TabloView can't save to that folder: {e.strerror or e}.{hint}")
        path = str(p)
    save_settings({"export_folder": path or None})
    return {"downloads_dir": str(exports_dir()), "custom": bool(path)}


# Windows' own folder picker (the one Explorer's Open dialogs use): Network and Quick access on the
# left, and an address bar to type or paste \\server\share. The older FolderBrowserDialog was a bare
# tree that often didn't list network shares at all and had nowhere to type one (2026-10-28: a Plex
# folder on a network drive couldn't be chosen).
_PICKER_CS = r"""
using System;
using System.Runtime.InteropServices;
public static class TabloViewPicker {
    [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialog {}
    [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileDialog {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(uint count, IntPtr types);
        void SetFileTypeIndex(uint index);
        void GetFileTypeIndex(out uint index);
        void Advise(IntPtr events, out uint cookie);
        void Unadvise(uint cookie);
        void SetOptions(uint options);
        void GetOptions(out uint options);
        void SetDefaultFolder(IShellItem item);
        void SetFolder(IShellItem item);
        void GetFolder(out IShellItem item);
        void GetCurrentSelection(out IShellItem item);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void GetResult(out IShellItem item);
    }
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem {
        void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem parent);
        void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
        void GetAttributes(uint mask, out uint attribs);
        void Compare(IShellItem other, uint hint, out int order);
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, ref Guid riid, out IShellItem item);

    public static string Pick(IntPtr owner, string title, string start) {
        IFileDialog d = (IFileDialog)new FileOpenDialog();
        d.SetOptions(0x20 | 0x40 | 0x800);  // pick folders, real folders only, must exist
        d.SetTitle(title);
        d.SetOkButtonLabel("Use this folder");
        try {
            Guid iid = typeof(IShellItem).GUID;
            IShellItem folder;
            SHCreateItemFromParsingName(start, IntPtr.Zero, ref iid, out folder);
            d.SetFolder(folder);
        } catch (Exception) { }  // the current folder is gone or unreachable: start wherever Windows does
        if (d.Show(owner) != 0) return null;  // cancelled
        IShellItem result;
        d.GetResult(out result);
        string path;
        result.GetDisplayName(0x80058000, out path);  // the file system path, \\server\share\... for a network folder
        return path;
    }
}
"""

_PICKER_PS = (
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; "
    "Add-Type -TypeDefinition $env:TABLOVIEW_PICKER_CS; "
    "$owner = New-Object System.Windows.Forms.Form -Property @{TopMost = $true; ShowInTaskbar = $false; "
    "Opacity = 0; FormBorderStyle = 'None'; StartPosition = 'CenterScreen'; Width = 1; Height = 1}; "
    "$owner.Show(); $owner.Activate(); "
    "$p = [TabloViewPicker]::Pick($owner.Handle, 'Where should TabloView save MP4 exports?', $env:TABLOVIEW_PICK_START); "
    "$owner.Close(); if ($p) { 'PICKED:' + $p } else { 'CANCELLED' }"
)


@router.post("/system/pick_folder")
async def pick_folder(request: Request):
    """Show the Windows folder picker on this PC and return the folder chosen (None if cancelled)."""
    _only_this_pc(request)
    if sys.platform != "win32":
        raise HTTPException(status_code=400, detail="The folder picker is only available on Windows")
    # The owner is an invisible window that's shown and activated first: an owner that was never shown
    # left the picker opening behind other windows (or not visibly at all), and nothing said so.
    # PICKED:/CANCELLED tell a choice from a PowerShell that failed (blocked by security software,
    # for one), which used to look exactly like Cancel.
    try:
        # The starting folder and the C# go in through the environment, not the script: PowerShell also
        # ends a quoted string at curly quotes, so a folder like "Joe’s Videos" would break it
        r = await asyncio.to_thread(subprocess.run, ["powershell", "-NoProfile", "-STA", "-Command", _PICKER_PS],
                                    capture_output=True, timeout=600, creationflags=subprocess.CREATE_NO_WINDOW,
                                    env={**os.environ, "TABLOVIEW_PICK_START": str(exports_dir()),
                                         "TABLOVIEW_PICKER_CS": _PICKER_CS})
    except subprocess.TimeoutExpired:
        return {"path": None}
    except OSError as e:
        print(f"[Exports] Folder picker didn't start: {e}")
        raise HTTPException(status_code=500, detail="The folder picker didn't open")
    out = r.stdout.decode("utf-8", errors="replace").strip()
    if out.startswith("PICKED:"):
        return {"path": out[len("PICKED:"):].strip() or None}
    if out == "CANCELLED":
        return {"path": None}
    err = r.stderr.decode("utf-8", errors="replace").strip()
    print(f"[Exports] Folder picker failed (exit {r.returncode}): {err[:300]}")
    raise HTTPException(status_code=500, detail="The folder picker didn't open")


@router.get("/network")
async def network_status():
    """How the Tablo says it's connected, and how this PC is (Ethernet or Wi-Fi, with the signal)."""
    return await netcheck.status()


@router.get("/network/access")
async def network_access():
    """For network access: this PC's Tailscale address (away from home) and Windows Firewall's say."""
    return await netcheck.access()


@router.post("/network/test")
async def network_test():
    """Response time and how fast a recording arrives from the Tablo (about 10 seconds)."""
    try:
        return await netcheck.speed_test()
    except RuntimeError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except httpx.HTTPError as e:
        raise HTTPException(status_code=503, detail=f"The Tablo didn't answer: {e}")


@router.get("/system/update")
async def update_status(force: bool = False):
    """Is a newer TabloView published? (checked at most every few hours unless force=true)"""
    return await check_for_update(force=force)


@router.post("/settings/picture_shape")
async def set_picture_shape(req: PictureShapeRequest):
    """The player's picture shape for one channel, for diginets that send the wrong shape (squeezed,
    stretched, or boxed in black). Kept here rather than per browser, so a TV's browser gets it too."""
    shapes = dict(load_settings().get("picture_shapes") or {})
    if req.shape != "auto" and req.channel not in shapes and len(shapes) >= MAX_PICTURE_SHAPES:
        raise HTTPException(status_code=400, detail="Too many channels have a picture shape; set some back to Auto")
    if req.shape == "auto":
        shapes.pop(req.channel, None)
    else:
        shapes[req.channel] = req.shape
    save_settings({"picture_shapes": shapes})
    return {"picture_shapes": shapes}


@router.get("/settings")
async def get_settings(request: Request):
    # Never the PIN's hash or the secret that signs remembered devices: with those, a device could
    # find the PIN or stay signed in after "sign out all devices"
    all_settings = load_settings()
    settings = {k: v for k, v in all_settings.items() if k not in PRIVATE_SETTINGS}
    from .. import claude_ads
    return {**settings, "can_apply_now": hasattr(request.app.state, "request_restart"),
            # The Anthropic key itself never leaves this PC: only whether there is one, and its last failure
            "claude_key_set": bool(all_settings.get("claude_api_key")), "claude_error": claude_ads.status["error"],
            "claude_last_cost": claude_ads.status["last_cost"], "tmdb_key_set": bool(all_settings.get("tmdb_key"))}


class ClaudeKeyRequest(BaseModel):
    key: Optional[str] = Field(default=None, max_length=300)  # None or "": forget the key


@router.post("/settings/claude_key")
async def set_claude_key(body: ClaudeKeyRequest, request: Request):
    """Save the user's Anthropic API key for finding commercials with Claude (checked with Anthropic
    first, at no cost), or forget it. Recordings already done are redone once with it. On this PC
    only: the key spends money on the user's Anthropic account."""
    _only_this_pc(request)
    from .. import claude_ads
    key = (body.key or "").strip()
    if not key:
        save_settings({"claude_api_key": None, "claude_key_added": None})
        claude_ads.status["error"] = None
        return {"claude_key_set": False}
    problem = await asyncio.to_thread(claude_ads.check_key, key)
    if problem:
        raise HTTPException(status_code=400, detail=problem)
    save_settings({"claude_api_key": key, "claude_key_added": datetime.now(timezone.utc).isoformat()})
    claude_ads.status["error"] = None
    commercials._summary_cache["at"] = 0.0  # the status line counts the recordings to redo at once
    return {"claude_key_set": True}


class TmdbKeyRequest(BaseModel):
    key: Optional[str] = Field(default=None, max_length=400)  # None or "": forget the key


@router.post("/settings/tmdb_key")
async def set_tmdb_key(body: TmdbKeyRequest, request: Request):
    """Save the user's own TMDB key (checked with TMDB first), or forget it. On this PC only."""
    _only_this_pc(request)
    from .. import tmdb
    key = (body.key or "").strip()
    tmdb.forget()
    if not key:
        save_settings({"tmdb_key": None})
        return {"tmdb_key_set": False}
    problem = await tmdb.check_key(key)
    if problem:
        raise HTTPException(status_code=400, detail=problem)
    save_settings({"tmdb_key": key})
    return {"tmdb_key_set": True}


@router.get("/show_schedule")
async def show_schedule(title: str = Query(..., max_length=200), year: Optional[int] = None):
    """From TVmaze: whether a show has ended, and its next and last episodes; null when turned off or not found."""
    from .. import tvmaze
    return {"schedule": await tvmaze.show_status(title, year)}


@router.get("/streaming")
async def streaming_on(title: str = Query(..., max_length=200), year: Optional[int] = None, kind: str = "tv"):
    """Where a show (kind tv) or movie is streaming in the US, with the user's TMDB key; null without one."""
    from .. import tmdb
    return {"streaming": await tmdb.streaming(title, year, kind)}


@router.post("/settings")
async def update_settings(update: SettingsUpdate, request: Request):
    """Save settings. Only a network-access change needs a restart (to rebind); in the packaged app
    the launcher does that automatically. Auto-sync changes apply within a minute."""
    changes = update.model_dump(exclude_none=True)
    # Turning network access off from another device would lock every device out
    if "allow_lan" in changes and changes["allow_lan"] != load_settings().get("allow_lan"):
        _only_this_pc(request)
    if "tailscale_no_pin" in changes or "tuner_enabled" in changes:
        _only_this_pc(request)  # who needs the PIN, and what answers without one, decided on this PC only
    for key in ("extra_playlist_url", "extra_guide_url"):
        if key in changes:
            # TabloView fetches these addresses itself: set on this PC only, and only web addresses
            _only_this_pc(request)
            changes[key] = changes[key].strip()
            if changes[key] and not re.match(r"https?://", changes[key], re.I):
                raise HTTPException(status_code=400, detail="That isn't a web address (it should start with http:// or https://).")
    if "extra_playlist_url" in changes and not changes["extra_playlist_url"] and load_settings().get("extra_playlist_url"):
        from .. import extra_channels
        extra_channels.stop_using()  # (it stays under Saved playlists, with its favorites)
    needs_restart = "allow_lan" in changes and changes["allow_lan"] != load_settings().get("allow_lan")
    if "commercial_all_shows" in changes:
        from .. import commercials
        commercials.set_all_shows(changes.pop("commercial_all_shows"))  # notes when (new recordings from then on)
    saved = save_settings(changes)
    if "sports_extra_minutes" in changes:
        from .. import sports_overrun
        background.start(sports_overrun.run())  # extend (or put back) now, not at the next guide sync
    if "tuner_enabled" in changes:
        from .. import tuner
        await (tuner.start() if changes["tuner_enabled"] else tuner.stop())
    if "logo_style" in changes:
        from .live import _logo_style_cache
        _logo_style_cache["at"] = 0.0  # the next channel list uses the new logos
    restart = getattr(request.app.state, "request_restart", None) if needs_restart else None
    if restart:
        # Let this response go out first, then rebind
        asyncio.get_running_loop().call_later(0.5, restart)
    saved = {k: v for k, v in saved.items() if k not in PRIVATE_SETTINGS}
    return {**saved, "restarting": bool(restart), "restart_required": needs_restart and not restart}


@router.get("/tuner")
async def tuner_status():
    """Settings → Live TV: the tuner for Plex and the others, and the addresses to give them."""
    from .. import tuner
    st = tuner.status()
    ip = _lan_ip()
    st["address"] = f"http://{ip}:{st['port']}" if ip else None
    return st


@router.get("/storage")
async def get_storage():
    """Fetch storage usage from Tablo attached hard drive(s). When it's almost full (90% used), also
    "almost_full" and the shows with the most watched recordings, for the banner."""
    info = await tablo_manager.get_storage_info()
    level = notifications.space_level(info)
    if level:
        info["almost_full"] = level
        info["deletable"] = notifications.deletable_shows()
    return info


@router.get("/system/startup")
async def get_startup():
    """Whether TabloView starts (in the tray) when the user signs in to Windows."""
    return {**await startup.get_state(), "notifications_available": notifications.available()}


@router.post("/system/startup")
async def set_startup(update: StartupUpdate, request: Request):
    _only_this_pc(request)
    try:
        return await startup.set_enabled(update.enabled)
    except Exception as e:
        print(f"[Startup] Couldn't change the startup setting: {e}")
        raise HTTPException(status_code=500, detail=f"Couldn't change the startup setting: {e}")


@router.get("/system/whatsnew")
async def get_whatsnew():
    """Release notes to show once after an update."""
    return whatsnew.pending()


@router.get("/system/changelog")
async def get_changelog():
    """What changed in each version, newest first."""
    return {"current": APP_VERSION, "versions": whatsnew.changelog()}


@router.post("/system/whatsnew/seen")
async def whatsnew_seen():
    whatsnew.mark_seen()
    return {"success": True}


@router.get("/system/playback")
async def get_playback():
    """Which video encoder playback uses on this PC, and the effective settings."""
    settings = load_settings()
    enc = await asyncio.to_thread(encoders.choose, settings.get("video_quality") or "auto")
    working = await asyncio.to_thread(encoders.detect)
    return {
        "encoder": enc["label"],
        "hardware": enc["hardware"],
        "quality": settings.get("video_quality") or "auto",
        # Settings → Playback → Video encoder: the choice, and what works on this PC
        "encoder_choice": settings.get("video_encoder") or "auto",
        "encoders": [{"name": n, "label": encoders.HARDWARE[n][0]} for n in working],
        "smooth_motion": bool(settings.get("smooth_motion")) and enc["name"] != "fastest",
    }


@router.get("/system/signal")
async def signal_report():
    """Per channel: how many recordings had problems, why, and when (Settings → Signal health)."""
    from .. import signal_health
    await asyncio.to_thread(signal_health.update_history)
    return {"channels": signal_health.report(), "days": signal_health.REPORT_DAYS}


@router.post("/backup")
async def make_backup(request: Request):
    """Everything set up in TabloView, to move it to another PC (app/backup.py). The page sends its
    browser preferences: {"browser": {...}}. On this PC only: it has the playlist addresses, which
    can carry a provider's sign-in."""
    _only_this_pc(request)
    try:
        body = await request.json()
    except ValueError:
        body = {}
    data = await asyncio.to_thread(backup.make, (body or {}).get("browser") or {})
    return {"backup": data, "summary": backup.summary(data)}


@router.post("/backup/restore")
async def restore_backup(request: Request):
    # On this PC only: a backup's settings include ones only this PC may change (who needs the PIN
    # over Tailscale, sharing the tuner, playlist addresses, where exports go)
    _only_this_pc(request)
    try:
        data = await request.json()
    except ValueError:
        raise HTTPException(400, "This isn't a TabloView backup file.")
    try:
        return await asyncio.to_thread(backup.restore, data)
    except backup.BackupError as e:
        raise HTTPException(400, str(e))


@router.get("/storage/shows")
async def get_storage_shows():
    """Which shows use the most space, and how much of it is watched (deletable) recordings."""
    shows = get_storage_by_show()
    return {"shows": shows, "total_bytes": sum(s["bytes"] for s in shows)}


@router.post("/library/refresh")
async def refresh_library():
    """Trigger library refresh from Tablo DVR hardware."""
    if sync_service.is_syncing:
        return {"status": "in_progress", "message": "Sync is already in progress"}

    # Start sync task in background
    background.start(sync_service.sync_library())
    return {"status": "started", "message": "Library sync initiated"}


_last_recheck = 0.0


async def recheck_tablo() -> None:
    """While the Tablo is marked as not answering, try it again at most every 15 s, so the banner
    clears even on pages that don't otherwise contact the Tablo."""
    global _last_recheck
    if not tablo_manager.tablo_unreachable or time.time() - _last_recheck < 15:
        return
    _last_recheck = time.time()
    try:
        await asyncio.wait_for(tablo_manager.request_local("GET", "/server/info"), timeout=6)
    except Exception:
        pass  # still not answering; request_local keeps it marked


def guide_progress() -> Optional[dict]:
    """A long guide load in progress, with a rough time left once there's enough to go on."""
    p = sync_service.guide_progress
    if not p:
        return None
    now = time.time()
    out = {"first": p["first"], "step": p["step"], "done": p["done"], "total": p["total"],
           "minutes_left": None, "waiting_seconds": None}
    if p.get("waiting_until"):
        out["waiting_seconds"] = max(0, round(p["waiting_until"] - now))
    if p["step"] == "airings" and p["done"] >= 100 and p["total"] > p["done"]:
        rate = p["done"] / max(1.0, now - p["started"])
        out["minutes_left"] = max(1, round((p["total"] - p["done"]) / rate / 60))
    return out


@router.get("/library/status")
async def get_library_status():
    """Check status of background library sync."""
    presence.page_seen()  # open pages ask every few seconds
    await recheck_tablo()
    last_sync = get_sync_meta("last_sync")
    total_shows = get_sync_meta("total_shows") or "0"
    total_episodes = get_sync_meta("total_episodes") or "0"

    return {
        "is_syncing": sync_service.is_syncing,
        "last_sync": last_sync,
        "last_error": sync_service.last_error,
        "auth_problem": tablo_manager.auth_problem,
        "tablo_unreachable": tablo_manager.tablo_unreachable,
        "guide_progress": guide_progress(),
        "guide_incomplete": sync_service.guide_incomplete,
        "commercials": commercials.summary(),
        "dropouts": dropouts.summary(),
        "total_shows": int(total_shows),
        "total_episodes": int(total_episodes),
        "tablo": tablos.active(),  # (open pages reload when another device switched Tablo)
    }


@router.get("/exports")
async def list_exports():
    """List recent MP4 export jobs and their download status.
    Completed exports whose file was deleted from ./downloads are dropped from the list."""
    jobs = []
    for job in get_export_jobs():
        if job.get("status") == "completed" and not Path(job.get("filepath") or "").is_file():
            delete_export_job(job["job_id"])
            continue
        jobs.append(job)
    return {"jobs": jobs}


@router.post("/exports/{job_id}/cancel")
async def cancel_export(job_id: str):
    """Stop an export that's running or waiting its turn; the next one in the queue starts."""
    from ..transcode import transcode_manager
    if not transcode_manager.cancel_export(job_id):
        raise HTTPException(status_code=404, detail="That export has already finished")
    return {"status": "cancelling"}


@router.post("/exports/{job_id}/play")
async def play_export(job_id: str):
    """Play a finished export in TabloView's player. A Smaller export (H.264 and AAC) plays as it is,
    from /downloads; an Original one (MPEG-2 video, Dolby Digital sound) is converted from the file,
    much faster than real time. Asked for after Record from here, whose part from before you pressed
    Record is only in the export (a forum user, 2026-12-11)."""
    from urllib.parse import quote
    from ..transcode import transcode_manager
    job = next((j for j in get_export_jobs() if j["job_id"] == job_id), None)
    path = Path(job.get("filepath") or "") if job and job.get("status") == "completed" else None
    if not path or not path.is_file():
        raise HTTPException(status_code=404, detail="That export isn't in the folder any more")
    info = await asyncio.to_thread(transcode_manager.probe_file, path)
    if info["video"] == "h264" and info["audio"] in ("aac", ""):
        return {"direct": True, "url": f"/downloads/{quote(job['filename'])}", "length": info["seconds"]}
    sess = transcode_manager.create_session(str(path))
    try:
        stream_url = await transcode_manager.start_file_transcode(sess.session_id, path)
    except Exception as e:
        transcode_manager.stop_session(sess.session_id, force=True)
        raise HTTPException(status_code=500, detail=f"Couldn't convert it for playing: {e}")
    return {"direct": False, "session_id": sess.session_id, "stream_url": stream_url, "length": info["seconds"]}


@router.delete("/exports/{job_id}")
async def remove_export(job_id: str):
    """Remove a failed or cancelled export from the list (finished files stay in the folder)."""
    job = next((j for j in get_export_jobs() if j["job_id"] == job_id), None)
    if not job:
        raise HTTPException(status_code=404, detail="Export not found")
    if job.get("status") in ("pending", "downloading"):
        raise HTTPException(status_code=409, detail="Cancel it first")
    delete_export_job(job_id)
    return {"status": "removed"}
