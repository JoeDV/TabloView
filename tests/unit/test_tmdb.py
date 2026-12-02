try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import unittest
from unittest import mock

from fastapi.testclient import TestClient

from app import tmdb
from app.main import app
from app.settings import save_settings

HDR = {"X-TabloView": "1"}


class MatchTests(unittest.TestCase):
    """A show's streaming services come from the TMDB result with its name, nearest its premiere year."""

    RESULTS = [{"id": 2912, "name": "Jeopardy!", "first_air_date": "1984-09-10"},
               {"id": 219942, "name": "Jeopardy!", "first_air_date": "2023-01-30"},
               {"id": 209752, "name": "Celebrity Jeopardy!", "first_air_date": "2022-09-25"}]

    def test_same_name_most_popular_first(self):
        self.assertEqual(tmdb.best_match(self.RESULTS, "Jeopardy!", None, "tv")["id"], 2912)

    def test_year_picks_between_same_names(self):
        self.assertEqual(tmdb.best_match(self.RESULTS, "jeopardy", 2023, "tv")["id"], 219942)

    def test_no_same_name_no_answer(self):
        self.assertIsNone(tmdb.best_match(self.RESULTS, "Wheel of Fortune", None, "tv"))

    def test_movies_by_title(self):
        self.assertEqual(tmdb.best_match([{"id": 1, "title": "Heat", "release_date": "1995-12-15"}], "Heat", 1995, "movie")["id"], 1)

    def test_either_kind_of_key(self):
        self.assertEqual(tmdb._auth("aaa.bbb.ccc"), ({"Authorization": "Bearer aaa.bbb.ccc"}, {}))
        self.assertEqual(tmdb._auth("ee70"), ({}, {"api_key": "ee70"}))


class NoKeyTests(unittest.TestCase):
    """Without the user's own key the feature isn't there, and TMDB is never asked."""

    def test_nothing_without_a_key(self):
        save_settings({"tmdb_key": None})
        client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))
        with mock.patch.object(tmdb, "_get", side_effect=AssertionError("asked TMDB")):
            r = client.get("/api/streaming", params={"title": "Jeopardy!"}, headers=HDR)
        self.assertEqual(r.json(), {"streaming": None})

    def test_key_kept_private(self):
        save_settings({"tmdb_key": "secret-key-123"})
        self.addCleanup(save_settings, {"tmdb_key": None})
        client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))
        s = client.get("/api/settings", headers=HDR).json()
        self.assertTrue(s["tmdb_key_set"])
        self.assertNotIn("secret-key-123", str(s))


class KeysKeptTests(unittest.TestCase):
    """The keys survive updates: settings.json is outside the program folder, and a version that doesn't
    know a setting (an older copy run again, say) still writes it back when it saves others."""

    def test_an_older_version_saving_keeps_the_key(self):
        from app import settings
        save_settings({"tmdb_key": "kept-key", "claude_api_key": "kept-claude"})
        self.addCleanup(save_settings, {"tmdb_key": None, "claude_api_key": None})
        older = {k: v for k, v in settings.DEFAULTS.items() if k not in ("tmdb_key", "claude_api_key")}
        with mock.patch.object(settings, "DEFAULTS", older):
            save_settings({"auto_sync_minutes": 30, "tmdb_key": "ignored"})
        s = settings.load_settings()
        self.assertEqual((s["tmdb_key"], s["claude_api_key"]), ("kept-key", "kept-claude"))

    def test_the_installer_leaves_settings_alone(self):
        from pathlib import Path
        iss = (Path(__file__).resolve().parents[2] / "packaging" / "installer.iss").read_text(encoding="utf-8")
        deleted = [line for line in iss.splitlines() if line.startswith("Type:") and "{localappdata}" in line]
        self.assertTrue(all("transcode" in line for line in deleted), deleted)


class ServicesTests(unittest.TestCase):
    def test_one_name_per_service(self):
        names = ["Paramount Plus Premium", "Paramount Plus Essential", "Paramount Plus Apple TV channel",
                 "Paramount+ Amazon Channel", "Paramount+ Roku Premium Channel", "Peacock Premium Plus",
                 "Netflix Standard with Ads", "Pluto TV", "YouTube TV"]
        self.assertEqual([tmdb.service_name(n) for n in names],
                         ["Paramount Plus", "Paramount Plus", None, None, None, "Peacock", "Netflix", "Pluto TV", "YouTube TV"])

    def test_subscription_then_free_once_each(self):
        save_settings({"tmdb_key": "k"})
        self.addCleanup(save_settings, {"tmdb_key": None})
        tmdb.forget()
        answers = {"/search/tv": {"results": [{"id": 5, "name": "Show", "first_air_date": "2020-01-01"}]},
                   "/tv/5/watch/providers": {"results": {"US": {"link": "https://tmdb/x", "flatrate": [
                       {"provider_name": "Philo", "display_priority": 5}, {"provider_name": "Hulu", "display_priority": 1}],
                       "ads": [{"provider_name": "Tubi"}, {"provider_name": "Hulu"}]}}}}

        async def get(k, path, **p):
            return mock.Mock(status_code=200, json=lambda: answers[path])
        with mock.patch.object(tmdb, "_get", get):
            a = asyncio.run(tmdb.streaming("Show"))
        self.assertEqual(a, {"services": [{"name": "Hulu", "free": False}, {"name": "Philo", "free": False},
                                          {"name": "Tubi", "free": True}], "link": "https://tmdb/x"})


if __name__ == "__main__":
    unittest.main()
