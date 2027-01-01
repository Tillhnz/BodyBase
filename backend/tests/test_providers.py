"""Anbieter mit nachgebildeten API-Antworten: prüft Abfragen, Umrechnungen und das Speichern."""
import json
from datetime import timedelta

import httpx
from sqlalchemy import select

from conftest import make_ctx

from app import providers
from app.models import Activity, Sample, SleepSession


def _app_today():
    """Kalendertag in der Zeitzone der App (nicht des Testrechners)."""
    from app.timeutil import today
    return today()


TODAY = _app_today()
D1 = (TODAY - timedelta(days=1)).isoformat()


def json_response(data, status=200):
    return httpx.Response(status, json=data)


def samples(db, user, metric):
    return db.scalars(select(Sample).where(Sample.user_id == user.id, Sample.metric == metric).order_by(Sample.ts)).all()


def test_strava_refreshes_token_and_maps(db, user):
    calls = []

    def handler(req: httpx.Request):
        calls.append(req.url.path)
        if req.url.path == "/oauth/token":
            return json_response({"access_token": "new", "refresh_token": "ref2", "expires_at": 9999999999})
        if req.headers["Authorization"] == "Bearer tok":
            return json_response({"message": "expired"}, 401)
        if req.url.params.get("page") == "1":
            return json_response([{"id": 1, "name": "Abendrunde", "sport_type": "Ride", "start_date": f"{D1}T17:00:00Z",
                                   "elapsed_time": 3700, "moving_time": 3600, "distance": 30500.0, "total_elevation_gain": 210,
                                   "average_heartrate": 135.2, "kilojoules": 750, "map": {"summary_polyline": "abc"}}])
        return json_response([])
    p = providers.get("strava")
    ctx = make_ctx(db, user, p, handler)
    p.sync(ctx)
    ctx.writer.flush()
    assert "/oauth/token" in calls
    assert ctx.auth["access_token"] == "new" and ctx.auth["refresh_token"] == "ref2"
    a = db.scalar(select(Activity).where(Activity.user_id == user.id))
    assert a.sport == "ride" and a.distance_m == 30500 and a.calories == 750 and a.polyline == "abc"


def test_withings_measures_and_sleep(db, user):
    def handler(req: httpx.Request):
        body = dict(httpx.QueryParams(req.content.decode()))
        action = body.get("action")
        if action == "getmeas":
            return json_response({"status": 0, "body": {"measuregrps": [{"date": 1761894000, "measures": [
                {"value": 80450, "type": 1, "unit": -3}, {"value": 195, "type": 6, "unit": -1}, {"value": 121, "type": 10, "unit": 0}]}]}})
        if action == "getactivity":
            return json_response({"status": 0, "body": {"activities": [{"date": D1, "steps": 9123, "distance": 6400, "calories": 410,
                                                                         "totalcalories": 2500, "moderate": 1200, "intense": 600}]}})
        if action == "getsummary":
            return json_response({"status": 0, "body": {"series": [{"id": 5, "startdate": 1761868800, "enddate": 1761895800, "data": {
                "deepsleepduration": 5400, "remsleepduration": 6000, "lightsleepduration": 13800, "wakeupduration": 1800,
                "sleep_score": 81, "sleep_efficiency": 0.92, "rr_average": 14}}]}})
        return json_response({"status": 0, "body": {"series": []}})
    p = providers.get("withings")
    ctx = make_ctx(db, user, p, handler)
    p.sync(ctx)
    ctx.writer.flush()
    assert samples(db, user, "weight")[0].value == 80.45
    assert samples(db, user, "body_fat")[0].value == 19.5
    assert samples(db, user, "bp_systolic")[0].value == 121
    assert samples(db, user, "steps")[0].value == 9123
    assert samples(db, user, "active_minutes")[0].value == 30
    s = db.scalar(select(SleepSession).where(SleepSession.user_id == user.id))
    assert s.deep_min == 90 and s.efficiency == 92 and s.asleep_min == 420
    assert samples(db, user, "sleep_duration")[0].value == 420


