# BodyBase

Der Kern, an dem alle deine Fitness- und Gesundheitsdaten zusammenkommen: Uhr, Ring, Waage, Radcomputer, Schlafsensor, Glukosesensor und Trainings-Apps an einem Ort, auf deinem eigenen Server. Läuft als LXC-Container auf Proxmox, Design wie bei BikeHelper und NetworkHelper.

## Was BodyBase kann

- **Tageskern auf der Startseite:** Ringe für Bewegung, Schlaf, Erholung und Herz, dazu die wichtigsten Werte des Tages mit Vergleich zu deinem 30-Tage-Schnitt.
- **Ein Wert, viele Quellen:** Liefern Garmin und Withings beide ein Gewicht, entscheidet eine Rangfolge pro Kategorie, welche Quelle zählt. Doppelte Aktivitäten (Strava + Garmin + intervals.icu) werden erkannt und zusammengeführt.
- **Bereiche:** Aktivitäten (mit Strecke, Puls, Leistung, Karte), Schlaf (Phasen, Effizienz, Regelmäßigkeit), Gesundheit (Gewicht, Körperfett, Blutdruck, Glukose, SpO₂ …) und Trends mit frei kombinierbaren Werten.
- **Krafttraining wie in Hevy:** Trainings live im Studio eintragen (Sätze abhaken, Werte vom letzten Mal, Aufwärm-, Drop- und Versagenssätze, Supersätze, Pausentimer mit Ton und Vibration, Bildschirm bleibt an), Routinen planen, über 100 Übungen mit Muskelgruppen plus eigene. Auswertungen pro Übung (schwerstes Gewicht, geschätztes 1RM, bester Satz, Volumen, Rekorde nach Wiederholungen) und insgesamt (Wochenverlauf, Muskelverteilung, Kalender, Serie, Rekorde). Bisherige Daten aus Hevy oder Strong per CSV-Export übernehmen.
- **Gewohnheiten:** Tägliche Ziele wie Liegestütze, die jeden Montag automatisch steigen (mit Obergrenze), oder einfache Häkchen an bestimmten Wochentagen. Serien, Erfolgsquote, Nachtragen vergangener Tage. Gewohnheiten mit Übung zählen in der Körperkarte mit (12 Wiederholungen ≈ ein Satz).
- **Coach:** Hinweise aus den letzten 14 Tagen über Kraft, Ausdauer und Gewohnheiten: vernachlässigte Muskelgruppen mit passenden Übungen (bekannte zuerst), Ungleichgewichte (Drücken/Ziehen, Beinvorder-/-rückseite), Erinnerung an offene Gewohnheiten am Abend, und Lob für Serien, Bestleistungen, ausgewogenes Training und Steigerungen.
- **Puls live und im Verlauf:** Beim Krafttraining verbindet sich BodyBase per Bluetooth mit WHOOP (Heart Rate Broadcast), einem Brustgurt oder einer Uhr im Sendemodus (Chrome auf Android oder am Computer, über HTTPS). Jeder abgehakte Satz wird im Pulsverlauf markiert. Einzelne Pulswerte von Health Connect, Health Auto Export oder Skripten werden 3 Tage in voller Auflösung behalten, danach als Stundenmittel; jede Trainingseinheit behält ihren kompletten Verlauf.
- **Übungsbilder und Animationen:** Fast jede Übung zeigt ein Vorschaubild; beim Darüberfahren und in der Übungsansicht wechseln Start- und Endposition als Animation, dazu Körperkarte der Muskeln und Ausführungsanleitung. Quelle ist die gemeinfreie [free-exercise-db](https://github.com/yuhonas/free-exercise-db); BodyBase lädt die Bilder beim ersten Abruf und speichert sie selbst. Eigene Übungen werden automatisch zugeordnet oder bekommen ihr Bild per Suche.
- **Karten mit GPS-Strecke:** Jede Aktivität mit Strecke zeigt eine echte Karte (OpenStreetMap, optional dunkle CARTO-Karte). Höhe, Puls, Tempo und Leistung sind mit der Karte verknüpft: Fährst du mit der Maus über das Diagramm, wandert ein Punkt über die Strecke. Die Strecken holt BodyBase von Strava, Garmin, Polar, Suunto, Wahoo, Fitbit, intervals.icu und aus Apple Health (Export und Health Auto Export mit Routen).
- **Automatischer Abgleich** aller Verbindungen im Hintergrund (Standard: stündlich), beim ersten Verbinden 90 Tage rückwirkend. Zugänge der Anbieter liegen verschlüsselt in der Datenbank.
- **Mehrere Personen:** Das erste Konto wird Administrator, weitere kommen per Einladung. Jede Person sieht nur ihre eigenen Daten.
- **Updates und Sicherungen** per Klick unter Administration, Sicherungen optional mit age verschlüsselt und auf ein NAS.
- **Beispieldaten** zum Ausprobieren: auf der leeren Startseite „Beispieldaten laden“, oder `bodybase demo du@example.de`.

## Schnittstellen

| Quelle | Verbindung | Daten |
|---|---|---|
| Garmin Connect | Anmeldung (E-Mail/Passwort) | Schritte, Schlaf, HRV, Ruhepuls, Body Battery, Stress, SpO₂, VO₂max, Index-Waage, Aktivitäten |
| Strava | OAuth | Aktivitäten mit Strecke, Puls, Leistung, Karte |
| Apple Health | Push (Health Auto Export) oder Export-Datei | Alles aus iPhone und Apple Watch |
| Android Health Connect | Push (App „BodyBase Sync“) | Samsung Health, Google Fit, Xiaomi, Zepp … |
| Withings | OAuth | Waage, Körperzusammensetzung, Blutdruck, Schlaf, Schritte |
| Fitbit / Google Pixel Watch (Google Health API) | OAuth (eigenes Google-Cloud-Projekt) | Puls über den ganzen Tag, Ruhepuls, HRV, Schlafphasen, SpO₂, Atemfrequenz, Hauttemperatur, VO₂max, Schritte, Gewicht, Trainings mit GPS-Strecke |
| Polar | OAuth (AccessLink) | Trainings, Schlaf, Nightly Recharge, Aktivität |
| Oura | OAuth | Schlaf, Bereitschaft, HRV, Temperatur, SpO₂, Schritte |
| WHOOP | OAuth | Recovery, HRV, Strain, Schlaf, Trainings |
| Suunto | OAuth | Trainings |
| Wahoo | OAuth | ELEMNT, KICKR, Wahoo-App |
| intervals.icu | API-Schlüssel | Aktivitäten (auch COROS, Zwift …) und Wellness |
| Concept2 Logbook | OAuth | RowErg, SkiErg, BikeErg |
| Krafttraining (eingebaut) | direkt in BodyBase | Übungen, Sätze, Routinen, Rekorde; Import aus Hevy- und Strong-CSV |
| Hevy | API-Schlüssel (nur Hevy Pro) | Trainings laufen ins eingebaute Krafttraining |
| Dexcom | OAuth | Glukose (CGM) |
| Nightscout | Adresse + Token | Glukose (Libre, Dexcom … über xDrip, Juggluco) |
| Home Assistant | Adresse + Token | Beliebige Sensoren, z. B. Waage über ESPHome |
| Eigene Skripte | HTTP-API mit Token | Alles, z. B. aus Node-RED, Tasker, iOS-Kurzbefehlen |
| Trainingsdateien | Upload | FIT, GPX, TCX (auch .gz, mehrere auf einmal) |
| CSV-Tabellen | Upload | Renpho, Eufy, Libra, Cronometer, eigene Tabellen |
| Eigene Eingaben | von Hand | Gewicht, Blutdruck, Umfänge … |

Für die OAuth-Anbieter legt der Administrator einmal eine (kostenlose) Entwickler-App beim Anbieter an. BodyBase zeigt unter **Administration → Anbieter** für jeden Anbieter die Schritte und die genaue Rückruf-Adresse an. Dafür braucht BodyBase eine öffentliche HTTPS-Adresse (siehe unten). Garmin, intervals.icu, Hevy, Nightscout, Home Assistant und alle Uploads funktionieren auch ohne.

## Android-App „BodyBase Sync“

Liegt unter `android/` (Kotlin, Jetpack Compose) und liest Health Connect: Schritte, Strecke, Kalorien, Trainings, Puls (als Minutenmittel), Ruhepuls, HRV, Schlaf mit Phasen, Gewicht, Körperfett, Magermasse, Knochenmasse, VO2max, SpO₂, Atemfrequenz, Temperatur, Blutdruck, Blutzucker, Ernährung und Trinken. Alles geht an `POST /api/ingest/health-connect`.

- **Herunterladen:** <https://github.com/Tillhnz/BodyBase/releases/download/android-latest/BodyBase-Sync.apk>. Jeder Push auf `android/` baut eine neue Version, die sich über die alte installieren lässt.
- **Einrichten:** In BodyBase unter Quellen → Android Health Connect auf „Mit App verbinden“ tippen. Die App fragt nach, bevor sie eine Adresse übernimmt.
- **Abgleich:** alle 15 Minuten bis 3 Stunden über WorkManager. Je Datenart wird der Stand gemerkt und mit Überlappung neu gelesen (Puls 6 Stunden, sonst 2 Tage), weil Uhren oft verspätet nachliefern. Der Server ersetzt doppelte Werte.
- **Signatur:** Die APK wird mit `android/bodybase-sync.jks` signiert. Mit den Secrets `BB_KEYSTORE*` lässt sich ein eigener Schlüssel nutzen; Updates klappen nur, solange der Schlüssel gleich bleibt.

## Installation auf Proxmox

### Variante A: Ein Befehl auf dem Proxmox-Host (empfohlen)

In der Proxmox-Oberfläche: Rechenzentrum → dein Knoten → **Shell**, dann:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/Tillhnz/BodyBase/main/proxmox/create-lxc.sh)"
```

Das Skript legt einen Debian-12-LXC an (2 Kerne, 2 GB RAM, 12 GB Festplatte, `nesting` und `keyctl` für Docker), startet ihn und installiert BodyBase unter `/opt/BodyBase`. Anpassen lässt sich alles über Variablen:

```bash
CTID=140 STORAGE=local-zfs IP=192.168.1.60/24 GW=192.168.1.1 bash -c "$(curl -fsSL https://raw.githubusercontent.com/Tillhnz/BodyBase/main/proxmox/create-lxc.sh)"
```

### Variante B: In einem vorhandenen LXC oder einer VM

Debian oder Ubuntu, bei einem LXC mit **nesting** und **keyctl** (Container → Optionen → Features). Im Container als root:

```bash
curl -fsSL https://raw.githubusercontent.com/Tillhnz/BodyBase/main/install.sh | bash
```

Danach ist BodyBase unter `http://<IP-des-Containers>:8080` erreichbar. Das erste Konto, das du anlegst, wird Administrator.

