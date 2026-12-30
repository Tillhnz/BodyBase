"""Daten für die Bildschirme im „Athlete OS“-Stil: je Bildschirm eine Überschrift als Satz aus den eigenen Zahlen,
drei Fakten und die Karten mit ihren Werten, Verläufen und Quellen. Nur echte Werte – fehlt etwas, fehlt die Karte."""
from __future__ import annotations

import math
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import distinct, func, select
from sqlalchemy.orm import Session

from . import providers
from .models import Activity, Connection, Note, PlanSession, Race, Sample, SleepSession, User, Workout, WorkoutSet
from .sports import SPORTS
from .store import daily_series, priority_for, rank
from .timeutil import today, tz


def _num(v, d=0):
    if v is None:
        return None
    s = f"{v:,.{d}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return s


def _hm(minutes) -> str:
    m = round(minutes or 0)
    return f"{m // 60}:{m % 60:02d} h"


def _series(db, user, key, days, end=None):
    end = end or today()
    return [{"day": p["day"], "value": round(p["value"], 2), "source": p.get("source")} for p in daily_series(db, user, key, end - timedelta(days=days - 1), end)]


def _median(xs):
    xs = sorted(x for x in xs if x is not None)
    return xs[len(xs) // 2] if xs else None


def _baseline(series, last_n=7):
    vals = [p["value"] for p in series[:-last_n] or series]
    return _median(vals)


def _src(db, user, key):
    """Name der Quelle, aus der der neueste Wert stammt."""
    row = db.execute(select(Sample.source).where(Sample.user_id == user.id, Sample.metric == key).order_by(Sample.ts.desc()).limit(1)).scalar()
    return providers.name_of(row) if row else None


def _trim_polyline(poly: str, meters: float = 500) -> str | None:
    """Start und Ende etwa 500 m kürzen, damit die eigene Haustür nicht auf der Karte steht."""
    from .importers.polyline import decode, encode
    try:
        pts = decode(poly)
    except Exception:  # noqa: BLE001
        return None
    if len(pts) < 4:
        return None

    def dist(a, b):
        dlat = math.radians(b[0] - a[0])
        dlon = math.radians(b[1] - a[1]) * math.cos(math.radians(a[0]))
        return 6371000 * math.hypot(dlat, dlon)
    acc, i = 0.0, 0
    while i < len(pts) - 1 and acc < meters:
        acc += dist(pts[i], pts[i + 1])
        i += 1
    acc, j = 0.0, len(pts) - 1
    while j > i and acc < meters:
        acc += dist(pts[j - 1], pts[j])
        j -= 1
    cut = pts[i:j + 1]
    return encode(cut) if len(cut) >= 2 else None


def _load_curve(ctx, t: date, days: int):
    """Fitness (42 Tage), Ermüdung (7 Tage) und Form wie bei TrainingPeaks, mit 90 Tagen Vorlauf."""
    ctl = atl = 0.0
    out = []
    for i in range(days + 90, -1, -1):
        d = t - timedelta(days=i)
        x = ctx.load(d)["load"] if d >= ctx.start else 0.0
        ctl += (x - ctl) / 42
        atl += (x - atl) / 7
        if i < days:
            out.append({"day": d.isoformat(), "fitness": round(ctl, 1), "fatigue": round(atl, 1), "form": round(ctl - atl, 1)})
    return out


WALKS = ("walk",)


def _latest_route(db, user):
    """Neueste echte Einheit mit ihrer Strecke. Gehen zählt nur mit GPS-Strecke – Spaziergänge, die das Handy von selbst
    erfasst, sind keine Einheiten. Fehlt der Haupteinheit die Strecke (z. B. von WHOOP), zählt die einer Doppelung
    (Health Connect, Strava, Datei). Ergebnis: (Einheit, Polyline oder None)."""
    rows = db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.duplicate_of.is_(None))
                      .order_by(Activity.start.desc()).limit(60)).all()
    for a in rows:
        poly = a.polyline or db.scalar(select(Activity.polyline).where(Activity.duplicate_of == a.id, Activity.polyline.isnot(None)).limit(1))
        if a.sport in WALKS and not poly:
            continue
        return a, poly
    return None, None


def _activity_row(a: Activity) -> dict:
    return {"id": a.id, "name": a.name or SPORTS.get(a.sport, a.sport), "sport": a.sport, "sport_label": SPORTS.get(a.sport, a.sport),
            "day": a.day.isoformat(), "start": a.start.isoformat() + "Z", "minutes": round((a.moving_s or a.duration_s or 0) / 60),
            "km": round((a.distance_m or 0) / 1000, 1) if a.distance_m else None, "avg_hr": round(a.avg_hr) if a.avg_hr else None,
            "elevation": round(a.elevation_m) if a.elevation_m else None, "source": providers.name_of(a.source),
            "power": round(a.avg_power) if a.avg_power else None}


def _date_line(t: date, extra: str | None = None) -> str:
    wd = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"][t.weekday()]
    mon = ["Jan", "Feb", "März", "Apr", "Mai", "Juni", "Juli", "Aug", "Sep", "Okt", "Nov", "Dez"][t.month - 1]
    return f"{wd} · {t.day}. {mon}" + (f" · {extra}" if extra else "")


def _next_race(db, user, t):
    return db.scalars(select(Race).where(Race.user_id == user.id, Race.day >= t).order_by(Race.day)).first()


def _race_out(r: Race, t: date) -> dict:
    return {"id": r.id, "name": r.name, "day": r.day.isoformat(), "sport": r.sport, "sport_label": SPORTS.get(r.sport, r.sport),
            "distance": r.distance, "goal": r.goal, "priority": r.priority, "notes": r.notes, "days_left": (r.day - t).days}


# ---------------------------------------------------------------- Heute

