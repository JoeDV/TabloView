"""The PC's time zone in /api/system/info, which the page compares with the browser's: times show in
the browser's zone, so a device on the wrong one (or a VPN extension that changes it) puts every time
hours off."""

try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import unittest
from datetime import datetime, timedelta, timezone

from app.routes.system import pc_time_zone


class PcTimeZoneTests(unittest.TestCase):
    def test_offset_in_minutes_and_name(self):
        central = timezone(timedelta(hours=-6), "Central Standard Time")
        tz = pc_time_zone(datetime(2026, 12, 21, 22, 0, tzinfo=central))
        self.assertEqual(tz, {"pc_utc_offset": -360, "pc_time_zone": "Central Standard Time"})

    def test_half_hour_zones(self):
        india = timezone(timedelta(hours=5, minutes=30), "India Standard Time")
        self.assertEqual(pc_time_zone(datetime(2026, 12, 21, 22, 0, tzinfo=india))["pc_utc_offset"], 330)

    def test_this_pc(self):
        tz = pc_time_zone()
        local = datetime.now().astimezone().utcoffset()
        self.assertEqual(tz["pc_utc_offset"], round(local.total_seconds() / 60))
        self.assertIsInstance(tz["pc_time_zone"], str)


if __name__ == "__main__":
    unittest.main()
