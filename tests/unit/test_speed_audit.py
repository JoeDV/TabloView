"""Speed fixes from the December 2026 audit: smaller copies of the Tablo's pictures for cards
(app/images.py), the guide's JSON sent without FastAPI's slow re-check (app/fastjson.py), and a
picture never saved half-written."""
try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import io
import json
import shutil
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient
from PIL import Image

from app import images
from app.fastjson import json_response
from app.main import app


def jpeg(width, height) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (width, height), (40, 90, 200)).save(out, "JPEG", quality=95)
    return out.getvalue()


class ThumbnailTests(unittest.TestCase):
    def test_a_cover_becomes_640_wide_and_keeps_its_shape(self):
        small = images.make_thumbnail(jpeg(1920, 1080), 640)
        im = Image.open(io.BytesIO(small))
        self.assertEqual(im.size, (640, 360))
        self.assertEqual(im.format, "JPEG")

    def test_a_tall_poster_keeps_its_shape(self):
        im = Image.open(io.BytesIO(images.make_thumbnail(jpeg(1000, 1500), 640)))
        self.assertEqual(im.size, (640, 960))

    def test_a_picture_already_small_is_kept_as_it_is(self):
        data = jpeg(400, 225)
        self.assertEqual(images.make_thumbnail(data, 640), data)

    def test_something_that_isnt_a_picture_gives_none(self):
        self.assertIsNone(images.make_thumbnail(b"not a picture", 640))

    def test_written_whole_and_nothing_left_beside_it(self):
        d = Path(tempfile.mkdtemp())
        try:
            images.write_atomic(d / "123.jpg", b"abc")
            self.assertEqual((d / "123.jpg").read_bytes(), b"abc")
            self.assertEqual([p.name for p in d.iterdir()], ["123.jpg"])
        finally:
            shutil.rmtree(d)


class ImageProxyTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.patch = mock.patch("app.main.IMAGE_CACHE_DIR", self.dir)
        self.patch.start()
        self.client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))

    def tearDown(self):
        self.patch.stop()
        shutil.rmtree(self.dir)

    def test_cards_get_the_small_copy_made_once_and_kept(self):
        (self.dir / "555.jpg").write_bytes(jpeg(1920, 1080))
        r = self.client.get("/api/images/555?v=2&w=640")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(Image.open(io.BytesIO(r.content)).size, (640, 360))
        self.assertTrue((self.dir / "555_w640.jpg").exists())
        with mock.patch("app.images.make_thumbnail") as make:
            again = self.client.get("/api/images/555?v=2&w=640")
        make.assert_not_called()
        self.assertEqual(again.content, r.content)

    def test_without_a_width_the_full_picture(self):
        full = jpeg(1920, 1080)
        (self.dir / "556.jpg").write_bytes(full)
        self.assertEqual(self.client.get("/api/images/556").content, full)

    def test_only_the_listed_widths_are_made(self):
        full = jpeg(1920, 1080)
        (self.dir / "557.jpg").write_bytes(full)
        r = self.client.get("/api/images/557?w=123")
        self.assertEqual(r.content, full)
        self.assertEqual(sorted(p.name for p in self.dir.iterdir()), ["557.jpg"])


class FastJsonTests(unittest.TestCase):
    def test_same_json_as_before(self):
        data = {"channels": [{"name": "WABC – 7", "airings": [{"duration": 1800, "is_new": True, "x": None}]}]}
        r = asyncio.run(json_response(data))
        self.assertEqual(r.media_type, "application/json")
        self.assertEqual(json.loads(r.body), data)

    def test_what_json_cant_encode_still_goes_through_fastapi(self):
        when = datetime(2026, 12, 15, 20, 0, tzinfo=timezone.utc)
        r = asyncio.run(json_response({"at": when}))
        self.assertEqual(json.loads(r.body), {"at": "2026-12-15T20:00:00+00:00"})


if __name__ == "__main__":
    unittest.main()
