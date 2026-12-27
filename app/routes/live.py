"""Live TV routing: channel lineup, tuner status, and real-time live streaming."""

import re
import json
import time
import asyncio
from typing import Dict, Any, List, Literal, Optional
from datetime import date, datetime, timezone, timedelta

import httpx
import requests
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field

from ..tablo_client import tablo_manager
from ..transcode import transcode_manager
from ..netcheck import away_from_home
from .. import lanauth, tablos
from ..fastjson import json_response
from ..database import airing_on_now, get_live_airings_for_channels, get_epg_schedule, get_upcoming_recordings
from ..schedule_check import live_tv_check
from ..settings import load_settings
from tablo_api import TabloClient, TabloAuth
import tablo_api.client as tc
from tablo_api.client import TabloChannel

router = APIRouter(prefix="/api/live", tags=["Live TV"])

# Is Tablo's cloud reachable (is the internet up)? Asked at most every CLOUD_CHECK_SECONDS while Live
# TV or the Guide is open. While it isn't, the kept lineup and listings are used without waiting on
# the cloud, the pages say so, and streaming channels (which come over the internet) can't be tuned
_cloud = {"offline": False, "checked": 0.0}
_cloud_lock = asyncio.Lock()
CLOUD_CHECK_SECONDS = 30
NO_INTERNET_MESSAGE = ("There's no internet connection, and streaming channels come over the internet. "
                       "Antenna channels still play.")


async def cloud_offline() -> bool:
    if time.time() - _cloud["checked"] < CLOUD_CHECK_SECONDS:
        return _cloud["offline"]
    async with _cloud_lock:
        if time.time() - _cloud["checked"] >= CLOUD_CHECK_SECONDS:
            # Its own connection (the shared one can be queued behind startup's requests), and only
            # not getting through counts: a slow answer is still an answer
            try:
                async with httpx.AsyncClient(timeout=httpx.Timeout(10, connect=6)) as http:
                    await http.head(tc._CLOUD_HOST)  # any answer will do
                offline = False
            except (httpx.ConnectError, httpx.ConnectTimeout) as e:
                offline = True
                if not _cloud["offline"]:
                    print(f"[LiveTV] Can't reach Tablo's cloud: {e!r}")
            except httpx.HTTPError:
                offline = False
            if offline != _cloud["offline"]:
                print(f"[LiveTV] {'No internet: using the kept channel lineup' if offline else 'The internet is back'}")
                if not offline:  # fresh listings now
                    _cloud_grid_days.clear()
                    _cloud_channels.clear()
            _cloud.update(offline=offline, checked=time.time())
    return _cloud["offline"]


# Cloud guide grid (the streaming channels' listings), one entry per day asked for, 15 minutes each
_cloud_grid_days: Dict[str, Dict[str, Any]] = {}
CLOUD_GRID_SECONDS = 900


async def _cloud_grid_day(day_str: str) -> Optional[Dict[str, Any]]:
    """One day of the cloud guide grid: {"by_ident": {channel ID: airings}, "ch_info": {...}}."""
    cached = _cloud_grid_days.get(day_str)
    if (cached and time.time() - cached["at"] < CLOUD_GRID_SECONDS) or _cloud["offline"]:
        return cached
    dev = tablo_manager.device
    if not dev or not dev.lighthouse_token:
        return cached
    url = f"{tc._CLOUD_HOST}/api/v2/account/{dev.lighthouse_token}/guide/grid/?day={day_str}&limit=200"
    headers = {"Authorization": f"Bearer {dev.account_token}", "Lighthouse": dev.lighthouse_token,
               "User-Agent": tc._CLOUD_USER_AGENT}
    try:
        r = await tablo_manager._http.get(url, headers=headers, timeout=15)
        if r.status_code in (401, 403):
            tablo_manager.note_auth("cloud", ok=False)
        if r.status_code == 200:
            tablo_manager.note_auth("cloud", ok=True)
            by_ident: Dict[str, List[Dict[str, Any]]] = {}
            ch_info: Dict[str, Dict[str, Any]] = {}
            for item in r.json().get("grid", []):
                ch = item.get("channel", {})
                if ch.get("identifier"):
                    by_ident[ch["identifier"]] = item.get("airings", [])
                    ch_info[ch["identifier"]] = ch
            cached = _cloud_grid_days[day_str] = {"at": time.time(), "by_ident": by_ident, "ch_info": ch_info}
            for old in [d for d in _cloud_grid_days if d < (date.today() - timedelta(days=2)).isoformat()]:
                del _cloud_grid_days[old]
    except Exception as e:
        print(f"[LiveTV] Error fetching cloud grid for {day_str}: {e}")
    return cached


async def get_cloud_grid(start: datetime, end: datetime) -> Dict[str, Any]:
    """The cloud guide grid for a time window. A cloud "day" doesn't end at local midnight (asking
    for one day left Live TV's streaming rows empty after about 9 PM Eastern), so every day the
    window touches is asked for, from the day before it starts (a cloud day runs from about 9 PM
    to 9 PM Eastern, 01:00 UTC), and the airings merged."""
    days, d = [], (start - timedelta(days=1)).date()
    while d <= end.date():
        days.append(d.isoformat())
        d += timedelta(days=1)
    by_ident: Dict[str, List[Dict[str, Any]]] = {}
    ch_info: Dict[str, Dict[str, Any]] = {}
    seen = set()
    for got in await asyncio.gather(*(_cloud_grid_day(day) for day in days)):
        if not got:
            continue
        ch_info.update(got["ch_info"])
        for ident, airings in got["by_ident"].items():
            for a in airings:
                key = a.get("identifier") or (ident, a.get("datetime"))
                if key not in seen:
                    seen.add(key)
                    by_ident.setdefault(ident, []).append(a)
    for airings in by_ident.values():
        airings.sort(key=lambda a: a.get("datetime") or "")
    return {"grid_by_identifier": by_ident, "channel_info_by_identifier": ch_info}


async def fetch_local_ota_map() -> Dict[str, Dict[str, Any]]:
    """Fetch channel details (logos, resolution, favourites) from the local device, 50 channels per
    request (tablo_manager.batch_get). Streaming channels too (?lh): without it the Tablo lists only
    its antenna channels, and favourites set on streaming channels in the Tablo's apps were never
    seen, so Live TV had no Favorites filter for people who'd only favourited those. If the Tablo
    rejects a batch, those channels show without their local details rather than the page waiting."""
    local_ota_map: Dict[str, Dict[str, Any]] = {}
    try:
        resp = await tablo_manager.request_local("GET", "/guide/channels?lh")
        if resp.status_code != 200:
            return local_ota_map

        for p, c_data in (await tablo_manager.batch_get(resp.json(), lh=True)).items():
            # Keep the device path (e.g. /guide/channels/17182): tuners report busy channels by path
            c_info = {**c_data.get("channel", {}), "_path": p}
            ident = c_info.get("channel_identifier") or str(c_data.get("object_id"))
            local_ota_map[ident] = c_info
    except Exception as e:
        print(f"[LiveTV] Notice fetching local channels: {e}")
    return local_ota_map


