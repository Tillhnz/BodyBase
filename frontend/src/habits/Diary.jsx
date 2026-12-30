import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import { fmtLongDay, fmtNum, parseDay, todayIso } from "../fmt.js";
import { toast } from "../components/feedback.jsx";
import HabitsToday from "./HabitsToday.jsx";

const SCALES = [
  { key: "mood", label: "Stimmung", words: ["sehr schlecht", "eher schlecht", "okay", "gut", "sehr gut"] },
  { key: "energy", label: "Energie", words: ["leer", "müde", "normal", "frisch", "voller Energie"] },
  { key: "stress", label: "Stress", words: ["keiner", "wenig", "etwas", "viel", "sehr viel"], invert: true },
];
const MORNING_KEY = "bodybase-morning-diary";

export function morningDiaryEnabled() {
  try { return localStorage.getItem(MORNING_KEY) !== "off"; } catch { return true; }
}
export function setMorningDiary(on) {
  try { localStorage.setItem(MORNING_KEY, on ? "on" : "off"); } catch { /* privat */ }
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const shift = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return iso(d); };

/** Tagebuch: Stimmung, Energie, Stress, Schlagworte und Notiz – plus was die Schlagworte bei dir bewirken. */
export default function Diary() {
  const [day, setDay] = useState(todayIso());
  const [tags, setTags] = useState([]);
  const [tick, setTick] = useState(0);
  const isToday = day === todayIso();
  const morning = new Date().getHours() < 12;
  useEffect(() => { api.get("/diary/tags").then(setTags).catch(() => setTags([])); }, [tick]);
  return (
    <div className="diary">
      <div className="diary-days">
        <button className="btn small" onClick={() => setDay(shift(day, -1))} aria-label="Vortag">‹</button>
        <strong>{isToday ? "Heute" : day === shift(todayIso(), -1) ? "Gestern" : fmtLongDay(parseDay(day))}</strong>
        <button className="btn small" onClick={() => setDay(shift(day, 1))} disabled={isToday} aria-label="Nächster Tag">›</button>
        {!isToday && <button className="link small" onClick={() => setDay(todayIso())}>zu heute</button>}
      </div>
      <div className="diary-grid">
        <Entry key={day} day={day} tags={tags} onSaved={() => setTick((t) => t + 1)} title={isToday ? "Wie geht's dir heute?" : "Wie ging's dir?"} />
        {isToday && morning && <Entry key={`y-${day}`} day={shift(day, -1)} tags={tags} onSaved={() => setTick((t) => t + 1)} compact
          title="Was war gestern?" hint="Alkohol, spät gegessen, Sauna … wirkt meist auf die Nacht danach." />}
        <div className="diary-habits"><HabitsToday /></div>
        <Effects tick={tick} />
      </div>
      <MorningToggle />
    </div>
  );
}

