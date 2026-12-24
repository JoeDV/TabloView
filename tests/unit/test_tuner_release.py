try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import unittest
from unittest import mock

import requests
from fastapi.testclient import TestClient

from app.main import app
from app.routes import live
from app.tablo_client import tablo_manager
from app.transcode import transcode_manager


HDR = {"X-TabloView": "1"}


class EndedSessionWaitTests(unittest.IsolatedAsyncioTestCase):
    """Changing channels: the old watch session is ended on the Tablo before the new one is asked for."""

    async def test_tuning_waits_for_the_old_session_to_end(self):
        order = []

        async def slow_end(token):
            await asyncio.sleep(0.05)
            order.append(f"ended {token}")

        sess = transcode_manager.create_session("http://tablo/old.m3u8")
        sess.tablo_token = "old"
        with mock.patch.object(tablo_manager, "end_watch_session", new=slow_end):
            transcode_manager.stop_session(sess.session_id)
            await transcode_manager.wait_for_ended_sessions()
            order.append("tune")
        self.assertEqual(order, ["ended old", "tune"])

    async def test_a_stuck_end_request_doesnt_block_tuning_for_long(self):
        async def never_ends(token):
            await asyncio.sleep(60)

        sess = transcode_manager.create_session("http://tablo/old.m3u8")
        sess.tablo_token = "old"
        with mock.patch.object(tablo_manager, "end_watch_session", new=never_ends):
            transcode_manager.stop_session(sess.session_id)
            loop = asyncio.get_running_loop()
            start = loop.time()
            await transcode_manager.wait_for_ended_sessions(timeout=0.1)
            self.assertLess(loop.time() - start, 1)
        for t in list(transcode_manager._ending):
            t.cancel()


class AllTunersBusyTests(unittest.IsolatedAsyncioTestCase):
    async def _message(self, status):
        with mock.patch.object(live, "get_tuner_status", new=mock.AsyncMock(return_value=status)):
            return await live.all_tuners_busy_message()

    async def test_explains_recording_and_watching_tuners(self):
        msg = await self._message({"total": 2, "available": 0, "held": 0, "recording": 1})
        self.assertIn("All 2 antenna tuners are busy", msg)
        self.assertIn("1 recording", msg)
        self.assertIn("1 watching live TV", msg)

    async def test_idle_tuners_are_not_busy(self):
        # Issue #6: tuners the Tablo lists from closed live TV are given to the next tune
        self.assertIsNone(await self._message({"total": 2, "available": 2, "held": 2, "recording": 0}))

    async def test_no_message_when_a_tuner_is_free_or_unknown(self):
        self.assertIsNone(await self._message({"total": 2, "available": 1, "held": 0, "recording": 1}))
        self.assertIsNone(await self._message({"total": 0, "available": 0}))


class TunerStatusTests(unittest.IsolatedAsyncioTestCase):
    """Issue #6: a tuner in use with no channel or recording ('Releasing', live TV closed) is idle,
    and the Tablo gives it to the next tune, so it counts as available."""

    async def status(self, tuners, total=4):
        resp = mock.Mock(status_code=200)
        resp.json.return_value = tuners
        with mock.patch.object(type(tablo_manager), "is_authenticated", new=mock.PropertyMock(return_value=True)), \
             mock.patch.object(live, "read_tuners", new=mock.AsyncMock(return_value=resp)), \
             mock.patch.object(live, "model_tuner_count", new=mock.AsyncMock(return_value=total)), \
             mock.patch.object(live, "ota_map_cached", new=mock.AsyncMock(return_value={})):
            return await live.get_tuner_status()

    async def test_releasing_tuners_are_available(self):
        idle = {"in_use": True, "channel": None, "recording": None}
        s = await self.status([idle, idle, idle, {"in_use": True, "channel": "/guide/channels/1", "recording": None}])
        self.assertEqual((s["busy"], s["available"], s["held"], s["watching"]), (1, 3, 3, 1))

    async def test_watching_and_recording_are_busy(self):
        s = await self.status([{"in_use": True, "channel": "/guide/channels/1", "recording": "/recordings/9"},
                               {"in_use": True, "channel": "/guide/channels/2", "recording": None}], total=2)
        self.assertEqual((s["busy"], s["available"], s["recording"], s["watching"]), (2, 0, 1, 1))


class TuneRouteTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))

    def test_refused_with_a_tuner_free_means_the_station_cant_be_picked_up(self):
        # 69.1 WDTI, 2026-10-20: the Tablo answered 503 with a tuner free (that tuned 6.1 straight after)
        r = self._tune(None, refused=requests.HTTPError("503 Server Error", response=mock.Mock(status_code=503)))
        self.assertEqual(r.status_code, 502)
        self.assertIn("can't pick up this channel", r.json()["detail"])

    def _tune(self, busy, refused=None):
        refused = refused or requests.HTTPError("500 Server Error")
        with mock.patch.object(type(tablo_manager), "is_authenticated", new=mock.PropertyMock(return_value=True)), \
             mock.patch.object(tablo_manager, "_device", new=mock.Mock()), \
             mock.patch.object(live.TabloClient, "__init__", return_value=None), \
             mock.patch.object(live.TabloClient, "watch", side_effect=refused), \
             mock.patch.object(live, "all_tuners_busy_message", new=mock.AsyncMock(return_value=busy)):
            return self.client.post("/api/live/tune", json={"channel_id": "S123", "kind": "ota"}, headers=HDR)

    def test_all_tuners_busy_is_a_409_with_the_reason(self):
        r = self._tune("All 2 antenna tuners are busy: 2 watching live TV. Recordings still play.")
        self.assertEqual(r.status_code, 409)
        self.assertIn("antenna tuners are busy", r.json()["detail"])

    def test_no_signal_lock_says_so_even_with_every_tuner_busy(self):
        # Issue #6: a 503 with "no_signal_lock" was reported as all tuners busy
        resp = mock.Mock(status_code=503, text='{"error": {"code": "playback_failed", "details": "no_signal_lock"}}')
        r = self._tune("All 2 antenna tuners are busy: 2 watching live TV. Recordings still play.",
                       refused=requests.HTTPError("503 Server Error", response=resp))
        self.assertEqual(r.status_code, 502)
        self.assertIn("can't pick up this channel", r.json()["detail"])

    def test_other_failures_stay_errors(self):
        self.assertEqual(self._tune(None).status_code, 500)


class MeasureRouteTests(unittest.TestCase):
    """Antenna helper: a channel is tuned only to be measured, and stopping it ends the Tablo session."""

    def setUp(self):
        self.client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))

    def test_measure_starts_a_measure_only_session_and_stop_ends_it(self):
        stream = mock.Mock(playlist_url="http://tablo/pl.m3u8", token="tok")
        ended = []

        async def fake_end(token):
            ended.append(token)

        with mock.patch.object(type(tablo_manager), "is_authenticated", new=mock.PropertyMock(return_value=True)), \
             mock.patch.object(tablo_manager, "_device", new=mock.Mock()), \
             mock.patch.object(live.TabloClient, "__init__", return_value=None), \
             mock.patch.object(live.TabloClient, "watch", return_value=stream), \
             mock.patch.object(transcode_manager, "start_measure") as start_measure, \
             mock.patch.object(tablo_manager, "end_watch_session", new=fake_end):
            r = self.client.post("/api/live/measure", json={"channel_id": "S123"}, headers=HDR)
            self.assertEqual(r.status_code, 200)
            sid = r.json()["session_id"]
            sess = transcode_manager.get_session(sid)
            self.assertEqual(sess.tablo_token, "tok")
            start_measure.assert_called_once_with(sess, "http://tablo/pl.m3u8")
            self.client.post("/api/live/stop", json={"session_id": sid}, headers=HDR)
        self.assertEqual(ended, ["tok"])
        self.assertIsNone(transcode_manager.get_session(sid))


class DirectTuneTests(unittest.TestCase):
    """The TV app's Play on this box: the Tablo's stream passed through untouched (no FFmpeg), as a
    session the page's stop ends; streaming channels and away from home are converted as before."""

    def setUp(self):
        self.client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))

    def _tune(self, body, away=False):
        stream = mock.Mock(playlist_url="http://tablo:8887/stream/pl.m3u8", token="tok", expires=None, keepalive=None)
        ended = []

        async def fake_end(token):
            ended.append(token)

        with mock.patch.object(type(tablo_manager), "is_authenticated", new=mock.PropertyMock(return_value=True)), \
             mock.patch.object(tablo_manager, "_device", new=mock.Mock()), \
             mock.patch.object(live.TabloClient, "__init__", return_value=None), \
             mock.patch.object(live.TabloClient, "watch", return_value=stream), \
             mock.patch.object(live, "away_from_home", return_value=away), \
             mock.patch.object(transcode_manager, "probe_video_codec", new=mock.AsyncMock(return_value="h264")), \
             mock.patch.object(transcode_manager, "start_browser_transcode", new=mock.AsyncMock(return_value="/api/transcoded/x/playlist.m3u8")) as conv, \
             mock.patch.object(transcode_manager, "start_reception"), \
             mock.patch.object(tablo_manager, "end_watch_session", new=fake_end):
            r = self.client.post("/api/live/tune", json=body, headers=HDR)
            self.assertEqual(r.status_code, 200)
            res = r.json()
            self.client.post("/api/live/stop", json={"session_id": res["session_id"], "viewer": res.get("viewer")}, headers=HDR)
        return res, conv, ended

    def test_antenna_channel_is_passed_through_and_stop_frees_the_tuner(self):
        res, conv, ended = self._tune({"channel_id": "S123", "kind": "ota", "direct": True})
        self.assertTrue(res["direct"])
        self.assertEqual(res["stream_url"], f"/api/hls/{res['session_id']}/playlist.m3u8")
        self.assertFalse(res["captions"])
        self.assertTrue(res["viewer"])
        conv.assert_not_called()
        self.assertEqual(ended, ["tok"])
        self.assertIsNone(transcode_manager.get_session(res["session_id"]))

    def test_streaming_channels_and_away_from_home_are_converted(self):
        for body, away in (({"channel_id": "F1", "kind": "fast", "direct": True}, False),
                           ({"channel_id": "S123", "kind": "ota", "direct": True}, True),
                           ({"channel_id": "S123", "kind": "ota"}, False)):
            res, conv, _ = self._tune(body, away)
            self.assertNotIn("direct", res, body)
            conv.assert_called_once()


if __name__ == "__main__":
    unittest.main()
