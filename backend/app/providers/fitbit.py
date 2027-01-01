"""Fitbit und Pixel Watch über die Google Health API (Nachfolger der Fitbit Web API, die im Herbst 2026 abgeschaltet wurde).

Eine Schnittstelle für alles: GET https://health.googleapis.com/v4/users/me/dataTypes/{typ}/dataPoints mit Filter,
dazu dailyRollUp für Tagessummen und exportExerciseTcx für GPS-Strecken. Schema laut Discovery-Dokument (health v4).

Für den eigenen Server reicht ein eigenes Google-Cloud-Projekt ohne Prüfung durch Google (bis 100 Nutzer).
Damit die Anmeldung nicht nach 7 Tagen abläuft, muss die App in der Cloud Console „in Produktion“ stehen.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta

from .. import tracks
from ..store import ActivityIn, SleepIn
from ..timeutil import parse_iso, utcnow
from .base import Field, OAuthSpec, Provider, SyncError, iso_duration_s, num

API = "https://health.googleapis.com/v4/users/me"
SCOPE = "https://www.googleapis.com/auth/googlehealth."
SCOPES = [SCOPE + s for s in ("activity_and_fitness.readonly", "health_metrics_and_measurements.readonly", "sleep.readonly",
                              "location.readonly", "profile.readonly")]
# Daten aus Health Connect, Apple Health und Google Fit, die Google mit ausliefert, kommen bei BodyBase schon über die
# Sync-App (Health Connect) an – sonst stünden sie doppelt da
FOREIGN = {"HEALTH_CONNECT", "HEALTH_KIT", "FIT"}
STAGE = {"DEEP": "deep", "REM": "rem", "LIGHT": "light", "AWAKE": "awake", "ASLEEP": "light", "RESTLESS": "awake"}

# Tageswerte: Datentyp, Feld, Messgröße, Umrechnung
DAILY = [
    ("daily-resting-heart-rate", "dailyRestingHeartRate", "beatsPerMinute", "resting_hr", None),
    ("daily-heart-rate-variability", "dailyHeartRateVariability", "averageHeartRateVariabilityMilliseconds", "hrv", None),
    ("daily-oxygen-saturation", "dailyOxygenSaturation", "averagePercentage", "spo2", None),
    ("daily-respiratory-rate", "dailyRespiratoryRate", "breathsPerMinute", "respiratory_rate", None),
    ("daily-vo2-max", "dailyVo2Max", "vo2Max", "vo2max", None),
]
# Tagessummen über dailyRollUp: Datentyp, Feld, Wert, Messgröße, Umrechnung, längster Zeitraum je Anfrage
ROLLUP = [
    ("steps", "steps", "countSum", "steps", None, 90),
    ("distance", "distance", "millimetersSum", "distance", lambda v: v / 1e6, 90),
    ("floors", "floors", "countSum", "floors", None, 90),
    ("active-energy-burned", "activeEnergyBurned", "kcalSum", "active_energy", None, 90),
    ("total-calories", "totalCalories", "kcalSum", "total_energy", None, 14),
]


def snake(data_type: str) -> str:
    return data_type.replace("-", "_")


def gdate(d: dict | None) -> date | None:
    """{year, month, day} -> date."""
    try:
        return date(int(d["year"]), int(d["month"]), int(d["day"]))
    except (TypeError, KeyError, ValueError):
        return None


def civil(d: date) -> dict:
    return {"date": {"year": d.year, "month": d.month, "day": d.day}}


def point_id(p: dict) -> str | None:
    name = p.get("name") or p.get("dataPointName") or ""
    return name.rsplit("/", 1)[-1] or None


def foreign(p: dict) -> bool:
    return ((p.get("dataSource") or {}).get("platform") or "") in FOREIGN


def rfc(dt: datetime) -> str:
    return dt.replace(microsecond=0).isoformat() + "Z"


class Fitbit(Provider):
    key = "fitbit"
    name = "Fitbit / Google Health"
    color = "#00b0b9"
    initials = "Fb"
    website = "https://developers.google.com/health"
    delivers = ["activity", "sleep", "heart", "body", "workouts"]
    summary = ("Fitbit und Pixel Watch über die Google Health API: Puls über den ganzen Tag, Schlafphasen, HRV, SpO₂, "
               "Atemfrequenz, Hauttemperatur, VO₂max, Schritte, Trainings mit GPS-Strecke.")
    setup = ["Auf „Verbinden“ klicken, mit dem Google-Konto anmelden, in dem die Fitbit-Daten liegen, und alle Bereiche erlauben.",
             "Google warnt, dass die App nicht überprüft ist: Das ist deine eigene App – über „Erweitert“ fortfahren."]
    app_setup = [
        "In der Google Cloud Console (console.cloud.google.com) ein Projekt anlegen und die „Google Health API“ aktivieren.",
        "Unter „Google Auth Platform“ → Zielgruppe: Nutzertyp „Extern“, dein Google-Konto als Testnutzer eintragen.",
        "Danach „App veröffentlichen“ (Status „In Produktion“) – sonst läuft die Anmeldung alle 7 Tage ab. Eine Prüfung durch Google ist für bis zu 100 Nutzer nicht nötig.",
        "Unter „Datenzugriff“ die Bereiche googlehealth.activity_and_fitness.readonly, health_metrics_and_measurements.readonly, "
        "sleep.readonly, location.readonly und profile.readonly hinzufügen.",
        "Unter „Clients“ einen OAuth-Client vom Typ „Webanwendung“ anlegen und die unten angezeigte Rücksprung-Adresse als autorisierte Weiterleitungs-URI eintragen.",
        "Client-ID und Clientschlüssel hier eintragen.",
    ]
    app_fields = [Field("client_id", "OAuth-Client-ID"), Field("client_secret", "Clientschlüssel", "password", secret=True)]
    oauth = OAuthSpec(
        "https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token", SCOPES,
        pkce=True, extra_authorize={"access_type": "offline", "prompt": "consent"},
    )
    note = ("Seit November 2026 läuft Fitbit nur noch über die Google Health API. Bestehende Fitbit-Verbindungen müssen "
            "einmal neu verbunden werden (neue Zugangsdaten aus der Google Cloud Console). Der Puls über den Tag wird beim "
            "ersten Abgleich für die letzten 14 Tage geholt, danach laufend.")
    has_tracks = True
    track_budget = 60  # TCX-Exporte je Abgleich: ältere Strecken kommen so in wenigen Durchläufen nach
    hr_history_days = 14

    # ---------- Zugang ----------

    def after_token(self, ctx, token):
        try:
            devs = (ctx.get(f"{API}/pairedDevices") or {}).get("pairedDevices") or []
            names = [d.get("deviceType") or d.get("deviceVersion") for d in devs]
            names = [n for n in names if n]
            return ", ".join(names) or "Google Health"
        except Exception:  # noqa: BLE001
            return "Google Health"

    # ---------- Abfragen ----------

    def _list(self, ctx, data_type: str, flt: str, page_size: int = 1000, limit_pages: int = 200):
        """Alle Datenpunkte eines Typs im Filter, Seite für Seite."""
        token = None
        for _ in range(limit_pages):
            params = {"filter": flt, "pageSize": page_size}
            if token:
                params["pageToken"] = token
            data = ctx.get(f"{API}/dataTypes/{data_type}/dataPoints", params=params) or {}
            yield from data.get("dataPoints") or []
            token = data.get("nextPageToken")
            if not token:
                return

    def _rollup(self, ctx, data_type: str, start: date, end: date):
        """Tagessummen (end exklusiv), nur vom Fitbit bzw. der Pixel Watch selbst (google-wearables) – „google-sources“
        enthielte auch Health Connect. Lehnt die API das für einen Typ ab, ohne Einschränkung."""
        token = None
        family = True
        for _ in range(20):
            body = {"range": {"start": civil(start), "end": civil(end)}, "windowSizeDays": 1}
            if family:
                body["dataSourceFamily"] = "users/me/dataSourceFamilies/google-wearables"
            if token:
                body["pageToken"] = token
            try:
                data = ctx.post(f"{API}/dataTypes/{data_type}/dataPoints:dailyRollUp", json=body) or {}
            except SyncError as err:
                if family and "400" in str(err) and "dataSourceFamily" in str(err):
                    family = False
                    continue
                raise
            yield from data.get("rollupDataPoints") or []
            token = data.get("nextPageToken")
            if not token:
                return

    def _windows(self, ctx, days: int):
        start = ctx.since_date
        end = ctx.until_date + timedelta(days=1)
        while start < end:
            stop = min(end, start + timedelta(days=days))
            yield start, stop
            start = stop

    # ---------- Abgleich ----------

    def sync(self, ctx):
        w = ctx.writer
        a, b = ctx.since_date.isoformat(), (ctx.until_date + timedelta(days=1)).isoformat()

        # Tagessummen
        for dtype, field, key, metric, conv, span in ROLLUP:
            try:
                for s, e in self._windows(ctx, span):
                    for p in self._rollup(ctx, dtype, s, e):
                        d = gdate((p.get("civilStartTime") or {}).get("date"))
                        v = num((p.get(field) or {}).get(key))
                        if d and v is not None:
                            w.daily(metric, d, conv(v) if conv else v)
            except SyncError as err:
                if "400" in str(err) or "404" in str(err):  # Datentyp für dieses Gerät nicht verfügbar
                    continue
                raise
        self._active_minutes(ctx)

        # Tageswerte
        for dtype, field, key, metric, conv in DAILY:
            for p in self._list(ctx, dtype, f'{snake(dtype)}.date >= "{a}" AND {snake(dtype)}.date < "{b}"'):
                if foreign(p):
                    continue
                x = p.get(field) or {}
                d, v = gdate(x.get("date")), num(x.get(key))
                if d and v is not None:
                    w.daily(metric, d, conv(v) if conv else v)
        for p in self._list(ctx, "daily-sleep-temperature-derivations",
                            f'daily_sleep_temperature_derivations.date >= "{a}" AND daily_sleep_temperature_derivations.date < "{b}"'):
            x = p.get("dailySleepTemperatureDerivations") or {}
            night, base = num(x.get("nightlyTemperatureCelsius")), num(x.get("baselineTemperatureCelsius"))
            if night is not None and base is not None and not foreign(p):
                w.daily("skin_temp_dev", gdate(x.get("date")), night - base)

        # Gewicht und Körperfett (Fitbit-Waage oder von Hand im Fitbit-Konto)
        lo, hi = rfc(ctx.since), rfc(ctx.until + timedelta(days=1))
        for p in self._list(ctx, "weight", f'weight.sample_time.physical_time >= "{lo}" AND weight.sample_time.physical_time < "{hi}"'):
            x = p.get("weight") or {}
            g = num(x.get("weightGrams"))
            if g and not foreign(p):
                w.sample("weight", parse_iso((x.get("sampleTime") or {}).get("physicalTime")), g / 1000)
        for p in self._list(ctx, "body-fat", f'body_fat.sample_time.physical_time >= "{lo}" AND body_fat.sample_time.physical_time < "{hi}"'):
            x = p.get("bodyFat") or {}
            if not foreign(p):
                w.sample("body_fat", parse_iso((x.get("sampleTime") or {}).get("physicalTime")), x.get("percentage"))

        # Schlaf mit Phasen (höchstens 25 je Seite)
        for p in self._list(ctx, "sleep", f'sleep.interval.end_time >= "{lo}" AND sleep.interval.end_time < "{hi}"', page_size=25):
            if not foreign(p):
                s = map_sleep(p)
                if s:
                    w.sleep(s)

        # Trainings (höchstens 25 je Seite)
        for p in self._list(ctx, "exercise", f'exercise.interval.civil_start_time >= "{a}" AND exercise.interval.civil_start_time < "{b}"',
                            page_size=25):
            if not foreign(p):
                act = map_activity(p)
                if act:
                    w.activity(act)

        # Puls über den ganzen Tag (etwa alle 5 Sekunden, bis 10 000 Werte je Seite)
        self._heart_rate(ctx)

    def _active_minutes(self, ctx) -> None:
        """Aktive Minuten: mittel + hoch (wie bei WHOOP und Garmin), höchstens 14 Tage je Anfrage."""
        try:
            for s, e in self._windows(ctx, 14):
                for p in self._rollup(ctx, "active-minutes", s, e):
                    d = gdate((p.get("civilStartTime") or {}).get("date"))
                    rows = (p.get("activeMinutes") or {}).get("activeMinutesRollupByActivityLevel") or []
                    total = sum(num(r.get("activeMinutesSum")) or 0 for r in rows if r.get("activityLevel") in ("MODERATE", "VIGOROUS"))
                    if d and rows:
                        ctx.writer.daily("active_minutes", d, total)
        except SyncError as err:
            if "400" not in str(err) and "404" not in str(err):
                raise

    def _heart_rate(self, ctx) -> None:
        days = int(ctx.config.get("hr_history_days") or self.hr_history_days)
        start = max(ctx.since, utcnow() - timedelta(days=days)).replace(minute=0, second=0, microsecond=0)
        end = ctx.until + timedelta(minutes=5)
        t = start
        while t < end:
            stop = min(end, t + timedelta(days=1))
            flt = f'heart_rate.sample_time.physical_time >= "{rfc(t)}" AND heart_rate.sample_time.physical_time < "{rfc(stop)}"'
            for p in self._list(ctx, "heart-rate", flt, page_size=10000, limit_pages=10):
                if foreign(p):
                    continue
                x = p.get("heartRate") or {}
                ctx.writer.sample("heart_rate", parse_iso((x.get("sampleTime") or {}).get("physicalTime")), x.get("beatsPerMinute"))
            t = stop

    # ---------- GPS-Strecke ----------

    def track(self, ctx, row):
        d = row.details or {}
        if d.get("gps") is False:
            return None
        name = d.get("gh_name") or f"users/me/dataTypes/exercise/dataPoints/{row.source_id}"
        data = None
        for url in (f"https://health.googleapis.com/v4/{name}:exportExerciseTcx",
                    f"https://health.googleapis.com/download/v4/{name}:exportExerciseTcx"):
            data = tracks.download(ctx, url, params={"alt": "media"})
            if data:
                break
        if data and data.lstrip()[:1] == b"{":  # JSON-Antwort mit tcxData
            import json
            try:
                data = (json.loads(data).get("tcxData") or "").encode()
            except ValueError:
                data = None
        return tracks.from_file("google-health.tcx", data) if data else None


# ---------- Umwandlung ----------

def map_sleep(p: dict) -> SleepIn | None:
    s = p.get("sleep") or {}
    iv = s.get("interval") or {}
    start, end = parse_iso(iv.get("startTime")), parse_iso(iv.get("endTime"))
    sid = point_id(p)
    if not sid or not start or not end:
        return None
    summ = s.get("summary") or {}
    by = {}
    for st in summ.get("stagesSummary") or []:
        k = STAGE.get(st.get("type"))
        if k:
            by[k] = by.get(k, 0) + (num(st.get("minutes")) or 0)
    stages = []
    for st in s.get("stages") or []:
        k = STAGE.get(st.get("type"))
        a, b = parse_iso(st.get("startTime")), parse_iso(st.get("endTime"))
        if k and a and b and b > a:
            stages.append([a, b, k])
            if not summ.get("stagesSummary"):
                by[k] = by.get(k, 0) + (b - a).total_seconds() / 60
    asleep = num(summ.get("minutesAsleep"))
    in_period = num(summ.get("minutesInSleepPeriod"))
    meta = s.get("metadata") or {}
    has_stages = s.get("type") == "STAGES"
    return SleepIn(
        source_id=sid, start=start, end=end, asleep_min=asleep,
        deep_min=by.get("deep") if has_stages else None, rem_min=by.get("rem") if has_stages else None,
        light_min=by.get("light") if has_stages else None,
        awake_min=num(summ.get("minutesAwake")) if summ.get("minutesAwake") is not None else by.get("awake"),
        efficiency=round(asleep / in_period * 100) if asleep and in_period else None,
        nap=bool(meta.get("nap")) or meta.get("mainSleep") is False,
        stages=stages or None,
    )


def map_activity(p: dict) -> ActivityIn | None:
    e = p.get("exercise") or {}
    iv = e.get("interval") or {}
    start, end = parse_iso(iv.get("startTime")), parse_iso(iv.get("endTime"))
    sid = point_id(p)
    if not sid or not start:
        return None
    m = e.get("metricsSummary") or {}
    raw = (e.get("exerciseType") or "").replace("_", " ").title() or None
    dist = num(m.get("distanceMillimeters"))
    gps = (e.get("exerciseMetadata") or {}).get("hasGps")
    return ActivityIn(
        source_id=sid, start=start, sport_raw=raw, name=e.get("displayName") or raw,
        duration_s=(end - start).total_seconds() if end else None,
        moving_s=iso_duration_s(e.get("activeDuration")) if (e.get("activeDuration") or "").startswith("P")
        else num(str(e.get("activeDuration") or "").rstrip("s")),
        distance_m=dist / 1000 if dist else None,
        elevation_m=(num(m.get("elevationGainMillimeters")) or 0) / 1000 or None,
        calories=num(m.get("caloriesKcal")),
        avg_hr=num(m.get("averageHeartRateBeatsPerMinute")),
        details={"gps": bool(gps), "gh_name": p.get("name")} if p.get("name") else {"gps": bool(gps)},
    )