# Favourite channels as Tablo's apps keep them: in the Tablo account, per profile
# (profiles[].preferences.favorite_channels, channel identifiers), not on the Tablo, whose own
# channel "favourite" flag the apps no longer set. TabloView signs in as the account's first
# profile (tablo-api), so that profile's. Kept a few minutes so one added in the app soon shows.
FAVOURITES_SECONDS = 300
_favourites: Dict[str, Any] = {"at": 0.0, "ids": set()}


async def fetch_favourites(client: TabloClient) -> set:
    if time.time() - _favourites["at"] < FAVOURITES_SECONDS or _cloud["offline"]:
        return _favourites["ids"]

    def read() -> set:
        from tablo_api.client import _CLOUD_HOST, _CLOUD_USER_AGENT
        resp = client._session.get(f"{_CLOUD_HOST}/api/v2/account/", timeout=15, headers={
            "Authorization": f"Bearer {client.device.account_token}", "Accept": "*/*", "User-Agent": _CLOUD_USER_AGENT})
        resp.raise_for_status()
        profiles = resp.json().get("profiles") or []
        return set(((profiles[0].get("preferences") or {}).get("favorite_channels") or []) if profiles else [])

    try:
        _favourites.update(at=time.time(), ids=await asyncio.to_thread(read))
    except Exception as e:
        print(f"[LiveTV] Couldn't read favourite channels: {e}")
        _favourites["at"] = time.time() - FAVOURITES_SECONDS + 60  # try again in a minute
    return _favourites["ids"]


_cloud_channels: Dict[Any, Any] = {}
CLOUD_CHANNELS_SECONDS = 900  # the lineup rarely changes; Live TV asks on every guide page
CLOUD_CHANNELS_RETRY = 60     # after a failed ask, the kept lineup is used this long before asking again


def _lineup_file():
    from .. import tablos
    return tablos.data_dir() / "channel-lineup.json"  # (each Tablo's own)


def _saved_lineup(sid: str, include_ott: bool) -> list:
    """The lineup kept on disk from the last time the cloud answered."""
    try:
        saved = json.loads(_lineup_file().read_text(encoding="utf-8")).get(sid) or {}
        rows = saved.get("all" if include_ott else "ota") or saved.get("all") or []
        return [TabloChannel(**r) for r in rows if include_ott or r.get("kind") != "ott"]
    except Exception:
        return []


def _save_lineup(sid: str, include_ott: bool, channels: list):
    try:
        path = _lineup_file()
        try:
            saved = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            saved = {}
        rows = [c.model_dump(exclude={"display_name"}) for c in channels]
        if (saved.get(sid) or {}).get("all" if include_ott else "ota") == rows:
            return
        saved.setdefault(sid, {})["all" if include_ott else "ota"] = rows
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(saved), encoding="utf-8")
        tmp.replace(path)
    except Exception as e:
        print(f"[LiveTV] Couldn't keep the channel lineup: {e}")


async def fetch_cloud_channels(client: TabloClient, include_ott: bool) -> list:
    """The cloud channel lineup (OTA + FAST), kept for CLOUD_CHANNELS_SECONDS. TabloClient is
    synchronous, so it runs in a thread. Without internet (a forum user's hotspot dropped) the cloud
    can't answer and Live TV and the Guide had no channels at all, though the Tablo has the antenna
    ones' listings: the last lineup is used instead, from memory or, after a restart, from disk."""
    key = (client.device.sid, include_ott)
    cached = _cloud_channels.get(key)
    if cached and time.time() - cached[0] < CLOUD_CHANNELS_SECONDS:
        return cached[1]
    if _cloud["offline"]:
        kept = cached[1] if cached else await asyncio.to_thread(_saved_lineup, client.device.sid, include_ott)
        if kept:
            return kept
    try:
        channels = await asyncio.to_thread(client.channels, include_ott=include_ott)
        tablo_manager.note_auth("cloud", ok=True)
        if channels:
            _cloud_channels[key] = (time.time(), channels)
            await asyncio.to_thread(_save_lineup, client.device.sid, include_ott, channels)
            return channels
        error = "an empty lineup"
    except Exception as e:
        if re.search(r"\b40[13]\b", str(e)):
            tablo_manager.note_auth("cloud", ok=False)
        error = e
    kept = cached[1] if cached else await asyncio.to_thread(_saved_lineup, client.device.sid, include_ott)
    print(f"[LiveTV] Error fetching cloud channels ({error}); using the last lineup ({len(kept)} channels)")
    if kept:
        _cloud_channels[key] = (time.time() - CLOUD_CHANNELS_SECONDS + CLOUD_CHANNELS_RETRY, kept)
    return kept


# /server/tuners asked by several at once (Home: the header's tuner list and the guide's Recording
# badges) is asked of the Tablo once, and the answer shared: fewer requests for a Tablo that stops
# answering after bursts. Only while one is on its way: a new ask always gets the Tablo's state now
_tuners_asking: Optional["asyncio.Future"] = None


async def read_tuners() -> httpx.Response:
    global _tuners_asking
    if _tuners_asking is None or _tuners_asking.done():
        _tuners_asking = asyncio.ensure_future(tablo_manager.request_local("GET", "/server/tuners"))
    return await asyncio.shield(_tuners_asking)


async def recording_channel_identifiers(local_ota_map: Dict[str, Dict[str, Any]]) -> set:
    """Channel identifiers the Tablo is recording from right now (read live from its tuners)."""
    try:
        resp = await read_tuners()
        if resp.status_code != 200:
            return set()
        recording = [t for t in resp.json() if t.get("in_use") and t.get("recording")]
    except Exception as e:
        print(f"[LiveTV] Couldn't read tuners for recording badges: {e}")
        return set()
    # Tuners name the channel's ID (streaming slots too); older answers only had the channel's path
    busy_paths = {t.get("channel") for t in recording if t.get("channel")}
    return ({t["channel_identifier"] for t in recording if t.get("channel_identifier")}
            | {ident for ident, info in local_ota_map.items() if info.get("_path") in busy_paths})


def mark_recording_now(airings: List[Dict[str, Any]], now_utc: datetime):
    """Flag the airing on air right now on a channel that a tuner is recording."""
    for a in airings:
        try:
            start = datetime.fromisoformat(str(a["air_datetime"]).replace("Z", "+00:00"))
            if start <= now_utc < start + timedelta(seconds=a.get("duration") or 0):
                a["recording_now"] = True
        except (KeyError, ValueError, TypeError):
            continue


_NEWS_GENRES = {"news", "newsmagazine", "weather", "public affairs", "politics"}
_SPORTS_GENRES = {"sports", "sports event", "sports talk", "sports non-event", "football", "basketball",
                  "baseball", "hockey", "soccer", "golf", "auto racing", "boxing", "wrestling", "tennis"}