def test_oura_pagination_and_sleep(db, user):
    pages = {"n": 0}

    def handler(req: httpx.Request):
        ep = req.url.path.rsplit("/", 1)[-1]
        if ep == "daily_readiness":
            if not req.url.params.get("next_token"):
                return json_response({"data": [{"day": D1, "score": 77, "temperature_deviation": 0.1}], "next_token": "p2"})
            pages["n"] += 1
            return json_response({"data": [{"day": TODAY.isoformat(), "score": 80}], "next_token": None})
        if ep == "sleep":
            return json_response({"data": [{"id": "s1", "day": D1, "type": "long_sleep", "bedtime_start": f"{D1}T00:10:00+02:00",
                                            "bedtime_end": f"{D1}T07:40:00+02:00", "total_sleep_duration": 25200,
                                            "deep_sleep_duration": 4800, "rem_sleep_duration": 6000, "light_sleep_duration": 14400,
                                            "awake_time": 1800, "average_hrv": 61, "lowest_heart_rate": 51, "average_breath": 14.5}]})
        if ep == "daily_sleep":
            return json_response({"data": [{"day": D1, "score": 85}]})
        return json_response({"data": []})
    p = providers.get("oura")
    ctx = make_ctx(db, user, p, handler)
    p.sync(ctx)
    ctx.writer.flush()
    assert [s.value for s in samples(db, user, "readiness")] == [77, 80]
    assert samples(db, user, "hrv")[0].value == 61
    assert samples(db, user, "resting_hr")[0].value == 51
    s = db.scalar(select(SleepSession).where(SleepSession.user_id == user.id))
    assert s.score == 85 and s.asleep_min == 420


def test_whoop(db, user):
    def handler(req: httpx.Request):
        path = req.url.path
        if path.endswith("/recovery"):
            return json_response({"records": [{"score_state": "SCORED", "created_at": f"{D1}T06:00:00Z", "score": {
                "recovery_score": 66, "resting_heart_rate": 53, "hrv_rmssd_milli": 71.2, "spo2_percentage": 96.5}}], "next_token": None})
        if path.endswith("/activity/sleep"):
            return json_response({"records": [{"id": "abc", "score_state": "SCORED", "nap": False, "start": f"{D1}T00:00:00Z",
                                               "end": f"{D1}T07:30:00Z", "score": {"stage_summary": {
                                                   "total_slow_wave_sleep_time_milli": 5400000, "total_rem_sleep_time_milli": 6000000,
                                                   "total_light_sleep_time_milli": 13800000, "total_awake_time_milli": 1800000},
                                                   "sleep_performance_percentage": 88, "respiratory_rate": 15.1}}]})
        if path.endswith("/activity/workout"):
            return json_response({"records": [{"id": "w1", "score_state": "SCORED", "sport_name": "running", "start": f"{D1}T17:00:00Z",
                                               "end": f"{D1}T17:45:00Z", "score": {"strain": 12.3, "kilojoule": 2092,
                                                                                    "average_heart_rate": 150, "distance_meter": 8000}}]})
        return json_response({"records": []})
    p = providers.get("whoop")
    ctx = make_ctx(db, user, p, handler)
    p.sync(ctx)
    ctx.writer.flush()
    assert samples(db, user, "recovery")[0].value == 66
    assert round(samples(db, user, "hrv")[0].value) == 71
    a = db.scalar(select(Activity).where(Activity.user_id == user.id))
    assert a.sport == "run" and round(a.calories) == 500 and a.load == 12.3


def test_intervals_wellness(db, user):
    def handler(req: httpx.Request):
        assert req.headers["Authorization"].startswith("Basic ")
        if req.url.path.endswith("/activities"):
            return json_response([{"id": "i1", "start_date": f"{D1}T05:00:00Z", "type": "VirtualRide", "name": "Zwift",
                                   "elapsed_time": 3600, "distance": 35000, "icu_training_load": 70}])
        if req.url.path.endswith("/wellness"):
            return json_response([{"id": D1, "weight": 78.2, "restingHR": 49, "hrv": 72, "sleepSecs": 27000, "readiness": 70}])
        return json_response({})
    p = providers.get("intervals")
    ctx = make_ctx(db, user, p, handler, auth={"api_key": "k"})
    p.sync(ctx)
    ctx.writer.flush()
    assert samples(db, user, "weight")[0].value == 78.2
    assert samples(db, user, "sleep_duration")[0].value == 450
    a = db.scalar(select(Activity).where(Activity.user_id == user.id))
    assert a.sport == "ride" and a.load == 70


