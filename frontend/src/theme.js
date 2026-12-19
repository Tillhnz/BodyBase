// Darstellung im Stil eines „Athlete OS“: fünf Stile, eine Akzentfarbe und beim Stil Glass ein Foto als Hintergrund.
// Gespeichert wird nur im Browser. Jeder Stil legt fest, ob die Seite hell oder dunkel ist (data-theme für ältere Regeln).

export const STYLES = [
  { key: "glass", label: "Glass", dark: true },
  { key: "calm", label: "Calm", dark: false },
  { key: "editorial", label: "Editorial", dark: false },
  { key: "night", label: "Night", dark: true },
  { key: "kinetic", label: "Kinetic", dark: false },
];

// [helle Seite, dunkle Seite]
export const ACCENTS = {
  tarin: { label: "Blau", c: ["#2E6BFF", "#6B93FF"] },
  ocean: { label: "Ozean", c: ["#0091A8", "#22C3D6"] },
  alpine: { label: "Alpin", c: ["#1F4FB8", "#5B8CFF"] },
  forest: { label: "Wald", c: ["#22893A", "#3DBE5A"] },
  sunrise: { label: "Sonnenaufgang", c: ["#E2462B", "#FF6A45"] },
  berry: { label: "Beere", c: ["#B5267E", "#F04DA6"] },
  earth: { label: "Erde", c: ["#A8521F", "#E07A3C"] },
  mono: { label: "Mono", c: ["#161616", "#F2F2F2"] },
  bold: { label: "Kräftig", c: ["#E0201B", "#FF3B30"] },
};

const U = (id) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=2400&q=75`;
export const PLACES = [
  { key: "mountains", label: "Berge", url: U("1464822759023-fed622ff2c3b") },
  { key: "lake", label: "Bergsee", url: U("1439066615861-d1af74d74000") },
  { key: "coast", label: "Küste", url: U("1507525428034-b723cf961d3e") },
  { key: "forest", label: "Wald", url: U("1441974231531-c6227db76b6e") },
  { key: "peaks", label: "Gipfel", url: U("1506905925346-21bda4d32df4") },
  { key: "city", label: "Stadt", url: U("1477959858617-67f85cf4f1df") },
];

const KEY = "bodybase-look";
const PHOTO_KEY = "bodybase-photo";
const DEFAULT = { style: "glass", accent: "tarin", place: "mountains" };

export function getLook() {
  try { return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return { ...DEFAULT }; }
}

export function setLook(patch) {
  const next = { ...getLook(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* privater Modus */ }
  applyTheme();
  return next;
}

export function getPhoto() {
  try { return localStorage.getItem(PHOTO_KEY); } catch { return null; }
}

/** Eigenes Foto: auf 2000 px verkleinert und als JPEG im Browser gespeichert. */
export function setPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      try { localStorage.removeItem(PHOTO_KEY); } catch { /* egal */ }
      setLook({ place: "mountains" });
      resolve(null);
      return;
    }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 2000 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      let data = c.toDataURL("image/jpeg", 0.8);
      if (data.length > 3_500_000) data = c.toDataURL("image/jpeg", 0.6);
      try {
        localStorage.setItem(PHOTO_KEY, data);
      } catch {
        reject(new Error("Das Foto ist zu groß für den Speicher des Browsers."));
        return;
      }
      setLook({ place: "own" });
      resolve(data);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Das Bild ließ sich nicht öffnen.")); };
    img.src = url;
  });
}

export function styleInfo(key) {
  return STYLES.find((s) => s.key === key) || STYLES[0];
}

export function effectiveTheme() {
  return styleInfo(getLook().style).dark ? "dark" : "light";
}

export function applyTheme() {
  const look = getLook();
  const st = styleInfo(look.style);
  const root = document.documentElement;
  root.setAttribute("data-style", st.key);
  root.setAttribute("data-theme", st.dark ? "dark" : "light");
  const acc = (ACCENTS[look.accent] || ACCENTS.tarin).c[st.dark ? 1 : 0];
  root.style.setProperty("--accent", acc);
  const photo = look.place === "own" ? getPhoto() : null;
  const place = PLACES.find((p) => p.key === look.place) || PLACES[0];
  root.style.setProperty("--photo", `url("${photo || place.url}")`);
  window.dispatchEvent(new Event("themechange"));
  const bg = { glass: "#0b1118", calm: "#F5F3EF", editorial: "#F5F3EF", night: "#121314", kinetic: "#FFFFFF" }[st.key];
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
}

// Für ältere Aufrufer (Anmeldeseite): hell/dunkel wechselt zwischen Calm und Glass.
export function getTheme() { return effectiveTheme(); }
export function setTheme(mode) { setLook({ style: mode === "light" ? "calm" : "glass" }); }
