import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api.js";
import { fmtDay, fmtNum } from "../fmt.js";
import { useDataVersion } from "../refresh.js";
import { EmptyState, useAsync } from "../components/ui.jsx";
import { toast } from "../components/feedback.jsx";
import { Card, Grid, OsLoading, Screen, reduced } from "./kit.jsx";

const KINDS = {
  training: { label: "Einheiten", v: "--accent" },
  kraft: { label: "Krafttraining", v: "--c-activity" },
  plan: { label: "Rennen", v: "--c-heart" },
  notiz: { label: "Notizen", v: "--c-nutrition" },
  blut: { label: "Blutbilder", v: "--c-recovery" },
};
const NOTE_KINDS = { goal: "Ziel", rule: "Regel", body: "Körper", note: "Notiz" };

export default function Brain() {
  const ver = useDataVersion();
  const [tick, setTick] = useState(0);
  const [{ data, error }] = useAsync(() => api.get("/os/brain"), [ver, tick]);
  if (error) return <EmptyState title="Gedächtnis ließ sich nicht laden" text={error.message} />;
  if (!data) return <OsLoading />;
  return (
    <Screen data={data}>
      <Grid className="os-brain-grid">
        <Card title="Alles verbunden" tag={`${fmtNum(data.nodes.length)} Punkte`} span={3} rows={2} className="os-cloud-card"
          foot="ziehen zum Drehen · Punkt antippen zum Öffnen">
          <Cloud nodes={data.nodes} links={data.links} />
          <div className="os-legend">
            {Object.entries(KINDS).filter(([k]) => data.counts[k]).map(([k, v]) => (
              <span key={k}><i style={{ background: `var(${v.v})` }} />{v.label} {fmtNum(data.counts[k])}</span>
            ))}
          </div>
        </Card>
        <Remembers notes={data.remembers} onChange={() => setTick((t) => t + 1)} />
      </Grid>
    </Screen>
  );
}

function Remembers({ notes, onChange }) {
  const [f, setF] = useState({ kind: "goal", text: "" });
  const add = async (e) => {
    e.preventDefault();
    if (!f.text.trim()) return;
    try { await api.post("/os/notes", f); setF({ ...f, text: "" }); onChange(); } catch (err) { toast(err.message, "error"); }
  };
  const del = async (n) => { await api.del(`/os/notes/${n.id}`); onChange(); };
  const groups = Object.keys(NOTE_KINDS).map((k) => [k, notes.filter((n) => n.kind === k)]).filter(([, l]) => l.length);
  return (
    <Card title="Merkt sich" tag={`${notes.length}`} span={1} rows={2} className="os-remember">
      {groups.map(([k, list]) => (
        <div key={k} className="os-mem-group">
          <span className="os-mem-kind">{NOTE_KINDS[k]}</span>
          {list.map((n) => (
            <div key={n.id} className="os-mem"><p>{n.text}</p><small>{fmtDay(n.day)}</small>
              <button className="os-x" onClick={() => del(n)} aria-label="Notiz löschen">×</button></div>
          ))}
        </div>
      ))}
      {!notes.length && <p className="os-note">Ziele, eigene Regeln („nach zwei harten Tagen einer locker“) und was dein Körper braucht. Erscheint als Punkt in der Wolke.</p>}
      <form className="os-mem-form" onSubmit={add}>
        <div className="os-mem-kinds" role="radiogroup" aria-label="Art">
          {Object.entries(NOTE_KINDS).map(([k, l]) => (
            <button type="button" key={k} role="radio" aria-checked={f.kind === k} className={f.kind === k ? "on" : ""} onClick={() => setF({ ...f, kind: k })}>{l}</button>
          ))}
        </div>
        <textarea rows={2} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder="Was soll BodyBase sich merken?" maxLength={2000} />
        <button className="os-pill sm" disabled={!f.text.trim()}>Merken</button>
      </form>
    </Card>
  );
}

