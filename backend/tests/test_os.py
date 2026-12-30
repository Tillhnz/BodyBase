from datetime import date, datetime, timedelta

from conftest import register


def _seed(client, headers):
    me = client.get("/api/me", headers=headers).json()
    from app.database import SessionLocal
    from app.importers.polyline import encode
    from app.models import Activity, SleepSession
    from app.store import Writer, day_ts
    t = date.today()
    with SessionLocal() as db:
        w = Writer(db, me["id"], "files")
        for i in range(60):
            d = t - timedelta(days=i)
            w.sample("hrv", day_ts(d), 60 + (i % 7))
            w.sample("resting_hr", day_ts(d), 50 + (i % 3))
            w.sample("weight", day_ts(d), 76 - i * 0.01)
            w.sample("protein", day_ts(d), 140)
            w.sample("calories_in", day_ts(d), 2400)
            end = datetime.combine(d, datetime.min.time()) + timedelta(hours=7)
            db.add(SleepSession(user_id=me["id"], source="files", source_id=f"s{i}", day=d, start=end - timedelta(hours=7, minutes=30),
                                end=end, asleep_min=420, deep_min=80, rem_min=90, light_min=250, awake_min=20))
            if i % 2 == 0:
                pts = [(53.5 + k * 0.001, 10.0 + k * 0.001) for k in range(60)]
                db.add(Activity(user_id=me["id"], source="files", source_id=f"a{i}", sport="ride" if i % 4 else "run", day=d,
                                start=datetime.combine(d, datetime.min.time()) + timedelta(hours=17), duration_s=3600, moving_s=3500,
                                distance_m=30000, polyline=encode(pts), name="Runde", avg_hr=140))
        w.flush_samples()
        db.commit()


def test_os_screens(client):
    headers, _ = register(client)
    _seed(client, headers)
    td = client.get("/api/os/today", headers=headers).json()
    assert td["lead"] and td["accent"] and len(td["facts"]) >= 2
    assert td["latest"]["route"] and len(td["week"]["days"]) == 7 and td["load"]["curve"]
    assert any(d["label"] == "HRV" for d in td["readiness"]["drivers"])
    h = client.get("/api/os/health", headers=headers).json()
    assert h["sleep"]["asleep"] == 420 and len(h["nights"]) == 7 and h["hrv"]["baseline"]
    tr = client.get("/api/os/training", headers=headers).json()
    assert tr["recent"] and tr["mix"] and tr["lead"].endswith("Einheiten.")
    n = client.get("/api/os/nutrition", headers=headers).json()
    assert n["today"]["protein"] == 140 and n["targets"]["protein"]
    s = client.get("/api/os/sources", headers=headers).json()
    assert s["sources"] and s["coverage"]


def test_plan_and_brain(client):
    headers, _ = register(client)
    _seed(client, headers)
    race_day = (date.today() + timedelta(days=120)).isoformat()
    assert client.post("/api/os/races", headers=headers, json={"name": "Velothon", "day": race_day, "goal": "unter 4 h", "priority": "A"}).status_code == 201
    mon = date.today() - timedelta(days=date.today().weekday())
    client.post("/api/os/sessions", headers=headers, json={"day": mon.isoformat(), "sport": "ride", "title": "Grundlage", "minutes": 90})
    p = client.get("/api/os/plan", headers=headers).json()
    assert p["block"]["phases"][0]["name"] == "Basis" and p["races"][0]["days_left"] == 120
    assert any(d["sessions"] for d in p["week"]["days"]) and p["zones"]
    client.post("/api/os/notes", headers=headers, json={"kind": "goal", "text": "Velothon unter 4 Stunden"})
    b = client.get("/api/os/brain", headers=headers).json()
    assert b["nodes"] and b["links"] and b["remembers"][0]["kind"] == "goal" and b["counts"]["plan"] == 1


