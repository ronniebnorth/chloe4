import { up12, bright, toSemis, bitCt, sharedNotes, ragaByKey } from "./scale24.js";

export const BRIGHTNESS_CONFIG = {
  neutralPattern:       up12(1709),   // Dorian — reference; neutral target in normalized space is 0.5
  smoothingWindow:      3,      // polls to average
  transitionThreshold:  0.05,   // min normalized shift to trigger change (5% of 0–1 range)
  alphaNeutralWeight:   0.5,    // how strongly alpha-dominant pulls toward 0.5 neutral
  thetaDarkWeight:      0.3,    // how strongly theta/alpha ratio pushes darker
  betaBrightWeight:     0.3,    // how strongly beta/alpha ratio pushes brighter
  hemisphericWeight:    0.4,    // how strongly left/right asymmetry steers brightness (0 = off)
  randomTolerance:      0.1,    // ± range for brightness-constrained randomizer
  noteCountPreference:  true,   // prefer same cardinality as tiebreaker
  commonTonePreference: true,   // prefer scales sharing pitches with current
};

// Raw brightness: sum of active semitone positions. Correct for within-group sorting and display.
// Patterns are 24-step (quarter tones); positions are in semitones, halves allowed.
export function brightnessScore(pattern) {
  return bright(pattern);
}

// Precomputed min/max raw brightness per cardinality N (theoretical bounds, root always at 0).
// min: scale using positions 0,1,2,...,N-1  (chromatic cluster)
// max: scale using position 0 + top N-1 positions (12-N+1 ... 11)
// Verified against the full catalogue — no scale falls outside these bounds.
const cardinalityBounds = {};
for (let N = 1; N <= 12; N++) {
  cardinalityBounds[N] = {
    min: (N - 1) * N / 2,
    max: ((12 - N + 1) + 11) * (N - 1) / 2,
  };
}

// Normalized brightness: 0.0 (darkest possible for this note count) → 1.0 (brightest possible).
// Dorian (N=7) normalizes to exactly 0.5, making it the natural cross-cardinality neutral point.
export function normalizedBrightness(pattern) {
  const bits = toSemis(pattern);
  const N = bits.length;
  if (N <= 1) return 0.5;
  const raw = bits.reduce((sum, b) => sum + b, 0);
  const { min, max } = cardinalityBounds[N];
  if (max === min) return 0.5;
  return Math.max(0, Math.min(1, (raw - min) / (max - min)));   // quarter tones can sit past a 12-note bound
}

// Returns a normalized target brightness (0.0–1.0) from EEG state.
// Uses alpha/theta and beta/alpha ratios — delta is excluded as it is always
// dominant at forehead sites and carries no useful cognitive state information.
// Also uses hemispheric_balance (0=left dominant/bright, 1=right dominant/dark)
// when available — this is the direct valence axis from left/right asymmetry.
// 0.0 = darkest possible, 1.0 = brightest possible, 0.5 = Dorian-neutral.
export function targetBrightness(eegState, config) {
  const { dominant_active_band } = eegState.derived;
  const { alpha_pct, theta_pct, beta_pct } = eegState.bands;

  const alpha = alpha_pct || 0.01;
  const thetaAlphaRatio = (theta_pct || 0) / alpha;
  const betaAlphaRatio  = (beta_pct  || 0) / alpha;

  // Start at neutral (Dorian territory)
  let target = 0.5;

  // Theta pushes darker (deeper meditation / drowsiness when theta exceeds alpha)
  target -= Math.min(thetaAlphaRatio - 0.5, 0.4) * config.thetaDarkWeight;

  // Beta pushes brighter (engagement / focus / energy when beta exceeds alpha)
  target += Math.min(betaAlphaRatio - 0.5, 0.4) * config.betaBrightWeight;

  // Alpha-dominant (excl. delta) pulls toward neutral
  if (dominant_active_band === 'alpha') {
    target = target * (1 - config.alphaNeutralWeight) + 0.5 * config.alphaNeutralWeight;
  }

  // Hemispheric balance — direct valence signal (left=bright, right=dark).
  // balance is 0.5=centred, <0.5=left dominant, >0.5=right dominant.
  // Invert so left (approach/positive) → brighter, right (withdrawal) → darker.
  if (eegState.hemispheric_balance !== undefined && config.hemisphericWeight > 0) {
    const valence = 1.0 - eegState.hemispheric_balance; // 1=left/bright, 0=right/dark
    const valenceShift = (valence - 0.5) * config.hemisphericWeight;
    target += valenceShift;
  }

  return Math.max(0.0, Math.min(1.0, target));
}

// Number of notes in a (24-step) pattern.
export function countBits(pattern) {
  return bitCt(pattern);
}

// The seven diatonic modes, bright → dark, for neighborhood computation.
export const DIATONIC_MODES = [
  { name: 'Lydian',     pattern: up12(2773) },
  { name: 'Ionian',     pattern: up12(2741) },
  { name: 'Mixolydian', pattern: up12(1717) },
  { name: 'Dorian',     pattern: up12(1709) },
  { name: 'Aeolian',    pattern: up12(1453) },
  { name: 'Phrygian',   pattern: up12(1451) },
  { name: 'Locrian',    pattern: up12(1387) },
];

