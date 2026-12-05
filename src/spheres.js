// The spheres (Ronnie 2026-12-05): Kepler's harmony of the world (Harmonices Mundi, 1619), live.
//
// Kepler took how fast each planet sweeps around the Sun, seen from the Sun, and found that its
// fastest (nearest the Sun) against its slowest (farthest) made a musical interval: Saturn about
// a major third (4:5), Jupiter a minor third (5:6), Mars a fifth (2:3), Earth a semitone (15:16,
// his "mi-fa"), Venus a small diesis (24:25), Mercury an octave and a minor third (5:12). So each
// planet's note isn't fixed: it climbs and falls through its own interval once an orbit.
//
// Here each planet's pitch is proportional to its real angular speed now, worked out from its
// orbit (Schlyter's elements, the same as Luna's sky math, lunasky.js): the true anomaly v from
// Kepler's equation, then speed = n (1 + e cos v)² / (1 − e²)^1.5. The ratios between planets are
// real too, folded into octaves (Kepler folded them as well): Saturn's average speed is the root,
// and each planet sits a whole number of octaves from its true place so the six voices stack
// Saturn lowest to Mercury highest. The octaves are Chloe's choice; everything else is the sky.
// Pluto and the outer giants: Kepler didn't know Uranus or Neptune, and they're left out.

// name, e, mean anomaly at day 0 (deg), its rate n (deg/day), octaves above the fold
const ORBITS = [
  ["Saturn", 0.055546, 316.967, 0.0334442282, 0],
  ["Jupiter", 0.048498, 19.895, 0.0830853001, 0],
  ["Mars", 0.093405, 18.6021, 0.5240207766, 0],
  ["Earth", 0.016709, 356.0470, 0.9856002585, 1],   // the Sun's mean anomaly in Schlyter's elements: the same orbit, seen from the other end
  ["Venus", 0.006773, 48.0052, 1.6021302244, 2],
  ["Mercury", 0.205635, 168.6562, 4.0923344368, 2],
];
const D2R = Math.PI / 180;
const nS = ORBITS[0][3];
// Schlyter's day number: days from 1999-12-31 0h UT
const dnum = (ms) => ms / 86400000 + 2440587.5 - 2451543.5;

function trueAnomaly(Mdeg, e) {
  const M = ((Mdeg % 360) + 360) % 360 * D2R;
  let E = M + e * Math.sin(M) * (1 + e * Math.cos(M));
  for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  return 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
}

// Each planet now: { name, ratio (its pitch over the root), pos (0 = slowest, farthest from the
// Sun; 1 = fastest, nearest), interval (its fastest over its slowest) }
export function spheres(ms = Date.now()) {
  const d = dnum(ms);
  return ORBITS.map(([name, e, M0, n, oct]) => {
    const v = trueAnomaly(M0 + n * d, e), k = (1 - e * e) ** 1.5;
    const w = n * (1 + e * Math.cos(v)) ** 2 / k, lo = n * (1 - e) ** 2 / k, hi = n * (1 + e) ** 2 / k;
    const fold = 2 ** Math.floor(Math.log2(n / nS));
    return { name, ratio: w / nS / fold * 2 ** oct, pos: (w - lo) / (hi - lo), interval: hi / lo };
  });
}
