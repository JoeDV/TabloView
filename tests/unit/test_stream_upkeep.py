try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import shutil
import time
import unittest
from unittest import mock

from fastapi.testclient import TestClient

from app import encoders, transcode
from app.main import app
from app.transcode import StreamSession, transcode_manager, TRANSCODE_DIR

HDR = {"X-TabloView": "1"}


class EncoderChoiceTests(unittest.TestCase):
    """Settings → Playback → Video encoder: Automatic takes the first that works (NVIDIA before Intel);
    a chosen one is used if it works on this PC."""

    def pick(self, prefer, working=("nvenc", "qsv")):
        with mock.patch.object(encoders, "_working", list(working)), mock.patch.object(encoders, "_failed", set()), \
                mock.patch.object(encoders, "preferred", return_value=prefer):
            return encoders.choose("auto")["name"]

    def test_automatic(self):
        self.assertEqual(self.pick("auto"), "nvenc")

    def test_intel_chosen(self):
        self.assertEqual(self.pick("qsv"), "qsv")

    def test_cpu_chosen(self):
        self.assertEqual(self.pick("cpu"), "cpu")

    def test_one_that_doesnt_work_here(self):
        self.assertEqual(self.pick("amf"), "nvenc")

    def test_fastest_quality_still_wins(self):
        with mock.patch.object(encoders, "preferred", return_value="qsv"):
            self.assertEqual(encoders.choose("fastest")["name"], "fastest")

    def test_settings_page(self):
        client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))
        with mock.patch.object(encoders, "_working", ["nvenc", "qsv"]), mock.patch.object(encoders, "_failed", set()):
            self.assertEqual(client.post("/api/settings", headers=HDR, json={"video_encoder": "qsv"}).status_code, 200)
            try:
                r = client.get("/api/system/playback", headers=HDR).json()
                self.assertEqual(r["encoder_choice"], "qsv")
                self.assertEqual(r["encoder"], "Intel Quick Sync")
                self.assertEqual([e["name"] for e in r["encoders"]], ["nvenc", "qsv"])
                self.assertEqual(client.post("/api/settings", headers=HDR, json={"video_encoder": "nope"}).status_code, 422)
            finally:
                client.post("/api/settings", headers=HDR, json={"video_encoder": "auto"})


class UnclaimedStreamTests(unittest.TestCase):
    """A stream whose player never asked for it (closed while "Starting…") is closed after a minute,
    not ten."""

    def setUp(self):
        self.sess = StreamSession("unclaimed1", "http://192.168.1.164:8887/stream/pl.m3u8")
        self.sess.claimed = False
        transcode_manager.sessions[self.sess.session_id] = self.sess
        self.addCleanup(transcode_manager.sessions.pop, self.sess.session_id, None)

    def closed(self, age):
        self.sess.started_at = time.time() - age
        with mock.patch.object(transcode_manager, "stop_session") as stop:
            transcode_manager.close_abandoned()
        return stop.called

    def test_never_asked_for(self):
        self.assertTrue(self.closed(transcode.UNCLAIMED_SECONDS + 5))

    def test_just_started(self):
        self.assertFalse(self.closed(10))

    def test_fetched_by_its_player(self):
        transcode_manager.touch("unclaimed1")
        self.assertTrue(self.sess.claimed)
        self.assertFalse(self.closed(transcode.UNCLAIMED_SECONDS + 5))

    def test_streams_not_for_a_player(self):
        self.sess.claimed = None  # (VLC, the antenna helper)
        self.assertFalse(self.closed(transcode.UNCLAIMED_SECONDS + 5))


