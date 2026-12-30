import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api.js";
import { fmtDay, todayIso } from "../fmt.js";
import { useDataVersion } from "../refresh.js";
import { EmptyState, useAsync } from "../components/ui.jsx";
import { Big, Card, Grid, OsLoading, Row, Screen } from "./kit.jsx";
import { DayCurve, OsBars } from "./charts.jsx";


/** Körperbatterie: Tagesverlauf (antippbar je Tag) und die letzten 30 Tage als Spanne von abends bis morgens. */
export default function Battery() {
  const ver = useDataVersion();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const day = params.get("day") || "";
  const [{ data, error }] = useAsync(() => api.get(`/os/battery${day ? `?day=${day}` : ""}`), [ver, day]);
  if (error) return <EmptyState title="Körperbatterie ließ sich nicht laden" text={error.message} />;
  if (!data) return <OsLoading />;
  const d = data;
  const c = d.curve;
  const pick = (iso) => setParams(iso === todayIso() ? {} : { day: iso }, { replace: true });
  const selected = c?.day || day || todayIso();
  return (
    <Screen data={d} actions={<Link className="os-pill ghost" to="/health">Gesundheit</Link>}>
      <Grid>
        {c && (
          <Card title={c.day === todayIso() ? "Heute" : fmtDay(c.day)} tag={`morgens ${c.high} · tief ${c.low}`} span={4} source={d.source}
            foot={c.forecast ? `gestrichelt: Prognose bis Mitternacht mit üblicher Schlafenszeit (${c.forecast.bed} Uhr) und dem Trainingsplan` : "Flächen: Training · Marken: aufgewacht, schlafen"}>
            <DayCurve points={c.points} forecast={c.forecast?.points} events={[...c.events, ...(c.forecast?.events || [])]} height={230}
              onPickEvent={(ev) => navigate(`/activities/${ev.activity_id}`)} />
          </Card>
        )}

        {c && (
          <Card title="Was hinzugekommen ist und was abgezogen hat" span={c.forecast || d.tomorrow ? 2 : 4}>
            <Breakdown items={c.breakdown} />
            {c.forecast && (
              <>
                <div className="bb-sub">Prognose für den Rest des Tages</div>
                <Breakdown items={[
                  ...c.forecast.planned.map((p) => ({ kind: "planned", label: p.label, from: p.from, to: p.to, delta: -p.drain, detail: `${p.sport} · ${p.minutes} min · geplant`, planned: true })),
                  { kind: "sleep", label: "Schlafen gehen", from: c.forecast.bed, to: "24:00", delta: null, detail: `bis dahin etwa ${c.forecast.low}` },
                ]} />
                {!c.forecast.planned.length && <p className="os-note">Für heute ist nichts geplant. <Link to="/plan">Einheit planen</Link>, dann rechnet die Prognose sie ein.</p>}
              </>
            )}
          </Card>
        )}

        {d.tomorrow && c?.day === todayIso() && (
          <Card title="Morgen" tag={`Prognose · früh ${d.tomorrow.high}`} span={2} to="/plan"
            foot={`aufwachen etwa ${d.tomorrow.wake}, Schlafen ${d.tomorrow.bed} · Morgenwert höchstens ${d.tomorrow.cap} (Bereitschaft der letzten Woche)`}>
            <DayCurve points={d.tomorrow.points} allForecast events={d.tomorrow.events} height={150} />
            {d.tomorrow.planned.length ? (
              <Breakdown items={d.tomorrow.planned.map((p) => ({ kind: "planned", label: p.label, from: p.from, to: p.to, delta: -p.drain, detail: `${p.sport} · ${p.minutes} min`, planned: true }))} />
            ) : <p className="os-note">Morgen ist noch nichts geplant – mit einer Einheit im Plan siehst du hier, wie viel sie kostet.</p>}
            <p className="os-note">Tiefstwert morgen Abend etwa {d.tomorrow.low}.</p>
          </Card>
        )}

        {d.days.length > 0 && (
          <Card title="Letzte 30 Tage" tag="Tag antippen" span={4} foot={d.estimated ? "unten Tiefstwert am Abend, oben Morgenladung" : null}>
            <OsBars height={150} labelEvery={5}
              data={d.days.map((x) => ({
                key: x.day, label: String(Number(x.day.slice(8))), value: x.high, today: x.day === selected,
                muted: x.high == null, tip: fmtDay(x.day),
                parts: x.high == null ? [] : x.low != null
                  ? [{ label: "Abends", value: x.low, color: "color-mix(in srgb, var(--c-recovery) 30%, transparent)" }, { label: "Morgens", value: x.high - x.low, color: x.day === selected ? "var(--accent)" : "var(--c-recovery)" }]
                  : [{ label: "Body Battery", value: x.high, color: "var(--c-recovery)" }],
              }))}
              renderTip={(x) => {
                const r = d.days.find((y) => y.day === x.key);
                return r?.high == null ? <span>keine Daten</span> : <><span>morgens <strong>{r.high}</strong></span>{r.low != null && <span>abends <strong>{r.low}</strong></span>}<em>antippen für den Verlauf</em></>;
              }}
              onPick={(x) => x.value != null && pick(x.key)} />
          </Card>
        )}

        {d.estimated && d.model && (
          <Card title="So wird geschätzt" span={2}>
            <div className="os-rows">
              <Row label="Morgens geladen" value="15 + 0,85 × Bereitschaft" />
              <Row label="Wach" value={`−${String(d.model.drain_h).replace(".", ",")} je Stunde`} />
              <Row label="Training" value={`−${String(d.model.train).replace(".", ",")} je Lastpunkt`} />
              <Row label="Schlaf" value={`+${String(d.model.charge_h).replace(".", ",")} je Stunde`} />
            </div>
            <p className="os-note">Garmin misst das über Stress und HRV über den ganzen Tag. Ohne Garmin schätzt BodyBase aus Bereitschaft, Schlafzeiten und Trainingslast. Mit Garmin-Daten nimmt BodyBase automatisch die echten Werte.</p>
          </Card>
        )}

        {c && (
          <Card title="Tag in Zahlen" span={2}>
            <Big value={c.end} unit="/ 100" sub={c.day === todayIso() ? "jetzt" : "um Mitternacht"} />
            <div className="os-rows">
              <Row label="Bereitschaft" value={c.readiness} />
              <Row label="Morgenladung" value={c.high} />
              <Row label="Tiefstwert" value={c.low} />
              <Row label="Training" value={c.events.some((e) => e.drain) ? `−${c.events.reduce((a, e) => a + (e.drain || 0), 0)}` : "keins"} />
            </div>
          </Card>
        )}
      </Grid>
    </Screen>
  );
}

function Breakdown({ items }) {
  if (!items?.length) return <p className="os-note">Noch nichts für diesen Tag.</p>;
  return (
    <ul className="bb-break">
      {items.map((x, i) => {
        const inner = (
          <>
            <span className="bb-time"><i />{x.from}{x.to ? `–${x.to}` : ""}</span>
            <span className="bb-what"><b>{x.label}</b>{x.detail && <small>{x.sport && x.kind === "training" ? `${x.sport} · ` : ""}{x.detail}</small>}</span>
            <span className={`bb-delta${x.delta > 0 ? " up" : x.delta < 0 ? " down" : ""}`}>{x.delta == null ? "" : `${x.delta > 0 ? "+" : x.delta < 0 ? "−" : "±"}${Math.abs(x.delta)}`}</span>
          </>
        );
        return <li key={i} className={`k-${x.kind}`}>{x.activity_id ? <Link to={`/activities/${x.activity_id}`}>{inner}</Link> : <div>{inner}</div>}</li>;
      })}
    </ul>
  );
}
