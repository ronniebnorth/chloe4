// Sky: a journey played by the real sky where you are (the Sky Conductor, nerve/docs/SKY_CONDUCTOR.md).
// The moon's height, how lit it is, and the sun, worked out in this browser from Luna's
// sky math (lunasky.js), become the line a journey plays, like Draw's, over 5 to 60 minutes.
// Unlike a frozen Draw link, the line is worked out fresh from the mode and date, and every
// moment of it stands for a real time, so the page can say where the moon was just then.
// The place is the Wind journey's (wind.js): rounded to 0.1° (about 10 km), kept only in
// this browser, never in a link.
//
// Live (the default): the sky now, in real time, never ending, like Wind: the sun's height by
// day, a lit, risen moon by night (the "day" mapping), changing as slowly as the sky does.
// Real sky events ring as they happen (skyEvents): sunrise and sunset, moonrise and moonset,
// the moon at its highest, the moon passing close to a bright star (or covering it), and the
// space stations (ISS, Tiangong) crossing overhead (satellite.js, elements from CelesTrak).
// Wind's "moonlight" switch uses the same live moon and events under the wind.
//
// What's up (Ronnie 2026-12-05): the moon, the planets after dark, the space stations as they pass, and
// (if "sun counts") the sun each have a presence, 0..1, combined so more things fill the sky more.
// "Empty sky = dark" (half full, the default): each thing brings light. "Empty sky = bright" (half
// empty): each thing darkens it, a reason to go out and look what's there. With the sun not counting,
// the sun keeps its old job (brightening the day) and the things only move the night.
//
// Sped-up modes (with only the moon up, close to nerve/tools/sky_chloe.py's mappings; skychloe has no
// planets, stations or switches):
//   tonight: the moon's altitude across the night, scaled by how lit it is (sunset, or now
//            if it's already dark, to the next sunrise)
//   week:    the same over 7 days, so each moonrise and moonset shows, the phase changing
//   month:   the moon's illumination over 29.5 days (new = darkest, full = brightest);
//            needs no place
//   day:     24 hours: the sun's altitude by day, lifted at night by a lit, risen moon

import LunaSky from "./lunasky.js";
import { wind } from "./wind.js";
import { DRAW_POINTS, drawnVals, defaultLine } from "./drawn.js";
import * as SAT from "satellite.js";
import { planesPresence } from "./skyobjects.js";
import { birdsPresence } from "./birds.js";

const clamp01 = x => Math.min(1, Math.max(0, x));
const HOUR = 3600000, DAY = 24 * HOUR;
export const SKY_MODES = [
  ["live", "live (now)"], ["tonight", "tonight"], ["week", "week"], ["month", "month"], ["day", "day"],
];
const MODE_KEYS = SKY_MODES.map(([k]) => k);
export const skyNeedsPlace = (mode) => mode !== "month";

// The live state the journey and the page read
export const sky = { mode: "live", from: null, line: defaultLine(), start: null, end: null, what: "", ok: false,
  sounds: true, view: "full", sunCounts: false, beeps: true, echo: true, spheres: false, only: false, events: [], eventsBuilt: 0, passes: [], satErr: "", rang: [] };
export const LIVE_HALF = 6 * HOUR;   // live: the stage shows 6 hours back and 6 ahead, now in the middle
export const skyLive = () => sky.mode === "live";
if (typeof window !== "undefined") window.__chloeSky = sky;   // console / tests

const moonAlt = (t, lat, lon) => { const q = LunaSky.moonTopo(t, lat, lon); return LunaSky.altaz(q.ra, q.dec, t, lat, lon).alt; };
const sunAlt = (t, lat, lon) => LunaSky.sunAltaz(t, lat, lon).alt;
const lit = (t) => LunaSky.moonPhase(t).illum;
const sunUp = (t, lat, lon) => sunAlt(t, lat, lon) > -0.833;   // the sun's top edge, with refraction

