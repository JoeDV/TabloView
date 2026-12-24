"""Record from here: live TV rewound, then Record. The Tablo records from the moment it's asked (it
can't go back, and nothing can be added to its recordings), but the part since where the viewer
rewound to is in TabloView's live buffer on this PC (transcode.LIVE_REWIND_MINUTES). That part is
kept, and once the Tablo's recording has finished it's exported as usual and the two are joined into
one MP4 in the export folder: from the rewind point to the end.

data/record_from_here.json: the jobs; data/record_from_here/<id>.ts: the parts kept from the buffer.
A job: waiting (for the recording to finish) → exporting → joining → done, or failed / expired.
"""

import asyncio
import json
import os
import re
import subprocess
import sys
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import encoders, tablos
from .config import FFMPEG_PATH, TRANSCODE_DIR
from .database import get_connection, get_export_job, recording_details

def jobs_file():
    return tablos.data_dir() / "record_from_here.json"  # (each Tablo's own: app/tablos.py)


def parts_dir():
    return tablos.data_dir() / "record_from_here"
# Seconds added before the rewind point (the player's live edge is a little behind the playlist's)
EXTRA_BEFORE = 6
# After Record, the buffer keeps being copied this long, so the part overlaps the Tablo's recording
# (which starts a few seconds after it's asked) instead of leaving a gap
FOLLOW_SECONDS = 20
# A recording not found this long after its scheduled end: given up (the part deleted)
GIVE_UP_HOURS = 12
WORKER_INTERVAL = 60
LOW_PRIORITY = (0x00004000 | subprocess.CREATE_NO_WINDOW) if sys.platform == "win32" else 0

_lock = threading.Lock()
# What the status line shows while joining: {"id", "title"} or None
joining: Dict[str, Any] = {"id": None, "title": None}


