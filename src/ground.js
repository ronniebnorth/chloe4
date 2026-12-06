// The ground (Ronnie 2026-12-05): real ground motion from the nearest Raspberry Shake, as a drone.
//
// Raspberry Shakes are citizen seismometers (a geophone on a Raspberry Pi) in thousands of homes and
// schools. Their network shares what they record through the standard seismology web services
// (FDSN, data.raspberryshake.org), open to web pages. The public archive runs about 30 to 60 minutes
// behind real time, so Chloe plays the ground as it was that long ago, at its real pace, and says so.
//
// What a Shake hears: anything that moves the ground at 1 to 50 Hz or so. Traffic and footsteps,
// the day-and-night rhythm of people, wind working on the building, trains, storms' ocean waves
// (the microseism) where the site is quiet, and local or big distant quakes.
//
// How it sounds: the ground's motion (100 samples a second, far below hearing) is ring-modulated onto
// a low tone on the key's root: carrier × ground, so the ground's own rhythm and roughness play in the
// sidebands around the root, in time, without speeding it up. A quiet night is quiet, a busy day busy:
// it's levelled once per station, not continuously. "The ground's last hour" plays it sped up 360×.
//
// Privacy: off unless turned on. Then the page asks Raspberry Shake for stations in a 1° square around
// the 0.5°-rounded place (never the place), and data from the nearest one that has some.
//
// The data comes as miniSEED: 512-byte records, Steim2-compressed differences. steim2() below decodes
// them and checks each record against its own last sample (the reverse integration constant).

import { wind } from "./wind.js";
import { logEvent, NSEW, compass8 } from "./skylog.js";

const FDSN = "https://data.raspberryshake.org/fdsnws";
export const GROUND_KM = 80;
export const ground = { on: false, station: null, stations: [], chunks: [], lastEnd: 0, delay: 0, at: 0, err: "", busy: false, scale: 0, hour: null };
if (typeof window !== "undefined") window.__chloeGround = ground;   // console / tests
try {
  ground.on = localStorage.getItem("chloe-sky-ground") === "1" || new URLSearchParams(window.location.search).get("gr") === "1";
} catch { /* private mode */ }
export const setGroundOn = (on) => { ground.on = !!on; if (!on) { ground.chunks = []; ground.station = null; ground.lastEnd = 0; ground.err = ""; } try { localStorage.setItem("chloe-sky-ground", on ? "1" : "0"); } catch { /* private mode */ } };

const iso = (ms) => new Date(ms).toISOString().slice(0, 19);
const R = Math.PI / 180;
const where = (la, lo) => {
  const e = (lo - wind.lon) * 111.32 * Math.cos(wind.lat * R), n = (la - wind.lat) * 110.54;
  return { km: Math.hypot(e, n), az: (Math.atan2(e, n) / R + 360) % 360 };
};