def screen_today(db: Session, user: User) -> dict:
    from . import scores
    from .routers.data import _scores
    t = today()
    sc = _scores(db, user)
    ctx = scores.Context(db, user, t - timedelta(days=150), t)
    rd = sc.get("readiness")
    hrv = _series(db, user, "hrv", 60)
    rhr = _series(db, user, "resting_hr", 60)
    hrv_base, rhr_base = _baseline(hrv), _baseline(rhr)
    load = _load_curve(ctx, t, 42)
    form = load[-1]["form"] if load else None
    night = ctx.nights.get(t) or ctx.nights.get(t - timedelta(days=1))
    need = ctx.need(t)["need"] if night else None

    drivers = []
    if hrv:
        drivers.append({"label": "HRV", "value": f"{round(hrv[-1]['value'])} ms", "delta": round(hrv[-1]["value"] - hrv_base) if hrv_base else None,
                        "good": hrv_base is None or hrv[-1]["value"] >= hrv_base * 0.95, "unit": "ms"})
    if rhr:
        drivers.append({"label": "Ruhepuls", "value": f"{round(rhr[-1]['value'])} bpm", "delta": round(rhr[-1]["value"] - rhr_base) if rhr_base else None,
                        "good": rhr_base is None or rhr[-1]["value"] <= rhr_base + 2, "unit": "bpm", "lower_better": True})
    if night and night.asleep_min:
        drivers.append({"label": "Schlaf", "value": _hm(night.asleep_min), "delta_text": (f"{'−' if night.asleep_min < need else '+'}{_hm(abs(need - night.asleep_min))}" if need else None),
                        "good": need is None or night.asleep_min >= need - 30})
    if form is not None:
        drivers.append({"label": "Form (TSB)", "value": f"{'+' if form >= 0 else ''}{_num(form, 1)}", "delta_text": "frisch" if form > 5 else "ausgeglichen" if form > -10 else "müde",
                        "good": form > -10})

    # Überschrift
    r = rd["value"] if rd else None
    if r is None:
        lead, accent = "Noch keine Bereitschaft.", "Es fehlen HRV, Ruhepuls oder Schlaf."
    else:
        lead = "Gut erholt." if r >= 70 else "Erholung im Plan." if r >= 45 else "Erholung hinkt hinterher."
        accent = f"Bereitschaft ist {r}."
    facts = []
    if hrv and hrv_base:
        facts.append(f"HRV {round(hrv[-1]['value'])} ms, {'über' if hrv[-1]['value'] >= hrv_base else 'unter'} deinem Schnitt von {round(hrv_base)}")
    if night and night.asleep_min:
        facts.append(f"{_hm(night.asleep_min)} Schlaf" + (", kurz" if need and night.asleep_min < need - 30 else ", gedeckt" if need else ""))
    if form is not None:
        facts.append(f"Form {'+' if form >= 0 else ''}{_num(form, 1)}, " + ("frisch" if form > 5 else "ausgeglichen" if form > -10 else "müde"))

    # Woche
    week_start = t - timedelta(days=t.weekday())
    acts = db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.duplicate_of.is_(None),
                                             Activity.day >= week_start - timedelta(days=7)).order_by(Activity.start)).all()
    days = []
    for i in range(7):
        d = week_start + timedelta(days=i)
        by = defaultdict(float)
        for a in acts:
            if a.day == d:
                by[SPORTS.get(a.sport, a.sport)] += (a.moving_s or a.duration_s or 0) / 60
        days.append({"day": d.isoformat(), "label": "MDMDFSS"[i], "minutes": round(sum(by.values())), "by": {k: round(v) for k, v in by.items()},
                     "future": d > t})
    this_min = sum(x["minutes"] for x in days)
    prev_min = round(sum((a.moving_s or a.duration_s or 0) for a in acts if week_start - timedelta(days=7) <= a.day < week_start) / 60)
    per_sport = defaultdict(float)
    for a in acts:
        if a.day >= week_start:
            per_sport[SPORTS.get(a.sport, a.sport)] += (a.distance_m or 0) / 1000
    latest, latest_route = _latest_route(db, user)
    last_any = acts[-1] if acts else None
    weight = _series(db, user, "weight", 90)
    race = _next_race(db, user, t)
    a_race = db.scalars(select(Race).where(Race.user_id == user.id, Race.day >= t, Race.priority == "A").order_by(Race.day)).first()
    sooner = race if a_race and race and race.id != a_race.id else None
    race = a_race or race

    return {
        "date": _date_line(t, f"Woche {t.isocalendar().week}"), "lead": lead, "accent": accent, "facts": facts,
        "readiness": {"value": r, "history": [{"day": x["day"], "value": x["readiness"]} for x in sc.get("history", [])],
                      "drivers": drivers, "parts": (rd or {}).get("parts", []), "baseline_days": 60},
        "week": {"days": days, "minutes": this_min, "prev_minutes": prev_min, "km": {k: round(v, 1) for k, v in per_sport.items() if v}},
        "latest": ({**_activity_row(latest), "route": _trim_polyline(latest_route) if latest_route else None,
                    "sources": sorted({providers.name_of(x) for x in db.scalars(select(Activity.source).where(
                        (Activity.id == latest.id) | (Activity.duplicate_of == latest.id)))})} if latest else None),
        "last_activity": _activity_row(last_any) if last_any else None,
        "load": {"curve": load, "acwr": sc.get("load", {}).get("acwr"), "today": sc.get("load", {}).get("value"),
                 "target": sc.get("load", {}).get("target")},
        "weight": {"series": weight, "source": _src(db, user, "weight"), "goal": ((user.prefs or {}).get("goals") or {}).get("weight")} if weight else None,
        "race": ({**_race_out(race, t), "before": _race_out(sooner, t) if sooner else None} if race else None),
        "sleep_need": ctx.need(t + timedelta(days=1))["need"],
        "body_battery": body_battery(db, user, 14),
        "sources": {"hrv": _src(db, user, "hrv"), "resting_hr": _src(db, user, "resting_hr"),
                    "sleep": providers.name_of(night.source) if night else None},
    }


# ---------------------------------------------------------------- Körperbatterie

BB_DRAIN_H = 2.2      # Punkte je wache Stunde
BB_CHARGE_H = 7.0     # Punkte je Stunde Schlaf, bis zur Morgenladung
BB_TRAIN = 0.2       # Punkte je Trainingslast-Punkt (TRIMP)


def _hm(m: float) -> str:
    m = int(round(m)) % 1440
    return f"{m // 60:02d}:{m % 60:02d}"


