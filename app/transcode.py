"""Transcoding, HLS streaming proxy, and MP4 background export manager."""

import json
import os
import re
import secrets
import sys
import uuid
import asyncio
import stat
import shutil
import subprocess
import time
from pathlib import Path
from urllib.parse import urljoin, urlparse
from datetime import datetime, timezone
from xml.sax.saxutils import escape as xml_escape
from typing import Dict, List, Optional, Tuple, Any

import httpx
from starlette.responses import Response, StreamingResponse
from starlette.background import BackgroundTask

from . import background, childproc, encoders, export_pace
from .config import TRANSCODE_DIR, FFMPEG_PATH
from .database import save_export_job
from .settings import load_settings, exports_dir

# The packaged app has no console, so Windows would open a console window for each ffmpeg it starts
NO_WINDOW = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0

HLS_SEGMENT_SECONDS = 3
# How many times one stream's FFmpeg is restarted after dying mid-stream (see _supervise)
MAX_STREAM_RESTARTS = 4
# FFmpeg that's still running but hasn't written any video for this long is stuck waiting on the Tablo
# (it waits rather than exiting when the Tablo stops sending): restart it on the same Tablo session.
STREAM_STALL_SECONDS = 10
# Restarts allowed again after this long without one (an evening of live TV can have a few hiccups)
RESTARTS_RESET_SECONDS = 600
# A stream nothing has used for this long is closed: no video fetched and no check-in from its page
# (the player checks in every minute, paused or not). Pages say when they close, but a TV browser
# switched off, a sleeping laptop or a killed browser never does, and the stream stayed open until
# TabloView restarted: holding a live tuner, pausing commercial finding, slowing exports. Long enough
# for VLC, which can't check in, to sit paused a while.
ABANDONED_SECONDS = 600
# A live TV viewer that hasn't checked in for this long (its page checks in every minute, paused
# too) has gone: a crashed TV app, a closed laptop. Shared streams drop it; the last one gone (with
# no video fetched meanwhile either) closes the stream and frees the tuner
VIEWER_GONE_SECONDS = 180
# A stream started for a player that never asked for its video: the player was closed while it was
# "Starting…" (its request cut off), and FFmpeg ran on for ABANDONED_SECONDS, slowing what came next
UNCLAIMED_SECONDS = 60
# Recordings converting slower than this (times real time) with Smooth motion barely stay ahead of
# playback, so a skip ahead starts the stream again every time (a forum user's UHD 630 at 60 fps):
# they carry on in standard motion
RECORDING_MIN_SPEED = 1.3
# Live TV keeps this much behind the live point, for pause and rewind (about 1-1.5 GB on disk)
LIVE_REWIND_MINUTES = 30
# Recordings: a small preview frame every this many seconds, for the timeline. Named by position in
# the recording (p01234.jpg = 1234 x PREVIEW_SECONDS), so a restart or a resume point fits in.
PREVIEW_SECONDS = 5
# MP4 exports: no progress for this long means the Tablo stopped sending (see _stop_stalled_export);
# past this share of the recording, what arrived is kept rather than thrown away
EXPORT_STALL_SECONDS = 60
# Exports normally read through TabloView, which sets the pace as they go (app/export_pace.py). If that
# can't be set up, they read the recording directly at twice real time (faster starves live TV and
# playback sharing the Tablo: unthrottled is about 6.5x).
EXPORT_READRATE = 2
# Recordings being watched read at most this fast (in real time), or _BUSY while live TV plays. 6 is
# about as fast as the Tablo sends (6.5x unthrottled); at 4 a forum user's skips past commercials
# caught up with the conversion in the first minutes (an NVIDIA card converting far faster than that)
PLAYBACK_READRATE = 6
PLAYBACK_READRATE_BUSY = 2
EXPORT_NEAR_END = 0.9


def run_at_full_speed(proc: subprocess.Popen) -> None:
    """Opt FFmpeg out of Windows 11 'efficiency mode' (EcoQoS). Started from a windowless background
    app it can be throttled to slow cores and low clocks, which made live conversion fall below real
    time even with idle CPU to spare."""
    if sys.platform != "win32":
        return
    try:
        import ctypes

        class PowerThrottlingState(ctypes.Structure):
            _fields_ = [("Version", ctypes.c_ulong), ("ControlMask", ctypes.c_ulong), ("StateMask", ctypes.c_ulong)]

        # ProcessPowerThrottling = 4; control EXECUTION_SPEED (1) and set it off (state 0)
        state = PowerThrottlingState(1, 1, 0)
        ctypes.windll.kernel32.SetProcessInformation(int(proc._handle), 4, ctypes.byref(state), ctypes.sizeof(state))
    except Exception as e:
        print(f"[Transcode] Couldn't turn off power throttling for FFmpeg: {e}")


def force_rmtree(path: Path, quiet: bool = False) -> bool:
    """rmtree that also handles Windows read-only files/folders, which otherwise fail with Access Denied."""
    def _clear_readonly_and_retry(func, p, exc):
        os.chmod(p, stat.S_IWRITE)
        func(p)

    try:
        shutil.rmtree(path, onexc=_clear_readonly_and_retry)
        return True
    except Exception as e:
        if not quiet:
            print(f"[TranscodeManager] Could not remove {path}: {e}")
        return False


def remove_dir_with_retry(path: Path, attempts: int = 10):
    """Remove a session folder; if a segment is still locked (e.g. a player request in flight
    right after FFmpeg is killed), keep retrying in the background for a few seconds."""
    if force_rmtree(path, quiet=True):
        return
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        force_rmtree(path)
        return

    async def _retry():
        for _ in range(attempts):
            await asyncio.sleep(1)
            if not path.exists() or force_rmtree(path, quiet=True):
                return
        force_rmtree(path)  # final attempt logs the error; startup cleanup catches leftovers

    background.start(_retry())


class StreamSession:
    def __init__(self, session_id: str, playlist_url: str):
        self.session_id = session_id
        self.playlist_url = playlist_url
        parsed = urlparse(playlist_url)
        self.base_url = f"{parsed.scheme}://{parsed.netloc}"
        self.created_at = datetime.now(timezone.utc)
        self.proc: Optional[subprocess.Popen] = None
        self.transcoded = False
        self.encoder: Optional[str] = None  # what converted it, e.g. "Intel Quick Sync" or "copy"
        self.stopped = False  # set when the player closes it, so the supervisor doesn't restart it
        self.tablo_token: Optional[str] = None  # the Tablo's watch session, ended when the last stream using it stops
        self.airing_path: Optional[str] = None  # a recording's path on the Tablo (a jump can borrow its watch session)
        self.channel_id: Optional[str] = None  # live TV: the channel (to tell TabloView's own tuners apart)
        self.supervisor: Optional[asyncio.Task] = None
        self.reception = None  # live antenna channels: picture quality meter (app/reception.py)
        self.reception_task: Optional[asyncio.Task] = None
        self.relay = None  # a recording's playback reads through TabloView (export_pace, unpaced)
        self.growing = False  # a recording still in progress (started part way in by the relay: see _seeks)
        self.last_used = time.time()  # video fetched or a check-in from its page (see ABANDONED_SECONDS)
        self.captions = True  # the video carries the broadcast's captions (not with AMD's or Apple's encoder)
        self.live = False  # live TV session (eligible for sharing across viewers on the same channel)
        self.away = False  # away-from-home bitrate-capped stream (kept separate from full-quality LAN streams)
        # Live TV viewers (tune_live_channel): id -> last check-in. A second viewer of the same channel
        # shares this stream (find_live_session); only the last one leaving stops FFmpeg and frees the
        # tuner. Stopping is per viewer, so a page stopping twice can't cut another viewer off.
        # Empty for streams nobody shares (recordings, VLC, the antenna helper): stopped as before
        self.viewers: Dict[str, float] = {}
        # A recording's stream set aside when the player skipped past it and started another one: FFmpeg
        # is stopped but what it converted is kept, so skipping back into it plays at once (park/resume)
        self.parked = False
        self.input_url: Optional[str] = None  # how it was started, to carry on converting from where it stopped
        self.start = 0
        self.plan: Optional[Dict[str, Any]] = None
        # Started for a player (start_browser_transcode): False until it fetches the video or checks in
        self.claimed: Optional[bool] = None
        self.started_at = time.time()


