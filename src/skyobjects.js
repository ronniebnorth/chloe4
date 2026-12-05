// Sky objects you can hear (Ronnie 2026-12-05): aircraft near you, from public flight data.
// The radio sounds of the space stations and the moon's echo work from sky.js; this file
// holds the aircraft, kept apart so sky.js can count them without a loop of imports.
//
// Where the planes come from: every plane with ADS-B broadcasts where it is about twice a
// second on 1090 MHz, and volunteer networks (adsb.fi, adsb.lol) collect those broadcasts
// and share them free. A web page can't ask them directly (no CORS), so a small relay on
// rnorth.com (chloe4/relay/planes.php) asks for it. Off unless the listener turns it on.
// Privacy: the page sends only a 0.5° square (about 55 km), never the place itself; the
// relay keeps nothing but an 8-second cache per square. A listener with their own
// receiver (readsb / dump1090) can point Chloe at it instead: localStorage
// "chloe-planes-url" (the same JSON, read with no square sent anywhere else).
//
// The sound each plane makes, worked out from its real position, height, speed and track:
//   - from where it is in the sky (left/right), louder the nearer, duller the farther
//     (air soaks up the high end);
//   - late: sound takes about 3 s per km, so you hear a plane from where it was when the
//     sound left it, behind where it is now;
//   - Doppler: higher coming toward you, lower going away, by the real amount.
// The place is the Wind journey's, rounded to 0.1° (about 10 km), so a plane heard
// "overhead" can be a few km off.

import { wind } from "./wind.js";

export const PLANES_URL = "https://rnorth.com/chloe/planes.php";
const SOUND = 343;            // m/s
export const HEAR_KM = 40;    // planes beyond this are too far to hear
const FT = 0.3048, KT = 0.514444;

export const planes = { on: false, list: [], at: 0, err: "", busy: false, src: "", demoAt: 0 };
if (typeof window !== "undefined") window.__chloePlanes = planes;   // console / tests
try { planes.on = localStorage.getItem("chloe-sky-planes") === "1"; } catch { /* private mode */ }
export const setPlanesOn = (on) => { planes.on = !!on; if (!on) { planes.list = []; planes.err = ""; } try { localStorage.setItem("chloe-sky-planes", on ? "1" : "0"); } catch { /* private mode */ } };

const ownUrl = () => { try { return localStorage.getItem("chloe-planes-url") || ""; } catch { return ""; } };

// Fetch the planes near the place, at most every 10 s
export async function refreshPlanes(force = false) {
  if (!planes.on || wind.lat === null || planes.busy) return false;
  if (!force && Date.now() - planes.at < 10000) return false;
  planes.busy = true; planes.at = Date.now();
  const own = ownUrl();
  const url = own || `${PLANES_URL}?lat=${Math.round(wind.lat * 2) / 2}&lon=${Math.round(wind.lon * 2) / 2}`;
  try {
    const r = await fetch(url, { cache: "no-store" });
    const j = await r.json();
    const raw = j.ac ?? j.aircraft;
    if (!r.ok || !Array.isArray(raw)) throw new Error(j.error || `status ${r.status}`);
    // The relay's trimmed form, or a receiver's / adsb.fi's own (readsb JSON); now in s or ms
    const now = j.now ? (j.now > 1e11 ? j.now : j.now * 1000) : Date.now();
    planes.list = raw.map(a => {
      const alt = a.alt ?? a.alt_geom ?? a.alt_baro;
      if (a.lat == null || a.lon == null || typeof alt !== "number") return null;   // no position, or on the ground
      return { hex: a.hex, flight: (a.flight || "").trim(), type: a.t || "", reg: a.r || "", lat: a.lat, lon: a.lon,
        alt: alt * FT, gs: (a.gs || 0) * KT, track: a.track || 0, t0: now - 1000 * (a.age ?? a.seen_pos ?? 0) };
    }).filter(Boolean);
    planes.src = own ? "your receiver" : j.src || "the flight networks";
    planes.err = "";
    return true;
  } catch {
    planes.err = own ? "couldn't reach your receiver" : "couldn't get the planes just now";
    return false;
  } finally { planes.busy = false; }
}

