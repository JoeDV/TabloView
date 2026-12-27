"""Guide search, discovery, and series recording management routes."""

import json
import re
import time
from datetime import datetime
import asyncio
from typing import Optional, Dict, Any, List
from fastapi import APIRouter, HTTPException, Query, Body
from pydantic import BaseModel

from ..database import (
    get_guide_shows,
    get_scheduled_guide_shows,
    get_guide_show_by_path,
    update_guide_show_schedule,
    get_guide_highlight_counts,
    update_airing_schedule_states,
    get_upcoming_recordings,
    get_series_airings,
    update_guide_show_raw_schedule,
    series_record_offsets,
)
from ..schedule_check import find_conflicts, find_alternatives
from ..tablo_client import tablo_manager
from .. import background, cloud_guide
from ..sync_service import sync_service, extract_image_url
from .live import forget_channels, pick_logo

router = APIRouter(prefix="/api/guide", tags=["guide"])


class SeriesScheduleRequest(BaseModel):
    path: str
    rule: str  # "new", "all", "none"


class OffsetsRequest(BaseModel):
    path: str  # a series (/guide/series/N), or one airing: an episode, a game or a movie
    start: int = 0  # seconds added to the airing's start: 60 = a minute late, -60 = a minute early
    end: int = 0
    follow: bool = False  # an airing: back to the series' times


class EpisodeScheduleRequest(BaseModel):
    path: str
    scheduled: bool


class SwapRequest(BaseModel):
    skip_path: str
    record_path: str


@router.get("/shows")
async def list_guide_shows(
    category: Optional[str] = Query(None, description="all, series, movies, sports"),
    search: Optional[str] = Query(None, description="Search term for title/synopsis"),
    rule: Optional[str] = Query(None, description="Filter: 'all', 'new', 'scheduled', 'unscheduled', 'none'"),
    highlight: Optional[str] = Query(None, description="Filter: 'primetime_new', 'premieres'"),
    sort: str = Query("title", description="Sort: 'title', 'scheduled', 'airings', 'recent', 'soonest', 'primetime', 'premieres'"),
    limit: int = Query(150, ge=1, le=500),
    offset: int = Query(0, ge=0)
):
    """Search and browse all broadcast guide series, movies, and sports with primetime and premiere discovery."""
    shows = get_guide_shows(
        category=category,
        search=search,
        rule=rule,
        highlight=highlight,
        sort_by=sort,
        limit=limit,
        offset=offset
    )
    if rule == "scheduled":
        # The Scheduled page shows each series' next airing with its channel's logo and number
        from .live import add_channel_details
        await add_channel_details([s["next_airing"] for s in shows if s.get("next_airing")])
    scheduled_shows = get_scheduled_guide_shows()
    highlight_counts = get_guide_highlight_counts()
    return {
        "count": len(shows),
        "total_scheduled": len(scheduled_shows),
        "highlights": highlight_counts,
        "shows": shows
    }


@router.get("/upcoming")
async def upcoming_recordings():
    """Every airing the Tablo plans to record, soonest first, with times where more overlap than
    there are tuners ('conflicts'). Airings the Tablo has marked as conflicts are included with
    'wont_record' (the Tablo's apps list them too), and New airings of Record New series the Tablo
    skipped as not new with 'missed_new'. Built from the cached guide; no extra requests to the Tablo
    beyond the (cached) tuner count."""
    from .live import add_channel_details, model_tuner_count, pick_logo
    from .. import streaming
    recordings = get_upcoming_recordings(include_conflicted=True, include_missed_new=True)
    await add_channel_details(recordings)
    # Streaming recordings, from the Tablo's own upcoming list and the streaming listings
    for r in streaming.upcoming_recordings(await streaming.scheduled_airing_ids()):
        r["channel_logo"] = pick_logo(r.pop("channel_logos"))
        recordings.append(r)
    def starts(r):  # antenna times are like ...T20:00Z, streaming ones ...T20:00:00Z
        try:
            return datetime.fromisoformat(str(r.get("air_datetime")).replace("Z", "+00:00")).timestamp()
        except ValueError:
            return 0.0
    recordings.sort(key=lambda r: (starts(r), r.get("show_title") or ""))
    for r in recordings:
        r["missed_new"] = r.get("schedule_state") == "skipped"
        r["conflict"] = False
    tuners = (await model_tuner_count()) if tablo_manager.is_authenticated else None
    # Missed ones use no tuner, and streaming ones use the Tablo's separate streaming slots,
    # so neither can be part of an antenna tuner conflict
    conflicts = find_conflicts([r for r in recordings if not r["missed_new"] and not r.get("streaming")], tuners) if tuners else []
    for r in recordings:
        r["wont_record"] = r.get("schedule_state") == "conflicted"
        if r["wont_record"]:
            r["conflict"] = True
    # Recording times where known without asking the Tablo for each: extra time after a game
    # (TabloView's own) or the series' times; an episode's own times only show when it's opened
    from ..sports_overrun import extended
    ours = extended()
    series_times = series_record_offsets([r.get("series_path") for r in recordings if not r.get("streaming")])
    for r in recordings:
        if r.get("streaming"):
            continue
        mine = ours.get(r["path"])
        if mine:
            r["offsets"], r["after_game"] = {"start": mine["start"], "end": mine["end"]}, mine.get("game")
        elif r.get("series_path") in series_times:
            r["offsets"] = series_times[r["series_path"]]
    return {"tuners": tuners, "count": len(recordings), "recordings": recordings, "conflicts": conflicts,
            "wont_record": sum(1 for r in recordings if r["wont_record"]),
            "missed_new": sum(1 for r in recordings if r["missed_new"])}