def _median(xs):
    xs = sorted(xs)
    return xs[len(xs) // 2] if xs else None


def _bb_habits(ctx, d: date, zone) -> dict:
    """Übliche Zeiten aus den letzten zwei Wochen: Zubettgehen, Aufwachen (Minuten ab Mitternacht) und Trainingsbeginn."""
    def loc(x):
        return x.replace(tzinfo=timezone.utc).astimezone(zone)
    beds, wakes, trains = [], [], []
    for i in range(1, 15):
        n = ctx.nights.get(d - timedelta(days=i))
        if n and n.start and n.end:
            s, e = loc(n.start), loc(n.end)
            beds.append(((s.hour * 60 + s.minute) - 18 * 60) % 1440 + 18 * 60)
            wakes.append(e.hour * 60 + e.minute)
    for i in range(1, 31):
        for a in ctx.acts.get(d - timedelta(days=i), []):
            st = loc(a.start)
            trains.append(st.hour * 60 + st.minute)
    return {"bed": _median(beds) or 23 * 60, "wake": _median(wakes) or 7 * 60, "train": _median(trains) or 18 * 60}


def _plan_drain(ctx, sess) -> float:
    from types import SimpleNamespace
    fake = SimpleNamespace(duration_s=(sess.minutes or 60) * 60, moving_s=None, avg_hr=None, sport=sess.sport)
    return ctx.activity_load(fake) * BB_TRAIN


def _simulate(v: float, m0: int, m1: int, bed: float, blocks: list, cap: float = 100.0):
    """Verlauf von Minute m0 bis m1 im 10-Minuten-Raster: wach −BB_DRAIN_H je Stunde, Einheiten ziehen während ihrer Dauer ab,
    ab dem Zubettgehen +BB_CHARGE_H je Stunde bis höchstens cap."""
    pts = []
    m = m0
    while m <= m1:
        pts.append([int(m), round(v, 1)])
        nxt = m + 10
        if m >= bed:
            v = min(cap, v + BB_CHARGE_H / 6)
        else:
            v -= BB_DRAIN_H / 6
            for st, en, drain in blocks:
                ov = max(0, min(nxt, en) - max(m, st))
                if ov:
                    v -= drain * ov / max(10, en - st)
            v = max(5.0, v)
        m = nxt
    return pts


def _bb_day(ctx, d: date, zone, now: datetime, prev: float | None, plans: list | None = None) -> dict | None:
    """Ein Tag der geschätzten Körperbatterie im 10-Minuten-Raster mit Aufschlüsselung.
    Nachts lädt sie bis zum Aufwachen auf den Morgenwert (aus der Bereitschaft), tagsüber entlädt sie gleichmäßig,
    Training zieht zusätzlich während der Einheit ab, nach dem Zubettgehen lädt sie wieder.
    Für heute gibt es zusätzlich eine Prognose bis Mitternacht mit den geplanten Einheiten aus dem Trainingsplan."""
    r = ctx.readiness(d)
    if not r:
        return None
    high = 15 + 0.85 * r["value"]

    def loc(x):
        return x.replace(tzinfo=timezone.utc).astimezone(zone)

    def mins(x):
        return (x - day0).total_seconds() / 60
    day0 = datetime.combine(d, time(0), zone)
    hab = _bb_habits(ctx, d, zone)
    night = ctx.nights.get(d)
    if night and night.end and night.start:
        sleep_start, wake = loc(night.start), loc(night.end)
    else:
        wake = day0 + timedelta(minutes=hab["wake"])
        sleep_start = wake - timedelta(hours=7, minutes=30)
    nxt = ctx.nights.get(d + timedelta(days=1))
    is_today = d == now.date()
    bed_known = bool(nxt and nxt.start)
    bed = loc(nxt.start) if bed_known else day0 + timedelta(minutes=hab["bed"])
    if bed <= wake:
        bed = wake + timedelta(hours=16)
    start = prev if prev is not None else max(5.0, high - 45)
    acts = []
    for a in sorted(ctx.acts.get(d, []), key=lambda x: x.start):
        st = loc(a.start)
        dur = max(60, a.duration_s or a.moving_s or 0)
        acts.append((st, st + timedelta(seconds=dur), ctx.activity_load(a) * BB_TRAIN, a))
    end = min(now, day0 + timedelta(days=1)) if is_today else day0 + timedelta(days=1)
    pts, low, v_bed = [], None, None
    m = day0
    while m <= end:
        if m < wake:
            s0 = max(day0, sleep_start)
            v = start if m <= s0 else start + (high - start) * ((m - s0) / (wake - s0) if wake > s0 else 1)
        elif m <= bed:
            v = high - (m - wake).total_seconds() / 3600 * BB_DRAIN_H
            for st, en, drain, _ in acts:
                if m >= en:
                    v -= drain
                elif m > st:
                    v -= drain * (m - st) / (en - st)
            v = max(5.0, v)
            low = v if low is None else min(low, v)
            v_bed = v
        else:
            v = min(100.0, (v_bed if v_bed is not None else start) + (m - bed).total_seconds() / 3600 * BB_CHARGE_H)
        pts.append([int(mins(m)), round(v, 1)])
        m += timedelta(minutes=10)
    if not pts:
        return None

    # Aufschlüsselung: was hinzugekommen ist und was abgezogen hat
    breakdown = []
    if wake <= end:
        breakdown.append({"kind": "sleep", "label": "Schlaf", "from": _hm(mins(sleep_start)), "to": _hm(mins(wake)),
                          "start": max(0, int(mins(sleep_start))), "end": int(mins(wake)), "delta": round(high - start),
                          "detail": f"geladen auf {round(high)} (Bereitschaft {r['value']})"})
        awake_end = min(end, bed)
        hours = max(0.0, (awake_end - wake).total_seconds() / 3600)
        if hours > 0:
            breakdown.append({"kind": "awake", "label": "Wach, Alltag", "from": _hm(mins(wake)), "to": _hm(mins(awake_end)),
                              "start": int(mins(wake)), "end": int(mins(awake_end)), "delta": -round(hours * BB_DRAIN_H),
                              "detail": f"{fmt_h(hours)} wach, je Stunde −{_num(BB_DRAIN_H, 0)}"})
    events = [{"minute": int(mins(wake)), "label": "aufgewacht", "kind": "wake"}] if day0 <= wake <= end else []
    for st, en, drain, a in acts:
        if st > end:
            continue
        label = a.name or SPORTS.get(a.sport, a.sport)
        minutes = round((en - st).total_seconds() / 60)
        breakdown.append({"kind": "training", "label": label, "sport": SPORTS.get(a.sport, a.sport), "from": _hm(mins(st)), "to": _hm(mins(en)),
                          "start": int(mins(st)), "end": int(mins(en)), "delta": -round(drain), "activity_id": a.id,
                          "detail": f"{minutes} min · Last {round(ctx.activity_load(a))}"})
        events.append({"minute": int(mins(st)), "end": int(mins(en)), "label": label, "kind": "training", "drain": round(drain), "activity_id": a.id})
    if bed_known and day0 <= bed <= end:
        events.append({"minute": int(mins(bed)), "label": "Schlafen", "kind": "sleep"})
        charge = pts[-1][1] - (v_bed or pts[-1][1])
        breakdown.append({"kind": "sleep", "label": "Eingeschlafen", "from": _hm(mins(bed)), "to": _hm(mins(end)),
                          "start": int(mins(bed)), "end": int(mins(end)), "delta": round(charge), "detail": "lädt über Nacht weiter"})
    breakdown.sort(key=lambda x: x["start"])

    out = {"day": d.isoformat(), "high": round(high), "low": round(low if low is not None else pts[-1][1]),
           "end": pts[-1][1], "points": pts, "events": events, "readiness": r["value"], "breakdown": breakdown, "forecast": None}

    # Prognose für den Rest von heute: üblicher Alltag, geplante Einheiten, übliche Schlafenszeit
    if is_today and not bed_known:
        done = {a.sport for _, _, _, a in acts}
        m_now = int(mins(now)) // 10 * 10
        blocks, planned = [], []
        slot = max(hab["train"], m_now + 30)
        for ps in plans or []:
            if ps.sport in done:
                continue
            dur = ps.minutes or 60
            drain = _plan_drain(ctx, ps)
            blocks.append((slot, slot + dur, drain))
            planned.append({"minute": slot, "end": slot + dur, "label": ps.title, "kind": "planned", "drain": round(drain),
                            "sport": SPORTS.get(ps.sport, ps.sport), "minutes": dur, "from": _hm(slot), "to": _hm(slot + dur)})
            slot += dur + 30
        bed_m = max(hab["bed"], m_now + 10)
        fpts = _simulate(pts[-1][1], m_now, 1440, bed_m, blocks)
        out["forecast"] = {"points": fpts, "events": planned + ([{"minute": bed_m, "label": "Schlafen (üblich)", "kind": "sleep"}] if bed_m <= 1440 else []),
                           "bed": _hm(bed_m), "end": fpts[-1][1], "planned": planned,
                           "low": round(min(p[1] for p in fpts if p[0] <= bed_m)) if fpts else None}
    return out


def fmt_h(hours: float) -> str:
    return f"{int(hours)}:{int(round((hours % 1) * 60)):02d} h"


def _bb_tomorrow(ctx, d: date, zone, start: float, plans: list) -> dict:
    """Prognose für morgen: über Nacht laden bis zur üblichen Aufwachzeit (höchstens bis zum Morgenwert, den die Bereitschaft
    der letzten Woche im Schnitt ergibt), dann Alltag und die geplanten Einheiten."""
    hab = _bb_habits(ctx, d, zone)
    rs = [x["value"] for i in range(7) if (x := ctx.readiness(d - timedelta(days=1 + i)))]
    cap = 15 + 0.85 * (sum(rs) / len(rs) if rs else 60)
    bed_prev = max(0, hab["bed"] - 1440)  # nach Mitternacht ins Bett?
    wake = hab["wake"]
    sleep_h = max(0.0, (wake - bed_prev) / 60)
    high = min(cap, start + BB_CHARGE_H * sleep_h)
    pre = _simulate(start, 0, wake, -1, [], cap=high)  # nachts nur laden
    blocks, planned = [], []
    slot = hab["train"]
    for ps in plans:
        dur = ps.minutes or 60
        drain = _plan_drain(ctx, ps)
        blocks.append((slot, slot + dur, drain))
        planned.append({"minute": slot, "end": slot + dur, "label": ps.title, "kind": "planned", "drain": round(drain),
                        "sport": SPORTS.get(ps.sport, ps.sport), "minutes": dur, "from": _hm(slot), "to": _hm(slot + dur)})
        slot += dur + 30
    day_pts = _simulate(high, wake // 10 * 10 + 10, 1440, hab["bed"], blocks)
    pts = pre + day_pts
    awake = [p[1] for p in day_pts if p[0] <= hab["bed"]]
    return {"day": d.isoformat(), "high": round(high), "low": round(min(awake)) if awake else round(high), "points": pts,
            "events": [{"minute": wake, "label": "aufwachen (üblich)", "kind": "wake"}] + planned
            + ([{"minute": hab["bed"], "label": "Schlafen (üblich)", "kind": "sleep"}] if hab["bed"] <= 1440 else []),
            "planned": planned, "wake": _hm(wake), "bed": _hm(hab["bed"]), "cap": round(cap)}


def _bb_days(db, user, days: int, until: date | None = None, plans: dict | None = None):
    from . import scores
    t = today()
    until = min(until or t, t)
    first = until - timedelta(days=days - 1)
    ctx = scores.Context(db, user, first - timedelta(days=70), t)
    zone = tz()
    now = datetime.now(zone)
    out, prev = [], None
    for i in range(days + 2, -1, -1):  # zwei Tage Vorlauf für den Startwert
        d = until - timedelta(days=i)
        x = _bb_day(ctx, d, zone, now, prev, (plans or {}).get(d))
        prev = x["end"] if x else None
        if d >= first:
            out.append(x or {"day": d.isoformat(), "high": None, "low": None, "points": [], "events": [], "breakdown": [], "forecast": None})
    return out, ctx


def _plans_for(db, user) -> dict:
    t = today()
    out: dict = {}
    for ps in db.scalars(select(PlanSession).where(PlanSession.user_id == user.id, PlanSession.day >= t, PlanSession.day <= t + timedelta(days=1))
                         .order_by(PlanSession.id)):
        out.setdefault(ps.day, []).append(ps)
    return out


def body_battery(db: Session, user: User, days: int = 21) -> dict | None:
    """Body Battery von Garmin, sonst die eigene Schätzung (0–100). series: Morgenwert (value) und Tiefstwert (low) je Tag,
    today: Verlauf von heute in 10-Minuten-Schritten."""
    garmin = _series(db, user, "body_battery", days)
    if garmin:
        return {"series": garmin, "now": garmin[-1]["value"], "source": _src(db, user, "body_battery"), "estimated": False, "today": None}
    ds, _ = _bb_days(db, user, days, plans=_plans_for(db, user))
    if all(x["high"] is None for x in ds):
        return None
    last = ds[-1]
    return {"series": [{"day": x["day"], "value": x["high"], "low": x["low"]} for x in ds],
            "now": last["points"][-1][1] if last["points"] else None, "today": last if last["points"] else None,
            "source": "BodyBase (geschätzt)", "estimated": True}


def screen_battery(db: Session, user: User, day: date | None = None, days: int = 30) -> dict:
    """Eigene Seite der Körperbatterie: Verlauf eines Tages und die letzten Tage als Spanne von morgens bis abends."""
    t = today()
    garmin = _series(db, user, "body_battery", days)
    if garmin:
        return {"date": "Körperbatterie · Garmin", "lead": f"Körperbatterie {round(garmin[-1]['value'])}.", "accent": "Gemessen von Garmin.",
                "facts": [f"Schnitt {round(sum(p['value'] for p in garmin) / len(garmin))}", f"{len(garmin)} Tage"], "estimated": False,
                "days": [{"day": p["day"], "high": round(p["value"]), "low": None} for p in garmin], "curve": None, "source": _src(db, user, "body_battery")}
    plans = _plans_for(db, user)
    ds, ctx = _bb_days(db, user, days, plans=plans)
    sel = day or t
    cur = next((x for x in ds if x["day"] == sel.isoformat()), None)
    if cur is None or not cur["points"]:
        extra, _ = _bb_days(db, user, 1, sel)
        cur = extra[0] if extra and extra[0]["points"] else None
    have = [x for x in ds if x["high"] is not None]
    if not have:
        return {"date": "Körperbatterie", "lead": "Noch keine Körperbatterie.", "accent": "Es fehlen HRV, Ruhepuls oder Schlaf.",
                "facts": [], "estimated": True, "days": [], "curve": None, "source": None}
    last = ds[-1]
    now_v = round(last["points"][-1][1]) if last["points"] else None
    if now_v is not None:
        lead = f"Körperbatterie {now_v}."
        accent = "Voll geladen." if now_v >= 75 else "Genug für heute." if now_v >= 40 else "Bald aufladen."
    else:
        lead, accent = "Körperbatterie", "noch ohne heutige Werte."
    avg_hi = round(sum(x["high"] for x in have) / len(have))
    tomorrow = None
    if last["points"]:
        start = (last.get("forecast") or {}).get("end") or last["end"]
        tomorrow = _bb_tomorrow(ctx, t + timedelta(days=1), tz(), start, plans.get(t + timedelta(days=1), []))
    fc = last.get("forecast")
    return {"date": _date_line(t, "Körperbatterie · geschätzt"), "lead": lead, "accent": accent,
            "facts": [f for f in [f"morgens {last['high']}" if last["high"] else "",
                      f"heute Abend etwa {fc['low']}" if fc and fc.get("low") is not None else f"Schnitt morgens {avg_hi}",
                      f"morgen früh etwa {tomorrow['high']}" if tomorrow else ""] if f],
            "tomorrow": tomorrow,
            "estimated": True, "source": "BodyBase (geschätzt)",
            "days": [{"day": x["day"], "high": x["high"], "low": x["low"]} for x in ds], "curve": cur,
            "model": {"drain_h": BB_DRAIN_H, "charge_h": BB_CHARGE_H, "train": BB_TRAIN}}


# ---------------------------------------------------------------- Gesundheit

def screen_health(db: Session, user: User) -> dict:
    from . import scores
    t = today()
    ctx = scores.Context(db, user, t - timedelta(days=40), t)
    nights = []
    for i in range(6, -1, -1):
        d = t - timedelta(days=i)
        n = ctx.nights.get(d)
        nights.append({"day": d.isoformat(), "asleep": round(n.asleep_min) if n and n.asleep_min else None, "need": ctx.need(d)["need"]})
    last = ctx.nights.get(t) or ctx.nights.get(t - timedelta(days=1))
    sl = ctx.sleep(last.day) if last else None
    hrv = _series(db, user, "hrv", 28)
    rhr = _series(db, user, "resting_hr", 28)
    hrv60, rhr60 = _series(db, user, "hrv", 60), _series(db, user, "resting_hr", 60)
    hb, rb = _baseline(hrv60), _baseline(rhr60)
    resp = _series(db, user, "respiratory_rate", 28)
    skin = _series(db, user, "skin_temp_dev", 28)
    spo2 = _series(db, user, "spo2", 28)
    stress = _series(db, user, "stress", 28)
    battery = body_battery(db, user)
    vo2 = _series(db, user, "vo2max", 365)
    bf = _series(db, user, "body_fat", 180)
    weight = _series(db, user, "weight", 180)
    try:
        from . import bioage
        bio = bioage.compute(db, user, history_months=0)
    except Exception:  # noqa: BLE001
        bio = {"ready": False}
    fit_age = next((f.get("fitness_age") for f in bio.get("factors", []) if f["key"] == "vo2max"), None) if bio.get("ready") else None
    try:
        from . import labs
        lab = labs.overview(db, user)
        lab_out = {"count": len(lab["markers"]), "off": [m["label"] for m in lab["markers"] if m["status"] in ("low", "high")],
                   "day": lab["reports"][0] if lab["reports"] else None} if lab["markers"] else None
    except Exception:  # noqa: BLE001
        lab_out = None

    trend_hrv = (sum(p["value"] for p in hrv[-7:]) / len(hrv[-7:]) - hb) / hb if hrv and hb else 0
    trend_rhr = (sum(p["value"] for p in rhr[-7:]) / len(rhr[-7:]) - rb) if rhr and rb else 0
    if trend_hrv > 0.03 and trend_rhr <= 0:
        lead, accent = "Dein Körper", "passt sich an."
    elif trend_hrv < -0.07 or trend_rhr > 3:
        lead, accent = "Dein Körper", "braucht Erholung."
    else:
        lead, accent = "Dein Körper", "ist im Gleichgewicht."
    facts = []
    if vo2:
        facts.append(f"VO₂max {_num(vo2[-1]['value'], 0)}")
    if fit_age:
        facts.append(f"Fitnessalter {fit_age}")
    if bio.get("ready"):
        facts.append(f"Bio-Alter {_num(bio['bio_age'], 1)}")
    return {
        "date": "Gesundheit · letzte 28 Tage", "lead": lead, "accent": accent, "facts": facts,
        "sleep": ({"asleep": round(last.asleep_min or 0), "deep": last.deep_min, "rem": last.rem_min, "light": last.light_min, "awake": last.awake_min,
                   "efficiency": last.efficiency, "score": sl["value"] if sl else None, "source": providers.name_of(last.source), "day": last.day.isoformat(),
                   "need": ctx.need(last.day)["need"]} if last else None),
        "nights": nights,
        "hrv": {"series": hrv, "baseline": hb, "source": _src(db, user, "hrv")} if hrv else None,
        "resting_hr": {"series": rhr, "baseline": rb, "source": _src(db, user, "resting_hr")} if rhr else None,
        "respiratory_rate": {"series": resp, "source": _src(db, user, "respiratory_rate")} if resp else None,
        "skin_temp": {"series": skin, "source": _src(db, user, "skin_temp_dev")} if skin else None,
        "stress": {"series": stress, "source": _src(db, user, "stress")} if stress else None,
        "body_battery": battery,
        "spo2": {"series": spo2, "source": _src(db, user, "spo2")} if spo2 else None,
        "vo2max": {"value": vo2[-1]["value"], "series": vo2, "fitness_age": fit_age, "source": _src(db, user, "vo2max")} if vo2 else None,
        "body": {"weight": weight, "body_fat": bf, "source": _src(db, user, "weight")} if weight or bf else None,
        "bio_age": {"value": bio["bio_age"], "age": bio["age"], "delta": bio["delta"]} if bio.get("ready") else None,
        "labs": lab_out,
    }


# ---------------------------------------------------------------- Training

def screen_training(db: Session, user: User) -> dict:
    from . import scores
    t = today()
    start = t - timedelta(days=13)
    acts = db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.duplicate_of.is_(None), Activity.day >= start)
                      .order_by(Activity.start.desc())).all()
    mix_acts = db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.duplicate_of.is_(None), Activity.day > t - timedelta(days=28))).all()
    mix = defaultdict(float)
    for a in mix_acts:
        mix[SPORTS.get(a.sport, a.sport)] += (a.moving_s or a.duration_s or 0) / 60
    total = sum(mix.values()) or 1
    ctx = scores.Context(db, user, t - timedelta(days=150), t)
    curve = _load_curve(ctx, t, 90)
    acwr = ctx.acwr(t)
    # längste Ausdauereinheit der 14 Tage mit Pulsverlauf
    long = max((a for a in acts if a.sport not in ("strength", "walk")), key=lambda a: a.moving_s or a.duration_s or 0, default=None)
    hr = None
    if long:
        from .models import HeartRateRaw
        end = long.start + timedelta(seconds=long.duration_s or long.moving_s or 0)
        rows = db.execute(select(HeartRateRaw.ts, HeartRateRaw.bpm).where(HeartRateRaw.user_id == user.id, HeartRateRaw.ts >= long.start,
                                                                         HeartRateRaw.ts <= end).order_by(HeartRateRaw.ts)).all()
        if len(rows) > 10:
            step = max(1, len(rows) // 240)
            hr = {"activity": _activity_row(long), "points": [[round((ts - long.start).total_seconds() / 60, 1), bpm] for ts, bpm in rows[::step]],
                  "avg": round(sum(b for _, b in rows) / len(rows)), "max": max(b for _, b in rows)}
    # Kraft: beste Sätze je Übung der letzten 4 Wochen
    lifts = []
    try:
        from .models import Exercise
        rows = db.execute(select(Exercise.name, func.max(WorkoutSet.kg), func.count(WorkoutSet.id), func.max(Workout.start))
                          .join(Workout, WorkoutSet.workout_id == Workout.id).join(Exercise, WorkoutSet.exercise_id == Exercise.id)
                          .where(Workout.user_id == user.id, Workout.start >= datetime.combine(t - timedelta(days=28), time()), WorkoutSet.kg.isnot(None))
                          .group_by(Exercise.name).order_by(func.count(WorkoutSet.id).desc()).limit(6)).all()
        lifts = [{"name": n, "best_kg": round(w, 1), "sets": c, "last": d.date().isoformat() if d else None} for n, w, c, d in rows if w]
    except Exception:  # noqa: BLE001
        lifts = []
    srcs = sorted({providers.name_of(a.source) for a in acts})
    flag = "hoch" if acwr and acwr > 1.3 else "niedrig" if acwr and acwr < 0.8 else "im Plan"
    return {
        "date": f"Training · {start.day}.{start.month}. bis {t.day}.{t.month}.",
        "lead": f"{len(acts)} Einheiten.", "accent": "Alle erfasst." if acts else "Zeit für die nächste.",
        "facts": [", ".join(sorted({SPORTS.get(a.sport, a.sport) for a in acts})) or "keine Einheiten", " + ".join(srcs) or "keine Quelle",
                  f"Belastung {flag}"],
        "recent": [_activity_row(a) for a in acts[:14]],
        "mix": [{"label": k, "minutes": round(v), "share": round(v / total, 3)} for k, v in sorted(mix.items(), key=lambda x: -x[1])],
        "load": {"curve": curve, "acwr": round(acwr, 2) if acwr else None, "flag": flag},
        "long_hr": hr, "lifts": lifts,
        "weeks": _weekly_volume(db, user, t, 12),
    }


def _weekly_volume(db, user, t, weeks):
    start = t - timedelta(days=t.weekday()) - timedelta(weeks=weeks - 1)
    acts = db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.duplicate_of.is_(None), Activity.day >= start)).all()
    out = []
    for w in range(weeks):
        ws = start + timedelta(weeks=w)
        mins = sum((a.moving_s or a.duration_s or 0) for a in acts if ws <= a.day < ws + timedelta(days=7)) / 60
        out.append({"week": ws.isoformat(), "label": f"KW {ws.isocalendar().week}", "hours": round(mins / 60, 1)})
    return out


