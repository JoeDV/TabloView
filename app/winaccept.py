"""Keep TabloView answering on Windows when a connection drops before it's accepted.

Python's Windows event loop (asyncio's proactor) closes the listening socket when accepting one
connection fails, so a single client that drops at the wrong moment (Windows error 64, "the specified
network name is no longer available") left TabloView running but unreachable until it was restarted.
Seen 2026-12-12 in the browser tests, twice; a TV or phone dropping off Wi-Fi can do the same.

install() wraps the proactor's accept so that such a failure skips that one connection and goes on
waiting for the next. Any other error is passed on as before.
"""

import sys

# ERROR_NETNAME_DELETED, ERROR_CONNECTION_ABORTED, WSAECONNRESET, WSAECONNABORTED
DROPPED = {64, 1236, 10054, 10053}


def dropped(exc: BaseException) -> bool:
    """A client that went away before its connection was accepted (not a problem with the server)."""
    return (isinstance(exc, (ConnectionResetError, ConnectionAbortedError))
            or (isinstance(exc, OSError) and getattr(exc, "winerror", None) in DROPPED))


def retrying(accept):
    """accept(proactor, listener) -> future, wrapped to try again when the client had dropped."""
    def wrapped(self, listener):
        outer = self._loop.create_future()
        current = [None]

        def attempt():
            inner = accept(self, listener)
            current[0] = inner

            def done(f):
                if outer.done():
                    return
                if f.cancelled():
                    outer.cancel()
                    return
                exc = f.exception()
                if exc is None:
                    outer.set_result(f.result())
                elif dropped(exc):
                    try:
                        attempt()
                    except BaseException as e:  # the listener was closed meanwhile: as the original would
                        outer.set_exception(e)
                else:
                    outer.set_exception(exc)
            inner.add_done_callback(done)

        def cancelled(o):
            # Server closing: cancel the accept that's waiting, which closes its socket
            if o.cancelled() and current[0] is not None and not current[0].done():
                current[0].cancel()

        outer.add_done_callback(cancelled)
        attempt()
        return outer
    wrapped._tabloview = True
    return wrapped


def install() -> None:
    if sys.platform != "win32":
        return
    from asyncio import windows_events
    accept = windows_events.IocpProactor.accept
    if not getattr(accept, "_tabloview", False):
        windows_events.IocpProactor.accept = retrying(accept)
