"""Show catalog and episode listing routes."""

import json
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from typing import Optional, List

from ..database import (
    get_shows,
    get_show_by_id,
    get_episodes_by_show,
    recalculate_show_stats,
    set_episode_progress,
    get_commercials,
    show_keep,
    set_show_keep,
)
from ..tablo_client import tablo_manager
from .. import autoexport, cleanup, commercials, plex, profiles
from ..settings import load_settings
from ..sync_service import slugify_show_title

router = APIRouter(prefix="/api/shows", tags=["shows"])


class KeepRequest(BaseModel):
    count: Optional[int] = Field(default=None, ge=1, le=50)  # None = keep everything


class CommercialsRequest(BaseModel):
    on: bool


class AutoExportRequest(BaseModel):
    on: bool
    existing: bool = False  # also the recordings already there (otherwise only new ones)


class CleanupRequest(BaseModel):
    days: Optional[int] = Field(default=None, ge=1, le=365)  # None = off


def _with_rules(show: Optional[dict]) -> Optional[dict]:
    """Add the show's keep rule (on the Tablo) and cleanup rule (in TabloView); this profile's counts."""
    if show:
        show = {**profiles.show(dict(show)), "keep": show_keep(show), "cleanup_days": cleanup.rules().get(show["id"]),
                "find_commercials": show["id"] in commercials.enabled_shows(),
                "auto_export": show["id"] in autoexport.enabled_shows(),
                "plex": bool(load_settings().get("plex_server")),
                "plex_archive": show["id"] in plex.archived_shows()}
    return show


@router.get("")
async def list_shows(
    category: Optional[str] = Query(None, description="All, series, movies, sports"),
    search: Optional[str] = Query(None, description="Filter show titles as user types"),
    sort: str = Query("recent", description="recent, alphabetical, episodes")
):
    shows = profiles.shows(get_shows(category=category, search=search, sort_by=sort))
    return {
        "count": len(shows),
        "shows": shows
    }


@router.get("/episodes")
async def get_show_episodes_query(show_id: str = Query(...)):
    """Fetch all episodes for a show by query param (handles paths with slashes)."""
    show = get_show_by_id(show_id)
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    episodes = _with_commercials(profiles.episodes(get_episodes_by_show(show_id)))
    return {
        "show": _with_rules(show),
        "show_id": show_id,
        "show_title": show["title"],
        "count": len(episodes),
        "episodes": episodes,
        # Recorded already and not exported: what turning on automatic export would ask about
        "auto_export_existing": autoexport.already_recorded(show_id),
    }


@router.post("/delete_watched")
async def delete_watched_query(show_id: str = Query(...), everyone: bool = False):
    """Delete this show's watched recordings (this profile's watched ones, as delete_single_episode
    does), except ones protected on the Tablo."""
    episodes = profiles.episodes(get_episodes_by_show(show_id))
    watched = [ep for ep in episodes if ep.get("status") == "Watched" and not ep.get("protected")]
    kept = sum(1 for ep in episodes if ep.get("status") == "Watched" and ep.get("protected"))
    result = await profiles.delete(watched, everyone)
    recalculate_show_stats(show_id)
    gone = [ep["id"] for ep in watched if ep["id"] in set(result["deleted_ids"]) | set(result["hidden_ids"])]
    return {
        "deleted_count": len(gone),
        "deleted_ids": gone,
        "hidden_ids": result["hidden_ids"],
        "waiting_on": result["waiting_on"],
        "kept_protected": kept,
        "errors": result["errors"],
        "show": profiles.show(get_show_by_id(show_id))
    }


@router.post("/mark_watched")
async def mark_show_watched(show_id: str = Query(...), watched: bool = Query(True)):
    """Mark every episode of a show watched (or unwatched): on the Tablo, or this profile's own."""
    prof = profiles.active()
    if prof and not prof["main"]:
        changed = []
        for ep in profiles.episodes(get_episodes_by_show(show_id), prof):
            if (ep.get("status") == "Watched") != watched:
                profiles.set_watched(prof["id"], ep["id"], watched)
                changed.append(ep["id"])
        return {"changed_ids": changed, "errors": [], "show": profiles.show(get_show_by_id(show_id), prof)}
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device is not connected")
    body = json.dumps({"watched": True} if watched else {"watched": False, "position": 0})
    changed, errors = [], []
    for ep in profiles.episodes(get_episodes_by_show(show_id)):
        if (ep.get("status") == "Watched") == watched:
            continue
        try:
            resp = await tablo_manager.request_recording("PATCH", ep["path"], body)
            if resp.status_code not in (200, 204):
                raise RuntimeError(f"Tablo error {resp.status_code}")
            if not watched:
                set_episode_progress(ep["id"], position=0)
            set_episode_progress(ep["id"], watched=watched)
            changed.append(ep["id"])
        except Exception as e:
            errors.append(f"{ep.get('title')}: {e}")
    return {"changed_ids": changed, "errors": errors, "show": profiles.show(get_show_by_id(show_id))}