def channel_categories(c: Dict[str, Any]) -> List[str]:
    """Live TV categories from what a channel airs in the window (genre share by airtime), so they
    work in any market. A channel is News/Sports when at least 40% of its airtime is that genre;
    channels that aren't mostly news or sports count as Entertainment."""
    totals = {"news": 0.0, "sports": 0.0}
    total = 0.0
    for a in c.get("airings") or []:
        dur = float(a.get("duration") or 0)
        genres = {str(g).lower() for g in (a.get("genres") or [])}
        if (a.get("category") or "").lower() == "sports":
            genres.add("sports")
        total += dur
        if genres & _NEWS_GENRES:
            totals["news"] += dur
        if genres & _SPORTS_GENRES:
            totals["sports"] += dur
    name = (c.get("name") or "").lower()
    cats = [k for k, v in totals.items() if total and v / total >= 0.4]
    # Channel names are a reliable hint for single-topic streaming channels
    if "news" not in cats and any(w in name for w in ("news", "weather")):
        cats.append("news")
    if "sports" not in cats and "sport" in name:
        cats.append("sports")
    if not cats:
        cats.append("entertainment")
    return cats


_LOGO_ORDER = {
    # "originalLarge" is the station's own colors (NBC's peacock, Univision's U); some are white anyway
    "color": ("originalLarge", "lightLarge", "darkLarge"),
    "white": ("lightLarge", "originalLarge", "darkLarge"),  # "darkLarge" is the black version
}
_logo_style_cache: Dict[str, Any] = {"at": 0.0, "style": "color"}


def logo_style() -> str:
    """Settings > Playback > Channel logos, read at most every few seconds (it's asked once per channel)."""
    if time.time() - _logo_style_cache["at"] > 5:
        _logo_style_cache.update(at=time.time(), style=load_settings().get("logo_style") or "color")
    return _logo_style_cache["style"]


def pick_logo(logos: List[Dict[str, Any]], style: Optional[str] = None) -> Optional[str]:
    """The channel logo in the chosen style: the station's colors (default) or all white."""
    by_kind = {lg.get("kind"): lg.get("url") for lg in logos or [] if lg.get("url")}
    for kind in _LOGO_ORDER.get(style or logo_style(), _LOGO_ORDER["color"]):
        if by_kind.get(kind):
            return by_kind[kind]
    return None


def base_channel_dict(ch, cloud_ch_info: Dict[str, Any], local_ota_map: Dict[str, Any],
                      favourites: Optional[set] = None) -> Dict[str, Any]:
    """Common channel fields shared by /channels and /epg, with logo and resolution resolved."""
    c_cloud = cloud_ch_info.get(ch.identifier, {})
    clean_name = c_cloud.get("name") or (f"{ch.major}.{ch.minor} {ch.call_sign}" if ch.major > 0 else ch.call_sign)

    c_dict: Dict[str, Any] = {
        "channel_id": ch.identifier,
        "identifier": ch.identifier,
        "call_sign": ch.call_sign,
        "major": ch.major,
        "minor": ch.minor,
        "network": ch.network or "",
        "kind": "ota" if ch.kind == "ota" else "fast",
        "name": clean_name,
        "logo_url": None,
        "resolution": "HD",
        "favorite": ch.identifier in (favourites or ()),
    }

    # Local OTA enriched info (logos, resolution, favorites set in Tablo's apps)
    if ch.identifier in local_ota_map:
        loc = local_ota_map[ch.identifier]
        c_dict["favorite"] = c_dict["favorite"] or bool(loc.get("favourite"))  # older apps set it here
        c_dict["resolution"] = loc.get("resolution", "HD").upper().replace("HD_", "") + "p" if loc.get("resolution") else "HD"
        c_dict["logo_url"] = pick_logo(loc.get("logos", []))

    # Cloud logos (for FAST channels)
    if not c_dict["logo_url"]:
        c_dict["logo_url"] = pick_logo(c_cloud.get("logos", []))

    return c_dict


class TuneRequest(BaseModel):
    channel_id: str
    transcode: bool = True
    kind: Optional[str] = None  # 'ota' or 'fast', from the channel list
    captions: bool = False  # the player has captions on (see TranscodeManager._video_plan)
    # The TV app playing antenna channels with the box's own decoders (its "Play on this box"):
    # the Tablo's stream passed through untouched, no FFmpeg (at home only; away, it's converted)
    direct: bool = False


class StopRequest(BaseModel):
    session_id: str
    viewer: Optional[str] = Field(default=None, max_length=40)  # (live TV: this page's share of it)


_model_tuner_count: Dict[str, int] = {}


_ota_map_cache: Dict[str, Any] = {"sid": None, "at": 0.0, "map": {}}
OTA_MAP_SECONDS = 3600  # the channel list rarely changes (a channel scan); the tuner list is polled often


def forget_channels() -> None:
    """Read the channel lineup, the Tablo's channel list, favourites and the streaming listings
    again on the next ask: after a channel scan (Refresh guide) they'd otherwise wait up to an hour."""
    _cloud_grid_days.clear()
    _cloud_channels.clear()
    _favourites.update(at=0.0, ids=set())
    _ota_map_cache.update(sid=None, at=0.0, map={})


@tablos.on_switch
def _forget_other_tablo() -> None:
    """Another Tablo was switched to: its channels, favourites and listings, not this one's."""
    forget_channels()
    _cloud.update(offline=False, checked=0.0)


async def ota_map_cached() -> Dict[str, Dict[str, Any]]:
    """fetch_local_ota_map, kept for an hour: the header's tuner list asks every half minute."""
    sid = tablo_manager.device.sid
    if _ota_map_cache["sid"] != sid or time.time() - _ota_map_cache["at"] > OTA_MAP_SECONDS or not _ota_map_cache["map"]:
        found = await fetch_local_ota_map()
        if found:
            _ota_map_cache.update(sid=sid, at=time.time(), map=found)
    return _ota_map_cache["map"]


async def add_channel_details(airings: List[Dict[str, Any]]) -> None:
    """Add each airing's channel number (e.g. 13.1) and logo, from the Tablo's channel list
    (cached for an hour). Left out when the list can't be read."""
    if not tablo_manager.is_authenticated:
        return
    try:
        channels = await ota_map_cached()
    except Exception:
        return
    for a in airings:
        info = channels.get(a.get("channel_identifier") or "")
        if not info:
            continue
        if info.get("major"):
            a["channel_number"] = f"{info['major']}.{info.get('minor') or 0}"
        a["channel_logo"] = pick_logo(info.get("logos", []))


RECENTLY_CLOSED_SECONDS = 300


def tuner_slots(ota: List[Dict[str, Any]], channels: Dict[str, Dict[str, Any]], ours: set,
                closed: Optional[set] = None) -> List[Dict[str, Any]]:
    """One entry per antenna tuner: 'recording', 'watching', 'releasing' (live TV closed recently;
    the Tablo frees it on its own) or 'free', with the channel and what's on it."""
    by_path = {info.get("_path"): ident for ident, info in channels.items()}
    slots = []
    for n, t in enumerate(ota, start=1):
        path = t.get("channel")
        state = ("free" if not t.get("in_use") else "recording" if t.get("recording")
                 else "watching" if path else "releasing")
        slot: Dict[str, Any] = {"tuner": n, "state": state}
        # Tuners name their channel's ID too; older answers only had the channel's path
        ident = t.get("channel_identifier") or by_path.get(path)
        info = channels.get(ident or "")
        if state in ("recording", "watching") and info:
            major, minor = info.get("major"), info.get("minor")
            slot["channel"] = {
                "number": f"{major}.{minor}" if major else "",
                "call_sign": info.get("call_sign") or "",
                "network": info.get("network") or "",
            }
            slot["on_now"] = airing_on_now(ident)
            slot["tabloview"] = state == "watching" and ident in ours
            # Stopped in TabloView moments ago; the Tablo lets go of the channel shortly
            slot["closing"] = state == "watching" and ident not in ours and ident in (closed or set())
        slots.append(slot)
    return slots


