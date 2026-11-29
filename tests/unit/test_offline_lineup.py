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


if __name__ == "__main__":
    unittest.main()