# ---------------------------------------------------------------- Ernährung

def screen_nutrition(db: Session, user: User) -> dict:
    t = today()
    goals = (user.prefs or {}).get("goals") or {}
    weight = _series(db, user, "weight", 120)
    w = weight[-1]["value"] if weight else None
    targets = {"protein": goals.get("protein") or (round(w * 1.8) if w else None), "calories_in": goals.get("calories_in"),
               "carbs": goals.get("carbs"), "fat": goals.get("fat") or (round(w * 0.8) if w else None)}
    def day_val(k, d):
        s = daily_series(db, user, k, d, d)
        return round(s[0]["value"]) if s else None
    todayv = {k: day_val(k, t) for k in ("calories_in", "protein", "carbs", "fat", "water")}
    # Einträge von heute (jeder Messwert mit Uhrzeit ist eine Mahlzeit / ein Eintrag)
    lo = datetime.combine(t, time()) - timedelta(hours=2)
    rows = db.execute(select(Sample.ts, Sample.metric, Sample.value, Sample.source).where(
        Sample.user_id == user.id, Sample.metric.in_(["calories_in", "protein", "carbs", "fat"]), Sample.ts >= lo,
        Sample.ts < lo + timedelta(hours=28))).all()
    meals: dict = defaultdict(lambda: {"kcal": 0, "protein": 0, "carbs": 0, "fat": 0})
    zone = tz()
    for ts, m, v, src in rows:
        loc = ts.replace(tzinfo=timezone.utc).astimezone(zone)
        if loc.date() != t:
            continue
        key = (loc.strftime("%H:%M"), src)
        meals[key][{"calories_in": "kcal"}.get(m, m)] += v
    log = [{"time": k[0], "source": providers.name_of(k[1]), **{x: round(y) for x, y in v.items()}} for k, v in sorted(meals.items())]
    hist = []
    for i in range(13, -1, -1):
        d = t - timedelta(days=i)
        hist.append({"day": d.isoformat(), "protein": day_val("protein", d), "calories_in": day_val("calories_in", d),
                     "calories_out": day_val("total_energy", d)})
    p, pt = todayv["protein"], targets["protein"]
    if p is None:
        lead, accent = "Noch nichts", "eingetragen heute."
    elif pt and p >= pt:
        lead, accent = "Eiweiß erreicht.", f"{p} von {pt} g."
    elif pt:
        lead, accent = "Eiweiß offen.", f"Noch {pt - p} g bis {pt} g."
    else:
        lead, accent = f"{p} g Eiweiß.", "Ziel noch festlegen."
    logged = len([h for h in hist if h["calories_in"]])
    return {"date": _date_line(t, "Ernährung"), "lead": lead, "accent": accent,
            "facts": [f"{len(log)} Einträge heute", f"{logged} von 14 Tagen erfasst", _src(db, user, "calories_in") or "keine Quelle"],
            "today": todayv, "targets": targets, "targets_custom": bool(goals.get("protein")), "log": log, "history": hist, "weight": w}


