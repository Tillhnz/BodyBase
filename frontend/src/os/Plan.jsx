import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import { fmtDay, fmtMinutes, parseDay } from "../fmt.js";
import { useDataVersion } from "../refresh.js";
import { EmptyState, Modal, useAsync } from "../components/ui.jsx";
import { confirmDialog, toast } from "../components/feedback.jsx";
import { Card, Grid, OsLoading, Screen } from "./kit.jsx";

const PHASE_COLOR = { Basis: "var(--c-body)", Aufbau: "var(--accent)", Spezifisch: "var(--c-activity)", Tapering: "var(--c-recovery)" };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return iso(d); };

export default function Plan() {
  const ver = useDataVersion();
  const [week, setWeek] = useState(null);
  const [tick, setTick] = useState(0);
  const [{ data, error }] = useAsync(() => api.get(`/os/plan${week ? `?week=${week}` : ""}`), [ver, week, tick]);
  const [raceForm, setRaceForm] = useState(null);
  const [sessForm, setSessForm] = useState(null);
  if (error) return <EmptyState title="Plan ließ sich nicht laden" text={error.message} />;
  if (!data) return <OsLoading />;
  const d = data;
  const reload = () => setTick((t) => t + 1);
  const delRace = async (r) => {
    if (!(await confirmDialog(`„${r.name}“ löschen?`, { confirmLabel: "Löschen" }))) return;
    await api.del(`/os/races/${r.id}`);
    reload();
  };
  const delSess = async (s) => { await api.del(`/os/sessions/${s.id}`); reload(); };
  return (
    <Screen data={d} actions={<><button className="os-pill" onClick={() => setRaceForm({})}>Rennen eintragen</button>
      <Link className="os-pill ghost" to="/battery">Körperbatterie-Prognose</Link></>}>
      <Grid>
        {d.block && <Timeline block={d.block} />}

        <Card title={`Woche ab ${fmtDay(d.week.start)}`} span={4} className="os-week-card">
          <div className="os-week-nav">
            <button className="os-pill ghost sm" onClick={() => setWeek(addDays(d.week.start, -7))} aria-label="Vorige Woche">‹</button>
            {week && <button className="os-pill ghost sm" onClick={() => setWeek(null)}>Heute</button>}
            <button className="os-pill ghost sm" onClick={() => setWeek(addDays(d.week.start, 7))} aria-label="Nächste Woche">›</button>
          </div>
          <div className="os-week">
            {d.week.days.map((day) => {
              const planned = new Set(day.sessions.filter((s) => s.done).map((s) => s.sport));
              const extra = day.done.filter((a) => !planned.has(a.sport));
              return (
                <div key={day.day} className={`os-day${day.today ? " today" : ""}`}>
                  <div className="os-day-head"><b>{day.label}</b><span>{parseDay(day.day).getDate()}.</span></div>
                  {day.sessions.map((s) => (
                    <div key={s.id} className={`os-sess${s.done ? " done" : ""}`}>
                      <span className="os-sess-check" aria-label={s.done ? "erledigt" : "offen"}>{s.done ? "✓" : ""}</span>
                      <div><b>{s.title}</b><small>{s.sport_label}{s.minutes ? ` · ${fmtMinutes(s.minutes)}` : ""}</small>{s.details && <small>{s.details}</small>}</div>
                      <button className="os-x" onClick={() => delSess(s)} aria-label={`${s.title} entfernen`}>×</button>
                    </div>
                  ))}
                  {extra.map((a) => (
                    <Link key={a.id} to={`/activities/${a.id}`} className="os-sess done extra">
                      <span className="os-sess-check">✓</span>
                      <div><b>{a.name}</b><small>{a.km ? `${a.km} km · ` : ""}{fmtMinutes(a.minutes)}</small></div>
                    </Link>
                  ))}
                  <button className="os-add" onClick={() => setSessForm({ day: day.day, sport: "ride", title: "", minutes: "", details: "" })} aria-label={`Einheit am ${fmtDay(day.day)} planen`}>+</button>
                </div>
              );
            })}
          </div>
          <p className="os-note">Geplante Einheiten haken sich selbst ab, sobald am selben Tag eine Einheit der Sportart ankommt. Was sie heute und morgen kosten, rechnet die <Link to="/battery">Körperbatterie</Link> vorher aus.</p>
        </Card>

        <Card title="Rennen" tag={`${d.races.length}`} span={2}>
          {d.races.length ? (
            <ul className="os-races">
              {d.races.map((r) => (
                <li key={r.id} className={r.days_left < 0 ? "past" : ""}>
                  <span className={`os-prio p${r.priority}`}>{r.priority}</span>
                  <div className="os-race-main">
                    <b>{r.name}</b>
                    <small>{fmtDay(r.day)} · {r.sport_label}{r.distance ? ` · ${r.distance}` : ""}{r.goal ? ` · Ziel ${r.goal}` : ""}</small>
                  </div>
                  <span className="os-race-days">{r.days_left >= 0 ? `${r.days_left} T` : "vorbei"}</span>
                  <button className="link small" onClick={() => setRaceForm(r)}>Ändern</button>
                  <button className="os-x" onClick={() => delRace(r)} aria-label={`${r.name} löschen`}>×</button>
                </li>
              ))}
            </ul>
          ) : <p className="os-note">A-Rennen sind die Saisonziele, nach ihnen richten sich die Phasen. B und C sind Vorbereitung.</p>}
          <button className="os-pill ghost sm" onClick={() => setRaceForm({})}>Rennen hinzufügen</button>
        </Card>

        {d.zones.length > 0 && (
          <Card title="Zonen" tag="aus deinen Werten" span={2} foot="Rad: FTP aus den besten 20 Minuten · Puls: Karvonen aus Ruhe- und Maximalpuls">
            <div className="os-zones">
              {d.zones.map((z) => (
                <div key={z.label} className="os-zone-block">
                  <div className="os-zone-head"><span>{z.label}</span><b>{z.value}</b>{z.sub && <small>{z.sub}</small>}</div>
                  <div className="os-zone-rows">
                    {z.zones.map(([n, a, b], i) => (
                      <div key={n} className={`os-zone-row z${i + 1}`}><span>{n}</span><i style={{ "--w": `${40 + i * 12}%` }} /><span className="num">{a}–{b}</span></div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}
      </Grid>
      {raceForm && <RaceForm race={raceForm} sports={d.sports} onClose={() => setRaceForm(null)} onSaved={() => { setRaceForm(null); reload(); }} />}
      {sessForm && <SessionForm init={sessForm} sports={d.sports} onClose={() => setSessForm(null)} onSaved={() => { setSessForm(null); reload(); }} />}
    </Screen>
  );
}

function Timeline({ block }) {
  const s = parseDay(block.start).getTime(), e = parseDay(block.end).getTime();
  const pos = (day) => `${Math.max(0, Math.min(100, ((parseDay(day).getTime() - s) / (e - s || 1)) * 100))}%`;
  return (
    <Card title="Block" tag={`Woche ${block.week_now} von ${block.weeks}`} span={4} className="os-block-card">
      <div className="os-block">
        <div className="os-phases">
          {block.phases.map((p) => (
            <div key={p.name} className={`os-phase${p.name === block.current ? " on" : ""}`}
              style={{ left: pos(p.start), width: `calc(${pos(p.end)} - ${pos(p.start)})`, "--pc": PHASE_COLOR[p.name] }}>
              <span>{p.name}</span><small>{fmtDay(p.start)}</small>
            </div>
          ))}
        </div>
        <div className="os-today-mark" style={{ left: pos(block.today) }}><span>heute</span></div>
        {block.markers.map((m) => (
          <div key={m.day + m.name} className={`os-race-mark p${m.priority}`} style={{ left: pos(m.day) }} title={`${m.name} · ${fmtDay(m.day)}`}>
            <i /><span>{m.name}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function RaceForm({ race, sports, onClose, onSaved }) {
  const [f, setF] = useState({ name: race.name || "", day: race.day || "", sport: race.sport || "ride", distance: race.distance || "", goal: race.goal || "",
    priority: race.priority || "A", notes: race.notes || "" });
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const body = { ...f, distance: f.distance || null, goal: f.goal || null, notes: f.notes || null };
    try {
      if (race.id) await api.put(`/os/races/${race.id}`, body); else await api.post("/os/races", body);
      toast("Rennen gespeichert");
      onSaved();
    } catch (err) { toast(err.message, "error"); setBusy(false); }
  };
  return (
    <Modal title={race.id ? "Rennen ändern" : "Rennen eintragen"} onClose={onClose}>
      <form className="form-grid" onSubmit={save}>
        <label>Name<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="z. B. Velothon Berlin" /></label>
        <label>Datum<input required type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /></label>
        <label>Sportart<select value={f.sport} onChange={(e) => setF({ ...f, sport: e.target.value })}>{Object.entries(sports).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Priorität<select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
          <option value="A">A – Saisonziel</option><option value="B">B – wichtig</option><option value="C">C – Training</option></select></label>
        <label>Distanz<input value={f.distance} onChange={(e) => setF({ ...f, distance: e.target.value })} placeholder="z. B. 120 km" /></label>
        <label>Ziel<input value={f.goal} onChange={(e) => setF({ ...f, goal: e.target.value })} placeholder="z. B. Unter 4 Stunden" /></label>
        <label className="full">Notizen<textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <div className="actions full"><button type="button" className="btn" onClick={onClose}>Abbrechen</button><button className="btn primary" disabled={busy}>Speichern</button></div>
      </form>
    </Modal>
  );
}

function SessionForm({ init, sports, onClose, onSaved }) {
  const [f, setF] = useState(init);
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.post("/os/sessions", { ...f, minutes: f.minutes ? Number(f.minutes) : null, details: f.details || null });
      onSaved();
    } catch (err) { toast(err.message, "error"); }
  };
  return (
    <Modal title={`Einheit am ${fmtDay(init.day)}`} onClose={onClose}>
      <form className="form-grid" onSubmit={save}>
        <label>Titel<input required autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="z. B. Grundlage, 4×8 min Schwelle" /></label>
        <label>Sportart<select value={f.sport} onChange={(e) => setF({ ...f, sport: e.target.value })}>{Object.entries(sports).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Dauer (Minuten)<input inputMode="numeric" value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value.replace(/\D/g, "") })} /></label>
        <label className="full">Details<input value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} placeholder="z. B. Z2, 200–220 W" /></label>
        <div className="actions full"><button type="button" className="btn" onClick={onClose}>Abbrechen</button><button className="btn primary">Planen</button></div>
      </form>
    </Modal>
  );
}
