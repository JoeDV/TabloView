"""JSON answers for the big payloads (the Live TV guide is ~1.3 MB). FastAPI runs whatever a route
returns through jsonable_encoder, which walks every value in Python: 175 ms for the guide, on the
server's one event loop, so every other request (other pages' calls, video segments) waited behind it.
These payloads are plain dicts, lists, strings and numbers already, so they're encoded straight to
JSON, on a worker thread; anything json can't encode (a datetime, say) still goes through
jsonable_encoder."""

import asyncio
import json

from fastapi.encoders import jsonable_encoder
from fastapi.responses import Response


def _encode(content) -> bytes:
    return json.dumps(content, ensure_ascii=False, allow_nan=False, separators=(",", ":"),
                      default=jsonable_encoder).encode("utf-8")


async def json_response(content, status_code: int = 200) -> Response:
    body = await asyncio.to_thread(_encode, content)
    return Response(body, status_code=status_code, media_type="application/json")