async def model_tuner_count() -> Optional[int]:
    """Antenna tuners per the device model (e.g. 4 for a QUAD), cached per device.
    /server/tuners lists twice that on a 4G QUAD: the first N slots are the antenna (OTA) tuners,
    the rest are virtual slots used by streaming (FAST) channels (verified by tuning one of each)."""
    sid = tablo_manager.device.sid
    if sid not in _model_tuner_count:
        try:
            resp = await tablo_manager.request_local("GET", "/server/info")
            count = (resp.json().get("model") or {}).get("tuners") if resp.status_code == 200 else None
            if isinstance(count, int) and count > 0:
                _model_tuner_count[sid] = count
        except Exception as e:
            print(f"[LiveTV] Could not read model tuner count: {e}")
    return _model_tuner_count.get(sid)


@router.get("/tuners")
async def get_tuner_status():
    """Check hardware tuner occupancy on the Tablo DVR."""
    if not tablo_manager.is_authenticated:
        return {"tuners": [], "total": 0, "in_use": 0}

    try:
        resp = await read_tuners()
        if resp.status_code == 200:
            tuners = resp.json()
            total = await model_tuner_count() or len(tuners)
            ota = tuners[:total]
            in_use = sum(1 for t in ota if t.get("in_use"))
            # A closed live stream leaves its tuner marked in use for minutes with no channel or
            # recording on it ("Releasing"). It's idle: the Tablo gives it to the next tune at once
            # (freetolio's tests on a QUAD, issue #6), so it counts as available
            held = sum(1 for t in ota if t.get("in_use") and not t.get("channel") and not t.get("recording"))
            recording = sum(1 for t in ota if t.get("in_use") and t.get("recording"))
            streams_in_use = sum(1 for t in tuners[total:] if t.get("in_use"))
            ours = {s.channel_id for s in transcode_manager.sessions.values() if s.channel_id and not s.stopped}
            closed = {c for c, at in transcode_manager.recently_closed.items() if time.time() - at < RECENTLY_CLOSED_SECONDS}
            slots = tuner_slots(ota, await ota_map_cached() if in_use else {}, ours, closed)
            # Closed in TabloView moments ago, the channel not yet cleared on the Tablo: idle too
            closing = sum(1 for s in slots if s.get("closing"))
            busy = max(in_use - held - closing, 0)  # watching or recording
            return {
                "tuners": tuners,
                "slots": slots,
                "total": total,
                "in_use": in_use,
                "busy": busy,
                "held": held,
                "recording": recording,
                "watching": max(busy - recording, 0),
                "available": total - busy,
                "streams_in_use": streams_in_use,
                "streams_total": max(len(tuners) - total, 0),
            }
    except Exception as e:
        print(f"[LiveTV] Error reading tuners: {e}")

    return {"tuners": [], "total": 0, "in_use": 0, "available": 0, "streams_in_use": 0, "streams_total": 0,
            "unreachable": tablo_manager.tablo_unreachable}


