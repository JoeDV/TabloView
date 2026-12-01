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
    """A recording being watched reads ahead at up to 6x real time, or 2x while live TV plays."""

    def rate(self):
        cmd = transcode_manager._build_cmd("http://x/pl.m3u8", 0, False, PLAN, TRANSCODE_DIR / "none")
        return cmd[cmd.index("-readrate") + 1]

    def test_nothing_else_playing(self):
        with mock.patch.dict(transcode_manager.sessions, {}, clear=True), \
                mock.patch.dict(transcode.export_pace._tuners, {"busy": False}):
            self.assertEqual(self.rate(), "6")

    def test_preview_frames_left_out_when_the_tablos_are_here(self):
        # (they held the first piece of each jump back 1-2 s)
        cmd = transcode_manager._build_cmd("http://x/pl.m3u8", 600, False, {**PLAN, "frame_previews": False}, TRANSCODE_DIR / "none")
        self.assertNotIn("image2", cmd)
        self.assertIn("image2", transcode_manager._build_cmd("http://x/pl.m3u8", 600, False, PLAN, TRANSCODE_DIR / "none"))

    def test_docker_says_how_to_update(self):
        from app import updates
        with mock.patch.dict("os.environ", {"TABLOVIEW_DOCKER": "1"}):
            self.assertTrue(updates.in_docker())

    def test_live_tv_playing(self):
        live = StreamSession("live1", "http://x/live.m3u8")
        live.live = True
        with mock.patch.dict(transcode_manager.sessions, {"live1": live}, clear=True):
            self.assertEqual(self.rate(), "2")


class BorrowedWatchSessionTests(unittest.TestCase):
    """A jump past what's converted starts a stream with the watch session of the one it set aside,
    rather than asking the Tablo again (about 2 s of a forum user's "Starting…" at each skip). The
    Tablo is told the session is over only when the last stream using it stops."""

    def setUp(self):
        self.old = StreamSession("lend1", "http://tablo/stream/pl.m3u8")
        self.old.tablo_token, self.old.airing_path, self.old.parked = "tok1", "/recordings/series/episodes/1", True
        transcode_manager.sessions["lend1"] = self.old
        self.addCleanup(transcode_manager.sessions.pop, "lend1", None)

    def borrow(self, session_id="lend1", path="/recordings/series/episodes/1", status=200, text="#EXTM3U\n"):
        get = mock.AsyncMock(return_value=mock.Mock(status_code=status, text=text))
        with mock.patch.object(transcode_manager._http, "get", get):
            return asyncio.run(transcode_manager.borrowable(session_id, path))

    def test_lent_when_the_tablo_still_serves_it(self):
        self.assertIs(self.borrow(), self.old)

    def test_not_lent(self):
        self.assertIsNone(self.borrow(path="/recordings/series/episodes/2"))  # another recording
        self.assertIsNone(self.borrow(session_id="nope"))
        self.assertIsNone(self.borrow(status=404))  # the Tablo ended it
        self.old.live = True
        self.assertIsNone(self.borrow())

    def test_tablo_told_only_when_the_last_one_stops(self):
        new = StreamSession("borrow1", "http://tablo/stream/pl.m3u8")
        new.tablo_token = "tok1"
        transcode_manager.sessions["borrow1"] = new
        self.addCleanup(transcode_manager.sessions.pop, "borrow1", None)
        with mock.patch("app.tablo_client.tablo_manager.end_watch_session", new_callable=mock.AsyncMock) as end:
            async def run():
                transcode_manager.stop_session("lend1", force=True)
                await asyncio.sleep(0)
                self.assertFalse(end.called)
                transcode_manager.stop_session("borrow1", force=True)
                await asyncio.sleep(0)
            asyncio.run(run())
        end.assert_called_once_with("tok1")


if __name__ == "__main__":
    unittest.main()