## Von außen erreichbar machen

Im Nginx Proxy Manager einen Proxy Host auf `<IP>:8080` anlegen, SSL aktivieren und die Adresse unter **Administration → Server → Öffentliche Adresse** eintragen. Oder im Container:

```bash
bodybase url https://body.deine-domain.de
```

Im Proxy Host unter *Advanced* für große Apple-Health-Exporte am besten `client_max_body_size 0;` eintragen.

## API

BodyBase hat eine dokumentierte Schnittstelle für eigene Programme (Home Assistant, Skripte, Auswertungen).
Unter **Einstellungen → API** persönliche Schlüssel erzeugen (nur lesen oder lesen & schreiben, optional mit Ablaufdatum)
und als `Authorization: Bearer bbk_…` oder `X-API-Key: bbk_…` mitschicken. Konto, Passwort, Schlüssel und
Administration sind mit Schlüsseln gesperrt. Die Dokumentation mit Beispielen und „Ausprobieren“ steht in der App unter
`/api-docs`, die OpenAPI-Beschreibung unter `/api/openapi.json`.

```bash
curl -H "Authorization: Bearer $BODYBASE_KEY" "https://body.example.de/api/metrics/weight?days=30"
```

## Von Hevy umziehen

Hevy gibt seine API nur mit Pro frei. Ohne Pro: In Hevy unter *Profil → Einstellungen → Daten exportieren* die `workouts.csv` erzeugen und in BodyBase unter **Kraft → Importieren** hochladen. Übungen werden automatisch zugeordnet (auch englische Namen), unbekannte als eigene Übungen angelegt. Ein erneuter Import aktualisiert statt zu verdoppeln. Der Export aus Strong funktioniert genauso.

