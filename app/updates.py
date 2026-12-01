"""Reports whether a newer TabloView is available: from the published version.json for installer copies,
and from the Microsoft Store itself for Store copies (the Store installs the update; this only tells
the user it's there)."""

import os
import re
import time
from typing import Any, Dict, Optional
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

import httpx

from .config import APP_VERSION, UPDATE_INFO_URL, IS_STORE, STORE_LINK, RELEASE_DOWNLOAD_URL

# The only places an update can come from: TabloView's GitHub releases. version.json is a gist, and its
# link goes straight on the "Update available" button, so a changed gist (a GitHub account taken over)
# could otherwise send every copy to any download, or to a javascript: link.
TRUSTED_DOWNLOADS = "https://github.com/JoeDV/TabloView/"


def trusted_download(url) -> str:
    """The download link from version.json if it's one of TabloView's GitHub releases, else the releases page."""
    url = str(url or "").strip()
    return url if url.startswith(TRUSTED_DOWNLOADS) and not any(c in url for c in "\"'<> ") else RELEASE_DOWNLOAD_URL

def in_docker() -> bool:
    """Running in TabloView's Docker container. It's built from the source folder, so updating is git
    pull and a rebuild; there's no image to pull (a forum user pulled one and stayed on 1.4.4)."""
    return os.path.exists("/.dockerenv") or os.getenv("TABLOVIEW_DOCKER") == "1"


CHECK_EVERY_SECONDS = 6 * 3600
WAITING_CHECK_SECONDS = 30 * 60
_cache: Dict[str, Any] = {"checked": 0.0, "result": None}


def _version_tuple(v: str):
    return tuple(int(x) for x in re.findall(r"\d+", v or "0")[:4]) or (0,)


def update_url() -> str:
    return direct_download_url((os.getenv("TABLOVIEW_UPDATE_URL") or UPDATE_INFO_URL or "").strip())


def direct_download_url(url: str) -> str:
    """OneDrive / SharePoint 'anyone with the link' share links open a preview page; adding
    download=1 makes them return the file itself."""
    if not url:
        return url
    parts = urlsplit(url)
    host = parts.netloc.lower()
    if any(h in host for h in ("1drv.ms", "onedrive.live.com", "sharepoint.com")):
        query = dict(parse_qsl(parts.query, keep_blank_values=True))
        query["download"] = "1"
        return urlunsplit(parts._replace(query=urlencode(query)))
    return url


async def store_update_version() -> Optional[str]:
    """The newer version of this app the Microsoft Store has for this PC, or None."""
    from winrt.windows.services.store import StoreContext
    # The answer is a Windows list, which needs its own package (missing from 1.2.2 and earlier, so
    # "Check now" failed with "No module named 'winrt.windows.foundation.collections'")
    import winrt.windows.foundation.collections  # noqa: F401
    found = await StoreContext.get_default().get_app_and_optional_store_package_updates_async()
    for update in found:
        v = update.package.id.version
        return f"{v.major}.{v.minor}.{v.build}"
    return None


async def published_version() -> Optional[str]:
    """The newest version released on GitHub (the update notice), or None if it can't be read."""
    url = update_url()
    if not url:
        return None
    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=True) as client:
            resp = await client.get(url, headers={"Cache-Control": "no-cache"})
        resp.raise_for_status()
        return str(resp.json().get("version") or "").strip() or None
    except Exception as e:
        print(f"[Updates] Couldn't read the update notice: {e}")
        return None


async def check_for_update(force: bool = False) -> Dict[str, Any]:
    """Return {'current', 'latest', 'update_available', 'download_url', 'notes', 'error', 'store'}, and
    for a Store copy 'published': a newer version released that the Store doesn't offer yet.
    Results are cached for CHECK_EVERY_SECONDS; failures never raise."""
    # Store copies ask the Store; everyone else reads version.json, whose download link is the GitHub
    # release (the Windows installer and the Mac and Linux downloads)
    url = "" if IS_STORE else update_url()
    base: Dict[str, Any] = {"current": APP_VERSION, "latest": None, "update_available": False,
                            "download_url": STORE_LINK if IS_STORE else None, "notes": None, "error": None,
                            "enabled": bool(url) or IS_STORE, "store": IS_STORE, "docker": in_docker()}
    if not base["enabled"]:
        return base
    # Waiting for the Store to offer a released version: ask again sooner, as approval can come any
    # time (a user saw "will offer it once Microsoft has approved it" with 1.3.8 already in the Store)
    every = WAITING_CHECK_SECONDS if _cache["result"] and _cache["result"].get("published") else CHECK_EVERY_SECONDS
    if not force and _cache["result"] and time.time() - _cache["checked"] < every:
        return _cache["result"]

    result = dict(base)
    if IS_STORE:
        try:
            latest = await store_update_version()
            result.update(latest=latest, update_available=bool(latest) and _version_tuple(latest) > _version_tuple(APP_VERSION))
        except Exception as e:
            # Windows' own error text ("WinNT ...") means nothing to people: say what to do instead
            result["error"] = ("The Microsoft Store didn't answer TabloView just now. To check for updates, "
                               "open the Store, go to Library, and click Get updates.")
            print(f"[Updates] Couldn't ask the Microsoft Store for updates: {e!r}")
        if not result["update_available"]:
            # Released, but the Store doesn't offer it yet (it does once Microsoft has approved it, a
            # day or two): say so, rather than "You're on the latest version" (the user, 2026-11-16,
            # just after releasing 1.3.6)
            published = await published_version()
            if published and _version_tuple(published) > _version_tuple(APP_VERSION):
                result["published"] = published
        _cache.update(checked=time.time(), result=result)
        return result

    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=True) as client:
            resp = await client.get(url, headers={"Cache-Control": "no-cache"})
        resp.raise_for_status()
        info = resp.json()
        latest: Optional[str] = str(info.get("version") or "").strip() or None
        result.update({
            "latest": latest,
            "download_url": trusted_download(info.get("download_url")),
            "notes": info.get("notes"),
            "update_available": bool(latest) and _version_tuple(latest) > _version_tuple(APP_VERSION),
        })
    except Exception as e:
        result["error"] = f"Couldn't check for updates: {e}"
        print(f"[Updates] {result['error']}")

    _cache.update(checked=time.time(), result=result)
    return result