def test_polar(db, user):
    def handler(req: httpx.Request):
        p = req.url.path
        if p.endswith("/exercises"):
            return json_response([{"id": "e1", "start_time": f"{D1}T18:00:00", "start_time_utc_offset": 120, "duration": "PT1H0M30S",
                                   "distance": 10000, "calories": 650, "heart_rate": {"average": 145, "maximum": 170}, "sport": "RUNNING"}])
        if p.endswith("/users/sleep"):
            return json_response({"nights": [{"date": D1, "sleep_start_time": f"{D1}T00:00:00+02:00", "sleep_end_time": f"{D1}T07:00:00+02:00",
                                              "deep_sleep": 5400, "rem_sleep": 5400, "light_sleep": 13200, "total_interruption_duration": 1200,
                                              "sleep_score": 80}]})
        if p.endswith("/nightly-recharge"):
            return json_response({"recharges": [{"date": D1, "heart_rate_avg": 55, "heart_rate_variability_avg": 48,
                                                 "breathing_rate_avg": 14.2, "nightly_recharge_status": 4}]})
        return httpx.Response(204)
    prov = providers.get("polar")
    ctx = make_ctx(db, user, prov, handler, auth={"access_token": "t", "x_user_id": 42})
    prov.sync(ctx)
    ctx.writer.flush()
    a = db.scalar(select(Activity).where(Activity.user_id == user.id))
    assert a.duration_s == 3630 and a.start.hour == 16  # 18:00 Ortszeit (+2h) = 16:00 UTC
    assert samples(db, user, "readiness")[0].value == 60
    s = db.scalar(select(SleepSession).where(SleepSession.user_id == user.id))
    assert s.asleep_min == 400