class SlowRecordingTests(unittest.TestCase):
    """Smooth motion that converts a recording barely faster than real time goes to standard motion."""

    def setUp(self):
        self.dir = TRANSCODE_DIR / "slowtest"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.addCleanup(shutil.rmtree, self.dir, True)

    def behind(self, speed, elapsed="0:00:45.00", min_speed=transcode.RECORDING_MIN_SPEED):
        (self.dir / "ffmpeg.log").write_text(f"frame= 100 fps= 40 time=00:01:00.00 bitrate=N/A speed={speed}x elapsed={elapsed}\n")
        return transcode_manager._falling_behind(self.dir, min_speed)

    def test_slow(self):
        self.assertTrue(self.behind("1.05"))

    def test_fast_enough(self):
        self.assertFalse(self.behind("1.9"))

    def test_too_early_to_tell(self):
        self.assertFalse(self.behind("1.05", elapsed="0:00:10.00"))

    def test_live_tv_keeps_its_own_limit(self):
        self.assertFalse(self.behind("1.05", min_speed=0.85))

    def test_next_recording_starts_in_standard_motion(self):
        sess = StreamSession("slow2", "http://x/pl.m3u8")
        transcode_manager.sessions["slow2"] = sess
        self.addCleanup(transcode_manager.sessions.pop, "slow2", None)
        plans = []

        def build(input_url, start, live, plan, session_dir, resume=False, seek=True):
            plans.append(plan)
            return ["ffmpeg"]

        plan = {"encoder": None, "smooth": True, "quality": "auto", "size": None}
        with mock.patch.object(transcode_manager, "smooth_recordings_too_slow", True), \
                mock.patch.object(transcode_manager, "_video_plan", return_value=plan), \
                mock.patch.object(transcode_manager, "_build_cmd", side_effect=build), \
                mock.patch.object(transcode.subprocess, "Popen", return_value=mock.Mock(poll=mock.Mock(return_value=1))), \
                mock.patch.object(transcode.childproc, "tie_to_app"), mock.patch.object(transcode, "run_at_full_speed"), \
                mock.patch.object(transcode.export_pace, "open_relay", return_value=None):
            import asyncio
            asyncio.run(transcode_manager.start_browser_transcode("slow2", "http://x/pl.m3u8", live=False))
        self.assertFalse(plans[0]["smooth"])
        self.assertIs(sess.claimed, False)  # (waiting for its player)
        shutil.rmtree(TRANSCODE_DIR / "slow2", True)


class ShortEndingTests(unittest.TestCase):
    """A jump to a recording's last seconds: less than two pieces of video, and FFmpeg exits with an
    error (its timeline previews got no frame). Quick Sync was blamed and dropped until TabloView
    restarted; now the video there is played and the encoder kept."""

    def test_the_encoder_isnt_blamed(self):
        sess = StreamSession("short1", "http://x/pl.m3u8")
        transcode_manager.sessions["short1"] = sess
        self.addCleanup(transcode_manager.sessions.pop, "short1", None)
        folder = TRANSCODE_DIR / "short1"
        folder.mkdir(parents=True, exist_ok=True)
        self.addCleanup(shutil.rmtree, folder, True)
        (folder / "playlist.m3u8").write_text("#EXTM3U\n#EXTINF:2.569233,\n00000.ts\n", encoding="utf-8")
        qsv = {"name": "qsv", "label": "Intel Quick Sync", "hardware": True, "args": [], "pix_fmt": "nv12"}
        plan = {"encoder": qsv, "smooth": False, "quality": "auto", "size": None}
        import asyncio
        with mock.patch.object(transcode_manager, "_video_plan", return_value=plan), \
                mock.patch.object(transcode_manager, "_build_cmd", return_value=["ffmpeg"]), \
                mock.patch.object(transcode.subprocess, "Popen", return_value=mock.Mock(poll=mock.Mock(return_value=127))), \
                mock.patch.object(transcode.childproc, "tie_to_app"), mock.patch.object(transcode, "run_at_full_speed"), \
                mock.patch.object(transcode.export_pace, "open_relay", return_value=None), \
                mock.patch.object(encoders, "mark_failed") as failed:
            url = asyncio.run(transcode_manager.start_browser_transcode("short1", "http://x/pl.m3u8", start=1871, live=False))
        failed.assert_not_called()
        self.assertEqual(sess.encoder, "Intel Quick Sync")
        self.assertEqual(url, "/api/transcoded/short1/playlist.m3u8")
        self.assertIn("#EXT-X-ENDLIST", (folder / "playlist.m3u8").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
