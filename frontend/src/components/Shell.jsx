import { useEffect, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { morningDiaryEnabled } from "../habits/Diary.jsx";
import { api } from "../api.js";
import { startRefresh, useRefreshState } from "../refresh.js";
import { StyleSwitcher } from "../os/Look.jsx";
import Notices from "./Notices.jsx";
import UpdateToast from "./UpdateToast.jsx";

const I = {
  today: "M12 3 V5 M12 19 V21 M3 12 H5 M19 12 H21 M5.6 5.6 L7 7 M17 17 L18.4 18.4 M18.4 5.6 L17 7 M7 17 L5.6 18.4 M12 8 A4 4 0 1 0 12.01 8",
  health: "M12 20 C6 16 3 12.5 3 9 A4.5 4.5 0 0 1 12 6.5 A4.5 4.5 0 0 1 21 9 C21 12.5 18 16 12 20 Z M7 11 H9.5 L11 8.5 L13 13 L14.5 11 H17",
  training: "M13 4 A1.6 1.6 0 1 0 13.01 4 M8 21 L11 14 L14 16 V21 M6 11 L9 8 L13 8.5 L16 12 L19 13",
  nutrition: "M7 3 V10 A2 2 0 0 0 11 10 V3 M9 10 V21 M17 21 V3 C14.5 4.5 14 8 14 12 H17",
  plan: "M4 6 H20 V20 H4 Z M4 10 H20 M8 3 V7 M16 3 V7 M8 14 H10 M14 14 H16 M8 17 H10",
  brain: "M6 7 A1.5 1.5 0 1 0 6.01 7 M18 6 A1.5 1.5 0 1 0 18.01 6 M12 12 A2 2 0 1 0 12.01 12 M7 18 A1.5 1.5 0 1 0 7.01 18 M18 17 A1.5 1.5 0 1 0 18.01 17 M7 8 L11 11 M17 7 L13 11 M8 17 L11 13 M17 16 L13.5 13",
  sources: "M12 3 V9 M12 15 V21 M3 12 H9 M15 12 H21 M12 12 H12.01 M5.6 5.6 L9 9 M15 15 L18.4 18.4 M18.4 5.6 L15 9 M9 15 L5.6 18.4",
  activities: "M3 12 H7 L10 5 L14 19 L17 12 H21",
  strength: "M4 9 V15 M7 7 V17 M17 7 V17 M20 9 V15 M7 12 H17",
  sleep: "M20 14.5 A8 8 0 1 1 9.5 4 A6.5 6.5 0 0 0 20 14.5 Z",
  habits: "M4 12 L9 17 L20 6",
  analysis: "M4 20 V10 M10 20 V4 M16 20 V13 M22 20 H2",
  trends: "M3 17 L9 11 L13 15 L21 7 M15 7 H21 V13",
  heatmap: "M3 6 L9 3 L15 6 L21 3 V18 L15 21 L9 18 L3 21 Z M9 3 V18 M15 6 V21",
  settings: "M12 9 A3 3 0 1 0 12.01 9 M12 3 V5 M12 19 V21 M3 12 H5 M19 12 H21 M5.6 5.6 L7 7 M17 17 L18.4 18.4 M18.4 5.6 L17 7 M7 17 L5.6 18.4",
  more: "M5 12 H5.01 M12 12 H12.01 M19 12 H19.01",
  logout: "M15 4 H19 V20 H15 M10 8 L6 12 L10 16 M6 12 H16",
};

export const NAV = [
  { to: "/", label: "Heute", end: true, icon: I.today, tab: true },
  { to: "/health", label: "Gesundheit", icon: I.health, tab: true },
  { to: "/training", label: "Training", icon: I.training, tab: true },
  { to: "/nutrition", label: "Ernährung", icon: I.nutrition },
  { to: "/plan", label: "Plan", icon: I.plan, tab: true },
  { to: "/brain", label: "Gedächtnis", icon: I.brain },
  { to: "/sources", label: "Quellen", icon: I.sources },
];
export const MORE = [
  { to: "/activities", label: "Aktivitäten", icon: I.activities },
  { to: "/strength", label: "Kraft", icon: I.strength },
  { to: "/sleep", label: "Schlaf", icon: I.sleep },
  { to: "/habits?ansicht=tagebuch", label: "Tagebuch", icon: "M6 3 H18 V21 H6 Z M9 7 H15 M9 11 H15 M9 15 H13" },
  { to: "/habits", label: "Gewohnheiten", icon: I.habits },
  { to: "/heatmap", label: "Heatmap", icon: I.heatmap },
  { to: "/analysis", label: "Analyse", icon: "M12 3 A9 9 0 1 0 21 12 H12 Z M15 3.5 A9 9 0 0 1 20.5 9 H15 Z" },
  { to: "/trends", label: "Trends", icon: I.trends },
  { to: "/settings", label: "Einstellungen", icon: I.settings },
];

/** Aktiv-Zustand mit Blick auf ?ansicht=…, damit Tagebuch und Gewohnheiten nicht beide leuchten. */
function onFor(n, loc) {
  const [path, q] = n.to.split("?");
  let on = n.end ? loc.pathname === path : loc.pathname.startsWith(path);
  if (q) on = on && loc.search.includes(q);
  else if (on && [...NAV, ...MORE].some((m) => m !== n && m.to.startsWith(`${path}?`) && loc.search.includes(m.to.split("?")[1]))) on = false;
  return on;
}

function Icon({ d }) {
  return <svg viewBox="0 0 24 24" className="nav-icon" aria-hidden="true" focusable="false"><path d={d} /></svg>;
}

function initials(user) {
  const n = (user.name || user.email || "?").trim();
  const parts = n.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts.length > 1 && user.name ? parts[1][0] : "")).toUpperCase();
}

