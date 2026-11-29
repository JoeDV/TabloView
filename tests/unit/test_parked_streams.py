try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import shutil
import unittest
from unittest import mock

from fastapi.testclient import TestClient

from app import transcode
from app.main import app
from app.transcode import StreamSession, transcode_manager, TRANSCODE_DIR

HDR = {"X-TabloView": "1"}
PLAN = {"encoder": None, "smooth": False, "quality": "auto", "size": None}


class ParkedStreamTests(unittest.TestCase):
    """Skipping past what a recording's stream has converted starts another one there. The one before
    is set aside (its FFmpeg stopped, its pieces kept), so skipping back into it plays at once and
    FFmpeg carries on where it stopped (a forum user, 2026-11-28: nearly every skip past commercials
    on the TV said "Starting…")."""

    def setUp(self):
        self.sess = StreamSession("park123", "http://192.168.1.164:8887/stream/pl.m3u8")
        self.sess.transcoded = True
        self.sess.input_url, self.sess.start, self.sess.plan = "http://127.0.0.1:7070/relay/pl.m3u8", 100, PLAN
        self.sess.proc = mock.Mock(poll=mock.Mock(return_value=None))
        self.sess.supervisor = mock.Mock()
        transcode_manager.sessions[self.sess.session_id] = self.sess
        self.addCleanup(transcode_manager.sessions.pop, self.sess.session_id, None)
        self.dir = TRANSCODE_DIR / self.sess.session_id
        self.dir.mkdir(parents=True, exist_ok=True)
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.write_playlist()

    def write_playlist(self, ended=False):
        pieces = "".join(f"#EXTINF:3.000000,\n{i:05d}.ts\n" for i in range(4))
        (self.dir / "playlist.m3u8").write_text("#EXTM3U\n#EXT-X-PLAYLIST-TYPE:EVENT\n" + pieces
                                                 + ("#EXT-X-ENDLIST\n" if ended else ""), encoding="utf-8")

    def test_parking_stops_ffmpeg_and_says_what_it_has(self):
        proc, supervisor = self.sess.proc, self.sess.supervisor
        self.assertEqual(transcode_manager.park_session("park123"), {"start": 100, "seconds": 12.0, "captions": True})
        proc.kill.assert_called_once()
        supervisor.cancel.assert_called_once()
        self.assertTrue(self.sess.parked)
        self.assertIn("park123", transcode_manager.sessions)  # kept, pieces and all
        self.assertTrue((self.dir / "playlist.m3u8").exists())

    def test_live_tv_isnt_parked(self):
        self.sess.live = True
        self.assertIsNone(transcode_manager.park_session("park123"))
        self.sess.proc.kill.assert_not_called()

    def resume(self):
        started = []

        async def no_supervisor(*a, **k):
            return None

        with mock.patch.object(transcode.subprocess, "Popen", side_effect=lambda cmd, **k: started.append(cmd) or mock.Mock()), \
                mock.patch.object(transcode.childproc, "tie_to_app"), mock.patch.object(transcode, "run_at_full_speed"), \
                mock.patch.object(transcode_manager, "_supervise", no_supervisor):
            url = asyncio.run(transcode_manager.resume_session("park123"))
        return url, started

    def test_resuming_converts_on_from_where_it_stopped(self):
        transcode_manager.park_session("park123")
        url, started = self.resume()
        self.assertEqual(url, "/api/transcoded/park123/playlist.m3u8")
        self.assertFalse(self.sess.parked)
        cmd = started[0]
        self.assertEqual(cmd[cmd.index("-ss") + 1], "112")  # 100 + the 12 s converted
        self.assertIn("append_list", cmd[cmd.index("-hls_flags") + 1])  # onto the same playlist

    def test_one_converted_to_the_end_just_plays(self):
        transcode_manager.park_session("park123")
        self.write_playlist(ended=True)
        url, started = self.resume()
        self.assertEqual(url, "/api/transcoded/park123/playlist.m3u8")
        self.assertEqual(started, [])

    def test_a_parked_stream_doesnt_slow_exports(self):
        from app import export_pace
        transcode_manager.park_session("park123")
        with mock.patch.dict(transcode_manager.sessions, {"park123": self.sess}, clear=True), \
                mock.patch.dict(export_pace._tuners, {"at": 1e12, "busy": False}):
            self.assertFalse(asyncio.run(export_pace.something_playing()))

    def test_gone_streams_answer_404(self):
        client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))
        for what in ("park", "resume"):
            r = client.post(f"/api/episodes/stream/{what}", headers=HDR, json={"session_id": "nope"})
            self.assertEqual(r.status_code, 404, what)
        r = client.post("/api/episodes/stream/park", headers=HDR, json={"session_id": "park123"})
        self.assertEqual(r.json()["seconds"], 12.0)


class PlaybackReadRateTests(unittest.TestCase):
    """A recording being watched reads ahead at up to 4x real time, or 2x while live TV plays."""

    def rate(self):
        cmd = transcode_manager._build_cmd("http://x/pl.m3u8", 0, False, PLAN, TRANSCODE_DIR / "none")
        return cmd[cmd.index("-readrate") + 1]

    def test_nothing_else_playing(self):
        with mock.patch.dict(transcode_manager.sessions, {}, clear=True), \
                mock.patch.dict(transcode.export_pace._tuners, {"busy": False}):
            self.assertEqual(self.rate(), "4")

    def test_live_tv_playing(self):
        live = StreamSession("live1", "http://x/live.m3u8")
        live.live = True
        with mock.patch.dict(transcode_manager.sessions, {"live1": live}, clear=True):
            self.assertEqual(self.rate(), "2")


if __name__ == "__main__":
    unittest.main()