@router.post("/keep")
async def set_keep(req: KeepRequest, show_id: str = Query(...)):
    """Set the Tablo's keep rule for a recorded series: keep only the newest N recordings, or all.
    The Tablo itself then deletes older ones, even while TabloView isn't running."""
    if not tablo_manager.is_authenticated:
        raise HTTPException(status_code=400, detail="Tablo device is not connected")
    show = get_show_by_id(show_id)
    if not show or not (show.get("path") or "").startswith("/recordings/series/"):
        raise HTTPException(status_code=404, detail="Show not found")
    keep = {"rule": "count", "count": req.count} if req.count else {"rule": "none", "count": None}
    resp = await tablo_manager.request_local("PATCH", show["path"], json.dumps({"keep": keep}))
    if resp.status_code not in (200, 204):
        raise HTTPException(status_code=502, detail=f"Tablo error {resp.status_code}: {resp.text[:120]}")
    try:
        echoed = resp.json().get("keep")
    except ValueError:
        echoed = None
    if echoed is not None and echoed.get("rule") != keep["rule"]:
        raise HTTPException(status_code=502, detail="The Tablo didn't accept the change")
    set_show_keep(show_id, echoed or keep)
    return {"success": True, "show": _with_rules(get_show_by_id(show_id))}


def _with_commercials(episodes: List[dict]) -> List[dict]:
    """Add each recording's commercial-finding status: done (with breaks), unreliable, failed,
    analyzing, or None (not looked at)."""
    from .. import dropouts
    found = get_commercials([e["id"] for e in episodes])
    current = commercials.status["current"]
    queued = set(commercials.queued_episodes())
    redo = set(commercials.redo_episodes())
    claude_key = bool(load_settings().get("claude_api_key"))
    drops = dropouts.get_many([e["id"] for e in episodes])
    return [{**e, "commercials": ("analyzing" if e["id"] == current else "queued" if e["id"] in redo
                                  else found[e["id"]]["status"] if e["id"] in found else "queued" if e["id"] in queued else None),
             "commercial_breaks": len(found[e["id"]]["breaks"]) if e["id"] in found else 0,
             "commercials_by_claude": bool(found.get(e["id"], {}).get("by_claude")),
             "commercials_found_at": found.get(e["id"], {}).get("analyzed_at"),
             # Why it couldn't be done (it's tried again on its own, 3 tries in all)
             "commercials_error": found[e["id"]]["error"] if found.get(e["id"], {}).get("status") == "failed" else None,
             # Claude couldn't be asked (it's tried again): these breaks are TabloView's own
             "claude_failed": claude_key and bool(found.get(e["id"], {}).get("claude_failed")),
             # Done before: the menu offers to do it again (with Claude when there's a key)
             "commercials_can_redo": e["id"] in found and found[e["id"]]["status"] in ("done", "unreliable"),
             "claude_key": claude_key,
             # Signal dropouts found (recordings the Tablo flagged as not clean; app/dropouts.py)
             "dropouts": (drops.get(e["id"]) or {}).get("spans", []),
             "finding_dropouts": dropouts.status["current"] == e["id"]} for e in episodes]


def _commercials_show_id(show_id: Optional[str], title: Optional[str]) -> str:
    """A show in the library by id, or a series by its title (from the guide): its recordings will get
    the id the sync gives them, so it can be turned on before anything has recorded."""
    if title and title.strip():
        return slugify_show_title(title.strip())
    if not show_id:
        raise HTTPException(status_code=400, detail="No show given")
    if not get_show_by_id(show_id):
        raise HTTPException(status_code=404, detail="Show not found")
    return show_id


@router.get("/commercials")
async def get_commercials_setting(show_id: Optional[str] = None, title: Optional[str] = None):
    return {"on": _commercials_show_id(show_id, title) in commercials.enabled_shows()}


@router.post("/commercials/redo")
async def redo_commercials(show_id: str):
    """Find the commercials again in this show's unwatched recordings that have them already: after a
    fix to the finder (updates don't redo anything by themselves), or to have Claude do them."""
    eps = _with_commercials(get_episodes_by_show(show_id))
    todo = [e["id"] for e in eps if e["commercials_can_redo"] and e.get("status") != "Watched"]
    if todo:
        commercials.queue_redo(*todo)
    commercials._summary_cache["at"] = 0.0
    return {"queued": len(todo)}


@router.post("/commercials")
async def set_commercials(req: CommercialsRequest, show_id: Optional[str] = None, title: Optional[str] = None):
    """Find commercial breaks in this show's recordings (in the background, on this PC)."""
    show_id = _commercials_show_id(show_id, title)
    commercials.set_show(show_id, req.on)
    show = get_show_by_id(show_id)
    return {"success": True, "show": _with_rules(show) if show else None,
            "waiting": len(commercials.pending()) if req.on else 0}


@router.post("/auto_export")
async def set_auto_export(req: AutoExportRequest, show_id: str = Query(...)):
    """Export this show's recordings to MP4 automatically, each once it has finished recording."""
    if not get_show_by_id(show_id):
        raise HTTPException(status_code=404, detail="Show not found")
    waiting = autoexport.set_show(show_id, req.on, req.existing)
    return {"success": True, "show": _with_rules(get_show_by_id(show_id)), "waiting": waiting}


@router.post("/cleanup")
async def set_cleanup(req: CleanupRequest, show_id: str = Query(...)):
    """TabloView's automatic cleanup for a show: delete watched recordings N days after watching."""
    if not get_show_by_id(show_id):
        raise HTTPException(status_code=404, detail="Show not found")
    cleanup.set_rule(show_id, req.days)
    return {"success": True, "show": _with_rules(get_show_by_id(show_id))}


@router.get("/{show_id:path}")
async def get_show(show_id: str):
    show = get_show_by_id(show_id)
    if not show:
        # Also try with leading slash if omitted
        if not show_id.startswith("/"):
            show = get_show_by_id("/" + show_id)
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    episodes = profiles.episodes(get_episodes_by_show(show["id"]))
    return {
        "show": _with_rules(show),
        "episodes": episodes
    }
