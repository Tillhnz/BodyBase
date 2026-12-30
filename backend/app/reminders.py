"""Abend-Erinnerung an offene Gewohnheiten, per Push über ntfy (mit Link zur Gewohnheiten-Seite).

Einstellung je Nutzer in prefs["habit_reminder"] = {"enabled": bool, "time": "HH:MM", "topic": "…"}.
Ohne eigenes Thema wird das Server-Thema genutzt (nur für Admins, damit fremde Nutzer dort nichts bekommen).
"""
from __future__ import annotations

import logging
import threading
import time as _time
from datetime import datetime

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .database import SessionLocal
from .models import Habit, HabitLog, User
from .timeutil import today, tz

log = logging.getLogger("bodybase.reminders")
DEFAULT_TIME = "20:00"


def config(user: User) -> dict:
    c = dict((user.prefs or {}).get("habit_reminder") or {})
    return {"enabled": bool(c.get("enabled")), "time": c.get("time") or DEFAULT_TIME, "topic": c.get("topic") or "",
            "last_sent": c.get("last_sent")}


def topic_for(user: User) -> str:
    c = config(user)
    return c["topic"] or (settings.ntfy_topic if user.role == "admin" else "")


def open_habits(db: Session, user: User, d=None) -> list[dict]:
    from . import habits as H
    d = d or today()
    out = []
    for h in db.scalars(select(Habit).where(Habit.user_id == user.id, Habit.archived.isnot(True))):
        if not H.due_on(h, d):
            continue
        v = db.scalar(select(HabitLog.value).where(HabitLog.habit_id == h.id, HabitLog.day == d))
        if H.is_done(h, d, v):
            continue
        t = H.target_for(h, d)
        rest = f"{(f"{t - (v or 0):g}".replace(".", ","))} {h.unit or ''}".strip() if h.kind == "count" and t else None
        out.append({"id": h.id, "name": h.name, "rest": rest})
    return out


def message(items: list[dict]) -> tuple[str, str]:
    n = len(items)
    title = f"{n} Gewohnheit{'en' if n > 1 else ''} noch offen"
    lines = [f"• {i['name']}" + (f" (noch {i['rest']})" if i["rest"] else "") for i in items[:8]]
    return title, "\n".join(lines) + ("\n…" if n > 8 else "")


def send(topic: str, title: str, body: str, path: str = "/habits", label: str | None = None, tags: list | None = None) -> None:
    url = settings.public_url.rstrip("/") + path
    label = label or ("Supplements öffnen" if "supplements" in path else "Gewohnheiten öffnen")
    payload = {"topic": topic, "title": title, "message": body, "priority": 3, "tags": tags or ["white_check_mark"], "click": url,
               "actions": [{"action": "view", "label": label, "url": url, "clear": True}]}
    r = httpx.post(settings.ntfy_url.rstrip("/"), json=payload, timeout=15)
    r.raise_for_status()


# ---------- Supplements: Erinnerung zur jeweiligen Einnahmezeit ----------

SLOTS = {"morning": ("08:00", "morgens"), "noon": ("12:30", "mittags"), "evening": ("21:00", "abends")}


def supp_config(user: User) -> dict:
    c = dict((user.prefs or {}).get("supp_reminder") or {})
    return {"enabled": bool(c.get("enabled")), **{k: c.get(k) or v[0] for k, v in SLOTS.items()}, "sent": c.get("sent") or {}}


def run_supplements(now: datetime | None = None, sender=send) -> int:
    """Zur Morgen-, Mittags- und Abendzeit an Supplements erinnern, die heute empfohlen und noch nicht abgehakt sind."""
    from . import supplements as SP
    now = now or datetime.now(tz())
    hhmm, day = now.strftime("%H:%M"), now.date().isoformat()
    sent = 0
    with SessionLocal() as db:
        for user in db.scalars(select(User)):
            c = supp_config(user)
            if not c["enabled"]:
                continue
            done = set((c["sent"] or {}).get(day, []))
            due = [k for k in SLOTS if hhmm >= c[k] and k not in done]
            if not due:
                continue
            topic = topic_for(user)
            if not topic:
                continue
            adv = SP.today_advice(db, user)
            slot = due[-1]  # verpasste frühere Zeiten werden mit abgedeckt
            items = [it for it in adv["items"] if not it["taken"] and it["advice"]["level"] == "take"
                     and ({"any": "noon"}.get(it["time"], it["time"]) in due)]
            if items:
                title = f"{len(items)} Supplement{'e' if len(items) > 1 else ''} {SLOTS[slot][1]}"
                body = "\n".join(f"• {it['label']} {it['dose']:g} {it['unit']} – {it['advice']['title']}" for it in items)
                try:
                    sender(topic, title, body, "/habits?ansicht=supplements")
                    sent += 1
                except Exception as e:  # noqa: BLE001
                    log.warning("Supplement-Erinnerung an %s fehlgeschlagen: %s", user.id, e)
                    continue
            prefs = dict(user.prefs or {})
            sr = dict(prefs.get("supp_reminder") or {})
            sr["sent"] = {day: sorted(done | set(due))}  # nur heute merken
            prefs["supp_reminder"] = sr
            user.prefs = prefs
            db.commit()
    return sent