@router.get("/channels")
async def get_live_channels(kind: str = Query("all", description="all, ota, fast")):
    """Return live channels enriched with network logos and currently airing program."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device not connected")

    dev = tablo_manager.device
    client = TabloClient(dev)
    offline = await cloud_offline()

    # 1. Fetch live channels from cloud and local device
    channels_result: List[Dict[str, Any]] = []

    # Map for matching call signs with current guide airings
    guide_now = get_live_airings_for_channels()

    # Pre-fetch cloud grid for FAST logos and current airings
    now_utc = datetime.now(timezone.utc)
    cloud_cache = await get_cloud_grid(now_utc, now_utc + timedelta(hours=1))
    cloud_grid_by_id = cloud_cache.get("grid_by_identifier", {})
    cloud_ch_info = cloud_cache.get("channel_info_by_identifier", {})

    # Fetch local OTA channel details and the full cloud lineup (OTA + FAST) concurrently
    include_ott = kind in ("all", "fast")
    # The Tablo's channel list only changes with a channel scan: kept for an hour (ota_map_cached)
    local_ota_map, raw_channels, favourites = await asyncio.gather(
        ota_map_cached(),
        fetch_cloud_channels(client, include_ott),
        fetch_favourites(client),
    )

    for ch in raw_channels:
        if kind == "ota" and ch.kind != "ota":
            continue
        if kind == "fast" and ch.kind != "ott":
            continue

        c_dict = base_channel_dict(ch, cloud_ch_info, local_ota_map, favourites)
        c_dict["now_playing"] = None
        c_dict["next_up"] = None

        # Match "now playing" and "next up" from guide airings
        call_sign_clean = ch.call_sign.upper().replace("-HD", "").replace("DT1", "").strip()
        matched_guide = guide_now.get(ch.call_sign) or guide_now.get(call_sign_clean)

        if matched_guide:
            c_dict["now_playing"] = matched_guide.get("now")
            c_dict["next_up"] = matched_guide.get("next")
        elif ch.identifier in cloud_grid_by_id:
            # Match current & next from cloud airings
            c_airings = cloud_grid_by_id[ch.identifier]
            for idx, a in enumerate(c_airings):
                try:
                    a_start = datetime.fromisoformat(a["datetime"].replace("Z", "+00:00"))
                    a_end = a_start + timedelta(seconds=a["duration"])
                    if a_start <= now_utc < a_end:
                        elapsed = (now_utc - a_start).total_seconds()
                        dur = max(a["duration"], 60)
                        pct = min(max(int((elapsed / dur) * 100), 0), 100)
                        show_title = (a.get("show") or {}).get("title") or a.get("title") or c_dict["name"]
                        ep_title = a.get("title") if (a.get("show") and a.get("show", {}).get("title") != a.get("title")) else ""
                        c_dict["now_playing"] = {
                            "title": show_title,
                            "show_title": show_title,
                            "episode_title": ep_title,
                            "air_date_time": a.get("datetime"),
                            "air_datetime": a.get("datetime"),
                            "duration": a.get("duration"),
                            "progress_pct": pct,
                        }
                        if idx + 1 < len(c_airings):
                            next_a = c_airings[idx + 1]
                            next_show = (next_a.get("show") or {}).get("title") or next_a.get("title") or c_dict["name"]
                            c_dict["next_up"] = {
                                "title": next_show,
                                "show_title": next_show,
                                "episode_title": next_a.get("title") if (next_a.get("show") and next_a.get("show", {}).get("title") != next_a.get("title")) else "",
                                "air_date_time": next_a.get("datetime"),
                                "air_datetime": next_a.get("datetime"),
                                "duration": next_a.get("duration")
                            }
                        break
                except Exception:
                    pass

        channels_result.append(c_dict)

    # Sort OTA channels by channel number, FAST channels alphabetically
    def sort_key(c):
        if c["kind"] == "ota":
            return (0, c["major"], c["minor"])
        return (1, 0, c["call_sign"])

    channels_result.sort(key=sort_key)

    return {
        "count": len(channels_result),
        "channels": channels_result,
        "offline": offline,
    }


@router.get("/extra")
async def extra_status():
    """Settings → Live TV: how the playlist and guide read (reads the playlist if it's due)."""
    from .. import extra_channels
    chans = await extra_channels.channels()
    extra_channels.guide_for(chans)
    return extra_channels.status()


@router.get("/extra/rows")
async def extra_rows(hours: int = Query(6, ge=1, le=24), start_iso: Optional[str] = Query(None),
                     q: str = Query("", max_length=200), offset: int = Query(0, ge=0),
                     limit: int = Query(200, ge=1, le=500), with_hidden: bool = False,
                     group: Optional[str] = Query(None, max_length=300)):
    """Live TV's More tab for a playlist too big to send whole: a page of its channels as guide rows."""
    from .. import extra_channels
    epg = get_epg_schedule(hours=hours, start_iso=start_iso)
    ws = datetime.fromisoformat(epg["window_start"].replace("Z", "+00:00"))
    we = datetime.fromisoformat(epg["window_end"].replace("Z", "+00:00"))
    res = await extra_channels.page(ws, we, epg["window_start"], hours, q=q, offset=offset, limit=limit, with_hidden=with_hidden, group=group)
    for row in res["rows"]:
        row["categories"] = channel_categories(row)
    return res


class ExtraMark(BaseModel):
    key: str = Field(max_length=300)
    favorite: Optional[bool] = None
    hidden: Optional[bool] = None


class ExtraGroup(BaseModel):
    group: str = Field(max_length=300)
    hidden: bool


@router.post("/extra/group")
async def extra_group(req: ExtraGroup):
    """Hide one of the playlist's groups, or show it again (Live TV's More tab)."""
    from .. import extra_channels
    return extra_channels.hide_group(req.group, req.hidden)


class ExtraGroupOrder(BaseModel):
    order: List[str] = Field(max_length=20000)


@router.post("/extra/group_order")
async def extra_group_order(req: ExtraGroupOrder):
    """Arrange the playlist's groups (Live TV → More → Arrange groups)."""
    from .. import extra_channels
    if any(len(g) > 300 for g in req.order):
        raise HTTPException(status_code=400, detail="A group name is too long")
    return {"order": extra_channels.set_group_order(req.order)}


class ExtraPlaylistAction(BaseModel):
    action: Literal["use", "add", "rename", "remove"]
    id: str = Field(default="", max_length=40)
    name: str = Field(default="", max_length=100)
    playlist_url: str = Field(default="", max_length=2000)
    guide_url: str = Field(default="", max_length=2000)


@router.get("/extra/playlists")
async def extra_playlists():
    """Settings → Live TV and Live TV → More: the saved playlists, and the one in use."""
    from .. import extra_channels
    return extra_channels.playlists()


@router.post("/extra/playlists")
async def extra_playlist_action(req: ExtraPlaylistAction, request: Request):
    """Switch to a saved playlist (from any device: it was set up on this PC), or add, rename or
    remove one (this PC only, as for the playlist address: TabloView fetches them itself)."""
    import re
    from .. import extra_channels
    from .. import lanauth
    if req.action != "use" and not lanauth.from_this_pc(request):
        raise HTTPException(status_code=403, detail="This can only be changed on the PC running TabloView.")
    try:
        if req.action == "use":
            return extra_channels.use_playlist(req.id)
        if req.action == "rename":
            return extra_channels.rename_playlist(req.id, req.name)
        if req.action == "remove":
            return extra_channels.remove_playlist(req.id)
    except KeyError:
        raise HTTPException(status_code=404, detail="That playlist isn't saved")
    url, guide = req.playlist_url.strip(), req.guide_url.strip()
    for u in (url, guide):
        if u and not re.match(r"https?://", u, re.I):
            raise HTTPException(status_code=400, detail="That isn't a web address (it should start with http:// or https://).")
    if not url:
        raise HTTPException(status_code=400, detail="Enter the playlist's address")
    return extra_channels.add_playlist(req.name, url, guide)


@router.post("/extra/mark")
async def extra_mark(req: ExtraMark):
    """Favorite or hide one of the playlist's channels (Live TV's More tab)."""
    from .. import extra_channels
    return extra_channels.mark(req.key, favorite=req.favorite, hidden=req.hidden)


class FromHereRequest(BaseModel):
    session_id: str = Field(max_length=64)
    behind: float = Field(ge=0, le=60 * 60)  # seconds behind live where the player is
    show_title: str = Field(max_length=300)
    title: str = Field(default="", max_length=300)
    episode_title: str = Field(default="", max_length=300)
    air_datetime: str = Field(max_length=40)
    duration: int = Field(default=0, ge=0, le=24 * 3600)
    channel: str = Field(default="", max_length=100)


@router.post("/record_from_here")
async def record_from_here(req: FromHereRequest):
    """After Record on live TV rewound: keep the buffer from where the player is, to join to the
    Tablo's recording once it has finished (app/record_from_here.py)."""
    from .. import record_from_here as rfh
    try:
        job = await rfh.keep_and_follow(req.session_id, req.behind, req.model_dump())
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"id": job["id"], "seconds": job["seconds"]}


class ReminderRequest(BaseModel):
    channel_key: str = Field(max_length=300)
    channel_id: str = Field(max_length=100)
    channel_name: str = Field(max_length=200)
    title: str = Field(max_length=300)
    episode_title: Optional[str] = Field(default=None, max_length=300)
    start: str = Field(max_length=40)
    duration: int = Field(ge=0, le=86400)


class ReminderRemove(BaseModel):
    id: str = Field(max_length=400)


@router.get("/reminders")
async def get_reminders():
    """Remind me (More channels): every reminder, and those whose show has just started."""
    from .. import extra_channels, reminders
    # The channel as the playlist has it now (its address, and so its id, may have changed since)
    now_ids = {extra_channels.key(c): c["id"] for c in await extra_channels.channels()}
    fix = lambda rs: [{**r, "channel_id": now_ids.get(r["channel_key"], r["channel_id"])} for r in rs]
    return {"reminders": fix(reminders.listing()), "due": fix(reminders.due())}


@router.post("/reminders")
async def add_reminder(req: ReminderRequest):
    from .. import reminders
    try:
        start = datetime.fromisoformat(req.start.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(status_code=400, detail="That isn't a time.")
    if start + timedelta(seconds=req.duration) <= datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="That show has ended.")
    try:
        return reminders.add(req.model_dump())
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/reminders/remove")
async def remove_reminder(req: ReminderRemove):
    from .. import reminders
    reminders.remove(req.id)
    return {"success": True}


