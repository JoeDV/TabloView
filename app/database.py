"""SQLite Database layer for Tablo Classic UI caching."""

import sqlite3
import json
import threading
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Optional, List, Dict, Any
from . import tablos

_ready: set = set()  # databases whose tables are made (init_db), by path
_ready_lock = threading.Lock()


def _connect(path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(path, timeout=15)
    conn.row_factory = sqlite3.Row
    # With the WAL journal (set in init_db) this is still safe against power loss, and much faster
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn


def get_connection() -> sqlite3.Connection:
    """The database of the Tablo this work is for (app/tablos.py). Another Tablo's has the home
    database attached for the profiles, which all Tablos share: it has no profiles table of its own,
    so "profiles" in a query is the home one's."""
    path = tablos.db_file()
    if path not in _ready:
        init_db(path)
    conn = _connect(path)
    if path != tablos.home_db():
        if tablos.home_db() not in _ready:
            init_db(tablos.home_db())
        conn.execute("ATTACH DATABASE ? AS home", (str(tablos.home_db()),))
    return conn


def init_db(path: Optional[Path] = None):
    """Make a Tablo's tables (default: the home one's), and add columns newer versions need."""
    path = Path(path or tablos.home_db())
    with _ready_lock:
        _init(path)
        _ready.add(path)


def _init(path: Path):
    home = path == tablos.home_db()
    with _connect(path) as conn:
        cursor = conn.cursor()
        # Write-ahead log: pages keep reading while a sync writes (they waited 1-4 s for it before)
        cursor.execute("PRAGMA journal_mode=WAL")
        
        # Shows table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS shows (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                category TEXT DEFAULT 'series',
                cover_url TEXT,
                backdrop_url TEXT,
                description TEXT,
                episode_count INTEGER DEFAULT 0,
                unwatched_count INTEGER DEFAULT 0,
                latest_recording_date TEXT,
                path TEXT,
                raw_json TEXT,
                updated_at TEXT
            )
        """)

        # Episodes table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS episodes (
                id TEXT PRIMARY KEY,
                show_id TEXT NOT NULL,
                show_title TEXT NOT NULL,
                path TEXT NOT NULL,
                season_number INTEGER DEFAULT 0,
                episode_number INTEGER DEFAULT 0,
                title TEXT,
                description TEXT,
                air_date TEXT,
                duration INTEGER DEFAULT 0,
                status TEXT DEFAULT 'Unwatched',
                network TEXT,
                channel_name TEXT,
                raw_json TEXT,
                updated_at TEXT,
                FOREIGN KEY (show_id) REFERENCES shows(id) ON DELETE CASCADE
            )
        """)

        # Exports table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS exports (
                job_id TEXT PRIMARY KEY,
                episode_id TEXT,
                title TEXT,
                filename TEXT,
                filepath TEXT,
                status TEXT DEFAULT 'pending',
                progress REAL DEFAULT 0.0,
                file_size INTEGER DEFAULT 0,
                error TEXT,
                created_at TEXT,
                completed_at TEXT
            )
        """)

        # Recordings of the shows set to export automatically (app/autoexport.py): each one once.
        # state: queued (job_id running or waiting), done, skipped (already recorded when it was
        # turned on), cancelled (by hand: not again), gave_up (failed AUTO_EXPORT_TRIES times)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS auto_exports (
                episode_id TEXT PRIMARY KEY,
                show_id TEXT,
                job_id TEXT,
                state TEXT,
                tries INTEGER DEFAULT 0,
                updated_at TEXT
            )
        """)

        # Metadata table (last sync, hard drive stats, etc.)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS sync_meta (
                key TEXT PRIMARY KEY,
                value TEXT,
                updated_at TEXT
            )
        """)

        # Guide Shows table (OTA broadcast guide items)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS guide_shows (
                path TEXT PRIMARY KEY,
                object_id INTEGER,
                title TEXT NOT NULL,
                category TEXT DEFAULT 'series',
                description TEXT,
                cover_url TEXT,
                backdrop_url TEXT,
                genres TEXT,
                schedule_rule TEXT DEFAULT 'none',
                airing_count INTEGER DEFAULT 0,
                scheduled_count INTEGER DEFAULT 0,
                orig_air_date TEXT,
                recordings_path TEXT,
                raw_json TEXT,
                updated_at TEXT
            )
        """)

        # Guide Airings table (all upcoming broadcast airings with qualifiers)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS guide_airings (
                path TEXT PRIMARY KEY,
                series_path TEXT,
                show_title TEXT NOT NULL,
                episode_title TEXT,
                season_number INTEGER DEFAULT 0,
                episode_number INTEGER DEFAULT 0,
                air_datetime TEXT,
                duration INTEGER DEFAULT 0,
                channel_call_sign TEXT,
                channel_network TEXT,
                qualifiers TEXT,
                is_new INTEGER DEFAULT 0,
                is_primetime INTEGER DEFAULT 0,
                is_premiere INTEGER DEFAULT 0,
                updated_at TEXT
            )
        """)

        # Commercial breaks found in recordings (app/commercials.py), by episode id.
        # status: done (breaks_json set), unreliable (show and ads couldn't be told apart), failed
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS commercials (
                episode_id TEXT PRIMARY KEY,
                status TEXT NOT NULL,
                breaks_json TEXT,
                error TEXT,
                analyzed_at TEXT
            )
        """)

        # Streaming (FAST) channels' airings for the next week, from Tablo's cloud (app/streaming.py)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS stream_airings (
                id TEXT PRIMARY KEY,
                show_id TEXT,
                show_title TEXT,
                title TEXT,
                kind TEXT,
                season_number INTEGER DEFAULT 0,
                episode_number INTEGER DEFAULT 0,
                air_datetime TEXT,
                duration INTEGER DEFAULT 0,
                description TEXT,
                genres TEXT,
                image TEXT,
                tags TEXT,
                channel_identifier TEXT,
                channel_name TEXT,
                channel_logos TEXT,
                can_record INTEGER DEFAULT 0,
                partner TEXT
            )
        """)

        # Artwork from Tablo's cloud guide, by the show's ID there (the same as the Tablo's own guide's
        # "identifier"). The Tablo's own guide can keep a stock picture long after the cloud has the
        # show's real artwork (Eternally Yours, CBS, 2026-11-21: remotes and pretzels), so the cloud's
        # wins where there is one (as in Tablo's own apps)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS cloud_art (
                show_identifier TEXT PRIMARY KEY,
                cover_url TEXT,
                backdrop_url TEXT,
                updated_at TEXT
            )
        """)

        # Recordings to watch one after another, in order (Watch list page)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS watch_list (
                episode_id TEXT PRIMARY KEY,
                sort_order INTEGER NOT NULL
            )
        """)

        # Household profiles (app/profiles.py): the first one's watching is the Tablo's own; the others'
        # watched marks and resume points are kept here, and each one's deleted recordings. The
        # profiles themselves are the same for every Tablo: only in the home database
        if home:
            cursor.execute("""
            CREATE TABLE IF NOT EXISTS profiles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                colour TEXT,
                created_at TEXT
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS profile_state (
                profile_id INTEGER NOT NULL,
                episode_id TEXT NOT NULL,
                position INTEGER DEFAULT 0,
                watched INTEGER DEFAULT 0,
                updated_at TEXT,
                PRIMARY KEY (profile_id, episode_id)
            )
        """)
        # Who set each show to record (its library id, from the title): My shows
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS profile_shows (
                profile_id INTEGER NOT NULL,
                show_id TEXT NOT NULL,
                added_at TEXT,
                PRIMARY KEY (profile_id, show_id)
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS profile_hidden (
                profile_id INTEGER NOT NULL,
                episode_id TEXT NOT NULL,
                hidden_at TEXT,
                PRIMARY KEY (profile_id, episode_id)
            )
        """)

        # Signal dropouts found in recordings the Tablo flagged as not clean (app/dropouts.py)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS dropouts (
                episode_id TEXT PRIMARY KEY,
                status TEXT NOT NULL,
                spans_json TEXT,
                analyzed_at TEXT
            )
        """)

        # How each recording turned out, kept after the recording is deleted (app/signal_health.py)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS recording_history (
                episode_id TEXT PRIMARY KEY,
                show_title TEXT,
                air_date TEXT,
                channel TEXT,
                call_sign TEXT,
                network TEXT,
                state TEXT,
                problem INTEGER DEFAULT 0,
                reason TEXT,
                updated_at TEXT
            )
        """)

        # TVmaze (app/tvmaze.py): the show each title is, and the numbers found for recordings the Tablo
        # left without them (season NULL: TVmaze had no episode that day)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS tvmaze_shows (
                title_key TEXT PRIMARY KEY,
                show_json TEXT,
                looked_at TEXT
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS tvmaze_episodes (
                episode_id TEXT PRIMARY KEY,
                season INTEGER,
                number INTEGER,
                name TEXT,
                looked_at TEXT
            )
        """)

        # Columns added after the first release (CREATE TABLE IF NOT EXISTS won't add them)
        ga_cols = {r[1] for r in cursor.execute("PRAGMA table_info(guide_airings)").fetchall()}
        if "schedule_state" not in ga_cols:
            cursor.execute("ALTER TABLE guide_airings ADD COLUMN schedule_state TEXT DEFAULT 'none'")
        if "channel_identifier" not in ga_cols:
            # Stable channel ID (e.g. S36147_029_01), same as the Live TV channel list uses
            cursor.execute("ALTER TABLE guide_airings ADD COLUMN channel_identifier TEXT")
        if "skip_reason" not in ga_cols:
            # Why the Tablo won't record it (schedule.skip_reason), e.g. not_new for a Record New series
            cursor.execute("ALTER TABLE guide_airings ADD COLUMN skip_reason TEXT")
        st_cols = {r[1] for r in cursor.execute("PRAGMA table_info(stream_airings)").fetchall()}
        if "channel_number" not in st_cols:
            cursor.execute("ALTER TABLE stream_airings ADD COLUMN channel_number TEXT")
        ep_cols = {r[1] for r in cursor.execute("PRAGMA table_info(episodes)").fetchall()}
        if "position" not in ep_cols:
            # Resume point in seconds, as stored on the Tablo (user_info.position)
            cursor.execute("ALTER TABLE episodes ADD COLUMN position INTEGER DEFAULT 0")
        cm_cols = {r[1] for r in cursor.execute("PRAGMA table_info(commercials)").fetchall()}
        if "method" not in cm_cols:
            # Which detector found the breaks (app/commercials.py METHOD); older ones are redone
            cursor.execute("ALTER TABLE commercials ADD COLUMN method INTEGER DEFAULT 1")
        if "by_claude" not in cm_cols:
            # The breaks came from Claude reading the previews (app/claude_ads.py), not the finder alone
            cursor.execute("ALTER TABLE commercials ADD COLUMN by_claude INTEGER DEFAULT 0")
        if "claude_failed" not in cm_cols:
            # Times Claude couldn't be asked about this recording (the finder's breaks kept meanwhile)
            cursor.execute("ALTER TABLE commercials ADD COLUMN claude_failed INTEGER DEFAULT 0")
        if "not_breaks_json" not in cm_cols:
            # Spans the viewer said were the show (Undo after a skip): never skipped again, whatever is found
            cursor.execute("ALTER TABLE commercials ADD COLUMN not_breaks_json TEXT")
        if "found_by" not in cm_cols:
            # How the breaks were found: logo, colour (no usable logo) or claude; NULL from before 1.3.3
            cursor.execute("ALTER TABLE commercials ADD COLUMN found_by TEXT")
        if "tries" not in cm_cols:
            # Failures in a row on this recording (a failed one is tried again, 3 tries in all)
            cursor.execute("ALTER TABLE commercials ADD COLUMN tries INTEGER DEFAULT 0")

        # Indexes
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_episodes_show_id ON episodes(show_id)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_episodes_air_date ON episodes(air_date)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_shows_latest_rec ON shows(latest_recording_date)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_shows_title ON shows(title)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_guide_shows_title ON guide_shows(title)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_guide_shows_rule ON guide_shows(schedule_rule)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_guide_shows_cat ON guide_shows(category)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_ga_series_path ON guide_airings(series_path)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_ga_air_datetime ON guide_airings(air_datetime)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_ga_primetime_new ON guide_airings(is_new, is_primetime)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_ga_premiere ON guide_airings(is_premiere)")
        # What's on a channel now (tuner list), what will record (Scheduled), a streaming show's airings
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_ga_channel ON guide_airings(channel_identifier, air_datetime)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_ga_state ON guide_airings(schedule_state)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_sa_show ON stream_airings(show_id)")
        conn.commit()


def get_sync_meta(key: str) -> Optional[str]:
    with get_connection() as conn:
        row = conn.execute("SELECT value FROM sync_meta WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else None


def set_sync_meta(key: str, value: str):
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute("""
            INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        """, (key, value, now))
        conn.commit()


def _raw_dict(raw: Any) -> Dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    try:
        d = json.loads(raw or "{}")
        return d if isinstance(d, dict) else {}
    except (TypeError, ValueError):
        return {}


def _jx(column: str, key: str) -> str:
    """json_extract that gives NULL for a row whose raw_json isn't JSON (a few guide entries' is empty,
    and json_extract stops the whole statement with "malformed JSON" on one)."""
    return f"(CASE WHEN json_valid({column}) THEN json_extract({column}, '$.{key}') END)"


def _art_for_identifier(conn, identifier: Optional[str]) -> Optional[Any]:
    if not identifier:
        return None
    return conn.execute("SELECT cover_url, backdrop_url FROM cloud_art WHERE show_identifier = ?", (identifier,)).fetchone()


def _art_for_guide_path(conn, guide_path: Optional[str]) -> Optional[Any]:
    """Cloud artwork for a recorded show, through its guide entry (whose identifier the cloud uses)."""
    if not guide_path:
        return None
    return conn.execute(f"""
        SELECT c.cover_url, c.backdrop_url FROM guide_shows g
        JOIN cloud_art c ON c.show_identifier = {_jx('g.raw_json', 'identifier')}
        WHERE g.path = ?
    """, (guide_path,)).fetchone()


def save_cloud_art(art: Dict[str, Dict[str, Optional[str]]]) -> int:
    """Keep the cloud guide's artwork ({show identifier: {cover_url, backdrop_url}}) and put it on the
    guide entries and recorded shows it belongs to. Entries stay when a show stops airing, so a
    recorded show keeps its artwork. Returns how many guide entries and shows changed."""
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.executemany("""
            INSERT INTO cloud_art (show_identifier, cover_url, backdrop_url, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(show_identifier) DO UPDATE SET
                cover_url = COALESCE(excluded.cover_url, cloud_art.cover_url),
                backdrop_url = COALESCE(excluded.backdrop_url, cloud_art.backdrop_url),
                updated_at = excluded.updated_at
        """, [(i, a.get("cover_url"), a.get("backdrop_url"), now) for i, a in art.items()])
        changed = conn.execute(f"""
            UPDATE guide_shows SET
                cover_url = COALESCE((SELECT c.cover_url FROM cloud_art c WHERE c.show_identifier = {_jx('guide_shows.raw_json', 'identifier')}), cover_url),
                backdrop_url = COALESCE((SELECT c.backdrop_url FROM cloud_art c WHERE c.show_identifier = {_jx('guide_shows.raw_json', 'identifier')}), backdrop_url)
            WHERE {_jx('raw_json', 'identifier')} IN (SELECT show_identifier FROM cloud_art)
        """).rowcount
        changed += conn.execute(f"""
            UPDATE shows SET
                cover_url = COALESCE((SELECT c.cover_url FROM guide_shows g JOIN cloud_art c ON c.show_identifier = {_jx('g.raw_json', 'identifier')}
                                      WHERE g.path = {_jx('shows.raw_json', 'guide_path')}), cover_url),
                backdrop_url = COALESCE((SELECT c.backdrop_url FROM guide_shows g JOIN cloud_art c ON c.show_identifier = {_jx('g.raw_json', 'identifier')}
                                         WHERE g.path = {_jx('shows.raw_json', 'guide_path')}), backdrop_url)
            WHERE {_jx('raw_json', 'guide_path')} IN (
                SELECT g.path FROM guide_shows g JOIN cloud_art c ON c.show_identifier = {_jx('g.raw_json', 'identifier')})
        """).rowcount
        conn.commit()
    return changed


def _in_transaction(write, conn=None) -> None:
    """Run write(conn) on the given connection (a batch: the caller commits), or on a new one."""
    if conn is not None:
        write(conn)
        return
    with get_connection() as own:
        write(own)
        own.commit()


def save_library(shows: List[Dict[str, Any]], episodes: List[Dict[str, Any]]) -> None:
    """A library sync's shows and recordings in one transaction (one commit, not one per row: a big
    library took seconds, on the server's main loop)."""
    with get_connection() as conn:
        for s in shows:
            upsert_show(s, conn)
        for e in episodes:
            upsert_episode(e, conn)
        conn.commit()


def save_guide_shows(items: List[Dict[str, Any]]) -> None:
    """A guide sync's shows in one transaction."""
    with get_connection() as conn:
        for d in items:
            upsert_guide_show(d, conn)
        conn.commit()


def upsert_show(show_data: Dict[str, Any], conn=None):
    _in_transaction(lambda c: _upsert_show(c, show_data), conn)


def _upsert_show(conn, show_data: Dict[str, Any]):
    now = datetime.now(timezone.utc).isoformat()
    raw = json.dumps(show_data.get("raw_json", {})) if isinstance(show_data.get("raw_json"), (dict, list)) else show_data.get("raw_json", "")
    # The cloud guide's artwork wins over the Tablo's own (see cloud_art)
    art = _art_for_guide_path(conn, _raw_dict(show_data.get("raw_json")).get("guide_path"))
    if art:
        show_data = {**show_data, "cover_url": art["cover_url"] or show_data.get("cover_url"),
                     "backdrop_url": art["backdrop_url"] or show_data.get("backdrop_url")}
    conn.execute("""
        INSERT INTO shows (
            id, title, category, cover_url, backdrop_url, description,
            episode_count, unwatched_count, latest_recording_date, path, raw_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            category = excluded.category,
            cover_url = COALESCE(excluded.cover_url, shows.cover_url),
            backdrop_url = COALESCE(excluded.backdrop_url, shows.backdrop_url),
            description = COALESCE(excluded.description, shows.description),
            episode_count = excluded.episode_count,
            unwatched_count = excluded.unwatched_count,
            latest_recording_date = excluded.latest_recording_date,
            path = excluded.path,
            raw_json = excluded.raw_json,
            updated_at = excluded.updated_at
    """, (
        show_data["id"],
        show_data["title"],
        show_data.get("category", "series"),
        show_data.get("cover_url"),
        show_data.get("backdrop_url"),
        show_data.get("description", ""),
        show_data.get("episode_count", 0),
        show_data.get("unwatched_count", 0),
        show_data.get("latest_recording_date", ""),
        show_data.get("path", ""),
        raw,
        now
    ))


def upsert_episode(ep_data: Dict[str, Any], conn=None):
    _in_transaction(lambda c: _upsert_episode(c, ep_data), conn)


def _upsert_episode(conn, ep_data: Dict[str, Any]):
    now = datetime.now(timezone.utc).isoformat()
    raw = json.dumps(ep_data.get("raw_json", {})) if isinstance(ep_data.get("raw_json"), (dict, list)) else ep_data.get("raw_json", "")
    conn.execute("""
        INSERT INTO episodes (
            id, show_id, show_title, path, season_number, episode_number,
            title, description, air_date, duration, status, network, channel_name, raw_json, updated_at,
            position
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            position = excluded.position,
            show_id = excluded.show_id,
            show_title = excluded.show_title,
            path = excluded.path,
            season_number = excluded.season_number,
            episode_number = excluded.episode_number,
            title = excluded.title,
            description = excluded.description,
            air_date = excluded.air_date,
            duration = excluded.duration,
            status = excluded.status,
            network = excluded.network,
            channel_name = excluded.channel_name,
            raw_json = excluded.raw_json,
            updated_at = excluded.updated_at
    """, (
        ep_data["id"],
        ep_data["show_id"],
        ep_data["show_title"],
        ep_data["path"],
        ep_data.get("season_number", 0),
        ep_data.get("episode_number", 0),
        ep_data.get("title", ""),
        ep_data.get("description", ""),
        ep_data.get("air_date", ""),
        ep_data.get("duration", 0),
        ep_data.get("status", "Unwatched"),
        ep_data.get("network", ""),
        ep_data.get("channel_name", ""),
        raw,
        now,
        int(ep_data.get("position") or 0),
    ))


def get_shows(
    category: Optional[str] = None,
    search: Optional[str] = None,
    sort_by: str = "recent"
) -> List[Dict[str, Any]]:
    query = "SELECT * FROM shows WHERE episode_count > 0"
    params = []

    if category and category.lower() != "all":
        query += " AND category = ?"
        params.append(category.lower())

    if search and search.strip():
        query += " AND title LIKE ?"
        params.append(f"%{search.strip()}%")

    if sort_by == "alphabetical":
        query += f" ORDER BY {sort_title('title')} ASC"
    elif sort_by == "episodes":
        query += " ORDER BY episode_count DESC, title COLLATE NOCASE ASC"
    else:  # recent default
        query += " ORDER BY latest_recording_date DESC, title COLLATE NOCASE ASC"

    with get_connection() as conn:
        shows = [dict(r) for r in conn.execute(query, params).fetchall()]
        incomplete: Dict[str, int] = {}
        recording: set = set()  # shows with a recording still in progress (a tag on the card)
        for r in conn.execute("SELECT show_id, raw_json FROM episodes").fetchall():
            details = recording_details(r["raw_json"])
            if details["incomplete"]:
                incomplete[r["show_id"]] = incomplete.get(r["show_id"], 0) + 1
            if details["recording_state"] == "recording":
                recording.add(r["show_id"])
    for s in shows:
        s["incomplete_count"] = incomplete.get(s["id"], 0)
        s["recording_now"] = s["id"] in recording
    return shows


def get_show_by_id(show_id: str) -> Optional[Dict[str, Any]]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM shows WHERE id = ?", (show_id,)).fetchone()
        return dict(row) if row else None


# A finished recording that stopped more than this many seconds before the show's scheduled end
SHORT_RECORDING_SECONDS = 60


def recordings_past_end(grace: int = 90) -> List[datetime]:
    """When recordings the library still has as recording were scheduled to end (plus `grace`
    seconds), for those whose end has passed: the next sync shows them finished."""
    now = datetime.now(timezone.utc)
    with get_connection() as conn:
        rows = conn.execute("""
            SELECT air_date, duration, raw_json FROM episodes
            WHERE json_extract(raw_json, '$.video_details.state') = 'recording'
        """).fetchall()
    ends = []
    for r in rows:
        try:
            start = datetime.fromisoformat(str(r["air_date"]).replace("Z", "+00:00"))
        except ValueError:
            continue
        # Recording times of its own (a later end for a game running long) move the end too
        later = planned_offsets(r["raw_json"])["end"]
        end = start + timedelta(seconds=int(r["duration"] or 0) + later + grace)
        if end <= now:
            ends.append(end)
    return ends


def _raw(raw_json: Any) -> Dict[str, Any]:
    try:
        return (json.loads(raw_json or "{}") if isinstance(raw_json, str) else (raw_json or {})) or {}
    except (TypeError, ValueError):
        return {}


def planned_offsets(raw_json: Any) -> Dict[str, int]:
    """A recording's own times (video_details.airing_offsets: start 0, end 1800 = 30 minutes past the
    guide's end), or 0, 0 when it follows the guide."""
    o = (_raw(raw_json).get("video_details") or {}).get("airing_offsets") or {}
    if o.get("source", "none") == "none":
        return {"start": 0, "end": 0}
    return {"start": int(o.get("start") or 0), "end": int(o.get("end") or 0)}


# The Tablo starts a recording 15 s early and runs it about 60 s past its end
RECORDING_PAD = 75


def recording_details(raw_json: Any) -> Dict[str, Any]:
    """Fields from the Tablo's own recording object (kept in raw_json at sync)."""
    try:
        raw = json.loads(raw_json or "{}") if isinstance(raw_json, str) else (raw_json or {})
    except (TypeError, ValueError):
        raw = {}
    vd = raw.get("video_details") or {}
    state = vd.get("state")
    length = int(vd.get("duration") or 0) or None
    o = planned_offsets(raw)
    planned = int((raw.get("airing_details") or {}).get("duration") or 0)
    if state == "recording":
        length = planned - o["start"] + o["end"] + RECORDING_PAD if planned else None
    # recorded_offsets.end: seconds past the scheduled end (negative = stopped early)
    ended_early = -int((vd.get("recorded_offsets") or {}).get("end") or 0)
    snap = (raw.get("snapshot_image") or {}).get("image_id")
    channel = ((raw.get("airing_details") or {}).get("channel") or {}).get("channel") or {}
    return {
        # The same identifier live TV uses for the channel (the player's picture shape is per channel)
        "channel_identifier": channel.get("channel_identifier"),
        "recording_state": state,
        "recording_error": vd.get("error"),
        "actual_duration": vd.get("duration"),
        # How long the player's timeline is: what was recorded, or, while it's still recording (the
        # Tablo says 0 then), the time it's set to record, with its own times. Without them a game
        # recorded 30 minutes past the guide's end stopped at the guide's end in the player
        # (Scandy, 2026-12-05)
        "length": length,
        # The guide's length with its own times (a 2-hour game ending 30 minutes late: 2.5 hours), for
        # lists; None when it has none
        "planned_length": planned - o["start"] + o["end"] if planned and (o["start"] or o["end"]) else None,
        "ended_early": ended_early if state == "finished" and ended_early > SHORT_RECORDING_SECONDS else 0,
        "incomplete": state == "failed" or (state == "finished" and ended_early > SHORT_RECORDING_SECONDS),
        "protected": bool((raw.get("user_info") or {}).get("protected")),
        "snapshot_url": f"/api/images/{snap}" if str(snap or "").isdigit() else None,
        # Where the program itself starts: the Tablo begins recording a little early
        "program_start": max(0, int(vd.get("seek") or 0)),
    }


def update_episode_raw(path: str, raw: Dict[str, Any]) -> None:
    """The recording as the Tablo has it now (read when it's played), in the cached copy."""
    with get_connection() as conn:
        conn.execute("UPDATE episodes SET raw_json = ? WHERE path = ?", (json.dumps(raw), path))
        conn.commit()


def get_episodes_by_show(show_id: str) -> List[Dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute("""
            SELECT * FROM episodes
            WHERE show_id = ?
            ORDER BY
                CASE WHEN season_number > 0 THEN season_number ELSE 9999 END ASC,
                CASE WHEN episode_number > 0 THEN episode_number ELSE 9999 END ASC,
                air_date ASC
        """, (show_id,)).fetchall()
        return [{**dict(r), **recording_details(r["raw_json"])} for r in rows]


def get_episode_by_id(episode_id: str) -> Optional[Dict[str, Any]]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM episodes WHERE id = ? OR path = ?", (episode_id, episode_id)).fetchone()
        return {**dict(row), **recording_details(row["raw_json"])} if row else None


def set_episode_progress(episode_id: str, position: Optional[int] = None, watched: Optional[bool] = None):
    """Mirror a watched/position change made on the Tablo into the cache and refresh show counts."""
    with get_connection() as conn:
        row = conn.execute("SELECT show_id FROM episodes WHERE id = ?", (episode_id,)).fetchone()
        if not row:
            return
        if position is not None:
            # On the Tablo, saving a position also marks the recording unwatched
            conn.execute("UPDATE episodes SET position = ?, status = 'Unwatched' WHERE id = ?", (int(position), episode_id))
        if watched is not None:
            conn.execute("UPDATE episodes SET status = ? WHERE id = ?", ("Watched" if watched else "Unwatched", episode_id))
        conn.commit()
    recalculate_show_stats(row["show_id"])


def _patch_raw(table: str, row_id: str, change) -> None:
    """Apply change(raw_dict) to a cached Tablo object, so the UI reflects an edit before the next sync."""
    with get_connection() as conn:
        row = conn.execute(f"SELECT raw_json FROM {table} WHERE id = ?", (row_id,)).fetchone()
        if not row:
            return
        try:
            raw = json.loads(row["raw_json"] or "{}")
        except ValueError:
            raw = {}
        change(raw)
        conn.execute(f"UPDATE {table} SET raw_json = ? WHERE id = ?", (json.dumps(raw), row_id))
        conn.commit()


def set_episode_protected(episode_id: str, protected: bool) -> None:
    _patch_raw("episodes", episode_id, lambda raw: raw.setdefault("user_info", {}).update(protected=protected))


def show_keep(show: Optional[Dict[str, Any]]) -> Optional[int]:
    """The Tablo's keep rule for a recorded series: how many of the newest recordings it keeps (None = all)."""
    try:
        raw = json.loads((show or {}).get("raw_json") or "{}")
    except (TypeError, ValueError):
        return None
    keep = raw.get("keep") or {}
    return int(keep["count"]) if keep.get("rule") == "count" and keep.get("count") else None


def set_show_keep(show_id: str, keep: Dict[str, Any]) -> None:
    _patch_raw("shows", show_id, lambda raw: raw.update(keep=keep))


def save_commercials(episode_id: str, status: str, breaks: Optional[List[Dict[str, float]]] = None,
                     error: Optional[str] = None, method: int = 1, by_claude: bool = False,
                     found_by: Optional[str] = None, claude_failed: Optional[bool] = None) -> None:
    """claude_failed: True adds one to the count of Claude's failures on this recording, False clears
    it (Claude answered, or there's no key), None leaves it."""
    with get_connection() as conn:
        conn.execute("""
            INSERT INTO commercials (episode_id, status, breaks_json, error, analyzed_at, method, by_claude, found_by, claude_failed, tries)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'failed' THEN 1 ELSE 0 END)
            ON CONFLICT(episode_id) DO UPDATE SET status = excluded.status, breaks_json = excluded.breaks_json,
                error = excluded.error, analyzed_at = excluded.analyzed_at, method = excluded.method,
                by_claude = excluded.by_claude, found_by = excluded.found_by,
                tries = CASE WHEN excluded.status = 'failed' THEN COALESCE(commercials.tries, 0) + 1 ELSE 0 END,
                claude_failed = CASE WHEN ? IS NULL THEN commercials.claude_failed
                                     WHEN ? = 1 THEN COALESCE(commercials.claude_failed, 0) + 1 ELSE 0 END
        """, (episode_id, status, json.dumps(breaks) if breaks is not None else None, error,
              datetime.now(timezone.utc).isoformat(), method, int(by_claude), found_by, int(bool(claude_failed)), status,
              None if claude_failed is None else int(claude_failed), None if claude_failed is None else int(claude_failed)))
        conn.commit()


def get_commercials(episode_ids: Optional[List[str]] = None) -> Dict[str, Dict[str, Any]]:
    """episode_id -> {'status', 'breaks', 'error', 'by_claude'}."""
    with get_connection() as conn:
        if episode_ids is None:
            rows = conn.execute("SELECT * FROM commercials").fetchall()
        else:
            marks = ",".join("?" * len(episode_ids)) or "''"
            rows = conn.execute(f"SELECT * FROM commercials WHERE episode_id IN ({marks})", episode_ids).fetchall()
    return {r["episode_id"]: {"status": r["status"],
                              "breaks": _without_not_breaks(json.loads(r["breaks_json"]) if r["breaks_json"] else [],
                                                            json.loads(r["not_breaks_json"]) if r["not_breaks_json"] else []),
                              "error": r["error"], "by_claude": bool(r["by_claude"]), "found_by": r["found_by"],
                              "claude_failed": r["claude_failed"] or 0, "analyzed_at": r["analyzed_at"]} for r in rows}


def _without_not_breaks(breaks: List[Dict[str, float]], not_breaks: List[List[float]]) -> List[Dict[str, float]]:
    """Leave out breaks that are mostly a span the viewer said was the show."""
    def overlap(b: Dict[str, float], span: List[float]) -> float:
        return max(0.0, min(b["end"], span[1]) - max(b["start"], span[0]))
    return [b for b in breaks if not any(overlap(b, n) > (b["end"] - b["start"]) / 2 for n in not_breaks)]


def add_not_a_break(episode_id: str, start: float, end: float) -> None:
    """The viewer says start-end was the show (Undo after a skip)."""
    with get_connection() as conn:
        row = conn.execute("SELECT not_breaks_json FROM commercials WHERE episode_id = ?", (episode_id,)).fetchone()
        if not row:
            return
        spans = json.loads(row["not_breaks_json"]) if row["not_breaks_json"] else []
        spans.append([round(start, 1), round(end, 1)])
        conn.execute("UPDATE commercials SET not_breaks_json = ? WHERE episode_id = ?", (json.dumps(spans[-50:]), episode_id))
        conn.commit()


def get_watched_episodes() -> List[Dict[str, Any]]:
    """Every watched recording, for the automatic cleanup."""
    with get_connection() as conn:
        rows = conn.execute("""
            SELECT id, show_id, show_title, title, season_number, episode_number, path, raw_json
            FROM episodes WHERE status = 'Watched'
        """).fetchall()
    result = []
    for r in rows:
        d = dict(r)
        d["protected"] = recording_details(d.pop("raw_json"))["protected"]
        result.append(d)
    return result


def get_incomplete_recordings() -> List[Dict[str, Any]]:
    """Recordings that failed or stopped early (see recording_details), newest first."""
    with get_connection() as conn:
        rows = conn.execute("""
            SELECT id, show_title, title, season_number, episode_number, duration, air_date, raw_json
            FROM episodes ORDER BY air_date DESC
        """).fetchall()
    result = []
    for r in rows:
        d = dict(r)
        d.update(recording_details(d.pop("raw_json")))
        if d["incomplete"]:
            result.append(d)
    return result


def get_storage_by_show() -> List[Dict[str, Any]]:
    """Space per recorded show, biggest first, from each recording's size as the Tablo reports it
    (video_details.size, in bytes). These sizes don't add up to the drive's usage figure, so callers
    should treat them as each show's share rather than exact amounts."""
    shows: Dict[str, Dict[str, Any]] = {}
    with get_connection() as conn:
        rows = conn.execute("""
            SELECT e.show_id, e.status, e.air_date, e.raw_json, s.title, s.cover_url, s.backdrop_url
            FROM episodes e JOIN shows s ON s.id = e.show_id
        """).fetchall()
    for r in rows:
        try:
            raw = json.loads(r["raw_json"] or "{}")
        except ValueError:
            raw = {}
        size = int((raw.get("video_details") or {}).get("size") or 0)
        s = shows.setdefault(r["show_id"], {
            "show_id": r["show_id"], "title": r["title"], "cover_url": r["cover_url"] or r["backdrop_url"],
            "count": 0, "bytes": 0, "watched_count": 0, "watched_bytes": 0, "protected_watched": 0,
        })
        s["count"] += 1
        s["bytes"] += size
        if r["status"] == "Watched":
            if (raw.get("user_info") or {}).get("protected"):
                s["protected_watched"] += 1
            else:
                s["watched_count"] += 1
                s["watched_bytes"] += size
    return sorted(shows.values(), key=lambda s: s["bytes"], reverse=True)


# The player and episode pages only offer to resume past this (static/app.js: position > 30)
RESUME_MIN_SECONDS = 30


def get_in_progress_episodes(limit: int = 20) -> List[Dict[str, Any]]:
    """Partly watched recordings (resume point saved, not finished), newest airing first.
    (The Tablo doesn't record when something was last watched, so air date is the best order.)
    A resume point counts from RESUME_MIN_SECONDS, as everywhere else: a recording started and
    stopped at once (2 s) showed here as "1h left" while its own page said Unwatched."""
    with get_connection() as conn:
        rows = conn.execute("""
            SELECT e.id, e.show_id, e.show_title, e.title, e.season_number, e.episode_number,
                   e.duration, e.position, e.air_date, e.raw_json, s.cover_url, s.backdrop_url
            FROM episodes e LEFT JOIN shows s ON s.id = e.show_id
            WHERE e.position > ? AND e.status != 'Watched'
            ORDER BY e.air_date DESC
            LIMIT ?
        """, (RESUME_MIN_SECONDS, limit)).fetchall()
        result = []
        for r in rows:
            d = dict(r)
            d.update(recording_details(d.pop("raw_json")))
            result.append(d)
        return result


def airing_on_now(channel_identifier: str) -> Optional[Dict[str, Any]]:
    """The guide's airing on this antenna channel right now: show and episode title."""
    with get_connection() as conn:
        row = conn.execute("""
            SELECT show_title, episode_title, season_number, episode_number FROM guide_airings
            WHERE channel_identifier = ? AND datetime(air_datetime) <= datetime('now')
              AND datetime(air_datetime, '+' || duration || ' seconds') > datetime('now')
            ORDER BY air_datetime DESC LIMIT 1
        """, (channel_identifier,)).fetchone()
    return dict(row) if row else None


def get_watch_list() -> List[Dict[str, Any]]:
    """The Watch list's recordings in order. Ones deleted since they were added drop off."""
    with get_connection() as conn:
        conn.execute("DELETE FROM watch_list WHERE episode_id NOT IN (SELECT id FROM episodes)")
        conn.commit()
        rows = conn.execute("""
            SELECT e.*, COALESCE(s.backdrop_url, s.cover_url) AS show_art FROM watch_list w
            JOIN episodes e ON e.id = w.episode_id LEFT JOIN shows s ON s.id = e.show_id
            ORDER BY w.sort_order
        """).fetchall()
    return [{**dict(r), **recording_details(r["raw_json"])} for r in rows]


def add_to_watch_list(episode_ids: List[str]) -> int:
    """Add recordings to the end of the Watch list (ones already on it stay where they are).
    Returns how many were added."""
    with get_connection() as conn:
        known = {r[0] for r in conn.execute("SELECT id FROM episodes").fetchall()}
        listed = {r[0] for r in conn.execute("SELECT episode_id FROM watch_list").fetchall()}
        last = conn.execute("SELECT COALESCE(MAX(sort_order), 0) FROM watch_list").fetchone()[0]
        new = [i for i in dict.fromkeys(episode_ids) if i in known and i not in listed]
        conn.executemany("INSERT INTO watch_list (episode_id, sort_order) VALUES (?, ?)",
                         [(i, last + n + 1) for n, i in enumerate(new)])
        conn.commit()
    return len(new)


def set_watch_list(episode_ids: List[str]) -> None:
    """Replace the Watch list with these recordings, in this order (reordering, removing)."""
    with get_connection() as conn:
        conn.execute("DELETE FROM watch_list")
        conn.executemany("INSERT INTO watch_list (episode_id, sort_order) VALUES (?, ?)",
                         [(i, n) for n, i in enumerate(dict.fromkeys(episode_ids), start=1)])
        conn.commit()


def remove_from_watch_list(episode_id: str) -> None:
    with get_connection() as conn:
        conn.execute("DELETE FROM watch_list WHERE episode_id = ?", (episode_id,))
        conn.commit()


def delete_episode(episode_id: str) -> Optional[str]:
    """Delete episode from db and return its show_id to recalculate stats."""
    with get_connection() as conn:
        row = conn.execute("SELECT show_id FROM episodes WHERE id = ? OR path = ?", (episode_id, episode_id)).fetchone()
        if not row:
            return None
        show_id = row["show_id"]
        ids = [r[0] for r in conn.execute("SELECT id FROM episodes WHERE id = ? OR path = ?", (episode_id, episode_id))]
        conn.execute("DELETE FROM episodes WHERE id = ? OR path = ?", (episode_id, episode_id))
        from .profiles import forget
        forget(ids, conn)
        conn.commit()
        recalculate_show_stats(show_id)
        return show_id


def recalculate_show_stats(show_id: str):
    """Update show's episode_count, unwatched_count, and latest_recording_date."""
    with get_connection() as conn:
        stats = conn.execute("""
            SELECT 
                COUNT(*) as total_count,
                SUM(CASE WHEN status != 'Watched' THEN 1 ELSE 0 END) as unwatched_count,
                MAX(air_date) as latest_date
            FROM episodes
            WHERE show_id = ?
        """, (show_id,)).fetchone()

        total = stats["total_count"] if stats else 0
        unwatched = stats["unwatched_count"] if stats else 0
        latest = stats["latest_date"] if stats else ""

        if total == 0:
            conn.execute("UPDATE shows SET episode_count = 0, unwatched_count = 0 WHERE id = ?", (show_id,))
        else:
            conn.execute("""
                UPDATE shows 
                SET episode_count = ?, unwatched_count = ?, latest_recording_date = COALESCE(?, latest_recording_date)
                WHERE id = ?
            """, (total, unwatched, latest, show_id))
        conn.commit()


def prune_obsolete_shows_and_episodes(valid_show_ids: List[str], valid_ep_ids: List[str]):
    """Remove any shows or episodes from the cache that are no longer present on the Tablo DVR (all of
    them when the lists are empty: the caller decides when an empty answer can be trusted)."""
    with get_connection() as conn:
        placeholders_s = ",".join("?" * len(valid_show_ids)) or "''"
        conn.execute(f"DELETE FROM shows WHERE id NOT IN ({placeholders_s})", valid_show_ids)
        placeholders_e = ",".join("?" * len(valid_ep_ids)) or "''"
        conn.execute(f"DELETE FROM episodes WHERE id NOT IN ({placeholders_e})", valid_ep_ids)
        # Profiles' watching of recordings gone from the Tablo
        conn.execute("DELETE FROM profile_state WHERE episode_id NOT IN (SELECT id FROM episodes)")
        conn.execute("DELETE FROM profile_hidden WHERE episode_id NOT IN (SELECT id FROM episodes)")
        conn.commit()


def save_export_job(job: Dict[str, Any]):
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute("""
            INSERT INTO exports (
                job_id, episode_id, title, filename, filepath, status, progress, file_size, error, created_at, completed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(job_id) DO UPDATE SET
                status = excluded.status,
                progress = excluded.progress,
                file_size = excluded.file_size,
                error = excluded.error,
                completed_at = excluded.completed_at,
                filename = COALESCE(NULLIF(excluded.filename, ''), exports.filename),
                filepath = COALESCE(NULLIF(excluded.filepath, ''), exports.filepath)
        """, (
            job["job_id"],
            job.get("episode_id", ""),
            job.get("title", ""),
            job.get("filename", ""),
            job.get("filepath", ""),
            job.get("status", "pending"),
            job.get("progress", 0.0),
            job.get("file_size", 0),
            job.get("error", None),
            job.get("created_at", now),
            job.get("completed_at", None)
        ))
        conn.commit()


def delete_export_job(job_id: str):
    with get_connection() as conn:
        conn.execute("DELETE FROM exports WHERE job_id = ?", (job_id,))
        conn.commit()


def fail_interrupted_exports() -> List[Dict[str, Any]]:
    """At start-up: exports that were running or waiting when TabloView last closed can't carry on
    (nothing resumes them), so mark them interrupted. They used to sit at "Exporting 97%" or
    "Waiting" for good, even after a reboot. Returns the jobs changed."""
    with get_connection() as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT * FROM exports WHERE status IN ('pending', 'downloading')").fetchall()]
        conn.execute("""
            UPDATE exports SET status = 'failed', completed_at = ?,
                error = 'Interrupted: TabloView was closed before it finished. Export it again.'
            WHERE status IN ('pending', 'downloading')
        """, (datetime.now(timezone.utc).isoformat(),))
        conn.commit()
    return rows


def active_export_paths() -> List[str]:
    """Where exports still waiting or running will be saved."""
    with get_connection() as conn:
        return [r[0] for r in conn.execute("SELECT filepath FROM exports WHERE status IN ('pending', 'downloading')").fetchall() if r[0]]


def sort_title(column: str) -> str:
    """SQL for sorting titles A to Z as a library does: "The Addams Family" with the A's, "A Time to
    Kill" with the T's (a forum request)."""
    return (f"(CASE WHEN {column} LIKE 'the %' THEN substr({column}, 5) WHEN {column} LIKE 'an %' THEN substr({column}, 4) "
            f"WHEN {column} LIKE 'a %' THEN substr({column}, 3) ELSE {column} END) COLLATE NOCASE")


def get_export_job(job_id: str) -> Optional[Dict[str, Any]]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM exports WHERE job_id = ?", (job_id,)).fetchone()
        return dict(row) if row else None


def get_auto_exports(show_ids: Optional[List[str]] = None) -> Dict[str, Dict[str, Any]]:
    """Automatic-export records by episode ID (of these shows, or all)."""
    with get_connection() as conn:
        if show_ids is None:
            rows = conn.execute("SELECT * FROM auto_exports").fetchall()
        else:
            marks = ",".join("?" * len(show_ids)) or "''"
            rows = conn.execute(f"SELECT * FROM auto_exports WHERE show_id IN ({marks})", show_ids).fetchall()
        return {r["episode_id"]: dict(r) for r in rows}


def save_auto_export(episode_id: str, show_id: str, state: str, job_id: Optional[str] = None, tries: Optional[int] = None):
    with get_connection() as conn:
        conn.execute("""
            INSERT INTO auto_exports (episode_id, show_id, job_id, state, tries, updated_at)
            VALUES (?, ?, ?, ?, COALESCE(?, 0), ?)
            ON CONFLICT(episode_id) DO UPDATE SET
                show_id = excluded.show_id, state = excluded.state,
                job_id = COALESCE(excluded.job_id, auto_exports.job_id),
                tries = COALESCE(?, auto_exports.tries), updated_at = excluded.updated_at
        """, (episode_id, show_id, job_id, state, tries, datetime.now(timezone.utc).isoformat(), tries))
        conn.commit()


def get_export_jobs() -> List[Dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM exports ORDER BY created_at DESC LIMIT 50").fetchall()
        return [dict(r) for r in rows]


# ---------------------------------------------------------------------------
# Guide Shows Database Functions
# ---------------------------------------------------------------------------

def upsert_guide_show(data: Dict[str, Any], conn=None):
    _in_transaction(lambda c: _upsert_guide_show(c, data), conn)


def _upsert_guide_show(conn, data: Dict[str, Any]):
    now = datetime.now(timezone.utc).isoformat()
    raw = json.dumps(data.get("raw_json", {})) if isinstance(data.get("raw_json"), (dict, list)) else data.get("raw_json", "")
    genres_val = json.dumps(data.get("genres", [])) if isinstance(data.get("genres"), list) else str(data.get("genres", "[]"))
    # The cloud guide's artwork wins over the Tablo's own (see cloud_art)
    art = _art_for_identifier(conn, _raw_dict(data.get("raw_json")).get("identifier"))
    if art:
        data = {**data, "cover_url": art["cover_url"] or data.get("cover_url"),
                "backdrop_url": art["backdrop_url"] or data.get("backdrop_url")}
    conn.execute("""
        INSERT INTO guide_shows (
            path, object_id, title, category, description, cover_url, backdrop_url,
            genres, schedule_rule, airing_count, scheduled_count, orig_air_date,
            recordings_path, raw_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(path) DO UPDATE SET
            object_id = COALESCE(excluded.object_id, guide_shows.object_id),
            title = excluded.title,
            category = excluded.category,
            description = COALESCE(excluded.description, guide_shows.description),
            cover_url = COALESCE(excluded.cover_url, guide_shows.cover_url),
            backdrop_url = COALESCE(excluded.backdrop_url, guide_shows.backdrop_url),
            genres = excluded.genres,
            schedule_rule = excluded.schedule_rule,
            airing_count = excluded.airing_count,
            scheduled_count = excluded.scheduled_count,
            orig_air_date = excluded.orig_air_date,
            recordings_path = excluded.recordings_path,
            raw_json = excluded.raw_json,
            updated_at = excluded.updated_at
    """, (
        data["path"],
        data.get("object_id"),
        data["title"],
        data.get("category", "series"),
        data.get("description", ""),
        data.get("cover_url"),
        data.get("backdrop_url"),
        genres_val,
        data.get("schedule_rule", "none"),
        data.get("airing_count", 0),
        data.get("scheduled_count", 0),
        data.get("orig_air_date", ""),
        data.get("recordings_path", ""),
        raw,
        now
    ))


def batch_upsert_guide_airings(airings: List[Dict[str, Any]]):
    now = datetime.now(timezone.utc).isoformat()
    rows = [
        (
            a["path"],
            a.get("series_path", ""),
            a.get("show_title", ""),
            a.get("episode_title", ""),
            a.get("season_number", 0),
            a.get("episode_number", 0),
            a.get("air_datetime", ""),
            a.get("duration", 0),
            a.get("channel_call_sign", ""),
            a.get("channel_network", ""),
            json.dumps(a.get("qualifiers", [])),
            1 if a.get("is_new") else 0,
            1 if a.get("is_primetime") else 0,
            1 if a.get("is_premiere") else 0,
            a.get("schedule_state") or "none",
            a.get("skip_reason") or "",
            a.get("channel_identifier"),
            now
        ) for a in airings
    ]
    with get_connection() as conn:
        conn.executemany("""
            INSERT INTO guide_airings (
                path, series_path, show_title, episode_title, season_number, episode_number,
                air_datetime, duration, channel_call_sign, channel_network, qualifiers,
                is_new, is_primetime, is_premiere, schedule_state, skip_reason, channel_identifier, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(path) DO UPDATE SET
                series_path = excluded.series_path,
                show_title = excluded.show_title,
                episode_title = excluded.episode_title,
                season_number = excluded.season_number,
                episode_number = excluded.episode_number,
                air_datetime = excluded.air_datetime,
                duration = excluded.duration,
                channel_call_sign = excluded.channel_call_sign,
                channel_network = excluded.channel_network,
                qualifiers = excluded.qualifiers,
                is_new = excluded.is_new,
                is_primetime = excluded.is_primetime,
                is_premiere = excluded.is_premiere,
                schedule_state = excluded.schedule_state,
                skip_reason = excluded.skip_reason,
                channel_identifier = COALESCE(excluded.channel_identifier, guide_airings.channel_identifier),
                updated_at = excluded.updated_at
        """, rows)
        # Purge past airings older than 3 hours ago
        cutoff = datetime.now(timezone.utc).isoformat()
        # Normalize both sides with datetime(): raw values are 'YYYY-MM-DDTHH:MM:SSZ' while
        # datetime() returns 'YYYY-MM-DD HH:MM:SS', so a plain string compare never matches same-day rows
        conn.execute("DELETE FROM guide_airings WHERE datetime(air_datetime) < datetime(?, '-3 hours')", (cutoff,))
        conn.commit()


def prune_guide_airings(paths: List[str]) -> int:
    """Remove cached airings the Tablo no longer lists (e.g. dropped from the guide). Returns how many."""
    current = set(paths)
    with get_connection() as conn:
        gone = [r["path"] for r in conn.execute("SELECT path FROM guide_airings") if r["path"] not in current]
        if gone:
            conn.executemany("DELETE FROM guide_airings WHERE path = ?", [(p,) for p in gone])
            conn.commit()
    return len(gone)


def forget_cloud_guide(keep: Optional[set] = None) -> int:
    """Remove guide shows from Tablo's online listings (app/cloud_guide.py) other than `keep`, and
    with no `keep` their airings too (the Tablo has a guide of its own again). Returns how many."""
    with get_connection() as conn:
        gone = [r["path"] for r in conn.execute("SELECT path FROM guide_shows WHERE path LIKE '/cloud/%'")
                if not keep or r["path"] not in keep]
        conn.executemany("DELETE FROM guide_shows WHERE path = ?", [(p,) for p in gone])
        if keep is None:
            gone += [r["path"] for r in conn.execute("SELECT path FROM guide_airings WHERE path LIKE '/cloud/%'")]
            conn.execute("DELETE FROM guide_airings WHERE path LIKE '/cloud/%'")
        conn.commit()
    return len(gone)


def update_airing_schedule_states(states: Dict[str, str], skip_reasons: Optional[Dict[str, str]] = None):
    """Set the Tablo record status ('scheduled' / 'none' / ...) for specific airing paths, and why it
    skips them (cleared when not given)."""
    if not states:
        return
    reasons = skip_reasons or {}
    with get_connection() as conn:
        conn.executemany(
            "UPDATE guide_airings SET schedule_state = ?, skip_reason = ? WHERE path = ?",
            [(state or "none", reasons.get(path) or "", path) for path, state in states.items()],
        )
        conn.commit()


def get_series_airings(series_paths: List[str]) -> List[Dict[str, Any]]:
    """Future airings of these series, recorded or not (for finding reruns of an episode)."""
    if not series_paths:
        return []
    marks = ",".join("?" * len(series_paths))
    with get_connection() as conn:
        rows = conn.execute(f"""
            SELECT path, series_path, show_title, episode_title, season_number, episode_number, air_datetime,
                   duration, channel_call_sign, channel_network, schedule_state
            FROM guide_airings
            WHERE series_path IN ({marks}) AND datetime(air_datetime) > datetime('now')
            ORDER BY air_datetime
        """, series_paths).fetchall()
    return [dict(r) for r in rows]


def get_upcoming_recordings(within_hours: Optional[float] = None, include_conflicted: bool = False,
                            include_missed_new: bool = False) -> List[Dict[str, Any]]:
    """Airings the Tablo plans to record that haven't finished yet, soonest first, with show art.

    include_conflicted adds the airings your rules ask for that the Tablo won't record because more
    overlap than it has tuners (state 'conflicted'; the first scheduled wins). The Tablo's own apps
    list those with a warning; leaving them out made busy nights look like recordings had vanished.

    include_missed_new adds airings the guide marks New, of series set to Record New, that the Tablo
    skipped as not new (skip_reason not_new). Some Tablos have done this since the fall 2026 season
    started, until the series rule is changed and back (a forum report)."""
    states = "('scheduled', 'conflicted')" if include_conflicted else "('scheduled')"
    missed = ("OR (ga.schedule_state = 'skipped' AND ga.skip_reason = 'not_new' AND ga.is_new = 1 "
              "AND g.schedule_rule = 'new')") if include_missed_new else ""
    query = f"""
        SELECT ga.path, ga.series_path, ga.show_title, ga.episode_title, ga.season_number, ga.episode_number,
               ga.air_datetime, ga.duration, ga.channel_call_sign, ga.channel_network, ga.qualifiers,
               ga.is_new, ga.is_premiere, ga.schedule_state, ga.skip_reason, ga.channel_identifier,
               g.cover_url, g.backdrop_url, g.schedule_rule
        FROM guide_airings ga
        LEFT JOIN guide_shows g ON g.path = ga.series_path
        WHERE (ga.schedule_state IN {states} {missed})
          AND datetime(ga.air_datetime, '+' || ga.duration || ' seconds') > datetime('now')
    """
    params: List[Any] = []
    if within_hours is not None:
        query += " AND datetime(ga.air_datetime) < datetime('now', ?)"
        params.append(f"+{float(within_hours)} hours")
    query += " ORDER BY ga.air_datetime ASC, ga.show_title"
    with get_connection() as conn:
        rows = [dict(r) for r in conn.execute(query, params).fetchall()]
    for r in rows:
        try:
            r["qualifiers"] = json.loads(r["qualifiers"]) if r["qualifiers"] else []
        except ValueError:
            r["qualifiers"] = []
        r["is_new"] = bool(r["is_new"])
        r["is_premiere"] = bool(r["is_premiere"])
    return rows


def get_guide_highlight_counts() -> Dict[str, int]:
    with get_connection() as conn:
        prime_row = conn.execute("""
            SELECT COUNT(DISTINCT series_path) 
            FROM guide_airings 
            WHERE is_new = 1 AND is_primetime = 1 AND series_path != ''
        """).fetchone()
        prem_row = conn.execute("""
            SELECT COUNT(DISTINCT series_path) 
            FROM guide_airings 
            WHERE is_premiere = 1 AND series_path != ''
        """).fetchone()
        return {
            "primetime_new": prime_row[0] if prime_row else 0,
            "premieres": prem_row[0] if prem_row else 0
        }


def get_guide_shows(
    category: Optional[str] = None,
    search: Optional[str] = None,
    rule: Optional[str] = None,
    highlight: Optional[str] = None,
    sort_by: str = "title",
    limit: int = 150,
    offset: int = 0
) -> List[Dict[str, Any]]:
    # One pass over guide_airings for the per-series flags and the next airing,
    # instead of six correlated subqueries per guide show
    query = """
        WITH flags AS (
            SELECT
                series_path,
                MAX(is_new = 1 AND is_primetime = 1) AS has_primetime_new,
                MAX(is_premiere = 1) AS has_premiere
            FROM guide_airings
            GROUP BY series_path
        ),
        next_ga AS (
            SELECT
                series_path, air_datetime, channel_network, channel_call_sign, channel_identifier,
                episode_title, season_number, episode_number,
                ROW_NUMBER() OVER (PARTITION BY series_path ORDER BY air_datetime ASC) AS rn
            FROM guide_airings
            -- "Next" airing = the first one that hasn't finished yet (past rows linger ~3h before purge)
            WHERE datetime(air_datetime, '+' || duration || ' seconds') > datetime('now')
        )
        SELECT
            g.*,
            COALESCE(f.has_primetime_new, 0) AS has_primetime_new,
            COALESCE(f.has_premiere, 0) AS has_premiere,
            n.air_datetime AS next_air_datetime,
            n.channel_network AS next_channel_network,
            n.channel_call_sign AS next_channel_call_sign,
            n.channel_identifier AS next_channel_identifier,
            n.episode_title AS next_episode_title,
            n.season_number AS next_season_number,
            n.episode_number AS next_episode_number
        FROM guide_shows g
        LEFT JOIN flags f ON f.series_path = g.path
        LEFT JOIN next_ga n ON n.series_path = g.path AND n.rn = 1
        WHERE 1=1
    """
    params = []

    if highlight == "primetime_new":
        query += " AND f.has_primetime_new = 1"
    elif highlight == "premieres":
        query += " AND f.has_premiere = 1"

    if category and category.lower() != "all":
        query += " AND g.category = ?"
        params.append(category.lower())

    if rule:
        if rule == "scheduled":
            query += " AND g.schedule_rule IN ('new', 'all')"
        elif rule == "unscheduled":
            query += " AND (g.schedule_rule = 'none' OR g.schedule_rule IS NULL)"
        else:
            query += " AND g.schedule_rule = ?"
            params.append(rule)

    # Browsing the guide means "what's airing". Shows with no upcoming airings are only kept when
    # they have a recording rule (series between seasons) and the user is viewing Recording or searching.
    if rule not in ("scheduled", "new", "all"):
        if search and search.strip():
            query += " AND (n.air_datetime IS NOT NULL OR g.schedule_rule IN ('new', 'all'))"
        else:
            query += " AND n.air_datetime IS NOT NULL"

    if search and search.strip():
        term = f"%{search.strip()}%"
        query += " AND (g.title LIKE ? OR g.description LIKE ? OR g.genres LIKE ?)"
        params.extend([term, term, term])

    if sort_by == "soonest":
        query += " ORDER BY CASE WHEN next_air_datetime IS NOT NULL THEN 0 ELSE 1 END, next_air_datetime ASC, g.title COLLATE NOCASE ASC"
    elif sort_by == "primetime":
        query += " ORDER BY has_primetime_new DESC, CASE WHEN next_air_datetime IS NOT NULL THEN 0 ELSE 1 END, next_air_datetime ASC, g.title COLLATE NOCASE ASC"
    elif sort_by == "premieres":
        query += " ORDER BY has_premiere DESC, CASE WHEN next_air_datetime IS NOT NULL THEN 0 ELSE 1 END, next_air_datetime ASC, g.title COLLATE NOCASE ASC"
    elif sort_by == "scheduled":
        query += " ORDER BY CASE WHEN g.schedule_rule IN ('new', 'all') THEN 0 ELSE 1 END, g.scheduled_count DESC, g.title COLLATE NOCASE ASC"
    elif sort_by == "airings":
        query += " ORDER BY g.airing_count DESC, g.title COLLATE NOCASE ASC"
    elif sort_by == "recent":
        query += " ORDER BY g.orig_air_date DESC, g.title COLLATE NOCASE ASC"
    else:  # title
        query += f" ORDER BY {sort_title('g.title')} ASC"

    query += f" LIMIT {int(limit)} OFFSET {int(offset)}"

    with get_connection() as conn:
        rows = conn.execute(query, params).fetchall()
        result = []
        for r in rows:
            d = dict(r)
            try:
                d["genres"] = json.loads(d["genres"]) if d.get("genres") else []
            except Exception:
                d["genres"] = []
            d["has_primetime_new"] = bool(d.get("has_primetime_new"))
            d["has_premiere"] = bool(d.get("has_premiere"))
            if d.get("next_air_datetime"):
                d["next_airing"] = {
                    "datetime": d.get("next_air_datetime"),
                    "network": d.get("next_channel_network"),
                    "call_sign": d.get("next_channel_call_sign"),
                    "channel_network": d.get("next_channel_network"),
                    "channel_call_sign": d.get("next_channel_call_sign"),
                    "channel_identifier": d.get("next_channel_identifier"),
                    "title": d.get("next_episode_title"),
                    "season_number": d.get("next_season_number"),
                    "episode_number": d.get("next_episode_number"),
                }
            else:
                d["next_airing"] = None
            result.append(d)
        return result


def get_scheduled_guide_shows() -> List[Dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute("""
            SELECT * FROM guide_shows 
            WHERE schedule_rule IN ('new', 'all')
            ORDER BY title COLLATE NOCASE ASC
        """).fetchall()
        result = []
        for r in rows:
            d = dict(r)
            try:
                d["genres"] = json.loads(d["genres"]) if d.get("genres") else []
            except Exception:
                d["genres"] = []
            result.append(d)
        return result


def get_guide_show_by_path(path: str) -> Optional[Dict[str, Any]]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM guide_shows WHERE path = ?", (path,)).fetchone()
        if not row:
            return None
        d = dict(row)
        try:
            d["genres"] = json.loads(d["genres"]) if d.get("genres") else []
        except Exception:
            d["genres"] = []
        d["record_offsets"] = record_offsets(d.get("raw_json"))
        return d


def record_offsets(raw: Optional[str]) -> Optional[Dict[str, int]]:
    """The series' own start and end times, set in the Tablo app: {start, end} in seconds added to the
    airing's (start 60 = starts a minute late, end -60 = ends a minute early: a Judge Judy airing set
    so, 2026-12-03). None when the series has none (source "none")."""
    try:
        o = (json.loads(raw or "{}").get("schedule") or {}).get("offsets") or {}
    except (ValueError, AttributeError):
        return None
    if o.get("source", "none") == "none" or not (o.get("start") or o.get("end")):
        return None
    return {"start": int(o.get("start") or 0), "end": int(o.get("end") or 0)}


def update_guide_show_schedule(path: str, rule: str):
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute("""
            UPDATE guide_shows 
            SET schedule_rule = ?, updated_at = ?
            WHERE path = ?
        """, (rule, now, path))
        conn.commit()


def series_record_offsets(paths: List[str]) -> Dict[str, Dict[str, int]]:
    """{series path: its own start and end times (record_offsets)} for those of these series that have them."""
    paths = sorted({p for p in paths if p})
    out: Dict[str, Dict[str, int]] = {}
    with get_connection() as conn:
        for i in range(0, len(paths), 500):
            chunk = paths[i:i + 500]
            for r in conn.execute(f"SELECT path, raw_json FROM guide_shows WHERE path IN ({','.join('?' * len(chunk))})", chunk):
                o = record_offsets(r["raw_json"])
                if o:
                    out[r["path"]] = o
    return out


def update_guide_show_raw_schedule(path: str, schedule: Dict[str, Any]) -> None:
    """The series' schedule as the Tablo now has it (after its times were changed here), in the cached copy."""
    with get_connection() as conn:
        row = conn.execute("SELECT raw_json FROM guide_shows WHERE path = ?", (path,)).fetchone()
        if not row:
            return
        try:
            raw = json.loads(row[0] or "{}")
        except ValueError:
            raw = {}
        raw["schedule"] = schedule
        conn.execute("UPDATE guide_shows SET raw_json = ?, updated_at = ? WHERE path = ?",
                     (json.dumps(raw), datetime.now(timezone.utc).isoformat(), path))
        conn.commit()


def clear_stale_schedule_rules(category: str, scheduled_paths: List[str]) -> int:
    """Mark shows of this category as not recording if the Tablo no longer lists them as scheduled
    (e.g. a rule removed on the TV for a series that is off the air)."""
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT path FROM guide_shows WHERE category = ? AND schedule_rule IN ('new', 'all')", (category,)
        ).fetchall()
        stale = [r["path"] for r in rows if r["path"] not in set(scheduled_paths)]
        if stale:
            conn.executemany("UPDATE guide_shows SET schedule_rule = 'none' WHERE path = ?", [(p,) for p in stale])
            conn.commit()
        return len(stale)


# Guide times are stored as text ("2026-12-15T22:00Z"), and the exact checks go through datetime(),
# which no index can serve: every airing in the guide was read for each window. A range on the text
# itself, wide enough for the longest airing, lets the index find the few hundred that matter first
# (the exact checks then run on those). Text from these prefixes sorts before any time in that minute.
LONGEST_AIRING_DAYS = 2


def _minute(dt: datetime) -> str:
    """A time as stored, to the minute, in UTC (a time without a zone is UTC, as get_epg_schedule takes it)."""
    return (dt if dt.tzinfo is None else dt.astimezone(timezone.utc)).strftime("%Y-%m-%dT%H:%M")


def get_live_airings_for_channels() -> Dict[str, Dict[str, Any]]:
    """Return 'now playing' and 'next up' broadcasts for all channels from the guide cache."""
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    earliest = _minute(now_dt - timedelta(days=LONGEST_AIRING_DAYS))
    soon, later = _minute(now_dt + timedelta(minutes=1)), _minute(now_dt + timedelta(days=LONGEST_AIRING_DAYS))
    result: Dict[str, Dict[str, Any]] = {}

    with get_connection() as conn:
        # 1. Fetch currently airing programs
        now_rows = conn.execute("""
            SELECT channel_call_sign, channel_network, show_title, episode_title, 
                   season_number, episode_number, air_datetime, duration, qualifiers
            FROM guide_airings
            WHERE air_datetime >= ? AND air_datetime < ?
              AND datetime(air_datetime) <= datetime(?)
              AND datetime(air_datetime, '+' || duration || ' seconds') >= datetime(?)
            ORDER BY air_datetime DESC
        """, (earliest, soon, now_iso, now_iso)).fetchall()

        for r in now_rows:
            cs = (r["channel_call_sign"] or "").strip()
            if not cs or cs in result:
                continue
            
            # Calculate progress percentage
            start_dt = datetime.fromisoformat(r["air_datetime"].replace("Z", "+00:00"))
            cur_dt = datetime.now(timezone.utc)
            elapsed = (cur_dt - start_dt).total_seconds()
            dur = max(r["duration"] or 1800, 60)
            pct = min(max(int((elapsed / dur) * 100), 0), 100)

            result[cs] = {
                "now": {
                    "title": r["show_title"],
                    "show_title": r["show_title"],
                    "episode_title": r["episode_title"],
                    "season_number": r["season_number"],
                    "episode_number": r["episode_number"],
                    "air_date_time": r["air_datetime"],
                    "air_datetime": r["air_datetime"],
                    "duration": r["duration"],
                    "progress_pct": pct,
                    "progress_percent": pct,
                },
                "next": None
            }

        # 2. Fetch next upcoming programs for each channel
        next_rows = conn.execute("""
            SELECT channel_call_sign, show_title, episode_title, 
                   season_number, episode_number, air_datetime, duration
            FROM guide_airings
            WHERE air_datetime >= ? AND air_datetime < ? AND datetime(air_datetime) > datetime(?)
            ORDER BY air_datetime ASC
        """, (_minute(now_dt), later, now_iso)).fetchall()

        for r in next_rows:
            cs = (r["channel_call_sign"] or "").strip()
            if cs in result and result[cs].get("next") is None:
                result[cs]["next"] = {
                    "title": r["show_title"],
                    "show_title": r["show_title"],
                    "episode_title": r["episode_title"],
                    "air_date_time": r["air_datetime"],
                    "air_datetime": r["air_datetime"],
                    "duration": r["duration"]
                }

    return result


def get_epg_schedule(hours: int = 6, start_iso: Optional[str] = None) -> Dict[str, Any]:
    """Fetch structured EPG airings timeline across channels for grid view."""
    if start_iso:
        dt_start = datetime.fromisoformat(start_iso.replace("Z", "+00:00"))
        # Columns always start on the hour or half hour (a start like 7:37 would make every column odd)
        dt_start = dt_start.replace(minute=30 if dt_start.minute >= 30 else 0, second=0, microsecond=0)
    else:
        now = datetime.now(timezone.utc)
        minute = 30 if now.minute >= 30 else 0
        dt_start = now.replace(minute=minute, second=0, microsecond=0)
        # Show from 30 minutes before now to catch beginning of ongoing programs
        dt_start = dt_start - timedelta(minutes=30)

    dt_end = dt_start + timedelta(hours=hours)
    start_str = dt_start.strftime("%Y-%m-%dT%H:%M:%SZ")
    end_str = dt_end.strftime("%Y-%m-%dT%H:%M:%SZ")

    slots: List[Dict[str, str]] = []
    curr = dt_start
    while curr < dt_end:
        slots.append({
            "iso": curr.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "time_str": curr.strftime("%I:%M %p").lstrip("0"),
        })
        curr += timedelta(minutes=30)

    with get_connection() as conn:
        rows = conn.execute("""
            SELECT ga.path, ga.series_path, ga.show_title, ga.episode_title, ga.season_number, ga.episode_number,
                   ga.air_datetime, ga.duration, ga.channel_call_sign, ga.channel_network, ga.qualifiers,
                   ga.is_new, ga.is_primetime, ga.is_premiere, ga.schedule_state, ga.channel_identifier,
                   g.genres AS show_genres, g.category AS show_category
            FROM guide_airings ga
            LEFT JOIN guide_shows g ON g.path = ga.series_path
            WHERE ga.air_datetime >= ? AND ga.air_datetime < ?
              AND datetime(ga.air_datetime, '+' || ga.duration || ' seconds') > datetime(?)
              AND datetime(ga.air_datetime) < datetime(?)
            ORDER BY ga.air_datetime ASC
        """, (_minute(dt_start - timedelta(days=LONGEST_AIRING_DAYS)), _minute(dt_end + timedelta(minutes=1)),
              start_str, end_str)).fetchall()

        by_channel: Dict[str, List[Dict[str, Any]]] = {}
        by_identifier: Dict[str, List[Dict[str, Any]]] = {}
        for r in rows:
            cs = (r["channel_call_sign"] or "").strip()
            ident = r["channel_identifier"]
            if not cs and not ident:
                continue
            try:
                genres = json.loads(r["show_genres"]) if r["show_genres"] else []
            except ValueError:
                genres = []

            # Parse qualifiers list safely
            q_list = []
            try:
                if r["qualifiers"]:
                    q_list = json.loads(r["qualifiers"])
            except Exception:
                q_list = []

            item = {
                "path": r["path"],
                "series_path": r["series_path"],
                "title": r["show_title"],
                "show_title": r["show_title"],
                "episode_title": r["episode_title"],
                "season_number": r["season_number"],
                "episode_number": r["episode_number"],
                "air_datetime": r["air_datetime"],
                "duration": r["duration"],
                "is_new": bool(r["is_new"]),
                "is_primetime": bool(r["is_primetime"]),
                "is_premiere": bool(r["is_premiere"]),
                "qualifiers": q_list,
                "schedule_state": r["schedule_state"] or "none",
                "genres": genres,
                "category": r["show_category"] or "",
            }
            if cs:
                by_channel.setdefault(cs, []).append(item)
            if ident:
                by_identifier.setdefault(ident, []).append(item)

    return {
        "window_start": start_str,
        "window_end": end_str,
        "hours": hours,
        "slots": slots,
        "airings_by_channel": by_channel,
        "airings_by_identifier": by_identifier,
    }
