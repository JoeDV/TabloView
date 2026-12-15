"""Smaller copies of the Tablo's pictures for cards and thumbnails. The Tablo's covers are 1920x1080
(190 KB on average) and pages show them a few hundred pixels wide: Home downloaded 7.6 MB and the
Guide 8.8 MB, slow over Wi-Fi and Tailscale and a lot for a Fire Stick to decode. A 640-wide copy
(sharp on a high-DPI screen too) is about a quarter of the size; it's made once and kept beside the
full picture in the image cache.

The guide's pictures come from Tablo's picture server (lighthousetv-cdn.ewscloud.com) at 1280x720,
600-900 KB each (even asked for 640 wide it sends 200 KB): the Guide page was 13 MB. TabloView
fetches them itself (fetch_art), keeps a 640-wide copy of each (about 40 KB) for every device, and
clears out the ones not used for ART_DAYS."""

import asyncio
import hashlib
import io
import os
import re
import time
import uuid
from pathlib import Path
from typing import Optional
from urllib.parse import parse_qs, urlsplit

import httpx

# The only widths made (a fixed list, so a page can't fill the disk asking for every width)
WIDTHS = (640,)


def thumb_path(full: Path, width: int) -> Path:
    return full.with_name(f"{full.stem}_w{width}.jpg")


def make_thumbnail(data: bytes, width: int, recompress: bool = False) -> Optional[bytes]:
    """The picture at most width wide, as a JPEG (one already that small as it is, unless recompress);
    None when it can't be read (the full one is used)."""
    from PIL import Image
    try:
        im = Image.open(io.BytesIO(data))
        if im.width <= width and not recompress:
            return data
        im.draft("RGB", (width, 1))  # (a JPEG decodes at a fraction of its size: much faster)
        im = im.convert("RGB")
        im.thumbnail((width, 10 * width), Image.LANCZOS)
        out = io.BytesIO()
        im.save(out, "JPEG", quality=82, optimize=True, progressive=True)
        return out.getvalue() if not recompress or out.tell() < len(data) else data
    except Exception as e:
        print(f"[ImageProxy] Couldn't make a smaller copy of a picture: {e}")
        return None


def write_atomic(path: Path, data: bytes) -> None:
    """Written beside it and renamed into place: another request for the same picture could otherwise
    read it half-written, and the browser would keep the cut-off picture for a week."""
    tmp = path.with_name(f"{path.stem}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    except Exception:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


# --- The guide's pictures, from Tablo's picture server ---------------------------------------------

ART_HOST = "lighthousetv-cdn.ewscloud.com"
# Where it sends some pictures on to (Gracenote's own picture server): followed only to these
ART_REDIRECT_HOSTS = {ART_HOST, "nuvy.tmsimg.com"}
ART_DAYS = 14
ART_PREFIX = "art_"
# Gracenote pictures (/assets/p123_b_h8_ac.jpg): the server makes any width asked for. Others (its
# pre-made lh-resized-1280x720 ones) answer 404 to a size
_RESIZABLE = re.compile(r"^/(?:\d+/)?assets/p\d+_[^/]+\.jpg$")
_client: Optional[httpx.AsyncClient] = None
_slots = asyncio.Semaphore(6)  # a Guide page asks for 60 at once: a few at a time to the server
_last_prune = 0.0


def art_source(url: str) -> Optional[str]:
    """The address to fetch for a guide picture; None for anything not on Tablo's picture server
    (TabloView fetches nothing else for a page)."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    if parts.scheme != "https" or parts.hostname != ART_HOST or parts.port not in (None, 443) or parts.username:
        return None
    # One with no size can be a 3 MB poster: asked for 640 wide. Others are fetched at the size given
    # (1280x720, the one Tablo's apps use, comes in 0.2 s; a size it hasn't made yet took 0.6-3 s)
    # and made smaller here
    if _RESIZABLE.match(parts.path) and not parse_qs(parts.query).get("w"):
        return f"https://{ART_HOST}{parts.path}?w=640&h=360&resized=true"
    return url


def art_path(cache_dir: Path, source: str) -> Path:
    return cache_dir / f"{ART_PREFIX}{hashlib.sha1(source.encode()).hexdigest()}.jpg"


async def fetch_art(source: str) -> Optional[bytes]:
    """The picture from Tablo's picture server, following redirects only to its own servers."""
    global _client
    if _client is None:
        _client = httpx.AsyncClient(timeout=httpx.Timeout(15, connect=8), follow_redirects=False,
                                    headers={"User-Agent": "TabloView"})
    url = source
    async with _slots:
        for _ in range(4):
            resp = await _client.get(url)
            if resp.is_redirect:
                url = str(resp.next_request.url) if resp.next_request else ""
                if urlsplit(url).scheme != "https" or urlsplit(url).hostname not in ART_REDIRECT_HOSTS:
                    return None
                continue
            return resp.content if resp.status_code == 200 and resp.content else None
    return None


def prune_art(cache_dir: Path, days: int = ART_DAYS) -> int:
    """Remove guide pictures not used for days (each use renews its date). Returns how many."""
    cutoff, removed = time.time() - days * 86400, 0
    for p in cache_dir.glob(f"{ART_PREFIX}*.jpg"):
        try:
            if p.stat().st_mtime < cutoff:
                p.unlink()
                removed += 1
        except OSError:
            pass
    return removed


def prune_art_daily(cache_dir: Path) -> None:
    """prune_art at most once a day (called as pictures are asked for)."""
    global _last_prune
    if time.time() - _last_prune > 86400:
        _last_prune = time.time()
        n = prune_art(cache_dir)
        if n:
            print(f"[ImageProxy] Removed {n} guide pictures not used for {ART_DAYS} days")
