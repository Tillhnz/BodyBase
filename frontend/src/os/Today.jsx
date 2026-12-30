import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api.js";
import { fmtDay, fmtMinutes, fmtNum } from "../fmt.js";
import { useDataVersion } from "../refresh.js";
import { EmptyState, Modal, useAsync } from "../components/ui.jsx";
import { HabitRow } from "../habits/HabitsToday.jsx";
import BodyLoadPanel, { BodyLoadMini } from "../components/BodyLoad.jsx";
import { Big, Card, Grid, OsLoading, Ring, Row, Screen, signed } from "./kit.jsx";
import { DayCurve, OsBars, OsLine, RouteLine, SPORT_COLORS } from "./charts.jsx";

const ringColor = (v) => (v == null ? "var(--mute)" : v >= 70 ? "var(--good)" : v >= 45 ? "var(--accent)" : "var(--warn)");

export default function Today() {
  const ver = useDataVersion();
  const navigate = useNavigate();
  const [{ data, error }] = useAsync(() => api.get("/os/today"), [ver]);
  if (error) return <EmptyState title="Heute ließ sich nicht laden" text={error.message} />;
  if (!data) return <OsLoading />;
  const d = data;
  const sports = [...new Set(d.week.days.flatMap((x) => Object.keys(x.by)))];
  const color = (s) => SPORT_COLORS[sports.indexOf(s) % SPORT_COLORS.length];
  const hrs = d.week.minutes / 60;
  const prev = d.week.prev_minutes / 60;
  const tsb = d.load.curve.at(-1);
  return (
    <Screen data={d} actions={<Link className="os-pill" to="/plan">Plan</Link>}>
      <Grid>
        <Card title="Bereitschaft" tag={d.readiness.value == null ? "fehlt" : "heute"} tone={d.readiness.value >= 70 ? "good" : d.readiness.value >= 45 ? "" : "warn"}
          span={2} source={[d.sources.hrv, d.sources.sleep].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" · ") || null}
          foot={`gegen deinen ${d.readiness.baseline_days}-Tage-Schnitt`}>
          <div className="os-ready">
            <Ring value={d.readiness.value || 0} color={ringColor(d.readiness.value)} size={164} stroke={13} label={`Bereitschaft ${d.readiness.value ?? "fehlt"}`}>
              <strong className="os-ring-num">{d.readiness.value ?? "–"}</strong><small>von 100</small>
            </Ring>
            <div className="os-rows">
              {d.readiness.drivers.map((x) => (
                <Row key={x.label} label={x.label} value={x.value} tone={x.good ? "good" : "warn"}
                  delta={x.delta_text ?? (x.delta != null ? `${signed(x.delta)} ${x.unit}` : null)} />
              ))}
            </div>
          </div>
          {d.readiness.history?.length > 2 && (
            <OsLine series={[{ key: "r", label: "Bereitschaft", data: d.readiness.history }]} height={92} band={[45, 70]} xLabels={false} />
          )}
        </Card>

        <Card title="Diese Woche" tag={`${fmtNum(hrs, 1)} h`} span={2} to="/training"
          foot={prev ? `Vorwoche ${fmtNum(prev, 1)} h` : null}>
          <Big value={hrs} digits={1} unit="Stunden" sub={Object.entries(d.week.km).map(([k, v]) => `${k} ${fmtNum(v, 1)} km`).join(" · ") || "noch keine Strecke"} />
          <OsBars height={118} format={(v) => fmtMinutes(v)}
            data={d.week.days.map((x) => ({ key: x.day, label: x.label, value: x.minutes, muted: x.future, tip: fmtDay(x.day),
              parts: Object.entries(x.by).map(([k, v]) => ({ label: k, value: v, color: color(k) })) }))} />
          {sports.length > 1 && <div className="os-legend">{sports.map((s) => <span key={s}><i style={{ background: color(s) }} />{s}</span>)}</div>}
        </Card>

        {d.latest && (
          <Card title="Letzte Einheit" tag={d.latest.sport_label} span={1} rows={d.latest.route ? 2 : 1} source={(d.latest.sources || [d.latest.source]).join(" · ")}
            to={`/activities/${d.latest.id}`}>
            {d.latest.route && <RouteLine polyline={d.latest.route} height={190} />}
            <div className="os-act-title">{d.latest.name}</div>
            <div className="os-kv">
              {d.latest.km != null && <span><b>{fmtNum(d.latest.km, 1)}</b> km</span>}
              <span><b>{fmtMinutes(d.latest.minutes)}</b></span>
              {d.latest.avg_hr && <span><b>{d.latest.avg_hr}</b> bpm</span>}
              {d.latest.elevation ? <span><b>{d.latest.elevation}</b> hm</span> : null}
            </div>
            <p className="os-note">{fmtDay(d.latest.day)}{d.latest.route ? " · Anfang und Ende um 500 m gekürzt"
              : ["ride", "run", "hike", "walk", "gravel", "mtb", "swim_open"].includes(d.latest.sport) ? " · ohne GPS-Strecke" : ""}</p>
          </Card>
        )}

        {d.race ? (
          <Card title="Renntag" tag={`${d.race.priority}-Rennen`} to="/plan">
            <Big value={d.race.days_left} unit={d.race.days_left === 1 ? "Tag" : "Tage"} sub={d.race.name} />
            <p className="os-note">{fmtDay(d.race.day)}{d.race.goal ? ` · Ziel ${d.race.goal}` : ""}{d.race.distance ? ` · ${d.race.distance}` : ""}</p>
            {d.race.before && <p className="os-note">Vorher: {d.race.before.name} in {d.race.before.days_left} Tagen ({d.race.before.priority})</p>}
          </Card>
        ) : (
          <Card title="Renntag" tag="offen" to="/plan">
            <p className="os-note">Noch kein Rennen eingetragen. Mit Datum und Ziel rechnet BodyBase die Phasen bis dahin.</p>
            <Link className="os-pill" to="/plan">Rennen eintragen</Link>
          </Card>
        )}

        {d.load.curve.length > 7 && (
          <Card title="Trainingsbelastung" tag={d.load.acwr ? `ACWR ${fmtNum(d.load.acwr, 2)}` : "42 Tage"} tone={d.load.acwr > 1.3 ? "warn" : d.load.acwr && d.load.acwr < 0.8 ? "" : "good"} span={2}
            foot="Fitness 42 Tage · Ermüdung 7 Tage">
            <div className="os-kv big">
              <span><b>{fmtNum(tsb.fitness, 0)}</b> Fitness</span>
              <span><b>{fmtNum(tsb.fatigue, 0)}</b> Ermüdung</span>
              <span className={tsb.form < -10 ? "t-warn" : "t-good"}><b>{signed(tsb.form)}</b> Form</span>
            </div>
            <OsLine height={130} area={false} format={(v) => fmtNum(v, 0)}
              series={[
                { key: "f", label: "Fitness", color: "var(--accent)", data: d.load.curve.map((p) => ({ day: p.day, value: p.fitness })) },
                { key: "a", label: "Ermüdung", color: "var(--c-heart)", data: d.load.curve.map((p) => ({ day: p.day, value: p.fatigue })) },
                { key: "t", label: "Form", color: "var(--c-recovery)", data: d.load.curve.map((p) => ({ day: p.day, value: p.form })) },
              ]} />
          </Card>
        )}

        {d.weight && (
          <Card title="Gewicht" tag="90 Tage" source={d.weight.source} to="/metric/weight">
            <Big value={d.weight.series.at(-1).value} digits={1} unit="kg"
              sub={d.weight.series.length > 7 ? `${signed(d.weight.series.at(-1).value - d.weight.series[0].value, 1)} kg seit ${fmtDay(d.weight.series[0].day)}` : null} />
            <OsLine height={80} xLabels={false} base={d.weight.goal || undefined} format={(v) => `${fmtNum(v, 1)} kg`}
              series={[{ key: "w", label: "Gewicht", color: "var(--c-body)", data: d.weight.series }]} />
          </Card>
        )}

        {d.body_battery && (
          <Card title="Körperbatterie" tag={d.body_battery.estimated ? "geschätzt" : "Garmin"} source={d.body_battery.source} to="/battery">
            <Big value={d.body_battery.now ?? d.body_battery.series.filter((p) => p.value != null).at(-1)?.value} unit="/ 100"
              sub={d.body_battery.estimated && d.body_battery.series.at(-1)?.value != null
                ? `morgens ${d.body_battery.series.at(-1).value}${d.body_battery.today?.forecast?.low != null ? ` · abends etwa ${d.body_battery.today.forecast.low}` : ""}` : null} />
            {d.body_battery.today
              ? <Link to="/battery" className="os-chart-link" aria-label="Tagesverlauf öffnen"><DayCurve points={d.body_battery.today.points} forecast={d.body_battery.today.forecast?.points} events={[...d.body_battery.today.events, ...(d.body_battery.today.forecast?.planned || [])]} height={96} /></Link>
              : <OsLine height={80} xLabels={false} zero series={[{ key: "b", label: "Body Battery", color: "var(--c-recovery)", data: d.body_battery.series }]}
                onPick={(day) => navigate(`/battery?day=${day}`)} />}
          </Card>
        )}

        <Card title="Schlafbedarf" tag="Nacht" to="/sleep" foot="aus Schlafschuld und Belastung">
          <Big value={d.sleep_need} format={(v) => fmtMinutes(v)} />
        </Card>

        <BodyLoadCard />
        <HabitsCard />
        <CoachCard />
      </Grid>
    </Screen>
  );
}

