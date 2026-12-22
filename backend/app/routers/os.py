"""Bildschirme im Athlete-OS-Stil: Heute, Gesundheit, Training, Ernährung, Quellen, Plan, Gedächtnis."""
from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import osview as V
from ..database import get_db
from ..models import Note, PlanSession, Race, User
from ..security import current_user

router = APIRouter(prefix="/api/os", tags=["os"])


@router.get("/today")
def today_screen(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return V.screen_today(db, user)


@router.get("/health")
def health_screen(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return V.screen_health(db, user)


@router.get("/training")
def training_screen(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return V.screen_training(db, user)


@router.get("/nutrition")
def nutrition_screen(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return V.screen_nutrition(db, user)


@router.get("/sources")
def sources_screen(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return V.screen_sources(db, user)


@router.get("/plan")
def plan_screen(week: date | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return V.screen_plan(db, user, week)


@router.get("/battery")
def battery_screen(day: date | None = None, days: int = 30, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return V.screen_battery(db, user, day, max(7, min(days, 90)))


@router.get("/brain")
def brain_screen(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return V.screen_brain(db, user)


class RaceIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    day: date
    sport: str = Field("ride", max_length=40)
    distance: str | None = Field(None, max_length=60)
    goal: str | None = Field(None, max_length=120)
    priority: str = Field("A", pattern="^[ABC]$")
    notes: str | None = Field(None, max_length=2000)


class SessionIn(BaseModel):
    day: date
    sport: str = Field("ride", max_length=40)
    title: str = Field(min_length=1, max_length=160)
    details: str | None = Field(None, max_length=1000)
    minutes: int | None = Field(None, ge=0, le=1440)


class NoteIn(BaseModel):
    kind: str = Field("note", pattern="^(goal|rule|body|note)$")
    text: str = Field(min_length=1, max_length=2000)


def _own(db, model, user, oid):
    row = db.get(model, oid)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "Nicht gefunden")
    return row


@router.post("/races", status_code=201)
def add_race(data: RaceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    r = Race(user_id=user.id, **data.model_dump())
    db.add(r)
    db.commit()
    return {"id": r.id}


@router.put("/races/{race_id}")
def edit_race(race_id: int, data: RaceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    r = _own(db, Race, user, race_id)
    for k, v in data.model_dump().items():
        setattr(r, k, v)
    db.commit()
    return {"id": r.id}


@router.delete("/races/{race_id}", status_code=204)
def del_race(race_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_own(db, Race, user, race_id))
    db.commit()


@router.post("/sessions", status_code=201)
def add_session(data: SessionIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = PlanSession(user_id=user.id, **data.model_dump())
    db.add(s)
    db.commit()
    return {"id": s.id}


@router.delete("/sessions/{sid}", status_code=204)
def del_session(sid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_own(db, PlanSession, user, sid))
    db.commit()


@router.post("/notes", status_code=201)
def add_note(data: NoteIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    n = Note(user_id=user.id, **data.model_dump())
    db.add(n)
    db.commit()
    return {"id": n.id}


@router.delete("/notes/{nid}", status_code=204)
def del_note(nid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_own(db, Note, user, nid))
    db.commit()


@router.get("/notes")
def list_notes(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [{"id": n.id, "kind": n.kind, "text": n.text, "day": n.created_at.date().isoformat()}
            for n in db.scalars(select(Note).where(Note.user_id == user.id).order_by(Note.created_at.desc()))]
