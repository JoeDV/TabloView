"""tabloview.local: with network access on, other devices can open http://tabloview.local:7070
instead of the PC's number address (which a router can change). TabloView answers for the name on
the home network itself (mDNS, as printers and the PC's own name do), from the PC's address there.

Only when other devices can really reach it: checked by connecting to that address, so a copy
listening on this PC only (or a developer's) doesn't announce a name nothing answers at. If another
device already answers to tabloview.local (TabloView on a second PC), this one leaves it alone and
Settings shows only its number address.

Windows builds use zeroconf's pure-Python version (packaging/build.ps1): Smart App Control blocked
its compiled modules on a test PC ("An Application Control policy has blocked this file")."""

import socket
import sys
import threading
from typing import Callable, Optional

NAME = "tabloview.local"
WAIT_FOR_SERVER = 3      # seconds after startup before checking it can be reached
RECHECK = 60             # seconds between checks that the PC's address hasn't changed

_state = {"zc": None, "info": None, "ip": None, "name": None}
_stop = threading.Event()
_thread: Optional[threading.Thread] = None


def name() -> Optional[str]:
    """"tabloview.local" while it's being answered for, else None."""
    return _state["name"]


def port_from_args(argv=None, default: int = 7070) -> int:
    """The port from uvicorn's command line (the Mac and Linux start scripts, Docker), else default."""
    argv = sys.argv if argv is None else argv
    for i, a in enumerate(argv):
        if a == "--port" and i + 1 < len(argv) and argv[i + 1].isdigit():
            return int(argv[i + 1])
        if a.startswith("--port=") and a[7:].isdigit():
            return int(a[7:])
    return default


def reachable(ip: str, port: int) -> bool:
    """TabloView answers at the PC's home-network address (not only at 127.0.0.1)."""
    try:
        with socket.create_connection((ip, port), timeout=2):
            return True
    except OSError:
        return False


def taken_by_another(zc, own: set) -> bool:
    """Something else on the network already answers to tabloview.local."""
    from zeroconf import AddressResolverIPv4
    r = AddressResolverIPv4(NAME + ".")
    if not r.request(zc, 2000):
        return False
    return bool(set(r.parsed_addresses()) - own)


def _service(ip: str, port: int):
    from zeroconf import ServiceInfo
    pc = socket.gethostname()
    return ServiceInfo("_http._tcp.local.", f"TabloView on {pc}._http._tcp.local.",
                       addresses=[socket.inet_aton(ip)], port=port, server=NAME + ".",
                       properties={"path": "/"})


def announce(ip: str, port: int, own_addresses: Callable[[], set]) -> bool:
    """Start answering for tabloview.local from this address. False when it can't or mustn't."""
    try:
        from zeroconf import IPVersion, Zeroconf
        zc = Zeroconf(interfaces=[ip], ip_version=IPVersion.V4Only)
    except Exception as e:
        print(f"[Network] Couldn't answer for {NAME}: {e}")
        return False
    try:
        if taken_by_another(zc, set(own_addresses()) | {ip}):
            print(f"[Network] Another device on the network is already {NAME}: open this one at http://{ip}:{port}")
            zc.close()
            return False
        info = _service(ip, port)
        zc.register_service(info, allow_name_change=True)
    except Exception as e:
        print(f"[Network] Couldn't answer for {NAME}: {e}")
        zc.close()
        return False
    _state.update(zc=zc, info=info, ip=ip, name=NAME)
    print(f"[Network] Other devices can open TabloView at http://{NAME}:{port}")
    return True


def run(port: int, lan_ip: Callable[[], Optional[str]], own_addresses: Callable[[], set],
        wait: float = WAIT_FOR_SERVER) -> None:
    """Answer for tabloview.local until stop(), following the PC to a new address from the router
    (a new Zeroconf each time: it listens on the old address's network connection)."""
    if _stop.wait(wait):
        return
    while not _stop.is_set():
        ip = lan_ip()
        if not ip or not reachable(ip, port) or not announce(ip, port, own_addresses):
            return
        while not _stop.wait(RECHECK):
            now = lan_ip()
            if now and now != ip:
                print(f"[Network] This PC's address changed to {now}: {NAME} follows it")
                break
        _close()


def start(port: int, lan_ip: Callable[[], Optional[str]], own_addresses: Callable[[], set]) -> None:
    global _thread
    _stop.clear()
    _thread = threading.Thread(target=run, args=(port, lan_ip, own_addresses), name="mdns", daemon=True)
    _thread.start()


def _close() -> None:
    zc, info = _state["zc"], _state["info"]
    _state.update(zc=None, info=None, ip=None, name=None)
    if zc:
        try:
            if info:
                zc.unregister_service(info)  # tells the network the name is gone
        except Exception:
            pass
        zc.close()


def stop() -> None:
    _stop.set()
    _close()