function HabitsCard() {
  const [items, setItems] = useState(null);
  useEffect(() => { api.get("/habits").then(setItems).catch(() => setItems([])); }, []);
  if (!items?.length) return null;
  const due = items.filter((h) => h.today.due);
  const done = due.filter((h) => h.today.done).length;
  const update = (h) => setItems((cur) => cur.map((x) => (x.id === h.id ? h : x)));
  return (
    <Card title="Checkliste" tag={`${done} von ${due.length}`} tone={done === due.length && due.length ? "good" : ""} span={2} to="/habits" className="os-habits">
      {due.map((h) => <HabitRow key={h.id} h={h} onChange={update} />)}
      {!due.length && <p className="os-note">Heute ist nichts fällig.</p>}
    </Card>
  );
}

function CoachCard() {
  const [items, setItems] = useState(null);
  const [all, setAll] = useState(false);
  useEffect(() => { api.get("/insights").then(setItems).catch(() => setItems([])); }, []);
  if (!items?.length) return null;
  return (
    <Card title="Coach" tag="Muster" span={2} foot="nur was nicht auf den ersten Blick zu sehen ist">
      <ul className="os-coach">
        {(all ? items : items.slice(0, 3)).map((x, i) => (
          <li key={i} className={x.type}>
            <div className="os-coach-top">{x.area && <span className="os-tag small">{x.area}</span>}<strong>{x.title}</strong></div>
            <p>{x.text}</p>
            {x.advice && <p className="os-coach-adv">{x.advice}</p>}
            {x.link && <Link className="link small" to={x.link}>Ansehen</Link>}
          </li>
        ))}
      </ul>
      {items.length > 3 && <button className="link small" onClick={() => setAll((a) => !a)}>{all ? "Weniger" : `Alle ${items.length} zeigen`}</button>}
    </Card>
  );
}

/** Kleine Körperkarte: welche Muskeln in den letzten 7 Tagen gearbeitet haben. Antippen öffnet die große Karte mit Filtern. */
function BodyLoadCard() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Card title="Körperkarte" tag="7 Tage" className="os-bodyload" foot="antippen für Zeitraum und Sportarten">
        <button type="button" className="os-tile-btn" onClick={() => setOpen(true)} aria-label="Körperkarte groß öffnen">
          <BodyLoadMini days={7} />
        </button>
      </Card>
      {open && (
        <Modal title="Beanspruchte Körperregionen" wide onClose={() => setOpen(false)}>
          <BodyLoadPanel bare />
          <div className="actions"><button className="btn" onClick={() => setOpen(false)}>Schließen</button></div>
        </Modal>
      )}
    </>
  );
}
