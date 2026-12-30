from datetime import date, datetime, time, timedelta

from conftest import register


def test_score_push_once_after_sleep(client):
    headers, _ = register(client)
    client.put("/api/habit-reminder", headers=headers, json={"enabled": False, "time": "20:00", "topic": "bb-test"})
    me = client.get("/api/me", headers=headers).json()
    from app import reminders as R
    from app.database import SessionLocal
    from app.models import SleepSession
    from app.store import Writer, day_ts
    from app.timeutil import tz
    t = date.today()
    now = datetime.combine(t, time(9, 0), tz())
    sent = []
    sender = lambda topic, title, body, path, **kw: sent.append((topic, title, body))  # noqa: E731
    with SessionLocal() as db:
        w = Writer(db, me["id"], "files")
        for i in range(0, 40):
            w.sample("hrv", day_ts(t - timedelta(days=i)), 60 + (i % 5))
            w.sample("resting_hr", day_ts(t - timedelta(days=i)), 50 + (i % 3))
        for i in range(1, 30):
            d = t - timedelta(days=i)
            end = datetime.combine(d, time(6, 30))
            db.add(SleepSession(user_id=me["id"], source="files", source_id=f"s{i}", day=d, start=end - timedelta(hours=7), end=end, asleep_min=410))
        w.flush_samples()
        db.commit()
    assert R.run_scores(now, sender) == 0  # Nacht von heute fehlt noch
    with SessionLocal() as db:
        end = datetime.combine(t, time(5, 0))
        db.add(SleepSession(user_id=me["id"], source="files", source_id="s0", day=t, start=end - timedelta(hours=7, minutes=20), end=end,
                            asleep_min=440, deep_min=80, rem_min=95, light_min=265))
        db.commit()
    assert R.run_scores(now, sender) == 1
    assert sent[0][0] == "bb-test" and sent[0][1].startswith("Bereitschaft") and "Schlaf 7:20 h" in sent[0][2]
    assert R.run_scores(now + timedelta(minutes=5), sender) == 0  # nur einmal am Tag
    assert client.get("/api/score-push", headers=headers).json()["last_sent"] == t.isoformat()
    client.put("/api/score-push", headers=headers, json={"enabled": False})
    assert client.get("/api/score-push", headers=headers).json()["enabled"] is False
