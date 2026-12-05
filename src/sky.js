// Sky: a journey played by the real sky where you are (the Sky Conductor, nerve/docs/SKY_CONDUCTOR.md).
// The moon's height, how lit it is, and the sun, worked out in this browser from Luna's
// sky math (lunasky.js), become the line a journey plays, like Draw's, over 5 to 60 minutes.
// Unlike a frozen Draw link, the line is worked out fresh from the mode and date, and every
// moment of it stands for a real time, so the page can say where the moon was just then.
// The place is the Wind journey's (wind.js): rounded to 0.1° (about 10 km), kept only in
// this browser, never in a link.
//
// Mappings (the same as nerve/tools/sky_chloe.py, so a skychloe link and this agree):
//   tonight: the moon's altitude across the night, scaled by how lit it is (sunset, or now
//            if it's already dark, to the next sunrise)
//   week:    the same over 7 days, so each moonrise and moonset shows, the phase changing
//   month:   the moon's illumination over 29.5 days (new = darkest, full = brightest);
//            needs no place
//   day:     24 hours: the sun's altitude by day, lifted at night by a lit, risen moon

import LunaSky from "./lunasky.js";
import { wind } from "./wind.js";
import { DRAW_POINTS, drawnVals, defaultLine } from "./drawn.js";

const clamp01 = x => Math.min(1, Math.max(0, x));
const HOUR = 3600000, DAY = 24 * HOUR;
export const SKY_MODES = [
  ["tonight", "tonight"], ["week", "week"], ["month", "month"], ["day", "day"],
];
const MODE_KEYS = SKY_MODES.map(([k]) => k);
export const skyNeedsPlace = (mode) => mode !== "month";

// The live state the journey and the page read
export const sky = { mode: "tonight", from: null, line: defaultLine(), start: null, end: null, what: "", ok: false };
if (typeof window !== "undefined") window.__chloeSky = sky;   // console / tests

const moonAlt = (t, lat, lon) => { const q = LunaSky.moonTopo(t, lat, lon); return LunaSky.altaz(q.ra, q.dec, t, lat, lon).alt; };
const sunAlt = (t, lat, lon) => LunaSky.sunAltaz(t, lat, lon).alt;
const lit = (t) => LunaSky.moonPhase(t).illum;
const sunUp = (t, lat, lon) => sunAlt(t, lat, lon) > -0.833;   // the sun's top edge, with refraction

// 0.08 below the horizon; up to 0.92 for a full moon near overhead (sky_chloe.py's moon_height)
const moonHeight = (t, lat, lon) => {
  const alt = moonAlt(t, lat, lon);
  return alt > 0 ? 0.12 + 0.8 * clamp01(alt / 75) * (0.35 + 0.65 * lit(t)) : 0.08;
};

// The next moment from t (2-minute steps, up to 2 days) where the sun is up (want = true) or down
const nextSun = (t, lat, lon, want) => {
  for (let ms = t.getTime(), end = ms + 2 * DAY; ms < end; ms += 120000)
    if (sunUp(new Date(ms), lat, lon) === want) return new Date(ms);
  return null;   // midnight sun or polar night
};

// Local midnight of a "YYYY-MM-DD" date in this browser's time zone
const midnight = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };

const hm = (t) => t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const md = (t) => t.toLocaleDateString([], { month: "short", day: "numeric" });

// Work out the line for the current mode, date and place. Call on any change, and when
// a journey starts (so "now" is now); not while it plays, so the line stays put.
export function buildSky() {
  const { mode } = sky, lat = wind.lat, lon = wind.lon;
  const from = sky.from ? midnight(sky.from) : new Date();
  sky.ok = false;
  if (skyNeedsPlace(mode) && lat === null) { sky.line = defaultLine(); sky.start = sky.end = null; sky.what = ""; return sky; }
  let start = from, end, at;
  if (mode === "tonight") {
    // From sunset (or now, if it's already dark) to the next sunrise
    if (sky.from) start = nextSun(new Date(from.getTime() + 12 * HOUR), lat, lon, false);   // that day's sunset
    else if (sunUp(from, lat, lon)) start = nextSun(from, lat, lon, false);
    end = start && nextSun(start, lat, lon, true);
    if (!start || !end) { sky.line = defaultLine(); sky.start = sky.end = null; sky.what = "the sun doesn't set and rise here on that day, so there's no night to play"; return sky; }
    at = t => moonHeight(t, lat, lon);
  } else if (mode === "week") {
    end = new Date(start.getTime() + 7 * DAY);
    at = t => moonHeight(t, lat, lon);
  } else if (mode === "month") {
    end = new Date(start.getTime() + 29.53 * DAY);
    at = t => 0.05 + 0.9 * lit(t);
  } else {
    end = new Date(start.getTime() + DAY);
    at = t => {
      const day = clamp01((sunAlt(t, lat, lon) + 6) / 50);   // brightens through dawn twilight
      const alt = moonAlt(t, lat, lon), night = alt > 0 ? 0.35 * lit(t) * clamp01(alt / 60) : 0;
      return 0.06 + 0.88 * Math.max(day, night);
    };
  }
  const span = end - start;
  sky.line = Array.from({ length: DRAW_POINTS }, (_, i) => clamp01(at(new Date(start.getTime() + span * i / (DRAW_POINTS - 1)))));
  sky.start = start; sky.end = end; sky.ok = true;
  sky.what = mode === "tonight" ? `tonight's moon, ${md(start)} ${hm(start)} to sunrise ${hm(end)}`
    : mode === "week" ? `seven days of moon, from ${md(start)} ${hm(start)}: each rise and set, the phase changing`
    : mode === "month" ? `a lunar month from ${md(start)}: new moon dark, full moon bright`
    : `24 hours from ${md(start)} ${hm(start)}: the sun by day, the moon by night`;
  return sky;
}

// The journey's values at f (0..1), the same shape rules as Draw
export const skyVals = (f) => drawnVals(sky.line, f);

// The real time a moment of the journey stands for
export const skyTimeAt = (f) => sky.start ? new Date(sky.start.getTime() + (sky.end - sky.start) * clamp01(f)) : null;

// What the sky was doing at f, in words: "Dec 4 23:40 · moon 34° up, 87% lit (waxing gibbous)"
export function skyWordsAt(f) {
  const t = skyTimeAt(f);
  if (!t) return "";
  const p = LunaSky.moonPhase(t), out = [`${md(t)} ${hm(t)}`];
  if (wind.lat !== null) {
    const a = moonAlt(t, wind.lat, wind.lon), s = sunAlt(t, wind.lat, wind.lon);
    out.push(a > 0 ? `moon ${Math.round(a)}° up` : "moon down");
    if (sky.mode === "day" && s > 0) out.push(`sun ${Math.round(s)}° up`);
  }
  out.push(`${Math.round(p.illum * 100)}% lit (${p.phase_name})`);
  return out.join(" · ");
}

export const setSkyMode = (m) => {
  if (!MODE_KEYS.includes(m)) return;
  sky.mode = m;
  try { localStorage.setItem("chloe-sky-mode", m); } catch {}
};
// "YYYY-MM-DD", or null for now
export const setSkyFrom = (s) => { sky.from = s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; };

// A link can choose the mode (sk=) and start date (sf=); otherwise the last mode used
try {
  const q = new URLSearchParams(window.location.search);
  const m = q.get("sk") ?? localStorage.getItem("chloe-sky-mode");
  if (MODE_KEYS.includes(m)) sky.mode = m;
  setSkyFrom(q.get("sf"));
} catch {}
buildSky();