def test_fitbit_google_health(db, user):
    """Fitbit über die Google Health API (v4): Tagessummen, Tageswerte, Schlafphasen, Trainings, Puls über den Tag."""
    T = TODAY.isoformat()
    y, m, d = (int(x) for x in D1.split("-"))
    seen = []

    def gd():
        return {"year": y, "month": m, "day": d}

    def handler(req: httpx.Request):
        path, flt = req.url.path, req.url.params.get("filter", "")
        seen.append((req.method, path, flt))
        assert req.url.host == "health.googleapis.com" and req.headers["Authorization"] == "Bearer tok"
        if path.endswith(":dailyRollUp"):
            body = json.loads(req.content)
            assert body["windowSizeDays"] == 1 and "date" in body["range"]["start"]
            kind = path.split("/dataTypes/")[1].split("/")[0]
            val = {"steps": {"steps": {"countSum": "10500"}}, "distance": {"distance": {"millimetersSum": "7400000"}},
                   "active-minutes": {"activeMinutes": {"activeMinutesRollupByActivityLevel": [
                       {"activityLevel": "LIGHT", "activeMinutesSum": "120"}, {"activityLevel": "MODERATE", "activeMinutesSum": "25"},
                       {"activityLevel": "VIGOROUS", "activeMinutesSum": "15"}]}}}.get(kind)
            if kind == "floors":
                return json_response({"error": {"code": 400}}, 400)
            return json_response({"rollupDataPoints": [{"civilStartTime": {"date": gd()}, **val}] if val else []})
        kind = path.split("/dataTypes/")[1].split("/")[0]
        if kind == "daily-resting-heart-rate":
            assert 'daily_resting_heart_rate.date >= "' in flt
            return json_response({"dataPoints": [{"name": "users/1/dataTypes/daily-resting-heart-rate/dataPoints/a",
                                                  "dailyRestingHeartRate": {"date": gd(), "beatsPerMinute": "57"}}]})
        if kind == "daily-heart-rate-variability":
            return json_response({"dataPoints": [{"dailyHeartRateVariability": {"date": gd(), "averageHeartRateVariabilityMilliseconds": 48.5}}]})
        if kind == "daily-sleep-temperature-derivations":
            return json_response({"dataPoints": [{"dailySleepTemperatureDerivations": {"date": gd(), "nightlyTemperatureCelsius": 34.1,
                                                                                         "baselineTemperatureCelsius": 33.8}}]})
        if kind == "daily-vo2-max":
            return json_response({"dataPoints": [{"dailyVo2Max": {"date": gd(), "vo2Max": 47.2}}]})
        if kind == "weight":
            return json_response({"dataPoints": [{"weight": {"sampleTime": {"physicalTime": f"{D1}T06:10:00Z"}, "weightGrams": 81300}}]})
        if kind == "sleep":
            assert req.url.params.get("pageSize") == "25" and "sleep.interval.end_time" in flt
            return json_response({"dataPoints": [{
                "name": "users/1/dataTypes/sleep/dataPoints/s9",
                "sleep": {"type": "STAGES", "interval": {"startTime": f"{D1}T22:00:00Z", "endTime": f"{T}T05:30:00Z"},
                          "metadata": {"mainSleep": True, "nap": False, "processed": True},
                          "stages": [{"type": "LIGHT", "startTime": f"{D1}T22:10:00Z", "endTime": f"{D1}T23:00:00Z"},
                                     {"type": "DEEP", "startTime": f"{D1}T23:00:00Z", "endTime": f"{T}T00:20:00Z"}],
                          "summary": {"minutesAsleep": "420", "minutesAwake": "30", "minutesInSleepPeriod": "450",
                                      "stagesSummary": [{"type": "DEEP", "minutes": "80"}, {"type": "REM", "minutes": "95"},
                                                        {"type": "LIGHT", "minutes": "245"}, {"type": "AWAKE", "minutes": "30"}]}}},
                {"name": "users/1/dataTypes/sleep/dataPoints/hc1", "dataSource": {"platform": "HEALTH_CONNECT"},
                 "sleep": {"interval": {"startTime": f"{D1}T21:00:00Z", "endTime": f"{T}T05:00:00Z"}, "summary": {"minutesAsleep": "400"}}}]})
        if kind == "exercise":
            assert "exercise.interval.civil_start_time" in flt
            return json_response({"dataPoints": [{
                "name": "users/1/dataTypes/exercise/dataPoints/777",
                "exercise": {"exerciseType": "RUNNING", "displayName": "Lauf", "activeDuration": "1750s",
                             "interval": {"startTime": f"{D1}T16:00:00Z", "endTime": f"{D1}T16:30:00Z"},
                             "exerciseMetadata": {"hasGps": True},
                             "metricsSummary": {"distanceMillimeters": 5200000, "caloriesKcal": 350, "averageHeartRateBeatsPerMinute": "151",
                                                "elevationGainMillimeters": 42000}}}]})
        if kind == "heart-rate":
            assert "heart_rate.sample_time.physical_time" in flt and req.url.params.get("pageSize") == "10000"
            if req.url.params.get("pageToken") == "p2":
                return json_response({"dataPoints": [{"heartRate": {"sampleTime": {"physicalTime": f"{D1}T16:10:05Z"}, "beatsPerMinute": "152"}}]})
            lo = flt.split('>= "')[1].split('"')[0]
            hi = flt.split('< "')[1].split('"')[0]
            if lo <= f"{D1}T16:10:00Z" < hi:  # nur das Tagesfenster mit dem Lauf liefert Werte, zwei Seiten
                return json_response({"dataPoints": [{"heartRate": {"sampleTime": {"physicalTime": f"{D1}T16:10:00Z"}, "beatsPerMinute": "150"},
                                                      "dataSource": {"platform": "FITBIT"}}], "nextPageToken": "p2"})
        return json_response({"dataPoints": []})
    p = providers.get("fitbit")
    ctx = make_ctx(db, user, p, handler)
    ctx.since = ctx.until - timedelta(days=3)
    p.sync(ctx)
    ctx.writer.flush()
    assert samples(db, user, "steps")[0].value == 10500
    assert samples(db, user, "distance")[0].value == 7.4
    assert samples(db, user, "active_minutes")[0].value == 40
    assert samples(db, user, "resting_hr")[0].value == 57
    assert samples(db, user, "hrv")[0].value == 48.5
    assert round(samples(db, user, "skin_temp_dev")[0].value, 2) == 0.3
    assert samples(db, user, "vo2max")[0].value == 47.2
    assert samples(db, user, "weight")[0].value == 81.3
    sl = db.scalars(select(SleepSession).where(SleepSession.user_id == user.id)).all()
    assert len(sl) == 1 and sl[0].deep_min == 80 and sl[0].asleep_min == 420 and sl[0].efficiency == 93 and len(sl[0].stages) == 2
    a = db.scalar(select(Activity).where(Activity.user_id == user.id))
    assert a.sport == "run" and a.distance_m == 5200 and a.moving_s == 1750 and a.avg_hr == 151 and a.details["gps"] is True
    from app.models import HeartRateRaw
    hr = db.scalars(select(HeartRateRaw.bpm).where(HeartRateRaw.user_id == user.id)).all()
    assert sorted(hr) == [150, 152]
    assert any(":dailyRollUp" in x[1] for x in seen)