def _load() -> List[Dict[str, Any]]:
    try:
        return json.loads(jobs_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []


def _save(jobs: List[Dict[str, Any]]) -> None:
    jobs_file().parent.mkdir(parents=True, exist_ok=True)
    tmp = jobs_file().with_suffix(".tmp")
    tmp.write_text(json.dumps(jobs, indent=1), encoding="utf-8")
    os.replace(tmp, jobs_file())


def _update(job_id: str, **changes: Any) -> None:
    with _lock:
        jobs = _load()
        for j in jobs:
            if j["id"] == job_id:
                j.update(changes)
        _save(jobs)


def jobs() -> List[Dict[str, Any]]:
    with _lock:
        return _load()


# ---- Keeping the part from the buffer

def segments(playlist: Path) -> List[Dict[str, Any]]:
    """The live playlist's pieces, oldest first: [{"name", "seconds"}]."""
    out, length = [], None
    for line in playlist.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line.startswith("#EXTINF:"):
            try:
                length = float(line[8:].split(",")[0])
            except ValueError:
                length = None
        elif line and not line.startswith("#"):
            out.append({"name": line, "seconds": length or 0.0})
            length = None
    return out


def pieces_since(pieces: List[Dict[str, Any]], behind: float) -> List[Dict[str, Any]]:
    """The pieces from `behind` seconds before the end of the playlist to its end."""
    taken, total = [], 0.0
    for p in reversed(pieces):
        taken.append(p)
        total += p["seconds"]
        if total >= behind:
            break
    return list(reversed(taken))


def _append(session_dir: Path, part: Path, names: List[str]) -> List[str]:
    """Add these pieces to the part (MPEG-TS pieces join end to end). Returns the ones added (a piece
    the live stream has dropped meanwhile is skipped)."""
    added = []
    with open(part, "ab") as out:
        for name in names:
            try:
                out.write((session_dir / name).read_bytes())
                added.append(name)
            except OSError:
                pass
    return added


def keep(session_id: str, behind: float, airing: Dict[str, Any]) -> Dict[str, Any]:
    """Keep the live buffer from `behind` seconds back, for the recording of this airing just set to
    record. airing: show_title, title (episode), air_datetime, duration, channel."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", session_id or ""):
        raise ValueError("Not a live TV stream")
    session_dir = TRANSCODE_DIR / session_id
    playlist = session_dir / "playlist.m3u8"
    if not playlist.exists():
        raise ValueError("That live TV stream has stopped")
    pieces = pieces_since(segments(playlist), behind + EXTRA_BEFORE)
    if not pieces:
        raise ValueError("Nothing to keep yet")
    job_id = uuid.uuid4().hex[:10]
    parts_dir().mkdir(parents=True, exist_ok=True)
    part = parts_dir() / f"{job_id}.ts"
    added = _append(session_dir, part, [p["name"] for p in pieces])
    if not added:
        raise ValueError("The live TV stream's pieces are gone")
    seconds = sum(p["seconds"] for p in pieces if p["name"] in added)
    job = {"id": job_id, "state": "waiting", "created_at": datetime.now(timezone.utc).isoformat(),
           "show_title": airing.get("show_title") or airing.get("title") or "",
           "title": airing.get("title") or "", "episode_title": airing.get("episode_title") or "",
           "air_datetime": airing.get("air_datetime") or "", "duration": int(airing.get("duration") or 0),
           "channel": airing.get("channel") or "", "part": part.name, "seconds": round(seconds),
           "last_piece": added[-1], "session_id": session_id,
           "episode_id": None, "export_job": None, "file": None, "error": None}
    with _lock:
        all_jobs = _load()
        all_jobs.append(job)
        _save(all_jobs)
    print(f"[Record from here] Kept {round(seconds)} s of {job['show_title']} from before Record")
    return job


def follow(job_id: str) -> None:
    """FOLLOW_SECONDS after keep(): add the pieces since, so the part overlaps the recording."""
    job = next((j for j in jobs() if j["id"] == job_id), None)
    if not job:
        return
    session_dir = TRANSCODE_DIR / job["session_id"]
    playlist = session_dir / "playlist.m3u8"
    try:
        names = [p["name"] for p in segments(playlist)]
    except OSError:
        return  # the stream stopped: the part ends where Record was pressed
    newer = names[names.index(job["last_piece"]) + 1:] if job["last_piece"] in names else []
    added = _append(session_dir, parts_dir() / job["part"], newer)
    if added:
        _update(job_id, last_piece=added[-1], seconds=job["seconds"] + len(added) * 3)


async def keep_and_follow(session_id: str, behind: float, airing: Dict[str, Any]) -> Dict[str, Any]:
    job = await asyncio.to_thread(keep, session_id, behind, airing)

    async def later():
        await asyncio.sleep(FOLLOW_SECONDS)
        await asyncio.to_thread(follow, job["id"])
    from . import background
    background.start(later())
    return job


# ---- Finding the recording, exporting it, joining

def _parse_time(text: str) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(str(text).replace("Z", "+00:00"))
    except ValueError:
        return None


def find_recording(job: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """The Tablo's recording of the job's airing: same show, aired within a few minutes of it."""
    start = _parse_time(job["air_datetime"])
    if not start:
        return None
    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM episodes WHERE lower(show_title) = lower(?)", (job["show_title"],)).fetchall()
    for r in rows:
        aired = _parse_time(r["air_date"] or "")
        if aired and abs((aired - start).total_seconds()) <= 300:
            return dict(r)
    return None


def probe(path: Path) -> Dict[str, Any]:
    """The exported file's picture size, frame rate and sound channels (from FFmpeg's own report)."""
    proc = subprocess.run([FFMPEG_PATH, "-hide_banner", "-i", str(path)], capture_output=True, text=True, encoding="utf-8", errors="replace",
                          creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0)
    text = proc.stderr
    info: Dict[str, Any] = {"width": 1280, "height": 720, "fps": 30.0, "surround": False}
    m = re.search(r"Video: .*?, (\d{2,5})x(\d{2,5})", text)
    if m:
        info["width"], info["height"] = int(m.group(1)), int(m.group(2))
    m = re.search(r"Video: .*?([\d.]+) fps", text)
    if m:
        info["fps"] = float(m.group(1))
    m = re.search(r"Audio: .*", text)
    info["surround"] = bool(m and re.search(r"5\.1|6 channels", m.group(0)))
    return info


def join_cmd(before: Path, recording: Path, out: Path, info: Dict[str, Any], enc: Dict[str, Any]) -> List[str]:
    """One FFmpeg run: the kept part, then the exported recording, as one H.264/AAC MP4. Both are
    brought to the recording's picture size, frame rate and sound before they're joined.

    FFmpeg's joining (concat) expects each part's picture and sound to start at 0 and run on
    without gaps, and simply adds one part's timestamps after the other's: so each part's picture
    is evened out to a steady frame rate from 0 (the first frame held if the sound starts first,
    gaps filled with the frame before) and its sound from 0 (silence until it starts, gaps filled,
    overlaps trimmed). Nothing is shifted, so picture and sound stay together. -fps_mode cfr keeps
    the joined file at that one frame rate: a forum user's (NVIDIA, NBC 1080i, 2026-12-14) came out
    with a frame rate varying down to 9.99 fps, and the browser held its first frame for 6:40
    while the sound played, then ran the picture far behind (VLC played it fine)."""
    w, h, fps = info["width"], info["height"], info["fps"]
    layout = "5.1(side)" if info["surround"] else "stereo"
    common = f"fps={fps:g}:start_time=0,setsar=1,format=yuv420p"
    graph = [
        f"[0:v]bwdif=mode=send_frame:deint=interlaced,scale={w}:{h}:force_original_aspect_ratio=decrease,"
        f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,{common}[v0]",
        f"[1:v]bwdif=mode=send_frame:deint=interlaced,{common}[v1]",
        f"[0:a]aresample=48000:async=1:first_pts=0,aformat=channel_layouts={layout}[a0]",
        f"[1:a]aresample=48000:async=1:first_pts=0,aformat=channel_layouts={layout}[a1]",
    ]
    upload = encoders.video_filter(enc, "")
    graph.append(f"[v0][a0][v1][a1]concat=n=2:v=1:a=1[{'vj' if upload else 'v'}][a]")
    if upload:
        graph.append(f"[vj]{upload.lstrip(',')}[v]")
    return [FFMPEG_PATH, "-y", "-hide_banner", "-loglevel", "error",
            "-fflags", "+genpts+discardcorrupt", "-i", str(before), "-i", str(recording),
            "-filter_complex", ";".join(graph), "-map", "[v]", "-map", "[a]",
            *enc["args"], *encoders.pix_fmt_args(enc), "-fps_mode", "cfr",
            "-c:a", "aac", "-b:a", "384k" if info["surround"] else "192k", "-ar", "48000",
            "-map_metadata", "1", "-map_chapters", "-1", "-movflags", "+faststart", str(out)]


def join(job: Dict[str, Any], exported: Path) -> Path:
    """Join the kept part to the exported recording, replacing it (same name, same folder)."""
    before = parts_dir() / job["part"]
    out = exported.with_name(exported.stem + ".joining.mp4")
    enc = encoders.for_export(encoders.choose("auto"))
    info = probe(exported)
    for attempt in (enc, encoders.for_export(encoders.cpu_fallback())):
        proc = subprocess.run(join_cmd(before, exported, out, info, attempt), capture_output=True, text=True, encoding="utf-8", errors="replace",
                              creationflags=LOW_PRIORITY)
        if proc.returncode == 0 and out.exists() and out.stat().st_size > 0:
            break
        print(f"[Record from here] Joining with {attempt['name']} failed: {proc.stderr[-400:]}")
        if attempt["name"] == "cpu":
            out.unlink(missing_ok=True)
            raise RuntimeError("FFmpeg couldn't join the two parts")
    final = exported.with_suffix(".mp4")
    os.replace(out, final)
    if final != exported:
        exported.unlink(missing_ok=True)
    return final


def _done(job: Dict[str, Any], **changes: Any) -> None:
    (parts_dir() / job["part"]).unlink(missing_ok=True)
    _update(job["id"], **changes)


@tablos.keeps_its_tablo  # (finishes with its own Tablo if another is switched to meanwhile)
async def step(job: Dict[str, Any]) -> None:
    """Move one job along."""
    from .transcode import transcode_manager
    from .tablo_client import tablo_manager
    if job["state"] == "waiting":
        ep = await asyncio.to_thread(find_recording, job)
        if ep and recording_details(ep.get("raw_json"))["recording_state"] == "finished":
            export_id = await transcode_manager.start_mp4_export(ep, tablo_manager.playlist_getter(ep["path"]))
            _update(job["id"], state="exporting", episode_id=ep["id"], export_job=export_id)
            print(f"[Record from here] {job['show_title']} has finished recording: exporting it to join")
            return
        start = _parse_time(job["air_datetime"]) or _parse_time(job["created_at"])
        end = start + timedelta(seconds=job["duration"] or 0) if start else None
        if end and datetime.now(timezone.utc) > end + timedelta(hours=GIVE_UP_HOURS):
            _done(job, state="expired", error="The Tablo's recording wasn't found")
            print(f"[Record from here] Gave up on {job['show_title']}: no recording found")
    elif job["state"] == "exporting":
        ex = get_export_job(job["export_job"]) if job["export_job"] else None
        if not ex or ex["status"] in ("failed", "cancelled"):
            _done(job, state="failed", error=(ex or {}).get("error") or "The export didn't finish")
            return
        if ex["status"] != "completed":
            return
        _update(job["id"], state="joining")
        joining.update(id=job["id"], title=job["show_title"])
        try:
            final = await asyncio.to_thread(join, job, Path(ex["filepath"]))
        except Exception as e:
            _done(job, state="failed", error=str(e))
            print(f"[Record from here] Couldn't join {job['show_title']}: {e}")
            return
        finally:
            joining.update(id=None, title=None)
        _done(job, state="done", file=str(final), finished_at=datetime.now(timezone.utc).isoformat())
        print(f"[Record from here] {final.name}: from where you rewound to the end")
        from . import notifications
        notifications.send("TabloView", f"{job['show_title']} is saved from where you rewound to the end: {final.name}")


async def worker_loop() -> None:
    # A join cut short by closing TabloView: try it again
    for j in jobs():
        if j["state"] == "joining":
            _update(j["id"], state="exporting")
    while True:
        try:
            for job in jobs():
                if job["state"] in ("waiting", "exporting"):
                    await step(job)
            # Finished ones are forgotten after a week
            week_ago = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
            with _lock:
                all_jobs = _load()
                left = [j for j in all_jobs if j["state"] in ("waiting", "exporting", "joining") or j["created_at"] > week_ago]
                if len(left) != len(all_jobs):
                    _save(left)
        except Exception as e:
            print(f"[Record from here] {e}")
        await asyncio.sleep(WORKER_INTERVAL)
