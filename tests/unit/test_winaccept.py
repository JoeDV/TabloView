try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import asyncio
import unittest

from app import winaccept


class FakeProactor:
    """Stands in for asyncio's IocpProactor: each accept hands out the next prepared outcome."""

    def __init__(self, loop, outcomes):
        self._loop = loop
        self.outcomes = list(outcomes)
        self.futures = []

    def accept(self, listener):
        f = self._loop.create_future()
        self.futures.append(f)
        outcome = self.outcomes.pop(0) if self.outcomes else None
        if isinstance(outcome, BaseException):
            f.set_exception(outcome)
        elif outcome is not None:
            f.set_result(outcome)
        return f  # None: still waiting


def netname_deleted():
    e = OSError(22, "The specified network name is no longer available")
    e.winerror = 64
    return e


class WinAcceptTests(unittest.TestCase):
    """A client dropping before Windows accepts it closed TabloView's listening socket (Python's
    proactor does that on any accept error), so TabloView kept running but stopped answering."""

    def setUp(self):
        self.loop = asyncio.new_event_loop()

    def tearDown(self):
        self.loop.close()

    def accept(self, proactor):
        wrapped = winaccept.retrying(FakeProactor.accept)
        return wrapped(proactor, "listener")

    def test_a_dropped_client_is_skipped(self):
        p = FakeProactor(self.loop, [netname_deleted(), ConnectionResetError(), ("conn", "addr")])
        f = self.accept(p)
        self.assertEqual(self.loop.run_until_complete(f), ("conn", "addr"))
        self.assertEqual(len(p.futures), 3)

    def test_other_errors_are_passed_on(self):
        p = FakeProactor(self.loop, [PermissionError("no")])
        with self.assertRaises(PermissionError):
            self.loop.run_until_complete(self.accept(p))

    def test_closing_the_server_cancels_the_waiting_accept(self):
        p = FakeProactor(self.loop, [netname_deleted(), None])
        f = self.accept(p)
        self.loop.run_until_complete(asyncio.sleep(0.01))  # the retry is waiting now
        f.cancel()
        self.loop.run_until_complete(asyncio.sleep(0.01))
        self.assertTrue(p.futures[-1].cancelled())

    def test_which_errors_count_as_dropped(self):
        self.assertTrue(winaccept.dropped(netname_deleted()))
        self.assertTrue(winaccept.dropped(ConnectionAbortedError()))
        self.assertFalse(winaccept.dropped(OSError("disk")))
        self.assertFalse(winaccept.dropped(ValueError()))


if __name__ == "__main__":
    unittest.main()
