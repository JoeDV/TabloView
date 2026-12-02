try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from app import config


class CarryOverTests(unittest.TestCase):
    """An installed copy's first start on a PC where the Store copy was used brings over its sign-in,
    settings (the TMDB and Claude keys too) and library, since the two can't share a folder."""

    def setUp(self):
        root = Path(tempfile.mkdtemp(prefix="carry dir-"))  # a space, as in some user names
        self.addCleanup(shutil.rmtree, root, True)
        self.local = root / "Local"
        self.store = self.local / "Packages" / config.STORE_FAMILY / "LocalCache" / "Local" / "TabloView" / "data"
        self.store.mkdir(parents=True)
        self.mine = root / "mine"
        self.mine.mkdir()
        (self.store / "settings.json").write_text(json.dumps({"tmdb_key": "k1", "claude_api_key": "k2"}), encoding="utf-8")
        (self.store / "config.json").write_text('{"email": "x"}', encoding="utf-8")
        db = sqlite3.connect(self.store / "tablo_cache.db")
        db.execute("CREATE TABLE commercials (episode_id TEXT)")
        db.execute("INSERT INTO commercials VALUES ('ep1')")
        db.commit()
        db.close()

    def carry(self):
        return config.carry_over_from_store(self.mine, self.local)

    def test_first_start_brings_it_all(self):
        self.assertTrue(self.carry())
        s = json.loads((self.mine / "settings.json").read_text(encoding="utf-8"))
        self.assertEqual((s["tmdb_key"], s["claude_api_key"]), ("k1", "k2"))
        self.assertTrue((self.mine / "config.json").exists())
        db = sqlite3.connect(self.mine / "tablo_cache.db")
        self.addCleanup(db.close)
        self.assertEqual(db.execute("SELECT episode_id FROM commercials").fetchall(), [("ep1",)])

    def test_the_store_copys_files_are_let_go(self):
        self.carry()
        (self.store / "tablo_cache.db").unlink()  # refused on Windows while still open

    def test_never_over_its_own(self):
        (self.mine / "settings.json").write_text('{"tmdb_key": "mine"}', encoding="utf-8")
        self.assertFalse(self.carry())
        self.assertIn("mine", (self.mine / "settings.json").read_text(encoding="utf-8"))
        self.assertFalse((self.mine / "config.json").exists())

    def test_no_store_copy(self):
        shutil.rmtree(self.store)
        self.assertFalse(self.carry())
        self.assertEqual(list(self.mine.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