@router.get("/tune_check")
async def tune_check():
    """Before tuning an antenna channel: would it leave too few tuners for recordings starting soon?"""
    status = await get_tuner_status()
    total = status.get("total", 0)
    return live_tv_check(get_upcoming_recordings(within_hours=2), total,
                         status.get("busy", total - status.get("available", total)), status.get("recording"))


@router.get("/epg")
async def get_live_epg(
    request: Request,
    hours: int = Query(6, ge=1, le=24),
    start_iso: Optional[str] = Query(None),
    kind: str = Query("all", description="all, ota, fast"),
):
    """Return live EPG grid schedule with channels and timeline airings."""
    return await json_response(await live_epg(hours, start_iso, kind), request)


async def live_epg(hours: int = 6, start_iso: Optional[str] = None, kind: str = "all") -> Dict[str, Any]:
    """The guide's channels and their airings for the window (Live TV, the Guide, the tuner for Plex)."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device not connected")

    dev = tablo_manager.device
    client = TabloClient(dev)
    offline = await cloud_offline()

    # 1. Fetch OTA airings in window from local SQLite
    epg_data = get_epg_schedule(hours=hours, start_iso=start_iso)
    by_channel = epg_data["airings_by_channel"]
    by_identifier = epg_data.get("airings_by_identifier", {})

    window_start_dt = datetime.fromisoformat(epg_data["window_start"].replace("Z", "+00:00"))
    window_end_dt = datetime.fromisoformat(epg_data["window_end"].replace("Z", "+00:00"))

    # 2. The streaming channels' listings for the window, from Tablo's cloud guide
    cloud_cache = await get_cloud_grid(window_start_dt, window_end_dt)
    cloud_grid_by_id = cloud_cache.get("grid_by_identifier", {})
    cloud_ch_info = cloud_cache.get("channel_info_by_identifier", {})

    # 3 & 4. Local OTA channel details and cloud channel lineup, fetched concurrently
    include_ott = kind in ("all", "fast")
    # The Tablo's channel list only changes with a channel scan: kept for an hour (ota_map_cached)
    # (and the tuners, for the Recording badges, asked at the same time rather than after)
    ota_task = asyncio.ensure_future(ota_map_cached())

    async def recording() -> set:
        return await recording_channel_identifiers(await ota_task)

    local_ota_map, raw_channels, favourites, recording_now = await asyncio.gather(
        ota_task,
        fetch_cloud_channels(client, include_ott),
        fetch_favourites(client),
        recording(),
    )
    from ..streaming import scheduled_airing_ids
    scheduled_streaming = await scheduled_airing_ids() if include_ott else set()
    now_utc = datetime.now(timezone.utc)

    channel_rows: List[Dict[str, Any]] = []
    for ch in raw_channels:
        if kind == "ota" and ch.kind != "ota":
            continue
        if kind == "fast" and ch.kind != "ott":
            continue

        c_dict = base_channel_dict(ch, cloud_ch_info, local_ota_map, favourites)
        c_dict["airings"] = []
        if ch.kind != "ota":  # streaming: the Tablo may record it (Live TV's Record button)
            c_dict["can_record"] = bool(((cloud_ch_info.get(ch.identifier) or {}).get("ott") or {}).get("canRecord"))

        # Match airings by the channel's stable identifier; fall back to call-sign variants for
        # guide data synced before identifiers were stored
        clean_cs = ch.call_sign.upper().replace("-HD", "").replace("DT1", "").strip()
        matched_airings = (by_identifier.get(ch.identifier) or by_channel.get(ch.call_sign)
                           or by_channel.get(clean_cs) or by_channel.get(f"{clean_cs}-1"))

        if matched_airings:
            c_dict["airings"] = matched_airings
            if ch.identifier in recording_now:
                c_dict["recording_now"] = True
                mark_recording_now(matched_airings, now_utc)
        elif ch.identifier in cloud_grid_by_id:
            # Extract FAST channel airings from cloud grid that overlap the window
            cloud_airings: List[Dict[str, Any]] = []
            for a in cloud_grid_by_id[ch.identifier]:
                try:
                    a_start = datetime.fromisoformat(a["datetime"].replace("Z", "+00:00"))
                    a_end = a_start + timedelta(seconds=a["duration"])
                    if a_end > window_start_dt and a_start < window_end_dt:
                        show_title = (a.get("show") or {}).get("title") or a.get("title") or c_dict["name"]
                        ep_title = a.get("title") if (a.get("show") and a.get("show", {}).get("title") != a.get("title")) else ""
                        ep_info = a.get("episode") or {}
                        season_num = (ep_info.get("season") or {}).get("number") if isinstance(ep_info.get("season"), dict) else ep_info.get("season")
                        ep_num = ep_info.get("episodeNumber")

                        poster_url = None
                        for img in a.get("images", []):
                            if img.get("kind") in ("poster", "coverLarge", "coverSmall"):
                                poster_url = img.get("url")
                                break

                        cloud_airings.append({
                            "path": f"/cloud/airing/{a.get('identifier')}",
                            "airing_id": a.get("identifier"),
                            "schedule_state": "scheduled" if a.get("identifier") in scheduled_streaming else "none",
                            "series_path": None,
                            "title": show_title,
                            "show_title": show_title,
                            "episode_title": ep_title,
                            "description": a.get("description", ""),
                            "season_number": season_num,
                            "episode_number": ep_num,
                            "air_datetime": a.get("datetime"),
                            "duration": a.get("duration", 1800),
                            "is_new": "new" in (a.get("qualifierTags") or []),
                            "is_primetime": False,
                            "is_premiere": "premiere" in (a.get("qualifierTags") or []),
                            "qualifiers": a.get("qualifierTags", []),
                            "genres": a.get("genres") or [],
                            "category": (a.get("show") or {}).get("category") or "",
                            "cover_url": poster_url
                        })
                except Exception:
                    pass

            if cloud_airings:
                c_dict["airings"] = cloud_airings
                if ch.identifier in recording_now:
                    c_dict["recording_now"] = True
                    mark_recording_now(cloud_airings, now_utc)
            else:
                c_dict["airings"] = [
                    {
                        "path": f"/channel/{ch.identifier}/live",
                        "series_path": None,
                        "title": c_dict["name"],
                        "show_title": c_dict["name"],
                        "episode_title": "Live 24/7 Broadcast",
                        "season_number": None,
                        "episode_number": None,
                        "air_datetime": epg_data["window_start"],
                        "duration": hours * 3600,
                        "is_new": False,
                        "is_primetime": False,
                        "is_premiere": False,
                        "qualifiers": []
                    }
                ]
        else:
            c_dict["airings"] = [
                {
                    "path": f"/channel/{ch.identifier}/live",
                    "series_path": None,
                    "title": c_dict["name"],
                    "show_title": c_dict["name"],
                    "episode_title": "Live 24/7 Broadcast",
                    "season_number": None,
                    "episode_number": None,
                    "air_datetime": epg_data["window_start"],
                    "duration": hours * 3600,
                    "is_new": False,
                    "is_primetime": False,
                    "is_premiere": False,
                    "qualifiers": []
                }
            ]

        c_dict["categories"] = channel_categories(c_dict)
        channel_rows.append(c_dict)

    def sort_key(c):
        if c["kind"] == "ota":
            return (0, c["major"], c["minor"])
        return (1, 0, c["call_sign"])

    channel_rows.sort(key=sort_key)
    extra_left_out = 0
    if kind in ("all", "extra"):
        # Channels from the user's own playlist (Settings → Live TV), after the Tablo's, in its order
        from .. import extra_channels
        extra_rows, extra_left_out = await extra_channels.epg_rows(window_start_dt, window_end_dt, epg_data["window_start"], hours)
        for row in extra_rows:
            row["categories"] = channel_categories(row)  # News, Sports... from their guide, as for the Tablo's
        channel_rows += extra_rows

    return {
        "window_start": epg_data["window_start"],
        "window_end": epg_data["window_end"],
        "hours": epg_data["hours"],
        "slots": epg_data["slots"],
        "count": len(channel_rows),
        "channels": channel_rows,
        # A big playlist: only its favorites are above; the More tab asks /extra/rows for the rest
        "extra_left_out": extra_left_out,
        # No internet: the channel list is the kept one, and streaming channels can't be tuned
        "offline": offline,
    }


@router.post("/tune")
async def tune_live_channel(req: TuneRequest, request: Request):
    """Tune a live OTA or FAST channel on the Tablo DVR and return streaming URL."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device not connected")

    dev = tablo_manager.device
    client = TabloClient(dev)

    channel_id = req.channel_id
    from .. import extra_channels
    if extra_channels.is_extra(channel_id):
        return await _tune_extra(req, request)
    if req.kind == "fast" and await cloud_offline():
        raise HTTPException(status_code=503, detail=NO_INTERNET_MESSAGE)
    # Changing channels: let the Tablo hear that the old one ended before asking for a tuner,
    # otherwise a 2-tuner Tablo can briefly count both and refuse the new one
    await transcode_manager.wait_for_ended_sessions()
    away = away_from_home(lanauth.client_address(request))
    direct = req.direct and req.kind != "fast" and not away
    if req.transcode and not direct:
        shared = transcode_manager.find_live_session(channel_id, away=away, captions=req.captions)
        if shared:
            viewer = transcode_manager.add_viewer(shared)
            print(f"[LiveTV] Sharing active session {shared.session_id[:8]} for {channel_id} ({len(shared.viewers)} viewers)")
            return {
                "session_id": shared.session_id,
                "stream_url": f"/api/transcoded/{shared.session_id}/playlist.m3u8",
                "channel_id": channel_id,
                "captions": shared.captions,
                "shared": True,
                "viewer": viewer,
                "token": shared.tablo_token,
            }
    try:
        # Tune via TabloClient (synchronous, so keep it off the event loop)
        stream = await asyncio.to_thread(client.watch, channel_id)
        if not stream or not stream.playlist_url:
            raise ValueError("No playlist URL returned by Tablo")

        if direct:
            # Through TabloView's pass-through (as for VLC): the Tablo's own HLS, MPEG-2 and AC-3 as
            # broadcast. A session all the same, so the page's stop frees the tuner at once, its
            # check-ins keep it, and the tuner panel knows it's TabloView's
            sess = transcode_manager.create_session(stream.playlist_url)
            sess.tablo_token = stream.token
            sess.channel_id = channel_id
            sess.encoder = "direct"
            print(f"[LiveTV] {channel_id}: played directly by the TV app (no conversion)")
            return {
                "session_id": sess.session_id,
                "stream_url": f"/api/hls/{sess.session_id}/playlist.m3u8",
                "channel_id": channel_id,
                "captions": False,
                "direct": True,
                "viewer": transcode_manager.add_viewer(sess),
                "token": stream.token,
            }
        if req.transcode:
            # Streaming channels usually arrive as H.264 already: pass the video through untouched
            # (sharper, less CPU). Antenna channels are MPEG-2 and always need converting.
            passthrough = req.kind == "fast" and (await transcode_manager.probe_video_codec(stream.playlist_url)) == "h264"
            sess = transcode_manager.create_session(stream.playlist_url)
            sess.tablo_token = stream.token
            sess.channel_id = channel_id
            stream_url = await transcode_manager.start_browser_transcode(
                sess.session_id, stream.playlist_url, passthrough=passthrough, captions=req.captions,
                away=away)
            if req.kind != "fast":
                transcode_manager.start_reception(sess)  # streaming channels have no antenna signal
            return {
                "session_id": sess.session_id,
                "stream_url": stream_url,
                "channel_id": channel_id,
                "captions": sess.captions,
                "viewer": transcode_manager.add_viewer(sess),
                "token": stream.token,
                "expires": stream.expires,
                "keepalive": stream.keepalive
            }
        else:
            return {
                "session_id": None,
                "stream_url": stream.playlist_url,
                "channel_id": channel_id,
                "token": stream.token
            }
    except Exception as e:
        if re.search(r"\b401\b", str(e)):
            tablo_manager.note_auth("device", ok=False)
        print(f"[LiveTV] Error tuning channel {channel_id}: {e}")
        # TabloClient uses requests; a refused or timed-out connection means the Tablo isn't answering
        if isinstance(e, (httpx.TransportError, requests.ConnectionError, requests.Timeout)):
            if tablo_manager.unreachable_since is None:
                tablo_manager.unreachable_since = time.time()
            raise HTTPException(status_code=503, detail=tablo_manager.UNREACHABLE_MESSAGE)
        if req.kind != "fast" and _no_signal(e):
            raise HTTPException(status_code=502, detail=NO_PICKUP_MESSAGE)
        busy = await all_tuners_busy_message() if req.kind != "fast" else None
        if busy:
            raise HTTPException(status_code=409, detail=busy)
        if req.kind != "fast" and _refused(e):
            raise HTTPException(status_code=502, detail=NO_PICKUP_MESSAGE)
        raise HTTPException(status_code=500, detail=f"Failed to tune live channel: {e}")


