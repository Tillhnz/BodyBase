import { useMemo, useRef, useState } from "react";
import { decodePolyline, useWidth } from "../components/charts.jsx";
import { fmtDay, fmtDayShort, fmtNum, parseDay } from "../fmt.js";

/* Diagramme im OS-Stil: Linien zeichnen sich, Balken wachsen, alle haben beim Überfahren
   ein Fadenkreuz mit Datum und Werten. Farben kommen als Werte oder CSS-Variablen. */

function extent(vals, pad = 0.08, zero = false) {
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (zero) lo = Math.min(0, lo);
  if (lo === hi) { lo -= 1; hi += 1; }
  const p = (hi - lo) * pad;
  return [zero && lo >= 0 ? 0 : lo - p, hi + p];
}

function Tip({ x, w, children }) {
  const left = Math.max(4, Math.min(w - 4, x));
  const side = x > w * 0.6 ? "right" : "left";
  return <div className={`os-tip ${side}`} style={{ left }}>{children}</div>;
}

/**
 * Linien über Tage. series: [{ key, label, color, data: [{ day, value }] }]. band: [lo, hi] grauer Bereich (z. B. eigener Schnitt).
 * Erste Reihe bekommt eine Fläche, wenn area gesetzt ist.
 */
export function OsLine({ series, height = 140, band, base, format = (v) => fmtNum(v), area = true, zero = false, dots = false, xLabels = true, unit = "", onPick, selected }) {
  const [ref, w] = useWidth(320);
  const [hover, setHover] = useState(null);
  const days = useMemo(() => {
    const s = new Set();
    series.forEach((r) => r.data.forEach((p) => p.value != null && s.add(p.day)));
    return [...s].sort();
  }, [series]);
  if (!days.length) return <div ref={ref} className="os-chart empty" style={{ height }} />;
  const vals = series.flatMap((r) => r.data.filter((p) => p.value != null).map((p) => p.value)).concat(base != null ? [base] : [], band || []);
  const [lo, hi] = extent(vals, 0.12, zero);
  const padB = xLabels ? 18 : 4;
  const H = height - padB;
  const x = (d) => (days.length === 1 ? w / 2 : (days.indexOf(d) / (days.length - 1)) * (w - 8) + 4);
  const y = (v) => 6 + (1 - (v - lo) / (hi - lo)) * (H - 10);
  const paths = series.map((r) => {
    const pts = r.data.filter((p) => p.value != null && days.includes(p.day));
    const d = pts.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
    const a = pts.length > 1 ? `${d}L${x(pts[pts.length - 1].day).toFixed(1)},${H}L${x(pts[0].day).toFixed(1)},${H}Z` : "";
    return { ...r, pts, d, a };
  });
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const i = Math.round(((px - 4) / (w - 8)) * (days.length - 1));
    setHover(Math.max(0, Math.min(days.length - 1, i)));
  };
  const hd = hover != null ? days[hover] : null;
  const ticks = xLabels ? [0, Math.floor((days.length - 1) / 2), days.length - 1].filter((v, i, a) => a.indexOf(v) === i) : [];
  return (
    <div ref={ref} className={`os-chart${onPick ? " pick" : ""}`} style={{ height }} onPointerMove={onMove} onPointerLeave={() => setHover(null)} onPointerDown={onMove}
      onClick={onPick ? (e) => { e.preventDefault(); e.stopPropagation(); if (hd) onPick(hd); } : undefined}>
      <svg width={w} height={height} role="img" aria-label={series.map((s) => s.label).join(", ")}>
        {selected && days.includes(selected) && <line x1={x(selected)} x2={x(selected)} y1={0} y2={H} className="os-sel" />}
        {band && <rect x={0} width={w} y={y(band[1])} height={Math.max(1, y(band[0]) - y(band[1]))} className="os-band" />}
        {base != null && <line x1={0} x2={w} y1={y(base)} y2={y(base)} className="os-base" />}
        {paths.map((p, i) => (
          <g key={p.key} style={{ "--lc": p.color || "var(--accent)" }}>
            {area && i === 0 && p.a && <path d={p.a} className="os-area" />}
            <path d={p.d} className="os-line" pathLength="1" style={{ animationDelay: `${i * 150}ms` }} />
            {(dots || p.pts.length < 3) && p.pts.map((q) => <circle key={q.day} cx={x(q.day)} cy={y(q.value)} r={2.6} className="os-pt" />)}
          </g>
        ))}
        {hd && (
          <g>
            <line x1={x(hd)} x2={x(hd)} y1={0} y2={H} className="os-cross" />
            {paths.map((p) => {
              const q = p.pts.find((z) => z.day === hd);
              return q ? <circle key={p.key} cx={x(hd)} cy={y(q.value)} r={4.5} className="os-hdot" style={{ "--lc": p.color || "var(--accent)" }} /> : null;
            })}
          </g>
        )}
        {ticks.map((t) => (
          <text key={t} x={x(days[t])} y={height - 4} className="os-axis" textAnchor={t === 0 ? "start" : t === days.length - 1 ? "end" : "middle"}>{fmtDayShort(days[t])}</text>
        ))}
      </svg>
      {hd && (
        <Tip x={x(hd)} w={w}>
          <b>{fmtDay(hd)}</b>
          {paths.map((p) => {
            const q = p.pts.find((z) => z.day === hd);
            return q ? <span key={p.key}><i style={{ background: p.color || "var(--accent)" }} />{p.label} <strong>{format(q.value)}{unit}</strong></span> : null;
          })}
          {onPick && <em>antippen für Details</em>}
        </Tip>
      )}
    </div>
  );
}