// ---------------------------------------------------------- miniSEED (v2) with Steim1/Steim2
const sgn = (v, bits) => (v & (1 << (bits - 1))) ? v - 2 ** bits : v;
function steim(dv, off, len, n, two) {
  const d = [];
  let x0 = 0, xn = 0;
  for (let f = 0; f * 64 < len && d.length < n; f++) {
    const fo = off + f * 64, ctrl = dv.getUint32(fo);
    for (let w = 1; w < 16; w++) {
      const c = (ctrl >>> (30 - 2 * w)) & 3, word = dv.getUint32(fo + 4 * w);
      if (f === 0 && w === 1) { x0 = dv.getInt32(fo + 4); continue; }
      if (f === 0 && w === 2) { xn = dv.getInt32(fo + 8); continue; }
      if (c === 1) for (let b = 0; b < 4; b++) d.push(sgn((word >>> (24 - 8 * b)) & 0xff, 8));
      else if (!two && c === 2) { d.push(sgn(word >>> 16, 16)); d.push(sgn(word & 0xffff, 16)); }
      else if (!two && c === 3) d.push(dv.getInt32(fo + 4 * w));
      else if (two && c === 2) {
        const dn = word >>> 30;
        if (dn === 1) d.push(sgn(word & 0x3fffffff, 30));
        else if (dn === 2) { d.push(sgn((word >>> 15) & 0x7fff, 15)); d.push(sgn(word & 0x7fff, 15)); }
        else if (dn === 3) for (let b = 0; b < 3; b++) d.push(sgn((word >>> (20 - 10 * b)) & 0x3ff, 10));
      } else if (two && c === 3) {
        const dn = word >>> 30;
        if (dn === 0) for (let b = 0; b < 5; b++) d.push(sgn((word >>> (24 - 6 * b)) & 0x3f, 6));
        else if (dn === 1) for (let b = 0; b < 6; b++) d.push(sgn((word >>> (25 - 5 * b)) & 0x1f, 5));
        else if (dn === 2) for (let b = 0; b < 7; b++) d.push(sgn((word >>> (24 - 4 * b)) & 0xf, 4));
      }
    }
  }
  const out = new Float32Array(n);
  let x = x0;
  out[0] = x;
  for (let i = 1; i < n; i++) { x += d[i]; out[i] = x; }
  return { out, ok: x === xn };
}
// Records → [{ t (ms), rate, samples }]; bad or unknown records are skipped
export function parseMseed(buf) {
  const dv = new DataView(buf), recs = [];
  let bad = 0;
  for (let off = 0; off + 64 <= buf.byteLength;) {
    const b1000 = dv.getUint16(off + 46);
    let reclen = 512, enc = 11;
    if (b1000 && dv.getUint16(off + b1000) === 1000) { enc = dv.getUint8(off + b1000 + 4); reclen = 2 ** dv.getUint8(off + b1000 + 6); }
    const yr = dv.getUint16(off + 20), doy = dv.getUint16(off + 22), hh = dv.getUint8(off + 24), mm = dv.getUint8(off + 25), ss = dv.getUint8(off + 26), frac = dv.getUint16(off + 28);
    const n = dv.getUint16(off + 30), fac = dv.getInt16(off + 32), mult = dv.getInt16(off + 34), dbeg = dv.getUint16(off + 44);
    const rate = fac > 0 ? (mult > 0 ? fac * mult : -fac / mult) : (mult > 0 ? -mult / fac : 1 / (fac * mult));
    const t = Date.UTC(yr, 0, 1, hh, mm, ss) + (doy - 1) * 86400000 + frac / 10;
    if (n && (enc === 10 || enc === 11)) {
      const r = steim(dv, off + dbeg, reclen - dbeg, n, enc === 11);
      if (r.ok) recs.push({ t, rate, samples: r.out }); else bad++;
    } else if (n && enc === 3) {
      const s = new Float32Array(n); for (let i = 0; i < n; i++) s[i] = dv.getInt32(off + dbeg + 4 * i); recs.push({ t, rate, samples: s });
    }
    off += reclen;
  }
  return { recs, bad };
}

// ---------------------------------------------------------- stations and data
async function stationsNear() {
  const la = Math.round(wind.lat * 2) / 2, lo = Math.round(wind.lon * 2) / 2;
  const txt = await (await fetch(`${FDSN}/station/1/query?net=AM&minlat=${la - 0.5}&maxlat=${la + 0.5}&minlon=${lo - 0.5}&maxlon=${lo + 0.5}&level=channel&format=text&endafter=${iso(Date.now())}`)).text();
  const seen = new Map();
  for (const line of txt.split("\n")) {
    const f = line.split("|");
    if (f.length < 15 || f[0] !== "AM" || !/^[EHS]HZ$/.test(f[3])) continue;
    const s = { sta: f[1], loc: f[2], cha: f[3], rate: +f[14], ...where(+f[4], +f[5]) };
    const old = seen.get(s.sta);
    if (s.km <= GROUND_KM && (!old || s.cha === "EHZ")) seen.set(s.sta, s);
  }
  return [...seen.values()].sort((a, b) => a.km - b.km);
}
const fetchData = async (s, t0, t1) => {
  const r = await fetch(`${FDSN}/dataselect/1/query?net=AM&sta=${s.sta}&loc=${s.loc}&cha=${s.cha}&starttime=${iso(t0)}&endtime=${iso(t1)}`);
  if (!r.ok) return [];   // 204 = no data then; other errors from one station count as none, so the search goes on
  return parseMseed(await r.arrayBuffer()).recs;
};
// One 0.5 Hz highpass (the geophone's offset and drift out) and the station's level, set once
function addChunk(recs) {
  for (const r of recs) {
    if (r.t + r.samples.length / r.rate * 1000 <= ground.lastEnd) continue;
    const s = r.samples, out = new Float32Array(s.length), a = Math.exp(-2 * Math.PI * 0.5 / r.rate);
    let px = ground.hpx ?? s[0], py = ground.hpy ?? 0;
    for (let i = 0; i < s.length; i++) { py = a * (py + s[i] - px); px = s[i]; out[i] = py; }
    ground.hpx = px; ground.hpy = py;
    if (!ground.scale) { let sum = 0; for (const v of out) sum += v * v; ground.scale = 0.35 / Math.max(1e-9, Math.sqrt(sum / out.length)); }
    ground.chunks.push({ t: r.t, rate: r.rate, samples: out });
    ground.lastEnd = Math.max(ground.lastEnd, r.t + s.length / r.rate * 1000);
  }
  // Drop what has already played (its time plus the delay is over two minutes past)
  const gone = Date.now() - ground.delay - 120000;
  while (ground.delay && ground.chunks.length && ground.chunks[0].t + ground.chunks[0].samples.length / ground.chunks[0].rate * 1000 < gone) ground.chunks.shift();
}