class TranscodeManager:
    def __init__(self):
        self.sessions: Dict[str, StreamSession] = {}
        self.export_tasks: Dict[str, asyncio.Task] = {}
        # Exports run one at a time (created on first use, inside the event loop)
        self._export_slot: Optional[asyncio.Semaphore] = None
        self.export_procs: Dict[str, subprocess.Popen] = {}  # running exports' FFmpeg, by job
        # Live channels TabloView stopped, and when: the Tablo keeps the channel on the tuner a little
        # longer, and the tuner list shouldn't call that "another app"
        self.recently_closed: Dict[str, float] = {}
        self.cancelled_exports: set = set()
        # Watch sessions being ended on the Tablo; tuning waits for these so the old channel's
        # tuner is given back before the new channel asks for one
        self._ending: set = set()
        # Smooth motion couldn't keep up with live TV on this PC: live channels use standard motion
        # until TabloView restarts (recordings aren't affected: they don't have to keep pace)
        self.smooth_live_too_slow = False
        self.smooth_recordings_too_slow = False  # the same for recordings (see RECORDING_MIN_SPEED)
        self._http = httpx.AsyncClient(timeout=30)
        self.cleanup_stale_transcodes()

    def cleanup_stale_transcodes(self):
        """Wipe old transcode temp folders on startup. A folder something is still writing to (changed
        in the last couple of minutes) belongs to a session another TabloView process is playing right
        now: left alone. Wiping it deleted a live stream's rewind (2026-10-20, twice)."""
        try:
            if TRANSCODE_DIR.exists():
                old = time.time() - 6 * 3600
                for d in TRANSCODE_DIR.iterdir():
                    if d.is_dir() and not self._in_use(d):
                        force_rmtree(d)
                    # Logs of commercial and dropout searches that failed, left behind before 1.4.3
                    elif d.is_file() and d.name.startswith(("ads_", "dropouts_")) and d.stat().st_mtime < old:
                        d.unlink(missing_ok=True)
        except Exception as e:
            print(f"[TranscodeManager] Cleanup notice: {e}")

    @staticmethod
    def _in_use(folder: Path, recent_seconds: float = 120) -> bool:
        """Anything in folder modified within recent_seconds (an FFmpeg writing a stream's pieces)."""
        cutoff = time.time() - recent_seconds
        try:
            return any(f.stat().st_mtime > cutoff for f in folder.iterdir())
        except OSError:
            return True  # can't tell: leave it

    def create_session(self, playlist_url: str) -> StreamSession:
        session_id = uuid.uuid4().hex
        sess = StreamSession(session_id, playlist_url)
        self.sessions[session_id] = sess
        return sess

    def get_session(self, session_id: str) -> Optional[StreamSession]:
        return self.sessions.get(session_id)

    def touch(self, session_id: str, viewer: Optional[str] = None) -> bool:
        """The stream is still wanted (by this viewer, if given). False if it's gone (closed, TabloView
        restarted, or this viewer was dropped as gone)."""
        sess = self.sessions.get(session_id)
        if not sess:
            return False
        now = time.time()
        sess.last_used = now
        sess.claimed = True
        if viewer:
            if viewer not in sess.viewers:
                return not sess.viewers  # (a stream without viewers: one nobody shares)
            sess.viewers[viewer] = now
        else:
            for v in sess.viewers:  # (a page from before viewer ids)
                sess.viewers[v] = now
        return True

    @staticmethod
    def add_viewer(sess: StreamSession) -> str:
        """A new viewer of this stream; its id goes back to the page, for its check-ins and its stop."""
        viewer = secrets.token_hex(8)
        sess.viewers[viewer] = time.time()
        sess.last_used = time.time()
        return viewer

    def find_live_session(self, channel_id: str, away: bool = False, captions: bool = False) -> Optional[StreamSession]:
        """Reuse an active live TV session for the same channel instead of claiming a second Tablo tuner
        and running a second FFmpeg encode. Only shares sessions with matching away-from-home quality and
        caption support."""
        for sess in self.sessions.values():
            if (sess.live and not sess.stopped and sess.transcoded and sess.channel_id == channel_id
                    and sess.away == away and (not captions or sess.captions)
                    and sess.proc is not None and sess.proc.poll() is None
                    and (TRANSCODE_DIR / sess.session_id / "playlist.m3u8").exists()):
                return sess
        return None

    def close_abandoned(self, now: Optional[float] = None) -> List[str]:
        """Close streams nothing has used for ABANDONED_SECONDS, and live ones whose viewers have all
        gone (VIEWER_GONE_SECONDS without a check-in, and no video fetched); drop gone viewers from a
        stream others still watch. Returns the closed streams' ids."""
        now = now or time.time()
        gone = []
        for sid, s in list(self.sessions.items()):
            if s.claimed is False and not s.viewers and now - s.started_at > UNCLAIMED_SECONDS:
                print(f"[Transcode] Session {sid[:8]}: closed, its player never asked for it")
                gone.append(sid)
                continue
            if now - s.last_used > ABANDONED_SECONDS:
                print(f"[Transcode] Session {sid[:8]}: closed, not used for {ABANDONED_SECONDS // 60} minutes")
                gone.append(sid)
                continue
            if not s.viewers:
                continue
            stale = [v for v, seen in s.viewers.items() if now - seen > VIEWER_GONE_SECONDS]
            if len(stale) < len(s.viewers):
                for v in stale:  # others are still watching
                    del s.viewers[v]
                    print(f"[Transcode] Session {sid[:8]}: a viewer stopped checking in ({len(s.viewers)} left)")
            elif now - s.last_used > VIEWER_GONE_SECONDS:
                print(f"[Transcode] Session {sid[:8]}: closed, its viewers have gone")
                gone.append(sid)
        for sid in gone:
            self.stop_session(sid, force=True)
        return gone

    async def abandoned_loop(self) -> None:
        while True:
            await asyncio.sleep(20)
            try:
                self.close_abandoned()
            except Exception as e:
                print(f"[Transcode] Closing unused streams failed: {e}")

    def start_measure(self, sess: StreamSession, input_url: str) -> None:
        """Antenna helper: decode a live channel only to measure it (no video for a player), so it's
        light on the PC; the picture quality meter follows its log as for live TV."""
        session_dir = TRANSCODE_DIR / sess.session_id
        session_dir.mkdir(exist_ok=True, parents=True)
        cmd = [FFMPEG_PATH, "-y", "-protocol_whitelist", "file,http,https,tcp,tls,crypto",
               "-fflags", "+discardcorrupt", "-i", input_url, "-map", "0:v:0", "-f", "null", "-"]
        with open(session_dir / "ffmpeg.log", "w", encoding="utf-8") as f:
            sess.proc = subprocess.Popen(cmd, stdout=f, stderr=subprocess.STDOUT, cwd=str(session_dir),
                                         creationflags=NO_WINDOW, **childproc.popen_kwargs())
        childproc.tie_to_app(sess.proc)
        run_at_full_speed(sess.proc)  # throttled, it falls behind live TV and looks like lost frames
        sess.encoder = "measure only"
        self.start_reception(sess)

    def start_reception(self, sess: StreamSession) -> None:
        """Follow a live antenna channel's FFmpeg log once a second for the picture quality meter."""
        from .reception import Meter
        sess.reception = Meter(TRANSCODE_DIR / sess.session_id / "ffmpeg.log")

        async def follow():
            while not sess.stopped:
                sess.reception.sample()
                await asyncio.sleep(1)

        sess.reception_task = asyncio.create_task(follow())

    async def wait_for_ended_sessions(self, timeout: float = 5.0) -> None:
        """Wait (briefly) until the Tablo has been told about every watch session just stopped."""
        if self._ending:
            await asyncio.wait(list(self._ending), timeout=timeout)

    def stop_session(self, session_id: str, force: bool = False, viewer: Optional[str] = None):
        """Stop a stream, or with others still watching it, only this viewer's share of it. Without a
        viewer id (a page from before them), the one seen least recently leaves."""
        existing = self.sessions.get(session_id)
        if not force and existing and existing.viewers:
            before = len(existing.viewers)
            if viewer:
                existing.viewers.pop(viewer, None)
            elif before > 1:
                del existing.viewers[min(existing.viewers, key=existing.viewers.get)]
            else:
                existing.viewers.clear()
            if existing.viewers:
                if len(existing.viewers) < before:
                    print(f"[Transcode] Session {session_id[:8]}: a viewer left ({len(existing.viewers)} still watching)")
                return
        sess = self.sessions.pop(session_id, None)
        if sess:
            sess.stopped = True
            if sess.channel_id:
                self.recently_closed[sess.channel_id] = time.time()
            if sess.supervisor:
                sess.supervisor.cancel()
            if sess.reception_task:
                sess.reception_task.cancel()
            export_pace.close_relay(sess.relay)
            # A jump's stream can share the watch session of the one it was started from (see
            # borrowable): the Tablo is told only when the last of them stops
            shared = sess.tablo_token and any(s.tablo_token == sess.tablo_token for s in self.sessions.values())
            if sess.tablo_token and not shared:
                # Free the tuner on the Tablo now rather than when its session times out
                from .tablo_client import tablo_manager
                try:
                    task = asyncio.get_running_loop().create_task(tablo_manager.end_watch_session(sess.tablo_token))
                    self._ending.add(task)
                    task.add_done_callback(self._ending.discard)
                except RuntimeError:
                    pass  # no event loop (shutting down)
        if sess and sess.proc:
            try:
                sess.proc.kill()
                sess.proc.wait(timeout=2)
            except Exception:
                pass
        session_dir = TRANSCODE_DIR / session_id
        if session_dir.exists():
            remove_dir_with_retry(session_dir)

    def rewrite_manifest(self, manifest_text: str, session_id: str, playlist_url: str) -> str:
        """Rewrite relative HLS segment and playlist URLs to route through proxy."""
        playlist_base = playlist_url.rsplit("/", 1)[0] + "/"
        lines = []

        for line in manifest_text.splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                lines.append(line)
                continue

            # If line is an absolute URL
            if stripped.startswith(("http://", "https://")):
                parsed = urlparse(stripped)
                rel = parsed.path.lstrip("/")
                if parsed.query:
                    rel += "?" + parsed.query
            else:
                # Relative URL
                full_url = urljoin(playlist_base, stripped)
                parsed = urlparse(full_url)
                rel = parsed.path.lstrip("/")
                if parsed.query:
                    rel += "?" + parsed.query

            lines.append(f"/api/hls/{session_id}/{rel}")

        return "\n".join(lines)

    async def proxy_hls_request(self, session_id: str, subpath: str, query_string: str = "",
                                range_header: Optional[str] = None) -> Response:
        """Proxy HLS segments and manifests from Tablo device. A recording is one big file read in
        byte ranges (#EXT-X-BYTERANGE): the player's Range is passed on, or every piece fetched and
        sent the whole recording, and VLC/FFmpeg gave up ("Unexpected offset")."""
        sess = self.get_session(session_id)
        if not sess:
            return Response(content="Session expired or not found", status_code=404)
        sess.last_used = time.time()

        if subpath == "playlist.m3u8":
            target_url = sess.playlist_url
        else:
            target_url = f"{sess.base_url}/{subpath.lstrip('/')}"
            if query_string:
                target_url += f"?{query_string}"

        hls_type = "application/vnd.apple.mpegurl"

        try:
            headers = {"Range": range_header} if range_header and not subpath.endswith(".m3u8") else None
            resp = await self._http.get(target_url, headers=headers, timeout=15)
            if resp.status_code not in (200, 206):
                return Response(content=resp.content, status_code=resp.status_code)

            content_type = resp.headers.get("content-type", "")
            if "mpegurl" in content_type.lower() or subpath.endswith(".m3u8"):
                rewritten = self.rewrite_manifest(resp.text, session_id, target_url)
                return Response(
                    content=rewritten,
                    media_type=hls_type,
                    headers={
                        "Cache-Control": "no-cache, no-store",
                        "Content-Disposition": "inline"
                    }
                )

            # Transport stream segment (.ts), or a byte range of a recording's one file
            out_headers = {"Cache-Control": "max-age=3600", "Accept-Ranges": "bytes"}  # same-origin only (no ACAO)
            if resp.status_code == 206 and resp.headers.get("content-range"):
                out_headers["Content-Range"] = resp.headers["content-range"]
            return Response(
                content=resp.content,
                status_code=resp.status_code,
                media_type="video/mp2t" if subpath.endswith(".ts") else content_type,
                headers=out_headers,
            )
        except Exception as e:
            return Response(content=f"Proxy error: {e}", status_code=502)

    async def probe_video_codec(self, url: str) -> Optional[str]:
        """The stream's video codec (e.g. 'h264', 'mpeg2video'), or None if it can't be read quickly."""
        def run() -> str:
            try:
                return subprocess.run([FFMPEG_PATH, "-hide_banner", "-i", url], capture_output=True, text=True, encoding="utf-8", errors="replace",
                                      timeout=10, creationflags=NO_WINDOW).stderr
            except Exception:
                return ""
        m = re.search(r"Video: (\w+)", await asyncio.to_thread(run))
        return m.group(1) if m else None

    def _video_plan(self, passthrough: bool, away: bool = False, captions: bool = False) -> Dict[str, Any]:
        """Encoder and filters from the Playback settings (see app/encoders.py). away: the device is
        watching over Tailscale, where Settings → Playback can ask for a smaller picture. captions: the
        player has captions on, so an encoder that drops them (AMD's, Apple's) gives way to the CPU for
        this stream only; the next one without captions goes back to the graphics chip."""
        settings = load_settings()
        quality = settings.get("video_quality") or "auto"
        size = encoders.AWAY_PICTURES.get(str(settings.get("away_picture") or "full")) if away else None
        if passthrough and not size:
            return {"encoder": None, "smooth": False, "quality": quality, "size": None}
        enc = encoders.choose(quality)
        if captions and not encoders.keeps_captions(enc):
            # (standard motion: 60 fps would work the CPU twice as hard)
            return {"encoder": encoders.cpu_fallback(quality), "smooth": False, "quality": quality, "size": size,
                    "for_captions": True}
        # Smooth motion (60 fps) is opt-in: it works the graphics chip twice as hard. (Its Quick Sync
        # failures, 4 of 6 one-minute runs, were fixed by encoders.QSV_STABLE: 2 of 2 two-minute runs clean)
        smooth = bool(settings.get("smooth_motion"))
        # (no 60 fps in a smaller picture: it's for a slow connection)
        return {"encoder": enc, "smooth": smooth and quality != "fastest" and not size, "quality": quality, "size": size}

    def live_tv_playing(self) -> bool:
        """Live TV playing through TabloView, or in another app on the Tablo (as last checked for exports)."""
        from . import tuner
        return (any(s.live and not s.stopped for s in self.sessions.values()) or bool(tuner.streams)
                or bool(export_pace._tuners.get("busy")))

    def _build_cmd(self, input_url: str, start: int, live: bool, plan: Dict[str, Any], session_dir: Path,
                   resume: bool = False, seek: bool = True, local: bool = False) -> List[str]:
        if local:
            # A file on this PC (an export played from Downloads): converted as fast as the PC can,
            # so a jump ahead soon has its spot ready, and FFmpeg writes the end marker itself
            read_args = []
            hls_args = ["-hls_list_size", "0", "-hls_playlist_type", "event", "-hls_flags", "independent_segments"]
        elif live:
            # Keep the last LIVE_REWIND_MINUTES so live TV can be paused and rewound
            read_args = []
            hls_args = ["-hls_list_size", str(LIVE_REWIND_MINUTES * 60 // HLS_SEGMENT_SECONDS),
                        "-hls_flags", "delete_segments+independent_segments"]
        else:
            # Stay well ahead of playback without racing through the whole file: unthrottled, a
            # recording transcodes several times faster than real time and starves a live stream
            # playing at the same time. With no live TV playing, up to PLAYBACK_READRATE: at 2x,
            # a few skips past commercials outran what was converted, and each one started the stream again
            # A recording still in progress comes as a growing playlist, which FFmpeg treats as live TV
            # and joins 3 pieces from the end, at "now" (a forum user: the Windows app, like Tablo's
            # phone app, couldn't start one from the beginning). From the first piece, -ss seeks as usual
            # (checked with FFmpeg 9.0.1 on a playlist without its end marker); finished ones ignore it
            rate = PLAYBACK_READRATE_BUSY if self.live_tv_playing() else PLAYBACK_READRATE
            read_args = ["-live_start_index", "0", "-readrate", f"{rate:g}", "-readrate_initial_burst", "30"]
            # No end marker from FFmpeg: it also writes one when it crashes, and a player that sees it
            # stops for good. _supervise adds it when the recording has really been converted to the end.
            hls_args = ["-hls_list_size", "0", "-hls_playlist_type", "event", "-hls_flags", "independent_segments+omit_endlist"]
        if resume:
            # Continuing after FFmpeg died: add to the same playlist (FFmpeg numbers on from its last
            # segment) with a discontinuity marker so the player handles the restarted timestamps
            i = hls_args.index("-hls_flags") + 1
            hls_args[i] += "+append_list+discont_start"

        enc = plan["encoder"]
        if enc is None:
            # Already browser-friendly H.264 (streaming channels): repackage without re-encoding
            video = ["-c:v", "copy"]
        else:
            # Deinterlace only frames that are interlaced (1080i), leaving 720p/progressive alone;
            # send_field turns each field into a frame (60 fps) for smooth motion. It also doubles
            # sources that are already 60 fps (720p), so cap the result at 59.94. Without smooth
            # motion 720p channels (ABC, Fox) come down to 29.97 like 1080i ones: at 60 fps they made
            # the Google TV app skip and lag (2026-10-29, Shark Tank on ABC through AMD AMF)
            deint = ("bwdif=mode=send_field:deint=interlaced,fps=60000/1001" if plan["smooth"]
                     else "bwdif=mode=send_frame:deint=interlaced,fps=30000/1001")
            if plan.get("size"):
                # Away from home, smaller: never larger than the broadcast, at a capped bitrate
                height, kbps = plan["size"]
                deint += f",scale=-2:'min({height},ih)'"
                enc = encoders.capped(enc, kbps)
            video = [*encoders.video_args(enc, deint),
                     # A keyframe every segment: segments start cleanly and playback starts sooner
                     "-force_key_frames", f"expr:gte(t,n_forced*{HLS_SEGMENT_SECONDS})"]

        return [
            FFMPEG_PATH,
            "-y",
            "-protocol_whitelist", "file,http,https,tcp,tls,crypto",
            # Drop corrupt packets from the OTA feed instead of decoding garbage
            "-fflags", "+discardcorrupt",
            *(["-ss", str(int(start))] if seek and start and start > 0 else []),
            *read_args,
            "-i", input_url,
            *video,
            # Video and sound only: a stream's own subtitle track (WebVTT, in some playlists' channels)
            # and ad markers (SCTE-35) left the browser with a picture size and nothing to play.
            # Broadcast captions travel inside the video and aren't affected
            "-sn", "-dn",
            # Stretch/pad audio to its timestamps so input gaps cause a short blip, not garbled sound.
            # 5.1 is mixed to stereo with the centre (dialogue) channel at full level and the
            # surrounds lowered, so speech isn't drowned out
            "-af", "aresample=async=1:ochl=stereo:clev=1.0:slev=0.6",
            "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "48000",
            "-f", "hls",
            "-hls_time", str(HLS_SEGMENT_SECONDS),
            *hls_args,
            "-hls_segment_filename", str(session_dir / "%05d.ts"),
            str(session_dir / "playlist.m3u8"),
            # (Left out when the Tablo's own previews of the whole recording are here: it held the
            # first piece of each jump back 1-2 s, FFmpeg keeping its two outputs in step)
            *([] if live or plan.get("frame_previews") is False else self._preview_output(start, session_dir)),
        ]

    @staticmethod
    def _preview_output(start: int, session_dir: Path) -> List[str]:
        """A second output: timeline preview frames from the video FFmpeg is decoding anyway (scaled
        down, so interlacing doesn't show). Nothing extra is read from the Tablo."""
        return ["-map", "0:v:0", "-vf", f"fps=1/{PREVIEW_SECONDS}:round=down,scale=256:-2", "-q:v", "6",
                "-start_number", str(int(start or 0) // PREVIEW_SECONDS), "-f", "image2",
                str(session_dir / "p%05d.jpg")]

    async def start_browser_transcode(self, session_id: str, input_url: str, start: int = 0, live: bool = True,
                                      passthrough: bool = False, away: bool = False, captions: bool = False,
                                      frame_previews: bool = True, growing: bool = False) -> str:
        """Convert a Tablo stream into H.264/AAC HLS for the browser player.

        live=True keeps a rolling ~90 s window (live TV). For recordings (live=False) every segment is
        kept so the player can seek anywhere already converted, and `start` (seconds) resumes mid-show.
        passthrough=True copies the video as is (for streams that are already H.264).
        If a graphics-chip encoder or the copy fails before producing anything, it retries on the CPU.
        """
        sess = self.get_session(session_id)
        if not sess:
            raise ValueError(f"Session {session_id} not found")

        session_dir = TRANSCODE_DIR / session_id
        session_dir.mkdir(exist_ok=True, parents=True)
        playlist_output = session_dir / "playlist.m3u8"

        if not live and sess.relay is None:
            # A recording: read through TabloView, which hands FFmpeg the pieces cleanly across the
            # joins between the Tablo's files (export_pace); live TV is one growing file
            sess.relay = export_pace.open_relay(input_url, paced=False)
            if sess.relay:
                input_url = sess.relay.url
        sess.growing = growing and not live
        plan = await asyncio.to_thread(self._video_plan, passthrough, away, captions)
        if not frame_previews:
            plan = {**plan, "frame_previews": False}
        if plan["smooth"] and (self.smooth_live_too_slow if live else self.smooth_recordings_too_slow):
            plan = {**plan, "smooth": False}  # this PC couldn't keep up with it earlier (see _supervise)
        sess.claimed = False if sess.claimed is None else sess.claimed
        sess.started_at = time.time()
        for attempt in range(2):
            cmd = self._build_cmd(input_url, start, live, plan, session_dir, seek=self._seeks(sess, start))
            # The child process keeps its own inherited handle; close ours right away
            with open(session_dir / "ffmpeg.log", "w", encoding="utf-8") as f:
                proc = subprocess.Popen(cmd, stdout=f, stderr=subprocess.STDOUT, cwd=str(session_dir),
                                        creationflags=NO_WINDOW, **childproc.popen_kwargs())
            childproc.tie_to_app(proc)
            run_at_full_speed(proc)
            sess.proc = proc
            sess.transcoded = True
            sess.live = live
            sess.away = away
            sess.encoder = "copy" if plan["encoder"] is None else plan["encoder"]["label"]

            # Wait up to 12 seconds for the first segments. Live TV waits for 2, for a smooth start; a
            # recording converts well ahead of playback, so 1 will do (a second or so less "Starting…" at
            # each jump past what's converted, which a forum user's skips over commercials ran into)
            ready = False
            needed = 2 if live else 1
            for _ in range(30):
                if self._pieces(playlist_output) >= needed:
                    if needed == 1 and self._pieces(playlist_output) < 2 and proc.poll() is None:
                        # (a moment more: FFmpeg ending right after its only piece is the recording's
                        # end, played and stopped as ended_short, not started again by _supervise)
                        await asyncio.sleep(0.4)
                    ready = True
                    break
                if proc.poll() is not None:
                    break
                await asyncio.sleep(0.4)

            # Video written and FFmpeg gone: the end of the recording, less than two pieces of it (a jump
            # to its last seconds). The timeline previews' output got no frame and FFmpeg exited with an
            # error, and Quick Sync was taken for broken until TabloView restarted
            # (A recording is ready at one piece, so this is checked whether or not it counted as ready)
            ended_short = (not live and proc.poll() is not None and self._playlist_seconds(session_dir) > 0
                           and self._pieces(playlist_output) < 2)
            failed = not ready and not ended_short and proc.poll() not in (None, 0)
            if not failed or attempt == 1:
                break
            # Fall back to CPU encoding (the hardware encoder or the copy didn't work for this stream)
            enc = plan["encoder"]
            if enc is not None and enc["hardware"]:
                encoders.mark_failed(enc["name"])
            elif enc is not None:
                break  # already on the CPU: nothing else to try
            why = self._ffmpeg_reason(session_dir)
            print(f"[Transcode] {sess.encoder} failed for session {session_id}{f' ({why})' if why else ''}; "
                  f"retrying on the CPU")
            plan = {**plan, "encoder": encoders.cpu_fallback(plan["quality"]),
                    "smooth": plan["smooth"] and plan["encoder"] is not None}
            for old in session_dir.glob("*.ts"):
                old.unlink(missing_ok=True)
            playlist_output.unlink(missing_ok=True)

        sess.captions = encoders.keeps_captions(plan["encoder"])
        if sess.growing and sess.relay and start > 0:
            start = sess.relay.skipped  # where the stream really starts (the player's bar goes by it)
        sess.input_url, sess.start, sess.plan = input_url, start, plan
        away_note = f", away from home at {plan['size'][0]}p" if plan.get("size") else ""
        cc_note = ", for captions" if plan.get("for_captions") else ""
        print(f"[Transcode] Session {session_id[:8]}: {sess.encoder}{', 60 fps' if plan['smooth'] else ''}{away_note}{cc_note}")
        if ready and not ended_short:
            sess.supervisor = asyncio.create_task(self._supervise(sess, input_url, start, live, plan, session_dir))
        elif ended_short:
            self._end_playlist(session_dir)  # (all there is: the player plays it and stops)
        return f"/api/transcoded/{session_id}/playlist.m3u8"

    @staticmethod
    def probe_file(path: Path) -> Dict[str, Any]:
        """A file's video and sound codecs ('h264', 'aac'...; '' if it has none) and its length in seconds."""
        try:
            err = subprocess.run([FFMPEG_PATH, "-hide_banner", "-i", str(path)], capture_output=True, text=True,
                                 timeout=20, creationflags=NO_WINDOW, encoding="utf-8", errors="replace").stderr
        except Exception:
            err = ""
        video = re.search(r"Video: (\w+)", err)
        audio = re.search(r"Audio: (\w+)", err)
        d = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", err)
        return {"video": video.group(1) if video else "", "audio": audio.group(1) if audio else "",
                "seconds": int(d and (int(d.group(1)) * 3600 + int(d.group(2)) * 60 + float(d.group(3))) or 0)}

    async def start_file_transcode(self, session_id: str, path: Path) -> str:
        """Convert a file on this PC for the browser player: an export in the Original format (the
        broadcast's MPEG-2 video and Dolby Digital sound, which browsers can't play). Smaller exports
        are H.264 and AAC already and play as they are (see /api/exports/{id}/play)."""
        sess = self.get_session(session_id)
        if not sess:
            raise ValueError(f"Session {session_id} not found")
        session_dir = TRANSCODE_DIR / session_id
        session_dir.mkdir(exist_ok=True, parents=True)
        playlist_output = session_dir / "playlist.m3u8"
        plan = await asyncio.to_thread(self._video_plan, False)
        plan = {**plan, "smooth": False, "frame_previews": False}
        sess.claimed = False
        sess.started_at = time.time()
        for attempt in range(2):
            cmd = self._build_cmd(str(path), 0, False, plan, session_dir, local=True)
            with open(session_dir / "ffmpeg.log", "w", encoding="utf-8") as f:
                proc = subprocess.Popen(cmd, stdout=f, stderr=subprocess.STDOUT, cwd=str(session_dir),
                                        creationflags=NO_WINDOW, **childproc.popen_kwargs())
            childproc.tie_to_app(proc)
            sess.proc, sess.transcoded, sess.live = proc, True, False
            sess.encoder = plan["encoder"]["label"]
            ready = False
            for _ in range(30):
                if self._pieces(playlist_output) >= 2 or (proc.poll() == 0 and self._pieces(playlist_output)):
                    ready = True
                    break
                if proc.poll() is not None:
                    break
                await asyncio.sleep(0.4)
            if ready or attempt == 1 or not plan["encoder"]["hardware"]:
                break
            encoders.mark_failed(plan["encoder"]["name"])
            why = self._ffmpeg_reason(session_dir)
            print(f"[Transcode] {sess.encoder} failed for {path.name}{f' ({why})' if why else ''}; retrying on the CPU")
            if proc.poll() is None:
                proc.kill()
            plan = {**plan, "encoder": encoders.cpu_fallback(plan["quality"])}
            for old in session_dir.glob("*.ts"):
                old.unlink(missing_ok=True)
            playlist_output.unlink(missing_ok=True)
        sess.captions = encoders.keeps_captions(plan["encoder"])
        sess.input_url, sess.start, sess.plan = str(path), 0, plan
        print(f"[Transcode] Session {session_id[:8]}: {path.name} from Downloads, {sess.encoder}")
        return f"/api/transcoded/{session_id}/playlist.m3u8"

    @staticmethod
    def _seeks(sess: StreamSession, start: float) -> bool:
        """Whether FFmpeg starts the recording at `start` itself (-ss). A recording still in progress comes as a
        growing playlist, where FFmpeg can't start part way: it converted from the beginning, and the
        player, showing the start point on its bar, played the beginning (a forum user's Survivor,
        2026-12-09, opened again 50 minutes in). Its relay leaves out the pieces before the point instead."""
        if sess.growing and sess.relay:
            sess.relay.skip = sess.relay.skipped = float(start or 0)
            return False
        return True

    @staticmethod
    def _pieces(playlist: Path) -> int:
        try:
            return len(re.findall(r"\.ts", playlist.read_text(encoding="utf-8")))
        except OSError:
            return 0

    async def borrowable(self, session_id: Optional[str], airing_path: str) -> Optional[StreamSession]:
        """A stream of the same recording whose Tablo watch session a jump can use instead of asking the
        Tablo for a new one (about 2 s of the wait), if the Tablo still serves its playlist. A playlist it
        no longer serves would fail FFmpeg, and that failure would be taken for the encoder's."""
        sess = self.sessions.get(session_id or "")
        if not sess or sess.stopped or sess.live or not sess.tablo_token or sess.airing_path != airing_path:
            return None
        try:
            resp = await self._http.get(sess.playlist_url, timeout=5)
            return sess if resp.status_code == 200 and "#EXTM3U" in resp.text else None
        except Exception:
            return None

    def park_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        """Set a recording's stream aside (see StreamSession.parked): its FFmpeg stops, so it doesn't take
        the encoder from the stream that replaces it. Returns where it starts in the recording and how
        many seconds of it are converted, or None if it can't be parked (gone, or live TV)."""
        sess = self.sessions.get(session_id)
        if not sess or sess.stopped or sess.live or not sess.transcoded or sess.input_url is None:
            return None
        if not sess.parked:
            sess.parked = True
            if sess.supervisor:
                sess.supervisor.cancel()
                sess.supervisor = None
            if sess.proc and sess.proc.poll() is None:
                try:
                    sess.proc.kill()
                    sess.proc.wait(timeout=2)
                except Exception:
                    pass
            print(f"[Transcode] Session {session_id[:8]}: set aside (skipped past it)")
        session_dir = TRANSCODE_DIR / session_id
        return {"start": sess.start, "seconds": self._playlist_seconds(session_dir),
                "captions": sess.captions}

    async def resume_session(self, session_id: str) -> Optional[str]:
        """Play a parked stream again: FFmpeg carries on converting where it stopped, adding to the same
        playlist (as after a crash, see _supervise). Returns its stream URL, or None if it's gone."""
        sess = self.sessions.get(session_id)
        if not sess or sess.stopped or sess.input_url is None:
            return None
        url = f"/api/transcoded/{session_id}/playlist.m3u8"
        sess.last_used = time.time()
        if not sess.parked:
            return url
        sess.parked = False
        session_dir = TRANSCODE_DIR / session_id
        try:
            ended = "#EXT-X-ENDLIST" in (session_dir / "playlist.m3u8").read_text(encoding="utf-8")
        except OSError:
            return None
        if ended:
            return url  # converted to the end already
        resume_at = int(sess.start + self._playlist_seconds(session_dir))
        cmd = self._build_cmd(sess.input_url, resume_at, False, sess.plan, session_dir, resume=True,
                              seek=self._seeks(sess, resume_at))
        with open(session_dir / "ffmpeg.log", "a", encoding="utf-8") as f:
            f.write(f"\n===== carrying on at {resume_at} s =====\n")
            f.flush()
            sess.proc = subprocess.Popen(cmd, stdout=f, stderr=subprocess.STDOUT, cwd=str(session_dir),
                                         creationflags=NO_WINDOW, **childproc.popen_kwargs())
        childproc.tie_to_app(sess.proc)
        run_at_full_speed(sess.proc)
        sess.supervisor = asyncio.create_task(self._supervise(sess, sess.input_url, sess.start, False, sess.plan, session_dir))
        print(f"[Transcode] Session {session_id[:8]}: playing again, converting on from {resume_at} s")
        return url

    @staticmethod
    def _playlist_seconds(session_dir: Path) -> float:
        """Seconds converted so far, from the session's playlist."""
        try:
            text = (session_dir / "playlist.m3u8").read_text(encoding="utf-8")
        except OSError:
            return 0.0
        return sum(float(x) for x in re.findall(r"#EXTINF:([\d.]+)", text))

    async def _supervise(self, sess: StreamSession, input_url: str, start: int, live: bool,
                         plan: Dict[str, Any], session_dir: Path) -> None:
        """Keep a stream going if FFmpeg dies part way through: a graphics-chip encoder can fail at
        random ("device failed"), and the Tablo sometimes stops sending for a moment. FFmpeg is
        restarted where it stopped, adding to the same playlist, so the player (which has several
        seconds buffered) carries on. A second failure of a hardware encoder switches this stream to
        the CPU's fastest setting."""
        restarts, last_restart = 0, time.monotonic()
        while restarts < MAX_STREAM_RESTARTS:
            started = last_size = None
            last_change = time.monotonic()
            while sess.proc.poll() is None:
                await asyncio.sleep(1)
                now = time.monotonic()
                started = started or now
                if restarts and now - last_restart > RESTARTS_RESET_SECONDS:
                    restarts = 0
                size = self._playlist_size(session_dir)
                if size != last_size:
                    last_size, last_change = size, now
                elif now - last_change > STREAM_STALL_SECONDS and now - started > STREAM_STALL_SECONDS:
                    print(f"[Transcode] Session {sess.session_id[:8]}: no video from the Tablo for "
                          f"{STREAM_STALL_SECONDS} s; restarting FFmpeg")
                    sess.proc.kill()
                    sess.proc.wait(timeout=5)
                    break
                if live and plan["smooth"] and self._falling_behind(session_dir):
                    # Live TV arrives in real time; converting slower than that means the picture falls
                    # further and further behind (WTHR with Smooth motion: 0.5x, 29 of 60 frames a
                    # second). Carry on in standard motion: restarted below, adding to the same playlist.
                    print(f"[Transcode] Session {sess.session_id[:8]}: Smooth motion can't keep up with live TV "
                          f"on this PC; using standard motion for live TV")
                    self.smooth_live_too_slow = True
                    plan = {**plan, "smooth": False}
                    sess.proc.kill()
                    sess.proc.wait(timeout=5)
                elif not live and plan["smooth"] and self._falling_behind(session_dir, RECORDING_MIN_SPEED):
                    print(f"[Transcode] Session {sess.session_id[:8]}: Smooth motion converts this recording too "
                          f"slowly to stay ahead of skips on this PC; using standard motion for recordings")
                    self.smooth_recordings_too_slow = True
                    plan = {**plan, "smooth": False}
                    sess.plan = plan
                    sess.proc.kill()
                    sess.proc.wait(timeout=5)
            if sess.stopped or self.sessions.get(sess.session_id) is not sess:
                return
            if sess.proc.returncode == 0:
                if not live:
                    self._end_playlist(session_dir)
                return
            restarts += 1
            last_restart = time.monotonic()
            enc = plan["encoder"]
            if enc is not None and enc["hardware"] and restarts >= 2:
                plan = {**plan, "encoder": encoders.choose("fastest"), "smooth": False}
            sess.plan = plan  # (a stream set aside and played again carries on with it)
            done = self._playlist_seconds(session_dir)
            resume_at = start if live else int(start + done)
            why = self._ffmpeg_reason(session_dir)
            print(f"[Transcode] Session {sess.session_id[:8]}: FFmpeg stopped (code {sess.proc.returncode}"
                  f"{f': {why}' if why else ''}); "
                  f"restart {restarts} with {plan['encoder']['label'] if plan['encoder'] else 'copy'}"
                  f"{'' if live else f' at {resume_at} s'}")
            cmd = self._build_cmd(input_url, resume_at, live, plan, session_dir, resume=True,
                                  seek=live or self._seeks(sess, resume_at))
            with open(session_dir / "ffmpeg.log", "a", encoding="utf-8") as f:
                f.write(f"\n===== restart {restarts} =====\n")
                f.flush()
                sess.proc = subprocess.Popen(cmd, stdout=f, stderr=subprocess.STDOUT, cwd=str(session_dir),
                                             creationflags=NO_WINDOW, **childproc.popen_kwargs())
            childproc.tie_to_app(sess.proc)
            run_at_full_speed(sess.proc)
            sess.encoder = "copy" if plan["encoder"] is None else plan["encoder"]["label"]
            # A restart that dies straight away counts against the limit too
            await asyncio.sleep(3)

    @staticmethod
    def _ffmpeg_reason(session_dir: Path) -> str:
        """FFmpeg's last error in the session's log, for TabloView's own log when a stream stops: the
        exit code alone didn't say why (a Mac user's VideoToolbox stopping with code 183). Its progress
        lines and "Opening ..." notes are left out."""
        try:
            with open(session_dir / "ffmpeg.log", "rb") as f:
                f.seek(0, 2)
                f.seek(max(0, f.tell() - 8192))
                tail = f.read().decode("utf-8", errors="replace")
        except OSError:
            return ""
        skip = ("frame=", "size=", "video:", "Opening '", "=====", "Conversion failed", "Exiting normally")
        lines = [s.strip() for s in tail.splitlines() if s.strip() and not s.strip().startswith(skip)
                 and "Opening '" not in s and "speed=" not in s and "audio:" not in s]
        return " / ".join(lines[-2:])[-240:]

    @staticmethod
    def _playlist_size(session_dir: Path) -> Tuple[int, int]:
        """When the playlist last changed, and its size. (A full live playlist can keep the same size:
        each new piece replaces the oldest.)"""
        try:
            st = (session_dir / "playlist.m3u8").stat()
            return st.st_mtime_ns, st.st_size
        except OSError:
            return 0, -1

    @staticmethod
    def _falling_behind(session_dir: Path, min_speed: float = 0.85) -> bool:
        """FFmpeg's own progress report: after 30 s, converting at under min_speed times real time on
        average. (A live channel that keeps up reads 0.95-1.0x once the first few seconds are past.)"""
        try:
            with open(session_dir / "ffmpeg.log", "rb") as f:
                f.seek(0, 2)
                f.seek(max(0, f.tell() - 4096))
                tail = f.read().decode("utf-8", errors="replace")
        except OSError:
            return False
        m = re.findall(r"speed=\s*([\d.]+)x\s+elapsed=(\d+):(\d+):([\d.]+)", tail)
        if not m:
            return False
        speed, h, mins, secs = m[-1]
        elapsed = int(h) * 3600 + int(mins) * 60 + float(secs)
        return elapsed >= 30 and float(speed) < min_speed

    @staticmethod
    def _end_playlist(session_dir: Path) -> None:
        """The recording is converted to the end: tell the player there's nothing more coming."""
        playlist = session_dir / "playlist.m3u8"
        try:
            text = playlist.read_text(encoding="utf-8")
            if "#EXT-X-ENDLIST" not in text:
                playlist.write_text(text.rstrip("\n") + "\n#EXT-X-ENDLIST\n", encoding="utf-8")
        except OSError as e:
            print(f"[Transcode] Couldn't finish the playlist: {e}")

    def clean_filename(self, name: str) -> str:
        """Sanitize filename for Windows/macOS/Linux."""
        cleaned = re.sub(r'[\\/*?:"<>|]', "", name).strip()
        return cleaned or "Tablo_Recording"

    def export_name(self, episode: Dict[str, Any]) -> Tuple[str, str]:
        """(file name, label for Downloads): "Show - S01E02 - Title.mp4". Without season and episode
        numbers the air date tells recordings apart, "Show - 2026-10-27.mp4" (a forum report: every
        export of a show the guide doesn't number, like Bugs Bunny and Friends on MeTV Toons, was
        "Bugs Bunny and Friends.mp4", each one replacing the last)."""
        show_title = self.clean_filename(episode.get("show_title") or "Show")
        season = int(episode.get("season_number") or 0)
        ep_num = int(episode.get("episode_number") or 0)
        ep_title = self.clean_filename(episode["title"]) if episode.get("title") else ""
        day = ""
        try:
            aired = datetime.fromisoformat(str(episode.get("air_date") or "").replace("Z", "+00:00"))
            day = aired.astimezone().strftime("%Y-%m-%d")  # the local date it aired
        except ValueError:
            pass
        if season > 0 and ep_num > 0:
            tag = f"S{season:02d}E{ep_num:02d}"
        elif ep_num > 0:
            tag = f"E{ep_num:02d}"
        else:
            tag = day
        prefix = f"{show_title} - {tag}" if tag else show_title
        filename = f"{prefix} - {ep_title}.mp4" if ep_title and ep_title != show_title else f"{prefix}.mp4"
        return filename, f"{show_title} ({tag})" if tag else show_title

    def export_folder(self, episode: Dict[str, Any]) -> Path:
        """The export folder, or with "show folders" on, Show\\Season 01 inside it: the layout Plex,
        Jellyfin and Kodi expect, so they match the show and episode and fetch its details. Without a
        season number the file goes in the show's folder (Plex matches "Show - 2026-10-27" by date)."""
        folder = exports_dir()
        if not load_settings().get("export_show_folders"):
            return folder
        # Windows drops a trailing dot or space from a folder name (Mr. Robot., "Show ")
        show = self.clean_filename(episode.get("show_title") or "Show").rstrip(". ") or "Show"
        folder = folder / show
        season = int(episode.get("season_number") or 0)
        return folder / f"Season {season:02d}" if season > 0 else folder

    @staticmethod
    def _episode_facts(episode: Dict[str, Any]) -> Dict[str, Any]:
        """What an export says about itself (tags in the MP4, the .nfo file)."""
        show = (episode.get("show_title") or "").strip()
        raw = episode.get("raw_json") or {}
        try:
            raw = json.loads(raw) if isinstance(raw, str) else raw
        except ValueError:
            raw = {}
        # The episode's first airing (what Plex and Kodi match on), or the day this recording aired
        aired = str(((raw.get("episode") or {}).get("orig_air_date")) or "")[:10]
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", aired):
            try:
                aired = datetime.fromisoformat(str(episode.get("air_date") or "").replace("Z", "+00:00")) \
                    .astimezone().strftime("%Y-%m-%d")
            except ValueError:
                aired = ""
        return {"show": show, "title": (episode.get("title") or "").strip() or show,
                "season": int(episode.get("season_number") or 0), "episode": int(episode.get("episode_number") or 0),
                "plot": (episode.get("description") or "").strip(), "aired": aired,
                "network": (episode.get("network") or episode.get("channel_name") or "").strip()}

    @classmethod
    def export_tags(cls, episode: Dict[str, Any]) -> List[str]:
        """FFmpeg arguments that write the episode's details into the MP4: the iTunes-style TV tags
        that players, Windows' file Properties and Jellyfin read."""
        f = cls._episode_facts(episode)
        tags = {"title": f["title"], "show": f["show"], "album": f["show"], "date": f["aired"],
                "description": f["plot"][:250], "synopsis": f["plot"], "network": f["network"],
                "media_type": "10"}  # 10: a TV show
        if f["season"] > 0:
            tags["season_number"] = str(f["season"])
        if f["episode"] > 0:
            tags["episode_sort"] = str(f["episode"])
            tags["episode_id"] = f"S{f['season']:02d}E{f['episode']:02d}" if f["season"] > 0 else f"E{f['episode']:02d}"
        return [arg for k, v in tags.items() if v for arg in ("-metadata", f"{k}={v}")]

    @classmethod
    def export_nfo(cls, episode: Dict[str, Any]) -> str:
        """Kodi's episode .nfo (also read by Jellyfin and Emby): the details beside the video, used
        ahead of anything they'd look up online."""
        f = cls._episode_facts(episode)
        fields = [("title", f["title"]), ("showtitle", f["show"]),
                  ("season", str(f["season"]) if f["season"] > 0 else ""),
                  ("episode", str(f["episode"]) if f["episode"] > 0 else ""),
                  ("plot", f["plot"]), ("aired", f["aired"]), ("studio", f["network"])]
        lines = [f"  <{k}>{xml_escape(v)}</{k}>" for k, v in fields if v]
        return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<episodedetails>\n'
                + "\n".join(lines) + "\n</episodedetails>\n")

    @staticmethod
    def free_export_path(folder: Path, filename: str) -> Path:
        """folder/filename, or "name (2).mp4", "name (3).mp4"... if a file there has that name or an
        export still waiting or running will be saved under it (exports queued together used to get
        the same name, and the last one finished replaced the others)."""
        from .database import active_export_paths
        taken = {Path(p).name.lower() for p in active_export_paths() if Path(p).parent == folder}
        path, stem, n = folder / filename, Path(filename).stem, 1
        while path.exists() or path.name.lower() in taken:
            n += 1
            path = folder / f"{stem} ({n}).mp4"
        return path

    async def start_mp4_export(self, episode: Dict[str, Any], get_playlist_url) -> str:
        """Queue an MP4 export to the downloads folder. Exports run one at a time (each pulls a stream
        from the Tablo); get_playlist_url() is awaited when this one's turn comes, so the Tablo's
        watch session is fresh."""
        job_id = uuid.uuid4().hex[:10]

        filename, label = self.export_name(episode)
        folder = self.export_folder(episode)
        folder.mkdir(parents=True, exist_ok=True)
        dest_path = self.free_export_path(folder, filename)

        job_info = {
            "job_id": job_id,
            "episode_id": episode.get("id"),
            "title": label,
            "filename": dest_path.name,
            "filepath": str(dest_path),
            "status": "pending",
            "progress": 0.0,
            "file_size": 0,
            "error": None,
            "created_at": datetime.now(timezone.utc).isoformat()
        }
        save_export_job(job_info)

        # The recording's own length (the Tablo pads its time slot by about 75 s), for progress and
        # for telling a stall near the end from one partway through
        length = int(episode.get("actual_duration") or episode.get("duration") or 0)
        task = asyncio.create_task(self._queued_export(job_id, get_playlist_url, dest_path, length, episode))
        self.export_tasks[job_id] = task

        return job_id

    def cancel_export(self, job_id: str) -> bool:
        """Stop an export that's running (its FFmpeg is stopped and the partial file removed) or still
        waiting its turn. False if it's already finished."""
        if job_id in self.export_procs:
            self.cancelled_exports.add(job_id)  # _run_ffmpeg_export stops it within 2 s
            return True
        task = self.export_tasks.get(job_id)
        if task and not task.done():
            task.cancel()
            save_export_job({"job_id": job_id, "status": "cancelled", "progress": 0.0,
                             "completed_at": datetime.now(timezone.utc).isoformat()})
            return True
        return False

    async def _queued_export(self, job_id: str, get_playlist_url, output_path: Path, expected_duration: int,
                             episode: Optional[Dict[str, Any]] = None):
        if self._export_slot is None:
            self._export_slot = asyncio.Semaphore(1)
        async with self._export_slot:
            try:
                playlist_url = await get_playlist_url()
            except Exception as e:
                save_export_job({"job_id": job_id, "status": "failed", "error": f"Couldn't start it on the Tablo: {e}",
                                 "completed_at": datetime.now(timezone.utc).isoformat()})
                return
            fmt = load_settings().get("export_format") or "smaller"
            enc = encoders.for_export(encoders.choose("auto")) if fmt == "smaller" else None
            if enc and load_settings().get("export_captions") and not encoders.keeps_captions(enc):
                # Saving the captions: an encoder that drops them (AMD's, Apple's) gives way to the CPU
                enc = encoders.for_export(encoders.cpu_fallback())
            ok = await self._run_ffmpeg_export(job_id, playlist_url, output_path, expected_duration, enc,
                                               last_try=not (enc and enc["hardware"]), episode=episode)
            if not ok and enc and enc["hardware"]:
                # The graphics chip gave up on this one: do it on the CPU instead (slower)
                encoders.mark_failed(enc["name"])
                await self._run_ffmpeg_export(job_id, playlist_url, output_path, expected_duration,
                                              encoders.for_export(encoders.cpu_fallback()), last_try=True,
                                              episode=episode)

    @staticmethod
    def _stream_info(url: str) -> Dict[str, Any]:
        """The sound's channel layout ('5.1(side)', 'stereo'..., or '') and the picture's frames a second
        (0.0 when unknown) at the start of this address."""
        try:
            err = subprocess.run([FFMPEG_PATH, "-hide_banner", "-i", url], capture_output=True, text=True, encoding="utf-8", errors="replace",
                                 timeout=20, creationflags=NO_WINDOW).stderr
        except Exception:
            return {"layout": "", "fps": 0.0}
        layout = re.search(r"Audio: \w+[^,]*, \d+ Hz, ([^,\n]+)", err)
        fps = re.search(r"Video: [^\n]*?, (\d+(?:\.\d+)?) fps", err)
        return {"layout": layout.group(1).strip() if layout else "", "fps": float(fps.group(1)) if fps else 0.0}

    @staticmethod
    def export_rate(rates: List[float]) -> str:
        """The converted export's frame rate, fixed so a station switching formats partway through a
        show doesn't leave the encoder a changing rate (issue #3): 59.94 when any part is 720p at 60
        frames a second (sports on ABC and FOX), kept smooth (1.5.3 and before kept each channel's
        rate; fixing every export at 29.97 halved those), 29.97 otherwise."""
        return "60000/1001" if any(r > 50 for r in rates) else "30000/1001"

    async def export_source(self, playlist_url: str) -> Dict[str, Any]:
        """What the recording has: 5.1 sound ("surround") and its frame rate for the export ("fps").
        Looked at in three places (start, a third and two thirds in), since a station can send stereo,
        or another picture format, for some of a show. Exports used to mix it all to stereo, as
        playback does (a forum user: the Tablo Desktop Player's download had 5.1, ours stereo); a file
        for Plex or a TV should keep the broadcast's 5.1"""
        relay = export_pace.open_relay(playlist_url, paced=False)
        if not relay:
            info = await asyncio.to_thread(self._stream_info, playlist_url)
            return {"surround": info["layout"].startswith("5.1"), "fps": self.export_rate([info["fps"]])}
        try:
            base = relay.url.rsplit("/", 1)[0]
            async with httpx.AsyncClient(timeout=20) as client:
                text = (await client.get(relay.url)).text
                variants = [l for l in text.splitlines() if l and not l.startswith("#")]
                if "#EXT-X-STREAM-INF" in text and variants:
                    text = (await client.get(f"{base}/{variants[0]}")).text
            pieces = [l for l in text.splitlines() if l and not l.startswith("#")]
            found = [await asyncio.to_thread(self._stream_info, f"{base}/{pieces[i]}")
                     for i in sorted({0, len(pieces) // 3, len(pieces) * 2 // 3}) if i < len(pieces)]
            return {"surround": any(f["layout"].startswith("5.1") for f in found),
                    "fps": self.export_rate([f["fps"] for f in found])}
        except Exception as e:
            print(f"[ExportWorker] Couldn't check the recording's sound and picture ({e}); exporting in stereo")
            return {"surround": False, "fps": self.export_rate([])}
        finally:
            export_pace.close_relay(relay)

    @staticmethod
    def export_cmd(playlist_url: str, part_path: Path, enc: Optional[Dict[str, Any]],
                   readrate: Optional[float] = EXPORT_READRATE, surround: bool = False,
                   cuts: Optional[List[Dict[str, float]]] = None, fps: str = "30000/1001") -> List[str]:
        """enc None: copy the broadcast video as is (largest, exact). Otherwise convert to H.264
        (deinterlaced, like playback), which is usually much smaller.

        Sound: with the original video, the broadcast's own (AC-3, Dolby Digital) copied as it is: a
        forum user compared ours (AAC 5.1) with the Tablo Desktop Player's download (the AC-3 as
        recorded), and anything that plays the MPEG-2 video plays AC-3. Converted (enc), AAC for phones
        and browsers: surround (the recording has 5.1, export_source) kept as AAC 5.1 for the whole
        file, any stereo part (a station can switch) going to the front left and right; otherwise
        stereo, mixed as for playback.

        Written as MPEG-TS first (part_path), then re-packaged as the MP4 (remux_cmd): an MP4 is only
        playable once FFmpeg closes it, and FFmpeg can't when the Tablo stops sending partway (an
        export on Ubuntu sat at 97% for 47 minutes); a .ts is good up to wherever it stopped.

        cuts: commercial breaks to leave out while converting (enc only): the pieces between them are
        joined before the encoder sees them, so every join starts cleanly, with any encoder. Cutting
        the converted file afterwards left the first second after each break blocky (x264's forced
        keyframe still let the next frames refer back past it; Jeopardy!, 2026-11-18)."""
        deint = f"bwdif=mode=send_frame:deint=interlaced,fps={fps}"  # (fps: export_rate)
        mix = "aresample=async=1:ochl=5.1(side)" if surround else "aresample=async=1:ochl=stereo:clev=1.0:slev=0.6"
        if enc is None:
            video, audio_filter = ["-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy"], []
        elif cuts:
            pieces = TranscodeManager.kept_pieces(cuts)
            n = len(pieces)
            graph = [f"[0:v]{deint},split={n}" + "".join(f"[vs{i}]" for i in range(n)),
                     f"[0:a]{mix},asplit={n}" + "".join(f"[as{i}]" for i in range(n))]
            for i, (a, b) in enumerate(pieces):
                span = f"start={a:.3f}" + (f":end={b:.3f}" if b is not None else "")
                graph += [f"[vs{i}]trim={span},setpts=PTS-STARTPTS[v{i}]",
                          f"[as{i}]atrim={span},asetpts=PTS-STARTPTS[a{i}]"]
            upload = encoders.video_filter(enc, "")  # (VAAPI: the frames go up to the chip after joining)
            graph.append("".join(f"[v{i}][a{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=1[{'vj' if upload else 'v'}][a]")
            if upload:
                graph.append(f"[vj]{upload.lstrip(',')}[v]")
            video = ["-filter_complex", ";".join(graph), "-map", "[v]", "-map", "[a]",
                     *enc["args"], *encoders.pix_fmt_args(enc)]
            audio_filter = []
        else:
            video = ["-map", "0:v:0", "-map", "0:a:0?", *encoders.video_args(enc, deint)]
            audio_filter = ["-af", mix]
        return [
            FFMPEG_PATH,
            "-y",
            "-protocol_whitelist", "file,http,https,tcp,tls,crypto",
            "-fflags", "+discardcorrupt",
            # Capped (see EXPORT_READRATE) unless TabloView paces it (readrate None)
            *(["-readrate", f"{readrate:g}"] if readrate else []),
            "-i", playlist_url,
            *video,
            "-sn", "-dn",
            *audio_filter,
            *(["-c:a", "copy"] if enc is None else
              ["-c:a", "aac", "-b:a", "384k", "-ac", "6", "-ar", "48000"] if surround else
              ["-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "48000"]),
            "-f", "mpegts",
            str(part_path)
        ]

    @staticmethod
    def export_part_path(job_id: str, output_path: Path) -> Path:
        """Where an export is written before it becomes the MP4: beside it, or on this PC when the MP4
        goes to a network folder. Making the MP4 reads the whole recording back, so from a network
        folder it crossed the network three times, and the last step took longer than the export
        (2026-10-28, a Plex folder on a NAS). The folder is wiped at startup if left behind."""
        if str(output_path).startswith(("\\\\", "//")):
            folder = TRANSCODE_DIR / f"export_{job_id}"
            folder.mkdir(parents=True, exist_ok=True)
            return folder / (output_path.stem + ".part.ts")
        return output_path.with_name(output_path.stem + ".part.ts")

    @staticmethod
    def export_breaks(episode: Optional[Dict[str, Any]]) -> List[Dict[str, float]]:
        """The commercial breaks to leave out of this export: those TabloView found (less any the viewer
        said were the show), when Settings asks for it. Otherwise none."""
        if not episode or not load_settings().get("export_cut_breaks"):
            return []
        return TranscodeManager.found_breaks(episode)

    @staticmethod
    def chapter_breaks(episode: Optional[Dict[str, Any]]) -> List[Dict[str, float]]:
        """The breaks to mark as chapters in an export that keeps them (Settings → Storage & exports):
        players that skip by chapter (Plex, Jellyfin, Kodi, VLC) then jump past each one, and the
        recording stays whole."""
        s = load_settings()
        if not episode or s.get("export_cut_breaks") or s.get("export_chapters") is False:
            return []
        return TranscodeManager.found_breaks(episode)

    @staticmethod
    def chapters_metadata(breaks: List[Dict[str, float]], length: float) -> str:
        """An FFmpeg metadata file of chapters: Part 1, Commercial break, Part 2... An MP4 made from
        the .ts starts at 0, the same as the recording's times (and the breaks')."""
        end = max([float(length or 0)] + [b["end"] for b in breaks])
        marks: List[Tuple[float, float, str]] = []
        at, part = 0.0, 1
        for b in breaks:
            if b["start"] - at >= 1:
                marks.append((at, b["start"], f"Part {part}"))
                part += 1
            marks.append((max(at, b["start"]), b["end"], "Commercial break"))
            at = max(at, b["end"])
        if end - at >= 1:
            marks.append((at, end, f"Part {part}"))
        lines = [";FFMETADATA1"]
        for a, b, title in marks:
            lines += ["[CHAPTER]", "TIMEBASE=1/1000", f"START={round(a * 1000)}", f"END={round(b * 1000)}", f"title={title}"]
        return "\n".join(lines) + "\n"

    @staticmethod
    def found_breaks(episode: Dict[str, Any]) -> List[Dict[str, float]]:
        """The breaks TabloView found in this recording (5 s or longer), earliest first."""
        from .database import get_commercials
        found = get_commercials([episode["id"]]).get(episode["id"]) or {}
        if found.get("status") not in ("done", "unreliable"):
            return []
        return sorted((b for b in found.get("breaks") or [] if b["end"] - b["start"] >= 5), key=lambda b: b["start"])

    @staticmethod
    def kept_pieces(breaks: List[Dict[str, float]], length: float = 0) -> List[Tuple[float, Optional[float]]]:
        """The parts of the recording between the breaks: (from, to) seconds; to is None for the rest."""
        pieces: List[Tuple[float, Optional[float]]] = []
        at = 0.0
        for b in breaks:
            if b["start"] - at >= 1:
                pieces.append((at, b["start"]))
            at = max(at, b["end"])
        if not length or length - at >= 1:
            pieces.append((at, None))
        return pieces

    @staticmethod
    def cut_list(part_path: Path, pieces: List[Tuple[float, Optional[float]]], start_time: float) -> str:
        """FFmpeg's concat list for the pieces of the .ts to keep. Its times are the file's own, which
        start a little after 0 (start_time)."""
        name = str(part_path).replace("'", "'\\''")
        lines: List[str] = []
        for a, b in pieces:
            lines += [f"file '{name}'", f"inpoint {start_time + a:.3f}"]
            if b is not None:
                lines.append(f"outpoint {start_time + b:.3f}")
        return "\n".join(lines) + "\n"

    @staticmethod
    def remux_cmd(part_path: Path, output_path: Path, tags: Optional[List[str]] = None,
                  cut_list_path: Optional[Path] = None, chapters_path: Optional[Path] = None) -> List[str]:
        """The finished (or salvaged) .ts as the MP4, without converting anything again, with the
        episode's details written in (export_tags), and its breaks as chapters if given."""
        source = (["-f", "concat", "-safe", "0", "-i", str(cut_list_path)] if cut_list_path
                  else ["-fflags", "+genpts", "-i", str(part_path)])
        chapters = ["-i", str(chapters_path), "-map_chapters", "1"] if chapters_path else []
        return [FFMPEG_PATH, "-y", *source, *chapters, "-map", "0:v", "-map", "0:a?",
                "-c", "copy", *(tags or []), "-movflags", "+faststart", str(output_path)]

    @staticmethod
    def movie_filter_path(path: Path) -> str:
        """A file's name as the movie filter's value: escaped for the option (\\ ' :), then for the
        filtergraph (\\ ' [ ] , ;). Show names have apostrophes and commas; Windows paths a colon."""
        v = path.as_posix()
        for ch in "\\':":
            v = v.replace(ch, "\\" + ch)
        for ch in "\\'[],;":
            v = v.replace(ch, "\\" + ch)
        return v

    @classmethod
    def captions_cmd(cls, mp4_path: Path, srt_path: Path) -> List[str]:
        """The broadcast's captions (CEA-608, carried in the video) as a .srt: FFmpeg's subcc reads
        them while decoding the picture. From the finished MP4, so the times match it (it starts at
        0, and any breaks left out are left out of the captions too)."""
        return [FFMPEG_PATH, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi",
                "-i", f"movie={cls.movie_filter_path(mp4_path)}[out0+subcc]", "-map", "0:s", "-c:s", "srt", str(srt_path)]

    @staticmethod
    def clean_srt(text: str) -> str:
        """FFmpeg's caption decoder marks position and spacing for subtitle styling ({\\an7}, \\h,
        <font face="Monospace">); players show plain lines better. Cues left empty are dropped."""
        cues = []
        for block in re.split(r"\r?\n\r?\n", text.strip()):
            lines = block.splitlines()
            if len(lines) < 3 or "-->" not in lines[1]:
                continue
            body = []
            for line in lines[2:]:
                line = re.sub(r"</?font[^>]*>|\{\\[^}]*\}", "", line).replace("\\h", " ")
                line = " ".join(line.split())
                if line:
                    body.append(line)
            if body:
                cues.append((lines[1].strip(), body))
        return "".join(f"{i}\n{times}\n" + "\n".join(body) + "\n\n" for i, (times, body) in enumerate(cues, 1))

    async def save_captions(self, mp4_path: Path) -> bool:
        """The export's captions as a .srt beside it (Settings → Storage & exports). False when there
        are none (some graphics-chip encoders leave them out), and then no file is left."""
        srt = mp4_path.with_suffix(".srt")

        def run() -> bool:
            try:
                proc = subprocess.run(self.captions_cmd(mp4_path, srt), capture_output=True, timeout=3 * 3600,
                                      creationflags=NO_WINDOW)
                text = srt.read_text(encoding="utf-8", errors="replace") if proc.returncode == 0 and srt.exists() else ""
                cleaned = self.clean_srt(text)
                if cleaned:
                    srt.write_text(cleaned, encoding="utf-8")
                    return True
            except Exception as e:
                print(f"[ExportWorker] Couldn't save the captions of {mp4_path.name}: {e}")
            srt.unlink(missing_ok=True)
            return False
        return await asyncio.to_thread(run)

    @staticmethod
    def ts_start_time(path: Path) -> float:
        """Where a .ts file's timestamps start (FFmpeg's own start at about 1.4 s)."""
        try:
            err = subprocess.run([FFMPEG_PATH, "-hide_banner", "-i", str(path)], capture_output=True, text=True, encoding="utf-8", errors="replace",
                                 timeout=30, creationflags=NO_WINDOW).stderr
        except Exception:
            return 0.0
        m = re.search(r"start: (-?\d+(?:\.\d+)?)", err)
        return float(m.group(1)) if m else 0.0

    async def _remux(self, part_path: Path, output_path: Path, tags: Optional[List[str]] = None,
                     breaks: Optional[List[Dict[str, float]]] = None, length: float = 0,
                     chapters: Optional[List[Dict[str, float]]] = None) -> Optional[str]:
        """Re-package the .ts as the MP4, without the breaks if given, or with chapters at them;
        None if it worked, otherwise why not."""
        def run() -> Optional[str]:
            cut_path = chapters_path = None
            if breaks:
                cut_path = part_path.with_name(part_path.stem + ".cuts.txt")
                cut_path.write_text(self.cut_list(part_path, self.kept_pieces(breaks, length),
                                                  self.ts_start_time(part_path)), encoding="utf-8")
            elif chapters:
                chapters_path = part_path.with_name(part_path.stem + ".chapters.txt")
                chapters_path.write_text(self.chapters_metadata(chapters, length), encoding="utf-8")
            try:
                return run_remux(cut_path, chapters_path)
            finally:
                for p in (cut_path, chapters_path):
                    if p:
                        p.unlink(missing_ok=True)

        def run_remux(cut_path: Optional[Path], chapters_path: Optional[Path]) -> Optional[str]:
            proc = subprocess.Popen(self.remux_cmd(part_path, output_path, tags, cut_path, chapters_path), stdout=subprocess.DEVNULL,
                                    stderr=subprocess.PIPE, creationflags=NO_WINDOW, **childproc.popen_kwargs())
            childproc.tie_to_app(proc)
            _, err = proc.communicate()
            if proc.returncode == 0 and output_path.exists() and output_path.stat().st_size > 0:
                return None
            return (err or b"").decode("utf-8", errors="replace")[-400:] or f"FFmpeg exited with code {proc.returncode}"
        return await asyncio.to_thread(run)

    @staticmethod
    def export_seconds(log_tail: str) -> Optional[float]:
        """Seconds of the recording converted so far, from the last "time=HH:MM:SS.xx" FFmpeg wrote."""
        found = re.findall(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)", log_tail)
        if not found:
            return None
        h, m, sec = found[-1]
        return int(h) * 3600 + int(m) * 60 + float(sec)

    @classmethod
    def export_progress(cls, log_tail: str, expected_duration: int) -> Optional[float]:
        """Percent done from the last "time=HH:MM:SS.xx" FFmpeg wrote, or None if unknown."""
        done = cls.export_seconds(log_tail)
        if done is None or not expected_duration:
            return None
        return round(min(99.0, done / expected_duration * 100), 1)

    @classmethod
    def export_video_dropped(cls, stderr: str, expected_duration: int = 0) -> Optional[str]:
        """Detect when a converted export stopped encoding video partway through while audio kept
        muxing to the end (e.g. a hardware encoder choking on a mid-stream resolution switch,
        leaving 1:30 of video + 28 min of audio-only). Returns a short reason, or None if OK."""
        if not stderr:
            return None
        v_match = re.findall(r"\bvideo:(\d+)k?i?B\b", stderr, re.I)
        if v_match and int(v_match[-1]) == 0:
            return "Export produced no video frames"
        done = cls.export_seconds(stderr) or 0.0
        frames_found = re.findall(r"\bframe=\s*(\d+)", stderr)
        if done >= 120 and frames_found:
            frames = int(frames_found[-1])
            # Broadcast TV is ~24-60 fps; under 10 fps average means video stopped encoding partway
            if frames < done * 10:
                return f"Video stopped encoding partway through ({frames} frames for {round(done)} s)"
        return None

    @staticmethod
    def export_stalled(now: float, last_change: float, fed_at: Optional[float], limit: float = EXPORT_STALL_SECONDS) -> bool:
        """No progress for `limit` seconds. Progress is FFmpeg writing more, or (read through TabloView)
        the Tablo still sending: while an export that leaves the breaks out reads through one, FFmpeg
        writes nothing, and a break of a few minutes looked like the Tablo stopping (Killah_G,
        2026-11-22: stopped at 190 s, where a break began)."""
        if fed_at is not None and now - fed_at < limit:
            return False
        return now - last_change >= limit

    @staticmethod
    def _stop_stalled_export(proc: subprocess.Popen, done: float, expected_duration: int) -> str:
        """FFmpeg made no progress for EXPORT_STALL_SECONDS: the Tablo stopped sending (FFmpeg waits for
        more and ignores its own quit command while it does). Stop it. Near the end, what arrived is
        kept (the .ts is good up to there); earlier on, say why it stopped."""
        proc.kill()
        proc.wait(timeout=10)
        if expected_duration and done >= expected_duration * EXPORT_NEAR_END:
            return "near_end"
        pct = f" at {round(done / expected_duration * 100)}%" if expected_duration and done > 0 else ""
        return (f"The Tablo stopped sending this recording{pct}, so the export was stopped. "
                f"Try again later; if it stops at the same point, that part of the recording may be damaged.")

    async def _run_ffmpeg_export(self, job_id: str, playlist_url: str, output_path: Path, expected_duration: int,
                                 enc: Optional[Dict[str, Any]] = None, last_try: bool = True,
                                 episode: Optional[Dict[str, Any]] = None) -> bool:
        part_path = self.export_part_path(job_id, output_path)  # becomes the MP4 when done
        from . import export_pace
        source = await self.export_source(playlist_url) if enc else {}  # (the original: copied as it is)
        surround = bool(source.get("surround"))
        relay = export_pace.open_relay(playlist_url)  # TabloView paces it; or directly at EXPORT_READRATE
        # Commercial breaks to leave out: while converting (enc), or from the copy once it's saved (below)
        cut_now = self.export_breaks(episode) if enc else []
        # Read directly (no relay), a break being left out is waited through at EXPORT_READRATE
        stall_limit = EXPORT_STALL_SECONDS + (0 if relay else max([b["end"] - b["start"] for b in cut_now] or [0]) / EXPORT_READRATE)
        cmd = self.export_cmd(relay.url if relay else playlist_url, part_path, enc, None if relay else EXPORT_READRATE,
                              surround=surround, cuts=cut_now, fps=source.get("fps") or "30000/1001")
        if cut_now:
            # FFmpeg's time= counts what's written: the recording without its breaks
            left_out = sum(max(0.0, min(b["end"], expected_duration or b["end"]) - b["start"]) for b in cut_now)
            expected_duration = max(60, int(expected_duration - left_out)) if expected_duration else 0
        what = (f"{enc['label']}, {'59.94' if source.get('fps') == '60000/1001' else '29.97'} fps, "
                f"{'5.1' if surround else 'stereo'} sound") if enc else "original video and sound"
        print(f"[ExportWorker] Starting export {job_id} -> {output_path.name} ({what}"
              f"{f', leaving out {len(cut_now)} commercial breaks' if cut_now else ''})")
        save_export_job({"job_id": job_id, "status": "downloading", "progress": 0.0, "error": None})
        # Send FFmpeg's chatty stderr to a log file instead of an unread pipe,
        # which would fill up and stall long exports
        log_path = TRANSCODE_DIR / f"export_{job_id}.log"
        proc = None
        stalled = None  # why FFmpeg was stopped, if it stopped making progress
        try:
            with open(log_path, "w", encoding="utf-8") as log_f:
                proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=log_f,
                                        creationflags=NO_WINDOW, **childproc.popen_kwargs())
            childproc.tie_to_app(proc)
            self.export_procs[job_id] = proc
            last_done, last_change = -1.0, time.monotonic()

            # Poll progress while process is running
            while proc.poll() is None:
                await asyncio.sleep(2)
                if job_id in self.cancelled_exports:
                    proc.kill()
                    proc.wait(timeout=10)
                    break
                size = part_path.stat().st_size if part_path.exists() else 0
                try:
                    with open(log_path, "rb") as f:
                        f.seek(max(0, log_path.stat().st_size - 4096))
                        tail = f.read().decode("utf-8", errors="replace")
                except OSError:
                    tail = ""
                done = self.export_seconds(tail)
                if done is not None and done > last_done:
                    last_done, last_change = done, time.monotonic()
                elif self.export_stalled(time.monotonic(), last_change, relay.fed_at if relay else None, stall_limit):
                    stalled = self._stop_stalled_export(proc, last_done, expected_duration)
                    break
                progress = self.export_progress(tail, expected_duration)
                if progress is None:
                    # Unknown length: a rough guess from the size (about 2 GB per hour)
                    est_bytes = max(expected_duration * 500_000, 10_000_000) if expected_duration else 500_000_000
                    progress = min(round((size / est_bytes) * 90, 1), 95.0)

                save_export_job({
                    "job_id": job_id,
                    "status": "downloading",
                    "progress": progress,
                    "file_size": size
                })

            if job_id in self.cancelled_exports:
                print(f"[ExportWorker] Export {job_id} cancelled")
                save_export_job({"job_id": job_id, "status": "cancelled", "error": None,
                                 "completed_at": datetime.now(timezone.utc).isoformat()})
                return True  # nothing to retry

            try:
                stderr = log_path.read_text(encoding="utf-8", errors="replace")
            except Exception:
                stderr = ""
            if stalled == "near_end":
                print(f"[ExportWorker] Export {job_id}: the Tablo stopped sending near the end "
                      f"({round(last_done)} of {expected_duration} s); keeping what arrived")
            elif stalled:
                # The Tablo's doing, not the encoder's: don't retry on the CPU, just say what happened
                print(f"[ExportWorker] Export {job_id} stalled at {round(last_done)} s; stopped")
                save_export_job({"job_id": job_id, "status": "failed", "error": stalled,
                                 "completed_at": datetime.now(timezone.utc).isoformat()})
                return True
            if (proc.returncode == 0 or stalled == "near_end") and part_path.exists() and part_path.stat().st_size:
                if enc is not None:
                    dropped = self.export_video_dropped(stderr, expected_duration)
                    if dropped:
                        print(f"[ExportWorker] Export {job_id}: {dropped}")
                        if not last_try:
                            return False  # retry on CPU (x264)
                        save_export_job({
                            "job_id": job_id,
                            "status": "failed",
                            "error": dropped,
                            "completed_at": datetime.now(timezone.utc).isoformat()
                        })
                        return True
                save_export_job({"job_id": job_id, "status": "downloading", "progress": 99.0})
                if output_path.exists():
                    # Something else saved a file under this name meanwhile: never write over it
                    output_path = self.free_export_path(output_path.parent, output_path.name)
                    save_export_job({"job_id": job_id, "status": "downloading", "progress": 99.0,
                                     "filename": output_path.name, "filepath": str(output_path)})
                # Original video: the breaks are cut from the saved copy here, at the broadcast's own full
                # pictures (a converted export left them out already)
                cuts = [] if enc else self.export_breaks(episode)
                if cuts:
                    print(f"[ExportWorker] Export {job_id}: leaving out {len(cuts)} commercial breaks "
                          f"({round(sum(b['end'] - b['start'] for b in cuts))} s)")
                # Breaks kept in: marked as chapters instead (none when they were left out)
                chapters = [] if cuts or cut_now else self.chapter_breaks(episode)
                if chapters:
                    print(f"[ExportWorker] Export {job_id}: {len(chapters)} commercial breaks marked as chapters")
                remux_error = await self._remux(part_path, output_path, self.export_tags(episode) if episode else None,
                                                cuts, expected_duration, chapters)
                if remux_error:
                    print(f"[ExportWorker] Export {job_id}: couldn't make the MP4: {remux_error}")
                    output_path.unlink(missing_ok=True)
                    save_export_job({"job_id": job_id, "status": "failed",
                                     "error": f"Couldn't finish the MP4: {remux_error[-200:]}",
                                     "completed_at": datetime.now(timezone.utc).isoformat()})
                    return True
                if load_settings().get("export_captions"):
                    # (before Plex is told, so its first look finds them)
                    found = await self.save_captions(output_path)
                    print(f"[ExportWorker] Export {job_id}: {'captions saved as .srt' if found else 'no captions to save'}")
                if episode and load_settings().get("export_nfo"):
                    try:
                        output_path.with_suffix(".nfo").write_text(self.export_nfo(episode), encoding="utf-8")
                    except OSError as e:
                        print(f"[ExportWorker] Export {job_id}: couldn't save its .nfo file: {e}")
                from . import plex
                background.start(plex.after_export(output_path, episode))  # shows up in Plex right away
                size = output_path.stat().st_size
                print(f"[ExportWorker] Export {job_id} completed successfully ({round(size / 1024**2, 1)} MB)")
                save_export_job({
                    "job_id": job_id,
                    "status": "completed",
                    "progress": 100.0,
                    "file_size": size,
                    "completed_at": datetime.now(timezone.utc).isoformat()
                })
                return True
            err_msg = stderr[-400:] if stderr else f"FFmpeg exited with code {proc.returncode}"
            print(f"[ExportWorker] Export {job_id} failed: {err_msg}")
            if not last_try:
                return False
            save_export_job({
                "job_id": job_id,
                "status": "failed",
                "error": err_msg,
                "completed_at": datetime.now(timezone.utc).isoformat()
            })
        except Exception as e:
            print(f"[ExportWorker] Export exception: {e}")
            save_export_job({
                "job_id": job_id,
                "status": "failed",
                "error": str(e),
                "completed_at": datetime.now(timezone.utc).isoformat()
            })
        finally:
            export_pace.close_relay(relay)
            self.export_procs.pop(job_id, None)
            self.cancelled_exports.discard(job_id)
            for leftover in (log_path, part_path):  # the .ts is either the MP4 now, or not wanted
                try:
                    leftover.unlink(missing_ok=True)
                except Exception:
                    pass
            if part_path.parent != output_path.parent:
                shutil.rmtree(part_path.parent, ignore_errors=True)


transcode_manager = TranscodeManager()