/** Drehende Punktwolke auf einem Canvas. Farbe je Art, Linien zwischen verbundenen Einträgen. */
function Cloud({ nodes, links }) {
  const wrap = useRef(null);
  const canvas = useRef(null);
  const [hover, setHover] = useState(null);
  const navigate = useNavigate();
  const pts = useMemo(() => {
    // Fibonacci-Kugel, sortiert nach Art und Datum, damit Arten als Bänder erscheinen; etwas Streuung für die Wolke
    const order = nodes.map((n, i) => i).sort((a, b) => (nodes[a].kind + (nodes[a].day || "")).localeCompare(nodes[b].kind + (nodes[b].day || "")));
    const N = nodes.length || 1;
    const out = new Array(nodes.length);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    order.forEach((idx, k) => {
      const y = 1 - (2 * (k + 0.5)) / N;
      const r = Math.sqrt(1 - y * y);
      const th = k * 2.399963;
      const rad = 0.82 + rnd() * 0.36;
      out[idx] = [Math.cos(th) * r * rad + rnd() * 0.06, y * rad + rnd() * 0.06, Math.sin(th) * r * rad + rnd() * 0.06];
    });
    return out;
  }, [nodes]);
  const adj = useMemo(() => {
    const m = new Map();
    links.forEach(([a, b]) => { (m.get(a) || m.set(a, []).get(a)).push(b); (m.get(b) || m.set(b, []).get(b)).push(a); });
    return m;
  }, [links]);
  const state = useRef({ rot: 0.6, tilt: -0.25, speed: 1, drag: null, hover: null, proj: [] });

  useEffect(() => {
    const cv = canvas.current, box = wrap.current;
    if (!cv || !box) return undefined;
    const ctx = cv.getContext("2d");
    let colors = {};
    const readColors = () => {
      const cs = getComputedStyle(document.documentElement);
      colors = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, cs.getPropertyValue(v.v).trim() || "#6B93FF"]));
      colors.line = cs.getPropertyValue("--chalk").trim() || "#fff";
    };
    readColors();
    window.addEventListener("themechange", readColors);
    let w = 0, h = 0, dpr = 1;
    const size = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = box.clientWidth; h = box.clientHeight;
      cv.width = w * dpr; cv.height = h * dpr;
      cv.style.width = `${w}px`; cv.style.height = `${h}px`;
      state.current.kick?.();
    };
    size();
    const ro = "ResizeObserver" in window ? new ResizeObserver(size) : null;
    ro?.observe(box);
    const still = reduced();
    let raf = 0, last = performance.now();
    const S = state.current;
    const draw = (now) => {
      const dt = Math.min(50, now - last); last = now;
      const target = S.hover != null ? 0.12 : 1;
      S.speed += (target - S.speed) * 0.08;
      if (!still && !S.drag) S.rot += dt * 0.00012 * S.speed;
      const scale = Math.min(w, h) * 0.42;
      const cy = Math.cos(S.rot), sy = Math.sin(S.rot), ct = Math.cos(S.tilt), st = Math.sin(S.tilt);
      const proj = S.proj;
      for (let i = 0; i < pts.length; i++) {
        const [x, y, z] = pts[i];
        const x1 = x * cy - z * sy, z1 = x * sy + z * cy;
        const y2 = y * ct - z1 * st, z2 = y * st + z1 * ct;
        const p = 2.6 / (2.6 + z2);
        proj[i] = [w / 2 + x1 * scale * p, h / 2 + y2 * scale * p, z2, p];
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const hv = S.hover;
      const near = hv != null ? new Set(adj.get(hv) || []) : null;
      ctx.lineWidth = 0.6;
      ctx.strokeStyle = colors.line;
      ctx.globalAlpha = hv != null ? 0.03 : 0.07;
      ctx.beginPath();
      for (const [a, b] of links) { const pa = proj[a], pb = proj[b]; if (pa && pb) { ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); } }
      ctx.stroke();
      if (hv != null && proj[hv]) {
        ctx.globalAlpha = 0.85; ctx.lineWidth = 1.2; ctx.strokeStyle = colors[nodes[hv].kind];
        ctx.beginPath();
        near.forEach((j) => { ctx.moveTo(proj[hv][0], proj[hv][1]); ctx.lineTo(proj[j][0], proj[j][1]); });
        ctx.stroke();
      }
      const order = proj.map((p, i) => i).sort((a, b) => proj[b][2] - proj[a][2]);
      for (const i of order) {
        const p = proj[i];
        const depth = (1 - p[2]) / 2;
        const hl = hv === i || near?.has(i);
        ctx.globalAlpha = hv != null && !hl ? 0.18 : 0.35 + depth * 0.6;
        ctx.fillStyle = colors[nodes[i].kind];
        const r = (hv === i ? 5 : hl ? 3.2 : nodes[i].kind === "training" ? 1.6 : 2.4) * p[3];
        ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (!still || S.drag || S.dirty) { S.dirty = false; raf = requestAnimationFrame(draw); }
    };
    S.kick = () => { if (still) { S.dirty = true; cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); } };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); window.removeEventListener("themechange", readColors); };
  }, [pts, links, nodes, adj]);

  const pick = (e) => {
    const r = canvas.current.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 144;
    state.current.proj.forEach((p, i) => { const d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d < bd && p[2] < 0.6) { bd = d; best = i; } });
    return best;
  };
  const S = state.current;
  const onMove = (e) => {
    if (S.drag) {
      S.rot += (e.clientX - S.drag[0]) * 0.006;
      S.tilt = Math.max(-1.2, Math.min(1.2, S.tilt + (e.clientY - S.drag[1]) * 0.004));
      S.drag = [e.clientX, e.clientY];
      S.moved = true;
      S.kick?.();
      return;
    }
    const i = pick(e);
    if (i !== S.hover) { S.hover = i; setHover(i); S.kick?.(); }
  };
  const go = (n) => {
    if (n.id.startsWith("a")) navigate(`/activities/${n.id.slice(1)}`);
    else if (n.id.startsWith("w")) navigate(`/strength/workout/${n.id.slice(1)}`);
    else if (n.id.startsWith("r")) navigate("/plan");
    else if (n.id.startsWith("lab")) navigate("/health?c=blood");
  };
  const hn = hover != null ? nodes[hover] : null;
  return (
    <div ref={wrap} className="os-cloud" onPointerMove={onMove}
      onPointerDown={(e) => { S.drag = [e.clientX, e.clientY]; S.moved = false; e.currentTarget.setPointerCapture?.(e.pointerId); }}
      onPointerUp={(e) => { const moved = S.moved; S.drag = null; if (!moved) { const i = pick(e); if (i != null) go(nodes[i]); } }}
      onPointerLeave={() => { S.hover = null; setHover(null); S.drag = null; }}>
      <canvas ref={canvas} role="img" aria-label={`Punktwolke mit ${nodes.length} Einträgen`} />
      {hn && (
        <div className="os-cloud-tip">
          <i style={{ background: `var(${KINDS[hn.kind]?.v})` }} />
          <b>{hn.label}</b>
          <small>{KINDS[hn.kind]?.label}{(adj.get(hover) || []).length ? ` · ${(adj.get(hover) || []).length} Verbindungen` : ""}</small>
        </div>
      )}
    </div>
  );
}
