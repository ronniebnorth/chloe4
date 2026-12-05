// Vendored from berm.live/luna/sky.js on 2026-12-04 (Luna's sky math), changed only to be an
// ES module. Keep the two in step: a fix there should be copied here.
/* Luna sky math: moon, sun, planets, bright stars, occultations, sidereal time.
   Ported from nerve/tools/moon.py, sky.py and stars.py (same formulas, same
   self-tests). Runs in the browser and in Node (for testing).

   Accuracy: moon phase times within minutes (Meeus ch. 49); precise moon
   position within ~0.02 deg (Meeus ch. 47 main terms), topocentric; sun and
   planets well under a degree (Schlyter's elements, no perturbations). */
const LunaSky = (function () {
  "use strict";
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const SYNODIC = 29.530588853;
  const J2000_MS = Date.UTC(2000, 0, 1, 12);
  const NAMES = ["new moon", "waxing crescent", "first quarter", "waxing gibbous",
    "full moon", "waning gibbous", "last quarter", "waning crescent"];
  const SIGNS = ["Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo", "Libra",
    "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces"];
  const ELEMENTS = ["fire", "earth", "air", "water"];
  const sin = x => Math.sin(x * D2R), cos = x => Math.cos(x * D2R);
  const mod = (x, m) => ((x % m) + m) % m;

  const jd = t => (t.getTime() - J2000_MS) / 86400000 + 2451545.0;
  const fromJd = j => new Date(J2000_MS + (j - 2451545.0) * 86400000);

  // ---------------------------------------------------------- moon phase (Meeus 49)
  function truePhase(k) {
    const T = k / 1236.85;
    const jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T * T;
    const M = mod(2.5534 + 29.10535670 * k, 360), Mp = mod(201.5643 + 385.81693528 * k, 360);
    const F = mod(160.7108 + 390.67050284 * k, 360);
    const full = Math.abs(k - Math.floor(k) - 0.5) < 1e-6;
    const c = full
      ? [-0.40614, 0.17302, 0.01614, 0.01043, 0.00734, -0.00515]
      : [-0.40720, 0.17241, 0.01608, 0.01039, 0.00739, -0.00514];
    const corr = c[0] * sin(Mp) + c[1] * sin(M) + c[2] * sin(2 * Mp) + c[3] * sin(2 * F)
      + c[4] * sin(Mp - M) + c[5] * sin(Mp + M);
    return fromJd(jde + corr);
  }
  const NEW_2000 = Date.UTC(2000, 0, 6, 18, 14);

  function moonPhase(t) {
    const k0 = Math.floor((t.getTime() - NEW_2000) / 86400000 / SYNODIC);
    let k = k0 + 1, nw;
    for (const kk of [k0 + 1, k0, k0 - 1]) { nw = truePhase(kk); k = kk; if (nw <= t) break; }
    const nxt = truePhase(k + 1);
    const age = (t - nw) / 86400000, len = (nxt - nw) / 86400000, frac = age / len;
    const fulls = [truePhase(k - 0.5), truePhase(k + 0.5), truePhase(k + 1.5)];
    const near = fulls.reduce((a, b) => Math.abs(t - a) < Math.abs(t - b) ? a : b);
    return {
      age_days: +age.toFixed(2), illum: +((1 - Math.cos(2 * Math.PI * frac)) / 2).toFixed(3),
      phase_name: NAMES[Math.floor(frac * 8 + 0.5) % 8],
      days_to_full: +((t - near) / 86400000).toFixed(2), phase_frac: +frac.toFixed(4),
    };
  }
  function nextPhases(t, n) {   // upcoming new/full moons
    const k0 = Math.floor((t.getTime() - NEW_2000) / 86400000 / SYNODIC);
    const out = [];
    for (let k = k0; out.length < n; k += 0.5) {
      const when = truePhase(k);
      if (when > t) out.push({ kind: (k % 1 === 0) ? "new" : "full", when });
    }
    return out;
  }

  // ---------------------------------------------------------- precise moon (Meeus 47)
  const LR = [[0,0,1,0,6288774,-20905355],[2,0,-1,0,1274027,-3699111],[2,0,0,0,658314,-2955968],
    [0,0,2,0,213618,-569925],[0,1,0,0,-185116,48888],[0,0,0,2,-114332,-3149],[2,0,-2,0,58793,246158],
    [2,-1,-1,0,57066,-152138],[2,0,1,0,53322,-170733],[2,-1,0,0,45758,-204586],[0,1,-1,0,-40923,-129620],
    [1,0,0,0,-34720,108743],[0,1,1,0,-30383,104755],[2,0,0,-2,15327,10321],[0,0,1,2,-12528,0],
    [0,0,1,-2,10980,79661],[4,0,-1,0,10675,-34782],[0,0,3,0,10034,-23210],[4,0,-2,0,8548,-21636],
    [2,1,-1,0,-7888,24208],[2,1,0,0,-6766,30824],[1,0,-1,0,-5163,-8379],[1,1,0,0,4987,-16675],
    [2,-1,1,0,4036,-12831],[2,0,2,0,3994,-10445],[4,0,0,0,3861,-11650],[2,0,-3,0,3665,14403],
    [0,1,-2,0,-2689,-7003],[2,0,-1,2,-2602,0],[2,-1,-2,0,2390,10056],[1,0,1,0,-2348,6322],
    [2,-2,0,0,2236,-9884],[0,1,2,0,-2120,5751],[0,2,0,0,-2069,0],[2,-2,-1,0,2048,-4950]];
  const BT = [[0,0,0,1,5128122],[0,0,1,1,280602],[0,0,1,-1,277693],[2,0,0,-1,173237],[2,0,-1,1,55413],
    [2,0,-1,-1,46271],[2,0,0,1,32573],[0,0,2,1,17198],[2,0,1,-1,9266],[0,0,2,-1,8822],[2,-1,0,-1,8216],
    [2,0,-2,-1,4324],[2,0,1,1,4200],[2,1,0,-1,-3359],[2,-1,-1,1,2463],[2,-1,0,1,2211],[2,-1,-1,-1,2065],
    [0,1,-1,-1,-1870],[4,0,-1,-1,1828],[0,1,0,1,-1794],[0,0,0,3,-1749],[0,1,-1,1,-1565],[1,0,0,1,-1491],
    [0,1,1,1,-1475],[0,1,1,-1,-1410],[0,1,0,-1,-1344],[1,0,0,-1,-1335],[0,0,3,1,1107],[4,0,0,-1,1021],
    [4,0,-1,1,833]];

  function moonGeo(t) {
    const T = (jd(t) - 2451545) / 36525;
    const Lp = 218.3164477 + 481267.88123421 * T - 0.0015786 * T * T + T ** 3 / 538841 - T ** 4 / 65194000;
    const D = 297.8501921 + 445267.1114034 * T - 0.0018819 * T * T + T ** 3 / 545868 - T ** 4 / 113065000;
    const M = 357.5291092 + 35999.0502909 * T - 0.0001536 * T * T + T ** 3 / 24490000;
    const Mp = 134.9633964 + 477198.8675055 * T + 0.0087414 * T * T + T ** 3 / 69699 - T ** 4 / 14712000;
    const F = 93.2720950 + 483202.0175233 * T - 0.0036539 * T * T - T ** 3 / 3526000 + T ** 4 / 863310000;
    const E = 1 - 0.002516 * T - 0.0000074 * T * T;
    const A1 = 119.75 + 131.849 * T, A2 = 53.09 + 479264.290 * T, A3 = 313.45 + 481266.484 * T;
    let sl = 0, sr = 0, sb = 0;
    for (const [d, m, mp, f, cl, cr] of LR) {
      const a = d * D + m * M + mp * Mp + f * F, e = E ** Math.abs(m);
      sl += cl * e * sin(a); sr += cr * e * cos(a);
    }
    for (const [d, m, mp, f, cb] of BT) sb += cb * E ** Math.abs(m) * sin(d * D + m * M + mp * Mp + f * F);
    sl += 3958 * sin(A1) + 1962 * sin(Lp - F) + 318 * sin(A2);
    sb += -2235 * sin(Lp) + 382 * sin(A3) + 175 * sin(A1 - F) + 175 * sin(A1 + F) + 127 * sin(Lp - Mp) - 115 * sin(Lp + Mp);
    return { lon: mod(Lp + sl / 1e6, 360), lat: sb / 1e6, dist: 385000.56 + sr / 1000 };
  }

  const obliq = T => 23.4392911 - 0.0130042 * T;
  function eclToEq(lam, bet, T) {
    const e = obliq(T);
    const ra = Math.atan2(sin(lam) * cos(e) - Math.tan(bet * D2R) * sin(e), cos(lam));
    const dec = Math.asin(sin(bet) * cos(e) + cos(bet) * sin(e) * sin(lam));
    return { ra: mod(ra * R2D, 360), dec: dec * R2D };
  }
  const lst = (t, lon) => mod(280.46061837 + 360.98564736629 * (jd(t) - 2451545) + lon, 360);

  function altaz(ra, dec, t, lat, lon) {
    const H = lst(t, lon) - ra;
    const alt = Math.asin(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(H));
    const az = Math.atan2(-sin(H) * cos(dec), cos(lat) * sin(dec) - sin(lat) * cos(dec) * cos(H));
    return { alt: alt * R2D, az: mod(az * R2D, 360) };
  }

  function moonTopo(t, lat, lon) {
    const T = (jd(t) - 2451545) / 36525;
    const g = moonGeo(t), q = eclToEq(g.lon, g.lat, T);
    const m = [g.dist * cos(q.dec) * cos(q.ra), g.dist * cos(q.dec) * sin(q.ra), g.dist * sin(q.dec)];
    const a = 6378.137, f = 1 / 298.257223563, e2 = f * (2 - f);
    const N = a / Math.sqrt(1 - e2 * sin(lat) ** 2), th = lst(t, lon), h = 0.1;
    const o = [(N + h) * cos(lat) * cos(th), (N + h) * cos(lat) * sin(th), (N * (1 - e2) + h) * sin(lat)];
    const v = [m[0] - o[0], m[1] - o[1], m[2] - o[2]], d = Math.hypot(...v);
    return { ra: mod(Math.atan2(v[1], v[0]) * R2D, 360), dec: Math.asin(v[2] / d) * R2D, dist: d };
  }

  // ---------------------------------------------------------- sun & planets (Schlyter)
  const dnum = t => jd(t) - 2451543.5;
  function kepler(M, e) {
    let E = M + e * Math.sin(M) * (1 + e * Math.cos(M));
    for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    return E;
  }
  function sunEcl(t) {
    const d = dnum(t), w = (282.9404 + 4.70935e-5 * d) * D2R, e = 0.016709 - 1.151e-9 * d;
    const M = mod(356.0470 + 0.9856002585 * d, 360) * D2R, E = kepler(M, e);
    const xv = Math.cos(E) - e, yv = Math.sqrt(1 - e * e) * Math.sin(E);
    return { lon: mod((Math.atan2(yv, xv) + w) * R2D, 360), r: Math.hypot(xv, yv) };
  }
  function sunAltaz(t, lat, lon) {
    const d = dnum(t), lam = sunEcl(t).lon, e = 23.4393 - 3.563e-7 * d;
    const ra = mod(Math.atan2(cos(e) * sin(lam), cos(lam)) * R2D, 360);
    const dec = Math.asin(sin(e) * sin(lam)) * R2D;
    return altaz(ra, dec, t, lat, lon);
  }
  function sunTimes(t, lat, lon, tzOffsetMin) {   // local day around t; tzOffsetMin = minutes east of UTC
    const local = new Date(t.getTime() + tzOffsetMin * 60000);
    const start = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - tzOffsetMin * 60000);
    let rise = null, set = null, prev = sunAltaz(start, lat, lon).alt + 0.833;
    for (let i = 1; i <= 720; i++) {
      const tt = new Date(start.getTime() + i * 120000), a = sunAltaz(tt, lat, lon).alt + 0.833;
      if (prev < 0 && a >= 0 && !rise) rise = tt;
      if (prev >= 0 && a < 0) set = tt;
      prev = a;
    }
    return { rise, set, dayLengthH: rise && set ? (set - rise) / 3600000 : null };
  }
  const ELEMS = {
    Mercury: [[48.3313, 3.24587e-5], [7.0047, 5e-8], [29.1241, 1.01444e-5], [0.387098, 0], [0.205635, 5.59e-10], [168.6562, 4.0923344368]],
    Venus: [[76.6799, 2.4659e-5], [3.3946, 2.75e-8], [54.891, 1.38374e-5], [0.72333, 0], [0.006773, -1.302e-9], [48.0052, 1.6021302244]],
    Mars: [[49.5574, 2.11081e-5], [1.8497, -1.78e-8], [286.5016, 2.92961e-5], [1.523688, 0], [0.093405, 2.516e-9], [18.6021, 0.5240207766]],
    Jupiter: [[100.4542, 2.76854e-5], [1.303, -1.557e-7], [273.8777, 1.64505e-5], [5.20256, 0], [0.048498, 4.469e-9], [19.895, 0.0830853001]],
    Saturn: [[113.6634, 2.3898e-5], [2.4886, -1.081e-7], [339.3939, 2.97661e-5], [9.55475, 0], [0.055546, -9.499e-9], [316.967, 0.0334442282]],
    Uranus: [[74.0005, 1.3978e-5], [0.7733, 1.9e-8], [96.6612, 3.0565e-5], [19.18171, -1.55e-8], [0.047318, 7.45e-9], [142.5905, 0.011725806]],
    Neptune: [[131.7806, 3.0173e-5], [1.77, -2.55e-7], [272.8461, -6.027e-6], [30.05826, 3.313e-8], [0.008606, 2.15e-9], [260.2471, 0.005995147]],
  };
  function planetLon(name, t) {
    const d = dnum(t);
    const [N, i, w, a, e, M] = ELEMS[name].map(([v, r]) => v + r * d);
    const E = kepler(mod(M, 360) * D2R, e);
    const xv = a * (Math.cos(E) - e), yv = a * Math.sqrt(1 - e * e) * Math.sin(E);
    const v = Math.atan2(yv, xv), r = Math.hypot(xv, yv), vw = v + w * D2R;
    const xh = r * (Math.cos(N * D2R) * Math.cos(vw) - Math.sin(N * D2R) * Math.sin(vw) * Math.cos(i * D2R));
    const yh = r * (Math.sin(N * D2R) * Math.cos(vw) + Math.cos(N * D2R) * Math.sin(vw) * Math.cos(i * D2R));
    const s = sunEcl(t);
    return mod(Math.atan2(yh + s.r * sin(s.lon), xh + s.r * cos(s.lon)) * R2D, 360);
  }
  function retrograde(name, t) {
    const a = planetLon(name, new Date(t - 43200000)), b = planetLon(name, new Date(t.getTime() + 43200000));
    return mod(b - a + 540, 360) - 180 < 0;
  }
  function moonLonLow(t) {
    const T = (jd(t) - 2451545) / 36525;
    return mod(218.32 + 481267.881 * T + 6.29 * sin(135.0 + 477198.87 * T) - 1.27 * sin(259.3 - 413335.36 * T)
      + 0.66 * sin(235.7 + 890534.22 * T) + 0.21 * sin(269.9 + 954397.74 * T)
      - 0.19 * sin(357.5 + 35999.05 * T) - 0.11 * sin(186.5 + 966404.03 * T), 360);
  }
  const sign = lon => SIGNS[Math.floor(mod(lon, 360) / 30)];

  // ---------------------------------------------------------- stars
  const STARS = {
    Sirius: [101.287, -16.716], Canopus: [95.988, -52.696], Arcturus: [213.915, 19.182], Vega: [279.234, 38.784],
    Capella: [79.172, 45.998], Rigel: [78.634, -8.202], Procyon: [114.825, 5.225], Betelgeuse: [88.793, 7.407],
    Altair: [297.696, 8.868], Aldebaran: [68.98, 16.509], Antares: [247.352, -26.432], Spica: [201.298, -11.161],
    Pollux: [116.329, 28.026], Fomalhaut: [344.413, -29.622], Deneb: [310.358, 45.28], Regulus: [152.093, 11.967],
    Polaris: [37.955, 89.264], Castor: [113.65, 31.888], Achernar: [24.429, -57.237], Bellatrix: [81.283, 6.35],
  };
  const OCCULTABLE = ["Aldebaran", "Antares", "Regulus", "Spica"];
  function precess(ra, dec, t) {
    const T = (jd(t) - 2451545) / 36525;
    const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T ** 3) / 3600;
    const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T ** 3) / 3600;
    const th = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T ** 3) / 3600;
    const A = cos(dec) * sin(ra + zeta);
    const B = cos(th) * cos(dec) * cos(ra + zeta) - sin(th) * sin(dec);
    const C = sin(th) * cos(dec) * cos(ra + zeta) + cos(th) * sin(dec);
    return { ra: mod(Math.atan2(A, B) * R2D + z, 360), dec: Math.asin(C) * R2D };
  }
  function sep(ra1, d1, ra2, d2) {
    const c = sin(d1) * sin(d2) + cos(d1) * cos(d2) * cos(ra1 - ra2);
    return Math.acos(Math.max(-1, Math.min(1, c))) * R2D;
  }
  function moonStar(t, star, lat, lon) {
    const m = moonTopo(t, lat, lon), s = precess(...STARS[star], t);
    return { sep: sep(m.ra, m.dec, s.ra, s.dec), radius: Math.asin(1737.4 / m.dist) * R2D,
      moonAlt: altaz(m.ra, m.dec, t, lat, lon).alt };
  }
  function occultations(t, days, lat, lon) {
    const found = [];
    for (const s of OCCULTABLE) {
      let tt = t.getTime(); const end = tt + days * 86400000;
      while (tt < end) {
        let r = moonStar(new Date(tt), s, lat, lon);
        if (r.sep > 3) { tt += Math.max(1, (r.sep - 2) / 0.6) * 3600000; continue; }
        let inside = false, tin = null; const stop = tt + 12 * 3600000;
        while (tt < stop) {
          r = moonStar(new Date(tt), s, lat, lon);
          if (r.sep < r.radius && !inside) { inside = true; tin = tt; }
          else if (r.sep >= r.radius && inside) {
            const rin = moonStar(new Date(tin), s, lat, lon);
            if (rin.moonAlt > 0 || r.moonAlt > 0) found.push({ star: s, start: new Date(tin), end: new Date(tt), moonAlt: rin.moonAlt });
            inside = false;
          }
          tt += 60000;
        }
        tt += 20 * 86400000;
      }
    }
    return found.sort((a, b) => a.start - b.start);
  }

  // ---------------------------------------------------------- the stamp
  function stamp(t, lat, lon, tzOffsetMin) {
    const out = { time_utc: t.toISOString() };
    Object.assign(out, moonPhase(t));
    const ml = moonLonLow(t), sl = sunEcl(t).lon;
    out.sun_sign = sign(sl); out.moon_sign = sign(ml); out.moon_element = ELEMENTS[Math.floor(ml / 30) % 4];
    out.mercury_retrograde = retrograde("Mercury", t);
    if (lat == null) return out;
    const T = (jd(t) - 2451545) / 36525;
    const m = moonTopo(t, lat, lon);
    out.moon_alt = +altaz(m.ra, m.dec, t, lat, lon).alt.toFixed(1);
    out.sun_alt = +sunAltaz(t, lat, lon).alt.toFixed(1);
    const st = sunTimes(t, lat, lon, tzOffsetMin);
    out.day_length_h = st.dayLengthH ? +st.dayLengthH.toFixed(2) : null;
    out.hours_since_sunset = st.set ? +((t - st.set) / 3600000).toFixed(2) : null;
    out.lst_deg = +lst(t, lon).toFixed(2);
    out.planets_up = Object.keys(ELEMS).filter(p => {
      const q = eclToEq(planetLon(p, t), 0, T); return altaz(q.ra, q.dec, t, lat, lon).alt > 0;
    }).join(";");
    out.stars_up = Object.keys(STARS).filter(s => { const q = precess(...STARS[s], t); return altaz(q.ra, q.dec, t, lat, lon).alt > 0; }).join(";");
    const q = precess(...STARS.Sirius, t); out.sirius_alt = +altaz(q.ra, q.dec, t, lat, lon).alt.toFixed(1);
    out.occulting = "";
    for (const s of OCCULTABLE) {
      const r = moonStar(t, s, lat, lon);
      if (s === "Aldebaran") out.moon_aldebaran_deg = +r.sep.toFixed(2);
      if (s === "Antares") out.moon_antares_deg = +r.sep.toFixed(2);
      if (r.sep < r.radius && r.moonAlt > 0) out.occulting = s;
    }
    return out;
  }

  const api = { jd, moonPhase, nextPhases, moonGeo, moonTopo, sunEcl, sunAltaz, sunTimes, planetLon, retrograde,
    sign, precess, altaz, moonStar, occultations, stamp, STARS, OCCULTABLE, SIGNS, lst, eclToEq };
  return api;
})();
export default LunaSky;
