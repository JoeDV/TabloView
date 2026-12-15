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


class GuideArtTests(unittest.TestCase):
    """The guide's pictures, fetched from Tablo's picture server by TabloView and kept 640 wide."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.patch = mock.patch("app.main.IMAGE_CACHE_DIR", self.dir)
        self.patch.start()
        self.client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))

    def tearDown(self):
        self.patch.stop()
        shutil.rmtree(self.dir)

    def test_a_gracenote_picture_with_no_size_is_asked_for_640_wide(self):
        # (one with no size can be a 3 MB poster; 1280x720, the size Tablo's apps use, comes quickest)
        base = "https://lighthousetv-cdn.ewscloud.com/assets/p23199865_b_h8_ac.jpg"
        self.assertEqual(images.art_source(base), base + "?w=640&h=360&resized=true")
        self.assertEqual(images.art_source(base + "?w=1280&h=720&resized=true"), base + "?w=1280&h=720&resized=true")
        small = "https://lighthousetv-cdn.ewscloud.com/0/assets/p34178016_b_v12_aa.jpg?h=360&w=270"
        self.assertEqual(images.art_source(small), small)

    def test_its_own_pictures_are_fetched_as_they_are(self):
        # (they answer 404 when a size is added)
        url = "https://lighthousetv-cdn.ewscloud.com/assets/prod/SHAcff3a131e64/lh-resized-1280x720-1.jpg"
        self.assertEqual(images.art_source(url), url)

    def test_nothing_else_is_fetched(self):
        for url in ("http://lighthousetv-cdn.ewscloud.com/assets/p1_b.jpg", "https://example.com/assets/p1_b.jpg",
                    "https://lighthousetv-cdn.ewscloud.com.evil.com/x.jpg", "https://u@lighthousetv-cdn.ewscloud.com/x.jpg",
                    "https://lighthousetv-cdn.ewscloud.com:8443/x.jpg", "file:///c:/x.jpg", "/api/images/1", ""):
            self.assertIsNone(images.art_source(url), url)
            with mock.patch("app.images.fetch_art") as fetch:
                r = self.client.get("/api/art", params={"u": url})
            self.assertEqual(r.status_code, 404, url)
            fetch.assert_not_called()

    def test_fetched_once_kept_640_wide_and_smaller(self):
        url = "https://lighthousetv-cdn.ewscloud.com/assets/p1_b_h8_ac.jpg?w=1280&h=720&resized=true"
        big = jpeg(1280, 720)
        fetch = mock.AsyncMock(return_value=big)
        with mock.patch("app.images.fetch_art", fetch):
            r = self.client.get("/api/art", params={"u": url, "v": "2"})
            again = self.client.get("/api/art", params={"u": url, "v": "2"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(Image.open(io.BytesIO(r.content)).size, (640, 360))
        self.assertEqual(again.content, r.content)
        fetch.assert_awaited_once_with(url)

    def test_a_picture_the_server_doesnt_have(self):
        with mock.patch("app.images.fetch_art", mock.AsyncMock(return_value=None)):
            r = self.client.get("/api/art", params={"u": "https://lighthousetv-cdn.ewscloud.com/assets/p1_b.jpg"})
        self.assertEqual(r.status_code, 404)
        self.assertEqual(list(self.dir.iterdir()), [])

    def test_redirects_only_to_its_own_servers(self):
        calls = []

        class Resp:
            def __init__(self, status, location=None, content=b""):
                self.status_code, self.content = status, content
                self.is_redirect = location is not None
                self.next_request = mock.Mock(url=location) if location else None

        answers = {"https://lighthousetv-cdn.ewscloud.com/a.jpg": Resp(307, "https://nuvy.tmsimg.com/a.jpg"),
                   "https://nuvy.tmsimg.com/a.jpg": Resp(200, content=b"pic"),
                   "https://lighthousetv-cdn.ewscloud.com/b.jpg": Resp(302, "https://192.168.1.1/admin")}

        async def get(url):
            calls.append(url)
            return answers[url]

        with mock.patch.object(images, "_client", mock.Mock(get=get)), \
                mock.patch.object(images, "_slots", asyncio.Semaphore(6)):
            self.assertEqual(asyncio.run(images.fetch_art("https://lighthousetv-cdn.ewscloud.com/a.jpg")), b"pic")
            self.assertIsNone(asyncio.run(images.fetch_art("https://lighthousetv-cdn.ewscloud.com/b.jpg")))
        self.assertNotIn("https://192.168.1.1/admin", calls)

    def test_pictures_not_used_for_two_weeks_are_removed(self):
        import os
        import time
        old, recent, cover = self.dir / "art_old.jpg", self.dir / "art_new.jpg", self.dir / "123.jpg"
        for p in (old, recent, cover):
            p.write_bytes(b"x")
        month_ago = time.time() - 30 * 86400
        os.utime(old, (month_ago, month_ago))
        os.utime(cover, (month_ago, month_ago))
        self.assertEqual(images.prune_art(self.dir), 1)
        self.assertEqual(sorted(p.name for p in self.dir.iterdir()), ["123.jpg", "art_new.jpg"])


class TunerShareTests(unittest.TestCase):
    def test_simultaneous_asks_share_one_request(self):
        from app.routes import live
        calls = []

        async def request_local(method, path):
            calls.append(path)
            await asyncio.sleep(0.01)
            return "answer"

        async def both():
            return await asyncio.gather(live.read_tuners(), live.read_tuners())

        with mock.patch.object(live.tablo_manager, "request_local", request_local), \
                mock.patch.object(live, "_tuners_asking", None):
            self.assertEqual(asyncio.run(both()), ["answer", "answer"])
            self.assertEqual(len(calls), 1)
            asyncio.run(live.read_tuners())  # a new ask afterwards asks again
            self.assertEqual(len(calls), 2)


class FastJsonTests(unittest.TestCase):
    def test_same_json_as_before(self):
        data = {"channels": [{"name": "WABC – 7", "airings": [{"duration": 1800, "is_new": True, "x": None}]}]}
        r = asyncio.run(json_response(data))
        self.assertEqual(r.media_type, "application/json")
        self.assertEqual(json.loads(r.body), data)

    def test_compressed_on_the_thread_when_the_browser_takes_gzip(self):
        import gzip
        req = mock.Mock(headers={"accept-encoding": "gzip, deflate, br"})
        r = asyncio.run(json_response({"a": "b" * 5000}, req))
        self.assertEqual(r.headers["content-encoding"], "gzip")
        self.assertEqual(json.loads(gzip.decompress(r.body)), {"a": "b" * 5000})

    def test_the_guide_isnt_compressed_twice(self):
        client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))
        with mock.patch("app.routes.live.live_epg", mock.AsyncMock(return_value={"channels": ["x" * 3000]})):
            r = client.get("/api/live/epg?hours=6", headers={"Accept-Encoding": "gzip"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {"channels": ["x" * 3000]})  # (the test client undoes one gzip)

    def test_what_json_cant_encode_still_goes_through_fastapi(self):
        when = datetime(2026, 12, 15, 20, 0, tzinfo=timezone.utc)
        r = asyncio.run(json_response({"at": when}))
        self.assertEqual(json.loads(r.body), {"at": "2026-12-15T20:00:00+00:00"})


if __name__ == "__main__":
    unittest.main()
