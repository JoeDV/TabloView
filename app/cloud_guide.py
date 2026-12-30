"""The guide from Tablo's online listings, for a Tablo with no guide of its own.

A legacy Tablo moved to the 4th-generation apps (firmware 2.2.60) answers TabloView like a 4th-gen
one, but it only has a guide while its guide subscription is paid: without one, /guide/airings is an
empty list, so TabloView's Guide, Scheduled and Live TV listings were empty, while Tablo's own app
still showed listings from Tablo's cloud (a Reddit user, 2026-12, after cancelling the subscription).

The same cloud guide grid Live TV already reads for streaming channels (routes/live.py) also lists the
antenna channels, with the same channel and show identifiers as the Tablo's own guide (checked
2026-12-19: 5 of 5 channels, Judge Judy's C184382_SHOW_... on both). Its antenna airings are saved in
the same tables, under paths of their own (/cloud/...), so the Guide, Live TV and search work as usual.

Recording from them isn't possible: the Tablo records airings from its own guide (PATCH /guide/...),
and these aren't in it. What Tablo's app sends to record on such a Tablo isn't known, so TabloView
says so instead of trying (routes/guide.py refuses /cloud/ paths with CLOUD_ONLY).
"""

from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from .tablo_client import tablo_manager

PREFIX = "/cloud/"
DAYS = 14  # the grid has listings this far ahead (2026-12-19: 66 airings on day 14, none on day 15)
# Not "set it in Tablo's app": whether that app can record on such a Tablo (manual recordings?) isn't known
CLOUD_ONLY = ("This Tablo has no guide of its own (a legacy Tablo without a guide subscription), so "
              "TabloView shows Tablo's online listings. TabloView can't set recordings from them: the Tablo "
              "records from its own guide, which comes with Tablo's guide subscription.")

# Show categories in the grid -> the Guide's
_CATEGORY = {"feature-film": "movies", "tv-movie": "movies", "sports-event": "sports", "sports-non-event": "sports"}
# Tags kept (the Tablo's own guide has the same words with _): the rest are picture and sound formats
_TAGS = {"new", "premiere", "season_premiere", "series_premiere", "season_finale", "series_finale", "finale", "live", "cc"}


def is_cloud(path: Optional[str]) -> bool:
    return (path or "").startswith(PREFIX)


def _image(images: List[Dict[str, Any]], *kinds: str) -> Optional[str]:
    by_kind = {i.get("kind"): i.get("url") for i in images or []}
    return next((by_kind[k] for k in kinds if by_kind.get(k)), None)


def _primetime(when: datetime) -> bool:
    """Starting 7-10 PM on this PC's clock (from 6 on Sundays), as the Tablo's own guide marks airings
    (counted on a 4th-gen's guide, Eastern time, 2026-12-19)."""
    local = when.astimezone()
    start = 18 if local.weekday() == 6 else 19
    return start <= local.hour < 22


def airing(a: Dict[str, Any], ch: Dict[str, Any], call_sign: Optional[str] = None) -> Dict[str, Any]:
    """One grid airing as a guide_airings row (shaped as the Tablo's own guide gives it, for
    sync_service.guide_airing_row). call_sign: the channel's name in the Tablo's channel list, which
    Live TV goes by (the grid's can differ: "PBS" for the Tablo's "WFYI-1")."""
    from .sync_service import guide_airing_row
    show = a.get("show") or {}
    cat = _CATEGORY.get(show.get("category"), "series")
    ep = a.get("episode") or {}
    season = ep.get("season") or {}
    when = datetime.fromisoformat((a.get("datetime") or "").replace("Z", "+00:00"))
    tags = [t.replace("-", "_") for t in a.get("qualifierTags") or []]
    quals = [t for t in tags if t in _TAGS] + (["primetime"] if _primetime(when) else [])
    title = a.get("title")
    ota = ch.get("ota") or {}
    tablo_shaped = {
        "series_path": f"{PREFIX}{cat}/{show.get('identifier')}",
        "episode": {"title": title if title and title != show.get("title") else None,
                    "number": ep.get("episodeNumber") or 0,
                    "season_number": season.get("number") if season.get("kind") == "number" else 0},
        "airing_details": {"show_title": show.get("title"),
                           "datetime": when.strftime("%Y-%m-%dT%H:%MZ"),  # as the Tablo's guide has it
                           "duration": a.get("duration") or 0,
                           "channel": {"channel": {"call_sign": call_sign or ch.get("name") or ota.get("callSign"),
                                                   "channel_identifier": ch.get("identifier"),
                                                   "network": ota.get("network") or ""}}},
        "qualifiers": quals,
        "schedule": {"state": "none"},
    }
    return guide_airing_row(f"{PREFIX}airings/{a.get('identifier')}", tablo_shaped)


