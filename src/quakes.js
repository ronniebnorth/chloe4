// Quakes (Ronnie 2026-12-05): every recorded earthquake, heard when its waves really reach you.
//
// The data: the USGS feed of earthquakes M2.5 and up over the past day
// (earthquake.usgs.gov/earthquakes/feed, updated every minute, open to web pages). It's one list for
// the whole world, so nothing about where you are is sent anywhere: distances are worked out here.
//
// The timing: a quake's waves cross the Earth at real speeds, so each one rings three times:
//   P  (the first, compressional wave): a dry knock
//   S  (the shear wave, slower and stronger): a deeper thud
//   surface waves (slowest, ~3.8 km/s along the surface): a long low rumble
// P and S times are the USGS table "P and S-P versus distance" for a 33 km deep quake (iasp91,
// Kennett and Engdahl 1991), read 2026-12-05 at usgs.gov/programs/earthquake-hazards/earthquake-travel-times,
// interpolated between its rows. Past 105° you're in the core's shadow: no direct P or S reaches you,
// only a faint P bent around the core (diffracted, ~4.4 s per degree further), so that knock is quiet
// and there's no S. Depth shifts the times by up to a minute or so; ignored.
//
// How strongly it reaches you: magnitude against distance, s = (M − 1.1 log10(km + 20) − 0.5) / 4,
// so a small quake counts only nearby and a big one from anywhere. Below 0.05 it isn't rung.
// M6.5 and up also ring the Earth bell when its surface waves arrive: the whole planet rings at its
// own notes (its normal modes), as big quakes really make it do (see docs/IDEA_EARTH_BELL.md).

import { wind } from "./wind.js";

const FEED = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson";
// USGS iasp91 table rows: degrees, P seconds, S−P seconds
const TT = [[0, 0, 0], [1, 17.7, 13.5], [2, 31.4, 24.4], [5, 72.7, 57.4], [10, 141.3, 111.9], [15, 209.5, 165.8], [20, 269.7, 223.8],
  [30, 365.5, 296.6], [40, 451.4, 364.0], [50, 530.9, 429.1], [60, 603.2, 490.9], [70, 668.3, 548.7], [80, 726.0, 602.1],
  [90, 776.1, 650.7], [100, 821.5, 692.0], [105, 843.7, 711.4]];
const SURFACE_KMS = 3.8;
export const EARTH_BELL_M = 6.5;

export const quakes = { on: false, list: [], events: [], at: 0, err: "", busy: false, rang: [] };
if (typeof window !== "undefined") window.__chloeQuakes = quakes;   // console / tests
try {
  quakes.on = localStorage.getItem("chloe-sky-quakes") === "1" || new URLSearchParams(window.location.search).get("qk") === "1";
} catch { /* private mode */ }
export const setQuakesOn = (on) => { quakes.on = !!on; try { localStorage.setItem("chloe-sky-quakes", on ? "1" : "0"); } catch { /* private mode */ } };

// Travel times (s) at a distance in degrees: { p, s (null in the shadow), r (surface), shadow }
export function travel(deg) {
  const r = deg * 111.19 / SURFACE_KMS;
  if (deg > 105) return { p: 843.7 + (deg - 105) * 4.4, s: null, r, shadow: true };
  let i = 1;
  while (TT[i][0] < deg) i++;
  const [d0, p0, sp0] = TT[i - 1], [d1, p1, sp1] = TT[i], f = (deg - d0) / (d1 - d0);
  const p = p0 + (p1 - p0) * f, sp = sp0 + (sp1 - sp0) * f;
  return { p, s: p + sp, r: Math.max(r, p + sp), shadow: false };
}

// Great-circle distance in degrees, and the bearing from the place (degrees from north)
const R = Math.PI / 180;
const arc = (la1, lo1, la2, lo2) => {
  const a = Math.sin((la2 - la1) * R / 2) ** 2 + Math.cos(la1 * R) * Math.cos(la2 * R) * Math.sin((lo2 - lo1) * R / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(a))) / R;
};
const bearing = (la1, lo1, la2, lo2) => {
  const y = Math.sin((lo2 - lo1) * R) * Math.cos(la2 * R), x = Math.cos(la1 * R) * Math.sin(la2 * R) - Math.sin(la1 * R) * Math.cos(la2 * R) * Math.cos((lo2 - lo1) * R);
  return (Math.atan2(y, x) / R + 360) % 360;
};
export const reach = (mag, km) => (mag - 1.1 * Math.log10(km + 20) - 0.5) / 4;

// The feed, every minute; each quake that reaches you becomes its arrivals
export async function refreshQuakes(force = false) {
  if (!quakes.on || wind.lat === null || quakes.busy) return false;
  if (!force && Date.now() - quakes.at < 60000) return false;
  quakes.busy = true; quakes.at = Date.now();
  try {
    const j = await (await fetch(FEED, { cache: "no-store" })).json();
    const list = [], events = [];
    for (const f of j.features || []) {
      const p = f.properties, [lon, lat, depth] = f.geometry?.coordinates || [];
      if (p?.mag == null || lat == null || p.type !== "earthquake") continue;
      const deg = arc(wind.lat, wind.lon, lat, lon), km = deg * 111.19, s = reach(p.mag, km);
      if (s < 0.05) continue;
      const tt = travel(deg), q = { id: f.id, mag: p.mag, place: p.place || "somewhere", t: p.time, deg, km, depth, az: bearing(wind.lat, wind.lon, lat, lon), str: Math.min(1, s), ...tt };   // str = how strongly it reaches you; s = the S wave's time
      list.push(q);
      events.push({ at: q.t + q.p * 1000, kind: "qp", q });
      if (q.s != null && !tt.shadow) events.push({ at: q.t + tt.s * 1000, kind: "qs", q });
      if (deg > 2) events.push({ at: q.t + tt.r * 1000, kind: "qr", q });
      if (q.mag >= EARTH_BELL_M) events.push({ at: q.t + tt.r * 1000 + 1500, kind: "earthbell", q });
    }
    quakes.list = list.sort((a, b) => b.t - a.t);
    quakes.events = events.sort((a, b) => a.at - b.at);
    quakes.err = "";
    return true;
  } catch {
    quakes.err = "couldn't reach the USGS feed just now";
    return false;
  } finally { quakes.busy = false; }
}
