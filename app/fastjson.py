"""JSON answers for the big payloads (the Live TV guide is ~1.3 MB). FastAPI runs whatever a route
returns through jsonable_encoder, which walks every value in Python: 175 ms for the guide, on the
server's one event loop, so every other request (other pages' calls, video segments) waited behind it.
These payloads are plain dicts, lists, strings and numbers already, so they're encoded straight to
JSON, on a worker thread; anything json can't encode (a datetime, say) still goes through
jsonable_encoder. Compressed there too, when the browser takes gzip (55 ms for the guide, which
main.py's TextGZip would otherwise do on the event loop: it passes compressed answers through)."""

import asyncio
import gzip
import json
from typing import Optional

from fastapi.encoders import jsonable_encoder
from fastapi import Request
from fastapi.responses import Response


def _encode(content, compress: bool) -> bytes:
    body = json.dumps(content, ensure_ascii=False, allow_nan=False, separators=(",", ":"),
                      default=jsonable_encoder).encode("utf-8")
    return gzip.compress(body, compresslevel=6) if compress else body


async def json_response(content, request: Optional[Request] = None, status_code: int = 200) -> Response:
    compress = bool(request) and "gzip" in request.headers.get("accept-encoding", "").lower()
    body = await asyncio.to_thread(_encode, content, compress)
    headers = {"Content-Encoding": "gzip", "Vary": "Accept-Encoding"} if compress else None
    return Response(body, status_code=status_code, media_type="application/json", headers=headers)