// A plane's position at ms (metres east, north and up from the place), carried on along its
// track at its speed from the last report (a minute at most, then it's dropped)
const posAt = (p, ms) => {
  const dt = (ms - p.t0) / 1000, d = p.gs * dt, tr = p.track * Math.PI / 180;
  const lat0 = wind.lat ?? p.lat, lon0 = wind.lon ?? p.lon;
  const e = (p.lon - lon0) * 111320 * Math.cos(lat0 * Math.PI / 180) + d * Math.sin(tr);
  const n = (p.lat - lat0) * 110540 + d * Math.cos(tr);
  return { e, n, u: p.alt, r: Math.hypot(e, n, p.alt) };
};

// The demo pass for the "hear" button: 3 km up, 140 m/s, straight over from west to east, overhead
// 15 s in (heard overhead about 9 s after that: the sound's 3 km trip down)
export const DEMO_S = 45;
const demoPlane = (ms) => {
  const t = (ms - planes.demoAt) / 1000;
  if (t < 0 || t > DEMO_S) return null;
  return { hex: "demo", flight: "demo", lat: wind.lat ?? 0, lon: wind.lon ?? 0, alt: 3000, gs: 140, track: 90, t0: planes.demoAt + 15000, demo: true };
};

const live = (ms, real = true) => {
  const ps = planes.on && real ? planes.list.filter(p => ms - p.t0 < 60000) : [];
  const d = wind.lat !== null || planes.demoAt ? demoPlane(ms) : null;
  return d ? [...ps, d] : ps;
};

// What each nearby plane sounds like at ms: the closest `max`, within HEAR_KM.
// [{ hex, flight, km (where it is now), heardKm, az, el, dop, near (0..1, loudness), lp (Hz) }]
// real = false: only the demo (the journey isn't playing)
export function planesHeard(ms = Date.now(), max = 4, real = true) {
  if (wind.lat === null && !planes.demoAt) return [];
  const out = [];
  for (const p of live(ms, real)) {
    const now = posAt(p, ms);
    if (now.r > HEAR_KM * 1000 * 1.2) continue;
    // When did the sound we hear now leave it? Solve t = ms - r(t)/c (three rounds is plenty)
    let te = ms - now.r / SOUND * 1000;
    for (let k = 0; k < 3; k++) te = ms - posAt(p, te).r / SOUND * 1000;
    const a = posAt(p, te), b = posAt(p, te + 1000);
    if (a.r > HEAR_KM * 1000) continue;
    const away = b.r - a.r;                                       // m/s, + going away
    const dop = Math.min(1.8, Math.max(0.55, SOUND / (SOUND + away)));
    const ground = Math.hypot(a.e, a.n);
    out.push({ hex: p.hex, flight: p.flight || p.reg || p.hex, type: p.type, reg: p.reg, demo: !!p.demo, km: now.r / 1000, heardKm: a.r / 1000,
      altM: p.alt, az: Math.atan2(a.e, a.n) * 180 / Math.PI, el: Math.atan2(a.u, ground) * 180 / Math.PI, dop,
      near: Math.min(1, 1500 / a.r), lp: 250 + 7000 * Math.exp(-a.r / 4000) });
  }
  return out.sort((x, y) => x.heardKm - y.heardKm).slice(0, max);
}

// How much the planes fill the sky at t (for empty sky = dark / bright): only near now, since
// nobody knows where planes will be; each small next to the moon, a low one on approach most
export function planesPresence(t) {
  const ms = t.getTime();
  if (Math.abs(ms - Date.now()) > 120000 || wind.lat === null) return [];
  return live(ms).filter(p => !p.demo).map(p => 0.3 * Math.min(1, 4000 / posAt(p, ms).r));
}
