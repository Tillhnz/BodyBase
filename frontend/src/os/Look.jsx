import { useEffect, useRef, useState } from "react";
import { ACCENTS, PLACES, STYLES, getLook, setLook, setPhoto, styleInfo } from "../theme.js";
import { toast } from "../components/feedback.jsx";

export function useLook() {
  const [look, set] = useState(getLook());
  useEffect(() => {
    const sync = () => set(getLook());
    window.addEventListener("themechange", sync);
    return () => window.removeEventListener("themechange", sync);
  }, []);
  return look;
}

/** Stilwahl oben rechts: fünf Stile nebeneinander, dazu ein Knopf für Farbe und Hintergrund. */
export function StyleSwitcher() {
  const look = useLook();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="os-switch" ref={ref}>
      <div className="os-styles" role="radiogroup" aria-label="Stil">
        {STYLES.map((s) => (
          <button key={s.key} role="radio" aria-checked={look.style === s.key} className={look.style === s.key ? "on" : ""}
            onClick={() => setLook({ style: s.key })}>{s.label}</button>
        ))}
      </div>
      <button className={`os-look-btn${open ? " on" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Farbe und Hintergrund"
        title="Farbe und Hintergrund">
        <span className="os-swatch" />
      </button>
      {open && <div className="os-pop"><LookPanel compact /></div>}
    </div>
  );
}

/** Alle Einstellungen der Darstellung (auch in den Einstellungen). */
export function LookPanel({ compact = false }) {
  const look = useLook();
  const file = useRef(null);
  const dark = styleInfo(look.style).dark;
  const upload = async (f) => {
    try { await setPhoto(f); toast("Foto gespeichert"); } catch (e) { toast(e.message, "error"); }
  };
  return (
    <div className={`os-look${compact ? " compact" : ""}`}>
      {(
        <div className="os-look-row os-look-styles">
          <span className="os-look-label">Stil</span>
          <div className="os-style-cards">
            {STYLES.map((s) => (
              <button key={s.key} className={`os-style-card st-${s.key}${look.style === s.key ? " on" : ""}`} onClick={() => setLook({ style: s.key })}
                aria-pressed={look.style === s.key}>
                <span className="os-style-prev" aria-hidden="true"><i /><i /><i /></span>{s.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="os-look-row">
        <span className="os-look-label">Akzent</span>
        <div className="os-accents">
          {Object.entries(ACCENTS).map(([k, a]) => (
            <button key={k} className={`os-accent${look.accent === k ? " on" : ""}`} onClick={() => setLook({ accent: k })}
              aria-label={a.label} title={a.label} aria-pressed={look.accent === k} data-c={a.c[dark ? 1 : 0]}
              ref={(el) => el && el.style.setProperty("--c", a.c[dark ? 1 : 0])} />
          ))}
        </div>
      </div>
      {look.style === "glass" && (
        <div className="os-look-row">
          <span className="os-look-label">Ort</span>
          <div className="os-places">
            {PLACES.map((p) => (
              <button key={p.key} className={`os-place${look.place === p.key ? " on" : ""}`} onClick={() => setLook({ place: p.key })} aria-pressed={look.place === p.key}
                ref={(el) => el && el.style.setProperty("--img", `url("${p.url.replace("w=2400", "w=240")}")`)}>
                <span>{p.label}</span>
              </button>
            ))}
            <button className={`os-place own${look.place === "own" ? " on" : ""}`} onClick={() => file.current?.click()}>
              <span>Eigenes Foto</span>
            </button>
            <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
          {look.place === "own" && <button className="link quiet small" onClick={() => upload(null)}>Eigenes Foto entfernen</button>}
        </div>
      )}
    </div>
  );
}
