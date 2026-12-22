import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api.js";
import { fmtDay, todayIso } from "../fmt.js";
import { useDataVersion } from "../refresh.js";
import { EmptyState, useAsync } from "../components/ui.jsx";
import { Big, Card, Grid, OsLoading, Row, Screen } from "./kit.jsx";
import { DayCurve, OsBars } from "./charts.jsx";

const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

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
            foot="Marken: aufgewacht, Training (antippen öffnet die Einheit), schlafen">
            <DayCurve points={c.points} events={c.events} height={230} onPickEvent={(ev) => navigate(`/activities/${ev.activity_id}`)} />
            {c.events.length > 0 && (
              <div className="os-ev-list">
                {c.events.map((ev, i) => (
                  ev.activity_id
                    ? <Link key={i} to={`/activities/${ev.activity_id}`} className={`os-ev-chip ${ev.kind}`}>{hhmm(ev.minute)} {ev.label}{ev.drain ? ` −${ev.drain}` : ""}</Link>
                    : <span key={i} className={`os-ev-chip ${ev.kind}`}>{hhmm(ev.minute)} {ev.label}</span>
                ))}
              </div>
            )}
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