async def _tune_extra(req: TuneRequest, request: Request) -> Dict[str, Any]:
    """A channel from the user's playlist: straight from its own address, no Tablo tuner. Already
    H.264 (nearly all are) is passed through; the sound is converted as for every channel."""
    from .. import extra_channels
    c = extra_channels.find(req.channel_id)
    if not c:
        await extra_channels.channels()  # (TabloView restarted since the list was shown)
        c = extra_channels.find(req.channel_id)
    if not c:
        raise HTTPException(status_code=404, detail="That channel is no longer in your playlist.")
    codec = await transcode_manager.probe_video_codec(c["url"])
    if codec is None:
        # Not answering: the playlist may have moved it since it was read (up to an hour ago)
        await extra_channels.channels(force=True)
        moved = extra_channels.find_same(c)
        if moved and moved["url"] != c["url"]:
            print(f"[Extra] {c['name']} has a new address in the playlist; trying that")
            c = moved
            codec = await transcode_manager.probe_video_codec(c["url"])
    if codec is None:
        raise HTTPException(status_code=502, detail=f"{c['name']} isn't answering. The channel may be off the air, or its address in the playlist may have changed.")
    sess = transcode_manager.create_session(c["url"])
    stream_url = await transcode_manager.start_browser_transcode(
        sess.session_id, c["url"], passthrough=codec == "h264", captions=req.captions,
        away=away_from_home(lanauth.client_address(request)))
    print(f"[Extra] Playing {c['name']} ({codec})")
    return {"session_id": sess.session_id, "stream_url": stream_url, "channel_id": req.channel_id,
            "captions": sess.captions, "token": None}


