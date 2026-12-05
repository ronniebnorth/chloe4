// Birds (Ronnie 2026-12-05): real birds near you, heard as they're heard, from BirdWeather.
//
// BirdWeather (app.birdweather.com) collects what thousands of listening stations hear: BirdWeather
// PUCs and BirdNET-Pi / BirdNET-Go boxes, each running the BirdNET model (Cornell Lab and TU
// Chemnitz) on its microphone around the clock. Its public GraphQL API allows web pages (CORS *), and
// each detection links to the station's real recording (a FLAC "soundscape" with the 3 seconds the
// bird was in), also open to web pages. So Chloe plays the real bird, not a synthesized one.
//
// Privacy: off unless the listener turns it on. Then the page asks BirdWeather directly for a 1°
// square (about 110 km) around the 0.5°-rounded place, never the place itself, and keeps only
// stations within NEAR_KM of the place. A listener can follow one station (theirs, or a neighbour's
// they know), chosen from the list; that choice stays in this browser.
//
// What's played: detections with BirdNET confidence 0.7 or more (it does mishear), heard in the
// last 15 minutes, each once: the clip's own 3 seconds, a little highpassed (wind and traffic
// rumble), levelled, panned toward the station, quieter the farther it is.

import { wind } from "./wind.js";

const API = "https://app.birdweather.com/graphql";
export const NEAR_KM = 30;
const MAX_AGE = 15 * 60000;
export const birds = { on: false, vol: 1, station: "", stations: [], heard: [], queue: [], err: "", at: 0, stAt: 0, busy: false, played: new Set() };
if (typeof window !== "undefined") window.__chloeBirds = birds;   // console / tests
try {
  birds.on = localStorage.getItem("chloe-sky-birds") === "1";
  birds.station = localStorage.getItem("chloe-sky-birdstation") || "";
  const v = parseFloat(localStorage.getItem("chloe-sky-birdvol"));
  if (v >= 0 && v <= 3) birds.vol = v;
  // A link can turn birds on (bd=1) and follow one station (bs=<BirdWeather station id>)
  const q = new URLSearchParams(window.location.search);
  if (q.get("bd") === "1") birds.on = true;
  if (/^\d+$/.test(q.get("bs") || "")) { birds.on = true; birds.station = q.get("bs"); }
} catch { /* private mode */ }
export const setBirdsOn = (on) => { birds.on = !!on; if (!on) { birds.queue = []; birds.err = ""; } try { localStorage.setItem("chloe-sky-birds", on ? "1" : "0"); } catch { /* private mode */ } };
// Bird volume, 0 (silent) to 3 (three times the default), kept in this browser
export const setBirdVol = (v) => { birds.vol = Math.min(3, Math.max(0, v)); try { localStorage.setItem("chloe-sky-birdvol", String(birds.vol)); } catch { /* private mode */ } };
export const setBirdStation = (id) => { birds.station = id || ""; birds.at = 0; try { localStorage.setItem("chloe-sky-birdstation", birds.station); } catch { /* private mode */ } };

const ask = async (query) => {
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }) });
  const j = await r.json();
  if (!r.ok || j.errors) throw new Error(j.errors?.[0]?.message || `status ${r.status}`);
  return j.data;
};
// The 1° square around the rounded place, as GraphQL arguments
const box = () => {
  const la = Math.round(wind.lat * 2) / 2, lo = Math.round(wind.lon * 2) / 2;
  return `ne: {lat: ${la + 0.5}, lon: ${lo + 0.5}}, sw: {lat: ${la - 0.5}, lon: ${lo - 0.5}}`;
};
// Distance (km) and bearing (degrees from north) from the place
const where = (c) => {
  const e = (c.lon - wind.lon) * 111.32 * Math.cos(wind.lat * Math.PI / 180), n = (c.lat - wind.lat) * 110.54;
  return { km: Math.hypot(e, n), az: (Math.atan2(e, n) * 180 / Math.PI + 360) % 360 };
};
export const compass = (az) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(az / 45) % 8];

// Stations near the place (hourly), and new detections (every 30 s)
export async function refreshBirds(force = false) {
  if (!birds.on || wind.lat === null || birds.busy) return false;
  if (!force && Date.now() - birds.at < 30000) return false;
  birds.busy = true; birds.at = Date.now();
  try {
    if (force || Date.now() - birds.stAt > 3600000 || !birds.stations.length) {
      const d = await ask(`{ stations(first: 100, ${box()}) { nodes { id name type latestDetectionAt coords { lat lon } } } }`);
      birds.stations = d.stations.nodes.filter(s => s.coords).map(s => ({ id: s.id, name: s.name, type: s.type, last: Date.parse(s.latestDetectionAt || 0), ...where(s.coords) }))
        .filter(s => s.km <= NEAR_KM && Date.now() - s.last < 7 * 86400000).sort((a, b) => a.km - b.km);
      birds.stAt = Date.now();
    }
    const ids = birds.station ? [birds.station] : birds.stations.map(s => s.id);
    if (!ids.length) { birds.heard = []; birds.err = ""; return true; }
    const d = await ask(`{ detections(first: 40, stationIds: [${ids.map(i => JSON.stringify(i)).join(",")}], confidenceGte: 0.7, validSoundscape: true) { nodes { id timestamp confidence species { commonName } soundscape { url startTime endTime } station { id coords { lat lon } } } } }`);
    const now = Date.now();
    birds.heard = d.detections.nodes.filter(x => x.soundscape?.url && x.station?.coords).map(x => ({
      id: x.id, at: Date.parse(x.timestamp), conf: x.confidence, name: x.species?.commonName || "a bird", station: x.station.id,
      url: x.soundscape.url, t0: x.soundscape.startTime, t1: x.soundscape.endTime, ...where(x.station.coords),
    })).filter(x => now - x.at < 6 * 3600000);
    // Newly heard ones, oldest first, go in the queue to play (at most 6 waiting)
    for (const x of [...birds.heard].reverse()) if (!birds.played.has(x.id) && now - x.at < MAX_AGE) { birds.played.add(x.id); birds.queue.push(x); }
    if (birds.queue.length > 6) birds.queue.splice(0, birds.queue.length - 6);
    birds.err = "";
    return true;
  } catch {
    birds.err = "couldn't reach BirdWeather just now";
    return false;
  } finally { birds.busy = false; }
}

// How much the birds fill the sky at t (for the sky's views): only near now; each recent call small
export function birdsPresence(t) {
  const ms = t.getTime();
  if (!birds.on || Math.abs(ms - Date.now()) > 120000) return [];
  return birds.heard.filter(x => ms - x.at < 10 * 60000 && x.at <= ms).slice(0, 12).map(x => 0.06 * Math.min(1, 3 / (x.km + 1)));
}

// The clips, decoded once (a soundscape holds several detections), the last 8 kept
const clips = new Map();
export async function birdClip(ac, url) {
  const key = url;
  if (clips.has(key) && clips.get(key).ac === ac) return clips.get(key).buf;
  const buf = await ac.decodeAudioData(await (await fetch(url)).arrayBuffer());
  clips.set(key, { ac, buf });
  if (clips.size > 8) clips.delete(clips.keys().next().value);
  return buf;
}