/**
 * Balken. data: [{ key, label, value, parts?: [{ label, value, color }], muted?, tip? }]. goal = Linie.
 */
export function OsBars({ data, height = 130, goal, format = (v) => fmtNum(v), color = "var(--accent)", unit = "", labelEvery = 1, tipLabel, renderTip, onPick }) {
  const [ref, w] = useWidth(320);
  const [hover, setHover] = useState(null);
  const max = Math.max(goal || 0, ...data.map((d) => d.value || 0)) || 1;
  const H = height - 18;
  const bw = w / data.length;
  const gap = Math.min(10, bw * 0.28);
  const y = (v) => H - (v / max) * (H - 6);
  return (
    <div ref={ref} className="os-chart" style={{ height }} onPointerLeave={() => setHover(null)}>
      <svg width={w} height={height} role="img" aria-label="Balkendiagramm">
        {data.map((d, i) => {
          const x0 = i * bw + gap / 2;
          const bwid = Math.max(2, bw - gap);
          const parts = d.parts?.length ? d.parts : [{ value: d.value || 0, color: d.color || color }];
          let acc = 0;
          return (
            <g key={d.key ?? i} onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)} onClick={onPick ? () => onPick(d) : undefined}
              className={`os-bar${d.muted ? " muted" : ""}${hover === i ? " on" : ""}${onPick ? " pick" : ""}`}
              style={{ animationDelay: `${i * 35}ms` }}>
              <rect x={i * bw} y={0} width={bw} height={H} fill="transparent" />
              {parts.map((p, j) => {
                const h = (p.value / max) * (H - 6);
                const r = <rect key={j} x={x0} y={H - acc - h} width={bwid} height={Math.max(0, h)} rx={Math.min(5, bwid / 2.5)} style={{ fill: p.color || color }} />;
                acc += h;
                return r;
              })}
              {!d.value && !d.muted && <rect x={x0} y={H - 2} width={bwid} height={2} rx={1} className="os-bar-zero" />}
              {(i % labelEvery === 0 || i === data.length - 1) && (
                <text x={i * bw + bw / 2} y={height - 4} textAnchor="middle" className={`os-axis${d.today ? " today" : ""}`}>{d.label}</text>
              )}
            </g>
          );
        })}
        {goal ? <line x1={0} x2={w} y1={y(goal)} y2={y(goal)} className="os-goal" /> : null}
      </svg>
      {hover != null && data[hover] && (
        <Tip x={hover * bw + bw / 2} w={w}>
          <b>{tipLabel ? tipLabel(data[hover]) : data[hover].tip || data[hover].label}</b>
          {renderTip ? renderTip(data[hover]) : data[hover].parts?.length > 1
            ? data[hover].parts.filter((p) => p.value).map((p) => <span key={p.label}><i style={{ background: p.color }} />{p.label} <strong>{format(p.value)}{unit}</strong></span>)
            : <span><strong>{data[hover].value != null ? `${format(data[hover].value)}${unit}` : "keine Daten"}</strong></span>}
        </Tip>
      )}
    </div>
  );
}