def test_hevy_volume(db, user):
    def handler(req: httpx.Request):
        assert req.headers["api-key"] == "k"
        return json_response({"page": 1, "page_count": 1, "workouts": [{"id": "h1", "title": "Push", "start_time": f"{D1}T18:00:00Z",
                                                                          "end_time": f"{D1}T19:05:00Z", "exercises": [
            {"title": "Bankdrücken", "sets": [{"type": "warmup", "weight_kg": 40, "reps": 10}, {"type": "normal", "weight_kg": 80, "reps": 8},
                                              {"type": "normal", "weight_kg": 80, "reps": 6}]}]}]})
    p = providers.get("hevy")
    ctx = make_ctx(db, user, p, handler, auth={"api_key": "k"})
    p.sync(ctx)
    ctx.writer.flush()
    a = db.scalar(select(Activity).where(Activity.user_id == user.id))
    assert a.sport == "strength" and a.volume_kg == 1120 and a.duration_s == 3900


def test_nightscout_and_homeassistant(db, user):
    now_ms = int(__import__("time").time() * 1000)

    def ns(req: httpx.Request):
        assert req.url.params.get("token") == "readable-abc123"
        return json_response([{"sgv": 112, "date": now_ms - 600000}, {"sgv": 118, "date": now_ms - 300000}])
    p = providers.get("nightscout")
    ctx = make_ctx(db, user, p, ns, auth={"token": "readable-abc123"}, config={"url": "https://ns.example"})
    p.sync(ctx)
    ctx.writer.flush()
    assert [s.value for s in samples(db, user, "glucose")] == [112, 118]

    def ha(req: httpx.Request):
        assert req.headers["Authorization"] == "Bearer hatoken"
        return json_response([
            [{"entity_id": "sensor.waage", "state": "79.6", "last_changed": f"{D1}T05:00:00+00:00"}, {"state": "unavailable",
                                                                                                  "last_changed": f"{D1}T06:00:00+00:00"}],
            [{"entity_id": "sensor.schritte", "state": "1200", "last_changed": f"{D1}T08:00:00+00:00"},
             {"state": "8400", "last_changed": f"{D1}T19:00:00+00:00"}],
        ])
    p = providers.get("homeassistant")
    ctx = make_ctx(db, user, p, ha, auth={"token": "hatoken"}, config={
        "url": "http://ha.local:8123", "mapping": {"sensor.waage": "weight", "sensor.schritte": "steps"}})
    p.sync(ctx)
    ctx.writer.flush()
    assert samples(db, user, "weight")[0].value == 79.6
    assert [s.value for s in samples(db, user, "steps")] == [8400]  # Tageszähler: höchster Stand