def run_once(now: datetime | None = None, sender=send) -> int:
    """Verschickt fällige Erinnerungen; gibt die Anzahl zurück."""
    now = now or datetime.now(tz())
    hhmm = now.strftime("%H:%M")
    sent = 0
    with SessionLocal() as db:
        for user in db.scalars(select(User)):
            c = config(user)
            if not c["enabled"] or hhmm < c["time"] or c["last_sent"] == now.date().isoformat():
                continue
            topic = topic_for(user)
            if not topic:
                continue
            items = open_habits(db, user, now.date())
            if supp_config(user)["enabled"]:  # Supplements haben dann eigene Erinnerungen
                sup_ids = {h.id for h in db.scalars(select(Habit).where(Habit.user_id == user.id, Habit.supplement.isnot(None)))}
                items = [i for i in items if i["id"] not in sup_ids]
            prefs = dict(user.prefs or {})
            hr = dict(prefs.get("habit_reminder") or {})
            hr["last_sent"] = now.date().isoformat()  # auch ohne offene Gewohnheiten: heute erledigt
            if items:
                try:
                    sender(topic, *message(items))
                    sent += 1
                except Exception as e:  # noqa: BLE001
                    log.warning("Erinnerung an %s fehlgeschlagen: %s", user.id, e)
                    continue  # nächste Minute erneut versuchen
            prefs["habit_reminder"] = hr
            user.prefs = prefs
            db.commit()
    return sent


# ---------- Tagesscore: Push, sobald die Nacht da ist ----------

def score_config(user: User) -> dict:
    c = dict((user.prefs or {}).get("score_push") or {})
    return {"enabled": c.get("enabled", True), "last_sent": c.get("last_sent"), "topic": topic_for(user)}


def score_message(db: Session, user: User, d=None) -> tuple[str, str] | None:
    """Titel und Text für den Tagesscore – nur wenn die Nacht zu diesem Tag schon verarbeitet ist."""
    from datetime import timedelta

    from . import scores
    d = d or today()
    ctx = scores.Context(db, user, d - timedelta(days=70), d)
    night = ctx.nights.get(d)
    r = ctx.readiness(d)
    if not night or not r or not any(p["key"] == "sleep" for p in r["parts"]):
        return None
    v = r["value"]
    word = "gut erholt" if v >= 70 else "Erholung im Plan" if v >= 45 else "Erholung hinkt hinterher"
    title = f"Bereitschaft {v} – {word}"
    lines = []
    sl = ctx.sleep(d)
    asleep = night.asleep_min or 0
    lines.append(f"Schlaf {int(asleep // 60)}:{int(asleep % 60):02d} h" + (f", Schlafwert {sl['value']}" if sl else ""))
    for p in r["parts"]:
        if p["key"] in ("hrv", "resting_hr") and p.get("text"):
            lines.append(f"{p['label']} {p['text']}")
    lo, hi = ctx.target(v)
    if lo is not None and hi is not None:
        lines.append(f"Belastung heute: {round(lo)}–{round(hi)}")
    need = ctx.need(d)["need"]
    if need and asleep < need - 30:
        lines.append(f"Schlafschuld – heute Nacht etwa {int(need // 60)}:{int(need % 60):02d} h einplanen")
    return title, "\n".join(lines)


def run_scores(now: datetime | None = None, sender=send) -> int:
    """Einmal am Tag den Tagesscore schicken, sobald Schlaf und Bereitschaft für heute feststehen (zwischen 4 und 20 Uhr)."""
    from .models import SleepSession
    now = now or datetime.now(tz())
    if not 4 <= now.hour < 20:
        return 0
    day = now.date()
    sent = 0
    with SessionLocal() as db:
        for user in db.scalars(select(User)):
            c = score_config(user)
            if not c["enabled"] or c["last_sent"] == day.isoformat() or not c["topic"]:
                continue
            if not db.scalar(select(SleepSession.id).where(SleepSession.user_id == user.id, SleepSession.day == day).limit(1)):
                continue
            msg = score_message(db, user, day)
            if not msg:
                continue
            try:
                sender(c["topic"], msg[0], msg[1], "/", label="BodyBase öffnen", tags=["zap"])
                sent += 1
            except Exception as e:  # noqa: BLE001
                log.warning("Tagesscore an %s fehlgeschlagen: %s", user.id, e)
                continue
            prefs = dict(user.prefs or {})
            sp = dict(prefs.get("score_push") or {})
            sp["last_sent"] = day.isoformat()
            prefs["score_push"] = sp
            user.prefs = prefs
            db.commit()
    return sent


def start_background() -> None:
    def loop() -> None:
        while True:
            try:
                run_once()
                run_supplements()
                run_scores()
            except Exception:
                log.exception("Erinnerungen fehlgeschlagen")
            _time.sleep(60)
    threading.Thread(target=loop, daemon=True, name="habit-reminders").start()
