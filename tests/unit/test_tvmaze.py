try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import unittest
from datetime import datetime
from unittest import mock

from app import tvmaze
from app.database import get_connection, init_db
from app.settings import save_settings


def result(id, name, premiered, country="US"):
    return {"show": {"id": id, "name": name, "premiered": premiered, "status": "Running",
                     "network": {"country": {"code": country}}}}


class ShowMatchTests(unittest.TestCase):
    """The TVmaze show for a Tablo title: same name, an American or Canadian channel, nearest the year."""

    def test_american_over_others(self):
        found = tvmaze.best_show([result(8606, "Jeopardy", "2002-04-26", "GB"), result(2193, "Jeopardy!", "1984-09-10")], "Jeopardy!")
        self.assertEqual(found["id"], 2193)

    def test_year_between_same_names(self):
        results = [result(6657, "The Price is Right", "1972-09-15"), result(6679, "The Price is Right", "1956-11-26")]
        self.assertEqual(tvmaze.best_show(results, "The Price Is Right", 1956)["id"], 6679)
        self.assertEqual(tvmaze.best_show(results, "The Price Is Right")["id"], 6657)  # TVmaze's order

    def test_no_name_match(self):
        self.assertIsNone(tvmaze.best_show([result(85177, "The Price is Right Tonight", "2026-03-10")], "The Price Is Right"))


class EpisodeTests(unittest.TestCase):
    def test_generic_titles(self):
        self.assertTrue(tvmaze.generic_title("Episode 8", "Jeopardy!"))
        self.assertTrue(tvmaze.generic_title("The Price Is Right", "The Price Is Right"))
        self.assertFalse(tvmaze.generic_title("Show # 9558", "Jeopardy!"))

    def test_two_in_a_row_picked_by_time(self):
        eps = [{"number": 1, "airtime": "20:00"}, {"number": 2, "airtime": "20:30"}]
        self.assertEqual(tvmaze.pick_episode(eps, datetime(2026, 11, 1, 20, 31))["number"], 2)
        self.assertIsNone(tvmaze.pick_episode([{"number": 1, "airtime": ""}, {"number": 2, "airtime": ""}], datetime(2026, 11, 1, 20)))

    def test_numbers_filled_only_where_missing(self):
        found = {"season": 2026, "number": 177, "name": "Big Wheel"}
        ep = {"season_number": 0, "episode_number": 0, "title": "The Price Is Right", "show_title": "The Price Is Right"}
        self.assertEqual(tvmaze.merge(ep, found), {**ep, "season_number": 2026, "episode_number": 177, "title": "Big Wheel"})

    def test_the_tablos_numbers_win(self):
        ep = {"season_number": 43, "episode_number": 8, "title": "Episode 8", "show_title": "Jeopardy!"}
        self.assertEqual(tvmaze.merge(ep, {"season": 43, "number": 8, "name": "Show # 9558"})["title"], "Show # 9558")
        self.assertIs(tvmaze.merge(ep, {"season": 43, "number": 9, "name": "Another"}), ep)  # disagrees: left alone
        real = {**ep, "title": "Tournament of Champions"}
        self.assertEqual(tvmaze.merge(real, {"season": 43, "number": 8, "name": "Show # 9558"})["title"], "Tournament of Champions")


