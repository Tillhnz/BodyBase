import { Link } from "react-router-dom";
import { api } from "../api.js";
import { fmtDay, fmtMinutes, fmtNum } from "../fmt.js";
import { useDataVersion } from "../refresh.js";
import { EmptyState, SportIcon, useAsync } from "../components/ui.jsx";
import { Big, Card, Grid, OsLoading, Row, Screen, signed } from "./kit.jsx";
import { Donut, HrTrace, OsBars, OsLine, SPORT_COLORS } from "./charts.jsx";

export default function Training() {
  const ver = useDataVersion();
  const [{ data, error }] = useAsync(() => api.get("/os/training"), [ver]);
  if (error) return <EmptyState title="Training ließ sich nicht laden" text={error.message} />;
  if (!data) return <OsLoading />;
  const d = data;
  const mixColor = (i) => SPORT_COLORS[i % SPORT_COLORS.length];
  const last = d.load.curve.at(-1);
  const mixTotal = d.mix.reduce((a, m) => a + m.minutes, 0);
  return (
    <Screen data={d} actions={<>
      <Link className="os-pill" to="/strength/log">Training starten</Link>
      <Link className="os-pill ghost" to="/activities">Alle Einheiten</Link>
      <Link className="os-pill ghost" to="/heatmap">Heatmap</Link>
    </>}>
      <Grid>
        <Card title="Letzte Einheiten" tag="14 Tage" span={2} rows={2} to="/activities" className="os-list-card">
          {d.recent.length ? (
            <ul className="os-list">
              {d.recent.map((a) => (
                <li key={a.id}>
                  <Link to={`/activities/${a.id}`}>
                    <span className="os-list-ico"><SportIcon sport={a.sport} /></span>
                    <span className="os-list-main"><b>{a.name}</b><small>{fmtDay(a.day)} · {a.source}</small></span>
                    <span className="os-list-num">{a.km ? `${fmtNum(a.km, 1)} km` : fmtMinutes(a.minutes)}<small>{a.km ? fmtMinutes(a.minutes) : a.avg_hr ? `${a.avg_hr} bpm` : ""}</small></span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="os-note">In den letzten zwei Wochen ist keine Einheit angekommen.</p>}
        </Card>

        {d.long_hr && (
          <Card title="Längste Einheit" tag={d.long_hr.activity.sport_label} span={2} source={d.long_hr.activity.source} to={`/activities/${d.long_hr.activity.id}`}>
            <div className="os-kv big">
              <span><b>{fmtMinutes(d.long_hr.activity.minutes)}</b></span>
              {d.long_hr.activity.km && <span><b>{fmtNum(d.long_hr.activity.km, 1)}</b> km</span>}
              <span><b>{d.long_hr.avg}</b> bpm Schnitt</span>
              <span><b>{d.long_hr.max}</b> max</span>
            </div>
            <HrTrace points={d.long_hr.points} height={140} />
            <p className="os-note">{d.long_hr.activity.name} · {fmtDay(d.long_hr.activity.day)}</p>
          </Card>
        )}

        {d.mix.length > 0 && (
          <Card title="Trainingsmix" tag="28 Tage" span={2}>
            <div className="os-mix">
              <Donut size={150} items={d.mix.map((m, i) => ({ label: m.label, value: m.minutes, color: mixColor(i) }))}
                center={<><strong>{fmtNum(mixTotal / 60, 1)}</strong><small>Stunden</small></>} />
              <div className="os-rows">
                {d.mix.slice(0, 6).map((m, i) => (
                  <Row key={m.label} label={<><i className="os-swatch-dot" style={{ background: mixColor(i) }} />{m.label}</>} value={fmtMinutes(m.minutes)} delta={`${Math.round(m.share * 100)} %`} />
                ))}
              </div>
            </div>
          </Card>
        )}

        <Card title="Wochenumfang" tag="12 Wochen" span={2}>
          <Big value={d.weeks.at(-1).hours} digits={1} unit="h diese Woche" sub={`Schnitt ${fmtNum(d.weeks.slice(0, -1).reduce((a, w) => a + w.hours, 0) / Math.max(1, d.weeks.length - 1), 1)} h`} />
          <OsBars height={120} format={(v) => `${fmtNum(v, 1)} h`} labelEvery={3}
            data={d.weeks.map((w, i) => ({ key: w.week, label: w.label.replace("KW ", ""), value: w.hours, tip: `${w.label} ab ${fmtDay(w.week)}`, today: i === d.weeks.length - 1 }))} />
        </Card>

        {d.load.curve.length > 0 && (
          <Card title="Form" tag={d.load.flag} tone={d.load.flag === "hoch" ? "warn" : d.load.flag === "im Plan" ? "good" : ""} span={2}
            foot={d.load.acwr ? `ACWR ${fmtNum(d.load.acwr, 2)} · akut zu chronisch` : null}>
            <div className="os-kv big">
              <span><b>{fmtNum(last.fitness, 0)}</b> Fitness</span>
              <span><b>{fmtNum(last.fatigue, 0)}</b> Ermüdung</span>
              <span className={last.form < -10 ? "t-warn" : "t-good"}><b>{signed(last.form)}</b> Form</span>
            </div>
            <OsLine height={120} area={false} format={(v) => fmtNum(v, 0)}
              series={[
                { key: "f", label: "Fitness", data: d.load.curve.map((p) => ({ day: p.day, value: p.fitness })) },
                { key: "a", label: "Ermüdung", color: "var(--c-heart)", data: d.load.curve.map((p) => ({ day: p.day, value: p.fatigue })) },
                { key: "t", label: "Form", color: "var(--c-recovery)", data: d.load.curve.map((p) => ({ day: p.day, value: p.form })) },
              ]} />
          </Card>
        )}

        {d.lifts.length > 0 && (
          <Card title="Kraftblock" tag="4 Wochen" span={2} to="/strength">
            <div className="os-rows">
              {d.lifts.map((l) => <Row key={l.name} label={l.name} value={`${fmtNum(l.best_kg, 1)} kg`} delta={`${l.sets} Sätze`} />)}
            </div>
          </Card>
        )}
      </Grid>
    </Screen>
  );
}
