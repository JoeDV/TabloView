"""tabloview.local (app/mdns.py): announced only when other devices can reach TabloView, never over
another device that already has the name, and followed to a new address."""
try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import socket
import unittest
from unittest import mock

from app import mdns


class FakeZeroconf:
    def __init__(self, *a, **k):
        self.registered, self.closed = [], False

    def register_service(self, info, allow_name_change=False):
        self.registered.append(info)

    def unregister_service(self, info):
        self.registered.remove(info)

    def close(self):
        self.closed = True


def waits(*answers, seen=None):
    """Stands in for _stop.wait: these answers in turn; True also really stops (as stop() would).
    seen: a list given what's announced at each wait."""
    answers = iter(answers)

    def wait(timeout=None):
        if seen is not None:
            seen.append((mdns.name(), mdns._state["ip"]))
        a = next(answers)
        if a:
            mdns._stop.set()
        return a
    return wait


class MdnsTests(unittest.TestCase):
    def setUp(self):
        mdns._stop.clear()
        self.addCleanup(mdns.stop)

    def test_port_from_uvicorns_command_line(self):
        self.assertEqual(mdns.port_from_args(["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "7071"]), 7071)
        self.assertEqual(mdns.port_from_args(["uvicorn", "--port=8080"]), 8080)
        self.assertEqual(mdns.port_from_args(["tabloview.py"], default=7070), 7070)

    def test_reachable_only_where_something_listens(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            s.listen()
            port = s.getsockname()[1]
            self.assertTrue(mdns.reachable("127.0.0.1", port))
        self.assertFalse(mdns.reachable("127.0.0.1", port))

    def run_once(self, reachable=True, taken=False):
        zc = FakeZeroconf()
        with mock.patch.object(mdns, "reachable", return_value=reachable), \
                mock.patch.object(mdns, "taken_by_another", return_value=taken), \
                mock.patch("zeroconf.Zeroconf", return_value=zc), \
                mock.patch.object(mdns._stop, "wait", side_effect=waits(False, True)):
            mdns.run(7070, lambda: "192.168.1.50", lambda: {"192.168.1.50"}, wait=0)
        return zc

    def test_announces_the_name_from_the_pcs_address(self):
        zc, seen = FakeZeroconf(), []
        with mock.patch.object(mdns, "reachable", return_value=True), \
                mock.patch.object(mdns, "taken_by_another", return_value=False), \
                mock.patch("zeroconf.Zeroconf", return_value=zc), \
                mock.patch.object(mdns._stop, "wait", side_effect=waits(False, True, seen=seen)):
            registered = []
            zc.register_service = lambda info, allow_name_change=False: (registered.append(info), zc.registered.append(info))
            mdns.run(7070, lambda: "192.168.1.50", lambda: set(), wait=0)
        info = registered[0]
        self.assertEqual(info.server, "tabloview.local.")
        self.assertEqual(info.port, 7070)
        self.assertEqual(info.parsed_addresses(), ["192.168.1.50"])
        self.assertEqual(seen[1], ("tabloview.local", "192.168.1.50"))  # while running
        self.assertIsNone(mdns.name())       # stopped
        self.assertEqual(zc.registered, [])  # goodbye sent
        self.assertTrue(zc.closed)

    def test_not_when_other_devices_cant_reach_it(self):
        zc = self.run_once(reachable=False)
        self.assertEqual(zc.registered, [])
        self.assertIsNone(mdns.name())

    def test_leaves_the_name_to_another_device_that_has_it(self):
        zc = self.run_once(taken=True)
        self.assertEqual(zc.registered, [])
        self.assertTrue(zc.closed)
        self.assertIsNone(mdns.name())

    def test_follows_a_new_address(self):
        made = []

        def new_zc(*a, **k):
            made.append(FakeZeroconf())
            return made[-1]
        seen = []
        addresses = iter(["192.168.1.50", "192.168.1.50", "192.168.1.77", "192.168.1.77"])
        with mock.patch.object(mdns, "reachable", return_value=True), \
                mock.patch.object(mdns, "taken_by_another", return_value=False), \
                mock.patch("zeroconf.Zeroconf", side_effect=new_zc), \
                mock.patch.object(mdns._stop, "wait", side_effect=waits(False, False, False, True, seen=seen)):
            mdns.run(7070, lambda: next(addresses), lambda: set(), wait=0)
        self.assertEqual(len(made), 2)
        self.assertTrue(made[0].closed)
        self.assertEqual(seen[1:], [("tabloview.local", "192.168.1.50"), ("tabloview.local", "192.168.1.50"),
                                    ("tabloview.local", "192.168.1.77")])


if __name__ == "__main__":
    unittest.main()
