try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import json
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

import httpx
from fastapi import HTTPException

from app import cloud_guide
from app import database as db
from app import sync_service as sync
from app.routes import guide as guide_routes
from app.sync_service import LibrarySyncService

CHANNEL = {"identifier": "S21102_006_01", "name": "WRTV", "kind": "ota",
           "ota": {"major": 6, "minor": 1, "callSign": "WRTVDT1", "network": "ABC"}}
STREAMING = {"identifier": "S999", "name": "Pluto Movies", "kind": "ott"}


def at(hours):
    return (datetime.now(timezone.utc) + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:00:00Z")


def episode(ident="LH-CEP1-S21102_006_01-T1", when=None, tags=("cc", "hd-720p")):
    """Shaped as the cloud guide grid gives an airing (from a real grid, 2026-12-19)."""
    return {"identifier": ident, "title": "Pro Squatters vs. Slumlords?", "channel": {"identifier": "S21102_006_01"},
            "datetime": when or at(5), "duration": 1800, "qualifierTags": list(tags),
            "description": "Landlords accuse former tenants of squatting.", "kind": "episode",
            "episode": {"season": {"kind": "number", "number": 20}, "episodeNumber": 71},
            "show": {"identifier": "C184382_SHOW_SH001887100000", "title": "Judge Judy", "category": "series"},
            "images": [{"kind": "poster", "url": "https://cdn/poster.jpg"},
                       {"kind": "coverLarge", "url": "https://cdn/cover.jpg"},
                       {"kind": "backdropLarge", "url": "https://cdn/backdrop.jpg"}],
            "genres": ["Reality", "Law"]}


def movie(when=None):
    return {"identifier": "LH-CMV2-S21102_006_01-T2", "title": "The Perfect Holiday", "channel": {"identifier": "S21102_006_01"},
            "datetime": when or at(8), "duration": 7200, "qualifierTags": ["cc"], "kind": "movieAiring",
            "description": "Romance blooms between a single mother and a storefront Santa.",
            "movieAiring": {"releaseYear": 2007}, "show": {"identifier": "CMV2_MOVIE", "title": "The Perfect Holiday",
                                                         "category": "feature-film"},
            "images": [{"kind": "poster", "url": "https://cdn/movie.jpg"}], "genres": ["Holiday"]}


class ConversionTests(unittest.TestCase):
    def test_an_airing_becomes_a_guide_row(self):
        row = cloud_guide.airing(episode(when="2026-12-19T00:30:00Z", tags=("cc", "new", "season-premiere", "hd-720p")), CHANNEL)
        self.assertEqual(row["path"], "/cloud/airings/LH-CEP1-S21102_006_01-T1")
        self.assertEqual(row["series_path"], "/cloud/series/C184382_SHOW_SH001887100000")
        self.assertEqual((row["show_title"], row["episode_title"]), ("Judge Judy", "Pro Squatters vs. Slumlords?"))
        self.assertEqual((row["season_number"], row["episode_number"]), (20, 71))
        self.assertEqual(row["air_datetime"], "2026-12-19T00:30Z")  # as the Tablo's own guide has it
        self.assertEqual((row["channel_call_sign"], row["channel_identifier"], row["channel_network"]),
                         ("WRTV", "S21102_006_01", "ABC"))
        self.assertIn("season_premiere", row["qualifiers"])
        self.assertNotIn("hd_720p", row["qualifiers"])
        self.assertEqual((row["is_new"], row["is_premiere"]), (1, 1))
        self.assertEqual(row["schedule_state"], "none")

    def test_the_channel_goes_by_the_tablos_name_for_it(self):
        self.assertEqual(cloud_guide.airing(episode(), {**CHANNEL, "name": "PBS"}, "WFYI-1")["channel_call_sign"], "WFYI-1")
        self.assertEqual(cloud_guide.airing(episode(), {**CHANNEL, "name": "PBS"})["channel_call_sign"], "PBS")

    def test_a_show_named_airing_falls_back_like_the_tablos(self):
        a = episode()
        a["title"] = "Judge Judy"
        a["episode"] = {"season": {"kind": "none", "number": 0}, "episodeNumber": None}
        row = cloud_guide.airing(a, CHANNEL)
        self.assertEqual((row["episode_title"], row["season_number"], row["episode_number"]), ("Judge Judy", 0, 0))

    def test_primetime_on_this_pcs_clock(self):
        local = lambda *a: datetime(*a).astimezone()  # noqa: E731
        self.assertTrue(cloud_guide._primetime(local(2026, 12, 18, 19, 0)))    # Friday 7 PM
        self.assertTrue(cloud_guide._primetime(local(2026, 12, 18, 21, 30)))
        self.assertFalse(cloud_guide._primetime(local(2026, 12, 18, 22, 0)))
        self.assertFalse(cloud_guide._primetime(local(2026, 12, 18, 18, 30)))
        self.assertTrue(cloud_guide._primetime(local(2026, 12, 20, 18, 30)))   # Sunday 6:30

    def test_shows_one_per_show_with_their_airings_counted(self):
        a, b, m = episode("A"), episode("B"), movie()
        got = {s["path"]: s for s in cloud_guide.shows([(x, cloud_guide.airing(x, CHANNEL)) for x in (a, b, m)])}
        judy = got["/cloud/series/C184382_SHOW_SH001887100000"]
        self.assertEqual((judy["category"], judy["airing_count"]), ("series", 2))
        self.assertEqual(judy["description"], "")  # the grid describes episodes, not the show
        self.assertEqual((judy["cover_url"], judy["backdrop_url"]), ("https://cdn/cover.jpg", "https://cdn/backdrop.jpg"))
        film = got["/cloud/movies/CMV2_MOVIE"]
        self.assertEqual((film["category"], film["orig_air_date"]), ("movies", "2007"))
        self.assertTrue(film["description"].startswith("Romance"))
        self.assertEqual(film["cover_url"], "https://cdn/movie.jpg")


class FakeTablo:
    """The Tablo's own guide: empty (no subscription) or one airing."""

    def __init__(self, airings):
        self.airings = airings

    async def __call__(self, method, path, body=""):
        if path == "/guide/airings":
            return httpx.Response(200, json=self.airings)
        if path == "/batch":
            return httpx.Response(200, json={p: {"series_path": "/guide/series/1", "qualifiers": [],
                                                 "airing_details": {"datetime": "2099-01-01T00:00Z", "show_title": "Show"}}
                                             for p in json.loads(body)})
        return httpx.Response(200, json=[])


class SyncTests(unittest.TestCase):
    """A Tablo with no guide of its own gets Tablo's online listings, until it has one again."""

    def setUp(self):
        db.init_db()
        with db.get_connection() as conn:
            for t in ("guide_airings", "guide_shows", "sync_meta"):
                conn.execute(f"DELETE FROM {t}")
            conn.commit()
        self.days = []

        async def day(d):
            self.days.append(d)
            past = {**episode("OLD", when=at(-5))}
            return {"grid": [{"channel": CHANNEL, "airings": [episode(), movie(), past]},
                             {"channel": STREAMING, "airings": [{**episode("OTT"), "channel": {"identifier": "S999"}}]}]}
        for p in (mock.patch.object(cloud_guide, "_day", side_effect=day),
                  mock.patch("app.routes.live.ota_map_cached", new=mock.AsyncMock(return_value={}))):
            p.start()
            self.addCleanup(p.stop)

    def sync(self, tablo_airings):
        with mock.patch.object(sync.tablo_manager, "request_bulk", new=FakeTablo(tablo_airings)):
            return asyncio.run(LibrarySyncService()._sync_guide())

    def paths(self, table):
        with db.get_connection() as conn:
            return sorted(r[0] for r in conn.execute(f"SELECT path FROM {table}"))

    def test_an_empty_tablo_guide_is_filled_from_the_online_listings(self):
        result = self.sync([])
        self.assertEqual(result["status"], "success")
        self.assertEqual(len(self.days), cloud_guide.DAYS + 2)  # yesterday's cloud day runs into today
        # Antenna airings once each, not the streaming channel's, nor one already over
        self.assertEqual(self.paths("guide_airings"), ["/cloud/airings/LH-CEP1-S21102_006_01-T1",
                                                       "/cloud/airings/LH-CMV2-S21102_006_01-T2"])
        self.assertEqual(self.paths("guide_shows"), ["/cloud/movies/CMV2_MOVIE", "/cloud/series/C184382_SHOW_SH001887100000"])
        self.assertEqual(db.get_sync_meta("guide_source"), "cloud")
        shows = {s["path"]: s for s in db.get_guide_shows(limit=10)}
        self.assertIsNotNone(shows["/cloud/series/C184382_SHOW_SH001887100000"].get("next_airing"))

    def test_the_tablos_own_guide_replaces_them(self):
        self.sync([])
        self.sync(["/guide/series/episodes/5"])
        self.assertEqual(self.paths("guide_airings"), ["/guide/series/episodes/5"])
        self.assertEqual(self.paths("guide_shows"), [])
        self.assertEqual(db.get_sync_meta("guide_source"), "tablo")

    def test_a_failed_read_says_the_guide_is_incomplete(self):
        with mock.patch.object(cloud_guide, "_day", side_effect=httpx.ConnectError("offline")):
            self.assertEqual(self.sync([])["status"], "incomplete")


class RouteTests(unittest.TestCase):
    def setUp(self):
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("DELETE FROM guide_airings")
            conn.execute("DELETE FROM guide_shows")
            conn.commit()

    def test_recording_from_the_online_listings_is_refused_with_why(self):
        for path in ("/cloud/airings/LH-1", "/cloud/series/C1"):
            with self.assertRaises(HTTPException) as e:
                guide_routes._guide_path(path)
            self.assertEqual(e.exception.status_code, 409)
            self.assertIn("guide subscription", e.exception.detail)

    def test_a_shows_page_comes_from_the_saved_listings(self):
        a = episode()
        row = cloud_guide.airing(a, CHANNEL)
        db.save_guide_shows(cloud_guide.shows([(a, row)]))
        db.batch_upsert_guide_airings([row])
        with mock.patch.object(guide_routes.tablo_manager, "_device", new=object()), \
                mock.patch("app.routes.live.ota_map_cached", new=mock.AsyncMock(return_value={})):
            show = asyncio.run(guide_routes.get_guide_series_details(row["series_path"]))
            eps = asyncio.run(guide_routes.get_series_upcoming_episodes(row["series_path"]))
        self.assertEqual(show["title"], "Judge Judy")
        self.assertEqual(eps["count"], 1)
        self.assertFalse(eps["episodes"][0]["is_scheduled"])
        self.assertIn("guide subscription", eps["cant_record"])


if __name__ == "__main__":
    unittest.main()
