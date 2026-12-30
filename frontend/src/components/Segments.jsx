import { lazy, Suspense, useEffect, useState } from "react";
import { api } from "../api.js";
import { fmtDate, fmtNum } from "../fmt.js";
import { Sparkline } from "./charts.jsx";
import { toast } from "./feedback.jsx";
import { Segmented } from "./ui.jsx";

const Body3D = lazy(() => import("./Body3D.jsx"));
const MODES = [{ value: "muscle", label: "Muskelanteil" }, { value: "fat", label: "Fettanteil" }, { value: "change", label: "Veränderung" }];
const LEGEND = {
  muscle: ["Muskelanteil", "niedrigster", "höchster Anteil"],
  fat: ["Fettanteil", "niedrigster", "höchster Anteil"],
  change: ["Muskelmasse", "gesunken", "gestiegen"],
};

function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
}
function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}
/** Farbskala wie im 3D-Modell: Muskeln in der Akzentfarbe des Stils, Fett warm, Veränderung rot bis grün. */
function scale(mode) {
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  const toward = dark ? "#2a3240" : "#ffffff";
  if (mode === "change") return [cssVar("--signal", "#ff5d6c"), cssVar("--good", "#4ee39a")];
  const hi = cssVar(mode === "fat" ? "--c-metabolic" : "--accent", mode === "fat" ? "#ff8a3d" : "#2E6BFF");
  return [mix(hi, toward, 0.8), hi];
}
const OPEN_KEY = "bodybase-segments-open";
const RANGES = [{ value: 30, label: "1 M" }, { value: 90, label: "3 M" }, { value: 180, label: "6 M" }, { value: 365, label: "1 J" }];

function Change({ v, unit = "kg", invert = false }) {
  if (v == null) return <span className="muted">–</span>;
  const good = invert ? v < 0 : v > 0;
  const cls = Math.abs(v) < 0.05 ? "flat" : good ? "good" : "bad";
  return <span className={`delta ${cls}`}>{v > 0 ? "+" : ""}{fmtNum(v, 1)} {unit}</span>;
}