/** Ring aus Anteilen (Trainingsmix). */
export function Donut({ items, size = 140, stroke = 18, center }) {
  const total = items.reduce((s, i) => s + i.value, 0) || 1;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const [hover, setHover] = useState(null);
  let acc = 0;
  const h = hover != null ? items[hover] : null;
  return (
    <div className="os-donut" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={items.map((i) => `${i.label} ${Math.round((i.value / total) * 100)} %`).join(", ")}>
        <circle cx={size / 2} cy={size / 2} r={r} className="os-ring-track" strokeWidth={stroke} fill="none" />
        {items.map((it, i) => {
          const len = (it.value / total) * c;
          const el = (
            <circle key={it.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={it.color} strokeWidth={hover === i ? stroke + 4 : stroke}
              strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-acc} transform={`rotate(-90 ${size / 2} ${size / 2})`}
              className="os-donut-seg" style={{ animationDelay: `${i * 90}ms` }}
              onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} />
          );
          acc += len;
          return el;
        })}
      </svg>
      <div className="os-ring-mid">
        {h ? <><strong>{Math.round((h.value / total) * 100)} %</strong><small>{h.label}</small></> : center}
      </div>
    </div>
  );
}

/** Punkte je Tag (Stress, Körperbatterie): Größe und Farbe nach Wert. */
export function DotStrip({ data, max = 100, color = "var(--accent)", format = (v) => fmtNum(v), invert = false }) {
  const [hover, setHover] = useState(null);
  const h = hover != null ? data[hover] : null;
  return (
    <div className="os-dots" onPointerLeave={() => setHover(null)}>
      {data.map((d, i) => {
        const p = d.value == null ? 0 : Math.max(0.1, Math.min(1, d.value / max));
        const tone = d.value == null ? "none" : invert ? (p > 0.66 ? "bad" : p > 0.4 ? "mid" : "good") : (p > 0.66 ? "good" : p > 0.4 ? "mid" : "bad");
        return (
          <button key={d.day} type="button" className={`os-dotcell ${tone}`} onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)}
            aria-label={`${fmtDay(d.day)}: ${d.value == null ? "keine Daten" : format(d.value)}`}>
            <i style={{ "--p": p, ...(tone === "none" ? {} : { "--dc": color }) }} />
          </button>
        );
      })}
      <div className="os-dots-read">{h ? <><b>{fmtDay(h.day)}</b> {h.value == null ? "keine Daten" : format(h.value)}</> : "\u00a0"}</div>
    </div>
  );
}

/** Strecke als Linie, ohne Kartenkacheln (Anfang und Ende kürzt schon der Server). */
export function RouteLine({ polyline, height = 170 }) {
  const [ref, w] = useWidth(320);
  const pts = useMemo(() => decodePolyline(polyline || ""), [polyline]);
  if (pts.length < 2) return null;
  const lats = pts.map((p) => p[0]), lngs = pts.map((p) => p[1]);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const k = Math.cos((midLat * Math.PI) / 180);
  const xs = lngs.map((v) => v * k);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...lats), maxY = Math.max(...lats);
  const pad = 14;
  const s = Math.min((w - pad * 2) / (maxX - minX || 1e-6), (height - pad * 2) / (maxY - minY || 1e-6));
  const ox = (w - (maxX - minX) * s) / 2, oy = (height - (maxY - minY) * s) / 2;
  const P = pts.map((p, i) => [ox + (xs[i] - minX) * s, oy + (maxY - p[0]) * s]);
  const d = P.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
  return (
    <div ref={ref} className="os-route" style={{ height }}>
      <svg width={w} height={height} role="img" aria-label="Strecke">
        <defs>
          <pattern id="os-grid" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M22 0H0V22" className="os-route-grid" /></pattern>
        </defs>
        <rect width={w} height={height} fill="url(#os-grid)" />
        <path d={d} className="os-route-glow" />
        <path d={d} className="os-line os-route-line" pathLength="1" />
        <circle cx={P[0][0]} cy={P[0][1]} r={4.5} className="os-route-start" />
        <circle cx={P[P.length - 1][0]} cy={P[P.length - 1][1]} r={4.5} className="os-route-end" />
      </svg>
    </div>
  );
}

