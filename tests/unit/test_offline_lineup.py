try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import time
import unittest
from unittest import mock

from tablo_api.client import TabloChannel

from app.routes import live

LINEUP = [TabloChannel(identifier="S1_006_01", call_sign="WRTV", major=6, minor=1, network="ABC", kind="ota"),
          TabloChannel(identifier="S2_500_01", call_sign="Pluto News", kind="ott")]


class OfflineLineupTests(unittest.TestCase):
    """Without internet the cloud lineup can't be read, and Live TV and the Guide showed no channels
    (a forum user's hotspot dropped): the last lineup is used, from memory or from disk."""

    def setUp(self):
        live._cloud_channels.clear()
        self.addCleanup(live._cloud_channels.clear)
        live._lineup_file().unlink(missing_ok=True)
        self.addCleanup(live._lineup_file().unlink, True)
        self.client = mock.Mock()
        self.client.device.sid = "SID1"

    def fetch(self, include_ott=True):
        return asyncio.run(live.fetch_cloud_channels(self.client, include_ott))

    def test_online_then_offline(self):
        self.client.channels.return_value = LINEUP
        self.assertEqual(self.fetch(), LINEUP)
        live._cloud_channels.clear()  # (TabloView restarted)
        self.client.channels.side_effect = OSError("getaddrinfo failed")
        self.assertEqual([c.identifier for c in self.fetch()], ["S1_006_01", "S2_500_01"])

    def test_antenna_only_from_the_full_lineup(self):
        self.client.channels.return_value = LINEUP
        self.fetch(include_ott=True)
        live._cloud_channels.clear()
        self.client.channels.side_effect = OSError("offline")
        self.assertEqual([c.identifier for c in self.fetch(include_ott=False)], ["S1_006_01"])

    def test_kept_in_memory_and_asked_again_a_minute_later(self):
        self.client.channels.return_value = LINEUP
        self.fetch()
        live._cloud_channels[("SID1", True)] = (time.time() - live.CLOUD_CHANNELS_SECONDS - 1, LINEUP)
        self.client.channels.side_effect = OSError("offline")
        self.assertEqual(self.fetch(), LINEUP)
        calls = self.client.channels.call_count
        self.assertEqual(self.fetch(), LINEUP)
        self.assertEqual(self.client.channels.call_count, calls)  # not asked again straight away

    def test_never_online(self):
        self.client.channels.side_effect = OSError("offline")
        self.assertEqual(self.fetch(), [])


class NoInternetTests(unittest.TestCase):
    """While Tablo's cloud can't be reached the pages say so (offline), the kept lineup is used without
    waiting on the cloud, and a streaming channel isn't tuned."""

    def setUp(self):
        live._cloud.update(offline=False, checked=0.0)
        self.addCleanup(live._cloud.update, offline=False, checked=0.0)
        live._cloud_channels.clear()
        self.addCleanup(live._cloud_channels.clear)

    def check(self, error=None):
        head = mock.AsyncMock(side_effect=error) if error else mock.AsyncMock(return_value=mock.Mock(status_code=404))
        http = mock.MagicMock()
        http.__aenter__ = mock.AsyncMock(return_value=mock.Mock(head=head))
        http.__aexit__ = mock.AsyncMock(return_value=False)
        with mock.patch.object(live.httpx, "AsyncClient", return_value=http):
            return asyncio.run(live.cloud_offline()), head

    def test_offline_and_back(self):
        import httpx
        self.assertTrue(self.check(httpx.ConnectError("getaddrinfo failed"))[0])
        offline, head = self.check()
        self.assertTrue(offline)  # (asked again only after CLOUD_CHECK_SECONDS)
        head.assert_not_called()
        live._cloud["checked"] = 0.0
        self.assertFalse(self.check()[0])

    def test_slow_answer_isnt_offline(self):
        import httpx
        self.assertFalse(self.check(httpx.ReadTimeout("slow"))[0])

    def test_kept_lineup_without_asking(self):
        live._cloud.update(offline=True, checked=time.time())
        live._cloud_channels[("SID1", True)] = (time.time() - live.CLOUD_CHANNELS_SECONDS - 1, LINEUP)
        client = mock.Mock()
        client.device.sid = "SID1"
        self.assertEqual(asyncio.run(live.fetch_cloud_channels(client, True)), LINEUP)
        client.channels.assert_not_called()

    def test_streaming_channel_not_tuned(self):
        from fastapi.testclient import TestClient
        from app.main import app
        live._cloud.update(offline=True, checked=time.time())
        client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))
        with mock.patch.object(type(live.tablo_manager), "is_authenticated", new_callable=mock.PropertyMock, return_value=True), \
                mock.patch.object(live.tablo_manager, "_device", mock.Mock()), \
                mock.patch.object(live.TabloClient, "watch") as watch:
            r = client.post("/api/live/tune", headers={"X-TabloView": "1"},
                            json={"channel_id": "S2_500_01", "transcode": True, "kind": "fast"})
        self.assertEqual(r.status_code, 503)
        self.assertIn("no internet", r.json()["detail"].lower())
        watch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
