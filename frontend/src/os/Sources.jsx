import { api } from "../api.js";
import { fmtAgo } from "../fmt.js";
import { useDataVersion } from "../refresh.js";
import { EmptyState, ProviderLogo, useAsync } from "../components/ui.jsx";
import Sources from "../pages/Sources.jsx";
import { Card, Grid, Meter, OsLoading, Screen } from "./kit.jsx";

const STATUS = { ok: ["aktiv", "good"], pending: ["wartet", ""], error: ["Fehler", "warn"], auth: ["neu anmelden", "warn"], off: ["pausiert", ""] };

export default function OsSources({ user }) {
  const ver = useDataVersion();
  const [{ data, error }] = useAsync(() => api.get("/os/sources"), [ver]);
  if (error) return <EmptyState title="Quellen ließen sich nicht laden" text={error.message} />;
  if (!data) return <OsLoading />;
  const d = data;
  return (
    <Screen data={d} actions={<a className="os-pill" href="#verwalten">Quelle verbinden</a>}>
      <Grid>
        {d.sources.map((s) => {
          const [label, tone] = STATUS[s.status] || [s.status, ""];
          return (
            <Card key={s.key} title={<span className="os-src-title"><ProviderLogo provider={s.logo} />{s.name}</span>} label={s.name} tag={label} tone={tone}
              source={s.synced ? `Sync ${fmtAgo(s.synced)}` : null}>
              {s.leads.length > 0 ? <p className="os-lead"><span>führt bei</span> {s.leads.join(", ")}</p> : <p className="os-lead muted">liefert ergänzend</p>}
              <div className="os-cov">
                {s.coverage.map((c) => <Meter key={c.label} label={c.label} value={c.days} max={90} right={`${c.days} T`} />)}
              </div>
              {s.error && <p className="os-note t-warn">{s.error}</p>}
            </Card>
          );
        })}
        <Card title="Abdeckung" tag="90 Tage" span={2} foot="Tage mit mindestens einem Wert, über alle Quellen">
          <div className="os-cov two">
            {d.coverage.map((c) => <Meter key={c.label} label={c.label} value={c.days} max={90} right={`${Math.round(c.share * 100)} %`} />)}
          </div>
        </Card>
      </Grid>
      <div className="os-classic" id="verwalten"><Sources user={user} embedded /></div>
    </Screen>
  );
}
