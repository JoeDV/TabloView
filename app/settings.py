"""Small persisted app settings (data/settings.json), separate from Tablo credentials.

Saved safely: written to a temporary file that then replaces settings.json in one step, so TabloView
ending mid-save can't leave half a file, and the previous good copy is kept as settings.bak.json.
A settings.json that can't be read anyway is read from that copy, rather than starting from the
defaults and saving them over everything (the PIN, the export folder, the commercial-finder shows).
"""

import json
import os
import shutil
import threading
import time
from typing import Any, Dict, Optional

from pathlib import Path

from .config import SETTINGS_FILE, DOWNLOADS_DIR

BACKUP_FILE = SETTINGS_FILE.with_name("settings.bak.json")
_save_lock = threading.Lock()  # one save at a time (some run in worker threads)
_damaged_said: list = []

DEFAULTS: Dict[str, Any] = {
    "closing_notice_shown": False,  # the tray has said once that closing the browser doesn't quit
    "allow_lan": False,  # packaged app: listen on all interfaces instead of 127.0.0.1 only
    "lan_pin": None,  # {salt, hash}: PIN other devices sign in with (app/lanauth.py)
    "lan_secret": None,  # signs the "remembered device" cookies
    "lan_generation": 0,  # bumped to sign out every remembered device
    "port": 7070,
    "auto_sync_minutes": 15,  # recordings sync interval; 0 = off (guide refreshes every GUIDE_SYNC_HOURS)
    "notifications": True,  # tray notifications for failed/short recordings and recording conflicts
    "video_quality": "auto",  # browser playback: auto (graphics chip if available), best, fastest
    "smooth_motion": False,
    "video_encoder": "auto",  # auto (the first graphics chip that works), qsv, nvenc, amf, vaapi, videotoolbox or cpu
    "stop_after_search": True,  # searching a recording stops where you land until Play (1.3.6); off: plays on at once  # 60 fps from 1080i (opt-in: harder on graphics-chip encoders)
    "away_picture": "full",  # watching over Tailscale: "full" (as at home), "720" or "480" (smaller, for slow connections)
    "extra_playlist_url": "",  # channels from outside the Tablo: an M3U playlist's address (app/extra_channels.py)
    "extra_guide_url": "",  # and its XMLTV guide, optional
    "extra_favorites": [],  # playlist channels marked as favorites (by guide id or name), kept by TabloView
    "extra_hidden": [],  # and hidden ones
    "extra_hidden_groups": [],  # and whole groups of the playlist hidden
    "extra_group_order": [],  # groups put first, in this order (Live TV → More → Arrange groups); the rest follow as listed
    # Saved playlists (app/extra_channels.py: playlists()): [{id, name, playlist_url, guide_url, and the
    # marks above}], the one in use named by extra_active. Its address, guide and marks are the keys above.
    "extra_playlists": [],
    "extra_active": "",
    "tailscale_no_pin": False,  # devices connecting straight from a Tailscale address skip the PIN (lanauth)
    "logo_style": "color",  # channel logos: "color" (the station's own) or "white"
    "export_format": "smaller",  # MP4 exports: "smaller" (H.264, graphics chip if available) or "original" (exact copy)
    "export_folder": None,  # where MP4 exports go; None = DOWNLOADS_DIR (Downloads\TabloView)
    "export_show_folders": False,  # exports go in Show\Season 01\ folders (the layout Plex, Jellyfin and Kodi expect)
    "export_nfo": False,  # a Kodi-style .nfo file beside each export (Jellyfin, Emby, Kodi read them)
    "tuner_enabled": False,  # answer as an HDHomeRun for Plex, Jellyfin, Emby, Channels DVR (app/tuner.py)
    "tuner_port": 5004,
    "tuner_device_id": "",  # made once (tuner.device_id)
    "export_cut_breaks": False,  # exports leave out the commercial breaks TabloView found (the recording keeps them)
    "export_chapters": True,
    "export_captions": False,  # a .srt of the broadcast's captions beside each export (Plex, Jellyfin, Kodi)  # otherwise, exports mark the breaks as chapters (Plex, Jellyfin, Kodi, VLC skip by chapter)
    "plex_client_id": None,  # TabloView's id with Plex (app/plex.py)
    "plex_token": None,  # the Plex account's token, from Plex's sign-in (never shown or logged)
    "plex_server": None,  # {id, name, uri, token}: the Plex server new exports are scanned in
    "plex_scan": True,  # ask Plex to scan each finished export's folder
    "plex_fix_match": True,  # match an export Plex put under the wrong show to the right one
    "plex_copy_watched": True,  # carry a recording's watched status or resume point over to Plex
    "plex_archive_shows": [],  # shows whose recordings are deleted from the Tablo once Plex has the export
    "sports_extra_minutes": 0,  # extra time after live games for episodes set to record (app/sports_overrun.py; 0 = off)
    "rerecord_failed": True,  # schedule a rerun of a recording that failed or came out short (app/rerecord.py)
    "commercial_shows": [],  # show ids whose recordings get commercial breaks found (app/commercials.py)
    # Every show: new recordings of every show get them found (those from before it was turned on only
    # for the shows in commercial_shows), less the shows turned off one by one
    "commercial_all_shows": False,
    "commercial_all_since": None,  # when it was turned on (UTC, as episodes.air_date)
    "commercial_off_shows": [],
    "commercial_episodes": [],  # single recordings asked for from the episode menu
    # Recordings done before, to be found again: Find again, or with Claude (missing here until 1.3.7,
    # so those requests were dropped without a word)
    "commercial_redo": [],
    "long_logo_breaks_redone": False,  # the one-time look for over-long logo breaks (commercials.redo_long_logo_breaks)
    "eye_shows_redone": False,  # the one-time redo of colour+eye results (commercials.redo_eye_shows)
    "rating_ends_redone": False,  # the one-time redo of breaks ending before Fox's promos (commercials.redo_rating_ends)
    "banner_eyes_redone": False,  # the one-time redo where a banner was taken for the eye (commercials.redo_banner_eyes)
    "auto_export_shows": [],  # show ids whose new recordings are exported to MP4 automatically (app/autoexport.py)
    "skip_commercials": False,  # skip breaks automatically in the player (otherwise a Skip button)
    "tvmaze": True,  # show schedules and episode numbers from TVmaze (app/tvmaze.py; no key)
    "tmdb_key": None,  # the user's own TMDB key: where shows are streaming, on their pages (app/tmdb.py; never shown or logged)
    "claude_api_key": None,  # the user's Anthropic key: Claude finds the breaks (app/claude_ads.py; never shown or logged)
    "claude_key_added": None,  # when it was saved (UTC, ISO): recordings done before then are redone once
    "find_dropouts": True,  # read recordings the Tablo flagged as not clean for signal dropouts (app/dropouts.py)
    "skip_dropouts": False,  # skip signal dropouts in recordings automatically (otherwise a Skip button)
    "picture_shapes": {},  # channel identifier -> "4:3", "16:9" or "zoom" in the player (no entry = as broadcast)
    "cleanup_days": {},  # show_id -> delete watched recordings this many days after watching (app/cleanup.py)
    "guide_alerts": [],  # words to watch for in the guide (app/alerts.py): a team, a movie, a special
    "home_order": [],  # Home's sections in the order chosen (ids from static/app.js HOME_SECTIONS); [] = as designed
    "home_hidden": [],  # Home sections turned off (also in TV view)
    "last_seen_version": None,  # newest version whose "What's new" card was shown (app/whatsnew.py)
}

