"""Where a show or movie is streaming (TMDB's watch providers, from JustWatch), on its page.

Only with the user's own TMDB key (Settings → General): TabloView doesn't carry one, and without a
key the feature isn't there. Either kind TMDB gives works: the API Read Access Token (sent as a
Bearer token) or the shorter API key. The key stays on this PC and is only sent to TMDB. Show and
movie titles go to TMDB; answers are kept for a day.
"""

import re
import time
from typing import Dict, List, Optional

import httpx

from .settings import load_settings

API = "https://api.themoviedb.org/3"
REGION = "US"
KEEP_SECONDS = 24 * 3600
_cache: Dict[tuple, tuple] = {}  # (kind, title, year) -> (at, answer)


def key() -> Optional[str]:
    return (load_settings().get("tmdb_key") or "").strip() or None


def _auth(k: str):
    """(headers, params) for either kind of TMDB key."""
    return ({"Authorization": f"Bearer {k}"}, {}) if k.count(".") == 2 else ({}, {"api_key": k})


async def _get(k: str, path: str, **params) -> httpx.Response:
    headers, auth = _auth(k)
    async with httpx.AsyncClient(timeout=10) as http:
        return await http.get(f"{API}{path}", headers={**headers, "Accept": "application/json"},
                              params={**auth, **params})


async def check_key(k: str) -> Optional[str]:
    """Why TMDB won't take this key, or None if it does."""
    try:
        r = await _get(k, "/authentication")
    except httpx.HTTPError:
        return "Couldn't reach TMDB: check the internet connection"
    if r.status_code == 401:
        return "TMDB didn't accept that key"
    if r.status_code != 200:
        return f"TMDB answered with an error ({r.status_code})"
    return None


def _plain(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def best_match(results: List[dict], title: str, year: Optional[int], kind: str) -> Optional[dict]:
    """The result that's this title: same name (ignoring punctuation and case), then nearest the year,
    then TMDB's own order (most popular first). Nothing when no name matches: better nothing than
    another show's services."""
    name_key, date_key = ("name", "first_air_date") if kind == "tv" else ("title", "release_date")
    want = _plain(title)
    same = [r for r in results if _plain(r.get(name_key)) == want
            or _plain(r.get("original_name" if kind == "tv" else "original_title")) == want]
    if not same:
        return None
    if year:
        def gap(r):
            y = (r.get(date_key) or "")[:4]
            return abs(int(y) - year) if y.isdigit() else 99
        same.sort(key=gap)  # stable: ties keep TMDB's order
    return same[0]


_PLAN = re.compile(r"\s+(premium plus|premium|essential|standard with ads|basic with ads|with ads|basic)$", re.I)
_ADD_ON = re.compile(r"(amazon|apple tv|roku premium|roku)\s+channel$", re.I)


def service_name(name: str) -> Optional[str]:
    """One name per service: 'Paramount Plus Premium' and 'Peacock Premium Plus' are Paramount Plus and
    Peacock; the same service sold through Amazon, Apple TV or Roku is left out (it's listed itself)."""
    name = name.strip()
    if not name or _ADD_ON.search(name):
        return None
    return _PLAN.sub("", name).replace("Paramount+", "Paramount Plus").replace("Disney Plus", "Disney+")


async def streaming(title: str, year: Optional[int] = None, kind: str = "tv") -> Optional[dict]:
    """{"services": [...], "link": TMDB's page for it} or None (no key, no match, or TMDB failed)."""
    k = key()
    title = (title or "").strip()
    if not k or not title or kind not in ("tv", "movie"):
        return None
    ck = (kind, _plain(title), year)
    hit = _cache.get(ck)
    if hit and time.time() - hit[0] < KEEP_SECONDS:
        return hit[1]
    try:
        r = await _get(k, f"/search/{kind}", query=title, include_adult="false")
        found = best_match(r.json().get("results") or [], title, year, kind) if r.status_code == 200 else None
        answer = None
        if found:
            p = await _get(k, f"/{kind}/{found['id']}/watch/providers")
            local = (p.json().get("results") or {}).get(REGION) or {} if p.status_code == 200 else {}
            services, seen = [], set()
            for how in ("flatrate", "free", "ads"):  # with a subscription, or free
                for s in sorted(local.get(how) or [], key=lambda s: s.get("display_priority", 99)):
                    name = service_name(s.get("provider_name") or "")
                    if name and _plain(name) not in seen:
                        seen.add(_plain(name))
                        services.append({"name": name, "free": how != "flatrate"})
            answer = {"services": services, "link": local.get("link")}
    except (httpx.HTTPError, ValueError):
        return None  # not kept: tried again next time
    _cache[ck] = (time.time(), answer)
    return answer


def forget() -> None:
    _cache.clear()