/** Rahmen: schmale Symbolleiste links am Computer, Tableiste unten auf dem Handy, Stilwahl oben rechts. */
export default function Shell({ user, onLogout, children }) {
  const loc = useLocation();
  const { pathname } = loc;
  const [ver, setVer] = useState(null);
  const [more, setMore] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    api.get("/version").then(setVer).catch(() => {});
    startRefresh();
    // Morgens (4–12 Uhr) beim ersten Öffnen des Tages zuerst Tagebuch und Gewohnheiten
    try {
      const now = new Date();
      const key = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
      if (window.location.pathname === "/" && now.getHours() >= 4 && now.getHours() < 12 && morningDiaryEnabled()
        && localStorage.getItem("bodybase-morning-shown") !== key) {
        localStorage.setItem("bodybase-morning-shown", key);
        navigate("/habits?ansicht=tagebuch", { replace: true });
      }
    } catch { /* privater Modus */ }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setMore(false);
    const all = [...NAV, ...MORE];
    const hit = [...all].reverse().find((n) => onFor(n, loc));
    const extra = pathname.startsWith("/admin") ? "Administration" : pathname.startsWith("/metric") ? "Messgröße" : pathname.startsWith("/battery") ? "Körperbatterie" : null;
    document.title = extra ? `${extra} · BodyBase` : hit ? `${hit.label} · BodyBase` : "BodyBase";
  }, [pathname, loc.search]); // eslint-disable-line react-hooks/exhaustive-deps
  const inMore = MORE.some((n) => onFor(n, loc)) || ["/nutrition", "/brain", "/sources", "/admin", "/metric"].some((p) => pathname.startsWith(p));
  return (
    <div className="os-shell">
      <a className="skip-link" href="#inhalt">Zum Inhalt springen</a>
      <div className="os-backdrop" aria-hidden="true" />
      <aside className="os-rail" aria-label="Hauptmenü">
        <Link to="/settings" className="os-badge" title={user.name || user.email}>{initials(user)}</Link>
        <nav className="os-rail-nav">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className="os-rail-item" aria-label={n.label} data-tip={n.label}><Icon d={n.icon} /></NavLink>
          ))}
          <span className="os-rail-sep" aria-hidden="true" />
          {MORE.filter((n) => n.to !== "/settings").map((n) => (
            <NavLink key={n.to} to={n.to} className={() => `os-rail-item small${onFor(n, loc) ? " active" : ""}`} aria-label={n.label} data-tip={n.label}><Icon d={n.icon} /></NavLink>
          ))}
        </nav>
        <div className="os-rail-foot">
          {user.is_admin && ver?.update_available && <NavLink to="/admin" className="os-rail-item small update" aria-label="Update verfügbar" data-tip="Update verfügbar"><Icon d="M12 4 V16 M7 11 L12 16 L17 11 M5 20 H19" /></NavLink>}
          {user.is_admin && <NavLink to="/admin" className="os-rail-item small" aria-label="Administration" data-tip="Administration"><Icon d="M12 3 L20 6 V12 C20 16.5 16.5 20 12 21 C7.5 20 4 16.5 4 12 V6 Z" /></NavLink>}
          <NavLink to="/settings" className="os-rail-item small" aria-label="Einstellungen" data-tip="Einstellungen"><Icon d={I.settings} /></NavLink>
          <button className="os-rail-item small" onClick={onLogout} aria-label="Abmelden" data-tip="Abmelden"><Icon d={I.logout} /></button>
          {ver && <span className="os-ver" title={`Version ${ver.version}`}>{ver.version}</span>}
        </div>
      </aside>
      <main className="os-main" id="inhalt" tabIndex={-1}>
        <div className="os-top">
          <Link to="/" className="os-brand">BodyBase</Link>
          <StyleSwitcher />
        </div>
        <RefreshPill />
        <Notices />
        {user.is_admin && ver?.update && <UpdateToast update={ver.update} />}
        <div className="page" key={pathname}>{children}</div>
      </main>
      <nav className="os-tabs" aria-label="Hauptmenü">
        {NAV.filter((n) => n.tab).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="os-tab"><Icon d={n.icon} /><span>{n.label}</span></NavLink>
        ))}
        <button className={`os-tab${inMore || more ? " active" : ""}`} onClick={() => setMore((m) => !m)} aria-expanded={more}><Icon d={I.more} /><span>Mehr</span></button>
      </nav>
      {more && (
        <div className="os-sheet-back" onClick={() => setMore(false)}>
          <div className="os-sheet" role="dialog" aria-label="Alle Bereiche" onClick={(e) => e.stopPropagation()}>
            <div className="os-sheet-grip" aria-hidden="true" />
            <div className="os-sheet-grid">
              {[...NAV.filter((n) => !n.tab), ...MORE].map((n) => (
                <NavLink key={n.to} to={n.to} className={() => `os-sheet-item${onFor(n, loc) ? " active" : ""}`}><Icon d={n.icon} /><span>{n.label}</span></NavLink>
              ))}
              {user.is_admin && <NavLink to="/admin" className="os-sheet-item"><Icon d="M12 3 L20 6 V12 C20 16.5 16.5 20 12 21 C7.5 20 4 16.5 4 12 V6 Z" /><span>Admin</span></NavLink>}
            </div>
            <div className="os-sheet-foot">
              <span className="muted small">{user.name || user.email}{ver ? ` · Version ${ver.version}` : ""}</span>
              <button className="btn" onClick={onLogout}>Abmelden</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Kleiner Hinweis, solange die Quellen nach dem Laden der Seite abgeglichen werden. */
function RefreshPill() {
  const r = useRefreshState();
  if (r.phase === "idle") return null;
  const names = r.running.slice(0, 3).join(", ") + (r.running.length > 3 ? ` +${r.running.length - 3}` : "");
  return (
    <div className={`refresh-pill${r.phase === "done" ? " done" : ""}`} role="status" aria-live="polite">
      {r.phase === "running" ? <span className="refresh-spin" aria-hidden="true" /> : <span aria-hidden="true">✓</span>}
      <span>{r.phase === "running" ? `Hole neue Daten: ${names}` : r.errors.length
        ? `Aktualisiert, ${r.errors.map((e) => e.name).join(", ")} mit Fehler` : "Alles aktuell"}</span>
    </div>
  );
}