class AlertRequest(BaseModel):
    word: str
    action: str = "add"  # add or remove


@router.get("/alerts")
async def guide_alerts():
    """Guide alerts (app/alerts.py): the words, and the airings coming up that match them."""
    from .live import add_channel_details
    from .. import alerts
    found = await asyncio.to_thread(alerts.matches)
    await add_channel_details(found)
    return {"words": alerts.words(), "matches": found}


@router.post("/alerts")
async def change_guide_alert(req: AlertRequest):
    from .. import alerts
    try:
        words = alerts.remove(req.word) if req.action == "remove" else alerts.add(req.word)
    except alerts.AlertError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"words": words}


@router.get("/upcoming.ics")
async def upcoming_calendar():
    """Upcoming recordings as a calendar file to import (Google Calendar, Outlook, Apple Calendar)."""
    from fastapi.responses import Response
    from .. import calendar_feed, streaming
    recordings = get_upcoming_recordings() + streaming.upcoming_recordings(await streaming.scheduled_airing_ids())
    return Response(calendar_feed.build(recordings), media_type="text/calendar; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="TabloView recordings.ics"'})


@router.get("/returning")
async def returning_shows():
    """Series you've recorded before with a season premiere coming up and no recording rule now."""
    from .. import returning
    return {"shows": returning.find()}


@router.get("/conflicts")
async def conflict_alternatives():
    """Each recording conflict with the recordings involved and other airings of those same episodes
    (reruns, or the same network on another station) that could be recorded instead. From the cached
    guide; no requests to the Tablo beyond the (cached) tuner count."""
    from .live import model_tuner_count
    scheduled = get_upcoming_recordings(include_conflicted=True)
    tuners = (await model_tuner_count()) if tablo_manager.is_authenticated else None
    if not tuners:
        return {"tuners": tuners, "conflicts": []}
    candidates = get_series_airings(sorted({a["series_path"] for a in scheduled if a.get("series_path")}))
    return {"tuners": tuners, "conflicts": find_alternatives(scheduled, candidates, tuners)}


_GUIDE_PATH = re.compile(r"^/guide/(?:series|movies|sports|episodes|events|airings)/[A-Za-z0-9_/-]+$")


def _guide_path(path: str) -> str:
    """Ensure a user-supplied Tablo path stays under /guide/... with no traversal or query injection."""
    p = (path or "").strip()
    if not p.startswith("/"):
        p = "/" + p
    if cloud_guide.is_cloud(p):
        raise HTTPException(status_code=409, detail=cloud_guide.CLOUD_ONLY)
    if ".." in p.split("/") or not _GUIDE_PATH.match(p):
        raise HTTPException(status_code=400, detail="Invalid guide path")
    return p


async def _set_scheduled(path: str, scheduled: bool) -> None:
    path = _guide_path(path)
    resp = await tablo_manager.request_local("PATCH", path, json.dumps({"scheduled": scheduled}))
    if resp.status_code not in (200, 204):
        raise HTTPException(status_code=502, detail=f"Tablo error {resp.status_code}: {resp.text[:120]}")
    update_airing_schedule_states({path: "scheduled" if scheduled else "none"})


@router.post("/conflicts/swap")
async def swap_recording(req: SwapRequest):
    """Record another airing of the same episode instead: schedule the new one first, then skip the
    original, so a failure never leaves the episode unrecorded."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device is not connected")
    await _set_scheduled(req.record_path, True)
    try:
        await _set_scheduled(req.skip_path, False)
    except HTTPException as e:
        return {"success": False, "recorded": req.record_path, "error": f"Recorded the new time, but couldn't skip the original: {e.detail}"}
    return {"success": True, "recorded": req.record_path, "skipped": req.skip_path}


@router.get("/highlights")
async def get_highlights():
    """Return count of upcoming primetime new and season premiere shows."""
    return get_guide_highlight_counts()


@router.get("/recommendations")
async def get_recommendations(refresh: bool = Query(False, description="Ask Claude again even if the last picks are recent")):
    """For you: shows to try, from the series being recorded (app/recommend.py)."""
    from .. import recommend
    return await asyncio.to_thread(recommend.recommendations, refresh)


@router.get("/scheduled")
async def list_scheduled_shows():
    """List all series currently configured with an active recording schedule."""
    scheduled = get_scheduled_guide_shows()
    return {
        "count": len(scheduled),
        "shows": scheduled
    }


@router.get("/series")
async def get_guide_series_details(path: str = Query(..., description="Guide series path, e.g. /guide/series/163949")):
    """Get single guide show details from database or live Tablo."""
    if cloud_guide.is_cloud(path):
        show = get_guide_show_by_path(path)  # from Tablo's online listings (app/cloud_guide.py)
        if not show:
            raise HTTPException(status_code=404, detail="Guide show not found")
        return show
    path = _guide_path(path)
    show = get_guide_show_by_path(path)
    if not show and tablo_manager.is_authenticated:
        try:
            resp = await tablo_manager.request_local("GET", path)
            if resp.status_code == 200:
                data = resp.json()
                info = data.get("series") or data
                return {
                    "path": path,
                    "title": info.get("title"),
                    "description": info.get("description"),
                    "genres": info.get("genres", []),
                    "schedule_rule": data.get("schedule_rule", "none"),
                    "cover_url": extract_image_url(info.get("cover_image")),
                    "backdrop_url": extract_image_url(info.get("background_image")),
                    "show_counts": data.get("show_counts", {}),
                    "raw_json": data
                }
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Tablo hardware error: {e}")
    if not show:
        raise HTTPException(status_code=404, detail="Guide show not found")
    return show


def airings_list_path(path: str) -> str:
    """The Tablo's list of upcoming airings for a guide entry: a sports league lists its games as
    /events (/episodes is "not found" there); series list /episodes."""
    # Movies list theirs as airings (episodes is a 404 for them), sports leagues as events
    if path.startswith("/guide/movies/"):
        return f"{path}/airings"
    return f"{path}/events" if path.startswith("/guide/sports/") else f"{path}/episodes"


async def refresh_series_airing_states(series_path: str, delay: float = 2.0):
    """After a series rule change the Tablo re-plans its schedule; re-read the record status of
    that series' upcoming airings so the Live TV grid badges are right without a full guide sync."""
    await asyncio.sleep(delay)
    try:
        resp = await tablo_manager.request_local("GET", airings_list_path(series_path))
        if resp.status_code != 200 or not isinstance(resp.json(), list):
            return
        objects = await tablo_manager.batch_get(resp.json())
        schedules = {p: d.get("schedule") or {} for p, d in objects.items()}
        update_airing_schedule_states({p: s.get("state") or "none" for p, s in schedules.items()},
                                      {p: s.get("skip_reason") or "" for p, s in schedules.items()})
    except Exception as e:
        print(f"[Guide] Couldn't refresh record status for {series_path}: {e}")


@router.post("/series/schedule")
async def set_series_schedule(payload: SeriesScheduleRequest):
    """Set or cancel series recording schedule rule ('new', 'all', or 'none')."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device is not connected")

    rule = payload.rule.lower()
    if rule not in ("new", "all", "none"):
        raise HTTPException(status_code=400, detail="Invalid rule. Must be 'new', 'all', or 'none'")

    path = _guide_path(payload.path)

    # Send signed PATCH to local Tablo hardware
    patch_body = json.dumps({
        "schedule": {
            "rule": rule
        }
    })

    try:
        resp = await tablo_manager.request_local("PATCH", path, patch_body)
        if resp.status_code not in (200, 204):
            raise HTTPException(
                status_code=resp.status_code,
                detail=f"Tablo error: {resp.text[:120]}"
            )

        # Update local SQLite cache, then re-read which airings the Tablo now plans to record
        update_guide_show_schedule(path, rule)
        background.start(refresh_series_airing_states(path))
        updated = get_guide_show_by_path(path)
        if rule != "none":
            from .. import profiles
            profiles.note_recording((updated or {}).get("title"))  # My shows: who set it to record

        return {
            "success": True,
            "path": path,
            "rule": rule,
            "show": updated
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to update schedule: {e}")


_OFFSET_SERIES = re.compile(r"^/guide/series/\d+$")
# Episodes, games and movie airings (each tried on the Tablo, 2026-12-03/04); whole series only, not whole sports
_OFFSET_AIRING = re.compile(r"^/guide/(series/episodes|sports/events|movies/airings)/\d+$")
OFFSET_MAX = 3600


@router.get("/offsets")
async def get_offsets(path: str = Query(...)):
    """A series' or one airing's recording times as the Tablo has them now (an airing's also say
    whether they're its own, and give its series' times)."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device is not connected")
    path = _guide_path(path)
    if not (_OFFSET_SERIES.match(path) or _OFFSET_AIRING.match(path)):
        raise HTTPException(status_code=400, detail="Times can be set for a series, an episode, a game or a movie")
    r = await tablo_manager.request_local("GET", path)
    if r.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Tablo error {r.status_code}")
    d = r.json()
    sched = d.get("schedule") or {}
    o = sched.get("offsets") or {}
    from ..sports_overrun import extended
    series = d.get("series_path") if _OFFSET_AIRING.match(path) and _OFFSET_SERIES.match(d.get("series_path") or "") else None
    return {"path": path, "state": sched.get("state"),
            "offsets": {"start": int(o.get("start") or 0), "end": int(o.get("end") or 0), "source": o.get("source") or "none"},
            "series_path": series,
            "series_offsets": (get_guide_show_by_path(series) or {}).get("record_offsets") if series else None,
            "after_game": (extended().get(path) or {}).get("game")}


