try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import unittest

from app.sports_overrun import games_before, _would_clash


def airing(path, when, minutes, channel="WRTV", title="Show"):
    return {"path": path, "air_datetime": when, "duration": minutes * 60, "channel_call_sign": channel,
            "show_title": title}


# Saturday on WRTV (the real guide, 2026-12-05): a 3.5-hour college football game at 9 PM Eastern,
# then the 11 o'clock news and Jimmy Kimmel Live!
GAME = airing("/guide/sports/events/514857", "2026-12-06T01:00Z", 210, title="College Football")


class GamesBeforeTests(unittest.TestCase):
    def test_the_shows_after_a_game_on_its_channel(self):
        news = airing("/guide/series/episodes/1", "2026-12-06T04:30Z", 30)
        kimmel = airing("/guide/series/episodes/2", "2026-12-06T05:05Z", 62)
        found = games_before([news, kimmel], [GAME])
        self.assertEqual(set(found), {news["path"], kimmel["path"]})  # the delay carries down the evening

    def test_not_another_channel_nor_long_after(self):
        other = airing("/guide/series/episodes/3", "2026-12-06T04:30Z", 30, channel="WTHR")
        late = airing("/guide/series/episodes/4", "2026-12-06T08:00Z", 30)  # 3.5 hours after the game
        before = airing("/guide/series/episodes/5", "2026-12-06T00:30Z", 30)  # before the game
        self.assertEqual(games_before([other, late, before], [GAME]), {})

    def test_the_latest_game_counts(self):
        early = airing("/guide/sports/events/1", "2026-12-05T21:00Z", 180, title="Early game")
        news = airing("/guide/series/episodes/1", "2026-12-06T04:30Z", 30)
        self.assertEqual(games_before([news], [early, GAME])[news["path"]]["show_title"], "College Football")


class TunerTests(unittest.TestCase):
    def test_extra_time_that_needs_a_tuner_nobody_has(self):
        news = airing("/guide/series/episodes/1", "2026-12-06T04:30Z", 30)
        # Two other recordings start as the news would have ended: fine on time, three at once if it runs on
        later = [airing(f"/guide/series/episodes/{i}", "2026-12-06T05:00Z", 60, channel="WXIN") for i in (7, 8)]
        self.assertFalse(_would_clash([news] + later, news["path"], 0, 0, 2))
        self.assertTrue(_would_clash([news] + later, news["path"], 0, 1800, 2))
        self.assertFalse(_would_clash([news] + later, news["path"], 0, 1800, 3))


if __name__ == "__main__":
    unittest.main()
