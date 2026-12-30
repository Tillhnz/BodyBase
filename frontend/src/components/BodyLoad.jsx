import { useEffect, useState } from "react";
import { api } from "../api.js";
import { fmtNum } from "../fmt.js";
import BodyMap from "./BodyMap.jsx";
import { Segmented } from "./ui.jsx";

const LOAD_RANGES = [{ value: 7, label: "7 Tage" }, { value: 30, label: "30 Tage" }, { value: 90, label: "90 Tage" }, { value: 365, label: "1 Jahr" }];

/** Welche Körperregionen im Zeitraum beansprucht wurden: Krafttraining plus Rad, Laufen, Klettern & Co. */
const LOAD_COLORS = {
  strength: "var(--c-activity)", ride: "var(--c-recovery)", run: "var(--c-heart)", climb: "var(--c-sleep)", habits: "var(--c-nutrition)",
  swim: "var(--c-body)", hike: "var(--c-recovery)", walk: "var(--mute)", row: "var(--c-body)", ski: "var(--c-body)",
  yoga: "var(--c-sleep)", team: "var(--c-metabolic)", cardio: "var(--c-metabolic)",
};

/** Welche Körperregionen im Zeitraum beansprucht wurden; filterbar nach Aktivitätsart. */
export default function BodyLoadPanel({ refreshKey, bare = false }) {
  const [days, setDays] = useState(() => { try { return Number(localStorage.getItem("bodybase-load-days")) || 30; } catch { return 30; } });
  const [data, setData] = useState(null);
  const [only, setOnly] = useState([]); // leer = alle Arten
  useEffect(() => {
    try { localStorage.setItem("bodybase-load-days", String(days)); } catch { /* privat */ }
    api.get(`/strength/body-load?days=${days}`).then(setData).catch(() => setData(null));
  }, [days, refreshKey]);
  const cats = data?.categories || [];
  const active = only.filter((k) => cats.some((c) => c.key === k));
  const labels = Object.fromEntries(cats.map((c) => [c.key, c.label]));
  const values = {};
  const detail = {};
  for (const m of data?.muscles || []) {
    const parts = Object.entries(m.by || {}).filter(([k]) => !active.length || active.includes(k));
    const v = parts.reduce((a, [, x]) => a + x, 0);
    if (v > 0) {
      values[m.muscle] = Math.round(v * 10) / 10;
      detail[m.muscle] = parts.sort((a, b) => b[1] - a[1]).map(([k, x]) => `${labels[k] || k} ${fmtNum(x, x < 10 && x % 1 ? 1 : 0)}`).join(" · ");
    }
  }
  const toggle = (k) => setOnly((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]));
  const color = active.length === 1 ? LOAD_COLORS[active[0]] || "var(--c-activity)" : "var(--c-activity)";
  return (
    <section className={bare ? "body-load bare" : "panel cat-activity"}>
      <div className="panel-head">
        {!bare && <h2>Beanspruchte Körperregionen</h2>}
        <Segmented value={days} onChange={setDays} options={LOAD_RANGES} label="Zeitraum" />
      </div>
      {!data ? <p className="muted small">Lade …</p> : !cats.length ? (
        <p className="muted">Im Zeitraum gibt es kein Training. Krafttraining, Radfahren, Laufen, Klettern und andere Sportarten erscheinen hier als Körperkarte.</p>
      ) : (
        <>
          <div className="chips load-filter" role="group" aria-label="Nach Aktivität filtern">
            <button type="button" className={`chip${!active.length ? " on" : ""}`} onClick={() => setOnly([])}>Alle</button>
            {cats.map((c) => (
              <button type="button" key={c.key} className={`chip${active.includes(c.key) ? " on" : ""}`} style={{ "--c": LOAD_COLORS[c.key] || "var(--iris)" }}
                onClick={() => toggle(c.key)} title={c.detail} aria-pressed={active.includes(c.key)}>
                <i />{c.label}<span className="chip-sub">{c.detail}</span>
              </button>
            ))}
          </div>
          <BodyMap values={values} unit="Punkte" detail={detail} color={color} levels />
          <p className="hint">Tippe eine oder mehrere Aktivitäten an, um nur deren Belastung zu sehen. Ein Punkt entspricht etwa einem Arbeitssatz; Ausdauer zählt je 10 Minuten anteilig für die beteiligten Muskeln, Gewohnheiten mit 12 Wiederholungen je Satz.</p>
        </>
      )}
    </section>
  );
}

/** Kleine Körperkarte (nur die Figuren) für eine Kachel. */
export function BodyLoadMini({ days = 7 }) {
  const [data, setData] = useState(null);
  useEffect(() => { api.get(`/strength/body-load?days=${days}`).then(setData).catch(() => setData({ muscles: [] })); }, [days]);
  if (!data) return <div className="body-mini-skel" />;
  const values = {};
  for (const m of data.muscles || []) {
    const v = Object.values(m.by || {}).reduce((a, x) => a + x, 0);
    if (v > 0) values[m.muscle] = v;
  }
  return <BodyMap values={values} unit="Punkte" list={false} size="sm" levels legend={false} />;
}

export function bodyLoadTop(data, n = 3) {
  return (data?.muscles || []).map((m) => [m.muscle, Object.values(m.by || {}).reduce((a, x) => a + x, 0)]).sort((a, b) => b[1] - a[1]).slice(0, n);
}