## Befehle im Container

```bash
bodybase update                 # neueste Version holen und neu starten
bodybase lock | unlock          # Registrierung sperren / erlauben
bodybase url <adresse>          # öffentliche Adresse ändern
bodybase backup                 # Datenbank sichern
bodybase restore <datei>        # Sicherung zurückspielen
bodybase backup-dir /mnt/nas    # Sicherungen auf ein NAS legen
bodybase backup-key             # Sicherungen verschlüsseln (age)
bodybase demo <e-mail>          # Beispieldaten erzeugen
bodybase logs                   # Protokolle
```

Passwort vergessen: `cd /opt/BodyBase && docker compose exec backend python -m app.cli reset-password du@example.de NeuesPasswort`

## Aufbau

- `backend/` FastAPI + SQLAlchemy (PostgreSQL), Sync-Engine und ein Modul pro Anbieter unter `app/providers/`
- `frontend/` React + Vite, ausgeliefert von nginx
- `updater/` kleiner Dienst für Updates und Sicherungen aus der Oberfläche
- `proxmox/create-lxc.sh`, `install.sh` Installation

Einen neuen Anbieter hinzufügen: Klasse von `Provider` ableiten (`app/providers/base.py`), `sync()` implementieren und in `app/providers/__init__.py` eintragen. Oberfläche, Einrichtungsschritte und Status kommen automatisch.

Entwicklung:

```bash
cd backend && pip install -r requirements-dev.txt && python -m pytest -q
cd frontend && npm install && npm run dev
```