// ---------------------------------------------------------- what's up
// Presence, 0..1: how much each thing fills the sky
const moonPresence = (t, lat, lon) => { const a = moonAlt(t, lat, lon); return a > 0 ? clamp01(a / 75) * (0.35 + 0.65 * lit(t)) : 0; };
const sunPresence = (t, lat, lon) => clamp01((sunAlt(t, lat, lon) + 6) / 50);   // brightens through dawn twilight
// The naked-eye planets, weighted by how bright they get; Uranus and Neptune can't be seen, so they don't count
const PLANETS = [["Venus", 0.5], ["Jupiter", 0.4], ["Mars", 0.25], ["Saturn", 0.2], ["Mercury", 0.15]];
const planetAlt = (name, t, lat, lon) => {
  const q = LunaSky.eclToEq(LunaSky.planetLon(name, t), 0, (LunaSky.jd(t) - 2451545) / 36525);   // on the ecliptic: a few degrees out at most
  return LunaSky.altaz(q.ra, q.dec, t, lat, lon).alt;
};
// Planets count only after dark (fading in from sunset to 12° below), and by how high they are:
// two or three are above the horizon at almost any hour, so a low one barely registers
const darkness = (t, lat, lon) => clamp01(-sunAlt(t, lat, lon) / 12);
const planetsPresence = (t, lat, lon) => {
  const dk = darkness(t, lat, lon);
  return dk ? PLANETS.map(([n, w]) => dk * w * clamp01(planetAlt(n, t, lat, lon) / 45)) : [];
};
// A station passing over swells and fades with its height (a few minutes); known once their orbits are in
const stationsPresence = (t) => !stations ? [] : stations.filter(st => !st.more).map(st => { const l = look(st, t.getTime()); return l && l.el > 0 ? 0.5 * clamp01(l.el / 45) : 0; });
// Everything together: 1 - (1-a)(1-b)..., so each thing adds and the sky never overfills
const fill = (t, lat, lon, withSun) => {
  const ps = [moonPresence(t, lat, lon), ...planetsPresence(t, lat, lon), ...stationsPresence(t), ...planesPresence(t), ...birdsPresence(t)];
  if (withSun) ps.push(sunPresence(t, lat, lon));
  return 1 - ps.reduce((m, p) => m * (1 - p), 1);
};
// How the sky sets the colour (sky.view, Ronnie 2026-12-05):
//   full  (half full, empty sky = dark): what's up is light
//   empty (half empty, empty sky = bright): what's up darkens it
//   stoic: the scale never moves; it stays on the centre, 0.5, which is Dorian (the one mode that
//          reads the same upside down, and the middle of the brightness ladder) or the listener's
//          home scale with a home tradition chosen. Everything still sounds; nothing retunes it.
//   even  (equanimity): it feels each thing and comes home. Arriving lifts it, staying lets it settle
//          back, leaving dips it, then home again: the colour follows what's up against what's been up
//          lately (an average over about half an hour), so over a whole pass it balances out.
export const SKY_VIEWS = [
  ["full", "half full", "Empty sky = dark: every thing up there brings light, the moon by how high and full it is, the planets after dark by how high and bright, a space station swelling as it passes."],
  ["empty", "half empty", "Empty sky = bright: an empty sky is brightest and every thing up there darkens the music, a reason to go out and look what's there."],
  ["stoic", "stoic", "The scale never moves: it stays on the centre, Dorian (the one mode that reads the same upside down, midway between brightest and darkest), or your home scale if you've chosen a home tradition. The satellites, planes, events and spheres all still sound; nothing up there retunes it. \"It's not things that disturb us, but our judgments about them\" (Epictetus)."],
  ["even", "equanimity", "It feels each thing and comes home: something arriving lifts the colour, staying lets it settle back to the centre (Dorian, or your home scale), leaving dips it, then home again. Over a whole pass it balances out."],
];
const VIEW_KEYS = SKY_VIEWS.map(([k]) => k);
const turn = (p) => sky.view === "empty" ? 1 - p : p;