# ---------------------------------------------------------------- Quellen

def screen_sources(db: Session, user: User) -> dict:
    t = today()
    since = t - timedelta(days=89)
    conns = db.scalars(select(Connection).where(Connection.user_id == user.id)).all()
    cov = defaultdict(dict)
    for src, metric, n in db.execute(select(Sample.source, Sample.metric, func.count(distinct(Sample.day))).where(
            Sample.user_id == user.id, Sample.day >= since).group_by(Sample.source, Sample.metric)).all():
        cov[src][metric] = n
    for src, n in db.execute(select(Activity.source, func.count(distinct(Activity.day))).where(
            Activity.user_id == user.id, Activity.day >= since).group_by(Activity.source)).all():
        cov[src]["workouts"] = n
    for src, n in db.execute(select(SleepSession.source, func.count(distinct(SleepSession.day))).where(
            SleepSession.user_id == user.id, SleepSession.day >= since).group_by(SleepSession.source)).all():
        cov[src]["sleep"] = n
    from .metrics import METRICS
    label = {k: m.label for k, m in METRICS.items()} | {"workouts": "Trainings", "sleep": "Schlaf"}
    keys = ["steps", "resting_hr", "hrv", "sleep", "workouts", "weight", "vo2max", "calories_in"]
    lead_of = {}
    for k in ["steps", "resting_hr", "hrv", "sleep_duration", "weight", "vo2max", "calories_in", "body_fat", "spo2", "respiratory_rate"]:
        order = priority_for(user, k)
        have = [s for s in cov if cov[s].get(k)]
        if have:
            best = min(have, key=lambda s: rank(order, s))
            lead_of.setdefault(best, []).append(label.get(k, k))
    srcs = {c.provider for c in conns} | set(cov)
    srcs.discard("bodybase")
    out = []
    for s in sorted(srcs, key=lambda s: -sum(cov.get(s, {}).values())):
        c = next((c for c in conns if c.provider == s), None)
        rows = sorted(((label.get(k, k), n) for k, n in cov.get(s, {}).items() if k in keys or n >= 20), key=lambda x: -x[1])[:4]
        pv = providers.get(s)
        out.append({"key": s, "name": providers.name_of(s), "logo": {"color": pv.color, "initials": pv.initials or pv.name[:2]} if pv else None, "status": (c.status if c else "ok") if (c is None or c.enabled) else "off",
                    "synced": (c.last_success_at.isoformat() + "Z") if c and c.last_success_at else None,
                    "leads": lead_of.get(s, []), "coverage": [{"label": a, "days": n} for a, n in rows], "error": c.last_error if c and c.status in ("error", "auth") else None})
    total = {}
    for k in keys:
        days = 0
        if k == "workouts":
            days = db.scalar(select(func.count(distinct(Activity.day))).where(Activity.user_id == user.id, Activity.day >= since)) or 0
        elif k == "sleep":
            days = db.scalar(select(func.count(distinct(SleepSession.day))).where(SleepSession.user_id == user.id, SleepSession.day >= since)) or 0
        else:
            days = db.scalar(select(func.count(distinct(Sample.day))).where(Sample.user_id == user.id, Sample.metric == k, Sample.day >= since)) or 0
        total[label.get(k, k)] = days
    active = [o for o in out if o["status"] in ("ok", "pending")]
    return {"date": f"Quellen · Stand {t.day}.{t.month}.", "lead": f"{len(out)} Quellen.", "accent": "Eine Ansicht.",
            "facts": ["alle aktiv" if len(active) == len(out) else f"{len(active)} von {len(out)} aktiv", "zusammengeführt von BodyBase", "Tage mit Daten, letzte 90"],
            "sources": out, "coverage": [{"label": k, "days": v, "share": round(v / 90, 2)} for k, v in total.items()]}


