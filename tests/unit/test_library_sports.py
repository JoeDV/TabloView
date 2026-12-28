try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import json
import unittest
from unittest import mock

import httpx

from app import database as db
from app import sync_service as sync
from app.sync_service import LibrarySyncService

# A recorded game: the league is the show and the game is in event, as in the Tablo's guide
# (sports guide objects, WTHR 2026-10-20). A forum user's Library listed every game as "NFL Football".
GAME = {"object_id": 501, "sport_path": "/recordings/sports/77",
        "event": {"title": "Kansas City Chiefs at Las Vegas Raiders",
                  "description": "The Chiefs visit the Raiders in an AFC West game."},
        "airing_details": {"datetime": "2026-12-27T21:25Z", "duration": 12600, "show_title": "NFL Football",
                           "channel": {"channel": {"call_sign": "WTTK"}}},
        "user_info": {"watched": False}}

EPISODE = {"object_id": 502, "series_path": "/recordings/series/1",
           "episode": {"title": "Pilot", "description": "It begins.", "number": 1, "season_number": 1},
           "airing_details": {"datetime": "2026-12-26T01:00Z", "duration": 1800, "show_title": "Show One",
                              "channel": {"channel": {"call_sign": "WAAA"}}},
           "user_info": {"watched": False}}


async def tablo(method, path, body=""):
    if path == "/recordings/series?lh":
        return httpx.Response(200, json=[])
    if path == "/recordings/airings?lh":
        return httpx.Response(200, json=["/recordings/sports/events/501", "/recordings/series/episodes/502"])
    if path == "/batch":
        objs = {"/recordings/sports/events/501": GAME, "/recordings/series/episodes/502": EPISODE}
        return httpx.Response(200, json={p: objs[p] for p in json.loads(body)})
    raise AssertionError(path)


class LibrarySportsTests(unittest.TestCase):
    """Recorded games are named by the game in the Library, with its description."""

    def setUp(self):
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("DELETE FROM shows")
            conn.execute("DELETE FROM episodes")
            conn.commit()
        for p in (mock.patch.object(sync, "TABLO_BREAK_SECONDS", 0), mock.patch.object(sync, "BATCH_PAUSE", 0),
                  mock.patch.object(sync, "check_all", new=mock.AsyncMock()),
                  mock.patch.object(sync.cleanup, "run", new=mock.AsyncMock()),
                  mock.patch.object(sync.rerecord, "run", new=mock.AsyncMock()),
                  mock.patch.object(sync.signal_health, "check"),
                  mock.patch.object(sync.tablo_manager, "request_bulk", new=tablo),
                  mock.patch.object(type(sync.tablo_manager), "is_authenticated", new=mock.PropertyMock(return_value=True))):
            p.start()
            self.addCleanup(p.stop)
        asyncio.run(LibrarySyncService().sync_library(include_guide=False))

    def row(self, ep_id):
        with db.get_connection() as conn:
            return dict(conn.execute("SELECT show_title, title, description FROM episodes WHERE id = ?", (ep_id,)).fetchone())

    def test_a_game_is_named_by_the_game_under_its_league(self):
        self.assertEqual(self.row("ep_501"), {
            "show_title": "NFL Football", "title": "Kansas City Chiefs at Las Vegas Raiders",
            "description": "The Chiefs visit the Raiders in an AFC West game."})

    def test_an_episode_is_as_before(self):
        self.assertEqual(self.row("ep_502"), {"show_title": "Show One", "title": "Pilot", "description": "It begins."})


if __name__ == "__main__":
    unittest.main()
