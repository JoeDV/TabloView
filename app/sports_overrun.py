"""Extra time after live games: an episode set to record on a channel showing a live game in the hours
before it starts late when the game runs over (and so does everything after it that evening). With the
setting "sports_extra_minutes" (0 = off, 30 or 60), after each guide sync TabloView gives such
episodes a later end on the Tablo, as the Tablo app's own recording times do (an airing's offsets,
source "airing": routes/guide.set_offsets). Only the end moves: the start stays, in case the game
ends on time.

Left alone: episodes with times of their own (set in the Tablo app or TabloView), ones not set to
record, ones already starting, and ones the extra time would leave without a free tuner. What
TabloView extended is remembered (sync_meta "sports_extended") and put back to the series' times
when the game is gone from the guide, the setting changes, or it's turned off, unless someone
changed those times since."""

import asyncio
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from .database import get_connection, get_sync_meta, get_upcoming_recordings, set_sync_meta
from .schedule_check import find_conflicts
from .settings import load_settings
from .tablo_client import tablo_manager

CHOICES = (0, 30, 60)  # minutes
WINDOW_HOURS = 3  # a game ending up to this long before an episode can still make it late
AHEAD_HOURS = 48  # episodes starting within this long are looked at (the guide can still move games)
NOT_BEFORE_MINUTES = 10  # nor ones starting sooner than this (or already recording)
_AIRING = re.compile(r"^/guide/(series/episodes|sports/events|movies/airings)/\d+$")
_lock = asyncio.Lock()


def _at(iso: str) -> datetime:
    return datetime.fromisoformat(str(iso).replace("Z", "+00:00"))


