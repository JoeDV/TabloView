try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import sys
import unittest
from unittest import mock

import tabloview


class TakeOverTests(unittest.TestCase):
    """Starting a newer TabloView while an older one runs (a Store copy left in the tray, say) stops the
    older one; starting an older or the same version just opens the one running."""

    def takes_over(self, running, mine="1.4.6"):
        with mock.patch.object(tabloview, "APP_VERSION", mine), mock.patch.object(sys, "platform", "win32"), \
                mock.patch.object(sys, "frozen", True, create=True):
            return tabloview.replaces(running)

    def test_newer_takes_over(self):
        self.assertTrue(self.takes_over("1.4.5"))
        self.assertTrue(self.takes_over("1.3.10"))
        self.assertTrue(self.takes_over("0"))  # too old to say

    def test_same_or_older_just_opens_it(self):
        self.assertFalse(self.takes_over("1.4.6"))
        self.assertFalse(self.takes_over("1.4.7"))
        self.assertFalse(self.takes_over("1.10.0"))

    def test_not_from_a_source_checkout(self):
        with mock.patch.object(tabloview, "APP_VERSION", "9.9.9"):
            self.assertFalse(tabloview.replaces("1.0.0"))


class BusyTests(unittest.TestCase):
    """What a copy that's about to be stopped is in the middle of, said before stopping it."""

    def busy(self, tuners=(), streams=(), jobs=(), commercials=None):
        answers = {"/api/live/tuners": {"slots": list(tuners)}, "/api/tuner": {"streams": list(streams)},
                   "/api/exports": {"jobs": list(jobs)}, "/api/library/status": {"commercials": commercials}}
        with mock.patch.object(tabloview, "_get_json", lambda port, path: answers[path]):
            return tabloview.busy_with(7070)

    def test_idle(self):
        self.assertEqual(self.busy(tuners=[{"state": "free"}], jobs=[{"status": "completed"}]), [])

    def test_a_tablo_recording_alone_isnt_a_reason_to_ask(self):
        self.assertEqual(self.busy(tuners=[{"state": "recording"}]), [])

    def test_watching_copying_and_recording(self):
        said = self.busy(tuners=[{"state": "watching", "tabloview": True}, {"state": "recording"}],
                         streams=[{"channel": "4.1"}], jobs=[{"status": "downloading"}, {"status": "pending"}])
        self.assertEqual(len(said), 3)
        self.assertIn("2 channels", said[0])
        self.assertIn("2 recordings are being copied", said[1])
        self.assertIn("carries on", said[2])

    def test_finding_commercials(self):
        said = self.busy(commercials={"state": "running", "title": "Jeopardy!", "minutes_left": 4})
        self.assertEqual(said, ["Commercials are being found in Jeopardy!, about 4 min left; it starts that one over next time."])
        self.assertEqual(self.busy(commercials={"state": "waiting", "waiting": 3}), [])  # queued only: picked up next time

    def test_watching_in_another_app_isnt_ours(self):
        self.assertEqual(self.busy(tuners=[{"state": "watching", "tabloview": False}]), [])


if __name__ == "__main__":
    unittest.main()
