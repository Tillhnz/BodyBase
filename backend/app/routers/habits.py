"""Gewohnheiten (z. B. tägliche Liegestütze mit wöchentlich steigendem Ziel) und Hinweise des Coaches."""
from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import coach
from .. import habits as H
from ..config import settings
from ..database import get_db
from ..models import Habit, User
from ..security import current_user
from ..timeutil import today

router = APIRouter(prefix="/api", tags=["habits"])


class Body(BaseModel):
    model_config = {"extra": "allow"}


def _own(db: Session, user: User, habit_id: int) -> Habit:
    h = db.get(Habit, habit_id)
    if not h or h.user_id != user.id:
        raise HTTPException(404, "Gewohnheit nicht gefunden")
    return h


@router.get("/habits")
def list_habits(archived: bool = False, user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = select(Habit).where(Habit.user_id == user.id)
    if not archived:
        q = q.where(Habit.archived.is_not(True))
    t = today()
    return [H.habit_dict(db, h, t) for h in db.scalars(q.order_by(Habit.position, Habit.id))]


@router.get("/habits/{habit_id}")
def get_habit(habit_id: int, days: int = 120, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return H.habit_dict(db, _own(db, user, habit_id), today(), days=max(7, min(days, 400)))


class ReminderIn(BaseModel):
    enabled: bool = False
    time: str = Field("20:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    topic: str = Field("", max_length=64, pattern=r"^[A-Za-z0-9_-]*$")


@router.get("/habit-reminder")
def get_reminder(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .. import reminders as R
    c = R.config(user)
    return {**c, "server_topic": bool(settings.ntfy_topic) and user.role == "admin", "open": R.open_habits(db, user)}


@router.put("/habit-reminder")
def put_reminder(data: ReminderIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .. import reminders as R
    if data.enabled and not (data.topic or (settings.ntfy_topic and user.role == "admin")):
        raise HTTPException(422, "Bitte ein ntfy-Thema angeben, an das die Erinnerung gehen soll.")
    prefs = dict(user.prefs or {})
    old = dict(prefs.get("habit_reminder") or {})
    prefs["habit_reminder"] = {**old, **data.model_dump()}
    user.prefs = prefs
    db.commit()
    return R.config(user)


@router.post("/habit-reminder/test")
def test_reminder(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .. import reminders as R
    topic = R.topic_for(user)
    if not topic:
        raise HTTPException(422, "Kein ntfy-Thema eingestellt.")
    items = R.open_habits(db, user) or [{"name": "Beispiel-Gewohnheit", "rest": None}]
    try:
        R.send(topic, *R.message(items))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Push fehlgeschlagen: {e}") from e
    return {"ok": True}


class LocationIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    name: str = Field("", max_length=80)


@router.get("/supplements/today")
def supplements_today(lat: float | None = None, lon: float | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Eigene Supplements mit Empfehlung für heute (Vitamin D nach UV-Index am Ort) und der Katalog."""
    from .. import supplements as SP
    return SP.today_advice(db, user, lat, lon, want_weather=True)


@router.put("/supplements/location")
def supplements_location(data: LocationIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    prefs = dict(user.prefs or {})
    prefs["location"] = {"lat": round(data.lat, 3), "lon": round(data.lon, 3), "name": data.name or "eigener Ort", "source": "set"}
    user.prefs = prefs
    db.commit()
    return prefs["location"]


@router.delete("/supplements/location", status_code=204)
def supplements_location_reset(user: User = Depends(current_user), db: Session = Depends(get_db)):
    prefs = dict(user.prefs or {})
    prefs.pop("location", None)
    user.prefs = prefs
    db.commit()


class SuppReminderIn(BaseModel):
    enabled: bool = False
    morning: str = Field("08:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    noon: str = Field("12:30", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    evening: str = Field("21:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")


@router.get("/supplements/reminder")
def get_supp_reminder(user: User = Depends(current_user)):
    from .. import reminders as R
    c = R.supp_config(user)
    c.pop("sent", None)
    return {**c, "topic": bool(R.topic_for(user))}


@router.put("/supplements/reminder")
def put_supp_reminder(data: SuppReminderIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .. import reminders as R
    if data.enabled and not R.topic_for(user):
        raise HTTPException(422, "Bitte zuerst unter Gewohnheiten → Abend-Erinnerung ein ntfy-Thema eintragen.")
    prefs = dict(user.prefs or {})
    prefs["supp_reminder"] = {**(prefs.get("supp_reminder") or {}), **data.model_dump()}
    user.prefs = prefs
    db.commit()
    return get_supp_reminder(user)


@router.get("/supplements/check")
def supplements_check(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Was fehlt, was ist zu viel oder unnötig – aus Blutwerten, Jahreszeit, Training und Ernährung."""
    from .. import supplements as SP
    return SP.check(db, user)


@router.get("/supplements/effects")
def supplements_effects(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .. import supplements as SP
    return SP.effects(db, user)


@router.get("/habits/{habit_id}/history")
def habit_history(habit_id: int, year: int | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Jahresübersicht einer Gewohnheit (zum Ansehen und Nachtragen)."""
    t = today()
    y = year or t.year
    if not 1970 <= y <= t.year:
        raise HTTPException(422, "Ungültiges Jahr")
    return H.history(db, _own(db, user, habit_id), y, t)


@router.post("/habits", status_code=201)
def create_habit(body: Body, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        v = H.clean(body.model_dump(), db, user.id)
    except H.HabitError as e:
        raise HTTPException(422, str(e))
    v["start"] = v["start"] or today()
    pos = (db.scalar(select(func.max(Habit.position)).where(Habit.user_id == user.id)) or 0) + 1
    h = Habit(user_id=user.id, position=pos, **v)
    db.add(h)
    db.commit()
    return H.habit_dict(db, h, today())


@router.put("/habits/{habit_id}")
def update_habit(habit_id: int, body: Body, user: User = Depends(current_user), db: Session = Depends(get_db)):
    h = _own(db, user, habit_id)
    data = body.model_dump()
    try:
        v = H.clean(data, db, user.id)
    except H.HabitError as e:
        raise HTTPException(422, str(e))
    v["start"] = v["start"] or h.start
    old_supp = h.supplement
    for k, val in v.items():
        setattr(h, k, val)
    if h.supplement != old_supp:  # Dosis oder Art geändert: Messwerte neu schreiben
        from .. import supplements as SP
        db.commit()
        SP.resync(db, h)
    if "archived" in data:
        h.archived = bool(data["archived"])
    db.commit()
    return H.habit_dict(db, h, today())


@router.delete("/habits/{habit_id}", status_code=204)
def delete_habit(habit_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from sqlalchemy import delete

    from ..models import HabitLog
    h = _own(db, user, habit_id)
    db.execute(delete(HabitLog).where(HabitLog.habit_id == h.id))
    db.delete(h)
    db.commit()


class LogIn(BaseModel):
    day: str | None = None
    value: float | None = None
    add: float | None = None


@router.post("/habits/{habit_id}/log")
def log_habit(habit_id: int, data: LogIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    h = _own(db, user, habit_id)
    try:
        d = date.fromisoformat(data.day) if data.day else today()
    except ValueError:
        raise HTTPException(422, "Ungültiges Datum")
    if d > today():
        raise HTTPException(422, "Für die Zukunft kann nichts eingetragen werden.")
    if d < date(1970, 1, 1):
        raise HTTPException(422, "Ungültiges Datum")
    H.log(db, h, d, value=data.value, add=data.add)
    return H.habit_dict(db, h, today())


@router.get("/insights")
def insights(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return coach.insights(db, user.id, today())


# ---------- Tagebuch ----------

class DiaryIn(BaseModel):
    mood: int | None = Field(None, ge=1, le=5)
    energy: int | None = Field(None, ge=1, le=5)
    stress: int | None = Field(None, ge=1, le=5)
    tags: list[str] | None = Field(None, max_length=30)
    note: str | None = Field(None, max_length=4000)


@router.get("/diary/tags")
def diary_tags(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .. import diary
    return diary.tags(db, user)


@router.get("/diary/effects")
def diary_effects(days: int = 365, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .. import diary
    return diary.effects(db, user, max(30, min(days, 1500)))


@router.get("/diary/history")
def diary_history(days: int = 60, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .. import diary
    return diary.history(db, user, max(7, min(days, 730)))


@router.get("/diary/{day}")
def diary_get(day: date, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .. import diary
    return diary.get(db, user, day)


@router.put("/diary/{day}")
def diary_put(day: date, data: DiaryIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .. import diary
    if day > today():
        raise HTTPException(400, "Einträge gehen nur für heute und frühere Tage")
    return diary.save(db, user, day, data.model_dump(exclude_unset=True))


# ---------- Tagesscore per Push ----------

class ScorePushIn(BaseModel):
    enabled: bool


@router.get("/score-push")
def get_score_push(user: User = Depends(current_user)):
    from .. import reminders as R
    c = R.score_config(user)
    return {"enabled": c["enabled"], "last_sent": c["last_sent"], "has_topic": bool(c["topic"])}


@router.put("/score-push")
def put_score_push(data: ScorePushIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    prefs = dict(user.prefs or {})
    prefs["score_push"] = {**(prefs.get("score_push") or {}), "enabled": data.enabled}
    user.prefs = prefs
    db.commit()
    return get_score_push(user)


@router.post("/score-push/test")
def test_score_push(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .. import reminders as R
    topic = R.topic_for(user)
    if not topic:
        raise HTTPException(422, "Kein ntfy-Thema eingestellt (unter Gewohnheiten → Abend-Erinnerung).")
    msg = R.score_message(db, user) or ("Bereitschaft (Beispiel)", "Für heute ist die Nacht noch nicht da – so sieht die Nachricht aus, sobald sie verarbeitet ist.")
    try:
        R.send(topic, msg[0], msg[1], "/", label="BodyBase öffnen", tags=["zap"])
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"ntfy nicht erreichbar: {e}") from e
    return {"ok": True}