def games_before(recordings: List[Dict[str, Any]], games: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    """{episode path: the game} for each recording with a live game on its channel that starts before it
    and ends no more than WINDOW_HOURS before it starts (the latest such game)."""
    out: Dict[str, Dict[str, Any]] = {}
    for rec in recordings:
        start = _at(rec["air_datetime"])
        best = None
        for g in games:
            if g.get("channel_call_sign") != rec.get("channel_call_sign"):
                continue
            if g.get("channel_identifier") and rec.get("channel_identifier") and g["channel_identifier"] != rec["channel_identifier"]:
                continue
            g_start = _at(g["air_datetime"])
            g_end = g_start + timedelta(seconds=int(g.get("duration") or 0))
            if g_start < start and start - timedelta(hours=WINDOW_HOURS) <= g_end <= start + timedelta(minutes=5):
                if best is None or g_end > best[0]:
                    best = (g_end, g)
        if best:
            out[rec["path"]] = best[1]
    return out


def _live_games() -> List[Dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute("""
            SELECT path, show_title, air_datetime, duration, channel_call_sign, channel_identifier, qualifiers
            FROM guide_airings
            WHERE series_path LIKE '/guide/sports/%'
              AND datetime(air_datetime) > datetime('now', ?) AND datetime(air_datetime) < datetime('now', ?)
        """, (f"-{WINDOW_HOURS + 12} hours", f"+{AHEAD_HOURS} hours")).fetchall()
    games = []
    for r in rows:
        try:
            quals = [str(q).lower() for q in json.loads(r["qualifiers"] or "[]")]
        except ValueError:
            quals = []
        if "live" in quals:
            games.append(dict(r))
    return games


def _would_clash(upcoming: List[Dict[str, Any]], path: str, start: int, end: int, tuners: int) -> bool:
    """Whether the episode with these times would overlap more recordings than there are tuners."""
    items = []
    for a in upcoming:
        a = dict(a)
        if a["path"] == path:
            begin = _at(a["air_datetime"]) + timedelta(seconds=start)
            a["air_datetime"] = begin.isoformat()
            a["duration"] = int(a.get("duration") or 0) - start + end
        items.append(a)
    find_conflicts(items, tuners)
    return any(a["conflict"] for a in items if a["path"] == path)


async def _schedule(path: str) -> Optional[Dict[str, Any]]:
    r = await tablo_manager.request_local("GET", path)
    if r.status_code == 404:
        return {}
    return (r.json().get("schedule") or {}) if r.status_code == 200 else None


async def _set(path: str, start: int, end: int, source: str) -> bool:
    body = json.dumps({"schedule": {"offsets": {"start": start, "end": end, "source": source}}})
    r = await tablo_manager.request_local("PATCH", path, body)
    return r.status_code in (200, 204)


def extended() -> Dict[str, Dict[str, Any]]:
    """What TabloView extended: {episode path: {start, end, extra, game}}."""
    try:
        return json.loads(get_sync_meta("sports_extended") or "{}")
    except ValueError:
        return {}


def forget(path: str) -> None:
    """Someone set this episode's times by hand: not TabloView's to put back any more."""
    ours = extended()
    if ours.pop(path, None) is not None:
        set_sync_meta("sports_extended", json.dumps(ours))


async def run() -> None:
    if not tablo_manager.is_authenticated:
        return
    async with _lock:
        try:
            await _run()
        except Exception as e:
            print(f"[SportsTime] {e}")


async def _run() -> None:
    extra = int(load_settings().get("sports_extra_minutes") or 0)
    extra = extra if extra in CHOICES else 0
    ours = extended()
    now = datetime.now(timezone.utc)
    upcoming = get_upcoming_recordings(within_hours=AHEAD_HOURS + WINDOW_HOURS)
    soon = [a for a in upcoming if _AIRING.match(a["path"] or "") and a.get("schedule_state") == "scheduled"
            and now + timedelta(minutes=NOT_BEFORE_MINUTES) <= _at(a["air_datetime"]) <= now + timedelta(hours=AHEAD_HOURS)]
    want = games_before(soon, _live_games()) if extra else {}

    # Put back what's no longer wanted (the game moved, the setting changed), if still as we left it
    for path, mine in list(ours.items()):
        if path in want and mine.get("extra") == extra:
            continue
        begins = _at(mine.get("air_datetime") or now.isoformat())
        if begins <= now + timedelta(minutes=NOT_BEFORE_MINUTES):
            # Starting or recording: left as it is, and forgotten a day after
            if begins < now - timedelta(days=1):
                del ours[path]
            continue
        sched = await _schedule(path)
        if sched is None:
            continue  # the Tablo didn't answer: try again next time
        o = sched.get("offsets") or {}
        if (o.get("start"), o.get("end"), o.get("source")) == (mine["start"], mine["end"], "airing"):
            if await _set(path, 0, 0, "none"):
                print(f"[SportsTime] {mine.get('title', path)}: back to the series' times")
            else:
                continue
        del ours[path]
    set_sync_meta("sports_extended", json.dumps(ours))

    if not want:
        return
    from .routes.live import model_tuner_count
    tuners = await model_tuner_count()
    for path, game in want.items():
        if path in ours:
            continue
        rec = next(a for a in soon if a["path"] == path)
        sched = await _schedule(path)
        if not sched or sched.get("state") != "scheduled":
            continue
        o = sched.get("offsets") or {}
        if o.get("source") == "airing":
            continue  # times of its own: someone chose them
        start, end = int(o.get("start") or 0), int(o.get("end") or 0) + extra * 60
        if tuners and _would_clash(upcoming, path, start, end, tuners):
            print(f"[SportsTime] {rec['show_title']}: not extended after {game['show_title']}, no tuner free for it")
            continue
        if not await _set(path, start, end, "airing"):
            continue
        after = await _schedule(path) or {}
        if after.get("state") != "scheduled":
            await _set(path, 0, 0, "none")  # it shouldn't change what's recorded: put back
            print(f"[SportsTime] {rec['show_title']}: put back, the Tablo stopped planning to record it")
            continue
        ours[path] = {"start": start, "end": end, "extra": extra, "game": game["show_title"],
                      "title": rec["show_title"], "air_datetime": rec["air_datetime"]}
        print(f"[SportsTime] {rec['show_title']} ({rec['air_datetime']}): {extra} min later end, after {game['show_title']}")
        set_sync_meta("sports_extended", json.dumps(ours))
