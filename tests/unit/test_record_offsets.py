try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import json
import unittest

from app.database import record_offsets


def raw(offsets):
    return json.dumps({"schedule": {"rule": "new", "offsets": offsets}})


class RecordOffsetsTests(unittest.TestCase):
    def test_times_set_in_the_tablo_app(self):
        self.assertEqual(record_offsets(raw({"start": 60, "end": -60, "source": "series"})), {"start": 60, "end": -60})

    def test_none_when_the_series_has_none(self):
        # Every series as the Tablo sends it unless its times were changed
        self.assertIsNone(record_offsets(raw({"start": 0, "end": 0, "source": "none"})))
        self.assertIsNone(record_offsets(raw({"start": 0, "end": 0, "source": "series"})))
        self.assertIsNone(record_offsets(json.dumps({"schedule": {"rule": "none"}})))
        self.assertIsNone(record_offsets(None))
        self.assertIsNone(record_offsets("not json"))


if __name__ == "__main__":
    unittest.main()
