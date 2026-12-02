"""Show schedules from TVmaze (api.tvmaze.com: free, no key; its data is CC BY-SA, credited in the app).

Two things:
- Recordings the Tablo leaves without a season and episode number (or with only "Episode 8" for a
  title) get them from TVmaze, matched by the day they aired: exports are named S43E08 with the real
  title, which Plex, Jellyfin and Kodi match on. A rerun of an old episode matches nothing that day,
  so it's left as it is rather than given the wrong episode.
- A show's page says it has ended, or when it returns, beyond the Tablo guide's two weeks.

Only show titles and air dates go to TVmaze. Settings → General turns it off.
"""

import asyncio
import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import httpx

from .database import get_connection
from .settings import load_settings

API = "https://api.tvmaze.com"
SHOW_DAYS_FOUND = 7      # a show's TVmaze id is looked up again after a week...
SHOW_DAYS_MISSING = 2    # ...or after 2 days when TVmaze didn't have it
STATUS_SECONDS = 12 * 3600
EPISODES_PER_RUN = 40    # numbers asked for after each library sync (TVmaze allows 20 requests in 10 s)
PAUSE = 0.6
RETRY_DAYS = 2           # a recording TVmaze had nothing for is asked again after 2 days...
RECENT_DAYS = 21         # ...until it's 3 weeks old (a rerun or special stays without numbers)
_status_cache: Dict[str, tuple] = {}
_running = {"on": False}


def enabled() -> bool:
    return load_settings().get("tvmaze", True) is not False


