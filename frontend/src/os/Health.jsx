import { useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api.js";
import { fmtDay, fmtMinutes, fmtNum } from "../fmt.js";
import { useDataVersion } from "../refresh.js";
import { EmptyState, useAsync } from "../components/ui.jsx";
import Health from "../pages/Health.jsx";
import { Big, Card, Grid, OsLoading, Ring, Row, Screen, signed } from "./kit.jsx";
import { DotStrip, OsBars, OsLine } from "./charts.jsx";

const STAGES = [
  ["deep", "Tief", "#5b45d6"], ["rem", "REM", "#a99cff"], ["light", "Leicht", "color-mix(in srgb, var(--c-sleep) 45%, var(--line-2))"], ["awake", "Wach", "var(--warn)"],
];

export default function OsHealth() {
  const ver = useDataVersion();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [{ data, error }] = useAsync(() => api.get("/os/health"), [ver]);
  const deep = params.get("c");
  useEffect(() => {
    if (deep && data) setTimeout(() => document.getElementById("messgroessen")?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
  }, [deep, data]);
  if (error) return <EmptyState title="Gesundheit ließ sich nicht laden" text={error.message} />;
  if (!data) return <OsLoading />;
  const d = data;
  const s = d.sleep;
  return (
    <Screen data={d} actions={<><Link className="os-pill" to="/analysis">Analyse</Link><a className="os-pill ghost" href="#messgroessen">Alle Messgrößen</a></>}>
      <Grid>
        {s && (
          <Card title="Letzte Nacht" tag={s.score != null ? `Score ${s.score}` : fmtDay(s.day)} tone={s.score >= 75 ? "good" : s.score && s.score < 55 ? "warn" : ""}
            span={2} source={s.source} to={`/sleep/${s.day}`}>
            <div className="os-ready">
              <Ring size={164} stroke={13} max={Math.max(s.need || 480, s.asleep + (s.awake || 0))} label="Schlafphasen"
                parts={STAGES.filter(([k]) => s[k]).map(([k, , c]) => ({ value: s[k], color: c }))}>
                <strong className="os-ring-num sm">{fmtMinutes(s.asleep)}</strong><small>{s.need ? `Bedarf ${fmtMinutes(s.need)}` : "geschlafen"}</small>
              </Ring>
              <div className="os-rows">
                {STAGES.filter(([k]) => s[k] != null).map(([k, l, c]) => (
                  <Row key={k} label={<><i className="os-swatch-dot" style={{ background: c }} />{l}</>} value={fmtMinutes(s[k])}
                    delta={s.asleep ? `${Math.round((s[k] / s.asleep) * 100)} %` : null} />
                ))}
                {s.efficiency != null && <Row label="Effizienz" value={`${Math.round(s.efficiency)} %`} />}
              </div>
            </div>
          </Card>
        )}

        {d.hrv && (
          <Card title="HRV" tag="28 Tage" span={2} source={d.hrv.source} to="/metric/hrv" foot={d.hrv.baseline ? `Schnitt ${Math.round(d.hrv.baseline)} ms` : null}>
            <Big value={d.hrv.series.at(-1).value} unit="ms" sub={d.hrv.baseline ? `${signed(d.hrv.series.at(-1).value - d.hrv.baseline)} ms zum Schnitt` : null} />
            <OsLine height={120} format={(v) => `${Math.round(v)} ms`} band={d.hrv.baseline ? [d.hrv.baseline * 0.93, d.hrv.baseline * 1.07] : undefined}
              series={[{ key: "h", label: "HRV", color: "var(--c-recovery)", data: d.hrv.series }]} />
          </Card>
        )}

        {d.nights.some((n) => n.asleep) && (
          <Card title="Schlaf" tag="7 Nächte" span={2} to="/sleep" foot="Linie: Bedarf der Nacht">
            <OsBars height={130} format={(v) => fmtMinutes(v)} color="var(--c-sleep)" goal={Math.round(d.nights.reduce((a, n) => a + (n.need || 0), 0) / 7) || undefined}
              data={d.nights.map((n) => ({ key: n.day, label: fmtDay(n.day).slice(0, 2), value: n.asleep, tip: `${fmtDay(n.day)}${n.need ? ` · Bedarf ${fmtMinutes(n.need)}` : ""}` }))} />
          </Card>
        )}

        {d.resting_hr && (
          <Card title="Ruhepuls" tag="28 Tage" source={d.resting_hr.source} to="/metric/resting_hr">
            <Big value={d.resting_hr.series.at(-1).value} unit="bpm" sub={d.resting_hr.baseline ? `${signed(d.resting_hr.series.at(-1).value - d.resting_hr.baseline)} zum Schnitt` : null} />
            <OsLine height={70} xLabels={false} format={(v) => `${Math.round(v)} bpm`} series={[{ key: "r", label: "Ruhepuls", color: "var(--c-heart)", data: d.resting_hr.series }]} />
          </Card>
        )}

        {d.vo2max && (
          <Card title="VO₂max" tag={d.vo2max.fitness_age ? `Fitnessalter ${d.vo2max.fitness_age}` : "1 Jahr"} source={d.vo2max.source} to="/metric/vo2max">
            <Big value={d.vo2max.value} digits={1} unit="ml/kg/min" />
            <OsLine height={64} xLabels={false} format={(v) => fmtNum(v, 1)} series={[{ key: "v", label: "VO₂max", data: d.vo2max.series }]} />
          </Card>
        )}

        {d.stress && (
          <Card title="Stress" tag="täglich" source={d.stress.source} to="/metric/stress">
            <Big value={d.stress.series.at(-1).value} sub="heute" />
            <DotStrip data={d.stress.series.slice(-21)} invert color="var(--c-metabolic)" />
          </Card>
        )}

        {d.body_battery && (
          <Card title="Körperbatterie" tag={d.body_battery.estimated ? "geschätzt" : "Garmin"} source={d.body_battery.source} to="/battery" span={2}
            foot={d.body_battery.estimated ? "aus HRV, Ruhepuls, Schlaf und Belastung" : null}>
            <Big value={d.body_battery.now ?? d.body_battery.series.at(-1).value} unit="/ 100"
              sub={d.body_battery.estimated ? "jetzt · Linien: morgens geladen und Tiefstwert am Abend" : null} />
            <OsLine height={120} zero onPick={(day) => navigate(`/battery?day=${day}`)} format={(v) => `${Math.round(v)}`}
              series={[
                { key: "hi", label: d.body_battery.estimated ? "Morgens" : "Body Battery", color: "var(--c-recovery)", data: d.body_battery.series },
                ...(d.body_battery.estimated ? [{ key: "lo", label: "Abends", color: "var(--warn)", data: d.body_battery.series.map((p) => ({ day: p.day, value: p.low })) }] : []),
              ]} /></Card>
        )}

        {d.bio_age && (
          <Card title="Biologisches Alter" tag={`${signed(d.bio_age.delta, 1)} J`} tone={d.bio_age.delta <= 0 ? "good" : "warn"} to="/analysis?ansicht=bioalter">
            <Big value={d.bio_age.value} digits={1} unit="Jahre" sub={`kalendarisch ${fmtNum(d.bio_age.age, 1)}`} />
          </Card>
        )}

        {d.body && (
          <Card title="Körper" tag="6 Monate" span={2} source={d.body.source} to="/health?c=body">
            <div className="os-kv big">
              {d.body.weight.length > 0 && <span><b>{fmtNum(d.body.weight.at(-1).value, 1)}</b> kg</span>}
              {d.body.body_fat.length > 0 && <span><b>{fmtNum(d.body.body_fat.at(-1).value, 1)}</b> % Fett</span>}
            </div>
            <OsLine height={110} area={false}
              series={[
                ...(d.body.weight.length ? [{ key: "w", label: "Gewicht", color: "var(--c-body)", data: d.body.weight }] : []),
                ...(d.body.body_fat.length && !d.body.weight.length ? [{ key: "f", label: "Körperfett", color: "var(--c-metabolic)", data: d.body.body_fat }] : []),
              ]} format={(v) => fmtNum(v, 1)} />
          </Card>
        )}

        {d.labs && (
          <Card title="Blutwerte" tag={d.labs.off.length ? `${d.labs.off.length} außerhalb` : "alle im Bereich"} tone={d.labs.off.length ? "warn" : "good"} to="/health?c=blood">
            <Big value={d.labs.count} unit="Werte" sub={d.labs.day ? `zuletzt ${fmtDay(d.labs.day)}` : null} />
            {d.labs.off.length > 0 && <p className="os-note">{d.labs.off.slice(0, 4).join(", ")}</p>}
          </Card>
        )}

        {[["respiratory_rate", "Atemfrequenz", "/min", 1], ["spo2", "Sauerstoff", "%", 0], ["skin_temp", "Hauttemperatur", "°C", 2]].map(([k, l, u, dg]) => d[k] && (
          <Card key={k} title={l} tag="28 Tage" source={d[k].source} to={`/metric/${k === "skin_temp" ? "skin_temp_dev" : k}`}>
            <Big value={d[k].series.at(-1).value} digits={dg} unit={u} format={k === "skin_temp" ? (v) => signed(v, 2) : undefined} />
            <OsLine height={56} xLabels={false} format={(v) => `${fmtNum(v, dg)} ${u}`} series={[{ key: k, label: l, data: d[k].series }]} />
          </Card>
        ))}
      </Grid>
      <div className="os-classic"><Health embedded /></div>
    </Screen>
  );
}