// Equanimity: the height from what's up now (p) against its recent average (base); 0.5 at rest
const EVEN_TAU = 30 * 60000;
const evenH = (p, base) => 0.5 + 0.42 * Math.tanh(2.2 * (p - base));
// n heights across t0..t1, the average carried from three time-constants before t0
function evenLine(t0, t1, n, lat, lon, tau) {
  const span = t1 - t0, step = Math.max(60000, Math.min(tau / 6, span / 240 || tau / 6));
  const P = (ms) => fill(new Date(ms), lat, lon, sky.sunCounts);
  const at = (i) => t0 + (n > 1 ? span * i / (n - 1) : 0);
  let ms = t0 - 3 * tau, base = P(ms), k = 0;
  const out = [];
  while (k < n) {
    const target = at(k), next = Math.min(ms + step, target), p = P(next);
    base += (p - base) * (1 - Math.exp(-(next - ms) / tau));
    ms = next;
    if (ms >= target) { out.push(evenH(p, base)); k++; }
  }
  return out;
}
// Now, live: the average worked out afresh every 30 s, carried forward between
let evenCache = { at: 0, key: "", base: 0 };
function evenNow(lat, lon) {
  const now = Date.now(), key = `${lat},${lon},${sky.sunCounts}`;
  if (now - evenCache.at > 30000 || key !== evenCache.key) {
    let ms = now - 3 * EVEN_TAU, base = fill(new Date(ms), lat, lon, sky.sunCounts);
    for (ms += 180000; ms < now; ms += 180000) base += (fill(new Date(ms), lat, lon, sky.sunCounts) - base) * (1 - Math.exp(-180000 / EVEN_TAU));
    evenCache = { at: now, key, base };
  }
  const p = fill(new Date(now), lat, lon, sky.sunCounts);
  return evenH(p, evenCache.base + (p - evenCache.base) * (1 - Math.exp(-(now - evenCache.at) / EVEN_TAU)));
}

// Tonight and week: what's up, over the whole range
const fillHeight = (t, lat, lon) => 0.08 + 0.84 * turn(fill(t, lat, lon, sky.sunCounts));

// Live and day. Sun counts: the sun is one more thing up, over the whole range. Otherwise the old
// "day" mapping: the sun brightens the day, and what's up moves the night within its lower part (to 0.35).
const skyHeight = (t, lat, lon) => {
  if (sky.sunCounts) return fillHeight(t, lat, lon);
  const night = 0.35 * turn(fill(t, lat, lon, false));
  return 0.06 + 0.88 * Math.max(sunPresence(t, lat, lon), night);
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
  if (mode === "live") {
    start = new Date(Date.now() - LIVE_HALF); end = new Date(Date.now() + LIVE_HALF);
    at = t => skyHeight(t, lat, lon);
  } else if (mode === "tonight") {
    // From sunset (or now, if it's already dark) to the next sunrise
    if (sky.from) start = nextSun(new Date(from.getTime() + 12 * HOUR), lat, lon, false);   // that day's sunset
    else if (sunUp(from, lat, lon)) start = nextSun(from, lat, lon, false);
    end = start && nextSun(start, lat, lon, true);
    if (!start || !end) { sky.line = defaultLine(); sky.start = sky.end = null; sky.what = "the sun doesn't set and rise here on that day, so there's no night to play"; return sky; }
    at = t => fillHeight(t, lat, lon);
  } else if (mode === "week") {
    end = new Date(start.getTime() + 7 * DAY);
    at = t => fillHeight(t, lat, lon);
  } else if (mode === "month") {
    end = new Date(start.getTime() + 29.53 * DAY);
    at = t => 0.05 + 0.9 * lit(t);
  } else {
    end = new Date(start.getTime() + DAY);
    at = t => skyHeight(t, lat, lon);
  }
  const span = end - start;
  if (mode !== "month" && sky.view === "stoic") sky.line = Array(DRAW_POINTS).fill(0.5);
  else if (mode !== "month" && sky.view === "even") sky.line = evenLine(start.getTime(), end.getTime(), DRAW_POINTS, lat, lon, Math.max(EVEN_TAU, span / 20)).map(clamp01);
  else sky.line = Array.from({ length: DRAW_POINTS }, (_, i) => clamp01(at(new Date(start.getTime() + span * i / (DRAW_POINTS - 1)))));
  sky.start = start; sky.end = end; sky.ok = true;
  sky.what = mode === "live" ? "the sky now, in real time (6 hours back, 6 ahead): the sun by day, the moon by night"
    : mode === "tonight" ? `tonight's moon, ${md(start)} ${hm(start)} to sunrise ${hm(end)}`
    : mode === "week" ? `seven days of moon, from ${md(start)} ${hm(start)}: each rise and set, the phase changing`
    : mode === "month" ? `a lunar month from ${md(start)}: new moon dark, full moon bright`
    : `24 hours from ${md(start)} ${hm(start)}: the sun by day, the moon by night`;
  return sky;
}

