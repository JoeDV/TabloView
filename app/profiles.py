"""Household profiles: each person's own watched marks, resume points and deleted recordings.

The first profile (the lowest id, "main") keeps using the Tablo's own watched marks and resume
points, so Tablo's apps still see them; the others' are kept here (profile_state). With fewer than
two profiles nothing changes: everything is the Tablo's, and Delete deletes.

Each page sends the profile it's using in the X-Profile header (chosen once per device). Deleting
with two or more profiles hides the recording for that person (profile_hidden); the Tablo deletes
it once everyone who follows the show is done with it (watched it, or deleted it themselves). A
profile follows a show once it has watched, started or deleted any of its recordings.

My shows: TabloView notes who set a show to record (profile_shows, by the library's show id). A
person's shows are the ones they set to record, the ones they follow, and any show nobody set to
record in TabloView with profiles (scheduled before, or in Tablo's own app): those are everyone's.
Recordings are still one set on the Tablo: a show records once, for everyone.
"""

import contextvars
import sqlite3
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Set

from . import tablos
from .database import get_connection, RESUME_MIN_SECONDS

MAX_PROFILES = 6
NAME_MAX = 20
# Colours for the profiles' round badges, in the order they're given out
COLOURS = ["#5b8cff", "#ef6c57", "#3fbf7f", "#f2b134", "#b07cf5", "#36b5c9"]

_requested: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar("profile", default=None)