/** Pulsverlauf einer Einheit mit Fadenkreuz (Minuten auf der x-Achse). */
export function HrTrace({ points, height = 150, zones }) {
  const [ref, w] = useWidth(320);
  const [hover, setHover] = useState(null);
  const box = useRef(null);
  if (!points?.length) return null;
  const tMax = points[points.length - 1][0] || 1;
  const vals = points.map((p) => p[1]);
  const [lo, hi] = extent(vals, 0.1);
  const H = height - 18;
  const x = (t) => (t / tMax) * (w - 8) + 4;
  const y = (v) => 4 + (1 - (v - lo) / (hi - lo)) * (H - 8);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
  const onMove = (e) => {
    const r = box.current.getBoundingClientRect();
    const t = ((e.clientX - r.left - 4) / (w - 8)) * tMax;
    let best = 0;
    for (let i = 0; i < points.length; i++) if (Math.abs(points[i][0] - t) < Math.abs(points[best][0] - t)) best = i;
    setHover(best);
  };
  const hp = hover != null ? points[hover] : null;
  return (
    <div ref={(el) => { ref.current = el; box.current = el; }} className="os-chart" style={{ height }} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
      <svg width={w} height={height} role="img" aria-label="Pulsverlauf">
        {zones?.map(([name, a, b], i) => (b > lo && a < hi ? (
          <rect key={name} x={0} width={w} y={y(Math.min(b, hi))} height={Math.max(0, y(Math.max(a, lo)) - y(Math.min(b, hi)))} className={`os-zone z${i + 1}`} />
        ) : null))}
        <g style={{ "--lc": "var(--c-heart)" }}>
          <path d={`${d}L${x(tMax)},${H}L4,${H}Z`} className="os-area" />
          <path d={d} className="os-line" pathLength="1" />
        </g>
        {hp && <><line x1={x(hp[0])} x2={x(hp[0])} y1={0} y2={H} className="os-cross" /><circle cx={x(hp[0])} cy={y(hp[1])} r={4.5} className="os-hdot" style={{ "--lc": "var(--c-heart)" }} /></>}
        {[0, tMax / 2, tMax].map((t, i) => <text key={i} x={x(t)} y={height - 4} className="os-axis" textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"}>{Math.round(t)} min</text>)}
      </svg>
      {hp && <Tip x={x(hp[0])} w={w}><b>{Math.round(hp[0])} min</b><span><strong>{Math.round(hp[1])} bpm</strong></span></Tip>}
    </div>
  );
}

export const SPORT_COLORS = ["var(--accent)", "var(--c-activity)", "var(--c-recovery)", "var(--c-sleep)", "var(--c-heart)", "var(--c-body)", "var(--c-nutrition)"];

export function weekdayLetter(iso) {
  return "SMDMDFS"[parseDay(iso).getDay()];
}


/**
 * Verlauf über einen Tag (Minuten 0–1440), z. B. Körperbatterie. events: [{ minute, label, kind }] als Marken.
 * Fadenkreuz mit Uhrzeit und Wert; onPickEvent beim Antippen einer Marke.
 */
export function DayCurve({ points, forecast, events = [], height = 200, color = "var(--c-recovery)", max = 100, unit = "", onPickEvent, allForecast = false }) {
  const [ref, w] = useWidth(320);
  const [hover, setHover] = useState(null);
  const real = allForecast ? [] : points || [];
  const fc = allForecast ? points || [] : forecast || [];
  const all = [...real.map((p) => [...p, false]), ...fc.filter((p) => !real.length || p[0] > real[real.length - 1][0]).map((p) => [...p, true])];
  if (!all.length) return <div ref={ref} className="os-chart empty" style={{ height }} />;
  const H = height - 20;
  const x = (m) => (Math.max(0, Math.min(1440, m)) / 1440) * (w - 8) + 4;
  const y = (v) => 6 + (1 - v / max) * (H - 10);
  const path = (ps) => ps.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
  const fcLine = real.length && fc.length ? [real[real.length - 1], ...fc.filter((p) => p[0] > real[real.length - 1][0])] : fc;
  const last = real[real.length - 1];
  const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const m = ((e.clientX - r.left - 4) / (w - 8)) * 1440;
    let best = 0;
    for (let i = 0; i < all.length; i++) if (Math.abs(all[i][0] - m) < Math.abs(all[best][0] - m)) best = i;
    setHover(Math.abs(all[best][0] - m) < 40 ? best : null);
  };
  const hp = hover != null ? all[hover] : null;
  const near = hp ? events.find((ev) => (ev.end ? hp[0] >= ev.minute - 10 && hp[0] <= ev.end + 10 : Math.abs(ev.minute - hp[0]) <= 20)) : null;
  return (
    <div ref={ref} className="os-chart" style={{ height }} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
      <svg width={w} height={height} role="img" aria-label="Tagesverlauf">
        {[25, 50, 75].map((v) => <line key={v} x1={0} x2={w} y1={y(v)} y2={y(v)} className="os-gridline" />)}
        {events.filter((ev) => ev.end).map((ev, i) => (
          <rect key={`b${i}`} x={x(ev.minute)} width={Math.max(3, x(ev.end) - x(ev.minute))} y={0} height={H} className={`os-ev-band ${ev.kind}`} />
        ))}
        {real.length > 0 && (
          <g style={{ "--lc": color }}>
            <path d={`${path(real)}L${x(last[0])},${H}L${x(real[0][0])},${H}Z`} className="os-area" />
            <path d={path(real)} className="os-line" pathLength="1" />
          </g>
        )}
        {fcLine.length > 1 && (
          <g style={{ "--lc": color }}>
            <path d={`${path(fcLine)}L${x(fcLine[fcLine.length - 1][0])},${H}L${x(fcLine[0][0])},${H}Z`} className="os-area os-fc-area" />
            <path d={path(fcLine)} className="os-fc-line" />
          </g>
        )}
        {last && <circle cx={x(last[0])} cy={y(last[1])} r={4.5} className="os-hdot" style={{ "--lc": color }} />}
        {events.map((ev, i) => (
          <g key={i} className={`os-ev ${ev.kind}${onPickEvent && ev.activity_id ? " pick" : ""}`} transform={`translate(${x(ev.minute)},0)`}
            onClick={onPickEvent && ev.activity_id ? () => onPickEvent(ev) : undefined}>
            <line y1={0} y2={H} />
            <circle cy={H} r={5} />
            <title>{`${hhmm(ev.minute)} ${ev.label}${ev.drain ? ` (−${ev.drain})` : ""}`}</title>
          </g>
        ))}
        {hp && <><line x1={x(hp[0])} x2={x(hp[0])} y1={0} y2={H} className="os-cross" /><circle cx={x(hp[0])} cy={y(hp[1])} r={4.5} className="os-hdot" style={{ "--lc": color }} /></>}
        {(w < 300 ? [0, 720, 1440] : [0, 360, 720, 1080, 1440]).map((m) => (
          <text key={m} x={x(m)} y={height - 4} className="os-axis" textAnchor={m === 0 ? "start" : m === 1440 ? "end" : "middle"}>{w < 300 ? (m === 1440 ? "24 Uhr" : `${m / 60}`) : m === 1440 ? "24 Uhr" : `${m / 60} Uhr`}</text>
        ))}
      </svg>
      {hp && (
        <Tip x={x(hp[0])} w={w}>
          <b>{hhmm(hp[0])} Uhr{hp[2] ? " · Prognose" : ""}</b>
          <span><strong>{Math.round(hp[1])}{unit}</strong></span>
          {near && <span>{near.label}{near.drain ? ` · −${near.drain}` : ""}</span>}
        </Tip>
      )}
    </div>
  );
}
