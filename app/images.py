"""Smaller copies of the Tablo's pictures for cards and thumbnails. The Tablo's covers are 1920x1080
(190 KB on average) and pages show them a few hundred pixels wide: Home downloaded 7.6 MB and the
Guide 8.8 MB, slow over Wi-Fi and Tailscale and a lot for a Fire Stick to decode. A 640-wide copy
(sharp on a high-DPI screen too) is about a quarter of the size; it's made once and kept beside the
full picture in the image cache."""

import io
import os
import uuid
from pathlib import Path
from typing import Optional

# The only widths made (a fixed list, so a page can't fill the disk asking for every width)
WIDTHS = (640,)


def thumb_path(full: Path, width: int) -> Path:
    return full.with_name(f"{full.stem}_w{width}.jpg")


def make_thumbnail(data: bytes, width: int) -> Optional[bytes]:
    """The picture at most width wide, as a JPEG (one already that small as it is); None when it can't
    be read (the full one is used)."""
    from PIL import Image
    try:
        im = Image.open(io.BytesIO(data))
        if im.width <= width:
            return data
        im.draft("RGB", (width, 1))  # (a JPEG decodes at a fraction of its size: much faster)
        im = im.convert("RGB")
        im.thumbnail((width, 10 * width), Image.LANCZOS)
        out = io.BytesIO()
        im.save(out, "JPEG", quality=82, optimize=True, progressive=True)
        return out.getvalue()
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