# ---------------------------------------------------------------- Plan

def screen_plan(db: Session, user: User, week: date | None = None) -> dict:
    t = today()
    races = db.scalars(select(Race).where(Race.user_id == user.id, Race.day >= t - timedelta(days=30)).order_by(Race.day)).all()
    a_race = next((r for r in races if r.priority == "A" and r.day >= t), None) or next((r for r in races if r.day >= t), None)
    block = None
    if a_race:
        start = min(t, max(a_race.day - timedelta(weeks=24), a_race.created_at.date() if a_race.created_at else t))
        weeks_total = max(1, math.ceil((a_race.day - start).days / 7))
        phases = []
        bounds = [("Basis", start, a_race.day - timedelta(weeks=14)), ("Aufbau", a_race.day - timedelta(weeks=14), a_race.day - timedelta(weeks=6)),
                  ("Spezifisch", a_race.day - timedelta(weeks=6), a_race.day - timedelta(weeks=2)), ("Tapering", a_race.day - timedelta(weeks=2), a_race.day)]
        for name, s, e in bounds:
            s2 = max(s, start)
            if e > s2:
                phases.append({"name": name, "start": s2.isoformat(), "end": e.isoformat()})
        cur = next((p["name"] for p in phases if p["start"] <= t.isoformat() < p["end"]), phases[0]["name"] if phases else None)
        block = {"start": start.isoformat(), "end": a_race.day.isoformat(), "weeks": weeks_total, "week_now": min(weeks_total, (t - start).days // 7 + 1),
                 "today": t.isoformat(), "phases": phases, "current": cur,
                 "markers": [{"day": r.day.isoformat(), "name": r.name, "priority": r.priority} for r in races if r.day >= t]}
    ws = week or (t - timedelta(days=t.weekday()))
    sess = db.scalars(select(PlanSession).where(PlanSession.user_id == user.id, PlanSession.day >= ws, PlanSession.day < ws + timedelta(days=7))
                      .order_by(PlanSession.day, PlanSession.id)).all()
    acts = db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.duplicate_of.is_(None), Activity.day >= ws,
                                             Activity.day < ws + timedelta(days=7))).all()
    days = []
    for i in range(7):
        d = ws + timedelta(days=i)
        done_sports = {a.sport for a in acts if a.day == d}
        days.append({"day": d.isoformat(), "label": ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"][i], "today": d == t,
                     "sessions": [{"id": s.id, "sport": s.sport, "sport_label": SPORTS.get(s.sport, s.sport), "title": s.title, "details": s.details,
                                   "minutes": s.minutes, "done": s.sport in done_sports} for s in sess if s.day == d],
                     "done": [_activity_row(a) for a in acts if a.day == d]})
    # Zonen aus den eigenen Werten
    zones = []
    try:
        from . import performance
        est = performance.estimate(db, user)
        if est.get("ftp"):
            f = est["ftp"]
            zones.append({"label": "FTP Rad", "value": f"{f} W", "sub": f"{est['wkg']} W/kg" if est.get("wkg") else None,
                          "zones": [["Z1", 0, round(f * .55)], ["Z2", round(f * .56), round(f * .75)], ["Z3", round(f * .76), round(f * .9)],
                                    ["Z4", round(f * .91), round(f * 1.05)], ["Z5", round(f * 1.06), round(f * 1.2)]]})
    except Exception:  # noqa: BLE001
        pass
    from . import scores
    ctx = scores.Context(db, user, t - timedelta(days=60), t)
    hm, hr0 = ctx.hr_max, ctx.hr_rest
    if hm:
        lthr = round(hr0 + 0.85 * (hm - hr0))
        zones.append({"label": "Schwellenpuls", "value": f"{lthr} bpm", "sub": f"max {round(hm)} · Ruhe {round(hr0)}",
                      "zones": [[f"Z{i + 1}", round(hr0 + lo * (hm - hr0)), round(hr0 + hi * (hm - hr0))]
                                for i, (lo, hi) in enumerate([(.5, .6), (.6, .7), (.7, .8), (.8, .9), (.9, 1.0)])]})
    if a_race:
        lead, accent = f"{a_race.goal or a_race.name}", f"bei {a_race.name}." if a_race.goal else f"in {(a_race.day - t).days} Tagen."
        facts = [f"{a_race.day.strftime('%d.%m.%Y')}, noch {(a_race.day - t).days} Tage", f"Woche {block['week_now']} von {block['weeks']}", f"Phase {block['current']}"]
    else:
        lead, accent, facts = "Noch kein Ziel.", "Trag dein nächstes Rennen ein.", ["Rennen mit Datum und Zielzeit", "Phasen rechnen sich selbst", "Wochenplan dazu"]
    return {"date": f"Plan · {len(races)} Rennen", "lead": lead, "accent": accent, "facts": [f for f in facts if f],
            "races": [_race_out(r, t) for r in races], "block": block, "sports": SPORTS, "week": {"start": ws.isoformat(), "days": days}, "zones": zones}


