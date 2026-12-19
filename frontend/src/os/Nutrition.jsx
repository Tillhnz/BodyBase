import { Link } from "react-router-dom";
import { api } from "../api.js";
import { fmtDay, fmtNum } from "../fmt.js";
import { useDataVersion } from "../refresh.js";
import { EmptyState, useAsync } from "../components/ui.jsx";
import { Big, Card, Grid, Meter, OsLoading, Ring, Screen } from "./kit.jsx";
import { OsBars, OsLine } from "./charts.jsx";

const MACROS = [["protein", "Eiweiß", "var(--c-heart)"], ["carbs", "Kohlenhydrate", "var(--c-nutrition)"], ["fat", "Fett", "var(--c-activity)"]];

export default function Nutrition() {
  const ver = useDataVersion();
  const [{ data, error }] = useAsync(() => api.get("/os/nutrition"), [ver]);
  if (error) return <EmptyState title="Ernährung ließ sich nicht laden" text={error.message} />;
  if (!data) return <OsLoading />;
  const d = data;
  const t = d.today, g = d.targets;
  const anyData = d.history.some((h) => h.calories_in || h.protein);
  const kcalGoal = g.calories_in || null;
  return (
    <Screen data={d} actions={<Link className="os-pill ghost" to="/health?c=nutrition">Einzelwerte</Link>}>
      {!anyData ? (
        <Grid>
          <Card title="Noch keine Ernährungsdaten" span={4}>
            <p className="os-note">Kalorien und Makros kommen über Health Connect (etwa aus Cronometer, MyFitnessPal oder Yazio), aus einer Datei oder per Hand unter Gesundheit.</p>
            <Link className="os-pill" to="/sources">Quelle verbinden</Link>
          </Card>
        </Grid>
      ) : (
        <Grid>
          <Card title="Kalorien" tag="heute" span={2} rows={2} foot={kcalGoal ? `Ziel ${fmtNum(kcalGoal)} kcal` : "Ziel in den Einstellungen festlegen"}>
            <div className="os-ready">
              <Ring value={t.calories_in || 0} max={kcalGoal || Math.max(t.calories_in || 0, 2000)} size={164} stroke={13} color="var(--c-nutrition)" label="Kalorien heute">
                <strong className="os-ring-num sm">{t.calories_in != null ? fmtNum(t.calories_in) : "–"}</strong><small>kcal</small>
              </Ring>
              <div className="os-macros">
                {MACROS.map(([k, l, c]) => (
                  <Meter key={k} label={l} value={t[k] || 0} max={g[k] || Math.max(t[k] || 0, 1)} color={c}
                    right={`${t[k] != null ? fmtNum(t[k]) : "–"}${g[k] ? ` / ${g[k]}` : ""} g`} />
                ))}
                {t.water != null && <Meter label="Wasser" value={t.water} max={Math.max(t.water, 2500)} color="var(--c-body)" right={`${fmtNum(t.water / 1000, 1)} l`} />}
              </div>
            </div>
          </Card>

          <Card title="Einträge" tag={`${d.log.length} heute`} span={2} rows={2} className="os-list-card">
            {d.log.length ? (
              <ul className="os-list">
                {d.log.map((m, i) => (
                  <li key={i}><div>
                    <span className="os-list-ico time">{m.time}</span>
                    <span className="os-list-main"><b>{m.kcal ? `${fmtNum(m.kcal)} kcal` : "Eintrag"}</b><small>{[m.protein && `${m.protein} g Eiweiß`, m.carbs && `${m.carbs} g KH`, m.fat && `${m.fat} g Fett`].filter(Boolean).join(" · ") || m.source}</small></span>
                    <span className="os-list-num"><small>{m.source}</small></span>
                  </div></li>
                ))}
              </ul>
            ) : <p className="os-note">Heute ist noch nichts angekommen.</p>}
          </Card>

          <Card title="Eiweiß" tag="14 Tage" span={2} foot={g.protein ? `Ziel ${g.protein} g${!d.targets_custom && d.weight ? " (1,8 g je kg)" : ""}` : null}>
            <OsBars height={130} goal={g.protein || undefined} color="var(--c-heart)" unit=" g" labelEvery={2}
              data={d.history.map((h) => ({ key: h.day, label: fmtDay(h.day).slice(0, 2), value: h.protein, tip: fmtDay(h.day) }))} />
          </Card>

          {d.history.some((h) => h.calories_out) && (
            <Card title="Energiebilanz" tag="14 Tage" span={2} foot="aufgenommen gegen verbraucht">
              <OsLine height={130} area={false} format={(v) => `${fmtNum(v)} kcal`}
                series={[
                  { key: "in", label: "Aufgenommen", color: "var(--c-nutrition)", data: d.history.map((h) => ({ day: h.day, value: h.calories_in })) },
                  { key: "out", label: "Verbraucht", color: "var(--c-activity)", data: d.history.map((h) => ({ day: h.day, value: h.calories_out })) },
                ]} />
            </Card>
          )}

          <Card title="Ziele" tag="täglich">
            {MACROS.map(([k, l]) => g[k] ? <div key={k} className="os-row"><span className="os-row-label">{l}</span><span className="os-row-val">{g[k]} g</span></div> : null)}
            {kcalGoal && <div className="os-row"><span className="os-row-label">Kalorien</span><span className="os-row-val">{fmtNum(kcalGoal)} kcal</span></div>}
            <Link className="link small" to="/settings">Ziele ändern</Link>
          </Card>

          {d.weight && (
            <Card title="Bezug" tag="Gewicht">
              <Big value={d.weight} digits={1} unit="kg" sub="Grundlage für Eiweiß und Fett" />
            </Card>
          )}
        </Grid>
      )}
    </Screen>
  );
}