// Find a station with data (walking back from now in 5-minute steps, up to 2 hours), then keep
// asking for what's new every minute
export async function refreshGround(force = false) {
  if (!ground.on || wind.lat === null || ground.busy) return false;
  if (!force && Date.now() - ground.at < 60000) return false;
  ground.busy = true; ground.at = Date.now();
  try {
    if (!ground.station) {
      ground.stations = await stationsNear();
      // Nearest first; for each, ask about the last 2 hours in 10-minute windows all at once (an empty
      // window answers quickly) and keep the newest window that has data
      for (const s of ground.stations.slice(0, 5)) {
        const now = Date.now(), wins = Array.from({ length: 12 }, (_, k) => [now - (k + 1) * 600000, now - k * 600000]);
        const got = await Promise.all(wins.map(([a, b]) => fetchData(s, a, b).catch(() => [])));
        const recs = got.find(r => r.length);
        if (!recs) continue;
        ground.station = s; ground.scale = 0; ground.chunks = []; ground.lastEnd = 0; ground.delay = 0; ground.hpx = ground.hpy = undefined;
        addChunk(recs);
        ground.delay = Date.now() - ground.lastEnd + 180000;   // play it this far behind: its lag, plus 3 minutes' cushion (the archive fills in batches)
        const mins = Math.round(ground.delay / 60000), km = s.km < 10 ? s.km.toFixed(1) : Math.round(s.km);
        logEvent({ kind: "ground", km: s.km, az: s.az, label: `ground: Raspberry Shake ${s.sta}, ${km} km ${NSEW(s.az)}, its motion as a low drone, ${mins} min behind`,
          say: `The ground drone: a Raspberry Shake ${km} kilometres ${compass8(s.az)}, ${mins} minutes behind` });
        break;
      }
      if (!ground.station) { ground.err = ground.stations.length ? "the Raspberry Shakes near you have no recent data" : `no Raspberry Shakes within ${GROUND_KM} km`; return true; }
    } else {
      addChunk(await fetchData(ground.station, ground.lastEnd, Date.now()));
    }
    ground.err = "";
    return true;
  } catch (e) {
    ground.lastError = String(e?.message || e);
    // While there's still ground to play, a missed update is retried next minute without fuss
    if (!ground.station || ground.lastEnd + ground.delay < Date.now()) ground.err = "couldn't reach Raspberry Shake just now";
    return false;
  } finally { ground.busy = false; }
}

// The last hour, for "the ground's last hour": samples joined, gaps left silent
export async function groundLastHour() {
  if (!ground.station) return null;
  const end = ground.lastEnd, recs = await fetchData(ground.station, end - 3600000, end);
  if (!recs.length) return null;
  const rate = recs[0].rate, t0 = recs[0].t, n = Math.ceil((end - t0) / 1000 * rate), out = new Float32Array(n);
  for (const r of recs) { const i0 = Math.round((r.t - t0) / 1000 * rate); out.set(r.samples.subarray(0, Math.max(0, Math.min(r.samples.length, n - i0))), Math.max(0, i0)); }
  let mean = 0; for (const v of out) mean += v; mean /= n;
  let peak = 1e-9; for (let i = 0; i < n; i++) { out[i] -= mean; peak = Math.max(peak, Math.abs(out[i])); }
  for (let i = 0; i < n; i++) out[i] /= peak;
  return { rate, samples: out, t0, end };
}