// The journey's values at f (0..1), the same shape rules as Draw
export const skyVals = (f) => drawnVals(sky.line, f);

// The real time a moment of the journey stands for
export const skyTimeAt = (f) => skyLive() ? new Date() : sky.start ? new Date(sky.start.getTime() + (sky.end - sky.start) * clamp01(f)) : null;

// What the sky was doing at f, in words: "Dec 4 23:40 · moon 34° up, 87% lit (waxing gibbous)"
export function skyWordsAt(f) {
  const t = skyTimeAt(f);
  if (!t) return "";
  const p = LunaSky.moonPhase(t), out = [`${md(t)} ${hm(t)}`];
  if (wind.lat !== null) {
    const a = moonAlt(t, wind.lat, wind.lon), s = sunAlt(t, wind.lat, wind.lon);
    out.push(a > 0 ? `moon ${Math.round(a)}° up` : "moon down");
    if (sky.mode === "day" && s > 0) out.push(`sun ${Math.round(s)}° up`);
    const ps = s < 0 ? PLANETS.filter(([n]) => planetAlt(n, t, wind.lat, wind.lon) > 5).map(([n]) => n) : [];
    if (ps.length) out.push(ps.join(", "));
  }
  out.push(`${Math.round(p.illum * 100)}% lit (${p.phase_name})`);
  return out.join(" · ");
}

// ---------------------------------------------------------- live
// The sky's height right now, 0..1 (null without a place)
export const skyHeightNow = () => wind.lat === null ? null : sky.view === "stoic" ? 0.5 : sky.view === "even" ? evenNow(wind.lat, wind.lon) : skyHeight(new Date(), wind.lat, wind.lon);
// Journey values from the sky now, the same shape rules as Draw
export const skyLiveVals = () => { const h = skyHeightNow() ?? 0.3; return drawnVals([h, h], 0); };

// Where a value crosses a level between two samples, by straight-line interpolation
const cross = (t0, v0, t1, v1, level) => t0 + (t1 - t0) * (level - v0) / (v1 - v0);

// Sky events from fromMs over the next `hours`: [{ at ms, kind, label }], in time order.
// kinds: sunrise, sunset, moonrise, moonset, moonhigh, star (the moon closest to a bright
// star, within 5°), cover / uncover (the moon covering a star: an occultation)
export function skyEvents(fromMs, hours = 26) {
  const lat = wind.lat, lon = wind.lon, out = [];
  if (lat === null) return out;
  const STEP = 120000, n = Math.ceil(hours * HOUR / STEP);
  let prev = null;
  for (let i = 0; i <= n; i++) {
    const ms = fromMs + i * STEP, t = new Date(ms);
    const cur = { ms, sun: sunAlt(t, lat, lon) + 0.833, moon: moonAlt(t, lat, lon) - 0.125, stars: {} };
    for (const s of LunaSky.OCCULTABLE) { const r = LunaSky.moonStar(t, s, lat, lon); cur.stars[s] = r; }
    if (prev) {
      if (prev.sun < 0 && cur.sun >= 0) out.push({ at: cross(prev.ms, prev.sun, ms, cur.sun, 0), kind: "sunrise", label: "sunrise" });
      if (prev.sun >= 0 && cur.sun < 0) out.push({ at: cross(prev.ms, prev.sun, ms, cur.sun, 0), kind: "sunset", label: "sunset" });
      if (prev.moon < 0 && cur.moon >= 0) out.push({ at: cross(prev.ms, prev.moon, ms, cur.moon, 0), kind: "moonrise", label: "moonrise" });
      if (prev.moon >= 0 && cur.moon < 0) out.push({ at: cross(prev.ms, prev.moon, ms, cur.moon, 0), kind: "moonset", label: "moonset" });
      if (prev.rising && cur.moon < prev.moon && prev.moon > 0) out.push({ at: prev.ms, kind: "moonhigh", label: `the moon at its highest (${Math.round(prev.moon)}°)` });
      for (const s of LunaSky.OCCULTABLE) {
        const a = prev.stars[s], b = cur.stars[s];
        if (a.sep < a.radius !== b.sep < b.radius && (a.moonAlt > 0 || b.moonAlt > 0))
          out.push({ at: cross(prev.ms, a.sep - a.radius, ms, b.sep - b.radius, 0), kind: b.sep < b.radius ? "cover" : "uncover", label: b.sep < b.radius ? `the moon covers ${s}` : `${s} comes out from behind the moon` });
        if (prev.closing?.[s] && b.sep > a.sep && a.sep < 5 && a.moonAlt > 0)
          out.push({ at: prev.ms, kind: "star", label: `the moon closest to ${s} (${a.sep.toFixed(1)}°)` });
      }
    }
    cur.rising = prev ? cur.moon > prev.moon : false;
    cur.closing = {};
    if (prev) for (const s of LunaSky.OCCULTABLE) cur.closing[s] = cur.stars[s].sep < prev.stars[s].sep;
    prev = cur;
  }
  return out.sort((a, b) => a.at - b.at);
}