// Returns which diatonic modes share the most pitches with the given pattern.
// relatives: mode name(s) with maximum shared pitch count.
// ambiguity: 1 = clear single parent; 3+ = scale lives between multiple modes.
export function diatonicNeighborhood(pattern) {
  const N = countBits(pattern);
  let maxShared = 0;
  let relatives = [];
  for (const mode of DIATONIC_MODES) {
    const shared = sharedNotes(pattern, mode.pattern);
    if (shared > maxShared) { maxShared = shared; relatives = [mode.name]; }
    else if (shared === maxShared) relatives.push(mode.name);
  }
  return { relatives, sharedPitches: maxShared, totalPitches: N, ambiguity: relatives.length };
}

// Pick a random scale whose normalized brightness is within ± tolerance of target.
// Prefers same note count as currentPattern (if noteCountPreference); avoids repeating current.
export function randomAtBrightness(target, tolerance, catalogue, currentPattern, config) {
  let candidates = catalogue.filter(s => Math.abs(normalizedBrightness(s.pattern) - target) <= tolerance);
  if (candidates.length === 0) return null;
  if (config.noteCountPreference && currentPattern) {
    const currentN = countBits(currentPattern);
    const sameN = candidates.filter(s => countBits(s.pattern) === currentN);
    if (sameN.length > 0) candidates = sameN;
  }
  const pool = candidates.filter(s => s.pattern !== currentPattern);
  const final = pool.length > 0 ? pool : candidates;
  return final[Math.floor(Math.random() * final.length)];
}

// Find the scale in catalogue whose normalized brightness is closest to the normalized target.
// catalogue entries: { familyId, modeIdx, name, notes, pattern }
export function findClosestScale(normalizedTarget, catalogue, currentPattern, config) {
  const currentNotes = currentPattern
    ? bitCt(currentPattern)
    : null;

  let best = null;
  let bestScore = Infinity;

  for (const entry of catalogue) {
    const nb = normalizedBrightness(entry.pattern);
    let dist = Math.abs(nb - normalizedTarget);
    // Prefer same note count (tiebreaker — allows cross-cardinality when brightness match is strong)
    if (config.noteCountPreference && currentNotes && entry.notes !== currentNotes) dist += 0.08;
    // Prefer common tones with current scale
    if (config.commonTonePreference && currentPattern) {
      const shared = sharedNotes(entry.pattern, currentPattern);
      dist -= shared * 0.01;
    }
    if (dist < bestScore) { bestScore = dist; best = entry; }
  }
  return best;
}

// Home tradition: what sounds like home depends on the music a listener grew up in.
// Each tradition has a home scale, the neutral middle of its ladder: calm (EEG), the
// middle of a drawn line, wind and video at rest settle there. Western home stays
// Dorian, the middle of the ladder (Ronnie, 2026-12-01: Ionian is what westerners are
// trained to hear as happy, Lydian is over the top). Indian home: Bilawal, the
// reference scale of Hindustani music (Bhatkhande's ten thaats), Ionian's notes in
// just intonation; Yaman (Lydian's notes) sits above it as serene, not over the top.
// Up from home is still walking forward, down still stepping away. See
// docs/IDEA_HOME_TRADITION.md.
export const TRADITIONS = {
  western: { label: "western", homeName: "Dorian", home: up12(1709) },
  indian:  { label: "indian",  homeName: "Bilawal", home: ragaByKey("bilawal").id },
  // Test homes at the two ends of the ladder (Ronnie, 2026-12-08): with home on the darkest
  // scale the music can only go up; on the brightest, only down. Link-only (?home=darkest
  // or ?home=brightest), not in the picker, and never saved as the listener's home.
  darkest:   { label: "darkest (test)",   homeName: "Locrian", home: up12(1387), test: true },
  brightest: { label: "brightest (test)", homeName: "Lydian",  home: up12(2773), test: true },
};
export const TRADITION_KEYS = Object.keys(TRADITIONS).filter(k => !TRADITIONS[k].test);
export const homeNorm = (key) => normalizedBrightness((TRADITIONS[key] || TRADITIONS.western).home);

// Move a 0-1 brightness target so its middle (0.5, Dorian) lands on home, ends kept:
// the darker half stretches 0..home, the brighter half home..1. Western: no change.
export function homeRemap(t, home) {
  if (t === null || t === undefined || home === 0.5) return t;
  return t <= 0.5 ? (t / 0.5) * home : home + ((t - 0.5) / 0.5) * (1 - home);
}

// A rough suggestion from a place (rounded lat/lon), never a decision: location is
// not musical culture. South Asia (India, Pakistan, Nepal, Bangladesh, Sri Lanka).
export function suggestTradition(lat, lon) {
  if (lat == null || lon == null) return null;
  if (lat >= 5 && lat <= 37.5 && lon >= 60.5 && lon <= 97.5) return "indian";
  return null;
}