def shows(grid: List[Tuple[Dict[str, Any], Dict[str, Any]]]) -> List[Dict[str, Any]]:
    """The Guide's shows from (airing, its row) pairs: one per show, counting its airings."""
    out: Dict[str, Dict[str, Any]] = {}
    for a, row in grid:
        show = a.get("show") or {}
        p = row["series_path"]
        if p in out:
            out[p]["airing_count"] += 1
            continue
        movie = p.startswith(f"{PREFIX}movies/")
        out[p] = {
            "path": p,
            "object_id": None,
            "title": show.get("title") or "Unknown",
            "category": p[len(PREFIX):].split("/")[0],
            # The grid describes each airing, not the show: a movie's is the movie's
            "description": (a.get("description") or "") if movie else "",
            "cover_url": _image(a.get("images"), "coverLarge", "coverSmall", "poster"),
            "backdrop_url": _image(a.get("images"), "backdropLarge", "background", "backdropSmall"),
            "genres": a.get("genres") or [],
            "schedule_rule": "none",
            "airing_count": 1,
            "scheduled_count": 0,
            "orig_air_date": str((a.get("movieAiring") or {}).get("releaseYear") or ""),
            "recordings_path": "",
            "raw_json": {"identifier": show.get("identifier"), "path": p, "cloud": True},
        }
    return list(out.values())


async def _day(day: str) -> Optional[Dict[str, Any]]:
    from tablo_api.client import _CLOUD_HOST, _CLOUD_USER_AGENT
    dev = tablo_manager.device
    if not dev or not dev.lighthouse_token:
        return None
    r = await tablo_manager._http.get(
        f"{_CLOUD_HOST}/api/v2/account/{dev.lighthouse_token}/guide/grid/?day={day}&limit=200", timeout=30,
        headers={"Authorization": f"Bearer {dev.account_token}", "Lighthouse": dev.lighthouse_token,
                 "User-Agent": _CLOUD_USER_AGENT})
    if r.status_code in (401, 403):
        tablo_manager.note_auth("cloud", ok=False)
    r.raise_for_status()
    return r.json()


async def fetch() -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """The antenna channels' listings for the next DAYS days: (guide show rows, guide airing rows).
    A cloud "day" runs from about 9 PM Eastern (see routes/live.get_cloud_grid), so from yesterday."""
    from .routes.live import ota_map_cached
    try:
        names = {ident: c.get("call_sign") for ident, c in (await ota_map_cached()).items()}
    except Exception:
        names = {}
    seen = set()
    pairs: List[Tuple[Dict[str, Any], Dict[str, Any]]] = []
    now = datetime.now().astimezone()
    for n in range(-1, DAYS + 1):
        data = await _day((date.today() + timedelta(days=n)).isoformat())  # one at a time: about 1.5 MB each
        for item in (data or {}).get("grid", []):
            ch = item.get("channel") or {}
            if ch.get("kind") != "ota":
                continue  # streaming channels have their own listings (routes/live.py)
            for a in item.get("airings") or []:
                if not a.get("identifier") or a["identifier"] in seen or not a.get("datetime"):
                    continue
                seen.add(a["identifier"])
                row = airing(a, ch, names.get(ch.get("identifier")))
                end = datetime.fromisoformat(a["datetime"].replace("Z", "+00:00")) + timedelta(seconds=a.get("duration") or 0)
                if end > now:
                    pairs.append((a, row))
    return shows(pairs), [row for _, row in pairs]