def test_concept2_and_wahoo(db, user):
    def c2(req: httpx.Request):
        return json_response({"data": [{"id": 5, "type": "rower", "date": f"{D1} 07:30:00", "timezone": "Europe/Berlin",
                                        "distance": 5000, "time": 12345, "calories_total": 300, "heart_rate": {"average": 150}}],
                              "meta": {"pagination": {"total_pages": 1}}})
    p = providers.get("concept2")
    ctx = make_ctx(db, user, p, c2)
    p.sync(ctx)
    ctx.writer.flush()
    a = db.scalar(select(Activity).where(Activity.user_id == user.id, Activity.source == "concept2"))
    assert a.sport == "row" and abs(a.duration_s - 1234) <= 1

    def wa(req: httpx.Request):
        return json_response({"workouts": [{"id": 9, "starts": f"{D1}T16:00:00.000Z", "name": "KICKR", "workout_type_id": 12,
                                            "workout_summary": {"duration_total_accum": "3600.0", "distance_accum": "30000.0",
                                                                "power_avg": "210", "calories_accum": "800"}}], "total": 1})
    p = providers.get("wahoo")
    ctx = make_ctx(db, user, p, wa)
    p.sync(ctx)
    ctx.writer.flush()
    a = db.scalar(select(Activity).where(Activity.user_id == user.id, Activity.source == "wahoo"))
    assert a.sport == "ride" and a.avg_power == 210


def test_auth_error_on_401_without_refresh(db, user):
    from app.providers.base import AuthError

    def handler(req):
        return json_response({"error": "nope"}, 401)
    p = providers.get("oura")
    ctx = make_ctx(db, user, p, handler, auth={"access_token": "x"})
    try:
        p.sync(ctx)
        raise AssertionError("AuthError erwartet")
    except AuthError:
        pass


def test_every_provider_describes_itself():
    for p in providers.all_providers():
        d = p.describe(True)
        assert d["name"] and d["summary"] and d["setup"], p.key
        json.dumps(d)
        if p.kind == "oauth":
            assert p.oauth is not None and p.app_fields and p.app_setup, p.key


def test_fitbit_google_health_track_and_oauth(db, user):
    from app.providers.base import authorize_url
    p = providers.get("fitbit")
    url = authorize_url(p, {"client_id": "cid"}, "https://bb.example/cb", "st", "ch")
    assert url.startswith("https://accounts.google.com/o/oauth2/v2/auth?") and "access_type=offline" in url
    assert "googlehealth.sleep.readonly" in url and "googlehealth.location.readonly" in url and "code_challenge=ch" in url
    tcx = (b'<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">'
           b'<Activities><Activity Sport="Running"><Id>2026-12-30T16:00:00Z</Id><Lap StartTime="2026-12-30T16:00:00Z"><Track>'
           + b"".join(f'<Trackpoint><Time>2026-12-30T16:{i:02d}:00Z</Time><Position><LatitudeDegrees>{52.5 + i * 0.001}</LatitudeDegrees>'
                      f'<LongitudeDegrees>13.4</LongitudeDegrees></Position><HeartRateBpm><Value>{140 + i}</Value></HeartRateBpm></Trackpoint>'.encode()
                      for i in range(20)) + b'</Track></Lap></Activity></Activities></TrainingCenterDatabase>')
    calls = []

    def handler(req: httpx.Request):
        calls.append(str(req.url))
        if req.url.path.endswith(":exportExerciseTcx") and req.url.params.get("alt") == "media":
            return httpx.Response(200, content=tcx, headers={"Content-Type": "application/vnd.garmin.tcx+xml"})
        return json_response({}, 404)
    ctx = make_ctx(db, user, p, handler)

    class Row:
        source_id = "777"
        details = {"gps": True, "gh_name": "users/1/dataTypes/exercise/dataPoints/777"}
    res = p.track(ctx, Row())
    assert res and res[0] and "users/1/dataTypes/exercise/dataPoints/777:exportExerciseTcx" in calls[0]
    Row.details = {"gps": False}
    assert p.track(ctx, Row()) is None
