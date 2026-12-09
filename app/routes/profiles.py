"""Household profiles (app/profiles.py): list, add, rename, remove; each one's deleted recordings."""

from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .. import profiles

router = APIRouter(prefix="/api/profiles", tags=["profiles"])


class AddRequest(BaseModel):
    name: str = Field(max_length=60)
    first_name: Optional[str] = Field(None, max_length=60)  # names the main one, the first time


class RenameRequest(BaseModel):
    name: str = Field(max_length=60)


class EpisodeRequest(BaseModel):
    episode_id: str


def _answer(items=None):
    items = profiles.all_profiles() if items is None else items
    return {"profiles": items, "max": profiles.MAX_PROFILES}


@router.get("")
async def list_profiles():
    return _answer()


@router.post("")
async def add_profile(req: AddRequest):
    try:
        return _answer(profiles.add(req.name, req.first_name))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/{profile_id}/rename")
async def rename_profile(profile_id: int, req: RenameRequest):
    try:
        return _answer(profiles.rename(profile_id, req.name))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/{profile_id}")
async def remove_profile(profile_id: int):
    try:
        return _answer(profiles.remove(profile_id))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/shows")
async def shows_of_profiles():
    """Who set each show to record (by show id) and this person's shows: My shows."""
    return profiles.shows_summary()


class MineRequest(BaseModel):
    show_id: str
    mine: bool = True


@router.post("/shows")
async def set_my_show(req: MineRequest):
    """Add a show someone else set to record to this person's shows (or take it off)."""
    prof = profiles.active()
    if not prof:
        raise HTTPException(status_code=400, detail="There are no profiles")
    profiles.set_mine(prof["id"], req.show_id, req.mine)
    return profiles.shows_summary()


@router.get("/hidden")
async def hidden_in_show(show_id: str):
    """This profile's deleted recordings of a show that the Tablo still has, and who they wait on."""
    prof = profiles.active()
    return {"episodes": profiles.hidden_in_show(prof["id"], show_id) if prof else []}


@router.post("/unhide")
async def unhide(req: EpisodeRequest):
    """Undo a delete that only hid the recording for this profile."""
    prof = profiles.active()
    if not prof or not profiles.unhide(prof["id"], req.episode_id):
        raise HTTPException(status_code=404, detail="That recording isn't deleted for you, or it's gone from the Tablo")
    return {"success": True}