/** Muskel- und Fettmasse je Körpersegment (Withings Body Scan / Body Segment) im Vergleich zum Training. */
export default function Segments() {
  const [days, setDays] = useState(90);
  const [data, setData] = useState(null);
  const [mapping, setMapping] = useState(false);
  const [mode, setMode] = useState("muscle");
  const narrow = typeof window !== "undefined" && window.matchMedia?.("(max-width: 800px)").matches;
  const [values3d, setValues3d] = useState(null);
  const [range, setRange] = useState(null);
  const [, setLookTick] = useState(0);
  useEffect(() => {
    const f = () => setLookTick((x) => x + 1);
    window.addEventListener("themechange", f);
    return () => window.removeEventListener("themechange", f);
  }, []);
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(OPEN_KEY) === "1"; } catch { return false; } });
  const toggle = () => setOpen((o) => { try { localStorage.setItem(OPEN_KEY, o ? "0" : "1"); } catch { /* privat */ } return !o; });
  useEffect(() => { api.get(`/body-segments?days=${days}`).then(setData).catch(() => setData({ has_data: false })); }, [days]);
  useEffect(() => {
    if (!data?.has_data || !open) return;
    import("./Body3D.jsx").then((m) => { const r = m.segmentValues(data.segments, mode); setValues3d(r.values); setRange(r.range); }).catch(() => {});
  }, [data, mode, open]);
  if (!data) return null;
  if (!data.has_data) {
    return (
      <section className="panel cat-body segments">
        <h2>Muskel- und Fettverteilung</h2>
        <p className="muted small">Noch keine Messungen je Körperbereich. Die kommen von Withings-Waagen mit Segmentmessung (Body Scan, Body Segment).
          Ist Withings verbunden, unter Quellen → Withings einmal „Alles neu holen“, damit auch ältere Messungen ankommen.</p>
      </section>
    );
  }

  async function relabel(pos, part) {
    const labels = Object.fromEntries(data.segments.map((s) => [String(s.position), s.part]));
    labels[String(pos)] = part;
    try {
      await api.put("/body-segments/labels", { labels });
      setData(await api.get(`/body-segments?days=${days}`));
    } catch (e) { toast(e.message, "error"); }
  }
  async function reset() {
    await api.put("/body-segments/labels", { labels: {} });
    setData(await api.get(`/body-segments?days=${days}`));
  }

  const lastDay = data.segments[0]?.muscle?.last_day || data.segments[0]?.fat?.last_day;
  const maxKg = Math.max(...data.regions.map((r) => (r.muscle_kg || 0) + (r.fat_kg || 0)), 1);
  const compact = (
    <div className="seg-compact">
      <div className="seg-key"><span><i className="mus" />Muskeln</span><span><i className="fat" />Fett</span><span className="muted">Balkenlänge = Masse des Bereichs</span></div>
      {data.regions.map((r) => {
        const fatPct = r.fat_kg != null && r.muscle_kg ? Math.round((r.fat_kg / (r.fat_kg + r.muscle_kg)) * 100) : null;
        return (
          <div key={r.region} className="seg-row2">
            <strong>{r.region}</strong>
            <div className="seg-bar" style={{ width: `${(((r.muscle_kg || 0) + (r.fat_kg || 0)) / maxKg) * 100}%` }}
              title={`${fmtNum(r.muscle_kg, 1)} kg Muskeln${r.fat_kg != null ? `, ${fmtNum(r.fat_kg, 1)} kg Fett` : ""}`}>
              <i className="mus" style={{ flexGrow: r.muscle_kg || 0 }} />
              {r.fat_kg != null && <i className="fat" style={{ flexGrow: r.fat_kg }} />}
            </div>
            <span className="seg-nums">
              <span>{fmtNum(r.muscle_kg, 1)} kg <Change v={r.change_kg} /></span>
              {r.fat_kg != null && <span className="muted">{fmtNum(r.fat_kg, 1)} kg Fett{fatPct != null ? ` · ${fatPct} %` : ""} <Change v={r.fat_change_kg} invert /></span>}
            </span>
          </div>
        );
      })}
    </div>
  );
  const [cLo, cHi] = scale(mode);
  const fmtR = (v) => (range?.unit === "kg" ? `${v > 0 ? "+" : ""}${fmtNum(v, 1)} kg` : `${fmtNum(v, 0)} %`);

  return (
    <section className={`panel cat-body segments${open ? " open" : ""}`}>
      <div className="panel-head">
        <h2>Muskel- und Fettverteilung</h2>
        <Segmented value={days} onChange={setDays} options={RANGES} label="Zeitraum" />
      </div>
      {compact}
      <button type="button" className="seg-toggle" onClick={toggle} aria-expanded={open}>
        <span className="muted">Letzte Messung {fmtDate(lastDay)}</span>
        <span className="score-chev">{open ? "Weniger" : "3D-Modell und Details"}</span>
      </button>
      {open && (<>
      <p className="small muted" style={{ marginTop: 0 }}>Muskel- und Fettmasse je Körperbereich von deiner Waage, verglichen mit dem Training in diesem Zeitraum (Krafttraining, Ausdauer, Gewohnheiten).</p>
      <div className="seg-3d">
        <div>
          <Segmented value={mode} onChange={setMode} options={MODES} label="Darstellung" />
          <Suspense fallback={<p className="muted small">Lade 3D-Modell …</p>}>
            <Body3D values={values3d} mode={mode} height={narrow ? 260 : 380} />
          </Suspense>
          {range && (
            <div className="seg-scale" aria-label={`${LEGEND[mode][0]} von ${fmtR(range.min)} bis ${fmtR(range.max)}`}>
              <span>{LEGEND[mode][1]}<b>{fmtR(range.min)}</b></span>
              <i style={{ background: mode === "change" ? `linear-gradient(90deg, ${cLo}, var(--line-2) 50%, ${cHi})` : `linear-gradient(90deg, ${cLo}, ${cHi})` }} />
              <span className="r">{LEGEND[mode][2]}<b>{fmtR(range.max)}</b></span>
            </div>
          )}
        </div>
        <div className="region-grid">
        {data.regions.map((r) => (
          <div key={r.region} className="region-card">
            <div className="region-top"><strong>{r.region}</strong><span className="muted small">{fmtNum(r.muscle_kg, 1)} kg Muskeln</span></div>
            <div className="region-nums">
              <span><b><Change v={r.change_kg} /></b><small>{r.change_pct != null ? `${r.change_pct > 0 ? "+" : ""}${fmtNum(r.change_pct, 1)} %` : "Veränderung"}</small></span>
              <span><b>{fmtNum(r.load)}</b><small>Trainingspunkte</small></span>
            </div>
            <p className="small">{r.comment}</p>
          </div>
        ))}
        </div>
      </div>
      <div className="table-wrap" style={{ marginTop: "1rem" }}>
        <table className="table compact">
          <thead><tr><th>Bereich</th><th className="num">Muskeln</th><th className="num">Δ</th><th>Verlauf</th><th className="num">Fett</th><th className="num">Δ</th></tr></thead>
          <tbody>{data.segments.filter((s) => s.part !== "ignore").map((s) => (
            <tr key={s.position}>
              <td>{s.label}</td>
              <td className="num">{s.muscle ? `${fmtNum(s.muscle.last, 1)} kg` : "–"}</td>
              <td className="num"><Change v={s.muscle?.change} /></td>
              <td style={{ width: 120, "--c": "var(--c-body)" }}>{s.muscle?.series?.length > 1 && <Sparkline data={s.muscle.series} height={28} />}</td>
              <td className="num">{s.fat ? `${fmtNum(s.fat.last, 1)} kg` : "–"}</td>
              <td className="num"><Change v={s.fat?.change} invert /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="hint">{data.measurements} Messungen, zuletzt {fmtDate(data.segments[0]?.muscle?.last_day || data.segments[0]?.fat?.last_day)}.
        {" "}<button className="link quiet small" onClick={() => setMapping(!mapping)}>{mapping ? "Zuordnung schließen" : "Zuordnung der Bereiche"}</button></p>
      {mapping && (
        <div className="segment-map">
          <p className="small">Withings meldet die Bereiche als Nummer (2 rechter Arm, 3 linker Arm, 10 linkes Bein, 11 rechtes Bein, 12 Rumpf). Sollte etwas nicht zur Withings-App passen, kannst du es hier ändern:</p>
          {data.segments.map((s) => (
            <label key={s.position} className="segment-row">
              <span>Code {s.position} · {s.muscle ? `${fmtNum(s.muscle.last, 2)} kg Muskeln` : s.fat ? `${fmtNum(s.fat.last, 2)} kg Fett` : ""}</span>
              <select value={s.part} onChange={(e) => relabel(s.position, e.target.value)}>
                {Object.entries(data.parts).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
          ))}
          {data.custom_labels && <button className="btn small" onClick={reset}>Automatische Zuordnung</button>}
        </div>
      )}
      </>)}
    </section>
  );
}
