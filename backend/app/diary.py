"""Tagebuch: Stimmung, Energie, Stress (1–5), Schlagworte und Notiz je Tag – und was die Schlagworte bewirken.

Wirkung: Für jedes Schlagwort werden Tage mit und ohne verglichen (nur Tage mit Tagebucheintrag zählen als „ohne“).
Gemessen wird die folgende Nacht und der Morgen danach (HRV, Ruhepuls, Schlaf, Bereitschaft) sowie die eigene
Stimmung und Energie am nächsten Tag."""
from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import DiaryEntry, User
from .store import daily_series
from .timeutil import today

DEFAULT_TAGS = ["Alkohol", "Koffein am Nachmittag", "Spät gegessen", "Spät am Bildschirm", "Stress", "Krank", "Reise",
                "Sauna", "Meditation", "Kalt geduscht", "Viel Sonne", "Draußen gewesen"]

OUTCOMES = [  # Schlüssel, Versatz in Tagen, Bezeichnung, Einheit, besser
    ("hrv", 1, "HRV am Morgen danach", "ms", "up"),
    ("resting_hr", 1, "Ruhepuls am Morgen danach", "bpm", "down"),
    ("sleep_duration", 1, "Schlaf in der Nacht danach", "min", "up"),
    ("bb_sleep", 1, "Schlafscore der Nacht danach", "", "up"),
    ("bb_readiness", 1, "Bereitschaft am Tag danach", "", "up"),
    ("mood", 1, "Stimmung am Tag danach", "", "up"),
    ("energy", 1, "Energie am Tag danach", "", "up"),
]
MIN_DAYS = 3


def entry_out(e: DiaryEntry | None, d: date) -> dict:
    if not e:
        return {"day": d.isoformat(), "mood": None, "energy": None, "stress": None, "tags": [], "note": "", "filled": False}
    return {"day": e.day.isoformat(), "mood": e.mood, "energy": e.energy, "stress": e.stress, "tags": e.tags or [], "note": e.note or "",
            "filled": any(v is not None for v in (e.mood, e.energy, e.stress)) or bool(e.tags) or bool(e.note)}


def get(db: Session, user: User, d: date) -> dict:
    return entry_out(db.scalar(select(DiaryEntry).where(DiaryEntry.user_id == user.id, DiaryEntry.day == d)), d)


def save(db: Session, user: User, d: date, data: dict) -> dict:
    e = db.scalar(select(DiaryEntry).where(DiaryEntry.user_id == user.id, DiaryEntry.day == d))
    if not e:
        e = DiaryEntry(user_id=user.id, day=d)
        db.add(e)
    for k in ("mood", "energy", "stress", "note"):
        if k in data:
            setattr(e, k, data[k])
    if "tags" in data:
        seen = []
        for t in data["tags"] or []:
            t = " ".join(str(t).split())[:40]
            if t and t.lower() not in [s.lower() for s in seen]:
                seen.append(t)
        e.tags = seen[:30]
    from .timeutil import utcnow
    e.updated_at = utcnow()
    db.commit()
    return entry_out(e, d)


def tags(db: Session, user: User) -> list[dict]:
    """Alle Schlagworte: eigene (nach Häufigkeit) und die Vorschläge."""
    count: dict[str, int] = {}
    for tl in db.scalars(select(DiaryEntry.tags).where(DiaryEntry.user_id == user.id)):
        for t in tl or []:
            count[t] = count.get(t, 0) + 1
    hidden = set(((user.prefs or {}).get("diary") or {}).get("hidden_tags") or [])
    out = [{"tag": t, "count": n, "own": t not in DEFAULT_TAGS} for t, n in sorted(count.items(), key=lambda x: -x[1])]
    out += [{"tag": t, "count": 0, "own": False} for t in DEFAULT_TAGS if t not in count and t not in hidden]
    return out


def _entries(db, user, start, end):
    return {e.day: e for e in db.scalars(select(DiaryEntry).where(DiaryEntry.user_id == user.id, DiaryEntry.day >= start, DiaryEntry.day <= end))}


def _welch(a, b):
    from .analysis import _welch as w
    return w(a, b)


def effects(db: Session, user: User, days: int = 365) -> list[dict]:
    """Je Schlagwort: wie die Nacht und der Morgen danach im Vergleich zu Tagen ohne aussehen."""
    end = today()
    start = end - timedelta(days=days)
    ents = _entries(db, user, start, end)
    if not ents:
        return []
    series = {}
    for key, *_ in OUTCOMES:
        if key in ("mood", "energy"):
            series[key] = {d: getattr(e, key) for d, e in ents.items() if getattr(e, key) is not None}
        else:
            series[key] = {date.fromisoformat(p["day"]): p["value"] for p in daily_series(db, user, key, start, end + timedelta(days=1))}
    all_tags = sorted({t for e in ents.values() for t in (e.tags or [])})
    out = []
    for tag in all_tags:
        on = [d for d, e in ents.items() if tag in (e.tags or [])]
        off = [d for d, e in ents.items() if tag not in (e.tags or [])]
        if len(on) < MIN_DAYS:
            out.append({"tag": tag, "n_on": len(on), "n_off": len(off), "rows": [], "pending": True})
            continue
        rows = []
        for key, off_d, label, unit, better in OUTCOMES:
            ser = series.get(key) or {}
            a = [ser[d + timedelta(days=off_d)] for d in on if d + timedelta(days=off_d) in ser]
            b = [ser[d + timedelta(days=off_d)] for d in off if d + timedelta(days=off_d) in ser]
            if len(a) < MIN_DAYS or len(b) < MIN_DAYS:
                continue
            diff, d_eff, p = _welch(a, b)
            ma, mb = sum(a) / len(a), sum(b) / len(b)
            good = None if abs(d_eff) < 0.3 else (diff > 0) == (better == "up")
            rows.append({"key": key, "label": label, "unit": unit, "with": round(ma, 1), "without": round(mb, 1), "diff": round(diff, 1),
                         "pct": round(diff / mb * 100) if mb else None, "d": round(d_eff, 2), "p": p, "good": good,
                         "clear": abs(d_eff) >= 0.3 and p is not None and p < 0.1, "n": len(a)})
        rows.sort(key=lambda r: -abs(r["d"]))
        out.append({"tag": tag, "n_on": len(on), "n_off": len(off), "rows": rows, "pending": False,
                    "strongest": max((abs(r["d"]) for r in rows), default=0)})
    out.sort(key=lambda x: (x["pending"], -x.get("strongest", 0), -x["n_on"]))
    return out


def comparisons_for(data) -> list[tuple]:
    """Für analysis.comparisons: Tagebuch-Schlagworte als Einflussfaktoren."""
    ents = _entries(data.db, data.user, data.start, data.end)
    if not ents:
        return []
    out = []
    for tag in sorted({t for e in ents.values() for t in (e.tags or [])}):
        on = [d for d, e in ents.items() if tag in (e.tags or [])]
        off = [d for d, e in ents.items() if tag not in (e.tags or [])]
        if len(on) >= 4 and len(off) >= 4:
            out.append((f"Tagebuch: {tag}", "mit", on, "ohne", off, [
                ("hrv", 1, "nächster Morgen"), ("resting_hr", 1, "nächster Morgen"), ("bb_sleep", 1, "folgende Nacht"),
                ("bb_readiness", 1, "nächster Tag")]))
    return out


def history(db: Session, user: User, days: int = 60) -> list[dict]:
    end = today()
    ents = _entries(db, user, end - timedelta(days=days - 1), end)
    return [entry_out(ents[d], d) for d in sorted(ents, reverse=True)]