# ---------------------------------------------------------------- Gedächtnis

def screen_brain(db: Session, user: User) -> dict:
    """Alles, was BodyBase über dich weiß, als Punktwolke: Einheiten, Krafttrainings, Rennen, Blutwerte und Notizen."""
    t = today()
    nodes, links = [], []
    idx = {}

    def add(key, kind, label, day=None):
        idx[key] = len(nodes)
        nodes.append({"id": key, "kind": kind, "label": label, "day": day})
        return idx[key]

    acts = db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.duplicate_of.is_(None), Activity.day > t - timedelta(days=730))
                      .order_by(Activity.start)).all()[-1200:]
    prev_by_sport = {}
    by_day = defaultdict(list)
    for a in acts:
        i = add(f"a{a.id}", "training", f"{a.name or SPORTS.get(a.sport, a.sport)} · {a.day.strftime('%d.%m.%y')}", a.day.isoformat())
        if a.sport in prev_by_sport:
            links.append([prev_by_sport[a.sport], i])
        prev_by_sport[a.sport] = i
        by_day[a.day].append(i)
    wos = db.scalars(select(Workout).where(Workout.user_id == user.id).order_by(Workout.start)).all()[-400:]
    prev = None
    for w in wos:
        i = add(f"w{w.id}", "kraft", f"{w.name or 'Krafttraining'} · {w.start.strftime('%d.%m.%y')}", w.start.date().isoformat())
        if prev is not None:
            links.append([prev, i])
        prev = i
        by_day[w.start.date()].append(i)
    for d, ids in by_day.items():
        for a, b in zip(ids, ids[1:]):
            links.append([a, b])
    races = db.scalars(select(Race).where(Race.user_id == user.id)).all()
    for r in races:
        i = add(f"r{r.id}", "plan", f"{r.name} · {r.day.strftime('%d.%m.%y')}", r.day.isoformat())
        near = [j for d, ids in by_day.items() if abs((d - r.day).days) <= 3 for j in ids]
        links += [[i, j] for j in near[:6]]
    notes = db.scalars(select(Note).where(Note.user_id == user.id).order_by(Note.created_at)).all()
    for n in notes:
        i = add(f"n{n.id}", "notiz", n.text[:80], n.created_at.date().isoformat())
        day_ids = by_day.get(n.created_at.date(), [])
        links += [[i, j] for j in day_ids[:4]]
    try:
        from . import labs
        for d in labs.overview(db, user)["reports"]:
            add(f"lab{d}", "blut", f"Blutbild · {d}", d)
    except Exception:  # noqa: BLE001
        pass
    counts = defaultdict(int)
    for n in nodes:
        counts[n["kind"]] += 1
    first = min((n["day"] for n in nodes if n["day"]), default=None)
    remembers = [{"id": n.id, "kind": n.kind, "text": n.text, "day": n.created_at.date().isoformat()} for n in reversed(notes)]
    return {"date": "Gedächtnis · alles, was BodyBase weiß", "lead": f"{_num(len(nodes))} Einträge.", "accent": "Ein Mensch.",
            "facts": [f"jede Einheit seit {datetime.fromisoformat(first).strftime('%m/%Y')}" if first else "noch keine Einheiten",
                      f"{counts['notiz']} Notizen", f"{len(races)} Rennen"],
            "nodes": nodes, "links": links, "counts": dict(counts), "remembers": remembers}