# The Tablo answers 503 to a watch request both when it has no tuner free and when it can't pick up
# the station (69.1 WDTI, 2026-10-20: refused with a tuner free that tuned 6.1 straight after). Once
# all_tuners_busy_message has ruled out the first, it's the second.
NO_PICKUP_MESSAGE = ("The Tablo can't pick up this channel right now: a tuner is free, but it couldn't tune the "
                     "station. The signal may be too weak where your antenna is pointed, or the station may be "
                     "off the air. The Antenna helper can check your other channels.")


def _refused(e: Exception) -> bool:
    resp = getattr(e, "response", None)
    return isinstance(e, requests.HTTPError) and resp is not None and resp.status_code == 503


def _no_signal(e: Exception) -> bool:
    """The Tablo said why it refused: the antenna couldn't lock onto the station (503 with
    "no_signal_lock" in its details), whatever the tuners are doing (issue #6: this was reported as
    all tuners busy)."""
    if not _refused(e):
        return False
    try:
        return "no_signal_lock" in (e.response.text or "")
    except Exception:
        return False


async def all_tuners_busy_message() -> Optional[str]:
    """After a refused tune: if every antenna tuner is busy watching or recording, say so in plain
    words (None otherwise). Idle tuners (closed live TV the Tablo still lists) aren't busy."""
    status = await get_tuner_status()
    total = status.get("total") or 0
    if not total or status.get("available", 1) > 0:
        return None
    recording = min(status.get("recording") or 0, total)
    reasons = []
    if recording:
        reasons.append(f"{recording} recording")
    if total - recording > 0:
        reasons.append(f"{total - recording} watching live TV")
    return f"All {total} antenna tuners are busy: {', '.join(reasons)}. Recordings still play."


@router.get("/vlc/{channel_id}")
async def get_live_vlc_playlist(channel_id: str, request: Request):
    """Generate instant .m3u playlist file to stream live channel natively in VLC."""
    from .. import extra_channels
    if extra_channels.is_extra(channel_id):
        # A channel from the user's playlist: VLC plays its own address
        if not extra_channels.find(channel_id):
            await extra_channels.channels()
        c = extra_channels.find(channel_id)
        if not c:
            raise HTTPException(status_code=404, detail="That channel is no longer in your playlist.")
        name = re.sub(r'[^a-zA-Z0-9_\-]', '_', c["name"])[:60]
        return Response(content=f"#EXTM3U\n#EXTINF:-1,{c['name']}\n{c['url']}\n", media_type="application/x-mpegurl",
                        headers={"Content-Disposition": f'attachment; filename="{name}.m3u"',
                                 "Cache-Control": "no-cache, no-store, must-revalidate"})
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device not connected")

    dev = tablo_manager.device
    client = TabloClient(dev)

    try:
        stream = await asyncio.to_thread(client.watch, channel_id)
        if not stream or not stream.playlist_url:
            raise ValueError("No playlist URL returned")

        sess = transcode_manager.create_session(stream.playlist_url)
        sess.tablo_token = stream.token
        sess.channel_id = channel_id
        base_host = str(request.base_url).rstrip("/")
        stream_link = f"{base_host}/api/hls/{sess.session_id}/playlist.m3u8"
        m3u_content = f"#EXTM3U\n#EXTINF:-1, Tablo Live Channel - {channel_id}\n{stream_link}\n"
        clean_name = re.sub(r'[^a-zA-Z0-9_\-]', '_', channel_id)

        return Response(
            content=m3u_content,
            media_type="application/x-mpegurl",
            headers={
                "Content-Disposition": f'attachment; filename="Tablo_Live_{clean_name}.m3u"',
                "Cache-Control": "no-cache, no-store, must-revalidate"
            }
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error generating VLC live stream: {e}")


class MeasureRequest(BaseModel):
    channel_id: str


@router.post("/measure")
async def measure_channel(req: MeasureRequest):
    """Antenna helper: tune an antenna channel only to measure its picture quality (no video is
    sent to a player). Read it with /reception/{session_id}; stop it with /stop."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device not connected")
    await transcode_manager.wait_for_ended_sessions()
    try:
        stream = await asyncio.to_thread(TabloClient(tablo_manager.device).watch, req.channel_id)
        if not stream or not stream.playlist_url:
            raise ValueError("No playlist URL returned by Tablo")
    except Exception as e:
        print(f"[Antenna] Couldn't tune {req.channel_id}: {e}")
        if isinstance(e, (httpx.TransportError, requests.ConnectionError, requests.Timeout)):
            raise HTTPException(status_code=503, detail=tablo_manager.UNREACHABLE_MESSAGE)
        if _no_signal(e):
            raise HTTPException(status_code=502, detail=NO_PICKUP_MESSAGE)
        busy = await all_tuners_busy_message()
        if busy:
            raise HTTPException(status_code=409, detail=busy)
        if _refused(e):
            raise HTTPException(status_code=502, detail=NO_PICKUP_MESSAGE)
        raise HTTPException(status_code=500, detail=f"Couldn't tune this channel: {e}")
    sess = transcode_manager.create_session(stream.playlist_url)
    sess.tablo_token = stream.token
    sess.channel_id = req.channel_id  # so the tuner list shows it as TabloView's (it said "another app")
    transcode_manager.start_measure(sess, stream.playlist_url)
    return {"session_id": sess.session_id, "channel_id": req.channel_id}


@router.get("/reception/{session_id}")
async def reception_report(session_id: str):
    """Live picture quality for an antenna channel being watched: the badge's score and state, and
    the last 5 minutes for the graph. Read from FFmpeg's log; nothing is asked of the Tablo."""
    sess = transcode_manager.get_session(session_id)
    if not sess or not sess.reception:
        return {"available": False}
    sess.last_used = time.time()  # the antenna helper asks every second: it's still wanted
    return {"available": True, **sess.reception.report()}


class AliveRequest(BaseModel):
    session_ids: List[str] = Field(default_factory=list, max_length=8)
    viewers: List[Optional[str]] = Field(default_factory=list, max_length=8)  # (each stream's viewer id, in order)


@router.post("/alive")
async def streams_alive(req: AliveRequest):
    """The player checks in every minute while it's open (paused too), so its streams aren't closed
    as unused. Says which are gone."""
    viewers = req.viewers + [None] * (len(req.session_ids) - len(req.viewers))
    return {"gone": [sid for sid, viewer in zip(req.session_ids, viewers)
                     if sid and not transcode_manager.touch(sid, viewer)]}


@router.post("/stop")
async def stop_live_session(req: StopRequest):
    """Stop active live stream transcode session and free up tuner."""
    if req.session_id:
        transcode_manager.stop_session(req.session_id, viewer=req.viewer)
    return {"status": "ok"}