def _plain(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


async def _get(path: str, **params) -> Optional[Any]:
    """TVmaze's answer, or None when it has nothing (404). Waits and asks once more when told to slow down."""
    async with httpx.AsyncClient(timeout=15, headers={"User-Agent": "TabloView"}) as http:
        for attempt in range(2):
            r = await http.get(f"{API}{path}", params=params)
            if r.status_code == 429 and attempt == 0:
                await asyncio.sleep(3)
                continue
            if r.status_code == 404:
                return None
            r.raise_for_status()
            return r.json()
    return None


def best_show(results: List[dict], title: str, year: Optional[int] = None) -> Optional[dict]:
    """The search result that's this show: the same name, then an American or Canadian channel (the
    Tablo's countries; Jeopardy! is also a British and a Swedish show), then nearest the year it began,
    then TVmaze's own order. Nothing when no name matches."""
    want = _plain(title)
    shows = [r.get("show") or {} for r in results]
    same = [s for s in shows if _plain(s.get("name")) == want]
    if not same:
        return None

    def rank(s):
        where = ((s.get("network") or s.get("webChannel") or {}).get("country") or {}).get("code")
        began = (s.get("premiered") or "")[:4]
        gap = abs(int(began) - year) if year and began.isdigit() else 0
        return (where not in ("US", "CA"), gap)
    return sorted(same, key=rank)[0]  # stable: ties keep TVmaze's order


async def find_show(title: str, year: Optional[int] = None) -> Optional[dict]:
    """The TVmaze show for a title, remembered for a while."""
    key = f"{_plain(title)}|{year or ''}"
    now = datetime.now(timezone.utc)
    with get_connection() as conn:
        row = conn.execute("SELECT show_json, looked_at FROM tvmaze_shows WHERE title_key = ?", (key,)).fetchone()
    if row:
        show = json.loads(row[0]) if row[0] else None
        age = (now - datetime.fromisoformat(row[1])).total_seconds() / 86400
        if age < (SHOW_DAYS_FOUND if show else SHOW_DAYS_MISSING):
            return show
    show = best_show(await _get("/search/shows", q=title) or [], title, year)
    keep = {k: show.get(k) for k in ("id", "name", "premiered", "status", "url")} if show else None
    with get_connection() as conn:
        conn.execute("INSERT OR REPLACE INTO tvmaze_shows (title_key, show_json, looked_at) VALUES (?, ?, ?)",
                     (key, json.dumps(keep) if keep else None, now.isoformat()))
    return keep


def _episode(e: Optional[dict]) -> Optional[dict]:
    if not e or not e.get("airdate"):
        return None
    return {"date": e["airdate"], "season": e.get("season"), "number": e.get("number"), "name": e.get("name")}


async def show_status(title: str, year: Optional[int] = None) -> Optional[dict]:
    """{status: Running | Ended | To Be Determined | In Development, next, previous (episodes: date,
    season, number, name), link} for a show's page, or None (turned off, not found, TVmaze failed)."""
    if not enabled() or not (title or "").strip():
        return None
    key = f"{_plain(title)}|{year or ''}"
    hit = _status_cache.get(key)
    if hit and (datetime.now().timestamp() - hit[0]) < STATUS_SECONDS:
        return hit[1]
    try:
        show = await find_show(title, year)
        answer = None
        if show:
            d = await _get(f"/shows/{show['id']}", **{"embed[]": ["nextepisode", "previousepisode"]}) or {}
            emb = d.get("_embedded") or {}
            answer = {"status": d.get("status"), "next": _episode(emb.get("nextepisode")),
                      "previous": _episode(emb.get("previousepisode")), "link": d.get("url")}
    except (httpx.HTTPError, ValueError) as e:
        print(f"[TVmaze] Couldn't look up {title}: {e}")
        return None
    _status_cache[key] = (datetime.now().timestamp(), answer)
    return answer


# ---- Season and episode numbers for recordings

def generic_title(title: str, show_title: str) -> bool:
    """The Tablo's stand-in titles: the show's name, or "Episode 8"."""
    t = (title or "").strip()
    return not t or _plain(t) == _plain(show_title) or bool(re.fullmatch(r"Episode \d+", t))


def needs_lookup(ep: Dict[str, Any]) -> bool:
    return (not ep.get("season_number") or not ep.get("episode_number")
            or generic_title(ep.get("title"), ep.get("show_title")))


def pick_episode(candidates: List[dict], aired_local: datetime) -> Optional[dict]:
    """The episode that aired that day: the only one, or the one nearest the time it aired (two in a
    row); none when that can't be told."""
    if len(candidates) == 1:
        return candidates[0]
    timed = [e for e in candidates if re.fullmatch(r"\d{2}:\d{2}", e.get("airtime") or "")]
    if len(timed) != len(candidates) or not timed:
        return None
    minutes = aired_local.hour * 60 + aired_local.minute
    return min(timed, key=lambda e: abs(int(e["airtime"][:2]) * 60 + int(e["airtime"][3:]) - minutes))


def merge(ep: Dict[str, Any], found: Optional[dict]) -> Dict[str, Any]:
    """The recording with TVmaze's numbers and title where the Tablo has none. The Tablo's own numbers
    are never replaced: TVmaze's title is used with them only when its numbers agree."""
    if not found:
        return ep
    out = dict(ep)
    s, n = ep.get("season_number") or 0, ep.get("episode_number") or 0
    if not s or not n:
        out["season_number"], out["episode_number"] = found["season"] or 0, found["number"] or 0
    elif (s, n) != (found["season"], found["number"]):
        return ep
    if found.get("name") and generic_title(ep.get("title"), ep.get("show_title")):
        out["title"] = found["name"]
    return out


def apply_found(episodes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Recordings about to be saved by a library sync, with the numbers TVmaze gave before (the sync
    writes the Tablo's own answer over them otherwise)."""
    if not episodes:
        return episodes
    with get_connection() as conn:
        found = {r[0]: {"season": r[1], "number": r[2], "name": r[3]}
                 for r in conn.execute("SELECT episode_id, season, number, name FROM tvmaze_episodes WHERE season IS NOT NULL")}
    return [merge(e, found.get(e["id"])) for e in episodes]


async def fill_missing() -> int:
    """After a library sync: asks TVmaze about recordings without numbers it hasn't been asked about
    yet (a few dozen at a time), and saves what it finds into the library. How many it found."""
    if not enabled() or _running["on"]:
        return 0
    _running["on"] = True
    try:
        now = datetime.now(timezone.utc)
        with get_connection() as conn:
            # Nothing found is asked again every couple of days while the recording is recent: TVmaze
            # lists daily shows a few days late (Price Is Right's Nov 30 wasn't there on Dec 1)
            asked = {r[0]: (r[1] is not None, datetime.fromisoformat(r[2]))
                     for r in conn.execute("SELECT episode_id, season, looked_at FROM tvmaze_episodes")}
            rows = conn.execute("""SELECT e.id, e.show_title, e.season_number, e.episode_number, e.title, e.air_date
                                   FROM episodes e JOIN shows s ON s.id = e.show_id
                                   WHERE coalesce(s.category, 'series') = 'series' AND e.air_date != ''""").fetchall()

        def ask(ep) -> bool:
            if not needs_lookup(ep):
                return False
            if ep["id"] not in asked:
                return True
            found, at = asked[ep["id"]]
            aired = datetime.fromisoformat(ep["air_date"].replace("Z", "+00:00"))
            return not found and (now - at).days >= RETRY_DAYS and (now - aired).days <= RECENT_DAYS
        todo = [e for e in (dict(zip(("id", "show_title", "season_number", "episode_number", "title", "air_date"), r))
                            for r in rows) if ask(e)][:EPISODES_PER_RUN]
        found_count = 0
        for ep in todo:
            try:
                aired = datetime.fromisoformat(ep["air_date"].replace("Z", "+00:00")).astimezone()
                if aired > datetime.now().astimezone():
                    continue
                show = await find_show(ep["show_title"])
                picked = None
                if show:
                    await asyncio.sleep(PAUSE)
                    picked = pick_episode(await _get(f"/shows/{show['id']}/episodesbydate",
                                                     date=aired.strftime("%Y-%m-%d")) or [], aired)
                found = {"season": picked.get("season"), "number": picked.get("number"), "name": picked.get("name")} \
                    if picked and picked.get("number") else None
                with get_connection() as conn:
                    conn.execute("INSERT OR REPLACE INTO tvmaze_episodes (episode_id, season, number, name, looked_at) VALUES (?, ?, ?, ?, ?)",
                                 (ep["id"], *(found or {"season": None, "number": None, "name": None}).values(),
                                  datetime.now(timezone.utc).isoformat()))
                    merged = merge(ep, found)
                    if merged is not ep:
                        found_count += 1
                        conn.execute("UPDATE episodes SET season_number = ?, episode_number = ?, title = ? WHERE id = ?",
                                     (merged["season_number"], merged["episode_number"], merged["title"], ep["id"]))
                await asyncio.sleep(PAUSE)
            except (httpx.HTTPError, ValueError) as e:
                print(f"[TVmaze] Stopped for now: {e}")  # not marked asked: tried again after the next sync
                break
        if found_count:
            print(f"[TVmaze] Season and episode numbers for {found_count} recording(s)")
        return found_count
    finally:
        _running["on"] = False