def note_request(header: Optional[str]) -> None:
    """The X-Profile header of the request being handled (app/main.py's middleware)."""
    _requested.set(header)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def all_profiles() -> List[Dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute("SELECT id, name, colour FROM profiles ORDER BY id").fetchall()
    return [{"id": r["id"], "name": r["name"], "colour": r["colour"], "main": i == 0} for i, r in enumerate(rows)]


def _clean_name(name: str) -> str:
    name = " ".join((name or "").split())[:NAME_MAX]
    if not name:
        raise ValueError("Give the profile a name")
    return name


def add(name: str, first_name: Optional[str] = None) -> List[Dict[str, Any]]:
    """Add a profile. The first time, first_name names the main one, which holds what's been
    watched so far (the Tablo's)."""
    name = _clean_name(name)
    profiles = all_profiles()
    if not profiles:
        profiles = [{"id": None, "name": _clean_name(first_name or "Me")}]
        with get_connection() as conn:
            conn.execute("INSERT INTO profiles (name, colour, created_at) VALUES (?, ?, ?)",
                         (profiles[0]["name"], COLOURS[0], _now()))
            conn.commit()
    if len(profiles) >= MAX_PROFILES:
        raise ValueError(f"There can be {MAX_PROFILES} profiles at most")
    if any(p["name"].lower() == name.lower() for p in profiles):
        raise ValueError("There's a profile with that name already")
    used = {p.get("colour") for p in all_profiles()}
    colour = next((c for c in COLOURS if c not in used), COLOURS[len(profiles) % len(COLOURS)])
    with get_connection() as conn:
        conn.execute("INSERT INTO profiles (name, colour, created_at) VALUES (?, ?, ?)", (name, colour, _now()))
        conn.commit()
    return all_profiles()


def rename(profile_id: int, name: str) -> List[Dict[str, Any]]:
    name = _clean_name(name)
    if any(p["name"].lower() == name.lower() and p["id"] != profile_id for p in all_profiles()):
        raise ValueError("There's a profile with that name already")
    with get_connection() as conn:
        conn.execute("UPDATE profiles SET name = ? WHERE id = ?", (name, profile_id))
        conn.commit()
    return all_profiles()


def remove(profile_id: int) -> List[Dict[str, Any]]:
    """Remove a profile and what it watched. Not the main one (its watching is the Tablo's). With
    one left, it's removed too: back to no profiles, as before."""
    profiles = all_profiles()
    if profiles and profiles[0]["id"] == profile_id:
        raise ValueError("The first profile can't be removed: its watching is your Tablo's own")
    with get_connection() as conn:
        conn.execute("DELETE FROM profiles WHERE id = ?", (profile_id,))
        last = conn.execute("SELECT COUNT(*) FROM profiles").fetchone()[0] == 1
        if last:
            # Only the main one left: no profiles. Its hidden recordings come back (Delete deletes again)
            conn.execute("DELETE FROM profiles")
        conn.commit()
    # What it watched, on every Tablo (each keeps its own: app/tablos.py)
    for db in tablos.all_db_files():
        try:
            with sqlite3.connect(db, timeout=15) as c:
                for table in ("profile_state", "profile_hidden", "profile_shows"):
                    if last and table != "profile_state":
                        c.execute(f"DELETE FROM {table}")
                    else:
                        c.execute(f"DELETE FROM {table} WHERE profile_id = ?", (profile_id,))
                c.commit()
        except sqlite3.Error as e:
            print(f"[Profiles] Couldn't clear a removed profile's watching in {db.parent.name}: {e}")
    return all_profiles()


def active() -> Optional[Dict[str, Any]]:
    """The profile this request is for, or None with fewer than two profiles (no profiles: the
    Tablo's watching, Delete deletes). An unknown or missing X-Profile is the main profile."""
    profiles = all_profiles()
    if len(profiles) < 2:
        return None
    asked = _requested.get()
    return next((p for p in profiles if str(p["id"]) == str(asked)), profiles[0])


# ---- Reading: the lists as this profile sees them

def _hidden(profile_id: int, conn=None) -> Set[str]:
    def read(c):
        return {r[0] for r in c.execute("SELECT episode_id FROM profile_hidden WHERE profile_id = ?", (profile_id,))}
    if conn is not None:
        return read(conn)
    with get_connection() as c:
        return read(c)


def _states(profile_id: int, conn=None) -> Dict[str, Dict[str, int]]:
    def read(c):
        return {r["episode_id"]: {"position": r["position"] or 0, "watched": r["watched"] or 0}
                for r in c.execute("SELECT episode_id, position, watched FROM profile_state WHERE profile_id = ?", (profile_id,))}
    if conn is not None:
        return read(conn)
    with get_connection() as c:
        return read(c)


def episodes(eps: List[Dict[str, Any]], prof: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    """Recordings as this profile sees them: without the ones it deleted, and (not the main profile)
    with its own watched marks and resume points."""
    prof = prof if prof is not None else active()
    if not prof or not eps:
        return eps
    hidden = _hidden(prof["id"])
    out = [e for e in eps if e.get("id") not in hidden]
    if prof["main"]:
        return out
    states = _states(prof["id"])
    for e in out:
        st = states.get(e.get("id")) or {}
        e["status"] = "Watched" if st.get("watched") else "Unwatched"
        e["position"] = 0 if st.get("watched") else st.get("position", 0)
    return out


def _counts(prof: Dict[str, Any]) -> Dict[str, Dict[str, int]]:
    """show_id -> {'total', 'unwatched'} for this profile (what it deleted left out)."""
    with get_connection() as conn:
        if prof["main"]:
            rows = conn.execute("""
                SELECT e.show_id, COUNT(*) AS total, SUM(CASE WHEN e.status != 'Watched' THEN 1 ELSE 0 END) AS unwatched
                FROM episodes e
                WHERE e.id NOT IN (SELECT episode_id FROM profile_hidden WHERE profile_id = ?)
                GROUP BY e.show_id""", (prof["id"],)).fetchall()
        else:
            rows = conn.execute("""
                SELECT e.show_id, COUNT(*) AS total, SUM(CASE WHEN COALESCE(ps.watched, 0) = 0 THEN 1 ELSE 0 END) AS unwatched
                FROM episodes e LEFT JOIN profile_state ps ON ps.episode_id = e.id AND ps.profile_id = ?
                WHERE e.id NOT IN (SELECT episode_id FROM profile_hidden WHERE profile_id = ?)
                GROUP BY e.show_id""", (prof["id"], prof["id"])).fetchall()
    return {r["show_id"]: {"total": r["total"], "unwatched": r["unwatched"] or 0} for r in rows}


def shows(items: List[Dict[str, Any]], prof: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    """Shows with this profile's counts; ones whose every recording it deleted left out."""
    prof = prof if prof is not None else active()
    if not prof or not items:
        return items
    counts = _counts(prof)
    owners, mine = show_owners(), my_shows(prof)
    out = []
    for s in items:
        c = counts.get(s.get("id"))
        if c is None and (s.get("episode_count") or 0) > 0:
            continue  # all of it deleted by this profile
        if c is not None:
            s["episode_count"], s["unwatched_count"] = c["total"], c["unwatched"]
        # My shows: who set it to record, and whether it's this person's
        s["owners"] = owners.get(s.get("id"), [])
        s["mine"] = not s["owners"] or s.get("id") in mine
        out.append(s)
    return out


def show(item: Optional[Dict[str, Any]], prof: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
    """One show with this profile's counts (kept even with all of it deleted: its page is open)."""
    prof = prof if prof is not None else active()
    if not prof or not item:
        return item
    c = _counts(prof).get(item.get("id")) or {"total": 0, "unwatched": 0}
    item["episode_count"], item["unwatched_count"] = c["total"], c["unwatched"]
    item["owners"] = show_owners().get(item.get("id"), [])
    item["mine"] = not item["owners"] or item.get("id") in my_shows(prof)
    return item


def in_progress(main_list: List[Dict[str, Any]], limit: int = 20) -> List[Dict[str, Any]]:
    """Continue watching for this profile (main_list: the Tablo's, for the main profile)."""
    prof = active()
    if not prof:
        return main_list
    if prof["main"]:
        return episodes(main_list, prof)
    from .database import recording_details
    with get_connection() as conn:
        rows = conn.execute("""
            SELECT e.id, e.show_id, e.show_title, e.title, e.season_number, e.episode_number,
                   e.duration, ps.position, e.air_date, e.raw_json, s.cover_url, s.backdrop_url
            FROM profile_state ps JOIN episodes e ON e.id = ps.episode_id LEFT JOIN shows s ON s.id = e.show_id
            WHERE ps.profile_id = ? AND ps.position > ? AND COALESCE(ps.watched, 0) = 0
              AND e.id NOT IN (SELECT episode_id FROM profile_hidden WHERE profile_id = ?)
            ORDER BY ps.updated_at DESC LIMIT ?""", (prof["id"], RESUME_MIN_SECONDS, prof["id"], limit)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d.update(recording_details(d.pop("raw_json")))
        d["status"] = "Unwatched"
        out.append(d)
    return out


# ---- Writing: a profile's own watching (not the main one's: that's the Tablo's)

def set_position(profile_id: int, episode_id: str, position: int) -> None:
    with get_connection() as conn:
        conn.execute("""INSERT INTO profile_state (profile_id, episode_id, position, watched, updated_at) VALUES (?, ?, ?, 0, ?)
                        ON CONFLICT(profile_id, episode_id) DO UPDATE SET position = excluded.position, watched = 0,
                        updated_at = excluded.updated_at""", (profile_id, episode_id, int(position), _now()))
        conn.commit()


def set_watched(profile_id: int, episode_id: str, watched: bool) -> None:
    with get_connection() as conn:
        conn.execute("""INSERT INTO profile_state (profile_id, episode_id, position, watched, updated_at) VALUES (?, ?, 0, ?, ?)
                        ON CONFLICT(profile_id, episode_id) DO UPDATE SET position = 0, watched = excluded.watched,
                        updated_at = excluded.updated_at""", (profile_id, episode_id, int(watched), _now()))
        conn.commit()


def hide(profile_id: int, episode_ids: Iterable[str]) -> None:
    with get_connection() as conn:
        conn.executemany("INSERT OR IGNORE INTO profile_hidden (profile_id, episode_id, hidden_at) VALUES (?, ?, ?)",
                         [(profile_id, e, _now()) for e in episode_ids])
        conn.commit()


def unhide(profile_id: int, episode_id: str) -> bool:
    with get_connection() as conn:
        n = conn.execute("DELETE FROM profile_hidden WHERE profile_id = ? AND episode_id = ?", (profile_id, episode_id)).rowcount
        conn.commit()
    return n > 0


# ---- Who's done with a recording

def followers(show_id: str) -> List[Dict[str, Any]]:
    """The profiles that follow this show: set it to record or added it to My shows, or watched,
    started or deleted any of its recordings."""
    profiles = all_profiles()
    if len(profiles) < 2:
        return profiles
    with get_connection() as conn:
        hid = {r[0] for r in conn.execute("""SELECT DISTINCT h.profile_id FROM profile_hidden h JOIN episodes e ON e.id = h.episode_id
                                             WHERE e.show_id = ?""", (show_id,))}
        own = {r[0] for r in conn.execute("""SELECT DISTINCT ps.profile_id FROM profile_state ps JOIN episodes e ON e.id = ps.episode_id
                                             WHERE e.show_id = ? AND (ps.watched = 1 OR ps.position > ?)""", (show_id, RESUME_MIN_SECONDS))}
        own |= {r[0] for r in conn.execute("SELECT profile_id FROM profile_shows WHERE show_id = ?", (show_id,))}
        main_watches = conn.execute("""SELECT 1 FROM episodes WHERE show_id = ? AND (status = 'Watched' OR position > ?) LIMIT 1""",
                                    (show_id, RESUME_MIN_SECONDS)).fetchone() is not None
    return [p for p in profiles if p["id"] in hid or p["id"] in own or (p["main"] and main_watches)]


def not_done(episode: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Followers of the recording's show who haven't watched it or deleted it themselves."""
    eid = episode["id"]
    with get_connection() as conn:
        hid = {r[0] for r in conn.execute("SELECT profile_id FROM profile_hidden WHERE episode_id = ?", (eid,))}
        watched = {r[0] for r in conn.execute("SELECT profile_id FROM profile_state WHERE episode_id = ? AND watched = 1", (eid,))}
        row = conn.execute("SELECT status FROM episodes WHERE id = ?", (eid,)).fetchone()
    main_watched = bool(row and row["status"] == "Watched")
    return [p for p in followers(episode["show_id"])
            if p["id"] not in hid and not (p["id"] in watched or (p["main"] and main_watched))]


def hidden_in_show(profile_id: int, show_id: str) -> List[Dict[str, Any]]:
    """This profile's deleted recordings of a show still on the Tablo, and who it's waiting on."""
    with get_connection() as conn:
        rows = conn.execute("""SELECT e.id, e.show_id, e.title, e.season_number, e.episode_number, e.air_date
                               FROM profile_hidden h JOIN episodes e ON e.id = h.episode_id
                               WHERE h.profile_id = ? AND e.show_id = ? ORDER BY e.air_date DESC""", (profile_id, show_id)).fetchall()
    return [{**dict(r), "waiting_on": [p["name"] for p in not_done(dict(r))]} for r in rows]


def forget(episode_ids: Iterable[str], conn=None) -> None:
    """Recordings gone from the Tablo: their watching and deleted marks go too."""
    ids = list(episode_ids)
    if not ids:
        return

    def run(c):
        for i in range(0, len(ids), 500):
            part = ids[i:i + 500]
            marks = ",".join("?" * len(part))
            c.execute(f"DELETE FROM profile_state WHERE episode_id IN ({marks})", part)
            c.execute(f"DELETE FROM profile_hidden WHERE episode_id IN ({marks})", part)
    if conn is not None:
        run(conn)
    else:
        with get_connection() as c:
            run(c)
            c.commit()


async def delete(eps: List[Dict[str, Any]], everyone: bool = False) -> Dict[str, Any]:
    """Delete recordings as this profile: with fewer than two profiles (or everyone=True) from the
    Tablo; otherwise hidden for this profile, and from the Tablo the ones everyone following the show
    is done with. Returns deleted_ids (gone from the Tablo), hidden_ids (only for this profile, the
    Tablo keeps them), errors, and waiting_on (names, for the hidden ones)."""
    from .database import delete_episode
    from .tablo_client import tablo_manager
    prof = active()
    deleted, hidden, errors, waiting = [], [], [], set()
    if prof and not everyone:
        hide(prof["id"], [e["id"] for e in eps])
        to_delete = []
        for e in eps:
            left = not_done(e)
            if left:
                hidden.append(e["id"])
                waiting.update(p["name"] for p in left)
            else:
                to_delete.append(e)
    else:
        to_delete = list(eps)
    for e in to_delete:
        try:
            if not tablo_manager.is_authenticated:
                raise RuntimeError("Tablo device is not connected")
            if not await tablo_manager.delete_airing(e["path"]):
                raise RuntimeError("Tablo refused to delete the recording")
            delete_episode(e["id"])
            deleted.append(e["id"])
        except Exception as err:
            if prof and not everyone:
                hidden.append(e["id"])  # still hidden for this profile; deleted when next asked
            errors.append(f"{e.get('title') or 'Recording'}: {err}")
    return {"deleted_ids": deleted, "hidden_ids": hidden, "errors": errors, "waiting_on": sorted(waiting)}


# ---- My shows: who set each show to record

def show_key(title: str) -> str:
    """A show's library id from its title (as the library sync makes it)."""
    from .sync_service import slugify_show_title
    return slugify_show_title((title or "").strip())


def note_recording(title: Optional[str]) -> None:
    """This profile set (part of) a show to record: it's one of its shows. Nothing without profiles."""
    prof = active()
    if not prof or not title:
        return
    with get_connection() as conn:
        conn.execute("INSERT OR IGNORE INTO profile_shows (profile_id, show_id, added_at) VALUES (?, ?, ?)",
                     (prof["id"], show_key(title), _now()))
        conn.commit()


def set_mine(profile_id: int, show_id: str, mine: bool) -> None:
    """Add a show to this person's shows (someone else set it to record, they watch it too), or take
    it off (it stays theirs while they've watched or started any of it)."""
    with get_connection() as conn:
        if mine:
            conn.execute("INSERT OR IGNORE INTO profile_shows (profile_id, show_id, added_at) VALUES (?, ?, ?)",
                         (profile_id, show_id, _now()))
        else:
            conn.execute("DELETE FROM profile_shows WHERE profile_id = ? AND show_id = ?", (profile_id, show_id))
        conn.commit()


def show_owners() -> Dict[str, List[str]]:
    """show id -> the names of the people who set it to record (none: everyone's)."""
    names = {p["id"]: p["name"] for p in all_profiles()}
    out: Dict[str, List[str]] = {}
    with get_connection() as conn:
        for r in conn.execute("SELECT profile_id, show_id FROM profile_shows ORDER BY added_at"):
            if r["profile_id"] in names:
                out.setdefault(r["show_id"], []).append(names[r["profile_id"]])
    return out


def my_shows(prof: Dict[str, Any]) -> Set[str]:
    """Show ids that are this profile's: set to record by it, or followed (watched, started, deleted)."""
    with get_connection() as conn:
        ids = {r[0] for r in conn.execute("SELECT show_id FROM profile_shows WHERE profile_id = ?", (prof["id"],))}
        ids |= {r[0] for r in conn.execute("""SELECT DISTINCT e.show_id FROM profile_hidden h JOIN episodes e ON e.id = h.episode_id
                                              WHERE h.profile_id = ?""", (prof["id"],))}
        if prof["main"]:
            ids |= {r[0] for r in conn.execute("SELECT DISTINCT show_id FROM episodes WHERE status = 'Watched' OR position > ?",
                                               (RESUME_MIN_SECONDS,))}
        else:
            ids |= {r[0] for r in conn.execute("""SELECT DISTINCT e.show_id FROM profile_state ps JOIN episodes e ON e.id = ps.episode_id
                                                  WHERE ps.profile_id = ? AND (ps.watched = 1 OR ps.position > ?)""",
                                               (prof["id"], RESUME_MIN_SECONDS))}
    return ids


def shows_summary() -> Dict[str, Any]:
    """For pages that list shows by title (Scheduled, Coming up): who set each to record, and this
    person's. A title is this person's if its id is in mine or isn't in owners."""
    prof = active()
    if not prof:
        return {"owners": {}, "mine": []}
    return {"owners": show_owners(), "mine": sorted(my_shows(prof))}
