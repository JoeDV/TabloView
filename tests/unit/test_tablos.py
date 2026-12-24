"""One library per Tablo (app/tablos.py): an account with two Tablos keeps each one's recordings,
watching and files apart, shares the profiles, and work started for one Tablo stays with it when the
other is switched to."""
try:
    from . import _test_env  # noqa: F401  (a throwaway TABLOVIEW_HOME first)
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import shutil
import unittest
from unittest import mock

from fastapi.testclient import TestClient
from tablo_api.models import TabloDevice

from app import database, profiles, reminders, tablos
from app.main import app
from app.tablo_client import tablo_manager

HDR = {"X-TabloView": "1"}


def device(sid, name):
    return TabloDevice(sid=sid, name=name, local_url=f"http://192.168.1.{len(name)}:8887",
                       lighthouse_token="lh", account_token="acc", client_id="c")


LIVING, BEDROOM = device("SID_LIVING", "Living room"), device("SID_BEDROOM", "Bedroom")


def add_episode(ep_id, show="the-show"):
    with database.get_connection() as c:
        c.execute("INSERT OR REPLACE INTO shows (id, title) VALUES (?, ?)", (show, "The Show"))
        c.execute("INSERT OR REPLACE INTO episodes (id, show_id, show_title, path) VALUES (?, ?, ?, ?)",
                  (ep_id, show, "The Show", f"/recordings/{ep_id}"))
        c.commit()


def episode_ids():
    with database.get_connection() as c:
        return sorted(r[0] for r in c.execute("SELECT id FROM episodes"))


class TablosTest(unittest.TestCase):
    def setUp(self):
        # As if LIVING were the Tablo TabloView has always used, and BEDROOM is on the same account
        self.saved = (tablos._active, dict(tablos._home), tablos.HOME_FILE.read_bytes() if tablos.HOME_FILE.exists() else None)
        tablos._reset_for_tests()
        tablos.HOME_FILE.unlink(missing_ok=True)
        shutil.rmtree(tablos.OTHERS_DIR, ignore_errors=True)
        for p in (mock.patch.object(tablo_manager, "devices", [LIVING, BEDROOM]),
                  mock.patch.object(tablo_manager, "_device", None)):
            p.start()
            self.addCleanup(p.stop)
        tablo_manager.device = LIVING  # the first Tablo used: the home one
        database.init_db()
        with database.get_connection() as c:
            for t in ("episodes", "shows", "profile_state", "profile_hidden", "profile_shows", "profiles"):
                c.execute(f"DELETE FROM {t}")
            c.commit()

    def tearDown(self):
        shutil.rmtree(tablos.OTHERS_DIR, ignore_errors=True)
        tablos._active, saved_home, home_file = self.saved
        tablos._home.update(saved_home)
        if home_file is None:
            tablos.HOME_FILE.unlink(missing_ok=True)
        else:
            tablos.HOME_FILE.write_bytes(home_file)

    def switch_to(self, dev):
        tablo_manager.device = dev
        tablos.switched()


class LibraryPerTablo(TablosTest):
    def test_the_first_tablo_keeps_the_data_folder_and_another_gets_its_own(self):
        self.assertEqual(tablos.home(), "SID_LIVING")
        self.assertEqual(tablos.db_file(), tablos.home_db())  # nothing moves for one Tablo
        self.switch_to(BEDROOM)
        self.assertEqual(tablos.db_file(), tablos.OTHERS_DIR / "SID_BEDROOM" / "tablo_cache.db")

    def test_each_tablo_has_its_own_recordings_and_switching_back_loses_nothing(self):
        add_episode("ep_1")
        self.switch_to(BEDROOM)
        self.assertEqual(episode_ids(), [])  # not the living room's
        add_episode("ep_2")
        self.switch_to(LIVING)
        self.assertEqual(episode_ids(), ["ep_1"])
        self.switch_to(BEDROOM)
        self.assertEqual(episode_ids(), ["ep_2"])

    def test_profiles_are_shared_and_their_watching_is_per_tablo(self):
        profiles.add("Sam", first_name="Alex")
        sam = next(p for p in profiles.all_profiles() if p["name"] == "Sam")
        add_episode("ep_1")
        with database.get_connection() as c:
            c.execute("INSERT INTO profile_state (profile_id, episode_id, position) VALUES (?, 'ep_1', 600)", (sam["id"],))
            c.commit()
        self.switch_to(BEDROOM)
        self.assertEqual([p["name"] for p in profiles.all_profiles()], ["Alex", "Sam"])  # the same people
        with database.get_connection() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM profile_state").fetchone()[0], 0)
            c.execute("INSERT INTO profile_state (profile_id, episode_id, position) VALUES (?, 'ep_9', 60)", (sam["id"],))
            c.commit()
        # Removing Sam clears Sam's watching on both Tablos
        profiles.remove(sam["id"])
        for sid in ("SID_LIVING", "SID_BEDROOM"):
            with tablos.bind(sid), database.get_connection() as c:
                self.assertEqual(c.execute("SELECT COUNT(*) FROM profile_state").fetchone()[0], 0, sid)

    def test_files_beside_the_database_are_per_tablo_too(self):
        self.assertEqual(reminders._file(), tablos.DATA_DIR / "reminders.json")
        self.switch_to(BEDROOM)
        self.assertEqual(reminders._file(), tablos.OTHERS_DIR / "SID_BEDROOM" / "reminders.json")


class WorkKeepsItsTablo(TablosTest):
    def test_work_bound_to_a_tablo_stays_with_it_after_a_switch(self):
        add_episode("ep_1")
        seen = {}

        @tablos.keeps_its_tablo
        async def long_job(started, go_on):
            started.set()
            await go_on.wait()
            seen["device"] = tablo_manager.device.name
            seen["episodes"] = episode_ids()

        async def run():
            started, go_on = asyncio.Event(), asyncio.Event()
            job = asyncio.create_task(long_job(started, go_on))
            await started.wait()
            self.switch_to(BEDROOM)  # meanwhile, someone switches
            go_on.set()
            await job

        asyncio.run(run())
        self.assertEqual(seen, {"device": "Living room", "episodes": ["ep_1"]})
        self.assertEqual(tablo_manager.device.name, "Bedroom")  # the one in use for anything new


class SwitchRoute(TablosTest):
    def test_any_device_with_the_pin_can_switch_and_whats_playing_stops(self):
        from app.transcode import transcode_manager
        client = TestClient(app, base_url="http://127.0.0.1:7070", client=("127.0.0.1", 50000))
        with mock.patch("app.routes.auth.background.start", side_effect=lambda coro: coro.close()) as started, \
                mock.patch.object(transcode_manager, "sessions", {"s1": object()}), \
                mock.patch.object(transcode_manager, "stop_session") as stop:
            r = client.post("/api/auth/select/SID_BEDROOM", headers=HDR)
            self.assertEqual(r.status_code, 200, r.text)
            stop.assert_called_once_with("s1", force=True)
            started.assert_called_once()  # the new Tablo's sync
        self.assertEqual(tablos.active(), "SID_BEDROOM")
        self.assertEqual(client.get("/api/library/status", headers=HDR).json()["tablo"], "SID_BEDROOM")
        self.assertEqual(client.post("/api/auth/select/SID_NOPE", headers=HDR).status_code, 404)


if __name__ == "__main__":
    unittest.main()