class FillTests(unittest.TestCase):
    """After a sync, unnumbered recordings get TVmaze's numbers, kept through later syncs."""

    def setUp(self):
        init_db()
        save_settings({"tvmaze": True})
        with get_connection() as conn:
            conn.execute("DELETE FROM tvmaze_episodes")
            conn.execute("DELETE FROM tvmaze_shows")
            conn.execute("INSERT OR REPLACE INTO shows (id, title, category) VALUES ('tpir', 'The Price Is Right', 'series')")
            for id, day in (("ep_a", "2026-11-25T16:00Z"), ("ep_b", "2026-11-26T16:00Z")):
                conn.execute("""INSERT OR REPLACE INTO episodes (id, show_id, show_title, path, season_number, episode_number, title, air_date)
                                VALUES (?, 'tpir', 'The Price Is Right', '/r/1', 0, 0, 'The Price Is Right', ?)""", (id, day))
        self.addCleanup(self.clean)

    def clean(self):
        with get_connection() as conn:
            conn.execute("DELETE FROM episodes WHERE show_id = 'tpir'")
            conn.execute("DELETE FROM shows WHERE id = 'tpir'")

    def test_fill_then_keep(self):
        async def get(path, **params):
            if path == "/search/shows":
                return [result(6657, "The Price is Right", "1972-09-15")]
            local_day = datetime.fromisoformat("2026-11-25T16:00+00:00").astimezone().strftime("%Y-%m-%d")
            if params.get("date") == local_day:
                return [{"season": 2026, "number": 177, "name": "Big Wheel", "airtime": "11:00"}]
            return None  # Thanksgiving: a rerun, nothing that day
        with mock.patch.object(tvmaze, "_get", get), mock.patch.object(tvmaze, "PAUSE", 0):
            self.assertEqual(asyncio.run(tvmaze.fill_missing()), 1)
        with get_connection() as conn:
            rows = dict((r[0], tuple(r[1:])) for r in conn.execute(
                "SELECT id, season_number, episode_number, title FROM episodes WHERE show_id = 'tpir'"))
        self.assertEqual(rows["ep_a"], (2026, 177, "Big Wheel"))
        self.assertEqual(rows["ep_b"], (0, 0, "The Price Is Right"))
        # The next sync writes the Tablo's answer again: TVmaze's numbers go back on
        tablo = [{"id": "ep_a", "season_number": 0, "episode_number": 0, "title": "The Price Is Right", "show_title": "The Price Is Right"}]
        self.assertEqual(tvmaze.apply_found(tablo)[0]["episode_number"], 177)
        # Asked once: not again after the next sync
        with mock.patch.object(tvmaze, "_get", side_effect=AssertionError("asked again")):
            self.assertEqual(asyncio.run(tvmaze.fill_missing()), 0)

    def test_nothing_yet_asked_again_while_recent(self):
        from datetime import timedelta, timezone
        now = datetime.now(timezone.utc)
        with get_connection() as conn:
            conn.execute("UPDATE episodes SET air_date = ? WHERE id = 'ep_a'", ((now - timedelta(days=3)).strftime("%Y-%m-%dT%H:%MZ"),))
            conn.execute("UPDATE episodes SET air_date = ? WHERE id = 'ep_b'", ((now - timedelta(days=40)).strftime("%Y-%m-%dT%H:%MZ"),))
            for id, days in (("ep_a", 3), ("ep_b", 3)):
                conn.execute("INSERT INTO tvmaze_episodes (episode_id, looked_at) VALUES (?, ?)", (id, (now - timedelta(days=days)).isoformat()))
        dates = []

        async def get(path, **params):
            if path == "/search/shows":
                return [result(6657, "The Price is Right", "1972-09-15")]
            dates.append(params["date"])
            return [{"season": 2026, "number": 180, "name": "Late", "airtime": ""}]
        with mock.patch.object(tvmaze, "_get", get), mock.patch.object(tvmaze, "PAUSE", 0):
            self.assertEqual(asyncio.run(tvmaze.fill_missing()), 1)
        self.assertEqual(len(dates), 1)  # the recent one only; the old one (a rerun) is left

    def test_off_means_not_asked(self):
        save_settings({"tvmaze": False})
        self.addCleanup(save_settings, {"tvmaze": True})
        with mock.patch.object(tvmaze, "_get", side_effect=AssertionError("asked")):
            self.assertEqual(asyncio.run(tvmaze.fill_missing()), 0)
            self.assertIsNone(asyncio.run(tvmaze.show_status("Jeopardy!")))


if __name__ == "__main__":
    unittest.main()