def test_latest_route_from_duplicate_and_battery_estimate(client):
    headers, _ = register(client)
    _seed(client, headers)
    me = client.get("/api/me", headers=headers).json()
    from app.database import SessionLocal
    from app.importers.polyline import encode
    from app.models import Activity
    t = date.today()
    start = datetime.combine(t, datetime.min.time()) + timedelta(hours=19)
    with SessionLocal() as db:
        run = Activity(user_id=me["id"], source="whoop", source_id="w-run", sport="run", day=t, start=start, duration_s=1800, name="Joggen")
        db.add(run)
        db.flush()
        pts = [(52.5 + k * 0.001, 13.4) for k in range(40)]
        db.add(Activity(user_id=me["id"], source="health_connect", source_id="hc-run", sport="run", day=t, start=start, duration_s=1800,
                        polyline=encode(pts), duplicate_of=run.id))
        db.commit()
    td = client.get("/api/os/today", headers=headers).json()
    assert td["latest"]["name"] == "Joggen" and td["latest"]["route"]
    assert td["body_battery"]["estimated"] and td["body_battery"]["series"][-1]["value"]
    h = client.get("/api/os/health", headers=headers).json()
    assert h["body_battery"]["estimated"]


def test_walk_without_gps_is_skipped_and_battery_screen(client):
    headers, _ = register(client)
    _seed(client, headers)
    me = client.get("/api/me", headers=headers).json()
    from app.database import SessionLocal
    from app.models import Activity
    t = date.today()
    with SessionLocal() as db:
        db.add(Activity(user_id=me["id"], source="google_fit", source_id="walk1", sport="walk", day=t,
                        start=datetime.combine(t, datetime.min.time()) + timedelta(hours=20), duration_s=1200, name="Gehen"))
        db.add(Activity(user_id=me["id"], source="hevy", source_id="str1", sport="strength", day=t,
                        start=datetime.combine(t, datetime.min.time()) + timedelta(hours=18), duration_s=3600, name="Push"))
        db.commit()
    td = client.get("/api/os/today", headers=headers).json()
    assert td["latest"]["name"] == "Push"
    b = client.get("/api/os/battery", headers=headers).json()
    assert b["estimated"] and len(b["days"]) == 30 and b["curve"]["points"]
    assert all(0 <= p[1] <= 100 for p in b["curve"]["points"])
    past = (t - timedelta(days=2)).isoformat()
    b2 = client.get(f"/api/os/battery?day={past}", headers=headers).json()
    assert b2["curve"]["day"] == past and b2["curve"]["points"][-1][0] >= 1430
    assert any(e["kind"] == "training" for e in b2["curve"]["events"])


def test_battery_breakdown_and_forecast_with_plan(client):
    headers, _ = register(client)
    _seed(client, headers)
    t = date.today()
    client.post("/api/os/sessions", headers=headers, json={"day": t.isoformat(), "sport": "swim", "title": "Schwimmen locker", "minutes": 45})
    client.post("/api/os/sessions", headers=headers, json={"day": (t + timedelta(days=1)).isoformat(), "sport": "run", "title": "Intervalle", "minutes": 60})
    b = client.get("/api/os/battery", headers=headers).json()
    c = b["curve"]
    assert any(x["kind"] == "sleep" and x["delta"] > 0 for x in c["breakdown"])
    fc = c["forecast"]
    assert fc and fc["points"][-1][0] == 1440 and any(e["label"] == "Schwimmen locker" and e["drain"] > 0 for e in fc["planned"])
    tm = b["tomorrow"]
    assert tm["planned"][0]["label"] == "Intervalle" and 5 <= tm["low"] < tm["high"] <= 100
    past = (t - timedelta(days=2)).isoformat()
    c2 = client.get(f"/api/os/battery?day={past}", headers=headers).json()["curve"]
    tr = [x for x in c2["breakdown"] if x["kind"] == "training"]
    assert tr and tr[0]["delta"] < 0 and tr[0]["from"] and tr[0]["activity_id"] and c2["forecast"] is None
