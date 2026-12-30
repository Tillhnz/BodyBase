from datetime import date, timedelta

from conftest import register


def test_diary_save_tags_and_effects(client):
    headers, _ = register(client)
    t = date.today()
    r = client.put(f"/api/diary/{t}", headers=headers, json={"mood": 4, "energy": 3, "tags": ["Sauna", "sauna", " Stress "], "note": "gut"})
    assert r.status_code == 200 and r.json()["tags"] == ["Sauna", "Stress"] and r.json()["filled"]
    assert client.get(f"/api/diary/{t}", headers=headers).json()["mood"] == 4
    assert client.put(f"/api/diary/{t + timedelta(days=1)}", headers=headers, json={"mood": 3}).status_code == 400
    tags = client.get("/api/diary/tags", headers=headers).json()
    assert tags[0]["tag"] in ("Sauna", "Stress") and any(x["tag"] == "Alkohol" for x in tags)

    me = client.get("/api/me", headers=headers).json()
    from app.database import SessionLocal
    from app.store import Writer, day_ts
    with SessionLocal() as db:
        w = Writer(db, me["id"], "files")
        for i in range(1, 30):
            d = t - timedelta(days=i)
            # nach „Alkohol“-Tagen (jeder dritte) ist die HRV am Morgen danach niedriger
            w.sample("hrv", day_ts(d + timedelta(days=1)), 45 if i % 3 == 0 else 65 + (i % 2))
        w.flush_samples()
        db.commit()
    for i in range(1, 30):
        d = t - timedelta(days=i)
        client.put(f"/api/diary/{d}", headers=headers, json={"mood": 3, "tags": ["Alkohol"] if i % 3 == 0 else []})
    eff = client.get("/api/diary/effects", headers=headers).json()
    alk = next(x for x in eff if x["tag"] == "Alkohol")
    row = next(r for r in alk["rows"] if r["key"] == "hrv")
    assert row["diff"] < -15 and row["good"] is False and row["clear"]
    assert next(x for x in eff if x["tag"] == "Sauna")["pending"]
    hist = client.get("/api/diary/history", headers=headers).json()
    assert hist[0]["day"] == t.isoformat()
