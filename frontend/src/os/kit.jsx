import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { fmtNum } from "../fmt.js";

export const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Kopf jedes Bildschirms: Datum, Satz als Überschrift (zweite Hälfte in der Akzentfarbe), drei Fakten mit Schrägstrichen. */
export function Screen({ data, actions, children }) {
  return (
    <div className="os-screen">
      <header className="os-head">
        <div className="os-head-text">
          {data?.date && <p className="os-date">{data.date}</p>}
          <h1 className="os-title">{data?.lead} {data?.accent && <em>{data.accent}</em>}</h1>
          {data?.facts?.length > 0 && (
            <p className="os-facts">{data.facts.map((f, i) => <span key={i}>{f}</span>)}</p>
          )}
        </div>
        {actions && <div className="os-head-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Grid({ children, className = "" }) {
  return <div className={`os-grid ${className}`}>{children}</div>;
}

/** Leichtes Kippen zur Maus mit Lichtfleck. Aus bei Touch und reduzierter Bewegung. */
function useTilt() {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced() || !window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) return undefined;
    let raf = 0;
    const move = (e) => {
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        el.style.setProperty("--rx", `${(0.5 - y) * 4}deg`);
        el.style.setProperty("--ry", `${(x - 0.5) * 5}deg`);
        el.style.setProperty("--mx", `${x * 100}%`);
        el.style.setProperty("--my", `${y * 100}%`);
      });
    };
    const enter = () => el.classList.add("tilt");
    const leave = () => { cancelAnimationFrame(raf); el.classList.remove("tilt"); el.style.setProperty("--rx", "0deg"); el.style.setProperty("--ry", "0deg"); };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", leave);
    return () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerenter", enter); el.removeEventListener("pointerleave", leave); };
  }, []);
  return ref;
}

/**
 * Karte: Titel oben links, Pille oben rechts, große Zahl, Grafik, Fußzeile mit grünem Punkt und Quelle.
 * span = Spalten (1–4), rows = Zeilen. to = ganze Karte verlinkt (über den Titel).
 */
export function Card({ title, tag, tone, span = 1, rows = 1, source, to, foot, className = "", children, label }) {
  const ref = useTilt();
  return (
    <section ref={ref} className={`os-card span-${span} rows-${rows} ${className}`} aria-label={label || title}>
      <span className="os-shine" aria-hidden="true" />
      {(title || tag) && (
        <div className="os-card-head">
          {title && (to ? <Link to={to} className="os-card-title os-card-link">{title}</Link> : <h2 className="os-card-title">{title}</h2>)}
          {tag && <span className={`os-tag${tone ? ` ${tone}` : ""}`}>{tag}</span>}
        </div>
      )}
      <div className="os-card-body">{children}</div>
      {(source || foot) && (
        <div className="os-card-foot">
          {source && <span className="os-src"><i aria-hidden="true" />{source}</span>}
          {foot && <span className="os-foot-extra">{foot}</span>}
        </div>
      )}
    </section>
  );
}

/** Zählt beim Erscheinen hoch. */
export function CountUp({ value, digits = 0, format, duration = 900 }) {
  const [v, setV] = useState(reduced() ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (value == null || Number.isNaN(value)) return undefined;
    if (reduced()) { setV(value); return undefined; }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (now) => {
      const p = Math.min(1, (now - start) / duration);
      const e = 1 - (1 - p) ** 3;
      setV(a + (value - a) * e);
      if (p < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  if (value == null) return "–";
  return format ? format(v) : fmtNum(v, digits);
}

/** Große Zahl mit Einheit und Nebenzeile. */
export function Big({ value, unit, digits = 0, sub, format, tone }) {
  return (
    <div className={`os-big${tone ? ` ${tone}` : ""}`}>
      <span className="os-big-num"><CountUp value={value} digits={digits} format={format} /></span>
      {unit && <span className="os-big-unit">{unit}</span>}
      {sub && <div className="os-big-sub">{sub}</div>}
    </div>
  );
}

/** Ring, der beim Erscheinen auf seinen Wert läuft. parts = mehrere Bögen (z. B. Schlafphasen). */
export function Ring({ value, max = 100, size = 150, stroke = 12, color = "var(--accent)", parts, children, label }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const [on, setOn] = useState(reduced());
  useEffect(() => { const t = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(t); }, []);
  const segs = parts || [{ value: Math.max(0, Math.min(max, value || 0)), color }];
  let acc = 0;
  return (
    <div className="os-ring" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} className="os-ring-track" strokeWidth={stroke} fill="none" />
        {segs.map((s, i) => {
          const len = (s.value / max) * c;
          const gap = parts && parts.length > 1 ? Math.min(4, len / 3) : 0;
          const el = (
            <circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color} strokeWidth={stroke} strokeLinecap={parts ? "butt" : "round"}
              strokeDasharray={`${Math.max(0, len - gap)} ${c}`} strokeDashoffset={on ? -acc : c}
              className="os-ring-arc" transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transitionDelay: `${i * 120}ms` }} />
          );
          acc += len;
          return el;
        })}
      </svg>
      <div className="os-ring-mid">{children}</div>
    </div>
  );
}

export function Dot({ tone = "good" }) {
  return <i className={`os-dot ${tone}`} aria-hidden="true" />;
}

/** Zeile „Bezeichnung … Wert Abweichung“ wie bei den Treibern der Bereitschaft. */
export function Row({ label, value, delta, tone, to }) {
  const inner = (
    <>
      <span className="os-row-label">{tone && <Dot tone={tone} />}{label}</span>
      <span className="os-row-val">{value}{delta != null && delta !== "" && <small className={tone ? `t-${tone}` : ""}>{delta}</small>}</span>
    </>
  );
  return to ? <Link className="os-row" to={to}>{inner}</Link> : <div className="os-row">{inner}</div>;
}

/** Fortschrittsbalken (Abdeckung, Makros). */
export function Meter({ value, max = 1, color, label, right }) {
  const p = max ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div className="os-meter">
      {(label || right) && <div className="os-meter-top"><span>{label}</span><span className="num">{right}</span></div>}
      <div className="os-meter-bar"><i style={{ "--p": p, ...(color ? { background: color } : {}) }} /></div>
    </div>
  );
}

export function signed(v, d = 0) {
  if (v == null) return "";
  return `${v > 0 ? "+" : v < 0 ? "−" : "±"}${fmtNum(Math.abs(v), d)}`;
}

export function OsLoading() {
  return (
    <div className="os-screen" aria-busy="true">
      <div className="os-head"><div className="os-skel w40" /><div className="os-skel title" /><div className="os-skel w60" /></div>
      <div className="os-grid">{[2, 1, 1, 1, 1, 2].map((s, i) => <div key={i} className={`os-card span-${s} os-skel-card`} />)}</div>
    </div>
  );
}
