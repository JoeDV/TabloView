try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import unittest
from unittest import mock

from app import database as db
from app import profiles
from app.tablo_client import tablo_manager


def episode(n, show="tracker", status="Unwatched", position=0):
    return {"id": f"ep_{n}", "show_id": show, "show_title": show.title(), "path": f"/recordings/series/episodes/{n}",
            "season_number": 1, "episode_number": n, "title": f"Episode {n}", "description": "", "status": status,
            "air_date": f"2026-12-0{n}T02:00Z", "duration": 3600, "network": "", "channel_name": "", "raw_json": "{}",
            "position": position}


class ProfileTests(unittest.TestCase):
    """Household profiles: each one's own watching; Delete hides for that person until everyone
    following the show is done with the recording."""

    def setUp(self):
        db.init_db()
        with db.get_connection() as conn:
            for t in ("profiles", "profile_shows", "profile_state", "profile_hidden", "episodes", "shows"):
                conn.execute(f"DELETE FROM {t}")
            conn.execute("DELETE FROM sqlite_sequence WHERE name = 'profiles'")
            conn.commit()
        db.upsert_show({"id": "tracker", "title": "Tracker", "episode_count": 3, "unwatched_count": 3, "path": "/s/1"})
        for ep in (episode(1), episode(2), episode(3)):
            db.upsert_episode(ep)
        self.deleted = []

        async def delete_airing(path):
            self.deleted.append(path)
            return True
        for p in (mock.patch.object(tablo_manager, "delete_airing", side_effect=delete_airing),
                  mock.patch.object(type(tablo_manager), "is_authenticated", new_callable=mock.PropertyMock, return_value=True)):
            p.start()
            self.addCleanup(p.stop)
        profiles.note_request(None)
        self.addCleanup(self.no_profiles)

    @staticmethod
    def no_profiles():
        """Other tests' database has no profiles (Delete deletes there)."""
        with db.get_connection() as conn:
            for t in ("profiles", "profile_shows", "profile_state", "profile_hidden"):
                conn.execute(f"DELETE FROM {t}")
            conn.commit()
        profiles.note_request(None)

    def as_(self, prof):
        profiles.note_request(str(prof["id"]))

    def eps(self):
        return profiles.episodes(db.get_episodes_by_show("tracker"))

    def test_none_or_one_profile_changes_nothing(self):
        self.assertIsNone(profiles.active())
        result = asyncio.run(profiles.delete([db.get_episode_by_id("ep_1")]))
        self.assertEqual(result["deleted_ids"], ["ep_1"])
        self.assertEqual(self.deleted, ["/recordings/series/episodes/1"])

    def test_the_first_add_names_the_main_profile_and_six_at_most(self):
        joe, jane = profiles.add("Jane", first_name="Joe")
        self.assertEqual((joe["name"], joe["main"], jane["name"], jane["main"]), ("Joe", True, "Jane", False))
        for name in ("A", "B", "C", "D"):
            profiles.add(name)
        with self.assertRaises(ValueError):
            profiles.add("E")
        with self.assertRaises(ValueError):
            profiles.remove(joe["id"])
        with self.assertRaises(ValueError):
            profiles.rename(jane["id"], "joe")

    def test_each_profile_has_its_own_watching(self):
        joe, jane = profiles.add("Jane", first_name="Joe")
        db.set_episode_progress("ep_1", watched=True)  # the Tablo's: Joe's
        self.as_(jane)
        profiles.set_position(jane["id"], "ep_2", 600)
        self.assertEqual([(e["id"], e["status"], e["position"]) for e in self.eps()],
                         [("ep_1", "Unwatched", 0), ("ep_2", "Unwatched", 600), ("ep_3", "Unwatched", 0)])
        self.assertEqual([e["id"] for e in profiles.in_progress([])], ["ep_2"])
        self.as_(joe)
        self.assertEqual(self.eps()[0]["status"], "Watched")
        self.assertEqual(profiles.show(db.get_show_by_id("tracker"))["unwatched_count"], 2)

    def test_delete_hides_until_everyone_following_is_done(self):
        joe, jane = profiles.add("Jane", first_name="Joe")
        self.as_(jane)
        profiles.set_position(jane["id"], "ep_3", 300)  # Jane follows Tracker
        self.as_(joe)
        db.set_episode_progress("ep_2", watched=True)    # Joe too
        result = asyncio.run(profiles.delete([db.get_episode_by_id("ep_1")]))
        self.assertEqual((result["hidden_ids"], result["waiting_on"], self.deleted), (["ep_1"], ["Jane"], []))
        self.assertNotIn("ep_1", [e["id"] for e in self.eps()])
        self.assertEqual([e["id"] for e in profiles.hidden_in_show(joe["id"], "tracker")], ["ep_1"])
        self.as_(jane)
        self.assertIn("ep_1", [e["id"] for e in self.eps()])
        result = asyncio.run(profiles.delete([db.get_episode_by_id("ep_1")]))
        self.assertEqual((result["deleted_ids"], self.deleted), (["ep_1"], ["/recordings/series/episodes/1"]))
        self.assertIsNone(db.get_episode_by_id("ep_1"))

    def test_watched_by_the_others_and_deleted_by_the_last_goes(self):
        joe, jane = profiles.add("Jane", first_name="Joe")
        self.as_(jane)
        profiles.set_watched(jane["id"], "ep_1", True)
        self.as_(joe)
        result = asyncio.run(profiles.delete([db.get_episode_by_id("ep_1")]))
        self.assertEqual(result["deleted_ids"], ["ep_1"])

    def test_not_following_the_show_doesnt_hold_it(self):
        joe, jane = profiles.add("Jane", first_name="Joe")
        self.as_(joe)
        result = asyncio.run(profiles.delete([db.get_episode_by_id("ep_1")]))
        self.assertEqual(result["deleted_ids"], ["ep_1"])

    def test_delete_for_everyone_and_undo(self):
        joe, jane = profiles.add("Jane", first_name="Joe")
        self.as_(jane)
        profiles.set_watched(jane["id"], "ep_3", False)
        profiles.set_position(jane["id"], "ep_3", 100)
        self.as_(joe)
        asyncio.run(profiles.delete([db.get_episode_by_id("ep_2")]))
        self.assertTrue(profiles.unhide(joe["id"], "ep_2"))
        self.assertIn("ep_2", [e["id"] for e in self.eps()])
        result = asyncio.run(profiles.delete([db.get_episode_by_id("ep_2")], everyone=True))
        self.assertEqual(result["deleted_ids"], ["ep_2"])

    def test_who_set_it_to_record_owns_it(self):
        joe, jane = profiles.add("Jane", first_name="Joe")
        db.upsert_show({"id": "hells-kitchen", "title": "Hell's Kitchen", "episode_count": 1, "unwatched_count": 1, "path": "/s/2"})
        db.upsert_episode(episode(4, show="hells-kitchen"))
        self.as_(jane)
        profiles.note_recording("Hell's Kitchen")
        self.assertEqual(profiles.show_owners(), {"hells-kitchen": ["Jane"]})
        mine = {s["id"]: (s["owners"], s["mine"]) for s in profiles.shows(db.get_shows())}
        self.assertEqual(mine, {"tracker": ([], True), "hells-kitchen": (["Jane"], True)})
        self.as_(joe)
        mine = {s["id"]: s["mine"] for s in profiles.shows(db.get_shows())}
        self.assertEqual(mine, {"tracker": True, "hells-kitchen": False})  # nobody's is everyone's
        profiles.set_mine(joe["id"], "hells-kitchen", True)
        self.assertTrue(profiles.show(db.get_show_by_id("hells-kitchen"))["mine"])
        self.assertEqual(profiles.shows_summary()["owners"], {"hells-kitchen": ["Jane", "Joe"]})

    def test_owning_a_show_makes_deletes_wait(self):
        joe, jane = profiles.add("Jane", first_name="Joe")
        profiles.set_mine(jane["id"], "tracker", True)  # Jane hasn't watched any yet
        self.as_(joe)
        result = asyncio.run(profiles.delete([db.get_episode_by_id("ep_1")]))
        self.assertEqual((result["hidden_ids"], result["waiting_on"], self.deleted), (["ep_1"], ["Jane"], []))

    def test_no_profiles_notes_nothing(self):
        profiles.note_recording("Tracker")
        self.assertEqual(profiles.show_owners(), {})

    def test_removing_the_second_last_profile_brings_hidden_back(self):
        joe, jane = profiles.add("Jane", first_name="Joe")
        profiles.hide(joe["id"], ["ep_1"])
        profiles.remove(jane["id"])
        self.assertEqual(profiles.all_profiles(), [])
        self.assertEqual(len(self.eps()), 3)


if __name__ == "__main__":
    unittest.main()