@router.post("/offsets")
async def set_offsets(req: OffsetsRequest):
    """A series' or one airing's start and end times, as the Tablo app sets them: {"schedule":
    {"offsets": {start, end, source}}} with source "show" for a series, "airing" for one airing, and
    0, 0, "none" for an airing back to its series' times. Worked out on a Judge Judy series and airing,
    2026-12-03, each change checked in the Tablo app; a change can also schedule an airing again (one
    the series' rule had skipped), so what the Tablo answers is returned, not what was asked."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device is not connected")
    path = _guide_path(req.path)
    series = bool(_OFFSET_SERIES.match(path))
    if not series and not _OFFSET_AIRING.match(path):
        raise HTTPException(status_code=400, detail="Times can be set for a series, an episode, a game or a movie")
    for v in (req.start, req.end):
        if abs(v) > OFFSET_MAX or v % 60:
            raise HTTPException(status_code=400, detail="Times move in whole minutes, up to an hour")
    if req.follow and not series:
        offsets = {"start": 0, "end": 0, "source": "none"}
    else:
        offsets = {"start": req.start, "end": req.end, "source": "show" if series else "airing"}
    # A series' new times make the Tablo plan its airings again, and it can drop one set to record by
    # hand (a Judge Judy rerun under "New episodes", 2026-12-03): counted before and after
    before = await _scheduled_count(path) if series else None
    resp = await tablo_manager.request_local("PATCH", path, json.dumps({"schedule": {"offsets": offsets}}))
    if resp.status_code not in (200, 204):
        raise HTTPException(status_code=502, detail=f"Tablo error {resp.status_code}: {resp.text[:120]}")
    if series:
        await asyncio.sleep(2)
    got = await tablo_manager.request_local("GET", path)
    schedule = (got.json() if got.status_code == 200 else {}).get("schedule") or {}
    o = schedule.get("offsets") or {}
    if series:
        update_guide_show_raw_schedule(path, schedule)
        background.start(refresh_series_airing_states(path))
    else:
        update_airing_schedule_states({path: schedule.get("state") or "none"},
                                      {path: schedule.get("skip_reason") or ""})
        from ..sports_overrun import forget
        forget(path)  # times chosen by hand: no longer TabloView's extra time after a game
    return {"path": path, "offsets": {"start": int(o.get("start") or 0), "end": int(o.get("end") or 0),
                                      "source": o.get("source") or "none"},
            "state": schedule.get("state"), "is_scheduled": schedule.get("state") in ("scheduled", "set"),
            "scheduled_before": before,
            "scheduled_after": ((got.json() if got.status_code == 200 else {}).get("show_counts") or {}).get("scheduled_count") if series else None}


async def _scheduled_count(path: str) -> Optional[int]:
    try:
        r = await tablo_manager.request_local("GET", path)
        return (r.json().get("show_counts") or {}).get("scheduled_count") if r.status_code == 200 else None
    except Exception:
        return None


@router.get("/series/episodes")
async def get_series_upcoming_episodes(series_path: str = Query(...)):
    """Fetch upcoming broadcast airings/episodes for a series directly from Tablo DVR."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device is not connected")

    if cloud_guide.is_cloud(series_path):
        episodes = await cloud_episodes(series_path)
        return {"series_path": series_path, "count": len(episodes), "episodes": episodes,
                "cant_record": cloud_guide.CLOUD_ONLY}
    series_path = _guide_path(series_path)

    try:
        resp = await tablo_manager.request_local("GET", airings_list_path(series_path))
        if resp.status_code == 404:
            return {"series_path": series_path, "count": 0, "episodes": []}
        if resp.status_code != 200:
            raise HTTPException(status_code=resp.status_code, detail=f"Tablo error: {resp.text[:100]}")

        ep_paths = resp.json()
        if not isinstance(ep_paths, list):
            return {"series_path": series_path, "count": 0, "episodes": []}

        from ..sports_overrun import extended
        extended_by_games = extended()

        def episode_row(p: str, d: Dict[str, Any]) -> Dict[str, Any]:
            ad = d.get("airing_details", {})
            ep = d.get("episode") or {}
            event = d.get("event") or {}  # a sports game
            ch_info = ad.get("channel", {}).get("channel", {})
            sched = d.get("schedule", {})
            season_num = ep.get("season_number") or 0
            ep_num = ep.get("number") or ep.get("episode_number") or 0
            ep_title = ep.get("title") or event.get("title")
            if not ep_title:
                ep_title = f"Episode {ep_num}" if ep_num else (ad.get("show_title") or "Episode")
            return {
                "path": p,
                "object_id": d.get("object_id"),
                "series_path": d.get("series_path") or d.get("sport_path"),
                "title": ep_title,
                "description": ep.get("description") or event.get("description") or "",
                "season_number": season_num,
                "episode_number": ep_num,
                "orig_air_date": ep.get("orig_air_date", ""),
                "air_datetime": ad.get("datetime", ""),
                "duration": ad.get("duration", 0),
                "channel": {
                    "call_sign": ch_info.get("call_sign") or ch_info.get("name") or "",
                    "major": ch_info.get("major"),
                    "minor": ch_info.get("minor"),
                    "network": ch_info.get("network") or "",
                    "logo_url": pick_logo(ch_info.get("logos", [])),
                },
                "qualifiers": d.get("qualifiers", []),
                "is_scheduled": sched.get("state") in ("scheduled", "set"),
                "schedule_state": sched.get("state", "none"),
                "schedule_qualifier": sched.get("qualifier", "none"),
                "after_game": (extended_by_games.get(p) or {}).get("game"),
                # Start and end times set in the Tablo app, seconds added to the airing's (TabloView can't set them)
                "offsets": {"start": int((sched.get("offsets") or {}).get("start") or 0),
                            "end": int((sched.get("offsets") or {}).get("end") or 0),
                            "source": (sched.get("offsets") or {}).get("source") or "none"},
            }

        # Upcoming episodes in batches of 50 (one request each is a burst the Tablo refuses)
        valid_episodes = [episode_row(p, d) for p, d in (await tablo_manager.batch_get(ep_paths)).items()]

        # Sort by air date
        valid_episodes.sort(key=lambda x: x.get("air_datetime") or "")

        return {
            "series_path": series_path,
            "count": len(valid_episodes),
            "episodes": valid_episodes
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error fetching upcoming airings: {e}")


async def cloud_episodes(series_path: str) -> List[Dict[str, Any]]:
    """A show's upcoming airings from Tablo's online listings, in /series/episodes' shape."""
    from ..database import get_connection
    from .live import add_channel_details
    with get_connection() as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT * FROM guide_airings WHERE series_path = ? ORDER BY air_datetime", (series_path,))]
    await add_channel_details(rows)
    return [{
        "path": r["path"], "object_id": None, "series_path": series_path,
        "title": r["episode_title"], "description": "",
        "season_number": r["season_number"], "episode_number": r["episode_number"], "orig_air_date": "",
        "air_datetime": r["air_datetime"], "duration": r["duration"],
        "channel": {"call_sign": r["channel_call_sign"],
                    "major": int(r["channel_number"].split(".")[0]) if r.get("channel_number") else None,
                    "minor": int(r["channel_number"].split(".")[1]) if r.get("channel_number") else None,
                    "network": r["channel_network"] or "", "logo_url": r.get("channel_logo")},
        "qualifiers": json.loads(r["qualifiers"] or "[]"),
        "is_scheduled": False, "schedule_state": "none", "schedule_qualifier": "none",
        "after_game": None, "offsets": {"start": 0, "end": 0, "source": "none"},
    } for r in rows]


@router.post("/episodes/schedule")
async def set_episode_schedule(payload: EpisodeScheduleRequest):
    """Toggle individual upcoming episode recording schedule on/off."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device is not connected")

    path = _guide_path(payload.path)
    patch_body = json.dumps({"scheduled": payload.scheduled})

    try:
        resp = await tablo_manager.request_local("PATCH", path, patch_body)
        if resp.status_code not in (200, 204):
            raise HTTPException(
                status_code=resp.status_code,
                detail=f"Tablo error: {resp.text[:120]}"
            )
        update_airing_schedule_states({path: "scheduled" if payload.scheduled else "none"})
        if payload.scheduled:
            from .. import profiles
            from ..database import get_connection
            with get_connection() as conn:
                row = conn.execute("SELECT show_title FROM guide_airings WHERE path = ?", (path,)).fetchone()
            profiles.note_recording(row["show_title"] if row else None)
        return {
            "success": True,
            "path": path,
            "scheduled": payload.scheduled
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to toggle episode recording: {e}")


# Refresh guide: the Tablo downloads a new guide first (its app's Update guide button, captured
# 2026-10-22: POST /server/guide/refresh?lh, no body), then TabloView reads it
GUIDE_REFRESH_WAIT = 300
GUIDE_STATUS_EVERY = 5
guide_refresh: Dict[str, Any] = {"stage": None}  # None, "tablo" (downloading), "syncing", "done", "failed"


async def tablo_guide_status() -> Dict[str, Any]:
    """The Tablo's guide: {'guide_seeded', 'last_update', 'limit' (how far ahead), 'download_progress'}."""
    resp = await tablo_manager.request_local("GET", "/server/guide/status?lh")
    return resp.json() if resp.status_code == 200 else {}


async def refresh_guide_from_tablo() -> None:
    try:
        guide_refresh.update(stage="tablo", started=time.time(), progress=None)
        before = (await tablo_guide_status()).get("last_update")
        resp = await tablo_manager.request_local("POST", "/server/guide/refresh?lh")
        if resp.status_code in (200, 201, 202, 204):
            deadline = time.time() + GUIDE_REFRESH_WAIT
            while time.time() < deadline:
                await asyncio.sleep(GUIDE_STATUS_EVERY)
                status = await tablo_guide_status()
                # A fraction (0.96...) while the Tablo downloads; empty when idle
                guide_refresh["progress"] = status.get("download_progress")
                if status.get("last_update") != before and status.get("download_progress") in (None, 1, 100):
                    break
        else:
            # The Tablo didn't take the request: still read what it has
            print(f"[Guide] The Tablo didn't start a guide update ({resp.status_code}: {resp.text[:120]})")
        guide_refresh["stage"] = "syncing"
        forget_channels()  # channels found by a scan show now, not when the kept list runs out
        await sync_service.sync_guide()
        guide_refresh["stage"] = "done"
    except Exception as e:
        print(f"[Guide] Refresh guide failed: {e}")
        guide_refresh.update(stage="failed", error=str(e))


@router.post("/sync")
async def trigger_guide_sync():
    """Refresh guide: the Tablo downloads the latest guide, then TabloView reads it (background)."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device is not connected")
    if guide_refresh.get("stage") not in ("tablo", "syncing"):
        background.start(refresh_guide_from_tablo())
    return {"status": "sync_started", "stage": "tablo"}


@router.get("/sync/status")
async def guide_sync_status():
    return {"stage": guide_refresh.get("stage"), "progress": guide_refresh.get("progress"),
            "error": guide_refresh.get("error")}