function Entry({ day, tags, onSaved, title, hint, compact = false }) {
  const [e, setE] = useState(null);
  const [newTag, setNewTag] = useState("");
  const timer = useRef(null);
  useEffect(() => { api.get(`/diary/${day}`).then(setE).catch(() => setE({ day, tags: [], note: "" })); }, [day]);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!e) return <section className="panel diary-entry"><p className="muted small">Lade …</p></section>;
  async function save(patch, quiet = false) {
    const next = { ...e, ...patch };
    setE(next);
    try {
      const r = await api.put(`/diary/${day}`, patch);
      setE((cur) => ({ ...cur, filled: r.filled }));
      onSaved?.();
      if (!quiet) toast("Gespeichert");
    } catch (err) { toast(err.message, "error"); }
  }
  const toggleTag = (t) => save({ tags: e.tags.includes(t) ? e.tags.filter((x) => x !== t) : [...e.tags, t] }, true);
  const addTag = (ev) => {
    ev.preventDefault();
    const t = newTag.trim();
    if (!t) return;
    setNewTag("");
    if (!e.tags.includes(t)) save({ tags: [...e.tags, t] }, true);
  };
  const noteChange = (v) => {
    setE({ ...e, note: v });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save({ note: v }, true), 800);
  };
  const shown = [...new Set([...tags.map((t) => t.tag), ...e.tags])];
  return (
    <section className={`panel diary-entry${compact ? " compact" : ""}`}>
      <div className="panel-head"><h2>{title}</h2>{e.filled && <span className="pill good">eingetragen</span>}</div>
      {hint && <p className="small muted" style={{ marginTop: 0 }}>{hint}</p>}
      {!compact && SCALES.map((s) => (
        <div key={s.key} className="diary-scale">
          <span className="diary-scale-label">{s.label}{e[s.key] ? <small>{s.words[e[s.key] - 1]}</small> : null}</span>
          <div className="diary-dots" role="radiogroup" aria-label={s.label}>
            {[1, 2, 3, 4, 5].map((v) => (
              <button key={v} type="button" role="radio" aria-checked={e[s.key] === v} title={s.words[v - 1]}
                className={`diary-dot v${s.invert ? 6 - v : v}${e[s.key] === v ? " on" : ""}`}
                onClick={() => save({ [s.key]: e[s.key] === v ? null : v }, true)}>{v}</button>
            ))}
          </div>
        </div>
      ))}
      <div className="diary-tags-head small muted">{compact ? "Schlagworte für gestern" : "Was war heute?"}</div>
      <div className="chips diary-tags" role="group" aria-label="Schlagworte">
        {shown.map((t) => (
          <button type="button" key={t} className={`chip${e.tags.includes(t) ? " on" : ""}`} aria-pressed={e.tags.includes(t)} onClick={() => toggleTag(t)}>{t}</button>
        ))}
      </div>
      <form className="diary-add" onSubmit={addTag}>
        <input value={newTag} onChange={(ev) => setNewTag(ev.target.value)} placeholder="Eigenes Schlagwort, z. B. Magnesium abends" maxLength={40} />
        <button className="btn small" disabled={!newTag.trim()}>Hinzufügen</button>
      </form>
      {!compact && (
        <label className="diary-note">
          <span className="small muted">Notiz</span>
          <textarea rows={3} value={e.note || ""} onChange={(ev) => noteChange(ev.target.value)} placeholder="Was dir auffällt – wird automatisch gespeichert" maxLength={4000} />
        </label>
      )}
    </section>
  );
}

function Effects({ tick }) {
  const [data, setData] = useState(null);
  useEffect(() => { api.get("/diary/effects").then(setData).catch(() => setData([])); }, [tick]);
  if (!data) return null;
  const ready = data.filter((x) => !x.pending && x.rows.length);
  const pending = data.filter((x) => x.pending);
  return (
    <section className="panel diary-effects">
      <div className="panel-head"><h2>Was es bei dir bewirkt</h2><Link className="link small" to="/analysis?ansicht=statistik">in der Analyse</Link></div>
      {!data.length && <p className="muted small">Sobald du ein paar Tage Schlagworte einträgst, vergleicht BodyBase die Nacht und den Morgen danach mit Tagen ohne.</p>}
      {ready.map((x) => (
        <div key={x.tag} className="diary-effect">
          <div className="diary-effect-head"><strong>{x.tag}</strong><span className="tiny muted">{x.n_on} Tage mit, {x.n_off} ohne</span></div>
          <ul>
            {x.rows.slice(0, 4).map((r) => (
              <li key={r.key} className={r.good === true ? "good" : r.good === false ? "bad" : ""}>
                <span>{r.label}</span>
                <b>{r.diff > 0 ? "+" : ""}{fmtNum(r.diff, Math.abs(r.diff) < 10 && r.diff % 1 ? 1 : 0)}{r.unit ? ` ${r.unit}` : ""}</b>
                <small>{r.pct != null ? `${r.pct > 0 ? "+" : ""}${r.pct} %` : ""}{r.clear ? "" : " · noch unsicher"}</small>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {pending.length > 0 && (
        <p className="tiny muted">Noch zu wenig Tage für: {pending.map((x) => `${x.tag} (${x.n_on}/3)`).join(", ")}</p>
      )}
    </section>
  );
}

function MorningToggle() {
  const [on, setOn] = useState(morningDiaryEnabled());
  return (
    <label className="diary-morning small muted">
      <input type="checkbox" checked={on} onChange={(e) => { setMorningDiary(e.target.checked); setOn(e.target.checked); }} />
      Morgens beim Öffnen der App zuerst hier starten (auf diesem Gerät)
    </label>
  );
}