// The space stations: elements from CelesTrak (no location sent), cached a day in this browser.
// "More satellites" (Ronnie 2026-12-05) adds a few more you can see or hear: Hubble, the ham radio
// repeater SO-50, and the two Russian weather satellites an RTL-SDR can pick up (Meteor-M2 3 and 4).
// Names checked against CelesTrak's catalogue numbers 2026-12-05.
const STATIONS = [["ISS", 25544, "the ISS"], ["Tiangong", 48274, "Tiangong, China's space station"]];
export const MORE_SATS = [["Hubble", 20580, "the Hubble telescope"], ["SO-50", 27607, "SO-50, a ham radio satellite"],
  ["Meteor-M2 3", 57166, "Meteor M2 3, a weather satellite"], ["Meteor-M2 4", 59051, "Meteor M2 4, a weather satellite"]];
async function stationElements() {
  const out = [];
  for (const [name, id, say] of [...STATIONS, ...MORE_SATS]) {
    const key = `chloe-tle-${id}`;
    let txt = "";
    try {
      const c = JSON.parse(localStorage.getItem(key) || "null");
      if (c && Date.now() - c.at < DAY) txt = c.txt;
      else {
        txt = await (await fetch(`https://celestrak.org/NORAD/elements/gp.php?CATNR=${id}&FORMAT=tle`)).text();
        if (txt.includes("\n1 ")) localStorage.setItem(key, JSON.stringify({ at: Date.now(), txt })); else txt = c?.txt ?? "";
      }
    } catch { try { txt = JSON.parse(localStorage.getItem(key) || "null")?.txt ?? ""; } catch { txt = ""; } }
    const l = txt.split("\n").map(x => x.trim()).filter(Boolean);
    if (l.length >= 3) { try { out.push({ name, id, say, more: !STATIONS.some(x => x[1] === id), rec: SAT.twoline2satrec(l[1], l[2]) }); } catch { /* bad elements */ } }
  }
  return out;
}
let stations = null;
// A station's elevation and azimuth (degrees) from the place at ms, or null
const look = (st, ms) => {
  const t = new Date(ms), pv = SAT.propagate(st.rec, t);
  if (!pv.position) return null;
  const obs = { latitude: wind.lat * Math.PI / 180, longitude: wind.lon * Math.PI / 180, height: 0.1 };
  const la = SAT.ecfToLookAngles(obs, SAT.eciToEcf(pv.position, SAT.gstime(t)));
  return { el: la.elevation * 180 / Math.PI, az: la.azimuth * 180 / Math.PI, km: la.rangeSat, lit: sunlit(pv.position, t) };
};
// Is a satellite in sunlight? (the sun's direction to about a degree; the Earth's shadow as a cylinder)
function sunlit(r, t) {
  const n = t.getTime() / 86400000 + 2440587.5 - 2451545, D = Math.PI / 180;
  const g = (357.528 + 0.9856003 * n) * D, lam = (280.460 + 0.9856474 * n) * D + (1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D, eps = (23.439 - 4e-7 * n) * D;
  const u = [Math.cos(lam), Math.cos(eps) * Math.sin(lam), Math.sin(eps) * Math.sin(lam)];
  const d = r.x * u[0] + r.y * u[1] + r.z * u[2];
  return d > 0 || Math.hypot(r.x - d * u[0], r.y - d * u[1], r.z - d * u[2]) > 6371;
}
// The ones in play: the stations, and the others when "more satellites" is on
const inPlay = () => !stations ? [] : stations.filter(st => !st.more || sky.moreSats);
// Passes over the next `hours` that climb at least 10°: [{ name, rise, peak, set, maxEl }] (ms)
export async function stationPasses(fromMs, hours = 26) {
  if (wind.lat === null) return [];
  if (!stations) stations = await stationElements();
  sky.satErr = stations.length ? "" : "couldn't get the space stations' orbits";
  const out = [];
  for (const st of inPlay()) {
    let pass = null;
    for (let ms = fromMs - 15 * 60000; ms < fromMs + hours * HOUR; ms += 20000) {
      const l = look(st, ms);
      if (!l) continue;
      if (l.el > 0 && !pass) pass = { name: st.name, more: st.more, rise: ms, peak: ms, maxEl: l.el };
      else if (l.el > 0 && pass && l.el > pass.maxEl) Object.assign(pass, { peak: ms, maxEl: l.el });
      else if (l.el <= 0 && pass) { pass.set = ms; if (pass.maxEl >= 10 && pass.set > fromMs) out.push(pass); pass = null; }
    }
  }
  return out.sort((a, b) => a.rise - b.rise);
}
// The stations above the horizon now: [{ name, el, az }]
// (more: one of the "more satellites"; visible: sunlit, 10°+ up, and the sky dark enough to see it)
export const stationsUp = (ms = Date.now()) => wind.lat === null || !stations ? [] : inPlay().map(st => {
  const l = look(st, ms);
  return l && { name: st.name, id: st.id, say: st.say, more: st.more, ...l, visible: l.lit && l.el >= 10 && sunAlt(new Date(ms), wind.lat, wind.lon) < -6 };
}).filter(x => x && x.el > 0);

// The stations up now with how fast each is coming (-) or going (+), km/s, for the radio beep's Doppler
export const stationsRadio = (ms = Date.now()) => stationsUp(ms).map(u => {
  const st = stations.find(s => s.name === u.name), b = look(st, ms + 1000);
  return { ...u, rr: b ? b.km - u.km : 0 };
});

// The moon's echo: a radio signal sent to the moon comes back in about 2.5 s (2.4 at its
// nearest, 2.7 at its farthest). delay = the real round trip now; level 0..1 by how high it is
// (0 when it's down). Without a place, the moon's distance from the Earth's centre.
export function moonEcho(ms = Date.now()) {
  const t = new Date(ms);
  if (wind.lat === null) return { delay: 2 * LunaSky.moonGeo(t).dist / 299792.458, level: 0 };
  const q = LunaSky.moonTopo(t, wind.lat, wind.lon), alt = LunaSky.altaz(q.ra, q.dec, t, wind.lat, wind.lon).alt;
  return { delay: 2 * q.dist / 299792.458, level: alt > 0 ? 0.35 + 0.65 * clamp01(alt / 45) : 0, alt, km: q.dist };
}

// Work out the events (and passes) again if they're over an hour old or the place changed
let builtFor = "";
export async function refreshSkyEvents(force = false) {
  const key = `${wind.lat},${wind.lon}`;
  if (!force && key === builtFor && Date.now() - sky.eventsBuilt < HOUR) return false;
  builtFor = key; sky.eventsBuilt = Date.now();
  const from = Date.now() - LIVE_HALF;
  sky.events = skyEvents(from, 6 + 26);
  try {
    const ps = await stationPasses(from, 6 + 26);
    sky.passes = ps;
    for (const p of ps.filter(p => !p.more)) {   // the gong and tubes are the stations'; the "more satellites" only beep
      sky.events.push({ at: p.rise, kind: "station", label: `${p.name} passes over (${Math.round(p.maxEl)}° up)`, pass: p });
      sky.events.push({ at: p.peak, kind: "stationhigh", label: `${p.name} overhead, ${Math.round(p.maxEl)}° up`, pass: p });
    }
    sky.events.sort((a, b) => a.at - b.at);
  } catch { sky.satErr = "couldn't work out the space stations"; }
  return true;
}
// The next event after now, for the page
export const nextSkyEvent = (ms = Date.now()) => sky.events.find(e => e.at > ms) ?? null;
export const skyTime = (ms) => { const t = new Date(ms), today = new Date().toDateString() === t.toDateString(); return today ? hm(t) : `${md(t)} ${hm(t)}`; };

const keep = (k, on) => { try { localStorage.setItem(k, on ? "1" : "0"); } catch { /* private mode */ } };
export const setSkyView = (v) => { if (!VIEW_KEYS.includes(v)) return; sky.view = v; evenCache.at = 0; try { localStorage.setItem("chloe-sky-view", v); } catch { /* private mode */ } };
export const setSunCounts = (on) => { sky.sunCounts = !!on; keep("chloe-sky-sun", on); };
export const setBeeps = (on) => { sky.beeps = !!on; keep("chloe-sky-beeps", on); };
export const setEcho = (on) => { sky.echo = !!on; keep("chloe-sky-echo", on); };
export const setMoreSats = (on) => { sky.moreSats = !!on; keep("chloe-sky-moresats", on); refreshSkyEvents(true); };
export const setSpheres = (on) => { sky.spheres = !!on; keep("chloe-sky-spheres", on); };
// Sky sounds only: the music fades out and the sky's own sounds stay (birds, planes, beeps, spheres, events)
export const setSkyOnly = (on) => { sky.only = !!on; keep("chloe-sky-only", on); };
// The sky now, for "what's up now?": the moon's height and phase, the sun's height, the planets up
export function skyNowFacts() {
  if (wind.lat === null) return null;
  const t = new Date(), p = LunaSky.moonPhase(t);
  return { moonAlt: moonAlt(t, wind.lat, wind.lon), lit: p.illum, phase: p.phase_name, sunAlt: sunAlt(t, wind.lat, wind.lon),
    planets: PLANETS.map(([n]) => [n, planetAlt(n, t, wind.lat, wind.lon)]).filter(([, a]) => a > 5) };
}
// A planet's altitude now from the place (degrees), or null without one (the spheres' loudness)
export const planetAltNow = (name, ms = Date.now()) => wind.lat === null ? null : planetAlt(name, new Date(ms), wind.lat, wind.lon);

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
  sky.sounds = localStorage.getItem("chloe-sky-sounds") !== "0";
  // empty sky = bright; before 2026-12-05 this was "moon high = dark" (chloe-sky-moondark)
  // Before 2026-12-05 this was a switch: empty sky = bright (chloe-sky-empty), before that moon high = dark
  const v = localStorage.getItem("chloe-sky-view");
  sky.view = VIEW_KEYS.includes(v) ? v : (localStorage.getItem("chloe-sky-empty") ?? localStorage.getItem("chloe-sky-moondark")) === "1" ? "empty" : "full";
  sky.sunCounts = localStorage.getItem("chloe-sky-sun") === "1";
  sky.beeps = localStorage.getItem("chloe-sky-beeps") !== "0";
  sky.echo = localStorage.getItem("chloe-sky-echo") !== "0";
  sky.spheres = localStorage.getItem("chloe-sky-spheres") === "1";
  sky.moreSats = localStorage.getItem("chloe-sky-moresats") === "1" || q.get("ms") === "1";   // ms=1 in a link: more satellites
  sky.only = localStorage.getItem("chloe-sky-only") === "1" || q.get("so") === "1";   // so=1 in a link: sky sounds only
  setSkyFrom(q.get("sf"));
} catch {}
buildSky();
