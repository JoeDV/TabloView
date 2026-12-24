try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from app import database as db
from app import encoders
from app import record_from_here as rfh
from app.config import FFMPEG_PATH, TRANSCODE_DIR


def make_clip(path: Path, seconds: int, size: str, rate: int, channels: int, fmt: str = "mpegts") -> None:
    """A short test picture with a tone (H.264 + AAC), as the live buffer or an export would have."""
    subprocess.run([FFMPEG_PATH, "-y", "-hide_banner", "-loglevel", "error",
                    "-f", "lavfi", "-i", f"testsrc=size={size}:rate={rate}:duration={seconds}",
                    "-f", "lavfi", "-i", f"sine=frequency=440:duration={seconds}",
                    "-ac", str(channels), "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-f", fmt, str(path)],
                   check=True)


class RecordFromHereTests(unittest.TestCase):
    """Live TV rewound, then Record: the buffer from where the player is, kept and joined on to the
    Tablo's recording once it's exported."""

    def setUp(self):
        db.init_db()
        rfh.jobs_file().unlink(missing_ok=True)
        self.session = "testlive01"
        self.dir = TRANSCODE_DIR / self.session
        self.dir.mkdir(parents=True, exist_ok=True)
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        lines = ["#EXTM3U", "#EXT-X-TARGETDURATION:3", "#EXT-X-MEDIA-SEQUENCE:5"]
        for i in range(5, 15):  # 10 pieces of 3 s: 30 s of buffer
            lines += ["#EXTINF:3.000000,", f"{i:05d}.ts"]
            (self.dir / f"{i:05d}.ts").write_bytes(bytes([i]) * 10)
        (self.dir / "playlist.m3u8").write_text("\n".join(lines) + "\n", encoding="utf-8")
        self.airing = {"show_title": "Monday Night Football", "title": "Monday Night Football",
                       "air_datetime": "2026-12-08T01:15Z", "duration": 10800, "channel": "ABC"}

    def test_keeps_from_where_the_player_is_to_the_live_point(self):
        job = rfh.keep(self.session, 9, self.airing)  # 9 s back, plus 6 s to be safe: the last 5 pieces
        part = (rfh.parts_dir() / job["part"]).read_bytes()
        self.assertEqual(part, b"".join(bytes([i]) * 10 for i in range(10, 15)))
        self.assertEqual((job["seconds"], job["state"], job["last_piece"]), (15, "waiting", "00014.ts"))

    def test_follow_adds_the_pieces_since(self):
        job = rfh.keep(self.session, 0, self.airing)
        with open(self.dir / "playlist.m3u8", "a", encoding="utf-8") as f:
            f.write("#EXTINF:3.000000,\n00015.ts\n")
        (self.dir / "00015.ts").write_bytes(b"\x0f" * 10)
        rfh.follow(job["id"])
        self.assertTrue((rfh.parts_dir() / job["part"]).read_bytes().endswith(b"\x0f" * 10))
        self.assertEqual(rfh.jobs()[0]["last_piece"], "00015.ts")

    def test_a_stopped_stream_or_odd_session_is_refused(self):
        with self.assertRaises(ValueError):
            rfh.keep("../../etc", 10, self.airing)
        with self.assertRaises(ValueError):
            rfh.keep("gone123", 10, self.airing)

    def test_finds_the_recording_of_that_airing(self):
        with db.get_connection() as conn:
            conn.execute("DELETE FROM episodes")
            conn.commit()
        db.upsert_episode({"id": "ep_mnf", "show_id": "monday-night-football", "show_title": "Monday Night Football",
                           "path": "/recordings/sports/events/1", "air_date": "2026-12-08T01:15Z", "title": "Eagles at Packers",
                           "status": "Unwatched", "duration": 10800, "raw_json": "{}"})
        job = rfh.keep(self.session, 10, self.airing)
        self.assertEqual(rfh.find_recording(job)["id"], "ep_mnf")
        self.assertIsNone(rfh.find_recording({**job, "air_datetime": "2026-12-15T01:15Z"}))

    def test_gives_up_when_no_recording_turns_up(self):
        job = rfh.keep(self.session, 10, {**self.airing, "air_datetime": "2026-01-01T00:00Z", "duration": 3600})
        with mock.patch.object(rfh, "find_recording", return_value=None):
            asyncio.run(rfh.step(job))
        self.assertEqual(rfh.jobs()[0]["state"], "expired")
        self.assertFalse((rfh.parts_dir() / job["part"]).exists())


class JoinTests(unittest.TestCase):
    """The real FFmpeg join: a smaller stereo piece before a 720p 5.1 export."""

    def test_joins_into_one_file_at_the_recordings_size(self):
        tmp = Path(tempfile.mkdtemp(prefix="rfh-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        rfh.parts_dir().mkdir(parents=True, exist_ok=True)
        before = rfh.parts_dir() / "jointest.ts"
        self.addCleanup(before.unlink, missing_ok=True)
        make_clip(before, 3, "640x360", 30, 2)
        exported = tmp / "Show - 2026-12-08.mp4"
        make_clip(exported, 4, "1280x720", 60, 6, fmt="mp4")
        with mock.patch.object(encoders, "choose", return_value=encoders.cpu_fallback()):
            final = rfh.join({"part": "jointest.ts"}, exported)
        self.assertEqual(final, exported)
        info = rfh.probe(final)
        self.assertEqual((info["width"], info["height"], info["surround"]), (1280, 720, True))
        out = subprocess.run([FFMPEG_PATH, "-hide_banner", "-i", str(final), "-f", "null", "-"],
                             capture_output=True, text=True).stderr
        seconds = [float(x) for x in __import__("re").findall(r"time=(\d+):(\d+):([\d.]+)", out)[-1]]
        self.assertAlmostEqual(seconds[0] * 3600 + seconds[1] * 60 + seconds[2], 7.0, delta=0.5)
        self.assertEqual(list(tmp.iterdir()), [final])  # no leftovers


if __name__ == "__main__":
    unittest.main()