GUIDE_SYNC_HOURS = 6


def _read(path: Path) -> Optional[Dict[str, Any]]:
    """The settings in this file, or None when it's missing or isn't valid."""
    for _ in range(5):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else None
        except FileNotFoundError:
            return None
        except PermissionError:  # Windows: being replaced this instant
            time.sleep(0.05)
        except (OSError, ValueError) as e:
            print(f"[Settings] Couldn't read {path.name}: {e}")
            return None
    return None


def load_settings() -> Dict[str, Any]:
    data = dict(DEFAULTS)
    saved = _read(SETTINGS_FILE)
    if saved is None and SETTINGS_FILE.exists():
        saved = _read(BACKUP_FILE)
        if not _damaged_said:  # once, not on every request
            _damaged_said.append(True)
            print(f"[Settings] settings.json is damaged; {'using the copy from the save before' if saved is not None else 'no good copy, using defaults'}")
    data.update(saved or {})
    return data


def _replace(src: Path, dst: Path) -> None:
    # Windows refuses for a moment while something reads the file being replaced
    for attempt in range(10):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if attempt == 9:
                raise
            time.sleep(0.05)


def exports_dir() -> Path:
    """Where MP4 exports are saved: the chosen folder, or Downloads\\TabloView. Falls back to the default
    if the chosen folder can't be used any more (e.g. a removed USB drive)."""
    custom = load_settings().get("export_folder")
    if custom:
        try:
            p = Path(custom)
            p.mkdir(parents=True, exist_ok=True)
            return p
        except OSError as e:
            print(f"[Settings] Export folder {custom} isn't available ({e}); using {DOWNLOADS_DIR}")
    DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)
    return DOWNLOADS_DIR


def save_settings(updates: Dict[str, Any]) -> Dict[str, Any]:
    with _save_lock:
        data = load_settings()
        data.update({k: v for k, v in updates.items() if k in DEFAULTS})
        tmp = SETTINGS_FILE.with_name("settings.json.tmp")
        tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
        if _read(SETTINGS_FILE) is not None:  # keep the last good copy, never a damaged one
            try:
                shutil.copyfile(SETTINGS_FILE, BACKUP_FILE)
            except OSError as e:
                print(f"[Settings] Couldn't keep a backup copy: {e}")
        _replace(tmp, SETTINGS_FILE)
    return data
