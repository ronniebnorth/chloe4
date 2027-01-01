import { useState, useEffect, useRef, useMemo, useCallback, Fragment } from "react";
import { Soundfont, DrumMachine } from "smplr";
import { BRIGHTNESS_CONFIG, brightnessScore, normalizedBrightness, targetBrightness, findClosestScale, countBits, randomAtBrightness, diatonicNeighborhood, TRADITIONS, TRADITION_KEYS, homeNorm, homeRemap, suggestTradition, DIATONIC_MODES } from './brightness';
import { isSuspended, isSusQuery, susChord, susCoverage, SUS_INTERVAL, nextSusStop } from "./suspended.js";
import { NOISE_TYPES, noiseBuffer } from "./noise.js";
import { defaultLine, drawnVals, paintLine, smoothLine, encodeLine, decodeLine } from "./drawn.js";
import { video, watchVideo, makeLine, startVideoRec, saveType, download, talkingAt, talkSeconds, soundPlay, soundStop, toneAt, toneWord, saveTimeline } from "./video.js";
import { tempest, tempestLive, tempestConnect, tempestDisconnect } from "./tempest.js";
import { sky, buildSky, skyVals, skyWordsAt, skyNeedsPlace, setSkyMode, setSkyFrom, SKY_MODES, skyLive, skyLiveVals, refreshSkyEvents, stationsUp, skyTime, setSkyView, SKY_VIEWS, setSunCounts, setBeeps, setEcho, setSpheres, setSkyOnly, setMoreSats, skyNowFacts, planetAltNow, stationsRadio, moonEcho } from "./sky.js";
import { spheres } from "./spheres.js";
import { skylog, logEvent, setSay, clearLog, speak, canSpeak, announceStep, logFile, planeType, flightSay, where as logWhere, whereSay, minutesSay, NSEW, compass8 } from "./skylog.js";
import { quakes, setQuakesOn, refreshQuakes, EARTH_BELL_M } from "./quakes.js";
import { ground, setGroundOn, refreshGround, groundLastHour, GROUND_KM } from "./ground.js";
import { birds, setBirdsOn, setBirdStation, setBirdVol, refreshBirds, birdClip, compass as birdDir, NEAR_KM } from "./birds.js";
import { planes, setPlanesOn, refreshPlanes, planesHeard, DEMO_S, HEAR_KM } from "./skyobjects.js";
import { wind, windVals, windHistoryAt, pushWindHistory, fetchWind, findPlace, setPlace, compass, windTimes, windPanNow, windDirWords, windChimes, WIND_REFRESH_MS } from "./wind.js";
import { waitVals, waitPhase, waitPattern, waitDroneMix, waitThirdFreq, waitJetNow, jetWhineBase, WAIT_VOICE, WAIT_DROP_MIN, WAIT_DROP_MAX } from "./wait.js";
import * as S24 from "./scale24.js";
import { renderString, renderTarafString, tarafCoupling, tarafTuning } from "./sitar.js";
import { tab, tabVals, startTab, stopTab, saveTabPrefs, tabView } from "./tabwatch.js";
import { cineBus, boom as cineBoom, braam as cineBraam, riser as cineRiser, downer as cineDowner } from "./cinematic.js";
import { HYMN_SUN, hymnNotes } from "./hymns.js";
import { WHISTLE_LINES, whistle, loadLine, speakLine } from "./whistle.js";
const HYMN = hymnNotes(HYMN_SUN), HYMN_EIGHTH = 30 / 66;   // quarter = 66: slow and stately (a choice; the source gives no tempo)
const HYMN_SECS = HYMN.total * HYMN_EIGHTH, HYMN_GAP = 8;     // and 8 s of quiet before it's sung again
const CINE_RISER = 6;   // seconds a riser climbs before its hit
const J_LAND = { t: 0 };   // when the last riser lands (AudioContext time)
import dudukWorkletUrl from "./duduk-worklet.js?worker&url";
import { WAKE_PTS, WAKE_KEY_MOVES, WAKE_TEMPO_LURCH, WAKE_BEATS, WAKE_EVENTS, wakeGapMs, pickWakeEvent, another } from "./wake.js";

/* ═══════════════════════════════════════════════════════
   SCALE ENGINE
═══════════════════════════════════════════════════════ */

// Right-rotate a 12-bit pattern by n steps
// Usage stats (GoatCounter, loaded in index.html): an event is a path on the dashboard.
// count.js skips it all on browsers opted out with ?nocount
const track = (path, title = path) => { try { window.goatcounter?.count?.({ path, title, event: true }); } catch {} };
const LISTEN_MARKS = [1, 5, 15, 30, 60];   // minutes of sound per visit

// ♥ "more of this": each like is a snapshot of what was playing. Auto's picks
// lean toward liked things: a like's pull halves every 15 minutes, and every
// like ever saved (in this browser) keeps a small share of a fixed 0.3 pull,
// so Chloe slowly learns a listener's taste without getting stuck.
const LIKE_HALF = 15 * 60000, LIKE_KEEP = 60;
const loadLikes = () => { try { return JSON.parse(localStorage.getItem("chloe-likes") || "[]"); } catch { return []; } };
const likeW = (likes, now = Date.now()) => likes.map(l => Math.pow(0.5, (now - l.t) / LIKE_HALF) + 0.3 / Math.max(5, likes.length));
// A liked value of one field, among the allowed ones, or null: the stronger the
// likes, the likelier (one fresh like ≈ 45%, several ≈ 80%)
const likedPick = (likes, field, allowed) => {
  const w = likeW(likes), votes = new Map();
  likes.forEach((l, i) => { const v = l[field]; if (v !== undefined && v !== null && (!allowed || allowed.includes(v))) votes.set(v, (votes.get(v) || 0) + w[i]); });
  const S = [...votes.values()].reduce((a, x) => a + x, 0);
  if (!S || Math.random() > 0.9 * S / (S + 1)) return null;
  let r = Math.random() * S;
  for (const [v, x] of votes) if ((r -= x) < 0) return v;
  return null;
};
// The liked average of a number field (log space for tempo) and how hard it pulls (0-0.7)
const likedMean = (likes, field, log = false) => {
  const w = likeW(likes); let S = 0, m = 0;
  likes.forEach((l, i) => { const v = l[field]; if (typeof v === "number" && v > 0) { S += w[i]; m += w[i] * (log ? Math.log(v) : v); } });
  return S ? { v: log ? Math.exp(m / S) : m / S, k: 0.7 * S / (S + 1) } : null;
};

// Scale core lives in scale24.js (24 quarter-tone steps per octave).
const { rot24, bitCt, hasTriple, bright, toSemis, toBin, up12 } = S24;
const lift = (rows) => rows.map(([p, w]) => [up12(p), w]);

const CHROMATIC = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

const KNOWN12 = {
  // ── Diatonic modes ──────────────────────────────
  2773: "Lydian",          2741: "Ionian",         1717: "Mixolydian",
  1709: "Dorian",          1453: "Aeolian",         1451: "Phrygian",
  1387: "Locrian",

  // ── Harmonic minor & modes ───────────────────────
  2477: "Harm. Minor",
  1643: "Locrian ♯6",      // mode 2  — 0 1 3 5 6 9 10
  2869: "Ionian ♯5",       // mode 3  — 0 2 4 5 8 9 11
  1741: "Ukrainian Dorian",// mode 4  — 0 2 3 6 7 9 10  (= Dorian ♯4, Romanian)
  1459: "Phrygian Dom.",   // mode 5  — 0 1 4 5 7 8 10
  2777: "Lydian ♯2",       // mode 6  — 0 3 4 6 7 9 11
  731:  "Altered Dim.",    // mode 7  — 0 1 3 4 6 7 9

  // ── Melodic minor & modes ────────────────────────
  2733: "Mel. Minor",
  1707: "Dorian ♭2",       // mode 2  — 0 1 3 5 7 9 10
  2901: "Lydian Aug.",     // mode 3  — 0 2 4 6 8 9 11
  1749: "Lydian Dom.",     // mode 4  — 0 2 4 6 7 9 10  (= Acoustic, Overtone)
  1461: "Hindu",           // mode 5  — 0 2 4 5 7 8 10  (= Mixolydian ♭6)
  1389: "Locrian ♮2",      // mode 6  — 0 2 3 5 6 8 10  (= Half-Diminished)
  1371: "Altered",         // mode 7  — 0 1 3 4 6 8 10  (= Super Locrian)

  // ── Harmonic major & modes ───────────────────────
  2485: "Harmonic Major",  //           0 2 4 5 7 8 11
  2765: "Lydian Diminished",// mode 4  — 0 2 3 6 7 9 11

  // ── Other named heptatonics ──────────────────────
  2483: "Double Harmonic", //           0 1 4 5 7 8 11  (= Byzantine, Bhairav)
  2475: "Neapolitan Min.", //           0 1 3 5 7 8 11
  2731: "Neapolitan Maj.", //           0 1 3 5 7 9 11
  1753: "Hungarian Major", //           0 3 4 6 7 9 10

  // ── Pentatonics ──────────────────────────────────
  661:  "Maj. Pentatonic", 1193: "Min. Pentatonic",
  677:  "Ritusen",         //  0 2 5 7 9   (= Yo)
  1189: "Egyptian",        //  0 2 5 7 10  (Suspended pent.)
  1321: "Man Gong",        //  0 3 5 8 10
  1187: "Insen",           //  0 1 5 7 10
  1123: "Iwato",           //  0 1 5 6 10
  397:  "Hirajoshi",       //  0 2 3 7 8
  653:  "Kumoi",           //  0 2 3 7 9
  419:  "In Scale",        //  0 1 5 7 8
  395:  "Pelog",           //  0 1 3 7 8

  // ── Hexatonics ───────────────────────────────────
  1257: "Blues",
  1365: "Whole Tone",      //  0 2 4 6 8 10
  2457: "Augmented",       //  0 3 4 7 8 11
  1621: "Prometheus",      //  0 2 4 6 9 10
  1235: "Tritone Scale",   //  0 1 4 6 7 10
  219:  "Istrian",         //  0 1 3 4 6 7

  // ── Octatonics ───────────────────────────────────
  1755: "Octatonic HW",   //  half-whole diminished
  2925: "Octatonic WH",   //  whole-half diminished

  // ── Outside (contain a 3-semitone run) ───────────
  1843: "Coltrane Dominant", // 0 1 4 5 8 9 10 — augmented hexatonic + ♭7
};
// Names keyed by 24-step pattern. 12-note maqamat that share a pattern with a
// Western name get both ("Phrygian · Kurd") so either searches.
const KNOWN = Object.fromEntries(Object.entries(KNOWN12).map(([k, v]) => [up12(+k), v]));
for (const [k, v] of Object.entries(S24.MAQAM_NAMES)) KNOWN[k] = KNOWN[k] ? `${KNOWN[k]} · ${v}` : v;
for (const [k, v] of S24.TURK_NAMES) KNOWN[k] = v;
for (const [k, v] of S24.REAL_NAMES) KNOWN[k] = v;
for (const [k, v] of S24.BYZ_NAMES) KNOWN[k] = v;

// Duduk (Armenian, apricot wood, a big double reed on a cylindrical bore):
// odd harmonics strong, even ones softer, then a voice-like mouth of formants.
// Cached per context.
const dudukWave = ac => ac.__duduk || (ac.__duduk = (() => {
  const N = 30, re = new Float32Array(N + 1), im = new Float32Array(N + 1);
  for (let n = 1; n <= N; n++) im[n] = (n % 2 ? 1 : 0.38) / Math.pow(n, 0.95);
  return ac.createPeriodicWave(re, im);
})());
// The formants that make it sound like singing: ~600 Hz, ~1.15 kHz, ~2.6 kHz
const dudukBody = (ac, input, mk) => {
  const hp = mk("highpass", 140), f1 = mk("peaking", 600), f2 = mk("peaking", 1150), f3 = mk("peaking", 2600), lp = mk("lowpass", 3600);
  f1.Q.value = 2; f1.gain.value = 8; f2.Q.value = 3; f2.gain.value = 6; f3.Q.value = 4; f3.gain.value = 3; lp.Q.value = 0.5;
  input.connect(hp); hp.connect(f1); f1.connect(f2); f2.connect(f3); f3.connect(lp);
  return lp;
};
// Dam: the second duduk holding the home note under the melody, circular
// breathing so it never stops, swelling slowly, the pitch never quite still
function synthDam(ac, freq) {
  let F = fold(freq, 98, 196);
  const master = ac.createGain(); master.gain.value = 0.063;   // level with the tanpura
  const filt = [];
  const mk = (type, f) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; filt.push(b); return b; };
  const o = ac.createOscillator(); o.setPeriodicWave(dudukWave(ac)); o.frequency.value = F;
  const sw = ac.createGain(); sw.gain.value = 0.85;
  const swl = ac.createOscillator(), swg = ac.createGain(); swl.frequency.value = 0.08; swg.gain.value = 0.15; swl.connect(swg); swg.connect(sw.gain);
  const dr = ac.createOscillator(), drg = ac.createGain(); dr.frequency.value = 0.13; drg.gain.value = 5; dr.connect(drg); drg.connect(o.detune);
  o.connect(sw);
  const out = dudukBody(ac, sw, mk); out.connect(master);
  // Breath: a little air through the reed
  const nb = ac.createBufferSource(), nbuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), nd = nbuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  nb.buffer = nbuf; nb.loop = true;
  const nf = mk("bandpass", 1500); nf.Q.value = 0.8; const ng = ac.createGain(); ng.gain.value = 0.035;
  nb.connect(nf); nf.connect(ng); ng.connect(sw);
  const lfos = [swl, dr];
  [o, ...lfos].forEach(x => x.start()); nb.start();
  return {
    node: master, oscs: [o], baseFreq: freq,
    setFreq: (ratio, glide) => {
      const now = ac.currentTime; F *= ratio;
      o.frequency.cancelScheduledValues(now); o.frequency.setValueAtTime(o.frequency.value, now); o.frequency.exponentialRampToValueAtTime(F, now + glide);
    },
    stop: () => { [o, ...lfos, nb].forEach(x => { try { x.stop(); } catch {} }); setTimeout(() => { try { master.disconnect(); } catch {} }, 150); },
  };
}

// Chant: a few monks on a low "om", a breath at a time: three voices a few
// cents apart (a little unsteady), the mouth moving a → o → u → m through
// each breath (two formants gliding, then closing to a hum), a soft dip
// between breaths (staggered voices: it never quite stops)
function synthChant(ac, freq) {
  let F = fold(freq, 70, 140);
  const master = ac.createGain(); master.gain.value = 0.195;   // level with the tanpura
  const mix = ac.createGain(), phrase = ac.createGain(); mix.gain.value = 0.4; phrase.gain.value = 0;
  const vs = [-7, 0, 6].map(c => { const o = ac.createOscillator(); o.setPeriodicWave(harmWave(ac, 1.1)); o.frequency.value = F; o.detune.value = c; o.connect(mix); return o; });
  const jit = ac.createOscillator(), jitG = ac.createGain(); jit.frequency.value = 0.23; jitG.gain.value = 5; jit.connect(jitG); vs.forEach(o => jitG.connect(o.detune));
  mix.connect(phrase);
  const bp = (f, q, g) => { const b = ac.createBiquadFilter(); b.type = "bandpass"; b.frequency.value = f; b.Q.value = q; const gg = ac.createGain(); gg.gain.value = g; phrase.connect(b); b.connect(gg); gg.connect(master); return { b, gg }; };
  const f1 = bp(700, 3, 1.2), f2 = bp(1150, 5, 0.5);
  const hum = ac.createBiquadFilter(), humG = ac.createGain(); hum.type = "lowpass"; hum.frequency.value = 280; humG.gain.value = 0;
  phrase.connect(hum); hum.connect(humG); humG.connect(master);
  let alive = true, T = null;
  const breath = () => {
    if (!alive) return;
    const t = ac.currentTime, L = 9 + Math.random() * 4, at = (x) => t + L * x;
    const set = (p, v, x) => p.linearRampToValueAtTime(v, at(x));
    for (const p of [phrase.gain, f1.b.frequency, f2.b.frequency, f1.gg.gain, f2.gg.gain, humG.gain]) { p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); }
    set(phrase.gain, 1, 0.06);
    set(f1.b.frequency, 700, 0.06); set(f2.b.frequency, 1150, 0.06);   // a
    set(f1.b.frequency, 500, 0.3); set(f2.b.frequency, 880, 0.3);      // o
    set(f1.b.frequency, 340, 0.55); set(f2.b.frequency, 780, 0.55);    // u
    set(f1.gg.gain, 1.2, 0.6); set(f2.gg.gain, 0.5, 0.6); set(humG.gain, 0, 0.6);
    set(f1.gg.gain, 0.15, 0.75); set(f2.gg.gain, 0.03, 0.75); set(humG.gain, 1.6, 0.75);   // m
    set(phrase.gain, 0.85, 0.94); set(phrase.gain, 0.3, 1);
    set(f1.gg.gain, 1.2, 1.02); set(f2.gg.gain, 0.5, 1.02); set(humG.gain, 0, 1.02);
    T = setTimeout(breath, L * 1000);
  };
  const lfos = [jit];
  [...vs, ...lfos].forEach(o => o.start());
  breath();
  return {
    node: master, oscs: vs, baseFreq: freq,
    setFreq: (ratio, glide) => {
      const now = ac.currentTime; F *= ratio;
      vs.forEach(o => { o.frequency.cancelScheduledValues(now); o.frequency.setValueAtTime(o.frequency.value, now); o.frequency.exponentialRampToValueAtTime(F, now + glide); });
    },
    stop: () => { alive = false; clearTimeout(T); [...vs, ...lfos].forEach(x => { try { x.stop(); } catch {} }); setTimeout(() => { try { master.disconnect(); } catch {} }, 150); },
  };
}

// Ison: the low voices of a Byzantine choir holding the mode's base note
// under the chant, an open "o" warming toward "a" and back. Four men a few
// cents apart, each drifting on his own, each breathing on his own (a dip of
// about a second every 8-14 s), so the ison never stops.
const ISON_VOWELS = [[450, 800, 2600], [600, 1000, 2550], [700, 1100, 2450]];
function synthIson(ac, freq) {
  let F = fold(freq, 82, 165);
  const master = ac.createGain(); master.gain.value = 0.16;
  const sum = ac.createGain(); sum.gain.value = 0.5;
  const vs = [-9, -3, 4, 10].map(c => {
    const o = ac.createOscillator(); o.setPeriodicWave(harmWave(ac, 1.0)); o.frequency.value = F; o.detune.value = c;
    const dr = ac.createOscillator(), drg = ac.createGain(); dr.frequency.value = 0.1 + Math.random() * 0.15; drg.gain.value = 3 + Math.random() * 3; dr.connect(drg); drg.connect(o.detune);
    const g = ac.createGain(); g.gain.value = 0.85 + Math.random() * 0.3; o.connect(g); g.connect(sum);
    return { o, dr, g };
  });
  const fs = [[1, 80], [0.5, 100], [0.18, 140]].map(([gain, bw], i) => {
    const b = ac.createBiquadFilter(); b.type = "bandpass"; b.frequency.value = ISON_VOWELS[0][i]; b.Q.value = ISON_VOWELS[0][i] / bw;
    const bg = ac.createGain(); bg.gain.value = gain * 3; sum.connect(b); b.connect(bg); bg.connect(master); return b;
  });
  const body = ac.createBiquadFilter(), bodyG = ac.createGain(); body.type = "lowpass"; body.frequency.value = 300; bodyG.gain.value = 0.35;
  sum.connect(body); body.connect(bodyG); bodyG.connect(master);
  let alive = true; const timers = [];
  const vowel = () => {   // the mouth opening and closing over 10-20 s
    if (!alive) return;
    const t = ac.currentTime, L = 10 + Math.random() * 10, v = ISON_VOWELS[Math.floor(Math.random() * 3)];
    fs.forEach((b, i) => { b.frequency.cancelScheduledValues(t); b.frequency.setValueAtTime(b.frequency.value, t); b.frequency.linearRampToValueAtTime(v[i], t + L * 0.6); b.Q.setValueAtTime(b.Q.value, t); });
    timers[0] = setTimeout(vowel, L * 1000);
  };
  vs.forEach((v, i) => {
    const breathe = () => {
      if (!alive) return;
      const t = ac.currentTime, lvl = 0.85 + Math.random() * 0.3, g = v.g.gain;
      g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0, t + 0.25); g.setValueAtTime(0, t + 0.6 + Math.random() * 0.5); g.linearRampToValueAtTime(lvl, t + 1.4 + Math.random() * 0.4);
      timers[i + 1] = setTimeout(breathe, (8 + Math.random() * 6) * 1000);
    };
    timers[i + 1] = setTimeout(breathe, (2 + i * 2.5 + Math.random() * 2) * 1000);   // staggered from the start
  });
  vs.forEach(v => { v.o.start(); v.dr.start(); });
  vowel();
  return {
    node: master, oscs: vs.map(v => v.o), baseFreq: freq,
    setFreq: (ratio, glide) => {
      const now = ac.currentTime; F *= ratio;
      vs.forEach(({ o }) => { o.frequency.cancelScheduledValues(now); o.frequency.setValueAtTime(o.frequency.value, now); o.frequency.exponentialRampToValueAtTime(F, now + glide); });
    },
    stop: () => { alive = false; timers.forEach(clearTimeout); vs.forEach(v => { try { v.o.stop(); v.dr.stop(); } catch {} }); setTimeout(() => { try { master.disconnect(); } catch {} }, 150); },
  };
}

// Didgeridoo: the lips buzzing on a low root, the mouth shaping it: two
// formants the tongue keeps moving in a loose rhythm (wah, oo, ee), a push of
// breath on the accents, and every 8-14 s the quick sniff of circular
// breathing (a dip, then a push back in)
function synthDidge(ac, freq) {
  let F = fold(freq, 55, 98);
  const master = ac.createGain(); master.gain.value = 0.12;
  const o = ac.createOscillator(); o.setPeriodicWave(harmWave(ac, 0.85)); o.frequency.value = F;
  const dr = ac.createOscillator(), drg = ac.createGain(); dr.frequency.value = 0.17; drg.gain.value = 4; dr.connect(drg); drg.connect(o.detune);
  const push = ac.createGain(); push.gain.value = 0.7; o.connect(push);
  const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 2500; lp.connect(master);
  const low = ac.createBiquadFilter(), lowG = ac.createGain(); low.type = "lowpass"; low.frequency.value = 250; lowG.gain.value = 0.6;
  push.connect(low); low.connect(lowG); lowG.connect(lp);
  const fm = [[500, 5, 1], [1300, 7, 0.45]].map(([f, q, g]) => {
    const b = ac.createBiquadFilter(), gg = ac.createGain(); b.type = "bandpass"; b.frequency.value = f; b.Q.value = q; gg.gain.value = g * 3;
    push.connect(b); b.connect(gg); gg.connect(lp); return b;
  });
  const VOW = [[550, 1200], [350, 800], [320, 2100], [450, 1500], [650, 1100]];
  let alive = true, T = null, step = 0, nextSniff = ac.currentTime + 8 + Math.random() * 6;
  const tick = () => {
    if (!alive) return;
    const t = ac.currentTime, [f1, f2] = VOW[Math.floor(Math.random() * VOW.length)];
    if (Math.random() < 0.7) { fm[0].frequency.setTargetAtTime(f1, t, 0.04); fm[1].frequency.setTargetAtTime(f2, t, 0.04); }
    push.gain.cancelScheduledValues(t); push.gain.setValueAtTime(push.gain.value, t);
    if (t >= nextSniff) {   // circular breath: a quick dip, then a push back in
      push.gain.linearRampToValueAtTime(0.2, t + 0.06); push.gain.linearRampToValueAtTime(1.1, t + 0.2); push.gain.setTargetAtTime(0.7, t + 0.25, 0.2);
      nextSniff = t + 8 + Math.random() * 6;
    } else if (step % 4 === 0 || Math.random() < 0.2) { push.gain.linearRampToValueAtTime(1, t + 0.02); push.gain.setTargetAtTime(0.7, t + 0.03, 0.12); }
    step++;
    T = setTimeout(tick, (0.28 + Math.random() * 0.06) * 1000);
  };
  const lfos = [dr];
  [o, ...lfos].forEach(x => x.start());
  tick();
  return {
    node: master, oscs: [o], baseFreq: freq,
    setFreq: (ratio, glide) => {
      const now = ac.currentTime; F *= ratio;
      o.frequency.cancelScheduledValues(now); o.frequency.setValueAtTime(o.frequency.value, now); o.frequency.exponentialRampToValueAtTime(F, now + glide);
    },
    stop: () => { alive = false; clearTimeout(T); [o, ...lfos].forEach(x => { try { x.stop(); } catch {} }); setTimeout(() => { try { master.disconnect(); } catch {} }, 150); },
  };
}

// New wave. Gated reverb (the 1980s snare): a burst of dense noise that holds
// flat for ~230 ms and then is cut off dead, darkened a little.
function gatedIR(ac) {
  const sr = ac.sampleRate, n = Math.floor(sr * 0.26), buf = ac.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c); let lp = 0;
    for (let i = 0; i < n; i++) { lp += 0.45 * ((Math.random() * 2 - 1) - lp); d[i] = lp * (i < sr * 0.005 ? i / (sr * 0.005) : i > n - sr * 0.012 ? (n - i) / (sr * 0.012) : 1) * 0.5; }
  }
  return buf;
}
// Synth bass, one note: two detuned saws and a square an octave down through a
// resonant low-pass whose cutoff snaps open and closes (the pulsing 8ths)
function neonBass(ac, dest, freq, t, dur, vel) {
  const g = ac.createGain(), f = ac.createBiquadFilter();
  f.type = "lowpass"; f.Q.value = 7;
  f.frequency.setValueAtTime(380 + 2400 * vel, t); f.frequency.setTargetAtTime(260, t + 0.005, 0.07);
  const os = [["sawtooth", freq, -6], ["sawtooth", freq, 6], ["square", freq / 2, 0]].map(([w, fr, dt]) => {
    const o = ac.createOscillator(); o.type = w; o.frequency.value = fr; o.detune.value = dt; o.connect(f); return o; });
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16 * vel, t + 0.004);
  g.gain.setValueAtTime(0.16 * vel, t + dur * 0.8); g.gain.linearRampToValueAtTime(0, t + dur);
  f.connect(g); g.connect(dest);
  os.forEach(o => { o.start(t); o.stop(t + dur + 0.02); });
  os[0].onended = () => { try { g.disconnect(); f.disconnect(); } catch {} };
}
// New wave chord roots, as scale degrees, two bars each: I-vi-IV-V, I-V-vi-IV,
// vi-IV-I-V, I-IV-vi-V
const NEON_PROGS = [[0, 5, 3, 4], [0, 4, 5, 3], [5, 3, 0, 4], [0, 3, 5, 4]];
const NEON_BASS = [0, 0, 12, 0, 0, 0, 12, 0];   // octave pops in the 8th-note pulse

// Juno-style pad: root, fifth, octave and high fifth (plus the 9th when the
// scale has it, the suspended 80s shimmer), two detuned saws each, softened,
// then the Juno's chorus: two short modulated delays spread left and right
function synthJuno(ac, freq, opts) {
  let F = fold(freq, 65, 131);
  const master = ac.createGain(); master.gain.value = 0.11;   // level with the tanpura
  const sum = ac.createGain(); sum.gain.value = 1;
  const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 2600; lp.Q.value = 0.6;
  const semis = opts?.scale?.() ?? [0, 7];
  const ratios = [1, 1.5, 2, 3].concat(semis.some(x => ((x % 12) + 12) % 12 === 2) ? [2.25] : []);
  const oscs = [], lfos = [];
  ratios.forEach(r => [-9, 9].forEach(dt => {
    const o = ac.createOscillator(); o.type = "sawtooth"; o.frequency.value = F * r; o.detune.value = dt;
    const g = ac.createGain(); g.gain.value = r === 1 ? 0.3 : r >= 2.25 ? 0.12 : 0.2; o.connect(g); g.connect(sum); oscs.push(o);
  }));
  sum.connect(lp); lp.connect(master);
  [[0.007, 0.5, -0.7], [0.011, 0.83, 0.7]].forEach(([d, rate, pan]) => {
    const dl = ac.createDelay(0.05); dl.delayTime.value = d;
    const l = ac.createOscillator(), lg = ac.createGain(); l.frequency.value = rate; lg.gain.value = 0.0025; l.connect(lg); lg.connect(dl.delayTime); lfos.push(l);
    const p = ac.createStereoPanner(); p.pan.value = pan;
    lp.connect(dl); dl.connect(p); p.connect(master);
  });
  [...oscs, ...lfos].forEach(o => o.start());
  return {
    node: master, oscs, baseFreq: freq,
    setFreq: (ratio, glide) => {
      const now = ac.currentTime; F *= ratio;
      for (const o of oscs) { o.frequency.cancelScheduledValues(now); o.frequency.setValueAtTime(o.frequency.value, now); o.frequency.exponentialRampToValueAtTime(o.frequency.value * ratio, now + glide); }
    },
    stop: () => { [...oscs, ...lfos].forEach(o => { try { o.stop(); } catch {} }); setTimeout(() => { try { master.disconnect(); } catch {} }, 150); },
  };
}

// Overtone voices (throat singing, jaw harp) play the drone root's own
// harmonic series; these are the harmonics they sing, kept to the ones whose
// pitch is in the scale (6, 8, 12, 16 = fifth and root, always safe).
// Harmonic 7 is the bluesy flat 7th (31 cents flat), 9 the 2nd, 10 the 3rd.
const OVERTONES = [6, 7, 8, 9, 10, 12, 14, 15, 16];
const harmPc = n => Math.round(12 * Math.log2(n)) % 12;
const overtonesIn = (semis, lo = 0, hi = 99) => {
  const pcs = new Set(semis.map(x => ((x % 12) + 12) % 12));
  const ok = OVERTONES.filter(n => n >= lo && n <= hi && pcs.has(harmPc(n)));
  return ok.length >= 2 ? ok : OVERTONES.filter(n => n >= lo && n <= hi && harmPc(n) === 0 || n === 12);
};
// A buzzy source wave: harmonic n at 1/n^tilt
const harmWave = (ac, tilt, N = 48) => {
  const re = new Float32Array(N + 1), im = new Float32Array(N + 1);
  for (let n = 1; n <= N; n++) im[n] = 1 / Math.pow(n, tilt);
  return ac.createPeriodicWave(re, im);
};
const fold = (f, lo, hi) => { while (f < lo) f *= 2; while (f > hi) f /= 2; return f; };

// Mongolian throat singing (khöömei / sygyt): a steady buzzing voice shaped
// by an "oo-aa" mouth, a very narrow resonance picking out one harmonic as a
// whistle that walks slowly through the overtones, a kargyraa growl an octave
// under that swells in and out, and a breath every 14-26 s.
// opts.scale() = the scale's semitones. Its own pitch is folded to 90-180 Hz.
function synthThroat(ac, freq, opts) {
  let F = fold(freq, 90, 180);
  const master = ac.createGain(), bright = ac.createGain(), phrase = ac.createGain();
  master.gain.value = 0.13; bright.gain.value = 0.13;   // level with the tanpura
  const src = ac.createOscillator(); src.setPeriodicWave(harmWave(ac, 1.05)); src.frequency.value = F;
  const sub = ac.createOscillator(); sub.setPeriodicWave(harmWave(ac, 1.3, 24)); sub.frequency.value = F / 2;
  const jit = ac.createOscillator(), jitG = ac.createGain();   // a little unsteadiness, ±4 cents
  jit.frequency.value = 0.31; jitG.gain.value = 4; jit.connect(jitG); jitG.connect(src.detune); jitG.connect(sub.detune);
  src.connect(phrase);
  // Mouth: two vowel formants
  const vowel = (f, q, g) => { const b = ac.createBiquadFilter(); b.type = "bandpass"; b.frequency.value = f; b.Q.value = q;
    const gg = ac.createGain(); gg.gain.value = g; phrase.connect(b); b.connect(gg); gg.connect(master); return b; };
  const f1 = vowel(480, 2.5, 1.1), f2 = vowel(1050, 5, 0.4);
  const vl = ac.createOscillator(), vlG = ac.createGain();   // the vowel drifts oo↔aa
  vl.frequency.value = 0.07; vlG.gain.value = 90; vl.connect(vlG); vlG.connect(f1.frequency);
  // Growl: the sub through a low-pass, swelling in and out
  const growlLp = ac.createBiquadFilter(); growlLp.type = "lowpass"; growlLp.frequency.value = 380;
  const growl = ac.createGain(); growl.gain.value = 0.15;
  const gl = ac.createOscillator(), glG = ac.createGain(); gl.frequency.value = 0.045; glG.gain.value = 0.15;
  gl.connect(glG); glG.connect(growl.gain);
  sub.connect(growlLp); growlLp.connect(growl); growl.connect(phrase);
  // Whistle: two narrow band-passes in a row on one harmonic, past the tone filter
  const w1 = ac.createBiquadFilter(), w2 = ac.createBiquadFilter(), wg = ac.createGain();
  for (const w of [w1, w2]) { w.type = "bandpass"; w.Q.value = 38; w.frequency.value = 8 * F; }
  wg.gain.value = 0;
  phrase.connect(w1); w1.connect(w2); w2.connect(wg); wg.connect(bright);
  const W = 6;   // the band-passes leave ~1/n of the source: the whistle sits ~3 dB over the voice
  let h = 8, alive = true, wT = null, bT = null;
  const t0 = ac.currentTime;
  phrase.gain.setValueAtTime(0, t0); phrase.gain.linearRampToValueAtTime(1, t0 + 1.2);
  wg.gain.setValueAtTime(0, t0); wg.gain.linearRampToValueAtTime(W, t0 + 3);
  const step = () => {
    if (!alive) return;
    const ok = overtonesIn(opts?.scale?.() ?? [0, 7], 6, 16);
    let i = ok.indexOf(h); if (i < 0) i = ok.indexOf(8) >= 0 ? ok.indexOf(8) : 0;
    const r = Math.random();
    const j = Math.max(0, Math.min(ok.length - 1, i + (r < 0.3 ? 1 : r < 0.6 ? -1 : r < 0.75 ? 2 : r < 0.9 ? -2 : 0)));
    h = ok[j];
    const now = ac.currentTime;
    for (const w of [w1, w2]) w.frequency.setTargetAtTime(h * F, now, 0.06 + Math.random() * 0.1);
    // Now and then the whistle sinks back into the drone for a while
    wg.gain.setTargetAtTime(Math.random() < 0.2 ? W * 0.12 : W, now, 0.5);
    wT = setTimeout(step, 700 + Math.random() * 2800);
  };
  wT = setTimeout(step, 2500);
  const breathe = () => {
    if (!alive) return;
    const now = ac.currentTime, p = phrase.gain;
    p.cancelScheduledValues(now); p.setValueAtTime(p.value, now);
    p.linearRampToValueAtTime(0, now + 0.35); p.setValueAtTime(0, now + 1.1); p.linearRampToValueAtTime(1, now + 1.6);
    h = Math.random() < 0.5 ? 8 : 6;   // a new breath starts low
    bT = setTimeout(breathe, 14000 + Math.random() * 12000);
  };
  bT = setTimeout(breathe, 14000 + Math.random() * 12000);
  const oscs = [src, sub, jit, vl, gl];
  oscs.forEach(o => o.start());
  return {
    node: master, bright, oscs, baseFreq: freq,
    setFreq: (ratio, glide) => {
      const now = ac.currentTime; F *= ratio;
      for (const [o, f] of [[src, F], [sub, F / 2]]) { o.frequency.cancelScheduledValues(now); o.frequency.setValueAtTime(o.frequency.value, now); o.frequency.exponentialRampToValueAtTime(f, now + glide); }
      for (const w of [w1, w2]) w.frequency.setTargetAtTime(h * F, now, glide / 3);
    },
    stop: () => {
      alive = false; clearTimeout(wT); clearTimeout(bT);
      oscs.forEach(o => { try { o.stop(); } catch {} });
      setTimeout(() => { try { master.disconnect(); bright.disconnect(); } catch {} }, 150);
    },
  };
}

// Jaw harp (khomus / aman khuur): a buzzing reed plucked in rhythm, the mouth
// a resonance that jumps between the reed's harmonics with the "wow" swoop
// between them, a fixed twang formant higher up and a little body underneath.
// Plucks ride the beat's own 16th grid when a beat plays (opts.stepHook), or
// keep their own time from opts.bpm(). Gallop, straight 8ths or 3+3+2,
// changing every few bars; the mouth repeats a short motif. Pitch folded to 80-160 Hz.
const JAW_PATTERNS = [
  [1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1],   // gallop
  [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],   // straight 8ths
  [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0],   // 3+3+2
];
function synthJawHarp(ac, freq, opts) {
  let F = fold(freq, 80, 160);
  const master = ac.createGain(), bright = ac.createGain();
  master.gain.value = 0.44; bright.gain.value = 0.44;   // level with the tanpura
  const reed = ac.createOscillator(); reed.setPeriodicWave(harmWave(ac, 0.6, 60)); reed.frequency.value = F;
  const amp = ac.createGain(); amp.gain.value = 0;
  reed.connect(amp);
  const body = ac.createBiquadFilter(); body.type = "lowpass"; body.frequency.value = 420;
  const bodyG = ac.createGain(); bodyG.gain.value = 0.55; amp.connect(body); body.connect(bodyG); bodyG.connect(master);
  const mouth = ac.createBiquadFilter(); mouth.type = "bandpass"; mouth.Q.value = 11; mouth.frequency.value = 6 * F;
  const mouthG = ac.createGain(); mouthG.gain.value = 3.2; amp.connect(mouth); mouth.connect(mouthG); mouthG.connect(bright);
  const twang = ac.createBiquadFilter(); twang.type = "bandpass"; twang.Q.value = 2.5; twang.frequency.value = 2600;
  const twangG = ac.createGain(); twangG.gain.value = 0.3; amp.connect(twang); twang.connect(twangG); twangG.connect(bright);
  let alive = true, pat = JAW_PATTERNS[0], bars = 0, motif = [6, 8], mi = 0, h = 6, lastHook = -1;
  const newMotif = () => {
    const ok = overtonesIn(opts?.scale?.() ?? [0, 7], 4, 12).concat([4, 5].filter(n => (opts?.scale?.() ?? [0, 4]).some(x => ((x % 12) + 12) % 12 === harmPc(n))));
    motif = Array.from({ length: 3 + Math.floor(Math.random() * 4) }, () => ok[Math.floor(Math.random() * ok.length)]);
    mi = 0;
  };
  newMotif();
  const pluck = (t, step) => {
    if (!pat[step % 16]) return;
    if (step % 16 === 0 && ++bars % 4 === 0) {
      pat = JAW_PATTERNS[Math.floor(Math.random() * JAW_PATTERNS.length)];
      if (Math.random() < 0.5) newMotif();
    }
    const accent = step % 4 === 0, g = amp.gain;
    g.setTargetAtTime(accent ? 1 : 0.7, t, 0.002);
    g.setTargetAtTime(0.12, t + 0.015, 0.22 + Math.random() * 0.12);   // rings on between plucks
    // The mouth moves on about half the plucks: a quick swoop to the next harmonic
    if (accent || Math.random() < 0.4) {
      const prev = h; h = motif[mi++ % motif.length];
      mouth.frequency.setTargetAtTime(prev * F * (Math.random() < 0.3 ? 0.8 : 1), t, 0.01);
      mouth.frequency.setTargetAtTime(h * F, t + 0.02, 0.035);
    }
  };
  const hook = (ac2, t, step) => { if (ac2 === ac && alive) { lastHook = ac.currentTime; pluck(t, step); } };
  if (opts?.stepHook) opts.stepHook.current = hook;
  // No beat: its own clock (half time above 120 BPM, like the hand drums)
  let nextT = 0, own = 0;
  const tick = () => {
    if (!alive) return;
    if (ac.currentTime - lastHook > 0.3) {
      const b = Math.max(40, opts?.bpm?.() ?? 100), sd = 60 / (b > 120 ? b / 2 : b) / 4;
      if (nextT < ac.currentTime) { nextT = ac.currentTime + 0.05; own = 0; }
      while (nextT < ac.currentTime + 0.12) { pluck(nextT, own++); nextT += sd; }
    } else nextT = 0;
    tT = setTimeout(tick, 25);
  };
  let tT = setTimeout(tick, 25);
  const oscs = [reed];
  reed.start();
  return {
    node: master, bright, oscs, baseFreq: freq,
    setFreq: (ratio, glide) => {
      const now = ac.currentTime; F *= ratio;
      reed.frequency.cancelScheduledValues(now); reed.frequency.setValueAtTime(reed.frequency.value, now);
      reed.frequency.exponentialRampToValueAtTime(F, now + glide);
      mouth.frequency.setTargetAtTime(h * F, now, glide / 3);
    },
    stop: () => {
      alive = false; clearTimeout(tT);
      if (opts?.stepHook?.current === hook) opts.stepHook.current = null;
      try { reed.stop(); } catch {}
      setTimeout(() => { try { master.disconnect(); bright.disconnect(); } catch {} }, 150);
    },
  };
}

// Noise as a drone: no pitch, so it stays put through a change of key
const NOISE_LEVEL = { white: 0.1, pink: 0.16, brown: 0.3 };   // about equally loud to the ear, which hears hiss first
const DRONE_TYPES = ["sine", "organ", "pad", "strings", "tanpura", "throat", "jawharp", "juno", "dam", "chant", "ison", "didge", ...NOISE_TYPES];
// The tone control's low-pass, opened well up for noise: at the usual 1.3 kHz, white wouldn't be white
const droneToneHz = (tone, type) => Math.min(20000, 200 * Math.pow(40, tone) * (NOISE_TYPES.includes(type) ? 8 : 1));
function synthDrone(ac, freq, type, opts) {
  if (NOISE_TYPES.includes(type)) {
    const src = ac.createBufferSource(), node = ac.createGain();
    src.buffer = noiseBuffer(ac, type); src.loop = true; node.gain.value = NOISE_LEVEL[type];
    src.connect(node); src.start();
    return { node, oscs: [], stop: () => { try { src.stop(); src.disconnect(); node.disconnect(); } catch {} } };
  }
  if (type === "throat") return synthThroat(ac, freq, opts);
  if (type === "jawharp") return synthJawHarp(ac, freq, opts);
  if (type === "juno") return synthJuno(ac, freq, opts);
  if (type === "dam") return synthDam(ac, freq);
  if (type === "chant") return synthChant(ac, freq);
  if (type === "ison") return synthIson(ac, freq);
  if (type === "didge") return synthDidge(ac, freq);
  const oscs = [];
  const mk = (f, wt, detune = 0) => {
    const o = ac.createOscillator();
    o.type = wt; o.frequency.value = f; o.detune.value = detune;
    oscs.push(o); return o;
  };
  const master = ac.createGain();
  let tanSa = null, tanFirst = null;   // tanpura: Sa and the first string, retuned per raga

  if (type === "organ") {
    // Hammond-style additive: harmonic series of sines
    master.gain.value = 0.05;
    const mix = ac.createGain(); mix.gain.value = 1; mix.connect(master);
    [[0.5, 0.55], [1, 1.0], [2, 0.7], [3, 0.45], [4, 0.25], [6, 0.12], [8, 0.06]]
      .forEach(([mult, gain]) => {
        const g = ac.createGain(); g.gain.value = gain;
        mk(freq * mult, "sine").connect(g); g.connect(mix);
      });

  } else if (type === "pad") {
    // 8 detuned sines in two octaves, LFO shimmer
    master.gain.value = 0.055;
    const mix = ac.createGain(); mix.gain.value = 1; mix.connect(master);
    const lfo = ac.createOscillator(); lfo.type = "sine"; lfo.frequency.value = 0.18;
    const lfoG = ac.createGain(); lfoG.gain.value = 3; lfo.connect(lfoG); oscs.push(lfo);
    [[-14,1],[-6,1],[6,1],[14,1],[-11,2],[-4,2],[4,2],[11,2]].forEach(([cents, mult]) => {
      const g = ac.createGain(); g.gain.value = 0.13;
      const o = mk(freq * mult, "sine", cents);
      lfoG.connect(o.detune);
      o.connect(g); g.connect(mix);
    });

  } else if (type === "strings") {
    // Detuned saws + octave triangle, with slow tremolo
    master.gain.value = 0.05;
    const mix = ac.createGain(); mix.gain.value = 1; mix.connect(master);
    const trem = ac.createOscillator(); trem.type = "sine"; trem.frequency.value = 4.5;
    const tremG = ac.createGain(); tremG.gain.value = 0.025; trem.connect(tremG); oscs.push(trem);
    const tremMix = ac.createGain(); tremMix.gain.value = 1;
    tremG.connect(tremMix.gain); tremMix.connect(mix);
    [[-7,1,"sawtooth"],[0,1,"sawtooth"],[7,1,"sawtooth"],[0,2,"triangle"]].forEach(([cents, mult, wt]) => {
      const g = ac.createGain(); g.gain.value = mult === 2 ? 0.2 : 0.28;
      mk(freq * mult, wt, cents).connect(g); g.connect(tremMix);
    });

  } else if (type === "tanpura") {
    // Indian tanpura: root, P5, oct, 2oct — each string slowly pulsing.
    // opts.first retunes the first string (4/3 = Ma, for ragas with no Pa)
    master.gain.value = 0.055;
    const mix = ac.createGain(); mix.gain.value = 1; mix.connect(master);
    [[1, -2, 0.23, 0.35, 0.65], [opts?.first ?? 1.498, 1, 0.19, 0.28, 0.50], [2, 0, 0.27, 0.30, 0.55], [4, 2, 0.17, 0.22, 0.40]]
      .forEach(([mult, detune, rate, depth, base], k) => {
        const o = mk(freq * mult, "sine", detune);
        if (k === 0) tanSa = o; else if (k === 1) tanFirst = o;
        const ampEnv = ac.createGain(); ampEnv.gain.value = base;
        const lfo = ac.createOscillator(); lfo.type = "sine"; lfo.frequency.value = rate;
        const lfoG = ac.createGain(); lfoG.gain.value = depth;
        lfo.connect(lfoG); lfoG.connect(ampEnv.gain); oscs.push(lfo);
        o.connect(ampEnv); ampEnv.connect(mix);
      });

  } else {
    // sine — clean fundamental + soft sub-octave
    master.gain.value = 0.07;
    const mix = ac.createGain(); mix.gain.value = 1; mix.connect(master);
    const g = ac.createGain(); g.gain.value = 0.85; mk(freq, "sine").connect(g); g.connect(mix);
    const sg = ac.createGain(); sg.gain.value = 0.28; mk(freq * 0.5, "sine").connect(sg); sg.connect(mix);
  }

  oscs.forEach(o => o.start());
  return {
    node: master,
    oscs,       // exposed for frequency gliding
    baseFreq: freq, // the frequency they were created at
    // tanpura: glide the first string to `ratio` above the current Sa
    setFirst: tanFirst && ((ratio, glide = 2) => {
      const now = ac.currentTime, f = tanSa.frequency.value * ratio;
      tanFirst.frequency.cancelScheduledValues(now); tanFirst.frequency.setValueAtTime(tanFirst.frequency.value, now);
      tanFirst.frequency.exponentialRampToValueAtTime(f, now + glide);
    }),
    stop: () => {
      oscs.forEach(o => { try { o.stop(); } catch {} });
      setTimeout(() => { try { master.disconnect(); } catch {} }, 150);
    },
  };
}


window.__synthDrone = synthDrone;   // console / level tests
window.__synthNote = synthNote;
window.__makeWave = makeWave;
window.__makeThunder = makeThunder;

// Master bus: every sound goes through a limiter so loud accents and big
// chords can't clip. Chrome's compressor adds ~+1.7 dB make-up gain; the
// trim cancels it, so anything below the threshold plays unchanged.
function masterOut(ac) {
  if (!ac.__master) {
    const lim = ac.createDynamicsCompressor();
    lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20;
    lim.attack.value = 0.002; lim.release.value = 0.15;
    const trim = ac.createGain(); trim.gain.value = 0.82;
    // A gentle top-end cut on everything (-3 dB above ~5 kHz): no shrill edges
    const soft = ac.createBiquadFilter(); soft.type = "highshelf"; soft.frequency.value = 5000; soft.gain.value = -3;
    // Wind direction leans the whole mix left or right (centre unless the Wind journey sets it)
    const lean = ac.createStereoPanner(); lean.pan.value = 0;
    // A video's talking makes room: the level drops and the voice's middle clears (1 = no change)
    const duck = ac.createGain(); duck.gain.value = 1;
    const dip = ac.createBiquadFilter(); dip.type = "peaking"; dip.frequency.value = 1500; dip.Q.value = 0.8; dip.gain.value = 0;
    // Music level on its own (0 = only the wind chime, which joins after it)
    const music = ac.createGain(); music.gain.value = 1;
    soft.connect(music); music.connect(duck); duck.connect(dip); dip.connect(lean); lean.connect(lim); lim.connect(trim); trim.connect(ac.destination);
    ac.__music = music; ac.__lim = lim;
    ac.__duck = { duck, dip, on: false };
    ac.__windPan = lean;
    ac.__master = soft;
    ac.__masterTap = trim;      // the recorder listens here: exactly what you hear
  }
  return ac.__master;
}

// Make room while someone in the video talks: down about 7 dB and a 6 dB dip at
// 1.5 kHz, in fast (80 ms), back out more slowly (250 ms) so pauses don't pump
function videoDuck(ac, on) {
  const d = ac?.__duck;
  if (!d || d.on === on) return;
  d.on = on;
  const t = ac.currentTime, k = on ? 0.08 : 0.25;
  d.duck.gain.cancelScheduledValues(t); d.duck.gain.setTargetAtTime(on ? 0.45 : 1, t, k);
  d.dip.gain.cancelScheduledValues(t); d.dip.gain.setTargetAtTime(on ? -6 : 0, t, k);
}

// A cut in the video: a soft low boom with a cymbal-like shimmer, into the reverb.
// s = how big the cut is (0..1). Its own sound, so it plays with the drums off.
function cutHit(ac, s, reverbIn) {
  const t = ac.currentTime + 0.01, out = ac.createGain(); out.gain.value = 0.15 + 0.35 * s;
  out.connect(masterOut(ac)); if (reverbIn) { const send = ac.createGain(); send.gain.value = 0.6; out.connect(send); send.connect(reverbIn); }
  const o = ac.createOscillator(), og = ac.createGain();
  o.type = "sine"; o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.5);
  og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(0.7, t + 0.008); og.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
  o.connect(og); og.connect(out); o.start(t); o.stop(t + 1);
  const len = Math.floor(ac.sampleRate * 2), buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const n = ac.createBufferSource(), bp = ac.createBiquadFilter(), ng = ac.createGain();
  n.buffer = buf; bp.type = "bandpass"; bp.frequency.value = 6500; bp.Q.value = 0.6;
  ng.gain.setValueAtTime(0, t); ng.gain.linearRampToValueAtTime(0.16, t + 0.006); ng.gain.exponentialRampToValueAtTime(0.001, t + 1.8);
  n.connect(bp); bp.connect(ng); ng.connect(out); n.start(t); n.stop(t + 2);
  setTimeout(() => out.disconnect(), 2500);
}

// One strike of a wind-chime tube: a metal tube's bending modes (1 : 2.76 : 5.40 : 8.93),
// each a pair a fraction of a Hz apart for the shimmer of a real chime, plus the
// clapper's short click. Higher tubes ring shorter.
const CHIME = [[1, 1, 7], [2.76, 0.42, 3.8], [5.40, 0.18, 2.2], [8.93, 0.07, 1.2]];   // ratio, level, ring (s)
// The wind chime's own way out, with its own open-air reverb, joining after the music's
// level so "only the chime" can fade the music and leave it ringing
function chimeBus(ac) {
  if (!ac.__chime) {
    masterOut(ac);
    const g = ac.createGain(), hs = ac.createBiquadFilter(), conv = ac.createConvolver(), wet = ac.createGain();
    hs.type = "highshelf"; hs.frequency.value = 6000; hs.gain.value = -2;
    conv.buffer = makeImpulse(ac, 3.5, 2.5); wet.gain.value = 0.35;
    g.connect(hs); hs.connect(ac.__lim); hs.connect(conv); conv.connect(wet); wet.connect(ac.__lim);
    ac.__chime = g;
  }
  return ac.__chime;
}
// Fade the music out (on) or back in, leaving the wind chime
function musicMute(ac, on) {
  if (ac && on) masterOut(ac);   // made now if no note has played yet, so the first notes start muted
  const m = ac?.__music;
  if (!m || !!m.__off === on) return;
  const first = m.__off === undefined;   // the first call as a journey starts: mute at once, no second of music
  m.__off = on;
  m.gain.cancelScheduledValues(ac.currentTime); m.gain.setTargetAtTime(on ? 0 : 1, ac.currentTime, first && on ? 0.03 : 0.8);
}
// ---------------------------------------------------------- sky objects you can hear
// A radio beep train, like Sputnik's beacon: three short beeps at hz (a fixed-dial receiver's
// tone, so the satellite's Doppler slides it). Goes to the chime bus, so it sounds with only the chime.
function skyBeep(ac, hz, v, pan, t, n = 3) {
  const out = ac.createGain(), p = ac.createStereoPanner(), bp = ac.createBiquadFilter();
  bp.type = "bandpass"; bp.frequency.value = hz; bp.Q.value = 2;
  p.pan.value = Math.max(-0.9, Math.min(0.9, pan)); out.gain.value = 0;
  const o = ac.createOscillator(); o.type = "square"; o.frequency.value = hz;   // a little edge, like a keyed tone
  o.connect(bp); bp.connect(out); out.connect(p); p.connect(chimeBus(ac));
  for (let k = 0; k < n; k++) {
    const a = t + k * 0.24;
    out.gain.setValueAtTime(0, a); out.gain.linearRampToValueAtTime(v, a + 0.01);
    out.gain.setValueAtTime(v, a + 0.11); out.gain.linearRampToValueAtTime(0, a + 0.12);
  }
  o.start(t); o.stop(t + 0.8);
  o.onended = () => { for (const n of [o, bp, out, p]) { try { n.disconnect(); } catch {} } };
}
// One real plane: a jet's roar (brown noise) and a thin turbine whine, both shifted by the
// plane's Doppler, through a lowpass the air closes with distance. Not tuned to the scale:
// it's a plane, not part of the music.
function skyJet(ac) {
  const out = ac.createGain(); out.gain.value = 0;
  const pan = ac.createStereoPanner(), lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 0.3;
  const buf = ac.createBuffer(1, ac.sampleRate * 6, ac.sampleRate), d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
  const noise = ac.createBufferSource(); noise.buffer = buf; noise.loop = true;
  const roar = ac.createGain(); roar.gain.value = 1;
  const fl = ac.createOscillator(), flG = ac.createGain(); fl.frequency.value = 0.17 + 0.1 * Math.random(); flG.gain.value = 0.15;
  fl.connect(flG); flG.connect(roar.gain);
  const whine = ac.createGain(); whine.gain.value = 0.06;
  const bp = ac.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 1.5;
  const base = 600 + 300 * Math.random();
  const oscs = [[1, -6], [1, 5], [1.5, 0]].map(([m, det]) => { const o = ac.createOscillator(); o.type = "triangle"; o.detune.value = det; o.frequency.value = base * m; o.connect(bp); return { o, m }; });
  noise.connect(roar); roar.connect(lp); bp.connect(whine); whine.connect(lp); lp.connect(pan); pan.connect(out); out.connect(chimeBus(ac));
  noise.start(); fl.start(); oscs.forEach(x => x.o.start());
  const set = (h, t, tc) => {
    noise.playbackRate.setTargetAtTime(h.dop, t, tc);
    oscs.forEach(x => x.o.frequency.setTargetAtTime(base * x.m * h.dop, t, tc));
    bp.frequency.setTargetAtTime(base * 1.3 * h.dop, t, tc);
    lp.frequency.setTargetAtTime(h.lp, t, tc);
    // Left/right by where it's heard from (as if facing north), centred the higher it is
    pan.pan.setTargetAtTime(0.9 * Math.sin(h.az * Math.PI / 180) * Math.cos(h.el * Math.PI / 180), t, tc);
    out.gain.setTargetAtTime(0.2 * h.near, t, tc);
  };
  const stop = (fade = 1) => {
    const t = ac.currentTime;
    out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t); out.gain.linearRampToValueAtTime(0, t + fade);
    setTimeout(() => {
      for (const n of [noise, fl, ...oscs.map(x => x.o)]) { try { n.stop(); } catch {} }
      for (const n of [out, pan, lp, bp, whine, roar, noise, fl, flG]) { try { n.disconnect(); } catch {} }
    }, fade * 1000 + 50);
  };
  return { set, stop };
}
// The moon's echo: the music heard again after the real radio round trip to the moon and back,
// thin and faint (bandpassed, like a radio), joining after the music's own level and before the limiter
function skyMoonEcho(ac, src) {
  masterOut(ac);
  const dl = ac.createDelay(3), hp = ac.createBiquadFilter(), lp = ac.createBiquadFilter(), g = ac.createGain();
  dl.delayTime.value = 2.5; hp.type = "highpass"; hp.frequency.value = 350; lp.type = "lowpass"; lp.frequency.value = 2600; g.gain.value = 0;
  src.connect(dl); dl.connect(hp); hp.connect(lp); lp.connect(g); g.connect(ac.__windPan);
  return { dl, g, src, stop: () => { try { src.disconnect(dl); } catch {} for (const n of [dl, hp, lp, g]) { try { n.disconnect(); } catch {} } } };
}
// One of Kepler's planets (spheres.js): a soft, pure voice, its fundamental with a faint octave
// and twelfth, slow to come and go. Its pitch follows the planet's real speed around the Sun.
function skySphere(ac) {
  const out = ac.createGain(); out.gain.value = 0;
  const oscs = [[1, 1], [2, 0.12], [3, 0.04]].map(([m, v]) => {
    const o = ac.createOscillator(), g = ac.createGain(); o.type = "sine"; g.gain.value = v; o.connect(g); g.connect(out); o.start(); return { o, m, g };
  });
  out.connect(chimeBus(ac));
  return {
    set: (hz, level, t, tc) => { oscs.forEach(x => x.o.frequency.setTargetAtTime(hz * x.m, t, tc)); out.gain.setTargetAtTime(level, t, 2.5); },
    stop: (fade = 3) => {
      const t = ac.currentTime; out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t); out.gain.linearRampToValueAtTime(0, t + fade);
      setTimeout(() => { for (const x of oscs) { try { x.o.stop(); x.o.disconnect(); x.g.disconnect(); } catch {} } try { out.disconnect(); } catch {} }, fade * 1000 + 50);
    },
  };
}
// The spheres: each planet a little louder while it's above your horizon (Earth always: we're on it)
const SPHERE_LEVEL = 0.011;
function skySpheresStep(E, on, t) {
  if (!on) { if (E.spheres) { E.spheres.forEach(v => v.stop()); E.spheres = null; E.spheresFresh = true; } return; }
  const root = E.rootHz(), now = spheres();
  if (!E.spheres) E.spheres = now.map(() => skySphere(E.ac));
  now.forEach((p, i) => {
    const alt = p.name === "Earth" ? 90 : planetAltNow(p.name);
    const up = alt === null ? 0.6 : Math.min(1, Math.max(0, (alt + 5) / 15));
    E.spheres[i].set(root * p.ratio, SPHERE_LEVEL * (0.4 + 0.6 * up) * (p.name === "Mercury" || p.name === "Venus" ? 0.7 : 1), t, E.spheresFresh ? 0.01 : 2);
  });
  E.spheresFresh = false;
}

// A real bird (birds.js): the station's own recording of the 3 seconds it was heard in, a little
// highpassed (wind and traffic rumble), levelled, panned toward the station (as if facing north),
// quieter and duller the farther it is; the station you follow sounds as if it's next door.
async function skyBird(ac, x, log = false) {
  let buf;
  try { buf = await birdClip(ac, x.url); } catch { return; }
  if (ac.state === "closed") return;
  const sr = buf.sampleRate, a = Math.max(0, x.t0 - 0.2), b = Math.min(buf.duration, x.t1 + 0.3), d = buf.getChannelData(0);
  let peak = 0.001;
  for (let i = Math.floor(a * sr), n = Math.floor(b * sr); i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
  const near = birds.station ? 1 : Math.min(1, 2.5 / (x.km + 1));
  const src = ac.createBufferSource(), hp = ac.createBiquadFilter(), lp = ac.createBiquadFilter(), g = ac.createGain(), p = ac.createStereoPanner();
  src.buffer = buf; hp.type = "highpass"; hp.frequency.value = 280; lp.type = "lowpass"; lp.frequency.value = 3500 + 8000 * near;
  p.pan.value = 0.75 * Math.sin(x.az * Math.PI / 180) * (birds.station ? 0.5 : 1);
  // Levelled to the same peak, a far station about half as loud as a near one, times the bird volume
  const lvl = Math.min(6, 0.35 / peak) * (0.45 + 0.55 * near) * birds.vol, t = ac.currentTime + 0.05, dur = b - a;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + 0.12); g.gain.setValueAtTime(lvl, t + dur - 0.2); g.gain.linearRampToValueAtTime(0, t + dur);
  src.connect(hp); hp.connect(lp); lp.connect(g); g.connect(p); p.connect(chimeBus(ac));
  src.start(t, a, dur);
  src.onended = () => { for (const n of [src, hp, lp, g, p]) { try { n.disconnect(); } catch {} } };
  birds.last = { name: x.name, km: x.km, az: x.az, at: Date.now() };
  if (log) logEvent({ kind: "bird", km: x.km, az: x.az, link: `https://app.birdweather.com/stations/${x.station}`,
    label: `${x.name} · ${logWhere(x.km, x.az)} · ${Math.round(x.conf * 100)}% sure · heard ${Math.max(1, Math.round((Date.now() - x.at) / 60000))} min ago`,
    say: `${x.name}, ${whereSay(x.km, x.az)}` });
}

// ---------------------------------------------------------- quakes (quakes.js)
// Brown noise, made once per audio context, for the S thud and the surface rumble
const brownBuf = (ac) => {
  if (ac.__brown) return ac.__brown;
  const b = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate), d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
  return (ac.__brown = b);
};
const fade = (g, t, peak, up, down) => { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + up); g.gain.setTargetAtTime(0, t + up, down); };
const tidy = (nodes, at) => setTimeout(() => { for (const n of nodes) { try { n.stop?.(); } catch {} try { n.disconnect(); } catch {} } }, at * 1000);
const panned = (ac, pan) => { const p = ac.createStereoPanner(); p.pan.value = Math.max(-0.85, Math.min(0.85, pan)); p.connect(chimeBus(ac)); return p; };
// P: a dry knock (a click of noise and a short low thump)
function quakeKnock(ac, v, pan, t) {
  const p = panned(ac, pan), n = ac.createBufferSource(), bp = ac.createBiquadFilter(), g1 = ac.createGain(), o = ac.createOscillator(), g2 = ac.createGain();
  n.buffer = brownBuf(ac); bp.type = "bandpass"; bp.frequency.value = 900; bp.Q.value = 1.2; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(70, t + 0.25);
  n.connect(bp); bp.connect(g1); g1.connect(p); o.connect(g2); g2.connect(p);
  fade(g1, t, 0.5 * v, 0.004, 0.03); fade(g2, t, 0.35 * v, 0.004, 0.09);
  n.start(t, Math.random() * 3); o.start(t); tidy([n, o, bp, g1, g2, p], t - ac.currentTime + 1.5);
}
// S: a deeper, longer thud
function quakeThud(ac, v, pan, t) {
  const p = panned(ac, pan), n = ac.createBufferSource(), lp = ac.createBiquadFilter(), g1 = ac.createGain(), o = ac.createOscillator(), o2 = ac.createOscillator(), g2 = ac.createGain();
  n.buffer = brownBuf(ac); lp.type = "lowpass"; lp.frequency.value = 320;
  o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(48, t + 1.2); o2.frequency.setValueAtTime(180, t); o2.frequency.exponentialRampToValueAtTime(96, t + 1.2);
  n.connect(lp); lp.connect(g1); g1.connect(p); o.connect(g2); o2.connect(g2); g2.connect(p);
  fade(g1, t, 0.6 * v, 0.01, 0.25); fade(g2, t, 0.4 * v, 0.01, 0.4);
  n.start(t, Math.random() * 3); o.start(t); o2.start(t); tidy([n, o, o2, lp, g1, g2, p], t - ac.currentTime + 3.5);
}
// Surface waves: a long low rumble, swelling in and dying away, longer for bigger quakes
function quakeRumble(ac, v, pan, t, dur) {
  const p = panned(ac, pan), n = ac.createBufferSource(), lp = ac.createBiquadFilter(), g = ac.createGain(), lfo = ac.createOscillator(), lg = ac.createGain();
  n.buffer = brownBuf(ac); n.loop = true; lp.type = "lowpass"; lp.frequency.value = 140;
  lfo.frequency.value = 0.7; lg.gain.value = 0.25 * v; lfo.connect(lg); lg.connect(g.gain);
  n.connect(lp); lp.connect(g); g.connect(p);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.8 * v, t + dur * 0.3); g.gain.setTargetAtTime(0, t + dur * 0.3, dur * 0.25);
  n.start(t); lfo.start(t); tidy([n, lfo, lp, g, lg, p], t - ac.currentTime + dur * 2);
}
// The Earth bell: the planet's own lowest notes, its spheroidal normal modes, ratios to ₀S₂ from the
// PREM Earth model (0S0 from observation), each decaying in its real order, the times sped up with the
// pitch (×2²⁰) and stretched ×14 so they can be heard: ₀S₂ rings ~7 s, the breathing mode ₀S₀ ~28 s.
// (docs/IDEA_EARTH_BELL.md; the PREM ratios are from memory of its tables, to within about 0.1%.)
const EARTH_MODES = [[1, 7.0, 1], [1.515, 3.8, 0.6], [2.092, 2.5, 0.45], [2.198, 2.0, 0.35], [2.634, 27.7, 0.22], [2.717, 1.8, 0.3]];
function earthBell(ac, f0, v, t) {
  const out = ac.createGain(); out.gain.value = 0.07 * v; out.connect(chimeBus(ac));
  const nodes = [out];
  for (const [r, efold, lvl] of EARTH_MODES) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = f0 * r; o.connect(g); g.connect(out);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + 0.01); g.gain.setTargetAtTime(0, t + 0.01, efold);
    o.start(t); o.stop(t + 0.01 + efold * 6); nodes.push(o, g);
  }
  tidy(nodes, t - ac.currentTime + 28 * 6 + 1);
}

// ---------------------------------------------------------- the ground (ground.js)
// The ground drone: two low tones on the key's root (C2 and C3), ring-modulated by the real ground
// motion, so the ground's rhythm plays in the sidebands around the root at its real pace
function groundDrone(ac) {
  const ring = ac.createGain(); ring.gain.value = 0;
  const o1 = ac.createOscillator(), o2 = ac.createOscillator(), g2 = ac.createGain(); g2.gain.value = 0.5;
  o1.connect(ring); o2.connect(g2); g2.connect(ring);
  const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 600;
  const out = ac.createGain(); out.gain.value = 0; out.gain.setTargetAtTime(0.5, ac.currentTime, 2);
  ring.connect(lp); lp.connect(out); out.connect(chimeBus(ac));
  // The ground's motion goes in through a soft limiter (a passing truck or a quake mustn't blast)
  const scale = ac.createGain(), clip = ac.createWaveShaper(), curve = new Float32Array(1025);
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / 512) - 1) * 3) / Math.tanh(3);
  clip.curve = curve; scale.connect(clip); clip.connect(ring.gain);
  o1.start(); o2.start();
  return { o1, o2, scale, upTo: 0, stop: () => {
    out.gain.setTargetAtTime(0, ac.currentTime, 0.4);
    setTimeout(() => { for (const n of [o1, o2]) { try { n.stop(); } catch {} } for (const n of [o1, o2, g2, ring, lp, out, scale, clip]) { try { n.disconnect(); } catch {} } }, 2000);
  } };
}
// A chunk of ground motion as an audio buffer: 100 samples a second, upsampled (straight lines
// between samples) to the lowest rate an audio buffer allows; sped up by `speed` (1 = real pace)
function groundBuffer(ac, samples, rate, speed = 1) {
  const k = Math.max(1, Math.ceil(3000 / (rate * speed))), n = samples.length * k, b = ac.createBuffer(1, n, rate * speed * k), d = b.getChannelData(0);
  for (let i = 0; i < samples.length; i++) { const a = samples[i], c = samples[Math.min(samples.length - 1, i + 1)]; for (let j = 0; j < k; j++) d[i * k + j] = a + (c - a) * j / k; }
  return b;
}
function groundStep(E, on, t) {
  const ac = E.ac;
  if (!on || !ground.station) { if (E.ground) { E.ground.stop(); E.ground = null; } return; }
  if (!E.ground) E.ground = groundDrone(ac);
  const G = E.ground, root = E.rootHz() / 2;
  G.o1.frequency.setTargetAtTime(root, t, 1); G.o2.frequency.setTargetAtTime(root * 2, t, 1);
  G.scale.gain.setTargetAtTime(ground.scale, t, 1);
  // Each chunk plays at its real time plus the archive's delay
  for (const c of ground.chunks) {
    const dur = c.samples.length / c.rate, endMs = c.t + dur * 1000;
    if (endMs <= G.upTo) continue;
    const at = t + (c.t + ground.delay - Date.now()) / 1000;
    if (at > t + 60) break;   // only a minute ahead; the rest waits its turn
    G.upTo = endMs;
    if (at + dur < t) continue;
    const src = ac.createBufferSource(); src.buffer = groundBuffer(ac, c.samples, c.rate);
    src.connect(G.scale); src.start(Math.max(t, at), Math.max(0, t - at));
    src.onended = () => { try { src.disconnect(); } catch {} };
  }
}

// The engine's 250 ms step (E from skyObjKeep): planes always (theirs or the demo), and while a live
// sky plays (E.liveUntil), the stations' beeps and the moon's echo
const SAT_BEACON_HZ = 20.005e6;   // Sputnik's beacon: on a fixed dial a satellite's Doppler slides it about ±500 Hz
const satBeepHz = (rr) => 1000 - SAT_BEACON_HZ * rr / 299792.458;
function skyObjTick(E) {
  const ac = E.ac, now = Date.now(), t = ac.currentTime;
  if (now > E.keep || ac.state === "closed") { E.stop(); return; }
  const live = now < E.liveUntil;
  if (live) refreshPlanes();
  // The moon's echo
  const me = live && sky.echo ? moonEcho(now) : null;
  // It echoes the music, or with sky sounds only, the sky's sounds (the chime bus)
  const echoSrc = sky.only ? chimeBus(ac) : (masterOut(ac), ac.__music);
  if (E.echo && E.echo.src !== echoSrc) { E.echo.stop(); E.echo = null; }
  if (me && me.level > 0 && !E.echo) {
    E.echo = skyMoonEcho(ac, echoSrc);
    if (now - (E.echoLogged ?? 0) > 3600000) { E.echoLogged = now; logEvent({ kind: "sky", label: `moon echo: sounds come back after ${me.delay.toFixed(2)} s, the radio round trip to the moon (${Math.round(me.km).toLocaleString()} km away)`, say: `The moon echo: ${me.delay.toFixed(1)} seconds, there and back` }); }
  }
  if (E.echo) {
    if (me) E.echo.dl.delayTime.setTargetAtTime(me.delay, t, 2);
    E.echo.g.gain.setTargetAtTime(me ? 0.16 * me.level : 0, t, 1.5);
  }
  // The stations' beeps: a train every 6 s while one's up, Doppler from how fast it's coming or going
  if (live && sky.beeps) for (const u of stationsRadio(now)) {
    if (now < (E.nextBeep[u.name] ?? 0)) continue;
    E.nextBeep[u.name] = now + (u.more ? 9000 : 6000);   // the "more satellites": one softer beep every 9 s, so the stations stand out
    skyBeep(ac, satBeepHz(u.rr), (u.more ? 0.6 : 1) * 0.035 * (0.3 + 0.7 * Math.min(1, u.el / 60)), 0.8 * Math.sin(u.az * Math.PI / 180), t + 0.05, u.more ? 1 : 3);
  }
  // Birds: ask BirdWeather every 30 s, play what's newly heard one at a time, a few seconds apart
  if (live && birds.on) {
    refreshBirds();
    if (birds.queue.length && now >= (E.birdNext ?? 0)) { const x = birds.queue.shift(); E.birdNext = now + 3000 + 1000 * (x.t1 - x.t0) + 2000 * Math.random(); skyBird(ac, x, true); }
  }
  // The ground: ask for what's new every minute, schedule each chunk at its (delayed) real time
  if (live && ground.on) refreshGround();
  if (now >= (E.groundNext ?? 0)) { E.groundNext = now + 1000; groundStep(E, live && ground.on, t); }
  // Kepler's spheres (every 2 s is plenty: they move over months)
  if (now >= (E.spheresNext ?? 0)) {
    E.spheresNext = now + 2000;
    if (live && sky.spheres && !E.spheres && now - (E.spheresLogged ?? 0) > 3600000) { E.spheresLogged = now; logEvent({ kind: "sky", label: "the spheres: six planets' real speeds around the Sun, as a quiet chord", say: "The spheres are playing: the planets' speeds around the Sun" }); }
    skySpheresStep(E, (live && sky.spheres) || now < E.spheresDemo, t);
  }
  // The planes
  const heard = planesHeard(now, 4, live), seen = new Set();
  for (const h of heard) {
    seen.add(h.hex);
    let j = E.jets.get(h.hex);
    const fresh = !j;
    if (fresh) {
      j = skyJet(ac); E.jets.set(h.hex, j);
      if (!h.demo) logEvent({ kind: "plane", km: h.km, az: h.az, link: `https://globe.adsb.lol/?icao=${h.hex}`,
        label: `${planeType(h.type)} · ${h.flight}${h.reg && h.reg !== h.flight ? ` (${h.reg})` : ""} · ${logWhere(h.km, h.az)} · ${Math.round(h.altM / 100) * 100} m up`,
        say: `${planeType(h.type)}, ${flightSay(h.flight)}, ${whereSay(h.km, h.az)}, ${Math.round(h.altM / 100) * 100} metres up` });
    }
    j.set(h, t, fresh ? 0.01 : 0.3);
    if (fresh) j.set(h, t + 0.02, 1.5);   // fade in over a few seconds, not a pop
  }
  for (const [hex, j] of E.jets) if (!seen.has(hex)) { j.stop(3); E.jets.delete(hex); }
}

// dest/send: where it goes (default the chime bus); the Temple world passes its own bus
function chimeStrike(ac, hz, v, pan, t, dest, send) {
  const out = ac.createGain(), p = ac.createStereoPanner(), ring = Math.pow(700 / hz, 0.35);
  out.gain.value = 0.05 * v * Math.min(1.6, Math.pow(700 / hz, 0.25)); p.pan.value = Math.max(-0.9, Math.min(0.9, pan));   // low tubes sound quieter: a little lift
  out.connect(p); p.connect(dest || chimeBus(ac));
  if (send) p.connect(send);
  let end = t;
  for (const [r, a, d] of CHIME) {
    const f = hz * r;
    if (f > 16000) continue;
    for (const det of [-0.15, 0.15]) {
      const o = ac.createOscillator(), g = ac.createGain(), T = d * ring;
      o.frequency.value = f + det * r;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a / 2, t + 0.002); g.gain.setTargetAtTime(0, t + 0.002, T / 4);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + T * 1.3);
      end = Math.max(end, t + T * 1.3);
    }
  }
  const n = ac.createBufferSource(), hp = ac.createBiquadFilter(), ng = ac.createGain();
  if (!ac.__chimeClick) {   // 50 ms of noise for the clapper's click, made once per context
    const b = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.05), ac.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    ac.__chimeClick = b;
  }
  n.buffer = ac.__chimeClick; hp.type = "highpass"; hp.frequency.value = 3000;
  ng.gain.setValueAtTime(0.25, t); ng.gain.setTargetAtTime(0, t, 0.004);
  n.connect(hp); hp.connect(ng); ng.connect(out); n.start(t); n.stop(t + 0.05);
  setTimeout(() => { try { p.disconnect(); out.disconnect(); } catch {} }, (end - ac.currentTime + 0.5) * 1000);
}
// The chime's tubes: seven notes of the current scale, every other degree from the
// root up (a pentatonic: every note), from middle C up to about an octave and a half higher: big, low tubes like a
// deep garden chime (Ronnie's own chimes have low notes; C6 was too shrill)
const CHIME_TUBES = 7;
// Higher tubes ring softer: the top one at half the level of the lowest
const tubeVol = (i, n) => 1 - 0.5 * i / Math.max(1, n - 1);
function chimeTubes(st) {
  const semis = st.sel ? toSemis(st.sel.pattern) : [0, 2, 4, 7, 9], L = semis.length, out = [];
  for (let k = 0; k < CHIME_TUBES; k++) {
    const d = L <= 5 ? k : 2 * k, semi = semis.at(d % L) + 12 * Math.floor(d / L);
    out.push(st.aRef * 2 ** ((60 + OFFS[st.rootIdx] - 69) / 12) * tunedRatio(semi, st.tuning));
  }
  return out;
}

// A Tempest station's lightning strike: a roll of thunder on the chime's bus (so it
// still sounds with only the chime). Nearer = louder, brighter and sharper; far = a
// low, slow rumble. The station reports a strike after it happens, so this is the
// strike's sound, not a forecast of it.
function thunderRoll(ac, km, energy = 0) {
  const t = ac.currentTime + 0.05, near = Math.min(1, Math.max(0.08, 1 - km / 40));
  if (!ac.__thunderNoise) {   // 9 s of brown noise, made once
    const len = Math.floor(ac.sampleRate * 9), b = ac.createBuffer(1, len, ac.sampleRate), d = b.getChannelData(0);
    let x = 0; for (let i = 0; i < len; i++) { x = 0.995 * x + (Math.random() * 2 - 1) * 0.1; d[i] = x; }
    let m = 0; for (let i = 0; i < len; i++) m = Math.max(m, Math.abs(d[i])); for (let i = 0; i < len; i++) d[i] /= m;
    ac.__thunderNoise = b;
  }
  const n = ac.createBufferSource(), lp = ac.createBiquadFilter(), g = ac.createGain(), p = ac.createStereoPanner();
  n.buffer = ac.__thunderNoise; lp.type = "lowpass"; lp.frequency.value = 140 + 760 * near;
  p.pan.value = (Math.random() * 2 - 1) * 0.5;
  const peak = 0.55 * near * (0.8 + 0.4 * Math.min(1, energy / 5000)), atk = 0.03 + 0.7 * (1 - near), len = 4 + 4 * (1 - near);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + atk);
  let tt = t + atk;
  for (let k = 0; k < 4; k++) { tt += len / 6 * (0.6 + 0.8 * Math.random()); g.gain.setTargetAtTime(peak * (0.25 + 0.5 * Math.random()) * (1 - k / 5), tt, 0.3); }
  g.gain.setTargetAtTime(0, tt + 0.3, len / 5);
  n.connect(lp); lp.connect(g); g.connect(p); p.connect(chimeBus(ac));
  n.start(t); n.stop(t + 9);
  setTimeout(() => { try { p.disconnect(); } catch {} }, 9500);
}
// Rain at a Tempest station: a soft rain wash on the chime's bus, fading in and out over ~6 s
function rainBed(ac, on) {
  if (!ac || !!ac.__rain === on) return;
  const t = ac.currentTime;
  if (on) {
    const len = Math.floor(ac.sampleRate * 4), b = ac.createBuffer(2, len, ac.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; }
    const n = ac.createBufferSource(), hp = ac.createBiquadFilter(), lp = ac.createBiquadFilter(), g = ac.createGain();
    n.buffer = b; n.loop = true; hp.type = "highpass"; hp.frequency.value = 1200; lp.type = "lowpass"; lp.frequency.value = 7000;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.03, t + 6);
    n.connect(hp); hp.connect(lp); lp.connect(g); g.connect(chimeBus(ac)); n.start(t);
    ac.__rain = { n, g };
  } else {
    const r = ac.__rain; ac.__rain = null;
    r.g.gain.cancelScheduledValues(t); r.g.gain.setValueAtTime(r.g.gain.value, t); r.g.gain.linearRampToValueAtTime(0, t + 6);
    r.n.stop(t + 6.2); setTimeout(() => { try { r.g.disconnect(); } catch {} }, 6500);
  }
}

// Lean the mix toward where the wind comes from, gliding over ~20 s
function windLean(ac, v) {
  const p = ac?.__windPan?.pan;
  if (!p || Math.abs(p.value - v) < 0.005 && v === 0) return;
  p.cancelScheduledValues(ac.currentTime); p.setTargetAtTime(v, ac.currentTime, 7);
}

// Recorder: an AudioWorklet copies the master output (stereo, float) to the
// page in ~4096-frame chunks; on stop they are written out as a 24-bit WAV.
const REC_WORKLET = `
class ChloeRec extends AudioWorkletProcessor {
  constructor() { super(); this.L = []; this.R = []; this.n = 0; }
  process(inputs) {
    const ch = inputs[0];
    if (ch && ch.length) {
      this.L.push(ch[0].slice()); this.R.push((ch[1] || ch[0]).slice()); this.n += ch[0].length;
      if (this.n >= 4096) { this.port.postMessage([this.L, this.R]); this.L = []; this.R = []; this.n = 0; }
    }
    return true;
  }
}
registerProcessor("chloe-rec", ChloeRec);`;

// The recorder lives in its own AudioContext, because Chloe swaps its playback
// context every couple of minutes. Each playback context's master output is
// bridged in through a MediaStream (attach), so takes run across the swaps and
// the overlap of old and new context records just as it sounds.
async function startRecorder(ac) {
  const rc = new AudioContext({ sampleRate: ac.sampleRate });
  const url = URL.createObjectURL(new Blob([REC_WORKLET], { type: "application/javascript" }));
  await rc.audioWorklet.addModule(url);
  if (rc.state === "suspended") await rc.resume();
  const node = new AudioWorkletNode(rc, "chloe-rec", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: "explicit" });
  const L = [], R = [];
  node.port.onmessage = (e) => { L.push(...e.data[0]); R.push(...e.data[1]); };
  const mute = rc.createGain(); mute.gain.value = 0;   // keeps the node pulled by the graph
  node.connect(mute); mute.connect(rc.destination);
  const taps = [];
  const attach = (pac) => {
    masterOut(pac);
    const dest = pac.createMediaStreamDestination();
    pac.__masterTap.connect(dest);
    const src = rc.createMediaStreamSource(dest.stream);
    src.connect(node);
    taps.push({ pac, dest, src });
  };
  attach(ac);
  return {
    attach,
    stop() {
      taps.forEach(t => { try { t.pac.__masterTap.disconnect(t.dest); } catch {} t.src.disconnect(); });
      node.port.onmessage = null;
      rc.close();
      return encodeWav24(L, R, rc.sampleRate);
    },
  };
}

function encodeWav24(Lc, Rc, sr) {
  const frames = Lc.reduce((a, c) => a + c.length, 0);
  const data = frames * 6, buf = new ArrayBuffer(44 + data), v = new DataView(buf);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + data, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 6, true); v.setUint16(32, 6, true); v.setUint16(34, 24, true);
  str(36, "data"); v.setUint32(40, data, true);
  let o = 44;
  const put = (x) => {
    const s = Math.max(-1, Math.min(1, x)), n = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff);
    v.setUint8(o, n & 255); v.setUint8(o + 1, (n >> 8) & 255); v.setUint8(o + 2, (n >> 16) & 255); o += 3;
  };
  for (let c = 0; c < Lc.length; c++) {
    const l = Lc[c], r = Rc[c];
    for (let i = 0; i < l.length; i++) { put(l[i]); put(r[i]); }
  }
  return new Blob([buf], { type: "audio/wav" });
}

function synthKick(ac, vol, an) {
  const osc = ac.createOscillator(), g = ac.createGain();
  const now = ac.currentTime;
  osc.type = "sine";
  osc.frequency.setValueAtTime(150, now);
  osc.frequency.exponentialRampToValueAtTime(40, now + 0.08);
  g.gain.setValueAtTime(0.8 * vol, now);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
  osc.connect(g); g.connect(masterOut(ac)); if (an) g.connect(an);
  osc.start(now); osc.stop(now + 0.25);
  setTimeout(() => { try { osc.disconnect(); g.disconnect(); } catch {} }, 800);
}

function synthSnare(ac, vol, an) {
  const buf = ac.createBuffer(1, ac.sampleRate * 0.12, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = ac.createBufferSource(); src.buffer = buf;
  const filt = ac.createBiquadFilter(); filt.type = "highpass"; filt.frequency.value = 1500;
  const g = ac.createGain(); const now = ac.currentTime;
  g.gain.setValueAtTime(0.35 * vol, now);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
  src.connect(filt); filt.connect(g); g.connect(masterOut(ac)); if (an) g.connect(an);
  src.start(now); src.stop(now + 0.12);
  setTimeout(() => { try { src.disconnect(); filt.disconnect(); g.disconnect(); } catch {} }, 700);
}

function synthHat(ac, vol, an) {
  const buf = ac.createBuffer(1, ac.sampleRate * 0.05, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = ac.createBufferSource(); src.buffer = buf;
  const filt = ac.createBiquadFilter(); filt.type = "highpass"; filt.frequency.value = 8000;
  const g = ac.createGain(); const now = ac.currentTime;
  g.gain.setValueAtTime(0.12 * vol, now);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
  src.connect(filt); filt.connect(g); g.connect(masterOut(ac)); if (an) g.connect(an);
  src.start(now); src.stop(now + 0.05);
  setTimeout(() => { try { src.disconnect(); filt.disconnect(); g.disconnect(); } catch {} }, 600);
}

// sub = fraction of a quarter note per step; sw = swing ratio (0 = straight, 1/3 = triplet swing)
// loop entries: [kick, snare, hat]  — keyed by the same rhythm names used in ARP_RHYTHM_PATS
const BEAT_PATTERNS = {
  even:   { sub: 0.5,  sw: 0,    loop: [[1,0,1],[0,0,1],[0,1,1],[0,0,1],[1,0,1],[0,0,1],[0,1,1],[0,0,1]] },
  swing:  { sub: 0.5,  sw: 1/3,  loop: [[1,0,1],[0,0,1],[0,1,1],[0,0,1],[1,0,1],[0,0,1],[0,1,1],[0,0,1]] },
  gallop: { sub: 0.5,  sw: 0,    loop: [[1,0,1],[1,0,1],[0,1,1],[0,0,1],[1,0,1],[1,0,1],[0,1,1],[0,0,1]] },
  waltz:  { sub: 1.0,  sw: 0,    loop: [[1,0,1],[0,1,1],[0,0,1]] },
  clave:  { sub: 0.25, sw: 0,    loop: [[1,0,0],[0,0,0],[0,0,0],[1,0,0],[0,0,0],[0,0,0],[1,0,0],[0,0,0],[0,0,0],[0,0,0],[1,0,0],[0,0,0],[1,0,0],[0,0,0],[0,0,0],[0,0,0]] },
};

// Main families (no 3-semitone cluster) keep their ids; "outside" families
// (3-8 notes WITH a cluster) are appended after them as x-<pfx>-<k> so the
// main ids never shift.
function buildFamilies() {
  const test = { id: "x-tet-qt", n: 4, canon: S24.QUARTER_TEST, modes: [S24.QUARTER_TEST], outside: true, test: true };
  return [...buildFamilySet(false), ...buildMaqamFamilies(), ...buildTurkFamilies(), ...buildRealFamilies(), ...buildByzFamilies(), ...buildFamilySet(true), test];
}

// 12-note families: Chloe3's generator over 12-bit patterns, lifted to 24 steps.
const rot12 = (p, n) => ((p >>> n) | (p << (12 - n))) & 0xfff;
const triple12 = (p) => hasTriple(up12(p));
function buildFamilySet(outside) {
  const seen = new Map();
  for (let p = 1; p < 4096; p += 2) {
    const n = bitCt(p);
    // Chloe's main rule (no 3 semitones in a row) allows at most 8 notes; every
    // 9-12 note scale has a cluster, so those exist only as outside scales
    if (n < 3 || n > (outside ? 12 : 8) || triple12(p) !== outside) continue;
    let canon = p;
    for (let s = 1; s < 12; s++) {
      const r = rot12(p, s);
      if ((r & 1) && r < canon) canon = r;
    }
    if (!seen.has(canon)) {
      const ms = new Set();
      for (let s = 0; s < 12; s++) {
        const r = rot12(p, s);
        if (r & 1) ms.add(up12(r));
      }
      seen.set(canon, { n, modes: [...ms].sort((a, b) => bright(b) - bright(a)) });
    }
  }
  const pfx = { 3: "tri", 4: "tet", 5: "pen", 6: "hex", 7: "hep", 8: "oct", 9: "non", 10: "dec", 11: "hen", 12: "dod" };
  const cnt = {};
  return [...seen.entries()]
    .sort(([a, { n: na }], [b, { n: nb }]) => na - nb || a - b)
    .map(([canon, { n, modes }]) => {
      cnt[n] = (cnt[n] || 0) + 1;
      return { id: `${outside ? "x-" : ""}${pfx[n]}-${cnt[n]}`, n, canon: up12(canon), modes, outside };
    });
}

// Turkish makam families: exact pitches in commas, rotated over 53.
function buildTurkFamilies() {
  return S24.TURK_SEEDS.map((seed, k) => {
    const modes = S24.turkRotations(seed.pos).sort((a, b) => bright(b) - bright(a));
    return { id: `trk-${k + 1}`, n: seed.pos.length, canon: modes[0], modes, outside: false, turkish: true };
  });
}

// Real-intonation families: scales that exist only in cents (just, Pythagorean,
// the overtone series, Shur as played), each with its rotations.
function buildRealFamilies() {
  return S24.REAL_SEEDS.map((seed, k) => {
    const modes = S24.realRotations(seed.id).sort((a, b) => bright(b) - bright(a));
    return { id: `rel-${k + 1}`, n: seed.cents.length, canon: seed.id, modes, outside: false, real: true };
  });
}

// Byzantine families: 72 moria, rotated in whole moria (exact IDs).
function buildByzFamilies() {
  return S24.BYZ_SEEDS.map((seed, k) => {
    const modes = S24.byzRotations(seed.pos).sort((a, b) => bright(b) - bright(a));
    return { id: `byz-${k + 1}`, n: seed.pos.length, canon: modes[0], modes, outside: false, byz: true };
  });
}

// Maqam families: each catalogue seed and its rotations over 24 steps.
function buildMaqamFamilies() {
  return S24.MAQAM_SEEDS.map((seed, k) => {
    const p = S24.fromSteps(seed.steps);
    const modes = [...new Set(S24.toSteps(p).map(i => rot24(p, i)))].sort((a, b) => bright(b) - bright(a));
    return { id: `maq-${k + 1}`, n: modes.length ? bitCt(p) : 0, canon: p, modes, outside: false, maqam: true };
  });
}

/* ═══════════════════════════════════════════════════════
   INSTRUMENT SYNTHESIS ENGINE
═══════════════════════════════════════════════════════ */

// Build a synthetic reverb impulse response
function makeImpulse(ac, duration, decay) {
  const sr = ac.sampleRate, len = sr * duration;
  const buf = ac.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++)
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

// Cathedral-style impulse for the orchestra: 50 ms pre-delay, a few early
// reflections, then a tail falling 60 dB over `rt60` s that darkens as it
// decays (one-pole low-pass closing over time). Unit energy per channel, so
// the wet level is set by the gain after it.
function makeHall(ac, rt60 = 6, pre = 0.05) {
  const sr = ac.sampleRate, len = Math.floor(sr * (pre + rt60 * 1.2));
  const buf = ac.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = Math.floor(pre * sr); i < len; i++) {
      const t = i / sr - pre;
      const a = 0.1 + 0.85 * Math.min(1, t / rt60);   // damping closes over time
      lp += (1 - a) * ((Math.random() * 2 - 1) - lp);
      d[i] = lp * 10 ** (-3 * t / rt60);
    }
    for (let k = 0; k < 6; k++) {                        // early reflections
      const i = Math.floor((pre + 0.008 + Math.random() * 0.07) * sr);
      d[i] += (Math.random() < 0.5 ? -1 : 1) * (0.6 - k * 0.08);
    }
    let e = 0; for (let i = 0; i < len; i++) e += d[i] * d[i];
    const g = 1 / Math.sqrt(e); for (let i = 0; i < len; i++) d[i] *= g;
  }
  return buf;
}

// Dissonance of a pitch set: average clash over every pair of notes
// (half step / major 7th 1, tritone 0.6, whole step / minor 7th 0.25).
// Across Chloe's families: major 0.18, Phrygian Dom. 0.24, octatonic 0.26,
// outside-scale median 0.30. Mapped 0.20 → 0 (calm) .. 0.33 → 1 (urgent).
const CLASH = { 1: 1, 11: 1, 6: 0.6, 2: 0.25, 10: 0.25 };
// Clash for an interval in semitones; a quarter tone takes the rougher neighbour
// (Turkish comma intervals are first rounded to the nearest quarter tone: an 8-comma 2nd is a neutral 2nd, not a semitone)
const clashOf = (d) => { d = Math.round(d * 2) / 2; return Number.isInteger(d) ? CLASH[d % 12] || 0 : Math.max(CLASH[Math.floor(d)] || 0, CLASH[Math.ceil(d) % 12] || 0); };
const tensionOf = (semis) => {
  const pcs = [...new Set(semis.map(x => ((x % 12) + 12) % 12))];
  let sum = 0, n = 0;
  for (let i = 0; i < pcs.length; i++)
    for (let j = i + 1; j < pcs.length; j++) { sum += clashOf((pcs[j] - pcs[i] + 12) % 12); n++; }
  return n ? Math.min(1, Math.max(0, (sum / n - 0.2) / 0.13)) : 0;
};

// Breakbeat patterns for the sampled LinnDrum (LM-2) kit: 16 steps per bar,
// step → velocity. k kick, s snare, g ghost snare, h closed hat, o open hat.
const BREAKS = {
  // New wave (1980-86): kick on 1 and 3 with a push before 3, a huge gated
  // snare + clap on 2 and 4, driving 16th hats, an open hat into the bar
  newwave: { k: { 0: 118, 8: 112, 10: 78 }, s: { 4: 120, 12: 124 }, g: {},
             h: Object.fromEntries([...Array(16).keys()].map(i => [i, i % 2 ? 40 : 70])), o: { 14: 52 } },
  // Big-beat break: kick on 1 and the "and" of 3, ghosted snares between
  break: { k: { 0: 120, 10: 110 }, s: { 4: 115, 12: 118 }, g: { 7: 34, 9: 30, 15: 40 },
           h: { 0: 72, 2: 48, 4: 66, 6: 48, 8: 72, 10: 48, 12: 66 }, o: { 14: 70 } },
  // Driving: busier kick, 16th hats
  drive: { k: { 0: 120, 3: 88, 8: 115, 10: 98 }, s: { 4: 118, 12: 118 }, g: { 14: 36 },
           h: Object.fromEntries([...Array(16).keys()].map(i => [i, i % 2 ? 44 : 74])), o: {} },
  // Heavy half-time: one big snare on beat 3
  heavy: { k: { 0: 127, 6: 100, 10: 110 }, s: { 8: 127 }, g: { 13: 32 },
           h: { 0: 64, 2: 44, 4: 60, 6: 44, 8: 64, 10: 44, 12: 60, 14: 44 }, o: {} },
  // Fusion (in the spirit of the Shrapnel-era session players, Atma Anur and
  // co.): syncopated kick, ghost notes only where kick and snare aren't (one
  // limb at a time, linear), ride instead of hats, hi-hat foot on 2 and 4.
  // Played by fusionStep below: group accents, linear tom fills, cross-stick
  // when calm, a little human looseness.
  fusion: { k: { 0: 116, 6: 82, 10: 104, 13: 70 }, s: { 4: 110, 12: 114 }, g: { 2: 26, 7: 30, 9: 24, 11: 28, 15: 34 },
            r: { 0: 86, 2: 54, 4: 76, 6: 54, 8: 86, 10: 54, 12: 76, 14: 54 }, h: {}, o: {} },
};
// Downtempo and hand drums, in the spirit of '90s downtempo (Enigma, Deep
// Forest): swung 16ths, laid back, played half-time above 120 BPM. Each
// voice maps step → velocity. downtempo: kick/snare/clap groove with a big
// room snare, shaker, tambourine and congas woven through; hand: no kit,
// congas, shaker and tambourine over a low tom pulse. No crash cymbals.
const WORLD = {
  downtempo: {
    kick: { 0: 122, 7: 88, 10: 112 }, "snare-m": { 4: 116, 12: 120 }, clap: { 4: 64, 12: 70 },
    "hhclosed-short": { 0: 46, 2: 36, 4: 46, 6: 36, 8: 46, 10: 36, 12: 46, 14: 40 },
    cabasa: { 1: 26, 3: 30, 5: 26, 7: 30, 9: 26, 11: 30, 13: 26, 15: 32 },
    tambourine: { 12: 40 }, "conga-h": { 3: 52, 11: 58 }, "conga-m": { 6: 56, 14: 50 }, "conga-l": { 15: 48 },
  },
  hand: {
    "tom-ll": { 0: 92 }, "tom-l": { 10: 68 },
    "conga-ll": { 0: 78, 10: 62 }, "conga-l": { 7: 58, 15: 54 }, "conga-m": { 4: 70, 12: 74 },
    "conga-h": { 2: 52, 6: 44, 11: 60, 14: 48 },
    cabasa: { 0: 34, 1: 22, 2: 30, 3: 22, 4: 34, 5: 22, 6: 30, 7: 22, 8: 34, 9: 22, 10: 30, 11: 22, 12: 34, 13: 22, 14: 30, 15: 24 },
    tambourine: { 4: 36, 12: 40 },
  },
  // Brushes, as near as the kit gets: a soft shaker swirl rising and falling
  // through each beat for the sweep, a quiet cross-stick tap (plus a breath
  // of snare in the room) on 2 and 4, a feathered kick. For sleep.
  brushes: {
    cabasa: Object.fromEntries([...Array(16).keys()].map(i => [i, [30, 20, 25, 18][i % 4]])),
    "stick-l": { 4: 38, 12: 40 }, "snare-l": { 4: 18, 12: 20 },
    hhclosed: { 4: 20, 12: 22 }, kick: { 0: 52, 10: 38 },
  },
  // Shaman: a deep frame drum's steady pulse, the heartbeat "da-DUM" leading
  // into each bar, the iron pendants jingling softly on every stroke
  // (tambourine + shaker). Tension doubles it to 8ths, the trance speeding up.
  // Desert (daf / bendir, as under a duduk in a desert film score): a deep
  // "dum" on the one, a softer one later, crisp rim "teks", the jingles barely
  // there. Sparse, so the melody and its silences carry the music.
  desert: {
    frame: { 0: 104, 8: 70, 11: 56 }, tek: { 6: 58, 12: 66, 14: 40 },
    tambourine: { 6: 18, 12: 22 },
  },
  // Jungle: log drums (tuned, in worldStep) over a shaker in 8ths, a deep
  // conga on the one and a few answering ones
  jungle: {
    cabasa: { 0: 30, 2: 22, 4: 28, 6: 22, 8: 30, 10: 22, 12: 28, 14: 24 },
    "conga-ll": { 0: 84, 10: 62 }, "conga-m": { 7: 50, 15: 46 },
  },
  // Temple: the wooden fish (mokugyo) keeping the chant's time (in worldStep)
  temple: {},
  shaman: {
    frame: { 0: 118, 4: 88, 8: 102, 12: 88, 15: 56 }, "frame-edge": { 10: 46 },
    tambourine: { 0: 30, 4: 22, 8: 26, 12: 22 }, cabasa: { 0: 22, 4: 16, 8: 20, 12: 16 },
  },
};
const WORLD_FILL = ["conga-h", "conga-h", "conga-m", "conga-l"];   // last beat of every 4th bar

// Rainstick, synthesized (the LM-2 kit has none): pebbles falling past pins =
// thousands of tiny pings (a short sine dying in a few ms), dense at first then
// thinning out, softened by a one-pole low-pass. Three sticks: deep wood, the
// middle one, and bright glass. The fall drifts across the stereo field, as if
// the stick were tilted past you. A few takes per context so no two sound alike.
const RAIN_STICKS = {
  wood:  { f: [600, 2000],  tau: [0.004, 0.009], rate: [220, 320], lp: 2200 },
  mid:   { f: [1500, 5000], tau: [0.002, 0.006], rate: [380, 540], lp: 3500 },
  glass: { f: [2800, 7000], tau: [0.001, 0.003], rate: [420, 600], lp: 6000 },
};
function makeRainstick(ac, dur, stick = RAIN_STICKS.mid) {
  const sr = ac.sampleRate, n = Math.floor(sr * dur), buf = ac.createBuffer(2, n, sr);
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  const peakRate = stick.rate[0] + Math.random() * (stick.rate[1] - stick.rate[0]);   // pings per second at the densest
  const rise = Math.min(0.18, dur * 0.08);   // a quick shake gets dense fast
  // Pan drift: a sweep of 30-80% of the field, either way, around a centre near the middle
  const mid = 0.35 + Math.random() * 0.3, sweep = (0.3 + Math.random() * 0.5) * (Math.random() < 0.5 ? -1 : 1);
  for (let t = 0; t < dur;) {
    const dens = peakRate * (1 - Math.exp(-t / rise)) * Math.exp(-t / (dur * 0.42)) + 6;
    t += -Math.log(1 - Math.random()) / dens;
    if (t >= dur) break;
    const f = stick.f[0] + Math.random() * (stick.f[1] - stick.f[0]), tau = stick.tau[0] + Math.random() * (stick.tau[1] - stick.tau[0]);
    const a = Math.pow(Math.random(), 2) * (0.5 + 0.5 * Math.exp(-t / dur));
    const pan = Math.min(1, Math.max(0, mid + sweep * (t / dur - 0.5) + (Math.random() - 0.5) * 0.35));
    const s0 = Math.floor(t * sr), len = Math.min(n - s0, Math.floor(tau * 5 * sr));
    const w = 2 * Math.PI * f / sr, d = Math.exp(-1 / (tau * sr));
    for (let k = 0, e = a; k < len; k++, e *= d) {
      const v = e * Math.sin(w * k);
      L[s0 + k] += v * (1 - pan); R[s0 + k] += v * pan;
    }
  }
  const c = Math.exp(-2 * Math.PI * stick.lp / sr);
  let peak = 0;
  for (const ch of [L, R]) {
    let y = 0;
    for (let k = 0; k < n; k++) { y = (1 - c) * ch[k] + c * y; ch[k] = y; peak = Math.max(peak, Math.abs(y)); }
  }
  const fadeN = Math.floor(Math.min(0.4, dur * 0.25) * sr);   // no click at the tail
  for (const ch of [L, R]) for (let k = 0; k < n; k++) ch[k] *= (k > n - fadeN ? (n - k) / fadeN : 1) / (peak || 1);
  return buf;
}

// Ocean waves, synthesized: noise through a low-pass that opens as the wave
// builds and curls (the roar rising), the crash (a thump of low rumble, the
// brightest moment), then the wash running back: the roar closing down while
// the foam fizzes on (high noise, gated in little bursts like bubbles). Left
// and right are separate noise with a little of each in the other: wide but
// whole. size 0-1: how bright the big moment gets.
function makeWave(ac, dur, size) {
  const sr = 24000, n = Math.floor(sr * dur), buf = ac.createBuffer(2, n, sr);   // half rate: half the work, and nothing up there
  const tb = dur * (0.3 + Math.random() * 0.15), top = 700 + 1500 * size;
  const pan = (Math.random() - 0.5) * 0.6;
  const c1 = f => 1 - Math.exp(-2 * Math.PI * f / sr);
  const cRum = c1(110), cHp = c1(2000), cTop = c1(6000);
  for (let c = 0; c < 2; c++) {
    const y = buf.getChannelData(c), side = c ? 1 + pan : 1 - pan;
    let l1 = 0, l2 = 0, r1 = 0, r2 = 0, hl = 0, ft = 0, cf = 0, gate = 0, gt = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      if ((i & 63) === 0) cf = c1(t < tb ? 180 + (top - 180) * (t / tb) ** 2 : 350 + (top - 350) * Math.exp(-(t - tb) / (dur * 0.18)));
      if ((i & 255) === 0) gt = Math.random() ** 3;
      gate += 0.01 * (gt - gate);
      const w = Math.random() * 2 - 1;
      l1 += cf * (w - l1); l2 += cf * (l1 - l2);
      r1 += cRum * (w - r1); r2 += cRum * (r1 - r2);
      hl += cHp * (w - hl); ft += cTop * ((w - hl) - ft);
      const body = t < tb ? (t / tb) ** 1.6 : Math.exp(-(t - tb) / (dur * 0.25));
      const rum = t < tb ? Math.exp(-(tb - t) / 0.3) : Math.exp(-(t - tb) / 0.6);
      const foam = t < tb ? 0.3 * (t / tb) ** 6 : Math.exp(-(t - tb) / (dur * 0.4));
      y[i] = side * (l2 * body * 4 + r2 * rum * 14 + ft * foam * (0.25 + 1.2 * gate));
    }
  }
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  let peak = 0;
  for (let i = 0; i < n; i++) { const a = L[i], b = R[i]; L[i] = a + 0.3 * b; R[i] = b + 0.3 * a; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
  const fi = Math.floor(0.05 * sr), fo = Math.floor(0.6 * sr);
  for (const ch of [L, R]) for (let i = 0; i < n; i++) ch[i] *= (i < fi ? i / fi : 1) * (i > n - fo ? (n - i) / fo : 1) / (peak || 1);
  return buf;
}

// Thunder, synthesized: low rumbling noise (two poles of low-pass), struck by
// a main stroke and 2-6 more rolling after it, each from its own side of the
// sky. Far: darker, a slow swell in. Close: a crack first (a sharp burst of
// mid noise), then the boom. Half rate, like the waves.
function makeThunder(ac, dur, close) {
  const sr = 24000, n = Math.floor(sr * dur), buf = ac.createBuffer(2, n, sr);
  const t0 = close ? 0.02 : 0.3 + Math.random() * 0.5, att = close ? 0.01 : 0.25;
  const strokes = [{ t: t0, a: 1, dec: close ? 1.6 : 2 + Math.random(), pan: (Math.random() - 0.5) * 0.6 }];
  for (let k = 2 + Math.floor(Math.random() * 5); k > 0; k--)
    strokes.push({ t: t0 + 0.3 + Math.random() * dur * 0.45, a: 0.3 + Math.random() * 0.6, dec: 0.8 + Math.random() * 1.8, pan: (Math.random() - 0.5) * 1.4 });
  const c1 = f => 1 - Math.exp(-2 * Math.PI * f / sr), cL = c1(close ? 380 : 170), cC = c1(2200), cC2 = c1(900);
  for (let c = 0; c < 2; c++) {
    const y = buf.getChannelData(c);
    let a1 = 0, a2 = 0, k1 = 0, k2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, w = Math.random() * 2 - 1;
      a1 += cL * (w - a1); a2 += cL * (a1 - a2);
      let env = 0;
      for (const s of strokes) if (t > s.t) { const u = t - s.t; env += s.a * (1 + (c ? s.pan : -s.pan)) * (1 - Math.exp(-u / att)) * Math.exp(-u / s.dec); }
      y[i] = a2 * env * 6;
      if (close && t < 0.6) { k1 += cC * (w - k1); k2 += cC2 * (w - k2); y[i] += (k1 - k2) * Math.exp(-(t - t0 > 0 ? t - t0 : 0) / 0.12) * (t > t0 ? 1.6 : 0); }
    }
  }
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const fo = Math.floor(1 * sr);
  for (const ch of [L, R]) for (let i = 0; i < n; i++) ch[i] *= (i > n - fo ? (n - i) / fo : 1) / (peak || 1);
  return buf;
}

// Hand drums, synthesized (the LM-2's congas are gritty 12-bit samples): a skin
// ringing at its own pitch with a few inharmonic partials (each dying faster
// than the last), the pitch settling down a few percent as the head relaxes,
// and a short slap of filtered noise on the attack. Pitches and pan per drum;
// the hand pattern's toms become a low djembe-style bass tone.
const HAND_DRUMS = {
  "conga-h":  { f: 340, decay: 0.22, slap: 0.5,  pan: 0.35 },
  "conga-hh": { f: 400, decay: 0.18, slap: 0.55, pan: 0.45 },
  "conga-m":  { f: 255, decay: 0.28, slap: 0.4,  pan: 0.1 },
  "conga-l":  { f: 196, decay: 0.34, slap: 0.3,  pan: -0.2 },
  "conga-ll": { f: 150, decay: 0.4,  slap: 0.22, pan: -0.35 },
  "conga-lll":{ f: 120, decay: 0.45, slap: 0.2,  pan: -0.4 },
  "tom-l":    { f: 98,  decay: 0.42, slap: 0.12, pan: -0.15, g: 0.7 },
  "tom-ll":   { f: 72,  decay: 0.55, slap: 0.08, pan: 0, g: 0.7 },
  // Shaman's frame drum: a big, loose skin hit with a felt beater, low and long,
  // and the higher ring of a strike near the rim
  "frame":    { f: 52,  decay: 1.0,  slap: 0.1,  pan: 0, g: 1 },
  "frame-edge": { f: 140, decay: 0.35, slap: 0.35, pan: 0.2, g: 0.45 },
  // Daf / bendir "tek": a crisp strike at the rim
  "tek":      { f: 380, decay: 0.12, slap: 0.6,  pan: 0.25, g: 0.5 },
  // Darbuka (Turkish goblet drum): the deep open "düm" in the centre, the bright
  // ringing "tek" at the rim (strong hand), the softer "ka" (other hand)
  "darb-dum": { f: 92,  decay: 0.38, slap: 0.18, pan: 0,    g: 1 },
  "darb-tek": { f: 560, decay: 0.09, slap: 0.95, pan: 0.2,  g: 0.55 },
  "darb-ka":  { f: 500, decay: 0.06, slap: 0.75, pan: -0.2, g: 0.38 },
  // Samba: the big surdo (primeira, on the 2), the higher one answering on
  // the 1, the tamborim's high crack, the repique
  "surdo":    { f: 58,  decay: 0.7,  slap: 0.15, pan: -0.1, g: 1.1 },
  "surdo-hi": { f: 76,  decay: 0.45, slap: 0.2,  pan: 0.15, g: 0.8 },
  "tamborim": { f: 820, decay: 0.05, slap: 0.9,  pan: 0.35, g: 0.45 },
  "repique":  { f: 420, decay: 0.12, slap: 0.7,  pan: -0.3, g: 0.55 },
  // Bodhrán: the open skin, and the top hand pressing it higher and shorter
  "bodhran":  { f: 95,  decay: 0.25, slap: 0.35, pan: 0, g: 0.85 },
  "bodhran-hi": { f: 165, decay: 0.12, slap: 0.5, pan: 0.1, g: 0.5 },
  // Fire circle: the dunun (the low drum), and two djembes (bass, tone, slap),
  // one each side
  "dunun":    { f: 62,  decay: 0.55, slap: 0.12, pan: 0.05, g: 1 },
  "djembe-b": { f: 75,  decay: 0.3,  slap: 0.15, pan: -0.3, g: 0.9 },
  "djembe-t": { f: 290, decay: 0.16, slap: 0.35, pan: -0.3, g: 0.6 },
  "djembe-s": { f: 420, decay: 0.07, slap: 1,    pan: -0.3, g: 0.55 },
  "djembe2-t": { f: 310, decay: 0.15, slap: 0.35, pan: 0.4, g: 0.55 },
  "djembe2-s": { f: 440, decay: 0.07, slap: 1,    pan: 0.4, g: 0.5 },
};
const HAND_MODES = [[1, 1], [1.52, 0.42], [1.98, 0.22], [2.44, 0.12], [3.02, 0.06]];   // ratio, level
function makeHandDrum(ac, d) {
  const sr = ac.sampleRate, dur = d.decay * 4, n = Math.floor(sr * dur);
  const buf = ac.createBuffer(1, n, sr), y = buf.getChannelData(0);
  const f0 = d.f * (0.985 + Math.random() * 0.03);
  HAND_MODES.forEach(([ratio, lvl], m) => {
    const a = lvl * (0.85 + Math.random() * 0.3), tau = d.decay / (1 + m * 0.9);
    let ph = Math.random() * 0.2;
    for (let k = 0; k < n; k++) {
      const t = k / sr, f = f0 * ratio * (1 + 0.05 * Math.exp(-t / 0.025));
      ph += 2 * Math.PI * f / sr;
      y[k] += a * Math.exp(-t / tau) * Math.sin(ph);
    }
  });
  // Slap: noise through a resonant band-pass ~2.2 kHz, ~6 ms
  const w = 2 * Math.PI * 2200 / sr, q = 2.5, al = Math.sin(w) / (2 * q), cw = Math.cos(w);
  const b0 = al / (1 + al), a1 = -2 * cw / (1 + al), a2 = (1 - al) / (1 + al);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let k = 0; k < Math.floor(0.04 * sr); k++) {
    const x = (Math.random() * 2 - 1) * Math.exp(-k / sr / 0.006);
    const v = b0 * x - b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = v;
    y[k] += d.slap * 4.2 * v;
  }
  for (let k = 0; k < 64; k++) y[k] *= k / 64;   // no click at the start
  let peak = 0; for (let k = 0; k < n; k++) peak = Math.max(peak, Math.abs(y[k]));
  for (let k = 0; k < n; k++) y[k] /= peak || 1;
  return buf;
}

// Tabla, synthesized. The dayan (right hand) is tuned to the scale's root, Sa,
// and its black spot (the syahi) makes it ring in near-HARMONIC overtones
// (Raman measured 1:2:3:4:5 in the 1920s), so unlike the congas it has a clear
// pitch and can play the scale. Each stroke weights those harmonics its own
// way: na at the rim brings out the upper ones, tin and tun ring the
// fundamental, ti/ra/ki are fingers muting the syahi (a dry tick). The bayan
// (left hand) is the low drum: ge rings open (the wrist can push its pitch up
// as it sounds), ke is the flat hand, dead. Bols combine them: dha = na + ge,
// dhin = tin + ge. h = harmonic levels, r = mode ratios when not harmonic.
// Real skins split each mode into a pair a hair apart that beat against each
// other (the shimmer), so each partial gets a twin `beat` Hz off. bend = how
// far sharp the hit starts (a loud hit stretches the skin), settling over
// bendT s; the bayan's loose skin bends much more. click = the fingertip's
// broadband tick ahead of the tone. damp = what's left of the drum's previous
// ring when this stroke lands (fingers resting on the skin mute it: ti and ke
// cut it hard but not dead, or a ti-ra-ki-ta leaves a moment of nothing; na's ring finger
// takes most of it, tin and tun lift off).
const TABLA_STROKES = {
  na:  { h: [0.3, 1, 0.75, 0.5, 0.35, 0.18], decay: 0.45, slap: 0.3, slapHz: 4200, click: 0.5, bend: 0.015, bendT: 0.025, beat: 1.6, damp: 0.25, g: 0.8 },
  tin: { h: [1, 0.55, 0.3, 0.15, 0.08],      decay: 0.6,  slap: 0.12, slapHz: 2800, click: 0.3, bend: 0.012, bendT: 0.03, beat: 1.2, damp: 0.5, g: 0.7 },
  tun: { h: [1, 0.3, 0.12, 0.05],            decay: 1.0,  slap: 0.06, slapHz: 2000, click: 0.2, bend: 0.01, bendT: 0.04, beat: 0.8, damp: 0.6, g: 0.75 },
  ti:  { h: [0.6, 0.5, 0.3, 0.1],            decay: 0.03, slap: 0.55, slapHz: 1800, click: 0.6, bend: 0, bendT: 0.02, beat: 0, damp: 0.35, g: 0.45 },
  ge:  { h: [1, 0.3, 0.12], r: [1, 1.58, 2.3], decay: 0.55, slap: 0.08, slapHz: 900, click: 0.25, bend: 0.05, bendT: 0.06, beat: 0.6, damp: 0.4, g: 1 },
  ke:  { h: [1, 0.2], r: [1, 1.58],          decay: 0.03, slap: 0.65, slapHz: 650, click: 0.4, bend: 0.03, bendT: 0.02, beat: 0, damp: 0.4, g: 0.55 },
};
const TABLA_BAYAN = new Set(["ge", "ke"]);
const TABLA_BUILT = { sr: 0, bufs: null };   // the built strokes, kept across AudioContext swaps
function makeTabla(ac, f, d) {
  const sr = ac.sampleRate, dur = Math.max(0.15, d.decay * 3.5), n = Math.floor(sr * dur);
  const buf = ac.createBuffer(1, n, sr), y = buf.getChannelData(0);
  d.h.forEach((lvl, m) => {
    if (!lvl) return;
    const ratio = d.r ? d.r[m] : (m + 1) * (1 + 0.003 * m);   // a hair sharp up high, like the real skin
    const a = lvl * (0.9 + Math.random() * 0.2), tau = d.decay / (1 + m * 0.6);
    // The mode and its twin (lower level, `beat` Hz up, its own slightly longer ring)
    for (const [fr, lv, tu] of d.beat ? [[1, 1, tau], [1 + d.beat * (0.7 + Math.random() * 0.6) / (f * ratio), 0.55, tau * 1.15]] : [[1, 1, tau]]) {
      // Ring and bend as running products (no exp per sample: ~4x faster)
      const w0 = 2 * Math.PI * f * ratio * fr / sr, dec = Math.exp(-1 / (sr * tu)), bdec = Math.exp(-1 / (sr * d.bendT));
      let ph = Math.random() * 2 * Math.PI, env = a * lv, be = d.bend;
      for (let k = 0; k < n; k++) {
        ph += w0 * (1 + be); be *= bdec;
        y[k] += env * Math.sin(ph); env *= dec;
      }
    }
  });
  // The finger's strike: noise through a resonant band-pass, ~5 ms, and a
  // sub-millisecond broadband tick on top (differenced noise, so it's bright)
  const w = 2 * Math.PI * d.slapHz / sr, q = 2.5, al = Math.sin(w) / (2 * q), cw = Math.cos(w);
  const b0 = al / (1 + al), a1 = -2 * cw / (1 + al), a2 = (1 - al) / (1 + al);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, xp = 0;
  for (let k = 0; k < Math.floor(0.03 * sr); k++) {
    const x = (Math.random() * 2 - 1) * Math.exp(-k / sr / 0.005);
    const v = b0 * x - b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = v;
    const c = (Math.random() * 2 - 1) * Math.exp(-k / sr / 0.0006);
    y[k] += d.slap * 4.2 * v + d.click * 1.5 * (c - xp); xp = c;
  }
  for (let k = 0; k < 24; k++) y[k] *= k / 24;
  let peak = 0; for (let k = 0; k < n; k++) peak = Math.max(peak, Math.abs(y[k]));
  for (let k = 0; k < n; k++) y[k] /= peak || 1;
  return buf;
}
// Teental, 16 matras, one per 16th: the clap (tali) on 1, 5 and 13, the wave
// (khali, no bayan) on 9. At 120 BPM that's 8 strokes a second, the alpha-rate
// tabla Jean Millay heard lock both her hemispheres (docs/IDEA_TABLA.md).
const TEENTAL = ["dha", "dhin", "dhin", "dha", "dha", "dhin", "dhin", "dha", "dha", "tin", "tin", "ta", "ta", "dhin", "dhin", "dha"];
const BOLS = { dha: ["na", "ge"], dhin: ["tin", "ge"], tin: ["tin"], ta: ["na"], ti: ["ti"], ra: ["ti"], ki: ["ke"], ge: ["ge"], tun: ["tun"] };
// Tabla tarang bars: the dayan walks the scale (degrees above Sa)
const TARANG = [
  [0, 1, 2, 1, 2, 3, 4, 3, 2, 3, 4, 5, 4, 2, 1, 0],
  [0, 2, 1, 3, 2, 4, 3, 5, 4, 6, 5, 4, 3, 2, 1, 0],
  [0, 0, 1, 2, 4, 4, 2, 1, 0, 1, 2, 4, 5, 4, 2, 0],
];

const BEAT_FAMILY = { break: "kit", drive: "kit", heavy: "kit", downtempo: "world", hand: "world", fusion: "fusion", brushes: "brushes", shaman: "shaman", newwave: "neon", desert: "desert", jungle: "jungle", temple: "temple", samba: "carnival", jig: "celtic", synthwave: "nightdrive", circle: "fire", tabla: "tabla", makam: "makam", gamelan: "gamelan" };

// Linear fills for fusion: one drum per 16th. Short = the last beat of every
// 4th bar; long = the last two beats of every 8th, phrased in 3s across the beat.
const FUSION_FILLS = {
  short: [["snare-h", "tom-h", "tom-m", "kick"], ["tom-hh", "tom-h", "kick", "tom-l"], ["snare-m", "kick", "tom-m", "tom-ll"], ["snare-h", "snare-m", "tom-l", "kick"]],
  long: [["snare-h", "tom-hh", "kick", "tom-h", "tom-m", "kick", "tom-l", "tom-ll"],
         ["tom-hh", "snare-h", "kick", "tom-h", "snare-m", "kick", "tom-m", "kick"],
         ["snare-h", "tom-h", "tom-m", "kick", "tom-l", "tom-ll", "kick", "kick"]],
};

// Tunings, as ratios above the scale root for each semitone. Equal = 2^(n/12).
// just: 5-limit (Zarlino's pure 5/4 thirds). pyth: Pythagorean, built only from
// stacked 3/2 fifths, so 5ths are pure but 3rds come out sharp (81/64).
const TUNINGS = {
  just: [1, 16/15, 9/8, 6/5, 5/4, 4/3, 45/32, 3/2, 8/5, 5/3, 9/5, 15/8],
  pyth: [1, 256/243, 9/8, 32/27, 81/64, 4/3, 729/512, 3/2, 128/81, 27/16, 16/9, 243/128],
};
// Note memory, for "felt" brightness: every played note leaves a trace that grows with
// how long it sounds (and how loud) and fades over MEM_TAU seconds, like the ear's
// short-term memory of pitch. Keyed by absolute pitch class in quarter tones (0..23),
// so it survives key changes. The drone counts as a root held all the time.
const NOTE_MEM = new Map(), MEM_TAU = 3, DRONE_MEM = 1.5;
const memNow = () => performance.now() / 1000;
const memKey = (absSemi) => ((Math.round(absSemi * 2) % 24) + 24) % 24;
const memAt = (k, now = memNow()) => { const e = NOTE_MEM.get(k); return e ? e.w * Math.exp(-(now - e.t) / MEM_TAU) : 0; };
const memAdd = (absSemi, amount) => { const now = memNow(), k = memKey(absSemi); NOTE_MEM.set(k, { w: memAt(k, now) + amount, t: now }); };
// How much brighter (+) or darker (−) a move from scale a to scale b FEELS: each note
// that moves counts its shift in semitones times how strongly the ear holds it, over
// everything the ear holds (a moved note never heard counts for nothing).
const feltShift = (a, b, root, drone) => {
  const A = toSemis(a), B = toSemis(b), now = memNow();
  const has = (L, x) => L.some(y => Math.abs(y - x) < 0.01);
  let num = 0, W = drone ? DRONE_MEM : 0;
  for (const c of A) {
    const w = memAt(memKey(root + c), now);
    W += w;
    if (has(B, c)) continue;
    const fresh = B.filter(y => !has(A, y)), pool = fresh.length ? fresh : B;
    const n = pool.reduce((m, y) => Math.abs(y - c) < Math.abs(m - c) ? y : m, pool[0]);
    let sh = n - c; if (sh > 6) sh -= 12; if (sh < -6) sh += 12;
    num += w * Math.max(-2, Math.min(2, sh));
  }
  return W > 0.05 ? num / W : 0;
};

// Mood, chill (−1) to epic (+1); 0 = neutral (no change). Set from the Studio's MOOD
// slider. It leans everything Auto and the journeys do: tempo, note length, energy
// (how busy drums and orchestra play), reverb, the sounds and the scales' tension.
let MOOD = 0;
// Home tradition (brightness.js TRADITIONS): HOME_N is its home scale's normalized
// brightness, where neutral targets land (Western = Dorian = 0.5: nothing moves)
let HOME = "western", HOME_N = 0.5;
// Slow home (Ronnie, 2026-12-06: "the music itself can set a person's home"; home is
// relative). When on, home drifts toward the brightness of what has been playing: a
// time-weighted average with a 20-minute time constant, seeded from the tradition's
// home, kept between 0.25 and 0.75 so neither side of the ladder collapses. Dorian
// stays 0.5 in the math; only where calm settles moves. Session only (a reload or a
// new tradition starts again from the tradition's home). See docs/SCALE_GROUND_TRUTH.md.
let SLOW_HOME = false, SLOW_N = 0.5;
const SLOW_HOME_TAU = 20 * 60, SLOW_HOME_MIN = 0.25, SLOW_HOME_MAX = 0.75;
const homeN = () => SLOW_HOME ? SLOW_N : HOME_N;
const toHome = (t) => homeRemap(t, homeN());
// Nearest of the seven Greek modes to a normalized brightness (the ones the ear can check)
const GREEK_N = DIATONIC_MODES.map(m => ({ name: m.name, n: normalizedBrightness(m.pattern) }));
const nearestGreek = (n) => GREEK_N.reduce((a, b) => Math.abs(b.n - n) < Math.abs(a.n - n) ? b : a).name;
const moodTempo = (b) => b * (1 + 0.18 * MOOD);

// Resolution (steps per octave) every played pitch is rounded to; set from the
// Studio's RESOLUTION slider. 1200 = exact.
let RESOLUTION = S24.RES_MAX;
const tunedRatioRaw = (semi, tuning) => {
  const r = TUNINGS[tuning];
  if (!r) return 2 ** (semi / 12);
  const pc = ((semi % 12) + 12) % 12;
  if (!Number.isInteger(pc)) return 2 ** (semi / 12);   // quarter tones: equal temperament
  return 2 ** ((semi - pc) / 12) * r[pc];
};
const tunedRatio = (semi, tuning) => {
  const r = tunedRatioRaw(semi, tuning);
  return RESOLUTION >= S24.RES_MAX ? r : 2 ** (S24.quantizeCents(1200 * Math.log2(r), RESOLUTION) / 1200);
};

// Per-sound gain so every instrument/wave plays at about the same loudness
// (measured K-weighted, eighth-note runs C3-C5, levelled to -28 LUFS).
const SOUND_GAIN = { sitar: 4, synlead: 1, choir: 1.05, oohs: 1.86, chant: 0.68, gong: 0.69, tamtam: 0.62, opera: 0.61, saron: 1.1, whistle: 0.4, pan: 0.8, dulcimer: 1, glass: 0.4, chimes: 0.35, shaku: 0.56, hang: 0.5, felt: 0.44, kalimba: 0.33, piano: 0.55, guitar: 5.37, xylo: 3.05, space: 0.8, lute: 1.88, fiddle: 0.78, dx7: 0.52, duduk: 0.36, whale: 0.8, sine: 1.4, triangle: 1.72, square: 1.14, sawtooth: 1.93 };

// Steppe strings slide into a note from the one before (within a 4th, not
// across a rest, not between the notes of one chord)
let lastString = { freq: 0, t: -9 };
const slideFrom = (ac, freq, chance) => {
  const now = ac.currentTime, p = lastString;
  const near = p.freq && now - p.t > 0.03 && now - p.t < 0.8 && Math.abs(12 * Math.log2(freq / p.freq)) <= 5 && Math.abs(12 * Math.log2(freq / p.freq)) > 0.5;
  if (now - p.t > 0.03) lastString = { freq, t: now };
  return near && Math.random() < chance ? p.freq : 0;
};

// Whale song glides from the last whale note, across a rest of up to 2.5 s
// and up to an octave away
let lastWhale = { freq: 0, start: -9, end: -9 };
let lastLead = { freq: 0, end: -9 };   // the synth lead glides from its last note
const shakuWave = ac => ac.__shaku || (ac.__shaku = ac.createPeriodicWave(new Float32Array([0, 0, 0, 0, 0]), new Float32Array([0, 1, 0.25, 0.12, 0.05])));
const whistleWave = ac => ac.__tinw || (ac.__tinw = ac.createPeriodicWave(new Float32Array(6), new Float32Array([0, 1, 0.3, 0.15, 0.06, 0.03])));
const whaleWave = ac => ac.__whale || (ac.__whale = ac.createPeriodicWave(new Float32Array([0, 0, 0, 0, 0, 0]), new Float32Array([0, 1, 0.45, 0.2, 0.1, 0.05])));

// Plucked lute (tovshuur / dombra, the oud family): a Karplus-Strong gut
// string, fractional delay so it stays in tune up high, plucked a sixth of the
// way along (the comb on the pick noise), dying faster on high notes, through
// a wooden body (low resonances, rolled-off top). Two takes per pitch.
const luteCache = new Map();
function luteBuffer(ac, freq) {
  const key = ac.sampleRate + ":" + freq.toFixed(1);
  const takes = luteCache.get(key) || [];
  if (takes.length >= 2) return takes[Math.floor(Math.random() * 2)];
  const sr = ac.sampleRate, T60 = Math.max(0.6, Math.min(2.6, 2.6 * Math.pow(110 / freq, 0.5)));
  const n = Math.floor(sr * Math.min(3, T60 + 0.2)), buf = ac.createBuffer(1, n, sr), y = buf.getChannelData(0);
  const P = sr / freq - 0.5, g = Math.exp(Math.log(0.001) / (freq * T60));
  const N = Math.max(2, Math.round(P)), pick = Math.max(1, Math.round(N / 6));
  const exc = new Float32Array(N + pick);
  let lp = 0;
  for (let i = 0; i < N; i++) { lp += 0.5 * ((Math.random() * 2 - 1) - lp); exc[i] = lp; }
  const at = (k) => { if (k < 0) return 0; const i = Math.floor(k), f = k - i; return y[i] * (1 - f) + (y[i + 1] ?? 0) * f; };
  for (let i = 0; i < n; i++) {
    const e = i < N ? exc[i] - (i >= pick ? exc[i - pick] : 0) : 0;
    y[i] = e + g * 0.5 * (at(i - P) + at(i - P - 1));
  }
  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(y[i]));
  for (let i = 0; i < n; i++) y[i] /= peak || 1;
  const fadeN = Math.floor(0.05 * sr);
  for (let i = n - fadeN; i < n; i++) y[i] *= (n - i) / fadeN;
  takes.push(buf); luteCache.set(key, takes);
  if (luteCache.size > 400) luteCache.delete(luteCache.keys().next().value);
  return buf;
}

// Sampled voices: the General MIDI choir "aah" and voice "ooh", with loop
// points so held notes sustain. Loaded on first use per audio context; until
// they arrive the chant voice sings in their place, on their vowel. Whole MIDI
// notes plus detune in cents, so microtones land exactly.
const VOICE_SF = { choir: "choir_aahs", oohs: "voice_oohs" };
const voiceSfs = new WeakMap();
function voiceSf(ac, inst) {
  let m = voiceSfs.get(ac); if (!m) voiceSfs.set(ac, m = {});
  if (!m[inst]) {
    const out = ac.createGain(); out.gain.value = 10;   // the samples are quiet: ~20 dB under the synths
    const sf = Soundfont(ac, { instrument: VOICE_SF[inst], destination: out, loadLoopData: true });
    const v = m[inst] = { sf, out, ready: false, to: [] };
    Promise.resolve(sf.ready ?? sf.load).then(() => { v.ready = true; }).catch(() => {});
  }
  return m[inst];
}
// Male vowel formants (Hz) from "oo" (0) through "o" (1) to "ah" (2): F1, F2, F3
const VOICE_VOWELS = [[300, 870, 2240], [450, 800, 2600], [730, 1090, 2440]];
const vowelAt = x => { const i = Math.min(1, Math.floor(x)), f = Math.min(1, x - i); return VOICE_VOWELS[i].map((v, k) => v + (VOICE_VOWELS[i + 1][k] - v) * f); };
let lastVoice = { freq: 0, t: -9 };   // the voices glide from their last note

// Tam-tam (the big flat Chinese gong): a hum note under well over a hundred
// uneven overtones. Struck, it starts dark; the energy then climbs into higher and
// higher overtones over a second or two (the bloom) before the long ring-out, the
// highs fading first. Too many partials to run live per note, so each strike is
// rendered once in the background (an OfflineAudioContext, off the main thread) at
// three base pitches, and a note plays the nearest at its exact pitch (playbackRate).
// Until a render is ready, the tuned gong plays instead.
const TAM_BASES = [65, 130, 260], TAM_LEN = { 65: 20, 130: 15, 260: 11 };
const tamCache = new Map();
function tamBuffer(ac, freq) {
  const base = TAM_BASES.reduce((b, x) => Math.abs(Math.log(freq / x)) < Math.abs(Math.log(freq / b)) ? x : b);
  const key = ac.sampleRate + ":" + base;
  const c = tamCache.get(key);
  if (c) return c.buf ? c : null;
  const entry = { base, buf: null };
  tamCache.set(key, entry);
  const sr = ac.sampleRate, len = TAM_LEN[base], oac = new OfflineAudioContext(1, Math.floor(sr * len), sr);
  const out = oac.createGain(); out.connect(oac.destination);
  let seed = base * 7919;   // the same gong every time
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const partial = (f, amp, atk, t60, glide = 0) => {
    if (f > 9000) return;
    const o = oac.createOscillator(), g = oac.createGain();
    o.frequency.setValueAtTime(f * (1 + glide), 0); if (glide) o.frequency.exponentialRampToValueAtTime(f, Math.min(len, 3));
    g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(amp, atk); g.gain.setTargetAtTime(0, atk, t60 / 6.9);
    o.connect(g); g.connect(out); o.start(0); o.stop(len);
  };
  const L = len / 20;   // higher bases ring shorter
  partial(base, 1, 0.012, 24 * L); partial(base * 1.006, 0.6, 0.012, 22 * L);            // the hum, beating slowly
  for (let i = 0; i < 22; i++) partial(base * 1.35 * Math.pow(6 / 1.35, rnd()), 0.35 + 0.3 * rnd(), 0.01 + 0.08 * rnd(), (15 + 9 * rnd()) * L);
  for (let i = 0; i < 45; i++) partial(base * 6 * Math.pow(25 / 6, rnd()), 0.1 + 0.1 * rnd(), 0.25 + 0.9 * rnd(), (9 + 7 * rnd()) * L, 0.004 * rnd());
  for (let i = 0; i < 60; i++) partial(base * 25 * Math.pow(70 / 25, rnd()), 0.035 + 0.04 * rnd(), 0.7 + 1.4 * rnd(), (4.5 + 4.5 * rnd()) * L, 0.008 * rnd());
  // the mallet: a soft, dark thud
  const nb = oac.createBufferSource(); nb.buffer = noiseBuffer(oac, "white");
  const nf = oac.createBiquadFilter(); nf.type = "lowpass"; nf.frequency.value = base * 6;
  const ng = oac.createGain(); ng.gain.setValueAtTime(1.2, 0); ng.gain.setTargetAtTime(0, 0, 0.02);
  nb.connect(nf); nf.connect(ng); ng.connect(out); nb.start(0); nb.stop(0.3);
  oac.startRendering().then(buf => {
    const d = buf.getChannelData(0); let peak = 0;
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
    const k = 0.9 / (peak || 1), fade = Math.floor(sr * 0.5);
    for (let i = 0; i < d.length; i++) d[i] *= k * (i > d.length - fade ? (d.length - i) / fade : 1);
    entry.buf = buf;
  }).catch(() => tamCache.delete(key));
  return null;
}
let tamVoices = [];   // ringing tam-tam strikes: past 4, the oldest is damped

// The duduk: three continuous voices in the audio thread (src/duduk.js via
// src/duduk-worklet.js), one breath per phrase, steered note by note. Loaded
// on first use per audio context; the older synth duduk below plays until
// it's ready (or if the browser has no AudioWorklet).
const dudukNodes = new WeakMap();
const DUDUK_OUT = 1.55;   // output level: matched to the older duduk (measured 2026-11-09)
function dudukWorklet(ac) {
  let d = dudukNodes.get(ac);
  if (!d) {
    d = { node: null, out: null, to: [], voices: [0, 1, 2].map(() => ({ start: -9, end: -9, f: 0 })) };
    dudukNodes.set(ac, d);
    if (ac.audioWorklet) ac.audioWorklet.addModule(dudukWorkletUrl).then(() => {
      d.node = new AudioWorkletNode(ac, "duduk", { numberOfInputs: 0, outputChannelCount: [2] });
      d.out = ac.createGain(); d.out.gain.value = DUDUK_OUT; d.node.connect(d.out);
    }).catch(() => {});
  }
  return d;
}

// Synth sitar state. SITAR is set by the app when the scale or key changes:
// Sa in Hz, the scale (cents), its raga if it is one, the taraf's tuning.
let SITAR = { saHz: 0, cents: [], raga: null, taraf: [] };
let sitarLast = { f: 0, t: -9, start: -9, g: null };
const sitarTaraf = new Map();   // taraf string → its ringing gain
// Rendered strings, least recently used dropped first: "m" = the main string
// (3.8 s), "t" = a sympathetic string (5 s). About 0.7-1 MB each.
const sitarCache = new Map(), SITAR_CACHE = { m: 32, t: 26 };
function sitarBuf(ac, f, kind) {
  const key = kind + ac.sampleRate + ":" + f.toFixed(2);
  let b = sitarCache.get(key);
  if (b) { sitarCache.delete(key); sitarCache.set(key, b); return b; }
  const sr = ac.sampleRate, y = kind === "t" ? renderTarafString(sr, f, 5, 7) : renderString(sr, f, 3.8, { amp: 1, seed: 3 });
  b = ac.createBuffer(1, y.length, sr); b.copyToChannel(y, 0);
  sitarCache.set(key, b);
  const mine = [...sitarCache.keys()].filter(k => k[0] === kind);
  if (mine.length > SITAR_CACHE[kind]) sitarCache.delete(mine[0]);
  return b;
}

function synthNote(ac, freq, vel, instrument, timbre, beatDur, reverbSend, delaySend, analyserSend, out, when = 0) {
  vel *= SOUND_GAIN[instrument || timbre] ?? 1;
  // reverbSend / delaySend / analyserSend: AudioNode or null
  const dest = out || masterOut(ac);
  const nodes = []; // track all created nodes for post-note cleanup
  const mkG = () => { const n = ac.createGain(); nodes.push(n); return n; };
  const mkO = (type) => { const n = ac.createOscillator(); n.type = type; nodes.push(n); return n; };
  const mkF = (type, freq) => { const n = ac.createBiquadFilter(); n.type = type; n.frequency.value = freq; nodes.push(n); return n; };
  const mkB = () => { const n = ac.createBufferSource(); nodes.push(n); return n; };
  const connectOut = (node) => {
    node.connect(dest);
    if (reverbSend) node.connect(reverbSend);
    if (delaySend) node.connect(delaySend);
    if (analyserSend) node.connect(analyserSend);
  };
  const now = Math.max(when, ac.currentTime);
  const cleanup = (dur) => setTimeout(() => nodes.forEach(n => { try { n.disconnect(); } catch {} }), (dur + 0.5 + now - ac.currentTime) * 1000);

  // Sitar: the synth sitar (src/sitar.js): a plucked string with the jawari
  // bridge's buzz, plus the sympathetic strings (taraf) tuned to the scale,
  // which ring when the note matches them. Strings are rendered once per pitch
  // and cached (sitarBuf); the player's pitch moves on top, through
  // playbackRate: the pluck goes a touch sharp and settles, a raga's special
  // notes take their shape (S24.RAGAS shapes, by the direction they're
  // approached from), and now and then a note is pulled (meend) from the last.
  if (instrument === "sitar") {
    const ring = Math.max(1.5, Math.min(beatDur * 4, 3.6));
    const src = mkB(); src.buffer = sitarBuf(ac, freq, "m");
    const g = mkG();
    // A new note on the string stops the last one (unless they start together: a chord)
    if (sitarLast.g && now - sitarLast.start > 0.05) { try { sitarLast.g.gain.setTargetAtTime(0, now, 0.012); } catch {} }
    // The pitch path, [seconds, cents]
    const recent = sitarLast.f && now - sitarLast.t < 2;
    let path = null;
    const r = SITAR.raga;
    if (r && SITAR.saHz) {
      const c = 1200 * Math.log2(freq / SITAR.saHz), pc = ((c % 1200) + 1200) % 1200;
      const n = r.order.find(k => { const d = Math.abs(pc - r.notes[k]); return Math.min(d, 1200 - d) < 25; });
      const sh = n && r.shapes[n], kf = sh && (sh[recent && sitarLast.f > freq ? "down" : "up"] || sh.any);
      if (kf) { const span = Math.min(ring * 0.9, Math.max(0.9, beatDur * 3)); path = kf.map(([k, c2]) => [k * span, c2]); }
    }
    if (!path && recent) {
      const iv = 1200 * Math.log2(sitarLast.f / freq);
      if (Math.abs(iv) > 20 && Math.abs(iv) <= 320 && Math.random() < (beatDur > 0.45 ? 0.3 : 0.1))
        path = [[0, iv], [0.03, iv], [Math.min(0.3, beatDur * 0.6), 0]];
    }
    if (!path) path = [[0, 5], [0.06, 1.5], [0.2, 0]];
    const pr = src.playbackRate;
    pr.setValueAtTime(2 ** (path[0][1] / 1200), now);
    for (const [k, c2] of path.slice(1)) pr.linearRampToValueAtTime(2 ** (c2 / 1200), now + k);
    g.gain.setValueAtTime(vel * 0.5, now);
    g.gain.setTargetAtTime(0, now + ring - 0.25, 0.08);
    src.connect(g); connectOut(g);
    src.start(now); src.stop(now + ring + 0.4);
    // The taraf: each string the note sets ringing; ringing again, its old ring is damped
    for (const ft of SITAR.taraf) {
      const c = tarafCoupling(freq, ft);
      if (c < 0.08) continue;
      const key = ft.toFixed(2), old = sitarTaraf.get(key);
      if (old) { try { old.gain.setTargetAtTime(0, now, 0.05); } catch {} }
      const ts = mkB(), tg = mkG(); ts.buffer = sitarBuf(ac, ft, "t");
      tg.gain.value = 0.16 * vel * c;
      ts.connect(tg); connectOut(tg); ts.start(now); ts.stop(now + 5);
      sitarTaraf.set(key, tg);
    }
    sitarLast = { f: freq, t: now, start: now, g };
    cleanup(5);
    return { start: now, stop: now + ring };
  }

  if (instrument === "piano") {
    const g = mkG();
    const f = mkF("lowpass", 4000);
    [0, 4, -4].forEach(detune => {
      const o = mkO("triangle");
      o.frequency.value = freq; o.detune.value = detune;
      o.connect(g);
    });
    [2, 3].forEach((mult, i) => {
      const o = mkO("sine"); o.frequency.value = freq * mult;
      const og = mkG(); og.gain.value = [0.12, 0.04][i];
      o.connect(og); og.connect(g);
    });
    const dur = Math.min(beatDur * 1.6, 3.2);
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(vel * 0.7, now + 0.006);
    g.gain.setTargetAtTime(vel * 0.22, now + 0.018, 0.07);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    g.connect(f); connectOut(f);
    nodes.filter(n => n instanceof OscillatorNode).forEach(o => { o.start(now); o.stop(now + dur); });
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "guitar") {
    const g = mkG();
    const filt = mkF("bandpass", freq); filt.Q.value = 18;
    const buf = ac.createBuffer(1, ac.sampleRate * 0.04, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src2 = mkB(); src2.buffer = buf;
    src2.connect(filt); filt.connect(g);
    const o = mkO("triangle"); o.frequency.value = freq;
    const og = mkG(); og.gain.value = 0.3;
    o.connect(og); og.connect(g);
    const dur = Math.min(beatDur * 1.2, 2.2);
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(vel * 0.9, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    connectOut(g);
    src2.start(now); src2.stop(now + 0.05);
    o.start(now); o.stop(now + dur);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "whale") {
    // Whale song: a low moan with a few soft harmonics that glides in from the
    // last note (a long, slow slide) or swoops up into pitch; now and then the
    // tail droops or sweeps up as it fades; a slow vowel (a band-pass drifting
    // up and back down) and a slow, shallow vibrato
    const dur = Math.max(0.8, Math.min(beatDur * 1.8, 6));
    const o = mkO("sine"); o.setPeriodicWave(whaleWave(ac));
    const p = lastWhale, gap = now - p.end;
    const from = p.freq && now - p.start > 0.03 && gap < 2.5 && Math.abs(12 * Math.log2(freq / p.freq)) <= 12 ? p.freq : 0;
    if (now - p.start > 0.03) lastWhale = { freq, start: now, end: now + dur };
    if (from && Math.random() < 0.7) { o.frequency.setValueAtTime(from, now); o.frequency.exponentialRampToValueAtTime(freq, now + dur * (0.2 + Math.random() * 0.2)); }
    else if (Math.random() < 0.6) { o.frequency.setValueAtTime(freq * 2 ** (-(3 + Math.random() * 4) / 12), now); o.frequency.exponentialRampToValueAtTime(freq, now + Math.min(0.6, dur * 0.3)); }
    else o.frequency.setValueAtTime(freq, now);
    const tail = Math.random();
    if (tail < 0.35) {
      o.frequency.setValueAtTime(freq, now + dur * 0.65);
      o.frequency.exponentialRampToValueAtTime(freq * 2 ** ((tail < 0.22 ? -(2 + Math.random() * 3) : 3 + Math.random() * 4) / 12), now + dur);
    }
    const vib = mkO("sine"), vibG = mkG(); vib.frequency.value = 2.5 + Math.random();
    vibG.gain.setValueAtTime(0, now); vibG.gain.linearRampToValueAtTime(10, now + Math.min(1, dur * 0.5));
    vib.connect(vibG); vibG.connect(o.detune);
    const lp = mkF("lowpass", 1400), dry = mkG(), bp = mkF("bandpass", 350), wet = mkG();
    bp.Q.value = 1.8; dry.gain.value = 0.6; wet.gain.value = 1.2;
    bp.frequency.setValueAtTime(350, now); bp.frequency.linearRampToValueAtTime(900, now + dur * 0.5); bp.frequency.linearRampToValueAtTime(500, now + dur);
    const g = mkG(), atk = Math.min(0.35, dur * 0.3), rel = Math.min(0.6, dur * 0.35);
    o.connect(lp); lp.connect(dry); dry.connect(g); o.connect(bp); bp.connect(wet); wet.connect(g);
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(vel * 0.75, now + atk);
    g.gain.linearRampToValueAtTime(vel, now + Math.max(atk + 0.01, dur * 0.55));
    g.gain.setValueAtTime(vel, now + dur - rel);
    g.gain.linearRampToValueAtTime(0, now + dur);
    connectOut(g);
    for (const x of [o, vib]) { x.start(now); x.stop(now + dur + 0.02); }
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "duduk" && dudukWorklet(ac).node) {
    const d = dudukWorklet(ac);
    const to = [dest, reverbSend, delaySend, analyserSend].filter(Boolean);
    if (to.length !== d.to.length || to.some((x, i) => x !== d.to[i])) { try { d.out.disconnect(); } catch {} to.forEach(x => d.out.connect(x)); d.to = to; }
    const dur = Math.max(0.35, Math.min(beatDur * 1.7, 4));
    // Which player: one still sounding that didn't start just now (a harmony
    // starts together with the melody), nearest in pitch; else a free one
    const V = d.voices, live = k => V[k].end > now - 0.12 && now - V[k].start > 0.03;
    let k = [0, 1, 2].filter(live).sort((a, b) => Math.abs(Math.log(V[a].f / freq)) - Math.abs(Math.log(V[b].f / freq)))[0];
    if (k === undefined) k = [0, 1, 2].find(j => V[j].end < now - 0.12 && now - V[j].start > 0.03);
    if (k === undefined) k = [0, 1, 2].sort((a, b) => V[a].start - V[b].start)[0];
    const legato = V[k].end > now - 0.12;
    // vel arrives scaled by SOUND_GAIN: undo that for the tone (soft = dark),
    // keep it for the loudness
    const tone = Math.max(0.15, Math.min(1, vel / (SOUND_GAIN.duduk * 0.35)));
    d.node.port.postMessage({ type: "on", v: k, t: now, hz: freq, vel: tone, gain: vel, legato });
    d.node.port.postMessage({ type: "off", v: k, t: now + dur, rel: 0.3 });
    V[k] = { start: now, end: now + dur, f: freq };
    return { start: now, stop: now + dur };
  }

  if (instrument === "duduk") {
    // The older synth duduk (until the voices above have loaded): most notes scoop up into pitch from below, legato ones
    // slide from the last note;
    // a soft breathy attack, long notes swell, vibrato blooms late and slow
    const dur = Math.max(0.35, Math.min(beatDur * 1.7, 4));
    const o = mkO("sine"); o.setPeriodicWave(dudukWave(ac));
    const from = slideFrom(ac, freq, 0.4), r = Math.random();
    if (from) { o.frequency.setValueAtTime(from, now); o.frequency.exponentialRampToValueAtTime(freq, now + 0.1 + Math.random() * 0.08); }
    else if (r < 0.75) { o.frequency.setValueAtTime(freq * 2 ** (-(60 + Math.random() * 70) / 1200), now); o.frequency.exponentialRampToValueAtTime(freq, now + 0.12 + Math.random() * 0.1); }
    else o.frequency.value = freq;
    const vib = mkO("sine"), vibG = mkG(); vib.frequency.value = 4.6 + Math.random() * 0.6;
    vibG.gain.setValueAtTime(0, now); vibG.gain.setValueAtTime(0, now + Math.min(0.3, dur * 0.4));
    vibG.gain.linearRampToValueAtTime(12 + Math.random() * 8, now + Math.min(0.9, dur * 0.8));
    vib.connect(vibG); vibG.connect(o.detune);
    const src = mkG(); src.gain.value = 1; o.connect(src);
    const nb = mkB(); const nbuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.6), ac.sampleRate);
    const nd = nbuf.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    nb.buffer = nbuf; nb.loop = true;
    const nf = mkF("bandpass", 1500); nf.Q.value = 0.8;
    const ng = mkG(); ng.gain.setValueAtTime(0.09, now); ng.gain.setTargetAtTime(0.03, now + 0.05, 0.1);   // breathier at the start
    nb.connect(nf); nf.connect(ng); ng.connect(src);
    const body = dudukBody(ac, src, mkF);
    const g = mkG(), atk = Math.min(0.09, dur * 0.25), rel = Math.min(0.28, dur * 0.35);
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(vel * 0.7, now + atk);
    g.gain.linearRampToValueAtTime(vel * (dur > 1 ? 1 : 0.8), now + Math.max(atk + 0.01, dur * 0.6));   // long notes swell
    g.gain.setValueAtTime(vel * (dur > 1 ? 1 : 0.8), now + dur - rel);
    g.gain.linearRampToValueAtTime(0, now + dur);
    body.connect(g); connectOut(g);
    for (const x of [o, vib, nb]) { x.start(now); x.stop(now + dur + 0.02); }
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if ((instrument === "choir" || instrument === "oohs") && voiceSf(ac, instrument).ready) {
    const v = voiceSf(ac, instrument);
    // One shared output per voice: re-routed when the lead bus changes (orchestra, Endless)
    const to = [dest, reverbSend, delaySend, analyserSend].filter(Boolean);
    if (to.length !== v.to.length || to.some((d, i) => d !== v.to[i])) { try { v.out.disconnect(); } catch {} to.forEach(d => v.out.connect(d)); v.to = to; }
    const dur = Math.max(0.45, Math.min(beatDur * 1.8, 5));
    const m = 69 + 12 * Math.log2(freq / 440), note = Math.round(m);
    // smplr's gain is (velocity/127)², so this keeps vel as a linear level
    v.sf.start({ note, detune: 100 * (m - note), velocity: Math.max(1, Math.min(127, Math.round(127 * Math.sqrt(Math.min(1, vel))))), time: now, duration: dur, ampRelease: 0.45, loop: true });
    lastVoice = { freq, t: now };
    return { start: now, stop: now + dur };
  }

  if (instrument === "chant" || instrument === "choir" || instrument === "oohs") {
    // Chant: a few men singing the line together (the choir and oohs sing this
    // way too, on their own vowel, while their samples load). Each voice a few
    // cents apart with its own vibrato, blooming after the onset, through the
    // formants of a vowel: "oo" when MOOD is chill, "ah" when epic, opening a
    // little through long notes. Notes scoop up into pitch or glide from the last.
    if (instrument !== "chant") vel *= (SOUND_GAIN.chant ?? 1) / (SOUND_GAIN[instrument] ?? 1);
    const nV = instrument === "chant" ? 3 : 5;
    const vx = instrument === "choir" ? 2 : instrument === "oohs" ? 0 : Math.max(0, Math.min(2, 1.1 + 0.8 * MOOD + (Math.random() - 0.5) * 0.5));
    const dur = Math.max(0.45, Math.min(beatDur * 1.8, 5));
    const p = lastVoice, iv = p.freq ? Math.abs(12 * Math.log2(freq / p.freq)) : 99;
    const glide = p.freq && now - p.t > 0.03 && now - p.t < 1 && iv <= 5 && iv > 0.3 && Math.random() < 0.5 ? p.freq : 0;
    if (now - p.t > 0.03) lastVoice = { freq, t: now };
    const scoop = !glide && Math.random() < 0.5 ? freq * 2 ** (-(25 + Math.random() * 35) / 1200) : 0;
    const sum = mkG(); sum.gain.value = 1 / Math.sqrt(nV);
    const oscs = [];
    for (let i = 0; i < nV; i++) {
      const o = mkO("sine"); o.setPeriodicWave(harmWave(ac, 1.0));
      o.detune.value = (i - (nV - 1) / 2) * (nV > 3 ? 5 : 7) + (Math.random() - 0.5) * 4;
      const start = glide || scoop;
      if (start) { o.frequency.setValueAtTime(start, now); o.frequency.exponentialRampToValueAtTime(freq, now + 0.09 + Math.random() * 0.08); }
      else o.frequency.value = freq;
      const vib = mkO("sine"), vg = mkG(); vib.frequency.value = 4.8 + Math.random();
      vg.gain.setValueAtTime(0, now); vg.gain.setValueAtTime(0, now + Math.min(0.25, dur * 0.3));
      vg.gain.linearRampToValueAtTime(10 + Math.random() * 10, now + Math.min(0.8, dur * 0.7));
      vib.connect(vg); vg.connect(o.detune);
      const og = mkG(); og.gain.value = 0.8 + Math.random() * 0.4; o.connect(og); og.connect(sum);
      oscs.push(o, vib);
    }
    // A little breath at the start of the note
    const nb = mkB(); nb.buffer = noiseBuffer(ac, "white"); nb.loop = true;
    const nf = mkF("bandpass", 1800); nf.Q.value = 0.7;
    const ng = mkG(); ng.gain.setValueAtTime(0.05, now); ng.gain.setTargetAtTime(0.008, now + 0.04, 0.08);
    nb.connect(nf); nf.connect(ng); ng.connect(sum); oscs.push(nb);
    const voc = mkG(), v0 = vowelAt(vx), v1 = vowelAt(Math.min(2, vx + 0.3));
    [[1, 80], [0.55, 100], [0.2, 140]].forEach(([gain, bw], k) => {
      const b = mkF("bandpass", v0[k]); b.Q.value = v0[k] / bw;
      if (dur > 1) b.frequency.linearRampToValueAtTime(v1[k], now + dur);
      const bg = mkG(); bg.gain.value = gain * 3; sum.connect(b); b.connect(bg); bg.connect(voc);
    });
    const body = mkF("lowpass", 320), bodyG = mkG(); bodyG.gain.value = 0.3; sum.connect(body); body.connect(bodyG); bodyG.connect(voc);
    const lp = mkF("lowpass", 4200); voc.connect(lp);
    const g = mkG(), atk = Math.min(0.15, dur * 0.3), rel = Math.min(0.3, dur * 0.35);
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(vel * 0.8, now + atk);
    g.gain.linearRampToValueAtTime(vel * (dur > 1 ? 1 : 0.85), now + Math.max(atk + 0.01, dur * 0.6));
    g.gain.setValueAtTime(vel * (dur > 1 ? 1 : 0.85), now + dur - rel);
    g.gain.linearRampToValueAtTime(0, now + dur);
    lp.connect(g); connectOut(g);
    for (const x of oscs) { x.start(now); x.stop(now + dur + 0.02); }
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "tamtam") {
    const t = tamBuffer(ac, freq);
    if (t) {
      const rate = freq / t.base, end = t.buf.duration / rate;
      const src = mkB(); src.buffer = t.buf; src.playbackRate.value = rate;
      const g = mkG(); g.gain.value = vel;
      const lp = mkF("lowpass", 12000);
      src.connect(g); g.connect(lp); connectOut(lp);
      src.start(now); src.stop(now + end);
      tamVoices = tamVoices.filter(v => v.end > now);
      while (tamVoices.length >= 4) {   // a player damps the oldest ring
        const v = tamVoices.shift();
        try { v.g.gain.cancelScheduledValues(now); v.g.gain.setValueAtTime(v.g.gain.value, now); v.g.gain.setTargetAtTime(0, now, 0.5); } catch {}
      }
      tamVoices.push({ g, end: now + end });
      cleanup(end);
      return { start: now, stop: now + end };
    }
    vel *= (SOUND_GAIN.gong ?? 1) / (SOUND_GAIN.tamtam ?? 1);   // still rendering: the tuned gong for now
    instrument = "gong";
  }

  if (instrument === "opera") {
    // Opera gong (Chinese jingluo): struck, its pitch slides. The big one (daluo)
    // drops after the strike, the small one (xiaoluo) rises with a bright "jing";
    // here notes under G3 play the big one, higher ones the small. A few strong
    // uneven partials all sliding together, a hard beater's click, a 1.2-3 s ring.
    const big = freq < 196;
    const cents = (big ? -1 : 1) * (big ? 160 + Math.random() * 80 : 120 + Math.random() * 60);
    const ring = big ? 3 : 1.6;
    const P = big ? [[1, 1, 1], [1.52, 0.45, 0.7], [2.17, 0.4, 0.5], [2.93, 0.25, 0.35], [3.8, 0.15, 0.25], [4.9, 0.08, 0.18]]
                  : [[1, 1, 1], [1.61, 0.5, 0.6], [2.38, 0.35, 0.45], [3.3, 0.2, 0.3], [4.45, 0.12, 0.2]];
    const g = mkG(); g.gain.value = vel;
    const oscs = [], tg = now + 0.03, te = now + (big ? 0.55 : 0.32);
    P.forEach(([r, a, d], i) => {
      if (freq * r > 10000) return;
      const o = mkO("sine"), f = freq * r;
      o.frequency.setValueAtTime(f, now); o.frequency.setValueAtTime(f, tg);
      o.frequency.exponentialRampToValueAtTime(f * 2 ** (cents / 1200), te);
      const pg = mkG();
      pg.gain.setValueAtTime(0, now); pg.gain.linearRampToValueAtTime(a, now + 0.003);
      pg.gain.setTargetAtTime(0, now + 0.003, ring * d / 6.9);
      o.connect(pg); pg.connect(g); oscs.push(o);
    });
    // The beater: a bright click (a hard wooden stick)
    const nb = mkB(); nb.buffer = noiseBuffer(ac, "white");
    const nf = mkF("bandpass", Math.min(6000, freq * 6)); nf.Q.value = 1.2;
    const ng = mkG(); ng.gain.setValueAtTime(big ? 0.4 : 0.6, now); ng.gain.setTargetAtTime(0, now, 0.006);
    nb.connect(nf); nf.connect(ng); ng.connect(g); oscs.push(nb);
    const hp = mkF("highpass", 60); g.connect(hp); connectOut(hp);
    const end = ring + 0.1;
    for (const x of oscs) { x.start(now); x.stop(now + end); }
    cleanup(end);
    return { start: now, stop: now + end };
  }

  if (instrument === "saron") {
    // Saron (gamelan metallophone): a thick bronze bar over a trough, struck with a
    // wooden mallet: a bright clang, the bar's uneven overtones dying fast, the
    // fundamental ringing on, damped by the next note (the player's other hand)
    const ring = Math.max(0.35, Math.min(2.2, beatDur * 1.1));
    const g = mkG(); g.gain.value = vel;
    const oscs = [];
    [[1, 1, 1], [2.92, 0.32, 0.35], [5.6, 0.12, 0.18], [8.8, 0.05, 0.1]].forEach(([r, a, d]) => {
      if (freq * r > 11000) return;
      [-0.6, 0.6].forEach(beat => {
        const o = mkO("sine"); o.frequency.value = freq * r + beat * r;
        const pg = mkG(); pg.gain.setValueAtTime(0, now); pg.gain.linearRampToValueAtTime(a * 0.5, now + 0.002);
        pg.gain.setTargetAtTime(0, now + 0.002, Math.max(0.05, ring * d / 4));
        o.connect(pg); pg.connect(g); oscs.push(o);
      });
    });
    const nb = mkB(); nb.buffer = noiseBuffer(ac, "white");
    const nf = mkF("bandpass", Math.min(7000, freq * 4)); nf.Q.value = 1;
    const ng = mkG(); ng.gain.setValueAtTime(0.3, now); ng.gain.setTargetAtTime(0, now, 0.005);
    nb.connect(nf); nf.connect(ng); ng.connect(g); oscs.push(nb);
    g.gain.setValueAtTime(vel, now + ring * 0.9); g.gain.linearRampToValueAtTime(0, now + ring);   // damped
    connectOut(g);
    for (const x of oscs) { x.start(now); x.stop(now + ring + 0.05); }
    cleanup(ring);
    return { start: now, stop: now + ring };
  }

  if (instrument === "gong") {
    // Tuned gong (a bossed gong, as in the gong circles of Thailand, Burma and
    // Java, or China's yunluo): a soft mallet thump, then a clear fundamental over
    // metal's uneven overtones, the high ones dying first. Each partial is a pair a
    // little apart, so the ring beats slowly, as gongs do. Rings long whatever the
    // tempo, a little shorter up high; it lands a few cents sharp and settles.
    const ring = Math.max(1.6, Math.min(6, 2.2 + beatDur * 2) * Math.min(1, Math.pow(260 / freq, 0.35)));
    const P = [[1, 1, 1], [2.02, 0.28, 0.55], [2.76, 0.3, 0.45], [3.52, 0.16, 0.32], [4.41, 0.11, 0.24], [5.33, 0.07, 0.18], [6.62, 0.05, 0.12]];
    const g = mkG(); g.gain.value = vel;
    const oscs = [];
    P.forEach(([r, a, d], i) => {
      if (freq * r > 9000) return;
      const T = ring * d, beat = 0.4 + Math.random() * 1.4 + i * 0.3;
      [-1, 1].forEach(side => {
        const o = mkO("sine");
        o.frequency.setValueAtTime(freq * r * 2 ** (7 / 1200) + side * beat / 2, now);
        o.frequency.exponentialRampToValueAtTime(freq * r + side * beat / 2, now + 0.35);
        const pg = mkG(), A = a * (side < 0 ? 0.55 : 0.45);
        pg.gain.setValueAtTime(0, now);
        pg.gain.linearRampToValueAtTime(A, now + (i ? 0.004 : 0.012));
        pg.gain.setTargetAtTime(0, now + 0.012, T / 6.9);   // reaches -60 dB at T
        o.connect(pg); pg.connect(g); oscs.push(o);
      });
    });
    // The mallet: a soft padded thump
    const nb = mkB(); nb.buffer = noiseBuffer(ac, "white");
    const nf = mkF("lowpass", Math.min(2000, freq * 3)), ng = mkG();
    ng.gain.setValueAtTime(0.35, now); ng.gain.setTargetAtTime(0, now, 0.012);
    nb.connect(nf); nf.connect(ng); ng.connect(g); oscs.push(nb);
    const lp = mkF("lowpass", 7000); g.connect(lp); connectOut(lp);
    const end = ring + 0.1;
    for (const x of oscs) { x.start(now); x.stop(now + end); }
    cleanup(end);
    return { start: now, stop: now + end };
  }

  if (instrument === "dx7") {
    // DX7 electric piano: a 1:1 FM pair whose brightness (index) falls after
    // the strike, a second carrier a few cents up for the chorus, and the
    // "tine": a 14:1 pair that only clicks for the first few ms
    const dur = Math.min(Math.max(beatDur * 2.4, 0.6), 3.5), g = mkG();
    const pair = (ratio, idx0, idx1, tau, cents, lvl) => {
      const c = mkO("sine"), m = mkO("sine"), mg = mkG(), cg = mkG();
      c.frequency.value = freq; c.detune.value = cents; m.frequency.value = freq * ratio;
      mg.gain.setValueAtTime(idx0 * freq, now); mg.gain.setTargetAtTime(idx1 * freq, now + 0.002, tau);
      m.connect(mg); mg.connect(c.frequency); cg.gain.value = lvl; c.connect(cg); cg.connect(g);
      for (const o of [c, m]) { o.start(now); o.stop(now + dur + 0.02); }
    };
    pair(1, 2.4, 0.35, 0.25, 0, 0.55);
    pair(1, 2, 0.3, 0.3, 7, 0.35);
    pair(14, 1.6, 0, 0.012, 0, 0.18);
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(vel * 0.8, now + 0.003);
    g.gain.setTargetAtTime(vel * 0.35, now + 0.01, 0.35);
    g.gain.setValueAtTime(vel * 0.35 * Math.exp(-(dur - 0.09) / 0.35) + 0.0001, now + dur - 0.08);
    g.gain.linearRampToValueAtTime(0, now + dur);
    connectOut(g);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "lute") {
    const src = mkB(); src.buffer = luteBuffer(ac, freq);
    // A slide (or hammer-on) from the last note: the string starts at the old pitch
    const from = slideFrom(ac, freq, 0.3);
    if (from) { src.playbackRate.setValueAtTime(from / freq, now); src.playbackRate.exponentialRampToValueAtTime(1, now + 0.05 + Math.random() * 0.05); }
    const b1 = mkF("peaking", 210); b1.Q.value = 1.4; b1.gain.value = 7;     // the wooden body
    const b2 = mkF("peaking", 520); b2.Q.value = 2; b2.gain.value = 4;
    const top = mkF("highshelf", 2800); top.gain.value = -8;
    const g = mkG();
    const dur = Math.min(Math.max(beatDur * 2.2, 0.5), src.buffer.duration);
    g.gain.setValueAtTime(vel * 0.9, now);
    g.gain.setValueAtTime(vel * 0.9, now + dur - 0.08);
    g.gain.linearRampToValueAtTime(0, now + dur);
    src.connect(b1); b1.connect(b2); b2.connect(top); top.connect(g); connectOut(g);
    src.start(now); src.stop(now + dur + 0.02);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "fiddle") {
    // Morin khuur, the horsehead fiddle: a bowed string (a saw, softened) with
    // the bow swelling in, horsehair grit (noise around 2.5 kHz following the
    // bow), vibrato that blooms after the attack, a slide in from the last note,
    // through a hollow, nasal body
    const dur = Math.max(0.28, Math.min(beatDur * 1.5, 3.5));
    const atk = Math.min(0.14, dur * 0.3), rel = Math.min(0.25, dur * 0.35);
    const o1 = mkO("sawtooth"), o2 = mkO("sawtooth");
    o1.frequency.value = freq; o2.frequency.value = freq; o2.detune.value = 7;
    const from = slideFrom(ac, freq, 0.55);
    if (from) for (const o of [o1, o2]) { o.frequency.setValueAtTime(from, now); o.frequency.exponentialRampToValueAtTime(freq, now + 0.07 + Math.random() * 0.06); }
    const vib = mkO("sine"); vib.frequency.value = 5 + Math.random() * 0.6;
    const vibG = mkG(); vibG.gain.setValueAtTime(0, now); vibG.gain.linearRampToValueAtTime(16, now + Math.min(0.5, dur * 0.6));
    vib.connect(vibG); vibG.connect(o1.detune); vibG.connect(o2.detune);
    const mixG = mkG(); mixG.gain.value = 0.5; o1.connect(mixG); o2.connect(mixG);
    const nb = mkB(); const nbuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.5), ac.sampleRate);
    const nd = nbuf.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    nb.buffer = nbuf; nb.loop = true;
    const nf = mkF("bandpass", 2500); nf.Q.value = 1.2;
    const ng = mkG(); ng.gain.value = 0.05; nb.connect(nf); nf.connect(ng); ng.connect(mixG);
    const lp = mkF("lowpass", 3200), f1 = mkF("peaking", 330), f2 = mkF("peaking", 1250), dip = mkF("peaking", 700);
    f1.Q.value = 2; f1.gain.value = 6; f2.Q.value = 2.5; f2.gain.value = 5; dip.Q.value = 1.5; dip.gain.value = -5;
    const g = mkG();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(vel * 0.85, now + atk);
    g.gain.setTargetAtTime(vel * 0.7, now + atk, dur * 0.4);           // the bow eases off a little
    g.gain.setValueAtTime(vel * 0.7, now + dur - rel);
    g.gain.linearRampToValueAtTime(0, now + dur);
    mixG.connect(f1); f1.connect(dip); dip.connect(f2); f2.connect(lp); lp.connect(g); connectOut(g);
    for (const o of [o1, o2, vib]) { o.start(now); o.stop(now + dur + 0.02); }
    nb.start(now); nb.stop(now + dur + 0.02);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "synlead") {
    // Synthwave lead: two saws a few cents apart and a quieter one a fifth
    // up, gliding in from the last note when it's close behind, through a
    // low-pass that opens on the attack and settles; vibrato blooms late
    const dur = Math.max(0.15, Math.min(beatDur * 1.1, 3));
    const p = lastLead, from = p.freq && now - p.end < 0.25 && Math.abs(12 * Math.log2(freq / p.freq)) <= 7 ? p.freq : 0;
    lastLead = { freq, end: now + dur };
    const g = mkG(), lp = mkF("lowpass", 2200); lp.Q.value = 2;
    lp.frequency.setValueAtTime(3200, now); lp.frequency.setTargetAtTime(1600, now + 0.01, 0.2);
    const vib = mkO("sine"), vibG = mkG(); vib.frequency.value = 5.2;
    vibG.gain.setValueAtTime(0, now); vibG.gain.setValueAtTime(0, now + 0.25); vibG.gain.linearRampToValueAtTime(dur > 0.5 ? 14 : 0, now + Math.min(dur, 0.7));
    vib.connect(vibG);
    for (const [r, det, a] of [[1, -7, 0.4], [1, 7, 0.4], [1.5, 0, 0.18]]) {
      const o = mkO("sawtooth"), og = mkG(); o.detune.value = det; og.gain.value = a;
      if (from) { o.frequency.setValueAtTime(from * r, now); o.frequency.exponentialRampToValueAtTime(freq * r, now + 0.06); }
      else o.frequency.setValueAtTime(freq * r, now);
      vibG.connect(o.detune); o.connect(og); og.connect(g); o.start(now); o.stop(now + dur + 0.02);
    }
    vib.start(now); vib.stop(now + dur + 0.02);
    const v = mkG();
    v.gain.setValueAtTime(0, now); v.gain.linearRampToValueAtTime(vel, now + 0.02);
    v.gain.setValueAtTime(vel * 0.85, now + Math.max(0.03, dur - 0.12)); v.gain.linearRampToValueAtTime(0, now + dur);
    g.connect(lp); lp.connect(v); connectOut(v);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "whistle") {
    // Tin whistle (in the low register, mellow): quick to speak with a little
    // chiff of air, a breath under it; ornaments: a cut (a flick to the note
    // above for ~25 ms) on some notes, a slide up into others; a light
    // vibrato only on long notes
    const dur = Math.max(0.12, Math.min(beatDur * 0.95, 2.5));
    const o = mkO("sine"); o.setPeriodicWave(whistleWave(ac));
    const r = Math.random();
    if (r < 0.3) { o.frequency.setValueAtTime(freq * 2 ** (3 / 12), now); o.frequency.setValueAtTime(freq, now + 0.025); }
    else if (r < 0.45) { o.frequency.setValueAtTime(freq * 2 ** (-1 / 12), now); o.frequency.exponentialRampToValueAtTime(freq, now + 0.06); }
    else o.frequency.setValueAtTime(freq, now);
    if (dur > 0.6) {
      const vib = mkO("sine"), vibG = mkG(); vib.frequency.value = 5.5;
      vibG.gain.setValueAtTime(0, now); vibG.gain.setValueAtTime(0, now + 0.3); vibG.gain.linearRampToValueAtTime(10, now + Math.min(dur, 0.8));
      vib.connect(vibG); vibG.connect(o.detune); vib.start(now); vib.stop(now + dur + 0.02);
    }
    const tone = mkG(); tone.gain.value = 1; o.connect(tone);
    const nb = mkB(); nb.buffer = (ac.__noise1 || (ac.__noise1 = (() => { const b = ac.createBuffer(1, ac.sampleRate, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; })()));
    nb.loop = true;
    const nf = mkF("bandpass", 3000), ng = mkG(); nf.Q.value = 0.8;
    ng.gain.setValueAtTime(0.15, now); ng.gain.setTargetAtTime(0.035, now + 0.01, 0.03);
    nb.connect(nf); nf.connect(ng); ng.connect(tone);
    const lp = mkF("lowpass", 4500), g = mkG();
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(vel, now + 0.012);
    g.gain.setValueAtTime(vel * 0.85, now + Math.max(0.02, dur - 0.04)); g.gain.linearRampToValueAtTime(0, now + dur);
    tone.connect(lp); lp.connect(g); connectOut(g);
    o.start(now); o.stop(now + dur + 0.02); nb.start(now); nb.stop(now + dur + 0.02);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "pan") {
    // Steel pan: a hammered note field ringing at its fundamental, octave and
    // twelfth (tuned), bright at the strike, a hair sharp until the steel
    // settles, gone in about a second. Long notes are rolled: struck over and
    // over, as a panist holds a note
    const dur = Math.max(0.5, Math.min(beatDur * 1.5, 2.5)), g = mkG();
    [[1, 1, 0.5], [2, 0.55, 0.25], [3, 0.2, 0.12], [4.2, 0.07, 0.05]].forEach(([r, a, tau]) => {
      const o = mkO("sine"), og = mkG();
      o.frequency.setValueAtTime(freq * r * 1.01, now); o.frequency.exponentialRampToValueAtTime(freq * r, now + 0.03);
      og.gain.setValueAtTime(0, now); og.gain.linearRampToValueAtTime(a * 0.5, now + 0.002);
      og.gain.setTargetAtTime(beatDur >= 0.5 ? a * 0.3 : 0, now + 0.002, tau);
      o.connect(og); og.connect(g); o.start(now); o.stop(now + dur + 0.02);
    });
    const lp = mkF("lowpass", 4500), v = mkG();
    v.gain.setValueAtTime(vel, now);
    if (beatDur >= 0.5) for (let k = 1, a = now + 0.09; a < now + dur - 0.12; k++, a += 0.09) {   // the roll
      v.gain.setValueAtTime(vel * 0.55, a - 0.002); v.gain.linearRampToValueAtTime(vel * (0.85 + 0.15 * Math.random()), a + 0.004); v.gain.setTargetAtTime(vel * 0.55, a + 0.006, 0.03);
    }
    v.gain.setTargetAtTime(0, now + dur - 0.12, 0.04);
    g.connect(lp); lp.connect(v); connectOut(v);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "dulcimer") {
    // Hammered dulcimer: each course is two strings a few cents apart (the
    // shimmer), struck with a light hammer (a short bright tick), ringing
    // long through an open, bright body
    const dur = Math.max(1.2, Math.min(3, beatDur * 4)), g = mkG();
    for (const c of [-4, 4]) { const b = mkB(); b.buffer = luteBuffer(ac, freq); b.detune.value = c; b.connect(g); b.start(now); b.stop(now + dur); }
    const nb = mkB(), nbuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.02), ac.sampleRate), nd = nbuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ac.sampleRate * 0.003));
    nb.buffer = nbuf; const nf = mkF("bandpass", 2500), ng = mkG(); ng.gain.value = 0.15;
    nb.connect(nf); nf.connect(ng); ng.connect(g); nb.start(now);
    const shelf = mkF("highshelf", 2000), body = mkF("peaking", 450), v = mkG();
    shelf.gain.value = 3; body.Q.value = 1; body.gain.value = 2;
    v.gain.setValueAtTime(vel, now); v.gain.setValueAtTime(vel, now + dur - 0.1); v.gain.linearRampToValueAtTime(0, now + dur);
    g.connect(body); body.connect(shelf); shelf.connect(v); connectOut(v);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "chimes") {
    // Chimes: a wind chime's metal tube struck by the clapper (the same tube as the Wind
    // journey's chime: bending modes 1 : 2.76 : 5.40 : 8.93, the fundamental a pair a
    // fraction of a Hz apart for the shimmer), plus the clapper's click. It rings on
    // under the next notes, as tubes do; low notes go up an octave (a tube that low is a
    // tubular bell), and higher tubes ring shorter.
    const f0 = freq < 180 ? freq * 2 : freq, ring = Math.pow(700 / f0, 0.35);
    const T0 = Math.min(7 * ring, Math.max(2.5, beatDur * 10)), v = mkG();
    v.gain.value = vel;
    let dur = 0;
    for (const [r, a, d] of CHIME) {
      const f = f0 * r;
      if (f > 15000) continue;
      const T = T0 * d / 7;
      for (const det of r === 1 ? [-0.15, 0.15] : [0]) {
        const o = mkO("sine"), g = mkG(); o.frequency.value = f + det;
        const lvl = r === 1 ? a / 2 : a;
        g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(lvl, now + 0.002); g.gain.setTargetAtTime(0, now + 0.002, T / 4);
        o.connect(g); g.connect(v); o.start(now); o.stop(now + T * 1.3);
        dur = Math.max(dur, T * 1.3);
      }
    }
    const nb = mkB(), hp = mkF("highpass", 3000), ng = mkG();
    nb.buffer = (ac.__noise1 || (ac.__noise1 = (() => { const b = ac.createBuffer(1, ac.sampleRate, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; })()));
    ng.gain.setValueAtTime(0.25, now); ng.gain.setTargetAtTime(0, now, 0.004);
    nb.connect(hp); hp.connect(ng); ng.connect(v); nb.start(now); nb.stop(now + 0.05);
    const shelf = mkF("highshelf", 6000); shelf.gain.value = -2;
    v.connect(shelf); connectOut(shelf);
    cleanup(dur);
    return { start: now, stop: now + Math.min(dur, Math.max(beatDur, 1.5)) };
  }

  if (instrument === "glass") {
    // Glass harmonica: a wet glass rim rubbed into sound. Nearly pure, two
    // partials a hair apart (a slow shimmer), a faint octave that blooms in
    // later, a soft swell rather than a strike, a gentle tremor of the finger
    const dur = Math.max(0.8, Math.min(beatDur * 2, 4)), g = mkG();
    for (const det of [-1.5, 1.5]) {
      const o = mkO("sine"); o.frequency.value = freq; o.detune.value = det;
      const og = mkG(); og.gain.value = 0.5; o.connect(og); og.connect(g); o.start(now); o.stop(now + dur + 0.02);
    }
    const o2 = mkO("sine"), o2g = mkG(); o2.frequency.value = freq * 2;
    o2g.gain.setValueAtTime(0, now); o2g.gain.linearRampToValueAtTime(0.12, now + dur * 0.6); o2g.gain.linearRampToValueAtTime(0, now + dur);
    o2.connect(o2g); o2g.connect(g); o2.start(now); o2.stop(now + dur + 0.02);
    const trem = mkO("sine"), tremG = mkG(), tg = mkG(); trem.frequency.value = 5 + Math.random();
    tremG.gain.value = 0.08; tg.gain.value = 1; trem.connect(tremG); tremG.connect(tg.gain); trem.start(now); trem.stop(now + dur + 0.02);
    const atk = Math.min(0.2, dur * 0.25), rel = Math.min(0.6, dur * 0.4), v = mkG();
    v.gain.setValueAtTime(0, now); v.gain.linearRampToValueAtTime(vel, now + atk);
    v.gain.setValueAtTime(vel, now + dur - rel); v.gain.linearRampToValueAtTime(0, now + dur);
    const lp = mkF("lowpass", 5000);
    g.connect(tg); tg.connect(lp); lp.connect(v); connectOut(v);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "shaku") {
    // Shakuhachi: a breathy bamboo flute. Air around the tone (a band at the
    // second harmonic, a wider hiss), stronger as the breath starts, now and
    // then a burst of it (muraiki); most notes bend up into pitch from below
    // (meri to kari), some fall away at the end; the note swells and fades in
    // one breath; a slow, wide head-shake vibrato (yuri) late in long notes
    const dur = Math.max(0.6, Math.min(beatDur * 1.6, 6));
    const o = mkO("sine"); o.setPeriodicWave(shakuWave(ac));
    const r = Math.random(), mura = Math.random() < 0.2;
    if (r < 0.45) { o.frequency.setValueAtTime(freq * 2 ** (-(80 + Math.random() * 70) / 1200), now); o.frequency.exponentialRampToValueAtTime(freq, now + Math.min(0.35, dur * 0.3)); }
    else o.frequency.setValueAtTime(freq, now);
    if (Math.random() < 0.15) { o.frequency.setValueAtTime(freq, now + dur * 0.7); o.frequency.exponentialRampToValueAtTime(freq * 2 ** (-60 / 1200), now + dur); }
    if (dur > 1.2) {
      const vib = mkO("sine"), vibG = mkG(); vib.frequency.value = 4 + Math.random();
      vibG.gain.setValueAtTime(0, now); vibG.gain.setValueAtTime(0, now + dur * 0.45); vibG.gain.linearRampToValueAtTime(18 + Math.random() * 10, now + dur * 0.8);
      vib.connect(vibG); vibG.connect(o.detune); vib.start(now); vib.stop(now + dur + 0.02);
    }
    const tone = mkG(); tone.gain.value = 1; o.connect(tone);
    const nb = mkB(); nb.buffer = (ac.__noise1 || (ac.__noise1 = (() => { const b = ac.createBuffer(1, ac.sampleRate, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; })()));
    nb.loop = true;
    const nf = mkF("bandpass", freq * 2), nf2 = mkF("bandpass", 2200), ng = mkG(), ng2 = mkG(); nf.Q.value = 1.5; nf2.Q.value = 0.7;
    ng.gain.setValueAtTime(mura ? 0.6 : 0.3, now); ng.gain.setTargetAtTime(0.1, now + 0.03, mura ? 0.12 : 0.06);
    ng2.gain.setValueAtTime(mura ? 0.15 : 0.06, now); ng2.gain.setTargetAtTime(0.025, now + 0.03, 0.1);
    nb.connect(nf); nf.connect(ng); ng.connect(tone); nb.connect(nf2); nf2.connect(ng2); ng2.connect(tone);
    const lp = mkF("lowpass", 3000), g = mkG(), atk = mura ? 0.04 : Math.min(0.15, dur * 0.2), rel = Math.min(0.3, dur * 0.3);
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(vel * 0.7, now + atk);
    g.gain.linearRampToValueAtTime(vel, now + Math.max(atk + 0.01, dur * 0.4));
    g.gain.linearRampToValueAtTime(vel * 0.45, now + dur - rel); g.gain.linearRampToValueAtTime(0, now + dur);
    tone.connect(lp); lp.connect(g); connectOut(g);
    o.start(now); o.stop(now + dur + 0.02); nb.start(now); nb.stop(now + dur + 0.02);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "hang") {
    // Handpan: a steel note field tuned to ring at its fundamental, octave and
    // compound fifth, each as two partials a hair apart (the shimmer of the
    // beating), the higher ones dying sooner; struck with the hand: a soft
    // thump, no click; a long ring
    const dur = Math.max(1.5, Math.min(beatDur * 4, 4.5)), g = mkG();
    [[1, 1, 0.45], [2, 0.4, 0.3], [3, 0.16, 0.16]].forEach(([r, a, tau]) => {
      for (const det of [-1.5, 1.5]) {
        const o = mkO("sine"), og = mkG(); o.frequency.value = freq * r; o.detune.value = det;
        og.gain.setValueAtTime(0, now); og.gain.linearRampToValueAtTime(a * 0.5, now + 0.004);
        og.gain.setTargetAtTime(0, now + 0.004, dur * tau);
        o.connect(og); og.connect(g); o.start(now); o.stop(now + dur + 0.02);
      }
    });
    const nb = mkB(), nbuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.05), ac.sampleRate), nd = nbuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ac.sampleRate * 0.012));
    nb.buffer = nbuf; const nf = mkF("lowpass", 300), ng = mkG(); ng.gain.value = 0.25;
    nb.connect(nf); nf.connect(ng); ng.connect(g); nb.start(now);
    const lp = mkF("lowpass", 4000), v = mkG();
    v.gain.setValueAtTime(vel, now); v.gain.setValueAtTime(vel, now + dur - 0.15); v.gain.linearRampToValueAtTime(0, now + dur);
    g.connect(lp); lp.connect(v); connectOut(v);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "felt") {
    // Felt piano: the hammers muffled with felt, the way it's recorded close
    // and quiet: slightly stretched partials, two strings a hair apart, the
    // tone closing quickly from a soft attack to a warm, round body, and the
    // dull thump of the felt
    const dur = Math.max(1, Math.min(beatDur * 2.5, 4)), g = mkG();
    for (const det of [-2, 2]) [[1, 1], [2, 0.35], [3, 0.12], [4, 0.05]].forEach(([h, a]) => {
      const o = mkO("sine"); o.frequency.value = freq * h * (1 + 0.0004 * h * h); o.detune.value = det;
      const og = mkG(); og.gain.value = a * 0.5; o.connect(og); og.connect(g); o.start(now); o.stop(now + dur + 0.02);
    });
    const lp = mkF("lowpass", Math.min(3000, freq * 6)); lp.Q.value = 0.3;
    lp.frequency.setTargetAtTime(Math.max(300, freq * 2), now + 0.01, 0.25);
    const nb = mkB(), nbuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.04), ac.sampleRate), nd = nbuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ac.sampleRate * 0.008));
    nb.buffer = nbuf; const nf = mkF("lowpass", 400), ng = mkG(); ng.gain.value = 0.3;
    nb.connect(nf); nf.connect(ng); nb.start(now);
    const v = mkG();
    v.gain.setValueAtTime(0, now); v.gain.linearRampToValueAtTime(vel, now + 0.008);
    v.gain.setTargetAtTime(vel * 0.45, now + 0.01, 0.15);
    v.gain.setTargetAtTime(0, now + 0.3, dur * 0.35);
    v.gain.setValueAtTime(vel * 0.45 * Math.exp(-(dur - 0.38) / (dur * 0.35)), now + dur - 0.08); v.gain.linearRampToValueAtTime(0, now + dur);
    g.connect(lp); lp.connect(v); ng.connect(v); connectOut(v);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "kalimba") {
    // Kalimba (thumb piano): a metal tine, mostly its fundamental, with the
    // high bright partial (~6x) and the octave dying fast, a soft click of the
    // thumb, through a small wooden box (a low resonance, the top rolled off)
    const dur = Math.max(0.8, Math.min(2.2, beatDur * 3)), g = mkG();
    [[1, 1, dur * 0.45], [2.01, 0.1, 0.25], [5.95, 0.22, 0.06]].forEach(([r, a, tau]) => {
      const o = mkO("sine"), og = mkG(); o.frequency.value = freq * r;
      og.gain.setValueAtTime(0, now); og.gain.linearRampToValueAtTime(a, now + 0.003);
      og.gain.setTargetAtTime(0, now + 0.003, tau);
      o.connect(og); og.connect(g); o.start(now); o.stop(now + dur + 0.02);
    });
    const nb = mkB(), nbuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.02), ac.sampleRate), nd = nbuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ac.sampleRate * 0.004));
    nb.buffer = nbuf; const nf = mkF("bandpass", 1800), ng = mkG(); ng.gain.value = 0.12;
    nb.connect(nf); nf.connect(ng); ng.connect(g); nb.start(now);
    const box = mkF("peaking", 280), lp = mkF("lowpass", 3800); box.Q.value = 1.5; box.gain.value = 4;
    const v = mkG(); v.gain.setValueAtTime(vel, now); v.gain.setValueAtTime(vel, now + dur - 0.05); v.gain.linearRampToValueAtTime(0, now + dur);
    g.connect(box); box.connect(lp); lp.connect(v); connectOut(v);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "xylo") {
    const g = mkG();
    const f = mkF("highpass", 800);
    [1, 2.756, 5.404].forEach((ratio, i) => {
      const o = mkO("sine"); o.frequency.value = freq * ratio;
      const og = mkG(); og.gain.value = [0.7, 0.25, 0.08][i];
      o.connect(og); og.connect(g);
      o.start(now); o.stop(now + 0.9);
    });
    const dur = 0.55;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(vel, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    g.connect(f); connectOut(f);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  if (instrument === "space") {
    const g = mkG();
    const f = mkF("lowpass", 1600);
    const lfo = mkO("sine"); lfo.frequency.value = 0.4;
    const lfoG = mkG(); lfoG.gain.value = 4;
    lfo.connect(lfoG);
    [-8, -3, 3, 8].forEach(d => {
      const o = mkO("sine"); o.frequency.value = freq; o.detune.value = d;
      lfoG.connect(o.frequency);
      const og = mkG(); og.gain.value = 0.28;
      o.connect(og); og.connect(g);
      o.start(now); o.stop(now + 4.0);
    });
    lfo.start(now); lfo.stop(now + 4.0);
    const dur = Math.min(beatDur * 2.5, 4.0);
    const atk = Math.min(beatDur * 0.6, 0.5);
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(vel * 1.1, now + atk);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    g.connect(f); connectOut(f);
    cleanup(dur);
    return { start: now, stop: now + dur };
  }

  // Fallback: raw oscillator (original timbre mode)
  const o = mkO(timbre); o.frequency.value = freq;
  const g = mkG();
  const f = mkF("lowpass", 2400);
  const dur = beatDur * 0.82;
  g.gain.setValueAtTime(0, now);
  g.gain.linearRampToValueAtTime(vel, now + 0.012);
  g.gain.exponentialRampToValueAtTime(0.001, now + dur);
  o.connect(g); g.connect(f); connectOut(f);
  o.start(now); o.stop(now + dur);
  cleanup(dur);
  return { start: now, stop: now + dur };
}

/* ═══════════════════════════════════════════════════════
   SCALE WHEEL COMPONENT
═══════════════════════════════════════════════════════ */

function ScaleWheel({ active, rootOffset, playing, size = 180, K }) {
  const cx = size / 2, cy = size / 2, R = size * 0.4, rDot = size * 0.067;
  const notes = CHROMATIC.map((_, i) => (i + rootOffset) % 12);

  // points for each of the 12 positions (clockwise from top)
  const pt = (i) => {
    const a = (i / 12) * 2 * Math.PI - Math.PI / 2;
    return [cx + R * Math.cos(a), cy + R * Math.sin(a)];
  };

  // polygon of active notes
  const activeIdxs = [];
  for (let i = 0; i < 12; i++) if (active.has(i)) activeIdxs.push(i);
  const poly = activeIdxs.map(i => pt(i).join(",")).join(" ");

  return (
    <svg width={size} height={size} style={{ display: "block", margin: "0 auto", transition: "width .1s, height .1s" }}>
      {/* outer ring */}
      <circle cx={cx} cy={cy} r={R + rDot + 4} fill="none" stroke={K.whBr} strokeWidth="1" />
      <circle cx={cx} cy={cy} r={R - rDot - 4} fill="none" stroke={K.whBr} strokeWidth="1" />

      {/* polygon */}
      {poly && (
        <polygon points={poly}
          fill={K.a + "18"} stroke={K.a} strokeWidth="1.5"
          strokeLinejoin="round" />
      )}

      {/* dots + labels */}
      {Array.from({ length: 12 }, (_, i) => {
        const chromI = notes[i]; // which chromatic note lands at position i
        const isActive = active.has(i);
        const isPlaying = playing === i;
        const [x, y] = pt(i);
        const label = CHROMATIC[(rootOffset + i) % 12];
        return (
          <g key={i}>
            <circle cx={x} cy={y} r={rDot - 1}
              fill={isPlaying ? K.a : isActive ? K.a + "30" : K.wh}
              stroke={isActive ? K.a : K.whBr}
              strokeWidth={isActive ? 1.5 : 1}
            />
            <text x={x} y={y + 0.5} textAnchor="middle" dominantBaseline="middle"
              fontSize={Math.max(6, Math.round(rDot * 0.62))}
              fontFamily="'JetBrains Mono', 'Cascadia Code', 'Fira Code', 'Consolas', monospace"
              fontWeight={isActive ? 600 : 400}
              fill={isPlaying ? "#000" : isActive ? K.a : K.whTxt}>
              {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/* ═══════════════════════════════════════════════════════
   PIANO COMPONENT
═══════════════════════════════════════════════════════ */

const WHITE_KEYS = [0, 2, 4, 5, 7, 9, 11];
const BLACK_KEYS = [{ s: 1, x: 0.67 }, { s: 3, x: 1.67 }, { s: 6, x: 3.67 }, { s: 8, x: 4.67 }, { s: 10, x: 5.67 }];

function Piano({ active, playing, K }) {
  return (
    <div style={{ position: "relative", height: 72, width: "100%", userSelect: "none" }}>
      {WHITE_KEYS.map((s, i) => {
        const on = active.has(s), pl = playing === s;
        return (
          <div key={s} style={{
            position: "absolute", left: `${(i / 7) * 100}%`,
            width: `calc(${100 / 7}% - 2px)`, height: "100%",
            background: pl ? K.a : on ? K.a + "8c" : K.keyW,
            border: `1px solid ${on || pl ? K.a + "b3" : K.keyWBr}`,
            borderRadius: "0 0 5px 5px",
            boxShadow: pl ? `0 0 14px ${K.a}60` : on ? `0 0 5px ${K.a}47` : "none",
            transition: "background .08s, box-shadow .08s",
          }} />
        );
      })}
      {BLACK_KEYS.map(({ s, x }) => {
        const on = active.has(s), pl = playing === s;
        return (
          <div key={s} style={{
            position: "absolute", left: `calc(${(x / 7) * 100}% - 1px)`,
            width: `${(0.6 / 7) * 100}%`, height: "62%",
            background: pl ? K.a : on ? K.a + "88" : K.keyB,
            borderRadius: "0 0 4px 4px", zIndex: 2,
            boxShadow: pl ? `0 0 10px ${K.a}50` : on ? `0 0 4px ${K.a}59` : "none",
            transition: "background .08s",
          }} />
        );
      })}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   CONSTANTS & THEME
═══════════════════════════════════════════════════════ */

const ROOTS = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const OFFS  = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const TIMBRES = ["sine", "triangle", "square", "sawtooth"];
const INSTRUMENTS = ["piano", "guitar", "xylo", "space", "lute", "fiddle", "dx7", "duduk", "whale", "kalimba", "felt", "hang", "shaku", "glass", "chimes", "dulcimer", "pan", "whistle", "synlead", "choir", "oohs", "chant", "gong", "tamtam", "opera", "saron", "sitar"];
// Worlds: a lead, a rhythm, a drone and leanings (scales, tempo, reverb) that
// belong together, picked on the World row. Picking one brings in its beat and
// drone (both can be changed after); while it's on, it owns the lead.
//   steppe: Mongolian strings, the horsehead fiddle at slow tempos (90 BPM and
//     under), the plucked lute at faster ones (100 and up; between, it keeps
//     whichever it had); shaman drums, throat singing or jaw harp
//   neon (new wave): a DX7 electric piano, the scale picks lifted toward bright
//     major colours; the new wave beat, the Juno pad
//   desert: a duduk singing phrases with silence between them, Middle Eastern
//     scales (Hijaz and friends), slow, a long reverb; the daf, the dam drone
//   ocean: whale song, low and gliding, in long calls with long silences; open,
//     calm scales (pentatonics, major, Lydian, Dorian), slow, a long reverb;
//     no drums: waves, gulls and a buoy bell (their own layer, not the beat)
//   jungle: a kalimba; log drums tuned to the scale; pentatonic leanings, ~96
//     BPM, a closer reverb; insects and leaves, howler monkeys, gibbon-style
//     whooping songs, birds and frogs (the same kind of layer as the ocean's)
//   thunder: a felt piano, as if indoors while it pours; no drums: rain, wind
//     whistling on scale notes, thunder rolling (its low end on the root); the
//     storm follows the music's tension (heavier rain, closer thunder, a crack
//     and a hush at the peak), darker scales while it rages, brighter after
//   cave: a handpan; no drums: water drips tuned to the scale from a few
//     sources, each at its own steady rate (so they phase into a slowly
//     shifting melody), a cave echo, the wind's low breath at the mouth on the
//     root, a faint stream, a deep boom now and then; handpan scales, slow,
//     a deep reverb
//   temple: a shakuhachi-style bamboo flute in long breaths with silence
//     between; the wooden fish keeping the chant's time; monks on a low "om";
//     singing bowls struck and sung, the great bell on the root, wind chimes;
//     Japanese pentatonics (In, Yo, Hirajoshi), ~60 BPM, a long reverb
//   arctic: a glass harmonica; no drums: wind across the ice with a thin
//     whistle on a scale note, lake ice singing as it cracks (falling chirps
//     landing on scale notes, echoing off the sheet), deep booms of the ice
//     settling, wolves now and then howling a chord; Lydian, pentatonic and
//     whole-tone colours, slow, a vast reverb
//   mountain: a summer day in the high meadows. A hammered dulcimer; no
//     drums: birds everywhere (chickadees, a cuckoo, warblers, robins, a
//     woodpecker now and then), every call on scale notes; aspen leaves
//     rustling, a brook; cowbells far off on the pasture and an alphorn
//     calling the root's natural overtones, echoing off the peaks; bright
//     summer scales, an easy ~88 BPM, open-air reverb
//   carnival: a steel pan (long notes rolled) over a samba drum section:
//     surdos, caixa, tamborim, agogô bells tuned to the scale, ganzá, the
//     repique's call and the whistle every 8 bars, the crowd cheering at the
//     peaks; bright major scales, ~120 BPM, a dry room
//   celtic: a session in 6/8: tin whistle and fiddle taking turns (cuts and
//     slides on the whistle), the melody in jig triplets, a bodhrán; major,
//     Mixolydian and Dorian, ~116 BPM, the key climbing a step now and then
//   nightdrive: synthwave: a big saw lead with a fifth riding on it (gliding
//     note to note), four on the floor, a gated snare, 16th arpeggios of the
//     chord into a dotted-8th echo, pumping 8th bass; minor colours, ~112 BPM
//   fire: a fire circle at night, all acoustic. Kalimba and a wooden flute
//     taking turns; a circle of hand drums (dunun, two djembes, an udu on
//     the scale, clap sticks, a shaker, hand claps), players joining and
//     dropping out as the tension goes, a shout of "hey!" at the peaks; the
//     didgeridoo drone; the fire's roar and a pop now and then, crickets tuned to
//     the scale, the circle humming along at the strong moments; minor and
//     major pentatonic, Dorian, Mixolydian, ~100 BPM
// key: the world's place among Wander's beat weights
const WORLDS = {
  steppe: { label: "steppe", tip: "The grasslands of Mongolia: horsehead fiddle and lute, shaman drums, throat singing.",   beat: "shaman",  drone: "throat", drones: ["throat", "jawharp"], key: "shaman" },
  desert: { label: "desert", tip: "The Middle East: the Armenian duduk, a frame drum, a held reed drone, Hijaz and related scales.",   beat: "desert",  drone: "dam",    drones: ["dam"],               key: "desert" },
  ocean:  { label: "ocean", tip: "Out at sea: whale song over the waves, gulls and a buoy bell. No drums.",    beat: "off",     drone: "pad",    drones: ["pad", "sine"],       key: "ocean" },
  neon:   { label: "new wave", tip: "The 1980s: a DX7 electric piano, LinnDrum beats, synth bass and a Juno pad.", beat: "newwave", drone: "juno",   drones: ["juno", "pad"],       key: "newwave" },
  jungle: { label: "jungle", tip: "A rainforest: a kalimba over tuned log drums, insects, monkeys, birds and frogs.",   beat: "jungle",  drone: "pad",    drones: ["pad", "sine", "tanpura"], key: "jungle" },
  thunder: { label: "thunderstorm", tip: "Indoors while it storms: a felt piano, rain, and thunder that builds with the music.", beat: "off", drone: "pad",   drones: ["pad", "strings", "sine"], key: "thunder" },
  cave:   { label: "cave", tip: "Inside a cave: a handpan, water drips tuned to the scale, the wind at the mouth. No drums.",     beat: "off",     drone: "sine",   drones: ["sine", "pad", "tanpura"], key: "cave" },
  temple: { label: "temple", tip: "A Japanese Zen temple: a bamboo flute, the wooden fish drum, monks chanting, singing bowls, the great bell, a wind chime.",   beat: "temple",  drone: "chant",  drones: ["chant", "sine", "pad"], key: "temple" },
  arctic: { label: "arctic", tip: "The far north: a glass harmonica, wind over the ice, singing ice, wolves now and then.",   beat: "off",     drone: "sine",   drones: ["sine", "pad", "strings"], key: "arctic" },
  mountain: { label: "mountain", tip: "A summer day in the Alps: a hammered dulcimer, birds, a brook, cowbells, an alphorn.", beat: "off",   drone: "pad",    drones: ["pad", "sine", "organ"], key: "mountain" },
  carnival: { label: "carnival", tip: "Brazilian carnival: a steel pan over a samba drum section, the whistle and the crowd.", beat: "samba", drone: "pad",    drones: ["pad", "organ", "sine"], key: "carnival" },
  celtic: { label: "celtic", tip: "Irish and Scottish folk: tin whistle and fiddle reels over a bodhrán drum.",   beat: "jig",     drone: "organ",  drones: ["organ", "pad", "tanpura"], key: "celtic" },
  nightdrive: { label: "night drive", tip: "Synthwave: a big saw lead, arpeggios and four-on-the-floor drums, driving at night.", beat: "synthwave", drone: "juno", drones: ["juno", "pad"], key: "nightdrive" },
  fire:   { label: "fire circle", tip: "A circle round a fire at night: kalimba and wooden flute, hand drums, the didgeridoo, crickets.", beat: "circle", drone: "didge", drones: ["didge", "tanpura", "sine"], key: "fire" },
  india:  { label: "india", tip: "North India: the sitar playing a raga over the tanpura and the tabla. The raga follows the time of day where you are: Bhairav at dawn, Yaman in the evening, Malkauns after midnight.", beat: "tabla", drone: "tanpura", drones: ["tanpura"], key: "india" },
  gamelan: { label: "gamelan", tip: "The bronze gong orchestra of Java and Bali (Indonesia): gongs, metal bars and drums in long cycles that end on a great gong, in tunings that aren't the piano's.", beat: "gamelan", drone: "sine",  drones: ["sine", "pad"], key: "gamelan" },
};
const WORLD_BY_KEY = Object.fromEntries(Object.entries(WORLDS).map(([w, d]) => [d.key, w]));
const isSteppe = st => st.world === "steppe";
const isNeon = st => st.world === "neon";
const isDesert = st => st.world === "desert";
const isOcean = st => st.world === "ocean";
const isJungle = st => st.world === "jungle";
const isThunder = st => st.world === "thunder";
const isCave = st => st.world === "cave";
const isTemple = st => st.world === "temple";
const isArctic = st => st.world === "arctic";
const isMountain = st => st.world === "mountain";
const isCarnival = st => st.world === "carnival";
const isCeltic = st => st.world === "celtic";
const isNightDrive = st => st.world === "nightdrive";
const isFire = st => st.world === "fire";
const isGamelan = st => st.world === "gamelan";
const isIndia = st => st.world === "india";
// Hijaz (Phrygian dominant), Hijaz Kar (double harmonic), harmonic minor,
// Nikriz (Ukrainian Dorian), Kurd (Phrygian), Neapolitan minor, Nahawand
// (Aeolian), Bayati without its quarter tone (Dorian), with weights
const DESERT_SCALES = lift([[1459, 3], [2483, 3], [2477, 2], [1741, 2], [1451, 2], [2475, 1], [1453, 1], [1709, 1]]);
// Ocean: major and minor pentatonic, Ionian, Lydian, Mixolydian, Dorian, with weights
const OCEAN_SCALES = lift([[661, 3], [1193, 2], [2741, 2], [2773, 2], [1717, 1], [1709, 2]]);
// Thunderstorm: Aeolian, Dorian, Phrygian, minor pentatonic, harmonic minor
const THUNDER_SCALES = lift([[1453, 3], [1709, 2], [1451, 2], [1193, 2], [2477, 1]]);
// Cave: handpan scales: Kurd (Aeolian), Celtic minor, Pygmy, Integral, minor pentatonic, Dorian
const CAVE_SCALES = lift([[1453, 3], [1197, 2], [1165, 2], [397, 1], [1193, 2], [1709, 1]]);
// Temple: In (Miyako-bushi), Yo, Hirajoshi, minor and major pentatonic, Iwato
const TEMPLE_SCALES = lift([[419, 3], [677, 3], [397, 2], [1193, 2], [661, 1], [1123, 1]]);
// Gamelan: slendro most, the pelog groups (bem, barang), now and then all seven of pelog
// India: the raga of the hour on the listener's clock. It holds (a raga isn't
// changed every few seconds); it moves on when the clock passes into the next one.
const clockRaga = () => { const d = new Date(); return S24.ragaForHour(d.getHours() + d.getMinutes() / 60); };
const ragaOf = (pat) => S24.RAGAS.find(r => r.id === pat);
const GAMELAN_SCALES = [[S24.GAMELAN.Slendro, 3], [S24.GAMELAN["Pelog bem"], 2], [S24.GAMELAN["Pelog barang"], 2], [S24.GAMELAN.Pelog, 1]];
// Arctic: Lydian, major pentatonic, Aeolian, Dorian, whole tone, Ionian
const ARCTIC_SCALES = lift([[2773, 3], [661, 2], [1453, 2], [1709, 1], [1365, 1], [2741, 1]]);
// Mountain: major pentatonic, Ionian, Lydian, Mixolydian
const MOUNTAIN_SCALES = lift([[661, 3], [2741, 3], [2773, 2], [1717, 2]]);
// Carnival: Ionian, Mixolydian, major pentatonic, Lydian
const CARNIVAL_SCALES = lift([[2741, 3], [1717, 2], [661, 2], [2773, 1]]);
// Celtic: Ionian, Mixolydian, Dorian, Aeolian, major pentatonic
const CELTIC_SCALES = lift([[2741, 3], [1717, 3], [1709, 2], [1453, 1], [661, 1]]);
// Night drive: Aeolian, Dorian, minor pentatonic, Mixolydian, harmonic minor
const NIGHT_SCALES = lift([[1453, 3], [1709, 2], [1193, 2], [1717, 1], [2477, 1]]);
// Fire circle: minor and major pentatonic, Dorian, Mixolydian, Aeolian
const FIRE_SCALES = lift([[1193, 3], [661, 2], [1709, 2], [1717, 2], [1453, 1]]);
// Jungle: the pentatonics mostly, then Dorian, Mixolydian, Ionian
const JUNGLE_SCALES = lift([[661, 3], [1193, 3], [1709, 1], [1717, 1], [2741, 1]]);
const GRP_NAME = { 3: "Tritonic", 4: "Tetratonic", 5: "Pentatonic", 6: "Hexatonic", 7: "Heptatonic", 8: "Octatonic", 9: "Nonatonic", 10: "Decatonic", 11: "Hendecatonic", 12: "Chromatic" };
const GRP_PFX  = { 3: "tri", 4: "tet", 5: "pen", 6: "hex", 7: "hep", 8: "oct", 9: "non", 10: "dec", 11: "hen", 12: "dod" };
// Notes per scale: the sidebar's NOTES range filters the list, Auto and journeys
const NOTES_MIN = 3, NOTES_MAX = 12;
const inNoteRange = (n, [lo, hi]) => n >= lo && n <= hi;
// Sidebar group key — outside families get their own groups below the main ones
const grpKey = (fam) => fam.byz ? "byz" : fam.real ? "rel" : fam.turkish ? "trk" : fam.maqam ? "maq" : (fam.outside ? "x-" : "") + GRP_PFX[fam.n];
const grpRank = (fam) => fam.byz ? 3 : fam.real ? 4 : fam.turkish ? 2 : fam.maqam ? 1 : 0;
// Which scales a drawn journey may use
const DRAW_POOLS = [["all", "all scales"], ["western", "western"], ["maqam", "maqam · dastgah"], ["turkish", "turkish"], ["byzantine", "byzantine"], ["real", "real intonation"]];
// World scales: maqam · dastgah, Turkish makam, real intonation (everything off the 12-note grid families)
const WORLD_GROUPS = [["maqam", f => !!f.maqam], ["turkish", f => !!f.turkish], ["byzantine", f => !!f.byz], ["real", f => !!f.real]];
const isWorldFam = (f) => !!(f.maqam || f.turkish || f.byz || f.real);
const inDrawPool = (fam, pool) => pool === "western" ? !isWorldFam(fam) : pool === "maqam" ? !!fam.maqam
  : pool === "turkish" ? !!fam.turkish : pool === "byzantine" ? !!fam.byz : pool === "real" ? !!fam.real : true;
// Outside scales are passing colour, not a brightness position: brightness/EEG
// picks never choose them, and auto mode drops one in on this share of picks.
const OUTSIDE_CHANCE = 0.33;
// GROUPS "mix": group sizes (in 8th notes) that add up to whole 4/4 bars
// (16 = 2 bars, 32 = 4), so the line crosses the beat then lands back on a
// downbeat at the end of each pattern, Eric Johnson style.
const MIX_PATTERNS = [
  [5, 5, 6], [6, 5, 5], [5, 6, 5],
  [3, 3, 5, 5], [5, 5, 3, 3], [3, 5, 3, 5],
  [7, 4, 5], [4, 5, 7],
  [5, 4, 5, 5, 4, 5, 4], [5, 4, 5, 5, 4, 4, 5],
];
// Settings Auto may change; unticked ones in the ⚙ panel are left alone
const AUTO_LOCKS_DEFAULT = { sound:true, rootNote:true, rhythm:true, arpDir:true, chordVoice:true, melMode:true, grouping:true, bpm:true, reverb:true, delay:true, delayTime:true, sustain:true, droneOn:true, droneVol:true, droneOct:true, droneWave:true, tuning:false, beat:true, jet:true };
const isOutsideId = (id) => !!id && id.startsWith("x-");

const maxRun = S24.maxRun;

// Pick an outside scale: first a run length (each extra semitone halves the
// chance, so 3-runs ~50% … 8-runs ~1.5%), then a random scale with that run.
const pickOutside = (opts) => {
  const byRun = {};
  for (const e of opts) (byRun[maxRun(e.pat)] ??= []).push(e);
  const runs = Object.keys(byRun).map(Number);
  const total = runs.reduce((a, r) => a + 2 ** -r, 0);
  let x = Math.random() * total;
  for (const r of runs) {
    x -= 2 ** -r;
    if (x <= 0) return byRun[r][Math.floor(Math.random() * byRun[r].length)];
  }
  const last = byRun[runs[runs.length - 1]];
  return last[Math.floor(Math.random() * last.length)];
};

// Brain-derived brightness target (0–1) from one /eeg snapshot; null when not streaming
function eegBrainTarget(eeg, config) {
  if (!eeg || !eeg.connected || !eeg.bands || !eeg.derived) return null;
  const b = eeg.bands;
  const avg = k => ((b[k]?.left_pct || 0) + (b[k]?.right_pct || 0)) / 2;
  const bal = ['gamma', 'beta', 'alpha', 'theta'].map(k => {
    const l = b[k]?.left_pct || 0, r = b[k]?.right_pct || 0;
    return (l + r) > 0.5 ? 0.5 + 0.5 * (r - l) / (l + r) : null;
  }).filter(v => v !== null);
  return targetBrightness(
    { derived:             { dominant_active_band: eeg.derived.dominant_active_band },
      bands:               { alpha_pct: avg('alpha'), theta_pct: avg('theta'), beta_pct: avg('beta') },
      hemispheric_balance: bal.length ? bal.reduce((a, v) => a + v, 0) / bal.length : 0.5 },
    config
  );
}

// Brain weather: how busy the mind is, raw: fast bands (beta + gamma) over
// slow (alpha + theta), as a log ratio. Scaled to the listener's own range in
// the component (brainWxRef). null = no headband.
const brainBusyRaw = eeg => {
  if (!eeg || !eeg.connected || !eeg.bands) return null;
  const b = eeg.bands, avg = k => ((b[k]?.left_pct || 0) + (b[k]?.right_pct || 0)) / 2;
  const fast = avg("beta") + avg("gamma"), slow = avg("alpha") + avg("theta");
  return fast + slow > 0.5 ? Math.log((fast + 1) / (slow + 1)) : null;
};
const WEATHER_BRAIN = [["off", "music"], ["calm", "calm it"], ["ride", "ride it"]];
// Where a headband comes in (the Listen page and the Studio both say so)
const EEG_HINT = "Have a Muse headband? Through BERM Bridge your mind can drive Chloe: pick the thunderstorm and set its weather to calm it or ride it.";
const BERM_URL = "https://berm.live";
const WEATHER_TIP = "What drives the storm. Music: the music's tension. Calm it (with an EEG headband): a busy mind brings the storm on; settling clears it, and staying settled brightens the scales and brings a bird now and then. Ride it: the reverse, the deeper you settle, the bigger the storm grows. Busy = beta + gamma against alpha + theta, scaled to your own range over the last 5 minutes (it needs ~20 s to learn you; until then it sits in the middle). No headband: it follows the music. Headbands: a Muse 2 or Muse S through BERM Bridge (berm.live).";

/* ── Session arc ──
   Lead: 1 min baseline (no steering), then the brightness target glides from
   the baseline brain average to baseline ± amount over the chosen minutes,
   then holds until stopped. Mirror: no steering, logging only (a baseline to
   compare leads against). Every session logs a row every 5 s. */
const ARC_BASELINE_MS = 60000;
const ARC_LOG_MS      = 5000;
const ARC_COLOR       = "#5fd08a";
const mmss = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000)), p = n => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
};
const ARC_CSV_COLS = ["t_s", "phase", "lead_target", "brain_target", "scale_id", "scale_name", "scale_brightness",
                      "dominant", "alpha_pct", "theta_pct", "beta_pct", "gamma_pct", "relaxation_index", "hemi_balance"];
const sessionCSV = (sess) => [
  `# Chloe session ${sess.startedAt} · ${sess.mode}${sess.mode === "lead" ? ` ${sess.from?.toFixed(2)} -> ${sess.to?.toFixed(2)} over ${sess.mins} min` : ` ${sess.mins} min`}`,
  ARC_CSV_COLS.join(","),
  ...sess.rows.map(r => ARC_CSV_COLS.map(c => {
    const v = r[c];
    if (v === null || v === undefined) return "";
    return typeof v === "string" && /[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(",")),
].join("\n");
// Mean brain target over the first / last 2 minutes — the at-a-glance result
/* ── Patterns ──
   While a headband is on and Auto is playing, a sample every 2 s: busy (beta
   against alpha + theta; unlike the weather, no gamma, which on a Muse is
   mostly muscle), alpha and theta. Each
   scale's stretch (one scale change to the next) is a segment: its median
   from 4 s in (time for the brain to answer) to its end, against the 2
   minutes before it began, in that baseline's standard deviations (σ), so
   days with different headband fits still compare. Each segment adds to
   running totals for what was playing: the scale, its brightness, its size,
   the world, tempo, drums, drone and lead. A segment needs 8 s, 3 samples and
   a 1-minute baseline. What's playing is taken from the segment's middle
   (Smooth changes settings partway through). */
// asym: frontal alpha asymmetry, ln(right α) − ln(left α). Alpha is idling, so
// more of it on the right means the LEFT side is working harder, the classic
// EEG sign of approach / liking. On Base's averaged montage each side mixes
// forehead and ear (the CSV's montage column), so read it as a rough version
// beta, gamma, delta: their shares, logged alongside. Gamma at the forehead is
// partly muscle (jaw, brow, a smile) and partly what Ronnie can raise at will
// with his "brain-stem smile"; delta is mostly blinks, eye movement and
// drowsiness, and since shares sum to 100 a blink burst also squeezes alpha
// Drum entrances: a straight-line fade sounds like an arrival (a quarter of
// full volume in the first quarter, already loud to the ear), so they come in
// on a cubic curve, which rises in loudness evenly (−36 dB a quarter of the
// way, −18 halfway, −7.5 at three quarters). After a quiet stretch they take
// longer, and the heavy kits longer still. Ronnie: strong beats arriving after
// calm waves "shock my system"
const BEAT_IN_QUIET_MS = 45000, BEAT_IN_AFTER_QUIET = 18;
const BEAT_IN_WEIGHT = { drive: 1.4, heavy: 1.4, break: 1.3, synthwave: 1.4, newwave: 1.3, circle: 1.3, fusion: 1.2, samba: 1.2,
  brushes: 0.8, hand: 0.8, downtempo: 0.9, shaman: 0.9, temple: 0.9 };
const DRUM_ENTRY_MAX = 2000;
// Suspect samples, flagged by SHAPE and never deleted: a 2-s sample whose total
// power jumps past ARTIFACT_POWER_X × the recent median is suspect when
//   delta leads (its share up ARTIFACT_DELTA_PTS points): a blink or eye movement, "eyes"
//   every band rises together (each ≥ 2×, none leading by 3×): movement or a clench, "move"
// A surge one band leads (alpha settling, theta, the brain-stem smile's gamma,
// a deep state) is left alone. Patterns keeps two sets of totals, with and
// without suspect samples, so both views can be compared
const ARTIFACT_POWER_X = 3, ARTIFACT_DELTA_PTS = 15;
const ABS_BANDS = ["theta", "alpha", "beta", "gamma"];
const PAT_METRICS = ["busy", "alpha", "theta", "asym", "beta", "gamma", "delta"];
const PAT_GROUPS = [["scale", "scale"], ["bright", "brightness"], ["size", "notes"], ["world", "world"], ["tempo", "tempo"], ["beat", "drums"], ["drone", "drone"], ["inst", "lead"]];
const PAT_SD_MIN = { busy: 0.02, alpha: 0.5, theta: 0.5, asym: 0.05, beta: 0.5, gamma: 0.5, delta: 0.5 };   // floors, so a flat baseline doesn't blow a segment up
const PAT_SEGS_MAX = 5000;
const tempoBin = b => b < 70 ? "under 70" : b < 90 ? "70-89" : b < 110 ? "90-109" : b < 130 ? "110-129" : "130+";
const brightBin = v => v == null ? "outside" : ["darkest", "dark", "middle", "bright", "brightest"][Math.min(4, Math.floor(v * 5))];
const median = a => { const x = [...a].sort((u, v) => u - v), m = x.length >> 1; return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; };
const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } };
// Which total a segment adds to, per group: [key, label]
const patKeys = r => ({
  scale: [r.pattern, r.name], bright: [brightBin(r.bright)], size: [`${r.size} notes`], world: [r.world === "off" ? "none" : WORLDS[r.world]?.label ?? r.world],
  tempo: [tempoBin(r.bpm)], beat: [(r.drums ?? r.beat) === "off" ? "none" : r.drums ?? r.beat], drone: [r.drone], inst: [r.inst],
});
const addPatternSeg = (pats, r) => {
  const out = { ...pats };
  for (const [g, [k, label]] of Object.entries(patKeys(r))) {
    const grp = { ...(out[g] || {}) }, a = grp[k] ? { ...grp[k] } : { label: label ?? k, n: 0 };
    a.n++;
    for (const m of PAT_METRICS) {
      if (typeof r[m] !== "number" || !Number.isFinite(r[m])) continue;
      const [s1, s2, c = a.n - 1] = a[m] || [0, 0, 0];   // c: segments with this metric (older totals lack it)
      a[m] = [s1 + r[m], s2 + r[m] * r[m], c + 1];
    }
    grp[k] = a; out[g] = grp;
  }
  out.total = (out.total || 0) + 1;
  return out;
};
// beat = the world's style; drums = what was actually playing. j_* = the journey's targets at that moment
// loved = ♥ taps during the segment or within 10 s after it (a tap comes a moment after the thing that caused it)
// raw_* = the segment's own medians, before the 2-minute baseline, so a later
// analysis can use any baseline it likes. contact = the worst electrode verdict
// seen during the segment (contact_bad names the non-good ones); montage = Base's channel mode
const PAT_CSV_COLS = ["at", "dur_s", "samples", "scale_id", "scale_name", "brightness", "notes", "world", "bpm", "beat", "drums", "drone", "lead", "journey", "j_bright", "j_tempo", "j_energy", "j_tension", "loved", "busy_sd", "alpha_sd", "theta_sd",
  "asym_sd", "raw_busy", "raw_alpha", "raw_theta", "raw_asym", "contact", "contact_bad", "montage",
  "beta_sd", "gamma_sd", "delta_sd", "raw_beta", "raw_gamma", "raw_delta",
  "flagged", "flag_kinds", ...PAT_METRICS.map(m => `clean_${m}_sd`)];   // flagged = share of suspect samples; clean_* = without them
const jcol = (r, k) => r.jv?.[k] == null ? "" : +r.jv[k].toFixed(3);
const lovedIn = (loves, r) => loves.filter(t => t >= r.at && t <= r.at + r.dur * 1000 + 10000).length;
const patternsCSV = (segs, loves = []) => [PAT_CSV_COLS.join(","), ...segs.map(r => [new Date(r.at).toISOString(), r.dur, r.n, r.id, `"${r.name}"`, r.bright ?? "", r.size, r.world, r.bpm, r.beat, r.drums ?? "", r.drone, r.inst, r.journey ?? "", jcol(r, "b"), jcol(r, "t"), jcol(r, "e"), jcol(r, "tn"), lovedIn(loves, r), r.busy, r.alpha, r.theta,
  r.asym ?? "", r.raw?.busy ?? "", r.raw?.alpha ?? "", r.raw?.theta ?? "", r.raw?.asym ?? "", r.contact ?? "", r.contactBad ?? "", r.montage ?? "",
  r.beta ?? "", r.gamma ?? "", r.delta ?? "", r.raw?.beta ?? "", r.raw?.gamma ?? "", r.raw?.delta ?? "",
  r.flagged ?? "", r.flagKinds ?? "", ...PAT_METRICS.map(m => r.clean?.[m] ?? "")].join(","))].join("\n");
// Back from a downloaded CSV (any version of its columns) to segments; pattern
// comes from the id through the families, since the CSV doesn't carry it
const splitCSV = line => { const out = []; let cur = "", q = false; for (const c of line) { if (c === '"') q = !q; else if (c === "," && !q) { out.push(cur); cur = ""; } else cur += c; } out.push(cur); return out; };
const segsFromCSV = (text, families) => {
  const [head, ...lines] = text.trim().split(/\r?\n/), cols = splitCSV(head);
  const fam = new Map(families.map(f => [f.id, f]));
  return lines.map(line => {
    const v = Object.fromEntries(splitCSV(line).map((x, i) => [cols[i], x])), num = k => v[k] === undefined || v[k] === "" ? null : +v[k];
    const [, fid, mi] = (v.scale_id || "").match(/^(.+)\.(\d+)$/) || [];
    const pattern = fam.get(fid)?.modes[+mi], at = Date.parse(v.at);
    if (pattern === undefined || !at) return null;
    const jv = num("j_bright") === null ? null : { b: num("j_bright"), t: num("j_tempo"), e: num("j_energy"), tn: num("j_tension") };
    return { id: v.scale_id, pattern, name: v.scale_name, bright: num("brightness"), size: num("notes"), world: v.world, bpm: num("bpm"), beat: v.beat,
      ...(v.drums ? { drums: v.drums } : {}), drone: v.drone, inst: v.lead, journey: v.journey || null, jv, at, dur: num("dur_s"), n: num("samples"),
      loved: num("loved") ?? 0, busy: num("busy_sd"), alpha: num("alpha_sd"), theta: num("theta_sd"),
      ...Object.fromEntries(["asym", "beta", "gamma", "delta"].filter(m => num(`${m}_sd`) !== null).map(m => [m, num(`${m}_sd`)])),
      ...(num("raw_busy") !== null ? { raw: Object.fromEntries(PAT_METRICS.filter(m => num(`raw_${m}`) !== null).map(m => [m, num(`raw_${m}`)])) } : {}),
      ...(v.contact ? { contact: v.contact, contactBad: v.contact_bad || "" } : {}), ...(v.montage ? { montage: v.montage } : {}),
      ...(num("flagged") !== null ? { flagged: num("flagged"), flagKinds: v.flag_kinds || "" } : {}),
      ...(num("clean_busy_sd") !== null ? { clean: Object.fromEntries(PAT_METRICS.filter(m => num(`clean_${m}_sd`) !== null).map(m => [m, num(`clean_${m}_sd`)])) } : {}) };
  }).filter(Boolean);
};

const sessionSummary = (sess) => {
  const pts = sess.rows.filter(r => r.brain_target !== null);
  if (pts.length < 4) return null;
  const mean = a => a.reduce((x, r) => x + r.brain_target, 0) / a.length;
  const end = pts[pts.length - 1].t_s;
  const first = pts.filter(r => r.t_s <= pts[0].t_s + 120), last = pts.filter(r => r.t_s >= end - 120);
  return { start: mean(first), end: mean(last), mins: end / 60 };
};

/* ── Journeys ──
   A shape over a chosen length that steers Auto: brightness target (b),
   tempo as a multiple of the BPM it started at (t), reverb (rv), sustain (su),
   orchestra energy added on top of tension (e) and, for Storm, a tension
   target for scale picks (tn). Waypoints at fraction `at`, eased between.
   On arrival: while recording, land on `home`, fade out and save the WAV;
   otherwise hold the last waypoint and keep playing. */
const JOURNEYS = {
  dawn: { label: "dawn", home: up12(2773), tip: "Dark to bright: Locrian-dark scales open up to Lydian-bright, the tempo lifts a little, the reverb dries out.",
    pts: [{ at: 0, b: 0.30, t: 0.8, rv: 0.85, su: 1.4 }, { at: 1, b: 0.70, t: 1.1, rv: 0.45, su: 0.9 }] },
  dusk: { label: "dusk", home: up12(1453), tip: "Bright to dark: from open, bright scales down into dark ones, slowing, longer notes, deeper reverb. Good for winding down.",
    pts: [{ at: 0, b: 0.70, t: 1.1, rv: 0.45, su: 0.9 }, { at: 1, b: 0.30, t: 0.65, rv: 0.9, su: 1.6 }] },
  descent: { label: "descent", home: up12(2741), tip: "Descent & return: bright down into the dark, slowest at the halfway point, then back up into the light.",
    pts: [{ at: 0, b: 0.65, t: 1, rv: 0.55, su: 1 }, { at: 0.5, b: 0.30, t: 0.75, rv: 0.9, su: 1.5 }, { at: 1, b: 0.70, t: 1.1, rv: 0.5, su: 0.9 }] },
  storm: { label: "storm", home: up12(2741), peakRiser: true, tip: "Calm, storm, calm: tension and tempo build to a peak about 60% of the way in (clashing scales, faster, the orchestra at full energy if it's on), then it clears.",
    pts: [{ at: 0, b: 0.55, t: 0.85, rv: 0.8, su: 1.3, e: 0, tn: 0 }, { at: 0.6, b: 0.45, t: 1.35, rv: 0.5, su: 0.7, e: 0.8, tn: 1 },
          { at: 0.8, b: 0.5, t: 1, rv: 0.7, su: 1, e: 0.3, tn: 0.4 }, { at: 1, b: 0.6, t: 0.8, rv: 0.85, su: 1.3, e: 0, tn: 0 }] },
  // Rise: epic and energizing. Starts from its own driving tempo (not whatever
  // the last one was), climbs brighter, faster and drier with the orchestra
  // pushing, takes one breath at ~60%, then a second, bigger climb it holds to the
  // end. Bold sounds, organ/strings drone, only forward tempo pushes, more marches.
  rise: { label: "rise", home: up12(2741), epic: true, peakRiser: true, bpm: 116,
    tip: "Epic and energizing: a steady build to a big, bright peak. Faster, drier and louder, the orchestra driving and marching, one breath at about 60%, then a second climb that holds to the end.",
    pts: [{ at: 0, b: 0.55, t: 1, rv: 0.5, su: 0.9, e: 0.35, tn: 0.1 }, { at: 0.45, b: 0.67, t: 1.2, rv: 0.42, su: 0.8, e: 0.75, tn: 0.2 },
          { at: 0.6, b: 0.62, t: 1.1, rv: 0.55, su: 1, e: 0.45, tn: 0.1 }, { at: 0.88, b: 0.74, t: 1.35, rv: 0.38, su: 0.7, e: 1, tn: 0.25 },
          { at: 1, b: 0.74, t: 1.35, rv: 0.4, su: 0.75, e: 1, tn: 0.2 }] },
  // Trailer: a film trailer's three acts, with the cinematic hits (src/cinematic.js)
  // on cue. Act 1 dark and sparse, a slow boom now and then; act 2 the tension
  // climbs, braams on the turns, a riser into the darkest, tensest point (~70%);
  // act 3 the hits come fast, a second riser into the title hit (~90%, brighter:
  // the courage moment), then falling away to a last boom. Cues: trailerTick.
  trailer: { label: "trailer", home: up12(1453), epic: true, trailer: true, bpm: 96,
    tip: "A film trailer in three acts, with the cinematic hits on cue: dark and sparse with a slow boom now and then, the tension climbing with braams on the turns, a riser into the darkest point about 70% in, hits coming fast, a second riser into the title hit near the end (brighter), then falling away to a last boom. Loud and bass-heavy: start with the volume low.",
    pts: [{ at: 0, b: 0.34, t: 0.85, rv: 0.85, su: 1.4, e: 0.2, tn: 0.1 }, { at: 0.35, b: 0.38, t: 0.95, rv: 0.75, su: 1.1, e: 0.45, tn: 0.35 },
          { at: 0.7, b: 0.28, t: 1.15, rv: 0.6, su: 0.85, e: 0.9, tn: 1 }, { at: 0.9, b: 0.52, t: 1.2, rv: 0.6, su: 0.9, e: 1, tn: 0.6 },
          { at: 1, b: 0.4, t: 0.9, rv: 0.85, su: 1.3, e: 0.3, tn: 0.2 }] },
  // Hymn: Mesomedes' Hymn to the Sun (src/hymns.js), the ancient Greek melody Vincenzo
  // Galilei first printed in 1581. Sung by the sampled choir (an octave below the
  // written line) over a plucked kithara string at pitch, nothing else: the rest of the
  // music fades while it plays. The key goes to A, the scale to A Phrygian (the hymn's
  // notes: the octave species the Greeks called Dorian), and Auto holds it there.
  hymn: { label: "hymn", home: up12(1451), hymn: true,
    tip: "Mesomedes' Hymn to the Sun (2nd century AD), the first ancient Greek music ever printed, by Vincenzo Galilei in 1581. Sung by the choir over a plucked kithara, nothing else. Its notes are A Phrygian on today's names, the scale the Greeks called Dorian. About 2½ minutes, then sung again after a pause.",
    pts: [{ at: 0, b: 0.32, t: 1, rv: 0.6, su: 1 }, { at: 1, b: 0.32, t: 1, rv: 0.6, su: 1 }] },
  // Whistle: whistled Turkish, as in Kuşköy (src/whistle.js). Two people call across a
  // valley, one on the left and one on the right; each line can be spoken first (a recording
  // of Piper's Turkish voice), then whistled, so the same words come once as speech and
  // once as melody (whistled Turkish shares the work between the hemispheres more evenly
  // than spoken Turkish: Güntürkün et al. 2015). The music fades out; it never ends.
  whistle: { label: "whistle", home: up12(1451), whistle: true,
    tip: "Whistled Turkish, as in the village of Kuşköy: two people call across a valley, left and right. Each line can be spoken first in Turkish, then whistled, both from that person's side. The whistle follows published measurements (vowels as pitch levels, consonants as glides and breaks); it is a model, not a recording. Plays until you stop it.",
    pts: [{ at: 0, b: 0.5, t: 1, rv: 0.6, su: 1 }, { at: 1, b: 0.5, t: 1, rv: 0.6, su: 1 }] },
  // Vortex: a gentle spiral of sound on each ear (headphones). Two warm voices, the key's root on the left
  // and its fifth on the right, each circling its own ear (front, side, behind, front) with the browser's
  // HRTF 3D filtering. Versions: draw in (the circles narrow and meet at the centre of the head, hold, open
  // out), breathe (in and out about once a minute), mirror (the circles turn opposite ways, like Russell's
  // counter-wound cones) and drift (slightly different speeds, sliding in and out of step). Music fades out.
  vortex: { label: "vortex", home: up12(1451), vortex: true,
    tip: "A gentle spiral of sound on each ear (use headphones): two warm voices, each circling its own ear, turning in step and drawing inward to meet at the centre of your head. Versions: draw in, breathe, mirror, drift.",
    pts: [{ at: 0, b: 0.5, t: 1, rv: 0.6, su: 1 }, { at: 1, b: 0.5, t: 1, rv: 0.6, su: 1 }] },
};
// Endless: no destination. Overlapping slow waves (17, 6.3 and 11 minutes, so
// the pattern never lines up the same way twice) keep it wandering, dark-leaning,
// slow and consonant; built for sleep. Never arrives, so never ends or fades.
JOURNEYS.endless = { label: "endless", home: up12(1453), endless: true,
  tip: "Never-ending: a slow, calm wander with no destination, leaning dark, slow and consonant, deep reverb and long notes. No tempo surprises and no march. Built for sleep or long listening.",
  at: (ms) => {
    const m = ms / 60000, w = (p, ph = 0) => Math.sin(2 * Math.PI * m / p + ph);
    return { b: 0.40 + 0.08 * w(17) + 0.04 * w(6.3, 1.3), t: 0.62 + 0.06 * w(11, 0.7), rv: 0.88 + 0.06 * w(13, 2.1),
             su: 1.6 + 0.3 * w(9, 0.4), e: 0, tn: 0,
             // Lots of slow delay: wet ~50%, long echoes trailing out (feedback 0.55)
             dl: 0.5 + 0.1 * w(7.7, 0.3), fb: 0.55,
             // Percussion comes in now and then: on for a few minutes about a third of the time
             perc: w(23, 0.9) + 0.5 * w(8.7, 2.0) > 0.45 };
  } };
// Map: built for measuring (◇ patterns), no story to follow. Brightness,
// tempo, energy and tension each move in blocks of their own length (1.5,
// 2.5, 3.5 and 4.5 min, so they never line up) to levels shuffled across
// their whole range (each run of 6 blocks visits all 6 levels once), holding,
// then easing into the next. Every kind of scale, speed and tension comes up
// early and late, so the slow drift of a session (settling, drowsiness)
// doesn't line up with any of them. A fresh shuffle every run. World wander
// comes on with it, so the worlds take turns too.
const shuffled = (n, seed) => {
  const a = [...Array(n).keys()]; let x = Math.imul(seed ^ 0x9e3779b9, 2654435761) >>> 0 || 1;
  for (let i = n - 1; i > 0; i--) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0; const j = x % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
JOURNEYS.map = { label: "map", home: up12(1709), survey: true,
  tip: "For measuring with a headband (◇ patterns): brightness, tempo, energy and tension each jump around their whole range in blocks of their own length, never in step, drums come and go on their own clock (brushes in the worlds without drums), and the worlds take turns, so everything gets heard early and late in the session. Best at 30 or 60 minutes, sitting still. It keeps shuffling past the end until you stop it.",
  at: (ms, seed = 1) => {
    const lvl = (k, blockMs, lo, hi) => {
      const i = Math.floor(ms / blockMs), x = (ms % blockMs) / blockMs;
      const at = n => lo + (hi - lo) * shuffled(6, seed * 7919 + k * 104729 + Math.floor(n / 6))[n % 6] / 5;
      const s = x < 0.85 ? 0 : (1 - Math.cos(Math.PI * (x - 0.85) / 0.15)) / 2;   // hold, then ease into the next
      return at(i) + (at(i + 1) - at(i)) * s;
    };
    // Drums on or off in 2-minute blocks, three of each per six, so "no drums" isn't just "the drumless worlds"
    const dn = Math.floor(ms / 120000), dr = shuffled(6, seed * 7919 + 5 * 104729 + Math.floor(dn / 6))[dn % 6] < 3;
    return { b: lvl(1, 90000, 0.15, 0.85), t: lvl(2, 150000, 0.7, 1.3), e: lvl(3, 210000, 0, 0.8), tn: lvl(4, 270000, 0, 0.5), dr, rv: 0.6, su: 1 };
  } };
// The Wait: see wait.js. Its shape depends on a drop point that varies per run
JOURNEYS.wait = { label: "wait", home: up12(1189), wait: true, steady: true, bpm: 84,
  tip: "Waiting for the drop: a steady pulse through suspended scales, then the drums fall away and one suspended scale holds, slowing and widening, with no 3rd anywhere. Late in the journey the 3rd finally arrives, one note, major or minor, and the pulse returns.",
  at: (f, drop) => waitVals(f, drop) };
// Wake: see wake.js. Its surprises are fired by their own effect, below the journey clock
JOURNEYS.wake = { label: "wake", home: up12(2773), wake: true, bpm: 120, pts: WAKE_PTS,
  tip: "Built to keep you awake: it climbs fast, never dips, and keeps breaking its own pattern at uneven times, more often as it goes. Sudden stops, drums dropping out and slamming back, tempo lurches, key jumps, flips between line and arpeggio, and new drum styles. It doesn't end by itself: on arrival it holds at the top and keeps surprising you until you stop it.",
};
// Persia: a tour of the Persian dastgahs shaped like a radif performance (see
// PERSIAN_PATH in scale24.js). Scales come from the path, not from brightness;
// b here only draws the climb to the owj (Mahur) and the forud home.
// Santur (dulcimer) and kamancheh (fiddle) take turns; slow and spacious.
JOURNEYS.persia = { label: "persia", home: S24.fromSteps(S24.PERSIAN_PATH[0].steps), persian: true, bpm: 72,
  tip: "A tour of the Persian dastgahs: opens on Shur, climbs through Homayun, Segah and Chahargah to a bright peak on Mahur, then comes back down home to Shur. Quarter tones (koron) throughout; santur and kamancheh take turns.",
  pts: S24.PERSIAN_PATH.map(st => {
    const b = { Shur: 0.28, Homayun: 0.45, Segah: 0.55, Chahargah: 0.62, Mahur: 0.74 }[st.name];
    return { at: st.at, b, t: 0.8 + 0.25 * (b - 0.28) / 0.46, rv: 0.8 - 0.2 * (b - 0.28) / 0.46, su: 1.3 };
  }).concat([{ at: 1, b: 0.28, t: 0.8, rv: 0.8, su: 1.4 }]) };
// Shur: one dastgah, the way a performance moves. The notes stay the same and the
// home note climbs (Shur on the tonic → Bayat-e Tork on the 3rd → Afshari on the 4th →
// Dashti on the 5th), then the forud brings it back. Chloe's key follows the home note.
JOURNEYS.shur = { label: "shur", home: S24.fromSteps(S24.SHUR_PATH[0].steps), persian: true, path: S24.SHUR_PATH, bpm: 66,
  tip: "Inside one Persian dastgah, Shur: the notes never change, but the home note climbs from Shur to Abu Ata (on the half-flat 2nd), Bayat-e Tork, Afshari and Dashti (the plaintive peak), then the forud brings it back down to Shur. Santur and kamancheh take turns.",
  pts: S24.SHUR_PATH.map(st => {
    const b = { 0: 0.3, 1.5: 0.38, 3: 0.45, 5: 0.56, 7: 0.68 }[st.shift];
    return { at: st.at, b, t: 0.85 + 0.2 * (b - 0.3) / 0.38, rv: 0.8 - 0.15 * (b - 0.3) / 0.38, su: 1.3 };
  }).concat([{ at: 1, b: 0.3, t: 0.85, rv: 0.85, su: 1.4 }]) };
// Makam: Turkish, exact 53-comma pitches (see TURK_PATH in scale24.js). Rast, then the
// home note moves to Dügah for Hüseynî, Uşşak and the Hicaz peak, and back to Rast.
// Oud (lute) and ney (shaku) take turns.
JOURNEYS.makam = { label: "makam", home: S24.TURK_PATH[0].pat, persian: true, turkish: true, path: S24.TURK_PATH, bpm: 70,
  tip: "Turkish makam, in true Turkish pitches (53 commas per octave, not Arabic quarter tones): opens on Rast, moves up to Hüseynî and Uşşak, peaks on Hicaz with its wide augmented second, and comes back down home to Rast. About once a minute each section leans briefly into a related makam on the same home note and returns, as a taksim does. Oud and ney take turns.",
  pts: S24.TURK_PATH.map(st => {
    const b = { Rast: 0.35, "Hüseynî": 0.45, "Uşşak": 0.52, Hicaz: 0.7 }[st.name];
    return { at: st.at, b, t: 0.85 + 0.2 * (b - 0.35) / 0.35, rv: 0.75 - 0.15 * (b - 0.35) / 0.35, su: 1.3 };
  }).concat([{ at: 1, b: 0.35, t: 0.85, rv: 0.8, su: 1.4 }]) };
// Byzantine: around the modes of the Octoechos in 72 moria (BYZ_PATH in scale24.js),
// the home note moving with each mode's base; chant and choir taking turns over the ison (drone).
JOURNEYS.byzantine = { label: "byzantine", home: S24.BYZ_PATH[0].pat, persian: true, byzantine: true, path: S24.BYZ_PATH, bpm: 60,
  tip: "Byzantine chant, in its own 72 moria per octave: from Plagal 4th on Ni through the First mode on Pa and the Second mode's soft chromatic on Di to the Plagal 2nd's hard chromatic, the peak, then back home. Sung by the chant voice and the choir taking turns, as the two choirs of a Byzantine church alternate, over the ison: low voices holding each mode's base note.",
  pts: S24.BYZ_PATH.map(st => {
    const b = { "Plagal 4th": 0.32, "First mode": 0.45, "Second mode": 0.58, "Plagal 2nd": 0.7 }[st.name];
    return { at: st.at, b, t: 0.9 + 0.15 * (b - 0.32) / 0.38, rv: 0.9 - 0.1 * (b - 0.32) / 0.38, su: 1.5 };
  }).concat([{ at: 1, b: 0.32, t: 0.9, rv: 0.9, su: 1.6 }]) };
// Where a journey peaks (its most tension, or else its brightest point), for the
// tam-tam accent; null when the peak is at the start or the end, or the journey
// has no single peak (world journeys, Endless, Map, Wait, Wake, Draw)
const journeyPeak = j => {
  if (!j?.pts || j.persian || j.endless || j.survey || j.wait || j.wake || j.label === "draw") return null;
  const key = j.pts.some(p => p.tn !== undefined) ? "tn" : "b";
  const top = j.pts.reduce((a, p) => p[key] > a[key] ? p : a);
  return top.at > 0.1 && top.at < 0.97 ? top.at : null;
};
// Spiral: the Chinese pentatonic in pure Pythagorean fifths, its home note (gong)
// moving up a pure fifth at a time, as in xuangong ("rotating the gong"). Pure fifths
// never close the octave, so the key drifts: 12 moves land on the start note 23.5¢
// sharp, and the journey's 53 moves end just 3.6¢ from home (Jing Fang's near-closure,
// 1st century BC). After that it walks on along Qian Lezhi's chain of 360 (5th century)
// until stopped. Yangqin (dulcimer), flute and the tuned gong take turns, the opera gong marks
// each move on the new home note (the tam-tam every 12th); now and then the old heptatonic's two changing tones come in. See spiralStation in scale24.js.
JOURNEYS.spiral = { label: "spiral", home: S24.CHINESE_PENTA, persian: true, spiral: true, bpm: 66,
  tip: "The Chinese pentatonic in pure fifths, its home note climbing a pure fifth at a time and never coming back: after 12 moves it is on its starting note again but 23.5 cents sharp, and by the end of the journey (53 moves) it is only 3.6 cents from home, the near-closure Jing Fang found in the 1st century BC. Then it keeps walking Qian Lezhi's chain of 360 fifths until you stop it. Yangqin, flute and a tuned gong take turns; the big opera gong, sliding down, sounds each new home note, and every 12 moves, back on the first note a comma sharp, the tam-tam blooms under it. The key shows in cents, with its place on the chain.",
  pts: [{ at: 0, b: 0.6, t: 0.9, rv: 0.8, su: 1.3 }, { at: 0.5, b: 0.62, t: 0.95, rv: 0.75, su: 1.2 }, { at: 1, b: 0.6, t: 0.9, rv: 0.8, su: 1.3 }] };
// Draw: a journey whose shape you draw on the Listen stage. The line lives here so the
// journey clock, the cards and the stage all read the same one; it can change mid-journey.
let drawnLine = defaultLine();
JOURNEYS.draw = { label: "draw", drawn: true, steady: true, home: up12(1709),
  tip: "Your own journey: draw a line on the Listen stage. High is bright, faster, drier; low is dark, slower, deeper. A gentle slope changes scales a note at a time, a steep cliff jumps.",
  at: (f) => drawnVals(drawnLine, f) };
// Wind: played live by the real wind where you are (wind.js). Never arrives, like Endless.
JOURNEYS.wind = { label: "wind", live: true, steady: true, home: up12(1709),
  tip: "Played by the real wind where you are: more wind is brighter, faster and drier, calm is darker, slower and deeper (or the other way round with invert). Gusty wind brings energy and a little tension. A wind chime tuned to the scale rings as often as the real wind would, with bursts in gusts. Never ends.",
  at: (ms) => windVals(ms) };
// Sky: the real moon and sun where you are, worked out in the browser (sky.js), played as a
// line over the journey's length like Draw; every moment stands for a real time
JOURNEYS.sky = { label: "sky", sky: true, steady: true, home: up12(1709),
  tip: "Played by the real sky where you are. Live (the default): the sky now, in real time, never ending: the sun by day, a lit, risen moon by night, and real sky events ring as they happen: sunrise and sunset, moonrise and moonset, the moon at its highest, the moon passing a bright star, the space stations crossing overhead. Or hear a span sped up: tonight, a week, a month of phases, or a day. Higher in the sky is brighter, faster and drier; down is darker, slower and deeper.",
  at: (f) => skyVals(f) };
// Video: Chloe watches a video and plays its light and motion as a drawn line (video.js),
// for exactly the video's length, the video playing on the stage
JOURNEYS.video = { label: "video", drawn: true, video: true, steady: true, home: up12(1709),
  tip: "Chloe scores your video. Choose or drop a video and Chloe watches it: its light and motion become the line (bright and busy = brighter, faster, drier; dark and still = darker, slower, deeper; invert flips it), every cut gets a hit (the biggest the gong), and it listens to the video's own sound: while people talk the music makes room for them, and their tone of voice steers it (lively = brighter, calm = darker). The video's sound plays along. Press play on the video; save with music downloads the video with everything on it. Each part has its own on/off switch. The video never leaves your computer.",
  at: (f) => drawnVals(video.line, f) };
// Tab: Chloe watches a shared tab live (tabwatch.js): its light and motion play her, cuts get hits
JOURNEYS.tab = { label: "tab", tabw: true, steady: true, home: up12(1709),
  tip: "Chloe watches any tab, live: a web page, a video, a game, a simulation. Press play and your browser asks which tab to share; Chloe reads a tiny 64 × 36 copy of it four times a second (nothing leaves your computer). Bright and busy = brighter, faster, drier; dark and still = darker, slower, deeper. A sudden big change, like a cut, gets a hit. Range: how far the picture can move the music. Hits: how big a change counts as a cut. Stop sharing (the browser's own bar) or stop to end it. Sharing a single tab works in Chrome and Edge; Firefox shares a window or the screen. Or watch: camera, and your webcam plays her: your movement most (still = darker and slower, moving = brighter and busier), the room's light a little, a sudden gesture a hit. Only light and movement are read, nothing about faces, and nothing leaves your computer.",
  at: (brain = null) => tabVals(brain) };
const ENDLESS_WINDOW = 40 * 60000;   // how much of Endless a card or the stage draws
const JOURNEY_MINS  = [5, 15, 30, 60];
// Sleep timer: stop after this many minutes, fading out over the last SLEEP_FADE seconds
const SLEEP_MINS = [15, 30, 60, 90], SLEEP_FADE = 90;
const JOURNEY_COLOR = "#e8b04a";
// Rise: Ronnie's own riffs (recorded 2026-10-18 over a 116 BPM gallop beat;
// tools/riffrec). Each is 2 bars with E as its root, plus a 250 ms tail, and
// starts 4 ms before its downbeat. bpm = the tempo he actually played it at
// (the beat was 116); playback rate corrects for it.
const RISE_RIFFS = [{ f: "rise_riff_1.wav", bpm: 114.8 }, { f: "rise_riff_2.wav", bpm: 116.6 }];
const RIFF_BPM = 116, RIFF_ROOT = 4, RIFF_BARS = 2, RIFF_GAIN = 0.6, RIFF_PRE = 0.004;
const journeyAt = (j, f, run) => {
  if (j.endless) return j.at(f * ENDLESS_WINDOW);
  if (j.wait) return j.at(f, run?.drop);
  if (j.tabw) return j.at();
  if (j.drawn || j.sky) return j.at(f);
  if (j.live) return { ...j.at(Date.now()), b: windHistoryAt(f), tn: undefined };   // cards and the stage: the last 10 minutes of wind (no hill)
  if (j.survey) return j.at(f * (run?.mins ?? 30) * 60000, run?.seed);   // a card draws a 30-minute run; the stage, this one
  const p = j.pts;
  let i = 0;
  while (i < p.length - 2 && f > p[i + 1].at) i++;
  const a = p[i], b = p[i + 1];
  const x = Math.min(1, Math.max(0, (f - a.at) / (b.at - a.at)));
  const s = (1 - Math.cos(Math.PI * x)) / 2;   // ease in and out of each waypoint
  const out = {};
  for (const k of ["b", "t", "rv", "su", "e", "tn"]) if (a[k] !== undefined) out[k] = a[k] + (b[k] - a[k]) * s;
  return out;
};
const patSemis = toSemis;

// Arpeggio rhythm patterns: arrays of step durations in eighth-note units.
// Single notes use each value directly; chords use value × 2.
const ARP_RHYTHM_PATS = {
  even:   [2],           // straight quarters
  swing:  [3, 1],        // dotted-eighth + sixteenth (3:1 swing)
  gallop: [1, 1, 2],     // 16th-16th-8th forward gallop
  waltz:  [4, 2, 2],     // half + quarter + quarter (3/4 feel)
  clave:  [3, 3, 4, 2, 4], // son clave
};

const DARK_K = {
  bg:  "#060a0e", bg2: "#0a1219", bg3: "#0e1822",
  br:  "#35485b", t1:  "#aec1cb", t2:  "#95b1c3",
  a:   "#e8922a", ag:  "rgba(232,146,42,0.07)",
  txt: "#cbe5f1", lbl: "#a5cbde", title: "#daebf3",
  demoB: "#0a1a0a", demoBr: "#1a3a1a", demoT: "#a5cba5", demoT2: "#81bc81", demoT3: "#81ae81", demoT4: "#679567",
  demoEL: "#0f2a0f", demoE1: "#0d220d",
  wh: "#0a1219", whBr: "#405971", whTxt: "#85aabd",
  keyW: "#c8dde4", keyWBr: "#90b4bf", keyB: "#0e161b",
  modB: "#0d1520", modBr: "#35495d", modT: "#daebf3", modST: "#90aebe",
};

const LIGHT_K = {
  bg:  "#f0f4f7", bg2: "#ffffff", bg3: "#e4eaef",
  br:  "#a8b8c4", t1:  "#1a2830", t2:  "#4a6676",
  a:   "#d07818", ag:  "rgba(208,120,24,0.10)",
  txt: "#1a2830", lbl: "#3a6070", title: "#0a1820",
  demoB: "#edf8f0", demoBr: "#9ed4aa", demoT: "#2a7040", demoT2: "#3a8a50", demoT3: "#4a7060", demoT4: "#2a5a40",
  demoEL: "#b0dcc0", demoE1: "#d8f0e0",
  wh: "#e8eef4", whBr: "#9ab8cc", whTxt: "#5a7888",
  keyW: "#f0f4f6", keyWBr: "#a8c4d0", keyB: "#2a3a44",
  modB: "#ffffff", modBr: "#c0d0dc", modT: "#0a1820", modST: "#4a6878",
};

const PRESETS = [
  { l: "std modes",   f: "hep-6" },
  { l: "pentatonic",  f: "pen" },
  { l: "hexatonic",   f: "hex" },
  { l: "heptatonic",  f: "hep" },
  { l: "octatonic",   f: "oct" },
];

/* ═══════════════════════════════════════════════════════
   HELPER COMPONENTS
═══════════════════════════════════════════════════════ */

function Sec({ label, children, K }) {
  return (
    <div style={{ padding: "10px 14px", borderBottom: `1px solid ${K.br}`, flexShrink: 0 }}>
      <div style={{ color: K.lbl, fontSize: 9, letterSpacing: 3, marginBottom: 7, display: "flex", alignItems: "center" }}>
        {label}
      </div>
      {children}
    </div>
  );
}

function Lbl({ children, K }) {
  return <div style={{ color: K.lbl, fontSize: 9, letterSpacing: 3, marginBottom: 5 }}>{children}</div>;
}


// Help modal
const HELP_SECTIONS = [
  { title: "WHAT IS CHLOE?", body: "Chloe generates every possible scale from 3 to 8 notes, and with outside on, the denser 9 to 12 note ones too. Scales with 3 or more notes in a row a semitone apart are kept apart as outside scales: they're hidden unless you switch on outside, under the scale search, and then Auto uses them about one pick in three, like passing tones. Chloe4 goes beyond the piano's 12 notes: quarter tones for Arabic maqam and Persian dastgah, exact Turkish makam pitches (53 commas per octave), and real intonations stored in cents (just, Pythagorean, the overtone series, Shur as played); see WORLD SCALES & TUNINGS. Use it to hear how different scales sound over a drone note and develop your ear for modal colour. It has two doors: Listen, where you pick a journey and press play, and the Studio, with every scale and setting. This help covers both." },
  { title: "LISTEN", body: "The simple page: pick a journey, press ▶, and Chloe plays it. The stage at the top shows the light show, the journey's path and a dot for where you are on it. Under the journey cards: LENGTH (5, 15, 30 or 60 minutes; Endless has none), and orchestra, drums and drone switches. The world row sets the surroundings (see WORLDS). While drums are on, a row picks their feel; wander lets them roam across every style. The sleep timer (15 to 90 minutes) stops the music, fading out over the last 90 seconds. While it plays, ♥ more of this steers Chloe toward what you're hearing; in Map it only marks the moment. ⏺ record this journey saves a WAV. copy link, under record, copies a link to the journey with your current sound; whoever opens it presses ▶, and Auto makes its own picks, so the shape is the same but not every note. On the DRAW card, draw your line straight on the stage; clear appears beside LENGTH with a scales row (all scales, western, maqam · dastgah, turkish, real intonation), and the link carries your line and that choice. STUDIO → goes to the full app, and LISTEN in the Studio's top bar comes back." },
  { title: "BINARY NOTATION", body: "Each scale is a binary string written root-first (leftmost digit = root), so it reads like the scale. 1 = active, 0 = inactive. Ordinary scales show 12 digits, one per semitone, with their familiar number (Ionian = 2741). Scales with quarter tones show 24 digits, one per quarter tone, and a 24-step number. Search takes either form. The MAQAM group holds Arabic maqamat with quarter tones (Rast, Bayati, Saba, Huzam and their modes, such as Sikah and Iraq); quarter-tone notes are named half-flat, e.g. E½♭. Scales are grouped into families sharing the same interval structure - e.g. hep-6 contains all 7 standard modes." },
  { title: "WORLD SCALES & TUNINGS", body: "Every scale is stored as its pitches in cents above the root (100 cents = a semitone). Four groups sit below the Western ones in the sidebar. MAQAM · DASTGAH · QUARTER TONES: Arabic maqamat (Rast, Bayati, Saba, Huzam and their modes, such as Sikah and Iraq) and Persian dastgahs (Chahargah, Homayun; Shur, Segah and Mahur share notes with Bayati, Sikah and Ionian and show both names), on a 24-step grid, half-flat notes written E½♭. TURKISH MAKAM · 53 COMMAS: Rast, Uşşak, Hicaz, Bûselik and their modes (Hüseynî, Kürdî) in true Turkish pitches; a whole tone is 9 commas, codes show the steps in commas (Rast = 9·8·5·9·9·8·5), and B⁻¹ means B one comma flat. BYZANTINE · 72 MORIA: the diatonic (12·10·8 moria a tetrachord), soft chromatic (8·14·8) and hard chromatic (6·20·4) genera of Byzantine chant and their modes (First mode, Second mode, Plagal 2nd, Plagal 4th…); 1 morion ≈ 16.7¢, intervals shown as 12m. REAL INTONATION · CENTS: Just major and its modes (pure ratios, 3rds 14¢ low). Just major is note for note Ionian with TUNING set to just; the difference is in its modes, which keep that one C-major tuning like a fixed just keyboard, so some have a sour 'wolf' 5th (Just Dorian's is 680¢). For pure intervals on any scale, from its own root, use the TUNING switch (equal / just / pyth) instead., Pythagorean major and its modes, the overtone scale (harmonics 8–14) and Shur as played (measured, Abdoli); notes show their offset, e.g. E−14¢. Search maqam, makam or real to find each group. Sources and details: docs/IDEA_MAQAM.md in the Chloe4 repo." },
  { title: "RESOLUTION", body: "The RESOLUTION slider (Studio, under TUNING) sets how finely the octave is divided when notes are played: every pitch is rounded to the nearest of that many equal steps, from 12 to 1200. 12 = piano: quarter tones, Turkish and cents scales collapse onto it. 24 = quarter tones: maqam and dastgah come alive. 53 = Turkish commas, and just intervals within about a cent. 1200 = cents: exact, every scale as stored. Buttons jump to 12, 24, 31 (Huygens), 41, 53, 72 (Byzantine chant) and 1200. Slide slowly up with Rast or Just major playing to hear the music sharpen into its true shape; in-between values like 64 put some intervals noticeably off, which is why those numbers matter. The wheel shows a tick per step (a fine ring past 150), and the note names follow what you hear. The Persia and Shur journeys raise it to at least 24, Makam to at least 53 and Byzantine to at least 72 when they start (never lower), with a short note beside the slider. Brightness, the scale list and journeys stay on the exact cents. Saved, and carried in share links (edo=)." },
  { title: "BRIGHT FEEL", body: "Studio, under RESOLUTION: a slider from ROOT to FELT for how journeys judge a move toward brighter or darker. Root (0%) = by each scale's fixed brightness, measured from the root, as always. Felt (100%) = also by what you've just heard: every note leaves a memory in the ear that grows the longer and louder it sounds and fades over about 3 seconds; the drone counts as a root held all the time. A move that changes a note you're holding (a long E dropping to E♭) is felt strongly; the same move when E hasn't sounded lately slips by. Still heading for the journey's target, felt picks hidden moves when it's close and moves you'll feel in the right direction when it's further off. In between blends the two. WANDER lets Chloe drift the slider itself, slowly and smoothly, on overlapping waves of a few minutes, so it shifts under you. While it's on, WANDER SPEED sets how fast (¼× ≈ 16 minutes a sweep, 1× ≈ 4, 4× ≈ 1) and WANDER RANGE how far: 100% sweeps from root to felt, less drifts around where the slider was when you switched wander on. On the Listen page: felt (on/off) and felt ~ (wander). The wheel glows on the notes being held, more strongly the further toward felt. The difference is biggest with the drone off and a melody that lingers." },
  { title: "MOOD: CHILL ↔ EPIC", body: "Studio, under BRIGHT FEEL (chill, epic and mood ~ on the Listen page): one slider that leans everything Auto and the journeys do. Toward chill: slower (to −18%), notes ring longer, deeper reverb, drums and orchestra calmer, soft sounds (space, felt, glass, pads), consonant scales. Toward epic: faster (to +18%), punchier notes, drier, drums and orchestra busier (fills, marches, timpani), bold sounds (guitar, saw, leads), more tension allowed. The middle (neutral) changes nothing; double-click the slider to return there. A journey keeps its shape and mood sets how chill or epic it's played. The BPM shown stays yours; mood scales it as it plays. WANDER drifts the mood slowly on its own, with WANDER SPEED (¼× ≈ 19 minutes a sweep, 4× ≈ a minute) and WANDER RANGE (100% = chill to epic; less = around where you set it). Saved, and carried in share links." },
  { title: "WORLD SCALES SLIDER", body: "Studio, under MOOD: how often Auto picks a world scale (maqam · dastgah, Turkish makam, real intonation). NATURAL = as they fall in the full list: about 1 pick in 10, and the cents scales (real intonation) only about 1 in 35. Move the slider to set the share yourself, from 0% (never, Western only) to 100% (always); world picks take the three groups in equal turns, so cents scales come up as often as the others. Journeys that pick by brightness follow it too; Persia, Shur, Makam and a draw journey limited to one kind of scale keep their own scales. WANDER drifts the share slowly on its own, with WANDER SPEED (¼× ≈ 21 minutes a sweep, 4× ≈ a minute) and WANDER RANGE (100% = from Western only to world only; less = around where you set it), so stretches of familiar scales give way to stretches of world ones and back. Saved, and carried in share links (ws=, wsw=)." },
  { title: "BRIGHTNESS SORTING", body: "Within each family, modes are sorted bright to dark by summing their active semitone positions (raw brightness). Lydian scores highest (raised 4th), Locrian lowest (flatted 2nd and 5th). This mirrors the circle-of-fifths: Lydian → Ionian → Mixolydian → Dorian → Aeolian → Phrygian → Locrian. Positions count in semitones, so quarter tones and cents scales score in between: Rast 37 (beside Mixolydian), Bayati 34.5 (between Aeolian and Phrygian), Just major 37.6. The sidebar and scale list show the raw brightness score (e.g. Dorian = 36). The EEG system uses a separate normalized brightness (0.0–1.0) that adjusts for note count, so pentatonics and tetratonics are comparable to heptatonics — Dorian normalizes to exactly 0.5 as the neutral midpoint." },
  { title: "SCALE WHEEL", body: "The circle shows the 12 chromatic notes, with a small dot for each quarter tone between them (24 positions). Active tones are highlighted and connected by a polygon; a quarter-tone note gets its own labelled dot (E½♭), and a Turkish or cents note lights the nearest dot with its exact name (B⁻¹, E−14¢), drawn at its true angle. Wide polygons = sparse scales. Compact polygons = denser chromatic scales. A perfect regular polygon = equal temperament." },
  { title: "SEARCH & FILTER", body: "The left sidebar has a search box that filters scales by name as you type — results narrow to only matching modes within each family (e.g. searching 'dorian' shows just the Dorian row, not all 7 modes). The NOTES buttons below it (3 to 12) pick how many notes per scale: click a number for only that size (5 = pentatonics), click a second number for everything between (5 then 7 = pentatonic to heptatonic), click all (or the single number again) to reset. The range also limits what Auto and the journeys pick (the Persia, Shur and Makam paths keep their own scales), so it sets how many corners the polygon has. Scales with 9 to 12 notes all contain a cluster of semitones, so they are outside scales (Nonatonic, Decatonic, Hendecatonic, Chromatic): switch on outside to see and hear them; with a 9–12 range Auto then picks only those. The sus chip (or searching 'sus' or 'suspended') shows suspended scales: no 3rd, so neither major nor minor, with a 5th and a 2nd or 4th. These compose with each other and with the header filter bar. The header filter accepts comma-separated terms: family ID (hep-6), group prefix (pen, hep, hex), scale name, binary fragment, decimal value, or interval pattern (2-2-1). The star button on any row marks a favourite; the favs button in the header shows starred scales only. Custom names are searchable too." },
  { title: "A/B SCALE COMPARISON", body: "Pin any scale as a reference point using the ⊿ pin button next to its name in the info panel. An A/B panel appears below showing both the pinned scale (B) and your current selection (A). Click either side to jump between them instantly — both play at the same root, tempo, and settings so you can hear the contrast directly. The A side automatically tracks whatever you're playing when you're not on the pinned scale, so browsing the list always updates A. The × button clears the comparison." },
  { title: "NAMING SCALES", body: "Any scale without a built-in name shows a pencil icon (✎) in its row. Click it to open an inline text field and type your own name. Press Enter or click away to save; Escape to cancel. To edit or clear a name, click the pencil next to it. Custom names appear in the info panel, show up in saved moments, and are fully searchable. They persist in your browser across sessions." },
  { title: "PLAYBACK", body: "Drone sustains the root note. DRONE OCT drops it 1–3 octaves. DRONE VOL sets its level independently. DRONE TONE darkens or opens it. DRONE TYPE sets the drone sound: sine (clean + sub-octave), organ (additive harmonics), pad (detuned shimmer), strings (bowed saws with tremolo), tanpura (Indian root/fifth/octave pulsing), throat (Mongolian throat singing with a whistled overtone melody), jaw harp (a plucked reed in a rhythm), juno (an 80s polysynth pad), dam (a second duduk holding the home note), chant (monks on a low om), ison (the low voices of a Byzantine choir holding the home note, each breathing on his own so it never stops), didge (a didgeridoo), and white, pink and brown (noise with no pitch, from hissy to a soft low rumble). Play steps through the scale in Arpeggio or Melody mode. OCTAVES (1–3) expands playback across multiple octaves. Click the direction button to cycle: ascending, descending, or random. RHYTHM sets the note-spacing pattern: even, swing, gallop, waltz, or clave. Melody uses a weighted random walk with octave leaps. CHORD layers multiple scale tones per step: power (root+5th), sus2 (root+2nd+5th), sus4 (root+4th+5th), triad, 7th, or all notes at once. Sus chords use real intervals and leave out any note the scale doesn't have. BEAT adds drums, from soft brushes and hand drums to breakbeats and the worlds' own styles (hold the pointer on the BEAT label for the full list). GROUPS plays the line in repeating groups of notes that run against the 4-count. If a heart rate sensor is connected, a ♥ button appears showing live BPM — click it to instantly set tempo to your heart rate." },
  { title: "SOUND", body: "When a journey or world plays its own sound (Makam: oud and ney; Persia and Shur: santur and kamancheh; Byzantine: chant and choir; Ocean: whale…), that instrument gets a dashed outline in the row, while your own choice stays solid. The instruments are synthesised in the browser using Web Audio, except choir and oohs, which are sampled. piano = detuned triangle oscillators with harmonic decay. guitar = Karplus-Strong style noise burst. xylo = marimba-ratio harmonic partials. space = detuned sines with LFO vibrato. lute and fiddle = Mongolian strings. dx7 = an FM electric piano. duduk = the Armenian duduk, played like a singer: one breath carries a whole phrase, the notes sliding into each other, its colour dark when soft and reedy as it swells, never quite still (the small wobbles of a voice, a vibrato that blooms late and drifts), the air in it pulsing with the reed and changing from phrase to phrase, and a little sigh in pitch as a phrase ends. whale = low, gliding whale song. kalimba = a thumb piano. felt = a felt piano. hang = a handpan. shaku = a shakuhachi-style bamboo flute. glass = a glass harmonica. chimes = a wind chime's metal tubes struck by the clapper, the same tubes as the Wind journey's chime: a clear note over the tube's uneven overtones, a slow shimmer, and a long ring that carries on under the next notes (low notes go up an octave). dulcimer = a hammered dulcimer. pan = a steel pan. whistle = a tin whistle. synlead = a big saw lead. choir = a sampled choir singing “ah” (the chant voice stands in for it for the few seconds it takes to load). oohs = sampled voices on a soft “oo”. chant = a few men singing the line together, each with his own vibrato, the vowel following MOOD (“oo” when chill, “ah” when epic) and opening through long notes, scooping up into notes or gliding from the last; synthesised, so every microtone lands exactly. gong = a tuned gong, as in the gong circles of Thailand, Burma and Java: a soft mallet, a clear note over metal's uneven overtones, and a long ring that beats slowly. tamtam = the big flat Chinese gong: a hum under well over a hundred overtones, blooming from dark to shimmering over a second or two after the strike, then ringing out for 10–20 s (the oldest of more than four rings is damped; the tuned gong stands in for the second it takes to prepare). The tam-tam also sounds on its own at the big moments: the peaks of Storm and Rise, the orchestra's big resolutions and the last stab of its march, now and then in the Temple world, and on every 12th move of Spiral, never closer than 20 s. opera = the Chinese opera gong, whose pitch slides after the strike: notes under G3 play the big one (daluo), dropping, higher ones the small one (xiaoluo), rising with a bright “jing”. saron = the gamelan metallophone: a bronze bar struck with a wooden mallet, a bright clang, damped by the next note. sitar = the sitar of North India, synthesised from the physics of its strings: the buzz of the jawari bridge (the main string brushing a wide curved bridge), the sympathetic strings tuned to the scale that ring on their own when a note matches them, the pluck going a touch sharp and settling, notes now and then pulled into from the last (meend), and in a raga its special notes swinging or falling into place as the sources describe; every pitch exact to the cent. Or choose a raw wave: sine, triangle, square or sawtooth. VOL sets note volume. REV adds convolution reverb. DEL sets delay wet level. D.T sets delay time in seconds (try 0.125, 0.25, 0.375, 0.5 for rhythmic values). A= sets concert pitch (432–440 Hz). BPM sets tempo." },
  { title: "SHARE / URL", body: "The share button encodes all settings into the URL and copies it to clipboard. Paste or bookmark to restore the exact session: scale, root, instrument, BPM, tuning, chord mode, and more." },
  { title: "⟲ AUTO MODE", body: "Auto mode explores scales automatically without needing an API key. It randomly picks from the pool you choose (named scales, all scales, or suspended, which travels through every suspended scale before repeating any), with a new pick every 12–16 seconds. A pick can change the arpeggio direction, chord voicing, sound, BPM, reverb, delay level and delay time. Rhythm and groups can't blend, so they change on only about 1 pick in 4. The key changes on about 1 pick in 8, mostly up a 4th or a 5th, but not in The Wait, Endless, Map or Rise (Celtic has its own lift of a whole step). AUTO TEMPO sets how the tempo moves: drift wanders in small steps, and bursts holds your BPM with a short push or pull now and then. The ⚙ menu has a tick for each thing Auto may change. Each choice is logged in the demo log panel; click any entry to jump back to that scale. Use Loop to freeze on a scale you like, and Save to capture it." },
  { title: "◇ JOURNEYS", body: "JOURNEY in the playback controls gives Auto a destination instead of wandering. Dawn = dark to bright; Dusk = bright to dark, slowing, with longer notes and deeper reverb; Descent = bright, down into the dark and back up; Storm = calm, a storm of clashing scales and faster tempo peaking about 60% of the way in (the orchestra at full energy if it's on), then calm; Rise = epic and energizing, a build to a big bright peak with one breath on the way, starting at its own 116 BPM, bold sounds, the orchestra driving and marching (choosing it in Listen turns on the orchestra and a drive beat); Trailer = a film trailer in three acts with cinematic hits, synthesised on the key's root: act 1 dark and sparse, a slow sub-bass boom now and then; act 2 the tension climbs, a braam (the big brassy blast) on each turn and a falling downer; a 6-second riser (the music hushing for its last half second) into the darkest, tensest point about 70% in, where the tam-tam blooms; act 3 the hits come fast, a second riser into the title hit near the end, brighter, then falling away to a last boom; holding after it arrives, a boom now and then (it is loud and bass-heavy: start with the volume low; the same four hits are on test buttons in the Studio under CINEMATIC); Hymn = Mesomedes' Hymn to the Sun (Crete, 2nd century AD), one of the three ancient Greek hymns Vincenzo Galilei printed in 1581, the first ancient music ever published (his source, Girolamo Mei, found them in manuscripts): sung by the sampled choir an octave below the written line, over a plucked kithara string, everything else faded out; the notes are Pöhlmann and West's (2001), barred in 2/4 after Landels (1999), read from the CC BY-SA transcription on Wikimedia Commons; the tempo (quarter = 66) is Chloe's choice. The key goes to A and the scale to A Phrygian, the hymn's own notes, which is the scale the Greeks called Dorian: the names slipped a step in the Middle Ages. About 2½ minutes, then 8 seconds of quiet and it is sung again (with ⏺ rec running it ends after one and saves the take); Wait = a steady pulse through suspended scales, then the drums fall away and one suspended scale holds with no 3rd, slowing and widening, until late in the journey the 3rd arrives, major or minor, and the pulse returns (it turns on a drone and, if there's no beat, a downtempo one. The drone travels too: a didgeridoo under the pulse, slowly becoming an airy pad over a low root, then blooming into strings at the drop, with the same 3rd. Untick Drone Type in ⚙ to keep your own drone instead. A very faint jet crosses during the pulse, and a high, distant one approaches through the last minute of the wait and passes overhead at the drop; untick Jet in ⚙ to leave them out). Wake = built to keep you awake: it climbs fast from 102 toward 162 BPM, never dips, and keeps breaking its own pattern at uneven times, every minute or so at first and every 15 to 35 seconds by the end, with sudden stops, drums dropping out and slamming back, tempo lurches, key jumps, flips between line and arpeggio, and new drum styles. It turns Smooth off and, if there's no beat, brings in a drive beat. On arrival it holds at the top and keeps surprising you until you stop it; Draw = your own journey: draw a line on the Listen stage, high for bright, faster and drier, low for dark, slower and deeper; a gentle slope changes scales a note at a time and a steep cliff jumps; copy link shares it; Endless = no destination, a slow, calm wander that leans dark, with soft sounds, long notes, deep reverb and slow echoes, no tempo surprises or key changes, and percussion coming and going on its own. It never arrives, so it plays until you stop it (or the sleep timer does); Wind = played live by the real wind where you are, like a wind chime: type a zip code or city (or use your location) and more wind is brighter, faster and drier, calm darker, slower and deeper; gusty wind brings energy and a little tension; invert flips it so windy is dark. A wind chime (on unless you turn it off) hangs in it: seven metal tubes tuned to every other note of the scale, from middle C up, the higher ones softer, struck as often as the real wind would (one now and then in calm air, ringing steadily in a strong wind) with bursts in gusts, more often the bigger the real gusts; when each strike lands is chance, as with a real chime, and with direction on it hangs on the side the wind comes from. Only the chime fades the music out and leaves just the wind chime, played by the real wind. Tempest weather station owners can paste a personal access token (made at tempestwx.com) to play from their own station live: the wind every 3 seconds instead of every 15 minutes, so real gusts ring the chime as they happen and no gusts are invented, each lightning strike it detects rolls thunder (nearer louder and sharper), and its rain brings a soft rain wash; the token stays in the browser and is never in a link. With direction on (the default), where the wind comes from counts too, as if facing north on a map: from the west the music leans left, from the east right, a north wind a little darker and cooler, a south wind a little brighter and warmer; direction off = only how much wind. The wind comes from Open-Meteo, updated about every 15 minutes, and the music glides from one real reading to the next; the gusts switch (off unless you turn it on) adds gusts and lulls in between, invented by Chloe but sized by the real gusts. Your location is rounded to about 10 km and stays in your browser. It never ends. Moonlight (off unless you turn it on) lets the real sky set the colour under the wind, as in Sky (the same two switches), the wind moving it half as far either side, and the sky's events ring as they happen, as in Sky; Sky = played by the real sky where you are, worked out in your browser from the moon's and sun's real positions (the same sky math as Luna). Live (the default) = the sky now, in real time, never ending: the sun's height by day, a lit, risen moon by night, changing as slowly as the sky does; the stage shows 6 hours back and 6 ahead with now in the middle, the events marked. Real events ring as they happen: sunrise and sunset strike the tam-tam, moonrise and moonset the tuned gong (moonset a 4th lower), the moon at its highest rolls three chime tubes, the moon passing close to a bright star (Aldebaran, Antares, Regulus, Spica, within 5°) rings a high glass note and covering one adds the gong, and the space stations (ISS, Tiangong) crossing overhead: the small opera gong as one rises, two high tubes at its highest, and while it's up one high tube every 15 to 25 seconds on its side of the sky, louder the higher it is. They ring whether or not you could see them (cloud, daylight); the stations' orbits come from CelesTrak, which is never told where you are. The hear buttons play each sound now; sky events ring: off leaves just the colour. Things up there also make sounds of their own, outside the music. Satellite beeps (on unless you turn them off): while a space station is up, a radio beep every 6 seconds from its side of the sky, the way Sputnik's 20 MHz beacon sounded on a radio, its pitch sliding down through the pass with the station's real Doppler (about 1,400 Hz coming toward you, 600 going away); off = a high chime tube instead. More satellites (off unless you turn it on) adds Hubble, the ham radio satellite SO-50 and the Meteor-M2 3 and 4 weather satellites to the two stations: each a single softer beep while it's up, logged, and named in what's up now, the log marking a pass you could see (lit by the sun while your sky is dark); they don't move the colour; a link can turn it on with ms=1. Moon echo (on unless you turn it off): while the moon is up, the music comes back faintly after the real time a radio signal takes to reach the moon and return, about 2.5 seconds (2.4 at its nearest, 2.7 at its farthest). Aircraft (off unless you turn it on): real planes within 40 km, from the volunteer networks that collect the position every plane broadcasts (adsb.fi, adsb.lol), each a jet from where it is, louder the nearer and duller the farther, heard late from where it was when its sound left it (about 3 seconds per km, so a high jet sounds behind where it is), its pitch shifted by its real Doppler; turning it on sends a square about 55 km across, never your place, to Chloe's small relay on rnorth.com, which asks the networks and keeps nothing; the planes count as things in the sky too. Your place is rounded to about 10 km, so a plane heard overhead can be a few km off. Plane passing plays a made-up plane 3 km up crossing overhead. Spheres (off unless you turn it on) = Kepler's harmony of the spheres (Harmonices Mundi, 1619), live: six quiet voices under the music, one for each planet he knew, Saturn lowest to Mercury highest, each one's pitch following how fast that planet is really moving around the Sun now. Kepler found each planet's fastest against its slowest makes an interval, so each voice climbs and falls through its own once an orbit: Saturn a major third (29 years), Jupiter a minor third (12 years), Mars a fifth, Earth a semitone (highest in early January, when we're nearest the Sun, lowest in early July), Venus barely moving, Mercury more than an octave every 88 days. The ratios between the planets are real too, folded into octaves (the octaves are Chloe's choice), with Saturn's average on the key's root; a planet above your horizon sings a little louder. In one sitting they barely move: it's the chord the solar system is making this season. The spheres button plays it for 18 seconds. Birds (off unless you turn them on): real birds near you, from BirdWeather, where thousands of listening stations (BirdWeather PUCs and BirdNET-Pi boxes) run the BirdNET bird-ID model on their microphones day and night. Each bird a station hears plays as that station's own recording, a few minutes after it sang, from the station's direction (as if facing north), quieter and duller the farther it is, within 30 km; only calls BirdNET is fairly sure of (70% or more), since it does mishear. Choose one station from the list to hear only it, as if next door (yours, or a neighbour's). Turning birds on sends BirdWeather a square about 110 km across around your area, never your place. Recent birds count as things around you for the sky's views too. Latest bird plays the newest one again. A link can turn birds on (bd=1) or follow one station (bs= and the station's BirdWeather number); copy link adds bd=1 when birds are on, never a station. Sky sounds only (off unless you turn it on) fades Chloe's music out and keeps just the sky's own sounds: birds, planes, satellite beeps, the spheres and the sky's events, the moon echo echoing them instead (in Wind the wind chime stays unless you switch it off); a link can turn it on with so=1. Quakes (off unless you turn them on): every recorded earthquake (USGS, M2.5 and up, the past day) that would reach you, heard when its waves really arrive, as worked out from the real travel times through the Earth (iasp91): a dry knock for the first (P) waves, a deeper thud for the slower S waves, a long low rumble for the surface waves, from the quake's direction. Small quakes count only nearby, big ones from anywhere: a big quake on the other side of the world reaches you in 14 to 20 minutes, and past 105° the Earth's core shadows you, so only a faint first knock arrives and no S waves. From M6.5 the whole Earth rings at its own notes (its normal modes, the lowest about 54 minutes a cycle, sped up a million times) when the surface waves arrive, its breathing mode humming on long after. The USGS list is the whole world's, so nothing about where you are is sent; a link can turn quakes on with qk=1. A quake arriving plays the three sped up; the Earth bell plays the bell. Ground (off unless you turn it on): the real ground under the nearest Raspberry Shake (a citizen seismometer in someone's home or school, within 80 km): its motion, traffic and footsteps, the day-and-night rhythm of people, wind on the building, the ocean's waves where it's quiet, local quakes, played at its real pace as a low drone on the key's root (the ground's motion ring-modulates the tone, so its rhythm and roughness play around the root). The shared archive runs about 30 to 60 minutes behind, so you hear the ground as it was then, and the page says how long ago. The ground's last hour plays an hour of it sped up 360×, ten seconds. Turning it on sends Raspberry Shake a square about 110 km across around your area, never your place; a link can turn it on with gr=1. What was that? says the most recent thing that sounded; what's up now? says the sky as it stands (the moon, the sun, the planets after dark, satellites overhead, and with them on the nearest plane, the latest bird and any quake on its way); say each (off unless you turn it on) names each thing as it sounds, no more than one every 20 seconds, a run of the same kind said together, the music dipping while it speaks. It's your browser's own voice, so nothing is sent. The log lists everything that sounded today, newest first, each with a link to where it came from (the USGS quake page, the BirdWeather station, the plane on a live map); save log downloads it as a file. It's kept only in this browser. What's up counts: the moon by how high and full it is, the naked-eye planets after dark by how high and bright (Venus most, Mercury least), and a space station swelling and fading as it passes. THE SKY chooses how they set the colour. Half full (the default): empty sky = dark, each of them brings light. Half empty: an empty sky is brightest and each of them darkens it, a reason to go out and look what's there. Stoic: the scale never moves; it stays on the centre, Dorian (the one mode that reads the same upside down, and midway between brightest and darkest), or your home scale if you've chosen a home tradition, while everything up there still sounds. Equanimity: it feels each thing and comes home: something arriving lifts the colour, staying lets it settle back to the centre over about half an hour, leaving dips it, then home again, so a whole pass balances out. Sun counts: no (the default) leaves the sun its own job, brightening the day, so these only move the night (equanimity leaves the sun out); yes makes the sun one more thing up, so a half-empty day goes dark, and with equanimity sunrise lifts it and sunset dips it before both settle home. Not month, which follows the phase. Or hear a span sped up: Tonight = the moon's height across the night, sunset to sunrise (or from now, if it's already dark), scaled by how lit it is, so a full moon climbing high is bright and a moon below the horizon sits dark; Week = the same over seven days, each moonrise and moonset showing, the phase changing; Month = 29½ days of phases, new moon darkest, full moon brightest (it needs no place); Day = 24 hours, the sun's height by day, lifted at night by a lit, risen moon. The whole span plays over LENGTH, sped up, and the stage shows the real time and where the moon was at each moment. Start on any date, past or future, or now. It shares the Wind journey's place, rounded to about 10 km and kept in your browser; links carry the mode (sk=) and date (sf=), never the place, so a shared link plays the sky over the listener's own home; Video = Chloe scores your video: choose or drop a video and Chloe looks at 60 moments of it, how bright each is and how much is moving, and makes that a line (the follows slider mixes light and motion; invert makes a bright picture dark music); play runs the music for exactly the video's length with the video on the stage (muted), each cut in the video (white marks under the line) gets a hit, a soft low boom with a shimmer, bigger for bigger cuts, and the biggest strikes the gong (hit on cuts: off to leave them out); the video's own sound plays along (video's sound: off for Chloe alone), and Chloe listens for people talking (marks under the line) and makes room while they speak, and with voice tone on, how lively they sound (higher than their usual pitch, more movement, louder) brightens the music and shortens its notes while they talk, calm talk darkens it and draws the notes out; the marks turn blue (calm) to orange (lively); it reads energy, not mood, so happy and angry both count as lively, quieter and with the middle frequencies cleared for the voice (make room for talking: off to keep the music full); save with music plays it from the top and downloads the video with Chloe's sound on it (MP4 where the browser can, otherwise WebM; it takes as long as the video, keep the tab in front). The video never leaves your computer; Map = for measuring with a headband: brightness, tempo, energy and tension each move around their whole range on clocks of their own, the drums come and go and the worlds take turn about, so everything gets heard early and late in the session and ◇ patterns can compare them fairly. Best at 30 or 60 minutes, sitting still; it keeps shuffling until you stop it; Persia = a tour of the Persian dastgahs: opens on Shur, climbs through Homayun, Segah and Chahargah to a bright peak on Mahur, then comes back down to Shur, santur and kamancheh taking turns, no key changes; Shur = inside one dastgah, as a performance moves: the notes stay the same while the home note climbs (Shur → Abu Ata on the half-flat 2nd, the key sitting on the quarter tone → Bayat-e Tork on the 3rd → Afshari on the 4th → Dashti on the 5th) and the forud brings it home; the key follows the home note; Makam = Turkish, in true 53-comma pitches: Rast, then Hüseynî and Uşşak on Dügah, Hicaz at the peak, back down to Rast, oud and ney taking turns; it turns on the makam darbuka beat, whose usul changes with each section (Düyek, Sofyan, Semai, Aksak 9/8 at the peak, Curcuna 10/8); Byzantine = chant in 72 moria: Plagal 4th on Ni, the First mode on Pa, the Second mode's soft chromatic on Di, the Plagal 2nd's hard chromatic at the peak, then home, sung by the chant voice and the choir taking turns over the ison, low voices holding the mode's base note (it turns the drone on and sets it to ison; untick Drone Type in ⚙ to keep your own). Whistle = whistled Turkish, as in the Black Sea village of Kuşköy, where people talk across valleys by whistling: two people call to each other, one on the left and one on the right (Hasan in the hazelnut orchard, tea and dinner ready, the cows by the stream), each line shown in Turkish and English. With spoken first on (the default), each line is said first in Turkish from that person's side, then whistled from the same side; the voice is Piper's Turkish text-to-speech voice (tr_TR-dfki, trained on the DFKI dataset, CC BY-NC-SA 4.0), recorded once into Chloe so every browser hears the same voice, the second speaker the same voice raised 6%. The whistle is a model built from published measurements, not a recording: Turkish vowels whistled as pitch levels, /i/ highest, in three bands near 2600, 2100 and 1600 Hz (Meyer 2005), each vowel held about a quarter longer than spoken, the last of a line longest, stressed vowels a little higher; consonants become glides and short silences shaped by where the tongue is (the shapes are Chloe's simplification); the second whistler 6% higher so the two can be told apart; a faint echo off the far slope. The music fades out and it plays until you stop it. Why both together: in Kuşköy, spoken Turkish is understood mostly by the left hemisphere, as language usually is, but whistled Turkish draws on both sides about evenly (Güntürkün, Güntürkün and Hahn 2015), so the same words come once to one side and once to both. Three ways to use it: listen (each line in turn, spoken first if that's on, then whistled), shadow (to learn the lines: each one spoken, then a pause as long as the line plus a little, marked your turn, for you to say it back, then whistled) and quiz (only the whistle, from a random line: pick which of four lines it was, hear it again if you need to, then it is spoken so you hear what it was; the score counts up while you play). Under each line its words are broken down one by one, each word's root and suffixes split with hyphens over their meanings (Turkish builds a word from a root and suffixes in order: gel-iyor-um = come · -ing · I, I'm coming). The whistle makes Turkish vowel harmony audible: words mostly keep their vowels all front (i, e, ü, ö) or all back (a, ı, o, u), and the front ones whistle mostly higher. Save timing log downloads when each line was spoken and whistled (and quiz answers), to line up with a headband recording; Vortex = a gentle spiral of sound on each ear (use headphones): two warm voices, the key's root on your left and its fifth on your right, each slowly circling its own ear, front, out to the side, behind and round to the front again, one turn every 8 seconds, placed in 3D with your browser's head filtering (HRTF), breathing softly about six times a minute. The music fades out. Four versions: draw in (the default: the circles narrow and their centres slide inward until the two vortices meet at the centre of your head about halfway through the journey, hold there, then open back out to your ears at the end), breathe (they draw in and open out again about once a minute, over and over), mirror (the two circles turn opposite ways, like Walter Russell's counter-wound cones, instead of in step) and drift (one turns slightly slower, so they slide in and out of step). Inspired by a two-cone coil whose same-way spirals meet at a still centre; LENGTH sets how long the drawing-in takes; Spiral = the Chinese pentatonic in pure Pythagorean fifths, its home note moving up a pure fifth at a time (xuangong, “rotating the gong”), yangqin, flute and a tuned gong taking turns, the big opera gong (its pitch sliding down) struck on each new home note and the tam-tam every 12 moves, the old heptatonic's two changing tones coming in now and then. Pure fifths never close the octave, so the key drifts off the piano's notes: after 12 moves it's back on its first note but 23.5 cents sharp, and the journey's 53 moves end only 3.6 cents from home (Jing Fang, 1st century BC). After that it walks on along Qian Lezhi's chain of 360 fifths (5th century) until you stop it; the key shows in cents with its place on the chain (it sets RESOLUTION to 1200, exact). When a journey moves the key between the piano's notes (Shur's Abu Ata, Makam's Dügah 9 commas above Rast, Spiral), the root shows it (A½♭, C+23¢) and everything follows, drone, orchestra and drums included; stopping the journey puts the key back on the semitones. Persia, Shur, Makam and Byzantine lean briefly into related scales about once a minute and come back. In Draw, a scales row on the Listen page picks which scales your line may use: all scales, western, maqam · dastgah, turkish or real intonation (the link carries it). The Studio's scale list is the pool: when its filter (std modes, pentatonic…), search, NOTES, sus or favs narrows the list, Auto and the journeys play only what it shows (std modes: the seven Greek modes, walked a note at a time), and the Listen page says so; Persia, Shur, Makam, Byzantine, Spiral and Wait keep their own scales, and a list of fewer than two scales is ignored. Rise and Storm climb into their peak with a riser (the cinematic build, the music hushing for its last half second), its hit landing with the tam-tam. LENGTH sets 5, 15, 30 or 60 minutes. Choosing a journey starts Auto, and all but Endless and Map switch to Melody (untick Melody Mode in ⚙ to choose your own). Near the target, scales change one note at a time (a note moves, or one is added or dropped), and tempo, reverb and note length follow the shape; everything else ticked in ⚙ still changes. Progress shows next to BRIGHT. On arrival it holds at the destination and keeps playing, unless ⏺ rec is running: then it settles on a home scale, fades out over 10 seconds and saves the WAV. Share links carry jo= and jm=; a Wind link carries wc=only when only the chime is on (it opens with just the chime) or wc=off when the chime is off." },
  { title: "SMOOTH", body: "The SMOOTH slider in Auto's ⚙ menu hides where Auto's changes happen. At 0 every setting changes together on each pick. Turned up, each setting changes at its own moment between picks, fewer change each time (about 4 in 10 at 100%), reverb, delay and drone levels glide, the sound crossfade stretches to 12 seconds, scales morph note by note at up to half speed, the drone fades in and out, and the beat fades instead of cutting. Now and then Auto rests the beat: it fades out and comes back in a little later, or with the tabla, thins out to a few soft strokes and fills back in (untick Beat Style in ⚙ to stop that). Links carry it as sm= (0-100)." },
  { title: "WORLDS", body: "A world brings a lead, a rhythm, a drone and its own leanings (scales, tempo, reverb) that belong together, and many add their own surroundings. Steppe: Mongolian fiddle and lute, shaman drums, throat singing or jaw harp. Desert: the duduk, a daf, the dam drone, Hijaz and friends. Ocean: whale song over waves, gulls and a buoy bell, no drums. Jungle: a kalimba over tuned log drums, insects, monkeys, gibbon songs, birds and frogs. Thunderstorm: a felt piano indoors while it rains; the storm builds with the music's tension, or with your mind through WEATHER if a headband is on (see EEG HEADBAND). Cave: a handpan, water drips tuned to the scale, the wind's breath, no drums. Temple: a bamboo flute, the wooden fish, monks chanting, singing bowls, the great bell, a wind chime tuned to the scale (a gust rings several tubes, a breeze one now and then; on the Wind journey the wind's own chime takes over), a far tam-tam every few minutes. Arctic: a glass harmonica, wind over the ice, singing ice, wolves now and then. Mountain: a hammered dulcimer, birds, leaves, a brook, cowbells, an alphorn. Carnival: a steel pan over a samba drum section, the whistle, the crowd. Celtic: tin whistle and fiddle reels over a bodhrán in 6/8. Night drive: synthwave, a big saw lead, arpeggios, four on the floor. Fire circle: kalimba and wooden flute, a circle of hand drums, the didgeridoo, the fire, crickets. India: the sitar (synthesised, with its buzzing bridge and sympathetic strings) playing a raga over the tanpura and the tabla; the raga is the one for the time of day on your clock (Bhairav at dawn, Bilawal in the morning, Todi late morning, Bhimpalasi in the afternoon, Yaman in the evening, Bageshri at night, Darbari late at night, Malkauns after midnight), tuned in cents (measured values where they exist), and it holds until the clock moves into the next one; for Malkauns and Bageshri, which have no Pa, the tanpura tunes its first string to Ma. Gamelan: Javanese gamelan in slendro and pelog (exact cents, typical tunings: every real gamelan is tuned to itself), the bonang (the tuned gong) on the line, the saron and peking playing the balungan (core melody), and a 16-beat gong cycle on the balungan's own notes, the great gong ageng ending each cycle, the kendhang drum keeping time; calm settles into irama dadi (the core melody at half speed, everything around it twice as dense). New wave: a DX7 electric piano, 1980s drums and synth bass, the Juno pad. Picking one sets its beat and drone; change them afterwards and the world stays, keeping its lead. WANDER drifts from world to world. WORLD is in the Studio's controls and on the Listen page." },
  { title: "ORCHESTRA", body: "WANDER (Studio, beside off / orchestra; orchestra ~ on the Listen page) lets the orchestra come and go on its own: in for 1½ to 4 minutes, out for 1 to 3, staying longer when MOOD leans epic; when it leaves, the chords sounding ring out, and it swells back in. SYMPHONIC in the Studio, orchestra on the Listen page, adds an orchestra under the line: a string section swells on chords built from the current scale, cellos drive a low pulse, a double bass holds the roots, timpani and taiko hit the changes, violin and flute weave fast runs through it, and toward the epic end of MOOD (and at the big resolutions) a choir sings the chords with the strings, all in a cathedral reverb. It uses real recorded samples, a one-time download of about 30 MB in all the first time you switch it on. It follows the music's energy, so it's at its fullest at the peak of Storm, and choosing Rise on the Listen page turns it on and marches it." },
  { title: "★ DEMO MODE", body: "Demo mode uses the Claude AI API to autonomously explore scales with live commentary. Claude controls root, rhythm, direction, chord voicing, BPM, reverb, delay level, and delay time — choosing musically varied combinations and explaining its thinking. Commentary and feature requests (✦) appear in the Claude Chat panel, not the banner — the banner shows a one-line parameter summary only. If an EEG headband is connected (see EEG MODE), the scale is pre-selected algorithmically by brightness matching before Claude is called — Claude then articulates the selection rather than picking freely, and can override with justification. Without EEG, Claude picks scales freely. A chat box appears while Demo is running: type anything to direct the music — e.g. 'play something dark and slow', 'go to Lydian', or 'sync BPM to my heart rate'. Claude can lock BPM to your live heart rate and track it each cycle until you ask it to stop. Enter your Anthropic API key when prompted (console.anthropic.com → API Keys). Your key is stored in your browser only." },
  { title: "EEG HEADBAND", body: "Chloe reads a headband through BERM Bridge (berm.live), which works with a Muse 2 or Muse S and serves the brain data on this computer (localhost:8520). When it's coming in, the World row says 'headband on'. What it drives: the thunderstorm's WEATHER. Calm it = a busy mind (beta + gamma against alpha + theta) brings the storm on and settling clears it; Ride it = the reverse. It learns your own range over ~20 s and the storm follows over ~20 s. Journeys keep their own shape (the headband doesn't steer them). In the Studio, the brightness bar shows the EEG target, and the session log records your brain alongside the scales. A heart rate from the headband shows as a ♥ BPM button in the playback controls." },
  { title: "LOOP & SAVE", body: "While Demo or Auto is running, a Loop button appears. Click it to freeze playback on the current scale — Claude or Auto keeps repeating it instead of moving on. While looping, a Save button appears. Clicking Save captures a full snapshot: scale, root, BPM, rhythm, arpeggio direction, chord voicing, instrument, reverb, delay, and drone settings. Saved moments persist in your browser and appear in a collapsible panel. Click the play button on any saved moment to instantly restore all its settings and start playback. Delete a moment with the × button." },
  { title: "◎ MONASTIC MODE", body: "A toggle in the playback controls (◎ Monastic / ◎ Still) that shifts the entire system into a slow, sustained, contemplative mode — the opposite of the default, which optimises for variety and exploration. When activated: BPM is set to 15 and the floor drops to 1 (one note every 60 seconds at BPM 1); the drone turns on with tanpura selected; Claude and Auto cycle intervals extend to 3 minutes; the EEG smoothing window widens to 30 polls (60 seconds of data) so only sustained brain state shifts register; and the brightness transition threshold rises to 0.15, meaning subtler fluctuations no longer trigger scale changes. Claude is instructed to hold each scale for the full cycle, prefer sparse scales (3–5 notes) and slow tempos, keep commentary to one sentence, and skip feature suggestions. Toggle off to restore the previous BPM and normal cycle speed. Monastic mode is independent of Demo, Auto, and manual Play — it modifies how each mode behaves, not which mode is active." },
];

function WelcomeModal({ onClose, K }) {
  const steps = [
    { icon: "←", label: "Pick a scale", desc: "Click any scale in the left panel. They're grouped by size — try the Heptatonic group for familiar sounds like Dorian or Lydian." },
    { icon: "▶", label: "Play it", desc: "Hit Play in the right panel to arpeggiate through the scale. Hit Drone to hear a sustained root note underneath." },
    { icon: "⟲", label: "Let it explore", desc: "Hit Auto to have Chloe wander through scales automatically. Or hit ★ Claude to let AI explore and explain each scale with live commentary." },
    { icon: "?", label: "Go deeper", desc: "Click ? in the top bar for full documentation — binary notation, brightness sorting, saved moments, A/B comparison, and more." },
  ];
  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.82)",
      zIndex: 1100, display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: K.modB, border: `1px solid ${K.modBr}`,
        borderRadius: 10, width: "100%", maxWidth: 480,
        boxShadow: "0 24px 80px rgba(0,0,0,0.9)",
        overflow: "hidden",
      }}>
        {/* Header */}
        <div style={{ padding: "28px 28px 20px", borderBottom: `1px solid ${K.modBr}` }}>
          <div style={{ fontFamily: "'Trebuchet MS', sans-serif", fontSize: 28, fontWeight: 800, letterSpacing: 4, color: K.modT, marginBottom: 6 }}>CHLOE</div>
          <div style={{ color: K.modST, fontSize: 11, letterSpacing: 2, lineHeight: 1.6 }}>
            A scale explorer. Every possible musical scale from 3 to 8 notes — hear them, compare them, get lost in them.
          </div>
        </div>
        {/* Steps */}
        <div style={{ padding: "20px 28px" }}>
          {steps.map((s, i) => (
            <div key={i} style={{ display: "flex", gap: 16, marginBottom: i < steps.length - 1 ? 18 : 0 }}>
              <div style={{
                width: 36, height: 36, borderRadius: "50%", background: K.ag,
                border: `1px solid ${K.a}`, display: "flex", alignItems: "center", justifyContent: "center",
                color: K.a, fontSize: 14, fontWeight: 700, flexShrink: 0,
              }}>{s.icon}</div>
              <div>
                <div style={{ color: K.a, fontSize: 11, fontWeight: 700, letterSpacing: 1, marginBottom: 3 }}>{s.label}</div>
                <div style={{ color: K.modST, fontSize: 10, lineHeight: 1.6 }}>{s.desc}</div>
              </div>
            </div>
          ))}
        </div>
        {/* Footer */}
        <div style={{ padding: "16px 28px 24px", display: "flex", gap: 10 }}>
          <button onClick={onClose} style={{
            flex: 1, background: K.a, border: "none", color: "#000",
            borderRadius: 5, padding: "11px 0", fontSize: 12, fontWeight: 700,
            cursor: "pointer", fontFamily: "inherit", letterSpacing: 1,
          }}>Get started</button>
          <button onClick={onClose} style={{
            background: "none", border: `1px solid ${K.modBr}`, color: K.modST,
            borderRadius: 5, padding: "11px 16px", fontSize: 10,
            cursor: "pointer", fontFamily: "inherit", letterSpacing: 0.5,
          }}>skip</button>
        </div>
      </div>
    </div>
  );
}

function HelpModal({ onClose, K }) {
  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.78)",
      zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center",
      padding: 24,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: K.modB, border: `1px solid ${K.modBr}`,
        borderRadius: 8, width: "100%", maxWidth: 660, maxHeight: "80vh",
        display: "flex", flexDirection: "column", overflow: "hidden",
        boxShadow: "0 24px 64px rgba(0,0,0,0.8)",
      }}>
        <div style={{ display: "flex", alignItems: "center", padding: "14px 20px", borderBottom: `1px solid ${K.modBr}`, flexShrink: 0 }}>
          <div style={{ fontFamily: "'Trebuchet MS', sans-serif", fontSize: 16, fontWeight: 800, letterSpacing: 3, color: K.modT }}>CHLOE</div>
          <div style={{ color: K.modST, fontSize: 9, letterSpacing: 4, marginLeft: 10, marginTop: 2 }}>HELP</div>
          <button onClick={onClose} style={{ marginLeft: "auto", background: "none", border: "none", color: K.t2, cursor: "pointer", fontSize: 20, lineHeight: 1, padding: "0 4px" }}>x</button>
        </div>
        <div style={{ overflowY: "auto", padding: "16px 20px", flex: 1 }}>
          {HELP_SECTIONS.map(sec => (
            <div key={sec.title} style={{ marginBottom: 22 }}>
              <div style={{ color: K.a, fontSize: 9, letterSpacing: 3, fontWeight: 600, marginBottom: 6 }}>{sec.title}</div>
              <div style={{ color: K.txt, fontSize: 11, lineHeight: 1.8 }}>{sec.body}</div>
            </div>
          ))}
          <div style={{ color: K.t2, fontSize: 9, marginTop: 8, borderTop: `1px solid ${K.br}`, paddingTop: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>Click outside or press Esc to close</span>
            <div style={{ display: "flex", gap: 16 }}>
              <a href="chloe3-guide.html" target="_blank" rel="noreferrer" style={{ color: K.a, textDecoration: "none", letterSpacing: 1 }}>full guide ↗</a>
              <a href="scales-interactive.html" target="_blank" rel="noreferrer" style={{ color: K.a, textDecoration: "none", letterSpacing: 1 }}>scales are numbers ↗</a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   VISUALIZER
═══════════════════════════════════════════════════════ */

function Visualizer({ analyserRef, playing, rootIdx, keyCents = 0, active, sys, res = 1200, felt = 0, K }) {
  const sysRef = useRef(sys), resRef = useRef(res), feltRef = useRef(felt), kcRef = useRef(keyCents);
  useEffect(() => { sysRef.current = sys; resRef.current = res; feltRef.current = felt; kcRef.current = keyCents; }, [sys, res, felt, keyCents]);
  const canvasRef  = useRef(null);
  const rafRef     = useRef(null);
  const KRef       = useRef(K);
  useEffect(() => { KRef.current = K; }, [K]);
  const playingRef = useRef(playing);
  useEffect(() => { playingRef.current = playing; }, [playing]);
  const rootIdxRef = useRef(rootIdx);
  useEffect(() => { rootIdxRef.current = rootIdx; }, [rootIdx]);
  const activeRef  = useRef(active);
  useEffect(() => { activeRef.current = active; }, [active]);
  const hueRef     = useRef(0); // smoothly lerped current hue

  // Draw loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const data = new Uint8Array(2048);

    const draw = () => {
      rafRef.current = requestAnimationFrame(draw);
      const W = canvas.width, H = canvas.height;
      if (!W || !H) return;
      const Kc = KRef.current;
      const { whBr } = Kc;

      ctx.clearRect(0, 0, W, H);
      const cx = W / 2, cy = H / 2;
      const R = Math.min(W, H) * 0.36;

      // Lerp hue toward the current note's chromatic colour
      const p = playingRef.current;
      if (p !== null) {
        const targetHue = ((rootIdxRef.current ?? 0) + p) % 12 * 30;
        let diff = targetHue - hueRef.current;
        if (diff > 180) diff -= 360;
        if (diff < -180) diff += 360;
        hueRef.current = (hueRef.current + diff * 0.07 + 360) % 360;
      }
      const noteColor = `hsl(${hueRef.current.toFixed(1)}, 80%, 62%)`;

      // 12-segment chromatic colour wheel (faint outer ring)
      const gap = 0.04;
      for (let i = 0; i < 12; i++) {
        const a0 = (i / 12) * Math.PI * 2 - Math.PI / 2 + gap;
        const a1 = ((i + 1) / 12) * Math.PI * 2 - Math.PI / 2 - gap;
        ctx.beginPath();
        ctx.arc(cx, cy, R + 10, a0, a1);
        ctx.strokeStyle = `hsl(${i * 30}, 70%, 55%)`;
        ctx.lineWidth = 4;
        ctx.globalAlpha = 0.28;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Ghost ring
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = whBr;
      ctx.lineWidth = 1;
      ctx.stroke();

      const analyser = analyserRef.current?.node;
      if (analyser) {
        analyser.getByteTimeDomainData(data);
        const N = data.length;

        // Waveform ring — subsample to every 4th point (512 pts, visually identical)
        // Double-stroke glow avoids shadowBlur which forces Firefox to allocate
        // a compositing surface every frame (~72MB/min at 60fps on a 600×500 canvas)
        ctx.beginPath();
        for (let i = 0; i <= N; i += 4) {
          const idx = i % N;
          const v = (data[idx] / 128.0) - 1.0;
          const r = R + v * R * 0.55;
          const angle = (idx / N) * Math.PI * 2 - Math.PI / 2;
          const x = cx + r * Math.cos(angle);
          const y = cy + r * Math.sin(angle);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = noteColor;
        // Glow pass: wide + transparent, no shadowBlur
        ctx.lineWidth = 6;
        ctx.globalAlpha = 0.18;
        ctx.stroke();
        // Line pass: crisp
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 1;
        ctx.stroke();
      }

      // Scale wheel
      const act = activeRef.current;
      if (act) {
        const wheelR = R * 0.60;
        const dotR   = Math.max(5, wheelR * 0.155);
        const rootOff = rootIdxRef.current ?? 0;

        // Dark background fill
        ctx.beginPath();
        ctx.arc(cx, cy, wheelR + dotR + 6, 0, Math.PI * 2);
        ctx.fillStyle = Kc.bg;
        ctx.globalAlpha = 0.92;
        ctx.fill();
        ctx.globalAlpha = 1;

        // Outer ring
        ctx.beginPath();
        ctx.arc(cx, cy, wheelR + dotR + 4, 0, Math.PI * 2);
        ctx.strokeStyle = whBr;
        ctx.lineWidth = 1;
        ctx.stroke();

        // Inner ring, with a tick for every step of the RESOLUTION (a fine ring above ~150 steps)
        ctx.beginPath();
        ctx.arc(cx, cy, wheelR - dotR - 4, 0, Math.PI * 2);
        ctx.strokeStyle = whBr;
        ctx.lineWidth = 1;
        ctx.stroke();
        {
          const n = resRef.current, rIn = wheelR - dotR - 4;
          if (n <= 150) {
            ctx.beginPath();
            for (let j = 0; j < n; j++) {
              const a = (j / n) * Math.PI * 2 - Math.PI / 2, len = j % (n / 12) === 0 ? 7 : 4;
              ctx.moveTo(cx + rIn * Math.cos(a), cy + rIn * Math.sin(a));
              ctx.lineTo(cx + (rIn - len) * Math.cos(a), cy + (rIn - len) * Math.sin(a));
            }
            ctx.strokeStyle = Kc.a; ctx.globalAlpha = 0.45; ctx.lineWidth = 1; ctx.stroke(); ctx.globalAlpha = 1;
          } else {
            ctx.beginPath(); ctx.arc(cx, cy, rIn - 2.5, 0, Math.PI * 2);
            ctx.strokeStyle = Kc.a; ctx.globalAlpha = 0.3; ctx.lineWidth = 4; ctx.stroke(); ctx.globalAlpha = 1;
          }
        }

        // Felt mode: a soft glow on each note the ear is holding (note memory), brighter the stronger
        if (feltRef.current > 0) {
          const now = memNow();
          for (let k = 0; k < 24; k++) {
            const w = memAt(((rootOff * 2 + k) % 24 + 24) % 24, now);
            if (w < 0.05) continue;
            const a = (k / 24) * Math.PI * 2 - Math.PI / 2;
            ctx.beginPath();
            ctx.arc(cx + wheelR * Math.cos(a), cy + wheelR * Math.sin(a), dotR * (1.2 + Math.min(1, w / 3) * 0.6), 0, Math.PI * 2);
            ctx.fillStyle = Kc.a; ctx.globalAlpha = feltRef.current * Math.min(0.45, 0.1 + w / 8); ctx.fill(); ctx.globalAlpha = 1;
          }
        }
        // Polygon over 24 quarter-tone positions (semitone s sits at position 2s)
        // (exact angles, so Turkish notes between the grid points land where they sound)
        const activePts = [...act].map(x => ((x % 12) + 12) % 12).sort((u, v) => u - v).map(x => {
          const a = (x / 12) * Math.PI * 2 - Math.PI / 2;
          return [cx + wheelR * Math.cos(a), cy + wheelR * Math.sin(a)];
        });
        if (activePts.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(activePts[0][0], activePts[0][1]);
          for (let i = 1; i < activePts.length; i++) ctx.lineTo(activePts[i][0], activePts[i][1]);
          ctx.closePath();
          ctx.fillStyle = Kc.a + "18";
          ctx.fill();
          ctx.strokeStyle = Kc.a;
          ctx.lineWidth = 1.5;
          ctx.lineJoin = "round";
          ctx.stroke();
        }

        // Dots + labels
        const fontSize = Math.max(7, Math.round(dotR * 0.75));
        ctx.font = `500 ${fontSize}px 'JetBrains Mono', monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        // 24 positions: the 12 semitones always get a dot; the quarter tones in
        // between get a small tick, or a smaller labelled dot when the scale uses them
        // (semitones first, quarter tones on top so they sit over their neighbours)
        const order = [...Array(12).keys()].map(i => 2 * i).concat([...Array(12).keys()].map(i => 2 * i + 1));
        // Exact (cents) notes light their nearest grid dot and carry their exact name there (D+4¢)
        const near = new Map();
        for (const x of act) if (!Number.isInteger(x * 2)) { const k = ((Math.round(x * 2) % 24) + 24) % 24; if (!near.has(k) && !act.has(k / 2)) near.set(k, x); }
        for (const k of order) {
          const s = near.has(k) ? near.get(k) : k / 2, quarter = k % 2 === 1;
          const a = (k / 24) * Math.PI * 2 - Math.PI / 2;
          const x = cx + wheelR * Math.cos(a);
          const y = cy + wheelR * Math.sin(a);
          const isActive = act.has(s);
          const pq = playingRef.current === null ? null : S24.quantize(playingRef.current, resRef.current);
          const isPlaying = pq !== null && Math.abs(pq - s) < 1e-6;
          if (quarter && !isActive && !isPlaying) {
            ctx.beginPath();
            ctx.arc(x, y, 1.5, 0, Math.PI * 2);
            ctx.fillStyle = whBr;
            ctx.fill();
            continue;
          }
          const label = S24.noteName(rootOff + kcRef.current / 100, s, kcRef.current % 50 ? "cents" : sysRef.current);
          const r = quarter ? dotR * 0.85 : dotR;
          // long labels (D+4¢) shrink so they stay inside their dot
          const fit = label.length > 3 ? Math.max(0.55, 3 / label.length) : 1;
          ctx.font = `500 ${Math.max(5, Math.round((quarter ? fontSize * 0.72 : fontSize) * fit))}px 'JetBrains Mono', monospace`;

          ctx.beginPath();
          ctx.arc(x, y, r - 1, 0, Math.PI * 2);
          ctx.fillStyle = isPlaying ? Kc.a : isActive ? Kc.a + "30" : Kc.wh;
          ctx.fill();
          ctx.strokeStyle = isActive ? Kc.a : whBr;
          ctx.lineWidth = isActive ? 1.5 : 1;
          ctx.stroke();

          ctx.fillStyle = isPlaying ? "#000" : isActive ? Kc.a : Kc.whTxt;
          ctx.fillText(label, x, y + 0.5);
        }
        // Notes off the quarter-tone grid (Turkish commas): their own dot at the exact angle
        for (const s of act) {
          if (Number.isInteger(s * 2) || [...near.values()].includes(s)) continue;
          const a = (s / 12) * Math.PI * 2 - Math.PI / 2, x = cx + wheelR * Math.cos(a), y = cy + wheelR * Math.sin(a);
          const isPlaying = playingRef.current !== null && Math.abs(S24.quantize(playingRef.current, resRef.current) - s) < 1e-6;
          ctx.font = `500 ${Math.max(6, Math.round(fontSize * 0.72))}px 'JetBrains Mono', monospace`;
          ctx.beginPath();
          ctx.arc(x, y, dotR * 0.85 - 1, 0, Math.PI * 2);
          ctx.fillStyle = isPlaying ? Kc.a : Kc.a + "30";
          ctx.fill();
          ctx.strokeStyle = Kc.a; ctx.lineWidth = 1.5; ctx.stroke();
          ctx.fillStyle = isPlaying ? "#000" : Kc.a;
          ctx.fillText(S24.noteName(rootOff + kcRef.current / 100, s, kcRef.current % 50 ? "cents" : sysRef.current), x, y + 0.5);
        }
      }
    };

    canvas.width  = canvas.offsetWidth;
    canvas.height = canvas.offsetHeight;
    draw();
    return () => cancelAnimationFrame(rafRef.current);
  }, [analyserRef]);

  // Keep canvas sized to its container
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => {
      canvas.width  = canvas.offsetWidth;
      canvas.height = canvas.offsetHeight;
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  return <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block" }} />;
}

/* ═══════════════════════════════════════════════════════
   SCALE INFO PANEL
═══════════════════════════════════════════════════════ */

function ScaleInfo({ sel, selName, selIvs, selNotes, demoKey, K }) {
  const [aiText,  setAiText]  = useState(null);
  const [loading, setLoading] = useState(false);
  const cacheRef = useRef({});

  useEffect(() => {
    if (!sel || !selName) { setAiText(null); setLoading(false); return; }
    const key = sel.pattern;
    if (cacheRef.current[key]) { setAiText(cacheRef.current[key]); setLoading(false); return; }
    if (!demoKey) { setAiText(null); setLoading(false); return; }

    setLoading(true);
    setAiText(null);
    let cancelled = false;

    (async () => {
      const { Anthropic } = await import("@anthropic-ai/sdk");
      const client = new Anthropic({ apiKey: demoKey, dangerouslyAllowBrowser: true });
      const msg = await client.messages.create({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 400,
        system: "You are a music theory expert. Write concisely for a musician who wants to understand a scale's character and practical use. Each paragraph should be 1-2 sentences.",
        messages: [{ role: "user", content: `Give me a short musical guide to the ${selName} scale${selNotes?.length ? ` (notes from this root: ${selNotes.join(" ")}; ½♭ is a half-flat, a quarter tone below the note; ¢ marks are cents and ⁺¹/⁻¹ Turkish commas, so it may be a maqam, makam, Byzantine or tuned scale rather than a 12-note one)` : ""}. In 3 short paragraphs cover: (1) its mood and character, (2) its origins and history, (3) notable songs, genres, or composers associated with it. Be specific with examples. Keep it brief and engaging.` }],
      });
      if (cancelled) return;
      const result = msg.content[0].text.trim();
      cacheRef.current[key] = result;
      setAiText(result);
      setLoading(false);
    })().catch(err => {
      if (!cancelled) { setAiText(`Error: ${err.message}`); setLoading(false); }
    });

    return () => { cancelled = true; };
  }, [sel?.pattern, selName, demoKey]);

  const noteCount = selNotes ? selNotes.length : 0;
  const grpName = GRP_NAME[noteCount] || "";
  const ivStr = selIvs ? selIvs.join("–") : "";

  if (!sel) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: K.t2, fontSize: 11 }}>
      Select a scale to see information
    </div>
  );

  return (
    <div style={{ padding: "28px 32px", overflowY: "auto", height: "100%" }}>
      <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: 4, color: selName ? K.a : K.t1, marginBottom: 4 }}>
        {selName || "Unnamed Scale"}
      </div>
      <div style={{ fontSize: 9, color: K.t2, letterSpacing: 3, marginBottom: 24 }}>
        {grpName.toUpperCase()}{sel.id ? ` · ${sel.id}` : ""}
      </div>

      <div style={{ background: K.bg3, border: `1px solid ${K.br}`, borderRadius: 6, padding: "14px 18px", marginBottom: 24 }}>
        <div style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "8px 20px", fontSize: 10 }}>
          <span style={{ color: K.lbl, letterSpacing: 2, fontSize: 9 }}>NOTES</span>
          <span style={{ color: K.txt, letterSpacing: 3 }}>{selNotes?.join("  ")}</span>
          <span style={{ color: K.lbl, letterSpacing: 2, fontSize: 9 }}>INTERVALS</span>
          <span style={{ color: K.txt }}>{ivStr}</span>
          <span style={{ color: K.lbl, letterSpacing: 2, fontSize: 9 }}>DECIMAL</span>
          <span style={{ color: K.t2 }}>{S24.isExact(sel.pattern) ? `— (exact pitches: ${S24.centsOf(sel.pattern).map(Math.round).join(" ")} cents)` : S24.down24(sel.pattern) ?? sel.pattern}</span>
        </div>
      </div>

      {!selName ? (
        <div style={{ color: K.t2, fontSize: 10, fontStyle: "italic" }}>This scale doesn't have a name in the catalogue.</div>
      ) : loading ? (
        <div style={{ color: K.t2, fontSize: 10, fontStyle: "italic" }}>Loading…</div>
      ) : aiText ? (
        <div style={{ fontSize: 11, lineHeight: 1.9, color: K.txt }}>
          {aiText.split(/\n\n+/).map((para, i) => (
            <p key={i} style={{ marginBottom: 16, marginTop: 0 }}>{para}</p>
          ))}
        </div>
      ) : !demoKey ? (
        <div style={{ color: K.t2, fontSize: 10, fontStyle: "italic" }}>
          Enter an API key via ★ Claude to enable AI-generated scale info.
        </div>
      ) : null}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   MAIN APP
═══════════════════════════════════════════════════════ */

// Whistle journey: a line word by word, each word's pieces (root and suffixes) over their meanings
function WhistleWords({ line, K, right = false }) {
  if (!line?.words) return null;
  return (
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", justifyContent: right ? "flex-end" : "flex-start", marginTop: 8 }}>
      {line.words.map(([tr, en], k) => (
        <div key={k} style={{ textAlign: "center" }}>
          <div style={{ color: K.t1, fontSize: 14 }}>{tr}</div>
          <div style={{ color: K.t2, fontSize: 11 }}>{en}</div>
        </div>
      ))}
    </div>
  );
}

export default function Chloe() {
  const FAMILIES = useMemo(buildFamilies, []);
  // Outside scales (3-semitone clusters): shown in the list and used by
  // demo/auto/randomizer only when this is on
  const [showOutside, setShowOutside] = useState(() => {
    // A link can switch it on or off (xo=1 / xo=0); otherwise it's remembered per device
    const q = new URLSearchParams(window.location.search).get("xo");
    if (q === "1" || q === "0") return q === "1";
    try { return localStorage.getItem("chloe-show-outside") === "1"; } catch { return false; }
  });
  useEffect(() => { try { localStorage.setItem("chloe-show-outside", showOutside ? "1" : "0"); } catch {} }, [showOutside]);
  const ACTIVE_FAMILIES = useMemo(() => showOutside ? FAMILIES : FAMILIES.filter(f => !f.outside), [FAMILIES, showOutside]);
  const activeFamiliesRef = useRef(ACTIVE_FAMILIES);
  useEffect(() => { activeFamiliesRef.current = ACTIVE_FAMILIES; }, [ACTIVE_FAMILIES]);
  // Full catalogue of all scales (used by brightness randomizer — includes unnamed, never outside)
  const fullCatalogue = useMemo(() => {
    const result = [];
    for (const fam of FAMILIES.filter(f => !f.outside)) {
      fam.modes.forEach((pat, mi) => result.push({ familyId: fam.id, modeIdx: mi, name: KNOWN[pat] || `${fam.id}.${mi}`, notes: fam.n, pattern: pat }));
    }
    return result;
  }, [FAMILIES]);

  // ── Parse initial state from URL ──
  const _initFromURL = () => {
    try {
      const p = new URLSearchParams(window.location.search);
      return {
        rootIdx:    parseInt(p.get("r") ?? "0"),
        timbre:     ["sine","triangle","square","sawtooth"].includes(p.get("t")) ? p.get("t") : "sine",
        instrument: ["piano","guitar","xylo","space","lute","fiddle","dx7","duduk","whale","kalimba","felt","hang","shaku","glass","chimes","dulcimer","pan","whistle","synlead","choir","oohs","chant","gong","tamtam","opera","saron","sitar"].includes(p.get("i")) ? p.get("i") : null,
        noteVol:    Number.isFinite(parseFloat(p.get("v"))) ? parseFloat(p.get("v")) : 0.7,
        reverbAmt:  parseFloat(p.get("rv") ?? "0.75"),
        delayAmt:   parseFloat(p.get("dl") ?? "0.15"),
        bpm:        parseInt(p.get("b") ?? "100"),
        filter:     p.get("f") ?? "",
        selId:      p.get("s") ?? null,   // "hep-6.1" style
        aRef:       parseInt(p.get("a") ?? "440"),
        droneOct:   p.has("do") ? parseInt(p.get("do")) : null,
        droneOn:    p.get("dr") === "1",
        droneWave:  DRONE_TYPES.includes(p.get("dw")) ? p.get("dw") : undefined,
        melMode:    p.get("m") === "1",
        autoOff:    p.get("al") ?? "",
        autoOn:     p.get("an") ?? "",
        blend:      p.get("bl") !== "0",
        tempoGlide: p.get("tg") !== "0",
        soundBlend: p.get("sb") !== "0",
        tuning:     ["just", "pyth"].includes(p.get("tu")) ? p.get("tu") : "equal",
        autoTempo:  p.get("at") === "drift" ? "drift" : "bursts",
        journey:    Object.hasOwn(JOURNEYS, p.get("jo") ?? "") ? p.get("jo") : "off",
        smooth:     Math.min(100, Math.max(0, parseInt(p.get("sm") ?? "0") || 0)) / 100,
        journeyMins: JOURNEY_MINS.includes(parseInt(p.get("jm"))) ? parseInt(p.get("jm")) : 15,
        sleepMins:  SLEEP_MINS.includes(parseInt(p.get("sl"))) ? parseInt(p.get("sl")) : undefined,
        symphonic:  p.get("sy") === "1",
        beatWander: p.get("bw") === "1",
        worldWander: p.get("ww") === "1",
        weatherBrain: ["calm", "ride"].includes(p.get("wb")) ? p.get("wb") : undefined,
        beatStyle:  ["break", "drive", "heavy", "fusion", "downtempo", "hand", "brushes", "shaman", "newwave", "desert", "jungle", "temple", "samba", "jig", "synthwave", "circle", "tabla", "makam", "gamelan"].includes(p.get("bt")) ? p.get("bt") : "off",
        // Links from before the World row: the beat or drone that used to bring a world in still does
        world: Object.hasOwn(WORLDS, p.get("wo") ?? "") ? p.get("wo") : p.has("wo") ? "off"
          : { shaman: "steppe", desert: "desert", newwave: "neon", ocean: "ocean", jungle: "jungle" }[p.get("bt")]
          ?? (p.get("dr") === "1" ? { throat: "steppe", jawharp: "steppe", juno: "neon", dam: "desert" }[p.get("dw")] : undefined) ?? "off",
        grouping:   p.get("g") === "mix" ? "mix" : [3, 5, 6, 7].includes(parseInt(p.get("g"))) ? parseInt(p.get("g")) : 0,
        sidebarW:   parseInt(p.get("sw") ?? "520"),
      };
    } catch { return {}; }
  };
  const _u = useMemo(_initFromURL, []);

  const [rootIdx,    setRootIdx]    = useState(_u.rootIdx    ?? 0);
  const [timbre,     setTimbre]     = useState(_u.timbre     ?? "sine");
  const [instrument, setInstrument] = useState(_u.instrument ?? null);
  const [noteVol,    setNoteVol]    = useState(_u.noteVol    ?? 0.7);
  const [reverbAmt,  setReverbAmt]  = useState(_u.reverbAmt  ?? 0.75);
  const [delayAmt,   setDelayAmt]   = useState(_u.delayAmt   ?? 0.15);
  const [delayTime,  setDelayTime]  = useState(0.375); // seconds
  const [sustainMult, setSustainMult] = useState(() => parseFloat(new URLSearchParams(window.location.search).get("su") ?? "1"));
  const [bpm,        setBpm]        = useState(_u.bpm        ?? 100);
  const [filter,     setFilter]     = useState(_u.filter     || (new URLSearchParams(window.location.search).get("mo") === "1" ? "hep-6" : ""));   // mo=1: the old "modes only" links
  const [sel,        setSelRaw]     = useState(null); // resolved after FAMILIES built
  // Smooth scale transition: if arp is playing, queue the change
  const setSel = useCallback((newSel) => {
    if (!newSel) { setSelRaw(newSel); return; }
    // If arp is not running, apply immediately
    if (!arpRef.current) { setSelRaw(newSel); return; }
    // Queue it — melTick will apply it at the right moment
    pendingSelRef.current = newSel;
    pendingSelTimeRef.current = Date.now();
  }, []);
  const [aRefRaw,    setARef]       = useState(_u.aRef       ?? 440);
  // Key in cents: a journey can put the home note between the semitones (Abu Ata
  // on A½♭, Dügah 9 commas up, the spiral of pure fifths). It's folded into the
  // concert pitch the sound engine uses, so every voice, drone and sample follows;
  // the A= slider keeps its own value. Journeys set it; stopping one resets it.
  const [keyCents,   setKeyCents]   = useState(0);
  const aRef = aRefRaw * 2 ** (keyCents / 1200);
  const [spiralPos,  setSpiralPos]  = useState(0);   // the spiral journey's place on Qian Lezhi's chain (1-360)
  const [droneOn,    setDroneOn]    = useState(_u.droneOn ?? false);
  const [droneOct,   setDroneOct]   = useState(_u.droneOct   ?? -24);
  const [arpOn,      setArpOn]      = useState(false);
  const usageRef = useRef({ secs: 0, next: 0 });
  const [arpDir,     setArpDir]     = useState("asc"); // "asc" | "desc" | "rand"
  const [arpOct,     setArpOct]     = useState(3);
  // Note grouping (0 = off): play the line in repeating groups of N even notes,
  // each group shifted one scale step, so the group cycle runs against the pulse
  // (Eric Johnson style 5s/6s) and the ear can't settle on where the beat is.
  // "mix" varies the size per group in patterns that fill whole bars (MIX_PATTERNS).
  const [grouping,   setGrouping]   = useState(_u.grouping ?? 0);
  const [rhythm,     setRhythm]     = useState("even");
  const [melMode,    setMelMode]    = useState(_u.melMode     ?? false);
  const [chordVoice, setChordVoice] = useState("off"); // off | triad | 7th | sus2 | power | all | rand
  const [playing,    setPlaying]    = useState(null);
  // Scale blend: when the scale (or key) changes while playing, the line moves
  // to the new notes one voice-leading step at a time instead of cutting.
  // morphSemis is the in-between note set (relative to the root) for the wheel.
  const [blend,      setBlend]      = useState(_u.blend ?? true);
  // Tempo glide: BPM changes ease over ~6 s per doubling/halving (2 s minimum) instead of jumping
  const [tempoGlide, setTempoGlide] = useState(_u.tempoGlide ?? true);
  const [soundBlend, setSoundBlend] = useState(_u.soundBlend ?? true);
  const [tuning, setTuning] = useState(_u.tuning ?? "equal");
  const [resBumped, setResBumped] = useState("");   // a short note when a journey raised RESOLUTION
  const [resolution, setResolution] = useState(() => {
    const v = +(new URLSearchParams(window.location.search).get("edo") ?? localStorage.getItem("chloe-edo") ?? S24.RES_MAX);
    return v >= S24.RES_MIN && v <= S24.RES_MAX ? Math.round(v) : S24.RES_MAX;
  });
  useEffect(() => { RESOLUTION = resolution; localStorage.setItem("chloe-edo", String(resolution)); }, [resolution]);
  // Auto tempo: drift = wander in small steps; bursts = hold steady, with short surprises
  const [autoTempo, setAutoTempo] = useState(_u.autoTempo ?? "bursts");
  // Journey — see JOURNEYS above. journeyRef holds the live run while Auto plays one
  const [journey,     setJourney]     = useState(_u.journey ?? "off");
  const [journeyMins, setJourneyMins] = useState(_u.journeyMins ?? 15);
  // Vortex journey: which version (draw in, breathe, mirror, drift)
  const [vortexMode, setVortexMode] = useState(() => ["drawin", "breathe", "mirror", "drift"].includes(localStorage.getItem("chloe-vortex-mode")) ? localStorage.getItem("chloe-vortex-mode") : "drawin");
  const vortexModeRef = useRef(vortexMode);
  useEffect(() => { vortexModeRef.current = vortexMode; try { localStorage.setItem("chloe-vortex-mode", vortexMode); } catch { /* private mode */ } }, [vortexMode]);
  // Whistle journey: speak each line first (a Turkish recording) or only whistle
  const [whistleSpoken, setWhistleSpoken] = useState(() => localStorage.getItem("chloe-whistle-spoken") !== "0");
  const whistleSpokenRef = useRef(whistleSpoken);
  useEffect(() => { whistleSpokenRef.current = whistleSpoken; try { localStorage.setItem("chloe-whistle-spoken", whistleSpoken ? "1" : "0"); } catch { /* private mode */ } }, [whistleSpoken]);
  const [whistleCap, setWhistleCap] = useState(null);   // the line now: { tr, en, who, how, choices?, picked? }
  // listen = each line (spoken first if on) then whistled; shadow = spoken, a pause to say it back, whistled;
  // quiz = a whistle alone, pick which line it was
  const [whistleMode, setWhistleMode] = useState(() => ["listen", "shadow", "quiz"].includes(localStorage.getItem("chloe-whistle-mode")) ? localStorage.getItem("chloe-whistle-mode") : "listen");
  const whistleModeRef = useRef(whistleMode);
  const [whistleScore, setWhistleScore] = useState({ right: 0, asked: 0 });
  useEffect(() => {
    whistleModeRef.current = whistleMode;
    try { localStorage.setItem("chloe-whistle-mode", whistleMode); } catch { /* private mode */ }
    const W = journeyRef.current?.wh;   // switching mid-way: start the new mode cleanly
    if (W) { W.busy = false; W.phase = "next"; W.q = null; W.until = 0; }
    setWhistleCap(null);
  }, [whistleMode]);
  const whistleLogRef = useRef([]);
  // The drawn line, from a link if it brought one
  const [drawLine, setDrawLine] = useState(() => {
    const l = decodeLine(new URLSearchParams(window.location.search).get("jl"));
    if (l) drawnLine = l;
    return drawnLine;
  });
  const [drawPool, setDrawPool] = useState(() => {
    const v = new URLSearchParams(window.location.search).get("dp") ?? localStorage.getItem("chloe-draw-pool");
    return DRAW_POOLS.some(([k]) => k === v) ? v : "all";
  });
  const drawPoolRef = useRef(drawPool);
  // The sidebar is the pool: when anything narrows the list (the header filter
  // and its buttons, search, NOTES, sus, favs), Auto and the journeys pick from
  // what's shown. Set from \`filtered\` below; null = nothing narrowing it.
  const sidebarPoolRef = useRef(null);
  // Home tradition: the listener chooses; a place given for Wind may suggest one, once
  const [homeTrad, setHomeTrad] = useState(() => {
    const v = new URLSearchParams(window.location.search).get("home") ?? localStorage.getItem("chloe-home");
    return TRADITIONS[v] ? v : "western";
  });
  useEffect(() => { HOME = homeTrad; HOME_N = homeNorm(homeTrad); if (TRADITIONS[homeTrad].test) return; try { localStorage.setItem("chloe-home", homeTrad); } catch {} }, [homeTrad]);
  // Slow home: home drifts toward what has been playing (see SLOW_HOME above)
  const [slowHome, setSlowHome] = useState(() => {
    const v = new URLSearchParams(window.location.search).get("sh") ?? localStorage.getItem("chloe-slow-home");
    return v === "1";
  });
  const [slowHomeN, setSlowHomeN] = useState(0.5);
  useEffect(() => {
    SLOW_HOME = slowHome; SLOW_N = homeNorm(homeTrad); setSlowHomeN(SLOW_N);
    try { localStorage.setItem("chloe-slow-home", slowHome ? "1" : "0"); } catch { /* storage off: session only */ }
  }, [slowHome, homeTrad]);
  const [homeHinted, setHomeHinted] = useState(() => { try { return !!localStorage.getItem("chloe-home-hinted"); } catch { return true; } });
  const dismissHomeHint = () => { setHomeHinted(true); try { localStorage.setItem("chloe-home-hinted", "1"); } catch {} };
  useEffect(() => { drawPoolRef.current = drawPool; localStorage.setItem("chloe-draw-pool", drawPool); }, [drawPool]);
  const [drawTouched, setDrawTouched] = useState(() => !!decodeLine(new URLSearchParams(window.location.search).get("jl")));
  const [linkCopied, setLinkCopied] = useState("");   // Listen page: "", "copied" or "couldn't copy"
  const drawLast = useRef(null);
  // Video: the element on the stage, and a tick to re-render when the line changes
  const videoElRef = useRef(null);
  const [videoTick, setVideoTick] = useState(0);
  const [videoBusy, setVideoBusy] = useState("");
  const videoLoad = async (file) => {
    if (!file) return;
    if (!file.type.startsWith("video/")) { setVideoBusy("that isn't a video file"); return; }
    setVideoBusy("watching… 0%");
    try {
      await watchVideo(file, (p, what) => setVideoBusy(what === "listening" ? `listening for talking… ${Math.round(p * 100)}%` : what === "cuts" ? `finding cuts… ${Math.round(p * 100)}%` : `watching… ${Math.round(p * 100)}%`));
      setVideoBusy(video.talkErr); setVideoTick(t => t + 1); track("video/loaded");
    } catch (e) { setVideoBusy(e.message || "couldn't read that video"); }
  };
  // Wind: where, and the latest reading (wind.js holds it; this re-renders the page)
  const [windTick, setWindTick] = useState(0);
  const [tempestToken, setTempestToken] = useState("");
  // A Tempest station: re-render on its news; its lightning rolls thunder while the Wind journey plays
  useEffect(() => {
    tempest.onChange = () => setWindTick(t => t + 1);
    tempest.onStrike = (s) => { if (journeyRef.current?.id === "wind" && ctxRef.current) thunderRoll(ctxRef.current, s.km, s.energy); };
    return () => { tempest.onChange = null; tempest.onStrike = null; };
  }, []);
  const [windQuery, setWindQuery] = useState("");
  const [windBusy, setWindBusy] = useState("");
  // Sky: re-render on its changes; the line is worked out again when the place changes (not while it plays)
  const [skyTick, setSkyTick] = useState(0);
  const skyTickRef = useRef(null), skyRingRef = useRef(null), skyObjRef = useRef(null), skyObjKeepRef = useRef(null), quakeRingRef = useRef(null);
  useEffect(() => {
    if (journey === "sky" || (journey === "wind" && wind.moon)) refreshSkyEvents().then(ch => { if (ch) setSkyTick(t => t + 1); });
    if ((journey === "sky" || (journey === "wind" && wind.moon)) && birds.on) refreshBirds().then(ch => { if (ch) setSkyTick(t => t + 1); });
    if (journeyRef.current?.id === "sky") return;
    buildSky(); setSkyTick(t => t + 1);
  }, [windTick, journey]);
  const windRefresh = () => fetchWind().then(() => setWindTick(t => t + 1));
  useEffect(() => {
    if (journey !== "wind") return;
    windRefresh();
    const id = setInterval(windRefresh, WIND_REFRESH_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journey]);
  const windFind = async () => {
    setWindBusy("looking…");
    try {
      const p = await findPlace(windQuery);
      if (!p) { setWindBusy("couldn't find that; try a city name"); return; }
      setPlace(p); setWindBusy(""); setWindQuery(""); windRefresh(); track("wind/place");
    } catch { setWindBusy("couldn't reach the place search"); }
  };
  const windHere = () => {
    if (!navigator.geolocation) { setWindBusy("this browser can't share a location; type a zip code or city"); return; }
    setWindBusy("asking…");
    navigator.geolocation.getCurrentPosition(
      pos => { setPlace({ lat: pos.coords.latitude, lon: pos.coords.longitude, place: "your area" }); setWindBusy(""); windRefresh(); track("wind/here"); },
      () => setWindBusy("location not shared; type a zip code or city instead"),
      { maximumAge: 3600000, timeout: 15000 });
  };
  const showLine = (l) => { drawnLine = l; setDrawLine(l); };
  // The stage's line sits in a 600 × 120 box with 10 of padding
  const drawPoint = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { f: ((e.clientX - r.left) / r.width * 600 - 10) / 580, h: 1 - ((e.clientY - r.top) / r.height * 120 - 10) / 100 };
  };
  // 0 = off. Remembered between visits; a link can set it with sl=
  const [sleepMins, setSleepMins] = useState(() => {
    if (_u.sleepMins) return _u.sleepMins;
    try { const v = parseInt(localStorage.getItem("chloe-sleep")); return SLEEP_MINS.includes(v) ? v : 0; } catch { return 0; }
  });
  const [sleepLeft, setSleepLeft] = useState(null);   // ms left while the timer runs
  useEffect(() => { try { localStorage.setItem("chloe-sleep", String(sleepMins)); } catch {} }, [sleepMins]);
  const [journeyNow,  setJourneyNow]  = useState(null); // { el, f, arrived, ending } for the display
  const journeyRef = useRef(null);  // { id, mins, startMs, homeBpm, vals, arrived, ending }
  // Smooth (0-1): hides where Auto's changes happen. Staggers them across the
  // gap between picks, changes fewer settings per pick, glides levels, slows
  // the sound crossfade and scale morph, fades drone and beat in and out
  const [smooth, setSmooth] = useState(_u.smooth ?? 0);
  const smoothRef = useRef(smooth);
  useEffect(() => { smoothRef.current = smooth; }, [smooth]);
  // Glide an AudioParam while Auto/Claude runs with Smooth up (3 time constants ≈ 0.3-8 s), else set it
  const glideParam = (param, v) => {
    const sm = smoothRef.current, ac = param && ctxRef.current;
    if (!param) return;
    if (!sm || !ac || !(autoOnRef.current || demoOnRef.current)) { param.value = v; return; }
    param.cancelScheduledValues(ac.currentTime);
    param.setTargetAtTime(v, ac.currentTime, 0.1 + 2.5 * sm);
  };
  // Symphonic: sampled strings + double bass play the scale's chords under the line
  const [symphonic, setSymphonic] = useState(_u.symphonic ?? false);
  const [orchLoading, setOrchLoading] = useState(false);
  const orchRef = useRef(null);
  // Beat: off | break | drive | heavy (sampled LinnDrum through a punch compressor)
  const [beatStyle, setBeatStyle] = useState(_u.beatStyle ?? "off");
  // Wander: Auto's beat changes roam across every style instead of staying in one family
  const [beatWander, setBeatWander] = useState(_u.beatWander ?? false);
  // World: off | steppe | desert | ocean | neon (WORLDS)
  const [world, setWorld] = useState(_u.world ?? "off");
  // World wander: Auto drifts from world to world
  const [worldWander, setWorldWander] = useState(_u.worldWander ?? false);
  const likesRef = useRef(loadLikes());
  const [likeFlash, setLikeFlash] = useState(0);   // Date.now() of the last ♥, for the "more like this" note
  const kitRef = useRef(null);
  const beatRestRef = useRef(0);   // Smooth: Date.now() until which Auto rests the beat (0 = playing)
  const stormRef = useRef({ I: 0, peakAt: 0 });
  // Brain weather (thunderstorm): off = the music drives the storm | calm | ride
  const [weatherBrain, setWeatherBrain] = useState(_u.weatherBrain ?? "off");
  // busy 0-1: the brain's busyness in its own range (last 5 min, 10th-90th
  // percentile), the last 5 s averaged; null = no headband for 10 s
  const brainWxRef = useRef({ hist: [], busy: null, at: 0 });   // the thunderstorm's intensity 0-1, and when it last raged (Date.now())
  const beatPhraseRef = useRef(false);   // Auto's style change waits for the end of the 4-bar phrase
  const riffHoldRef = useRef(0);   // Rise: Date.now() until which a riff owns the tempo (Auto and bursts leave it alone)
  const riffBufsRef = useRef(null); // Rise riffs: { ready, bufs } once fetched (AudioBuffers work in any context)
  // Recorder state: null, or { rec, t0 } while recording
  const [recording, setRecording] = useState(null);
  const [recSecs, setRecSecs] = useState(0);
  const recordingRef = useRef(null);
  useEffect(() => { recordingRef.current = recording; }, [recording]);
  const toggleRecRef = useRef(null);
  const energyRef = useRef(0);        // orchestra tension energy, shared with Auto
  const autoOnRef = useRef(false);
  const beatStepHookRef = useRef(null); // the jaw harp plucks on the beat's 16ths: (ac, time, step, stepDur)
  const [morphSemis, setMorphSemis] = useState(null);
  const [expanded,   setExpanded]   = useState(new Set(["hep"]));
  const [sidebarW,   setSidebarW]   = useState(_u.sidebarW   ?? 520);
  const [listW,      setListW]      = useState(360);
  const [urlCopied,  setUrlCopied]  = useState(false);
  const [showHelp,    setShowHelp]    = useState(false);
  // Listen: a simple front door (pick a journey, press play); Studio: the full app
  // Which door opens: ?view= wins; a shared settings link opens Studio; otherwise
  // the last view used, Listen for first-time visitors
  const [view, setView] = useState(() => {
    const p = new URLSearchParams(window.location.search), v = p.get("view");
    if (v === "listen" || v === "studio") return v;
    // An old ?v=listen link (v is note volume) still opens Listen
    if (p.get("v") === "listen") return "listen";
    if ([...p.keys()].length) return "studio";
    try { return localStorage.getItem("chloe-view") === "studio" ? "studio" : "listen"; } catch { return "listen"; }
  });
  // Only a click on LISTEN / STUDIO is remembered, not a link that opened one
  const goView = (v) => { setView(v); try { localStorage.setItem("chloe-view", v); } catch {} if (v === "studio") track("studio/open"); };
  const [showWelcome, setShowWelcome] = useState(() => !localStorage.getItem("chloe-welcomed"));
  const [demoOn,      setDemoOn]      = useState(false);
  useEffect(() => { demoOnRef.current = demoOn; }, [demoOn]);
  const [demoKey,     setDemoKey]     = useState(() => localStorage.getItem("chloe-demo-key") || "");
  const [demoComment, setDemoComment] = useState("");
  const [demoRequest, setDemoRequest] = useState("");
  const [chatInput,   setChatInput]   = useState("");
  const [chatLog,     setChatLog]     = useState([]); // { role:"user"|"claude", text, ts }
  const chatLogRef = useRef([]);
  useEffect(() => { chatLogRef.current = chatLog; }, [chatLog]);
  const [chatOpen,    setChatOpen]    = useState(false);
  const pendingUserMsgRef = useRef(null); // message waiting to be sent to Claude
  const callClaudeNowRef  = useRef(null); // fn to trigger immediate Claude call
  const chatScrollRef     = useRef(null); // chat log container for auto-scroll
  useEffect(() => { if (chatScrollRef.current) chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight; }, [chatLog]);
  const [demoKeyInput, setDemoKeyInput] = useState(false);
  const [demoLog,     setDemoLog]     = useState([]);
  const [showDemoLog, setShowDemoLog] = useState(false);
  const [logCopied,   setLogCopied]   = useState(false);
  const [autoOn,      setAutoOn]      = useState(false);
  // Usage stats: GoatCounter events at 1/5/15/30/60 minutes of sound per visit
  useEffect(() => {
    if (!autoOn && !arpOn) return;
    const id = setInterval(() => {
      const u = usageRef.current;
      u.secs += 15;
      while (u.next < LISTEN_MARKS.length && u.secs >= LISTEN_MARKS[u.next] * 60) track(`listened/${LISTEN_MARKS[u.next++]}min`);
    }, 15000);
    return () => clearInterval(id);
  }, [autoOn, arpOn]);
  // Slow home drift, while music plays
  useEffect(() => {
    if (!slowHome || !(autoOn || arpOn)) return;
    const STEP = 5;
    const id = setInterval(() => {
      const s = stRef.current.sel;
      if (!s || s.pattern == null) return;
      const b = normalizedBrightness(s.pattern);
      if (!Number.isFinite(b)) return;
      SLOW_N = Math.max(SLOW_HOME_MIN, Math.min(SLOW_HOME_MAX, SLOW_N + (b - SLOW_N) * (STEP / SLOW_HOME_TAU)));
      setSlowHomeN(SLOW_N);
    }, STEP * 1000);
    return () => clearInterval(id);
  }, [slowHome, autoOn, arpOn]);
  const demoOnRef = useRef(false);
  useEffect(() => { autoOnRef.current = autoOn; }, [autoOn]);
  const [loopOn,      setLoopOn]      = useState(false);
  const loopOnRef = useRef(false);
  useEffect(() => { loopOnRef.current = loopOn; }, [loopOn]);
  const [savedMoments, setSavedMoments] = useState(() => {
    try { return JSON.parse(localStorage.getItem("chloe-saved-moments") || "[]"); }
    catch { return []; }
  });
  const [showSaved, setShowSaved] = useState(false);
  const [beatOn,      setBeatOn]      = useState(false);
  const [droneVol,    setDroneVol]    = useState(1.0);
  const [droneTone,   setDroneTone]   = useState(0.5);
  const [droneWave,   setDroneWave]   = useState(_u.droneWave ?? "tanpura");
  const [beatVol,     setBeatVol]     = useState(1.0);
  const beatStepRef  = useRef(0);
  const beatTimeout  = useRef(null);
  const droneGainRef   = useRef(null);
  const swapAtRef      = useRef(0);   // when the periodic recycler last swapped the context
  const droneFilterRef = useRef(null);
  const droneVoiceRef  = useRef(null);
  const droneFreqRef   = useRef(0);
  const demoLogRef   = useRef([]);
  const brightnessHistoryRef = useRef([]);  // rolling window of raw targets for smoothing
  const overrideTargetRef    = useRef(null); // live value for callClaude (avoids stale closure)
  const brightnessLockedRef  = useRef(false);
  const claudeOverrideRef    = useRef(null); // Claude-set brightness override
  const [overrideTarget,   setOverrideTarget]   = useState(null);  // mirrors ref, for rendering
  const [brightnessLocked, setBrightnessLocked] = useState(false);
  const [claudeOverride,   setClaudeOverride]   = useState(null);  // Claude-driven target
  const [claudeBpmOverride, setClaudeBpmOverride] = useState(null); // "heart_rate" | number | null
  const claudeBpmOverrideRef = useRef(null);
  useEffect(() => { claudeBpmOverrideRef.current = claudeBpmOverride; }, [claudeBpmOverride]);
  const [monasticMode, setMonasticMode] = useState(false);
  const monasticModeRef = useRef(false);
  useEffect(() => { monasticModeRef.current = monasticMode; }, [monasticMode]);
  const preMonasticBpmRef = useRef(null);
  const [eegTarget,        setEegTarget]        = useState(null);  // last smoothed EEG target
  const [eegData,    setEegData]    = useState(null);  // live EEG from proxy
  const eegDataRef = useRef(null);
  useEffect(() => { eegDataRef.current = eegData; }, [eegData]);
  useEffect(() => {
    const id = setInterval(() => {
      const r = brainBusyRaw(eegDataRef.current), w = brainWxRef.current;
      if (r === null) { if (Date.now() - w.at > 10000) w.busy = null; return; }
      w.at = Date.now(); w.hist.push(r); if (w.hist.length > 300) w.hist.shift();
      if (w.hist.length < 20) { w.busy = 0.5; return; }
      const srt = [...w.hist].sort((a, b) => a - b), lo = srt[Math.floor(srt.length * 0.1)], hi = srt[Math.floor(srt.length * 0.9)];
      const rec = w.hist.slice(-5), now = rec.reduce((a, b) => a + b, 0) / rec.length;
      w.busy = hi > lo ? Math.min(1, Math.max(0, (now - lo) / (hi - lo))) : 0.5;
    }, 1000);
    return () => clearInterval(id);
  }, []);
  // Session arc — see ARC_* above
  const [arc,      setArc]      = useState(null); // { mode, mins, dir, amount, startMs, from, to, rows } while running
  const arcRef = useRef(null);
  useEffect(() => { arcRef.current = arc; }, [arc]);
  const [arcNow,   setArcNow]   = useState(0);    // elapsed ms, for the timer display
  const [showArc,  setShowArc]  = useState(false);
  const [arcCfg,   setArcCfg]   = useState({ mode: "lead", mins: 15, dir: 1, amount: 0.25 });
  const [sessions, setSessions] = useState(() => {
    try { return JSON.parse(localStorage.getItem("chloe-sessions") || "[]"); } catch { return []; }
  });
  useEffect(() => { try { localStorage.setItem("chloe-sessions", JSON.stringify(sessions)); } catch {} }, [sessions]);

  const setLeadTarget = (v) => {
    overrideTargetRef.current = v; setOverrideTarget(v);
    brightnessLockedRef.current = false; setBrightnessLocked(false);
  };
  // Embed: another page (a sim, any site) can play Chloe in a frame and steer it with postMessage.
  // {chloe:1, type:"bright", v:0..1} sets the brightness target (normalized; the seven modes run
  // 0.40 Locrian to 0.60 Lydian); "play" starts Auto with no journey; "stop" stops; "hit" with kind
  // boom | braam | riser | downer | gong | cut (and v 0..1) plays a cinematic hit now (a riser lands
  // `riser` seconds later, as told in "ready"). Chloe answers each pick with {chloe:1, type:"pick",
  // name, b, target}. Nothing else is accepted.
  const [tabTick, setTabTick] = useState(0);
  const kickAutoRef = useRef(null);
  const embedTightRef = useRef(false);
  const embedRef = useRef(null);
  embedRef.current = {
    bright: (v) => {
      const prev = overrideTargetRef.current;
      embedTightRef.current = true; setLeadTarget(v);
      // pick now, at most every 1.5 s; a change inside that wait is picked when it ends (so the last value is always heard)
      if (!kickAutoRef.current || (prev !== null && Math.abs(v - prev) <= 0.015 && !embedRef.pending)) return;
      const wait = 1500 - (Date.now() - (embedRef.lastKick || 0));
      clearTimeout(embedRef.pending);
      embedRef.pending = setTimeout(() => { embedRef.pending = null; embedRef.lastKick = Date.now(); kickAutoRef.current?.(); }, Math.max(0, wait));
    },
    play: () => { getCtx(); setJourney("off"); setDemoOn(false); setAutoOn(true); },
    stop: () => { setAutoOn(false); },
    // A one-off cinematic hit on the host's cue (at most 8 in any 4 s)
    hit: (kind, v) => {
      const now = Date.now(), H = (embedRef.hits = (embedRef.hits || []).filter(x => now - x < 4000));
      if (H.length >= 8) return;
      H.push(now);
      if (["boom", "braam", "riser", "downer"].includes(kind)) cine(kind, v);
      else if (kind === "gong") strikeTam(0.3 * v);
      else if (kind === "cut") { const ac = getCtx(); cutHit(ac, v, getOrCreateReverb(ac).convolver); }
    },
  };
  useEffect(() => {
    const on = (e) => {
      const d = e.data;
      if (!d || typeof d !== "object" || d.chloe !== 1) return;
      const E = embedRef.current;
      if (d.type === "bright" && Number.isFinite(d.v)) E.bright(Math.min(1, Math.max(0, d.v)));
      else if (d.type === "play") E.play();
      else if (d.type === "stop") E.stop();
      else if (d.type === "hit" && typeof d.kind === "string") E.hit(d.kind, Number.isFinite(d.v) ? Math.min(1, Math.max(0.05, d.v)) : 1);
    };
    window.addEventListener("message", on);
    tab.onCut = (v) => { const E = embedRef.current; E.hit("cut", v); if (v >= 0.95) E.hit("gong", 0.8); setTabTick(t => t + 1); };
    tab.onEnd = () => { setAutoOn(false); setTabTick(t => t + 1); };
    // a big move: pick now, at most every 4 s; one inside that wait is picked when it ends (never dropped)
    tab.onShift = () => {
      if (!kickAutoRef.current || embedRef.tabPending) return;
      const wait = Math.max(0, 4000 - (Date.now() - (embedRef.tabKick || 0)));
      embedRef.tabPending = setTimeout(() => { embedRef.tabPending = null; embedRef.tabKick = Date.now(); kickAutoRef.current?.(); }, wait);
    };
    if (window.parent !== window) { try { window.parent.postMessage({ chloe: 1, type: "ready", riser: CINE_RISER }, "*"); } catch {} }
    return () => window.removeEventListener("message", on);
  }, []);
  // Tab: stop sharing as soon as the tab journey isn't playing
  useEffect(() => { if (tab.on && !(autoOn && journey === "tab")) { stopTab(); setTabTick(t => t + 1); } }, [autoOn, journey]);
  const startArc = () => {
    const now = Date.now();
    setArc({ ...arcCfg, startMs: now, from: null, to: null, rows: [], lastLog: 0 });
    setArcNow(0);
    if (arcCfg.mode === "lead") { overrideTargetRef.current = null; setOverrideTarget(null); }
  };
  const stopArc = () => {
    const a = arcRef.current;
    if (!a) return;
    arcRef.current = null; setArc(null);
    if (a.mode === "lead") { overrideTargetRef.current = null; setOverrideTarget(null); }
    if (a.rows.length) {
      const sess = { id: a.startMs, startedAt: new Date(a.startMs).toISOString(), mode: a.mode, mins: a.mins,
                     from: a.from, to: a.to, rows: a.rows };
      setSessions(p => [sess, ...p].slice(0, 20));
    }
  };
  const downloadSession = (sess) => {
    const blob = new Blob([sessionCSV(sess)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `chloe-session-${sess.startedAt.slice(0, 16).replace(/[:T]/g, "-")}-${sess.mode}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // Patterns — see PAT_* above
  const [patterns, setPatterns] = useState(() => loadJSON("chloe-patterns", {}));
  useEffect(() => { try { localStorage.setItem("chloe-patterns", JSON.stringify(patterns)); } catch {} }, [patterns]);
  const [patternsClean, setPatternsClean] = useState(() => loadJSON("chloe-patterns-clean", {}));   // the same, leaving out suspect samples
  useEffect(() => { try { localStorage.setItem("chloe-patterns-clean", JSON.stringify(patternsClean)); } catch {} }, [patternsClean]);
  const [patClean, setPatClean] = useState(false);
  const [showPat, setShowPat] = useState(false);
  const [patGroup, setPatGroup] = useState("scale");
  const [patAll, setPatAll] = useState(false);
  const [patLive, setPatLive] = useState(0);   // segments this visit, for the panel's status
  const leadNowRef = useRef(null);
  // The sound actually playing, for the instrument row: a journey or world can swap
  // it per note (makam = oud/ney, ocean = whale…) without changing your choice
  const [leadNow, setLeadNow] = useState(null);
  const leadShownRef = useRef(null);
  const keepDataRef = useRef(null);
  const contactRef = useRef(null);
  const drumEntryRef = useRef(null);   // (style, fadeS, quietS) from the beat loop, logs the brain around it   // latest electrode check: { t, worst, notGood }   // keepData, for the logger (defined further down)
  const drumsNowRef = useRef(null);   // the beat actually playing, after rests and map's drum blocks
  const patRef = useRef({ hist: [], seg: null });
  useEffect(() => {
    const ctxNow = st => {
      const sel = st.sel;
      return {
        id: sel.id, pattern: sel.pattern, name: KNOWN[sel.pattern] || customNamesRef.current[sel.pattern] || sel.id,
        bright: isOutsideId(sel.id) ? null : +normalizedBrightness(sel.pattern).toFixed(3), size: toSemis(sel.pattern).length,
        world: st.world, bpm: Math.round(st.bpm), beat: st.beatStyle, drone: st.droneOn ? st.droneWave : "off",
        inst: leadNowRef.current ?? st.instrument ?? st.timbre, journey: journeyRef.current?.id ?? null,
        drums: drumsNowRef.current ?? st.beatStyle, jv: journeyRef.current?.vals ? { ...journeyRef.current.vals } : null,
      };
    };
    const baseline = hist => {
      if (hist.length < 30) return null;
      const mean = {}, sd = {};
      for (const m of PAT_METRICS) {
        const v = hist.map(x => x[m]), mu = v.reduce((a, x) => a + x, 0) / v.length;
        mean[m] = mu; sd[m] = Math.max(PAT_SD_MIN[m], Math.sqrt(v.reduce((a, x) => a + (x - mu) ** 2, 0) / v.length));
      }
      return { mean, sd };
    };
    let askedKeep = false;   // ask the browser to keep the data once a visit, at the first segment
    const closeSeg = seg => {
      const now = Date.now(), use = seg.samples.filter(x => x.t - seg.t0 >= 4000);
      if (!seg.base || now - seg.t0 < 8000 || use.length < 3) return;
      const r = { ...seg.ctxs[Math.floor(seg.ctxs.length / 2)], at: seg.t0, dur: Math.round((now - seg.t0) / 1000), n: use.length };
      r.raw = {};
      for (const m of PAT_METRICS) {
        const med = median(use.map(x => x[m]));
        r.raw[m] = +med.toFixed(4);
        r[m] = +Math.max(-4, Math.min(4, (med - seg.base.mean[m]) / seg.base.sd[m])).toFixed(3);
      }
      if (seg.contact.length) {
        const rank = { good: 0, marginal: 1, bad: 2 };
        r.contact = seg.contact.reduce((w, c) => rank[c.worst] > rank[w] ? c.worst : w, "good");
        r.contactBad = [...new Set(seg.contact.flatMap(c => c.notGood))].join(" ");
      }
      r.montage = eegDataRef.current?.chan_mode ?? null;
      // The same, from the samples nobody flagged, against a baseline of unflagged ones
      const clean = use.filter(x => !x.flag);
      r.flagged = +(1 - clean.length / use.length).toFixed(2);
      r.flagKinds = [...new Set(use.filter(x => x.flag).map(x => x.flag))].join(" ");
      if (seg.baseClean && clean.length >= 3)
        r.clean = Object.fromEntries(PAT_METRICS.map(m => [m, +Math.max(-4, Math.min(4, (median(clean.map(x => x[m])) - seg.baseClean.mean[m]) / seg.baseClean.sd[m])).toFixed(3)]));
      // A bad electrode isn't brain data: kept in the CSV, left out of the totals
      if (r.contact !== "bad") {
        setPatterns(p => addPatternSeg(p, r)); setPatLive(n => n + 1);
        if (r.clean) setPatternsClean(p => addPatternSeg(p, { ...r, ...r.clean }));
      }
      if (!askedKeep) { askedKeep = true; keepDataRef.current?.(); }
      try { const segs = loadJSON("chloe-pattern-segs", []); segs.push(r); localStorage.setItem("chloe-pattern-segs", JSON.stringify(segs.slice(-PAT_SEGS_MAX))); } catch {}
    };
    // Electrode contact from the Bridge's /electrodes, every 10 s while data is
    // coming in (Bridges without it just leave contact blank)
    const pollContact = async () => {
      if (!eegDataRef.current?.connected) { contactRef.current = null; return; }
      try {
        const d = await (await fetch("http://localhost:8520/electrodes")).json();
        if (!d.ok || !d.channels) { contactRef.current = null; return; }
        const ch = Object.entries(d.channels), rank = { good: 0, marginal: 1, bad: 2 };
        contactRef.current = {
          t: Date.now(), worst: ch.reduce((w, [, v]) => rank[v.verdict] > rank[w] ? v.verdict : w, "good"),
          notGood: ch.filter(([, v]) => v.verdict !== "good").map(([k, v]) => `${k}:${v.verdict}`),
        };
      } catch { contactRef.current = null; }
    };
    const cid = setInterval(pollContact, 10000);
    // Each drum entrance: the brain's medians over the 10 s before, during the
    // fade (at least 6 s), and over the 12 s once the drums are at full volume,
    // for "chloe-drum-entries". (Entries logged before 2026-10-24 have only
    // "after", which was the first 12 s: mostly the fade)
    drumEntryRef.current = (style, fade, quietS) => {
      if (!eegDataRef.current?.connected) return;
      const t = Date.now(), fadeEnd = t + fade * 1000, before = patRef.current.hist.filter(x => x.t > t - 10000), world = stRef.current.world;
      setTimeout(() => {
        const H = patRef.current.hist;
        const during = H.filter(x => x.t > t && x.t <= Math.max(fadeEnd, t + 6000)), full = H.filter(x => x.t > fadeEnd && x.t <= fadeEnd + 12000);
        if (before.length < 3 || full.length < 3) return;
        const med = a => a.length ? Object.fromEntries(PAT_METRICS.map(m => [m, +median(a.map(x => x[m])).toFixed(4)])) : {};
        const e = { t, style, fade: +fade.toFixed(1), quiet: Math.round(quietS), world, contact: contactRef.current?.worst ?? "", before: med(before), during: med(during), full: med(full) };
        try { localStorage.setItem("chloe-drum-entries", JSON.stringify([...loadJSON("chloe-drum-entries", []), e].slice(-DRUM_ENTRY_MAX))); } catch {}
        setDrumEntries(n => n + 1);
      }, fadeEnd - t + 13000);
    };
    const id = setInterval(() => {
      const P = patRef.current, st = stRef.current, eeg = eegDataRef.current;
      const b = eeg?.connected && eeg.bands ? eeg.bands : null;
      const avg = k => ((b[k]?.left_pct || 0) + (b[k]?.right_pct || 0)) / 2;
      // Busy without gamma: on a Muse, gamma at the forehead is mostly muscle (jaw, brow)
      const smp = b && avg("beta") + avg("alpha") + avg("theta") > 0.5
        ? { t: Date.now(), busy: Math.log((avg("beta") + 1) / (avg("alpha") + avg("theta") + 1)), alpha: avg("alpha"), theta: avg("theta"),
            asym: Math.log(((b.alpha?.right_pct || 0) + 0.5) / ((b.alpha?.left_pct || 0) + 0.5)),
            beta: avg("beta"), gamma: avg("gamma"), delta: avg("delta") } : null;
      if (smp && eeg.total_power > 0) {
        smp.pw = eeg.total_power;
        smp.abs = Object.fromEntries(["delta", ...ABS_BANDS].map(k => [k, b[k]?.abs_power || 0]));
        const ref = P.hist.filter(x => x.pw && !x.flag).slice(-30);
        if (ref.length >= 10 && smp.pw > ARTIFACT_POWER_X * median(ref.map(x => x.pw))) {
          const ratio = k => smp.abs[k] / Math.max(1e-9, median(ref.map(x => x.abs[k])));
          const rs = ABS_BANDS.map(ratio), lo = Math.min(...rs), hi = Math.max(...rs);
          if (smp.delta - median(ref.map(x => x.delta)) >= ARTIFACT_DELTA_PTS) smp.flag = "eyes";
          else if (lo >= 2 && hi < 3 * lo) smp.flag = "move";
        }
      }
      const key = autoOnRef.current && st.sel ? st.sel.pattern : null;
      if (P.seg && P.seg.key !== key) { closeSeg(P.seg); P.seg = null; }
      if (key != null && !P.seg) P.seg = { key, t0: Date.now(), base: baseline(P.hist), baseClean: baseline(P.hist.filter(x => !x.flag)), ctxs: [], samples: [], contact: [] };
      if (P.seg) {
        P.seg.ctxs.push(ctxNow(st));
        const C = contactRef.current;
        if (C && Date.now() - C.t < 25000) P.seg.contact.push(C);
      }
      if (smp) {
        if (P.seg) P.seg.samples.push(smp);
        P.hist.push(smp); if (P.hist.length > 60) P.hist.shift();
      }
    }, 2000);
    return () => { clearInterval(id); clearInterval(cid); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [drumEntries, setDrumEntries] = useState(() => loadJSON("chloe-drum-entries", []).length);
  const downloadEntries = () => {
    // fade_* = during the fade, full_* = the 12 s after it reached full volume (older entries: fade_ only)
    const E = loadJSON("chloe-drum-entries", []), cols = PAT_METRICS.flatMap(m => [`before_${m}`, `fade_${m}`, `full_${m}`]);
    const csv = [["at", "style", "fade_s", "quiet_before_s", "world", "contact", ...cols].join(","),
      ...E.map(e => [new Date(e.t).toISOString(), e.style, e.fade, e.quiet, e.world, e.contact, ...PAT_METRICS.flatMap(m => [e.before[m] ?? "", (e.during ?? e.after)?.[m] ?? "", e.full?.[m] ?? ""])].join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `chloe-drum-entries-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const downloadPatterns = () => {
    const blob = new Blob([patternsCSV(loadJSON("chloe-pattern-segs", []), loadJSON("chloe-love-times", []))], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `chloe-patterns-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  // Merge a downloaded CSV back in: segments not already here (by start time)
  // join the log and the totals; its ♥ taps come back as one tap mid-segment
  const importPatterns = e => {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    file.text().then(text => {
      const have = loadJSON("chloe-pattern-segs", []), seen = new Set(have.map(r => r.at));
      const fresh = segsFromCSV(text, FAMILIES).filter(r => !seen.has(r.at));
      if (!fresh.length) { window.alert("Nothing new in that file: every segment in it is already here."); return; }
      const loves = loadJSON("chloe-love-times", []), back = fresh.filter(r => r.loved && !lovedIn(loves, r)).map(r => r.at + r.dur * 500);
      const segs = [...have, ...fresh.map(({ loved, ...r }) => r)].sort((x, y) => x.at - y.at).slice(-PAT_SEGS_MAX);
      try {
        localStorage.setItem("chloe-pattern-segs", JSON.stringify(segs));
        localStorage.setItem("chloe-love-times", JSON.stringify([...loves, ...back].sort((x, y) => x - y).slice(-PAT_SEGS_MAX)));
      } catch {}
      setPatterns(p => fresh.filter(r => r.contact !== "bad").reduce(addPatternSeg, p));
      setPatternsClean(p => fresh.filter(r => r.contact !== "bad" && r.clean).reduce((q, r) => addPatternSeg(q, { ...r, ...r.clean }), p));
      keepData();
      window.alert(`Added ${fresh.length} segment${fresh.length === 1 ? "" : "s"}${have.length ? ` (${have.length} were already here)` : ""}.`);
    }).catch(() => window.alert("Couldn't read that file."));
  };
  // Ask the browser not to clear Chloe's storage on its own (Chrome decides
  // quietly; Firefox may ask). Clearing site data by hand still erases it
  const [dataKept, setDataKept] = useState(null);
  const keepData = () => { try { navigator.storage?.persist?.().then(setDataKept, () => {}); } catch {} };
  useEffect(() => { try { navigator.storage?.persisted?.().then(setDataKept, () => {}); } catch {} }, []);
  const patFileRef = useRef(null);
  keepDataRef.current = keepData;
  const resetPatterns = () => {
    if (!window.confirm("Forget every pattern Chloe has logged? (Download the CSV first if you want to keep it.)")) return;
    setPatterns({}); setPatternsClean({}); setPatLive(0);
    try { localStorage.removeItem("chloe-pattern-segs"); localStorage.removeItem("chloe-love-times"); localStorage.removeItem("chloe-drum-entries"); } catch {}
    setDrumEntries(0);
  };

  // Arc clock: steer the lead target once a second, log a row every ARC_LOG_MS
  useEffect(() => {
    if (!arc) return;
    const id = setInterval(() => {
      const a = arcRef.current;
      if (!a) return;
      const el = Date.now() - a.startMs;
      setArcNow(el);
      const brain = eegBrainTarget(eegDataRef.current, BRIGHTNESS_CONFIG);
      let phase = a.mode, lead = null;
      if (a.mode === "lead") {
        if (el < ARC_BASELINE_MS) phase = "baseline";
        else {
          if (a.from === null) {
            // Baseline over: start from where the brain sat, or from the current scale without EEG
            const pts = a.rows.map(r => r.brain_target).filter(v => v !== null);
            const cur = stRef.current.sel;
            a.from = pts.length ? pts.reduce((x, v) => x + v, 0) / pts.length
                   : cur && !isOutsideId(cur.id) ? normalizedBrightness(cur.pattern) : 0.5;
            a.to = Math.min(0.95, Math.max(0.05, a.from + a.dir * a.amount));
          }
          const f = Math.min(1, (el - ARC_BASELINE_MS) / (a.mins * 60000));
          lead = a.from + (a.to - a.from) * f;
          phase = f < 1 ? "lead" : "hold";
          if (!journeyRef.current) setLeadTarget(lead);   // a running journey steers instead
        }
      } else if (el >= a.mins * 60000) phase = "mirror-over";
      if (el - a.lastLog >= ARC_LOG_MS || !a.rows.length) {
        a.lastLog = el;
        const eeg = eegDataRef.current, b = eeg?.connected ? eeg.bands : null;
        const avg = k => b?.[k] ? +(((b[k].left_pct || 0) + (b[k].right_pct || 0)) / 2).toFixed(1) : null;
        const sel = stRef.current.sel, out = sel ? isOutsideId(sel.id) : false;
        let hemi = null;
        if (b) {
          const bal = ['gamma', 'beta', 'alpha', 'theta'].map(k => {
            const l = b[k]?.left_pct || 0, r = b[k]?.right_pct || 0;
            return (l + r) > 0.5 ? 0.5 + 0.5 * (r - l) / (l + r) : null;
          }).filter(v => v !== null);
          if (bal.length) hemi = +(bal.reduce((x, v) => x + v, 0) / bal.length).toFixed(3);
        }
        a.rows.push({
          t_s: Math.round(el / 1000), phase,
          lead_target: lead === null ? null : +lead.toFixed(3),
          brain_target: brain === null ? null : +brain.toFixed(3),
          scale_id: sel?.id ?? null,
          scale_name: sel ? (KNOWN[sel.pattern] || customNamesRef.current[sel.pattern] || sel.id) : null,
          scale_brightness: sel && !out ? +normalizedBrightness(sel.pattern).toFixed(3) : null,
          dominant: b ? eeg.derived?.dominant_active_band ?? null : null,
          alpha_pct: avg('alpha'), theta_pct: avg('theta'), beta_pct: avg('beta'), gamma_pct: avg('gamma'),
          relaxation_index: b ? eeg.derived?.relaxation_index ?? null : null,
          hemi_balance: hemi,
        });
      }
    }, 1000);
    return () => clearInterval(id);
  }, [arc]);

  // Journey clock: while Auto plays a journey, update its values and the
  // brightness target once a second; on arrival either hold or (recording) end
  useEffect(() => {
    if (!autoOn || journey === "off") {
      if (journeyRef.current) { journeyRef.current = null; setJourneyNow(null); if (!arcRef.current) setLeadTarget(null); windLean(ctxRef.current, 0); }
      videoElRef.current?.pause(); soundStop(); videoDuck(ctxRef.current, false); musicMute(ctxRef.current, false); if (ctxRef.current?.__music) ctxRef.current.__music.__off = undefined; rainBed(ctxRef.current, false);
      const lastRun = video.runs.at(-1); if (lastRun && !lastRun.end) { lastRun.end = Date.now(); setVideoTick(t => t + 1); }
      if (video.rec) finishVideoSave();   // stopped by hand while saving: keep what there is
      setKeyCents(0); setSpiralPos(0);   // the key goes back onto the semitones
      // Stopped by hand during the ending fade: cancel it and bring the level back
      if (endTimersRef.current.length) {
        endTimersRef.current.forEach(clearTimeout); endTimersRef.current = [];
        const ac = getCtx(), g = ac.__masterTap?.gain;
        if (g) { g.cancelScheduledValues(ac.currentTime); g.setValueAtTime(0.82, ac.currentTime); }
      }
      return;
    }
    const j = JOURNEYS[journey];
    // Changing only the length keeps the clock running; a new journey starts over
    if (!journeyRef.current || journeyRef.current.id !== journey) {
      if (j.sky) buildSky();   // "now" is when it starts; the line then stays put
      journeyRef.current = { id: journey, startMs: Date.now(), homeBpm: j.bpm ?? stRef.current.bpm, arrived: false, ending: false, seed: 1 + Math.floor(Math.random() * 1e6) };
      // Journeys play a line that wanders, not an arpeggio going round. Not Endless
      // (it's for sleep, and already right) or Map (it's measuring, and comparable with past runs)
      if (!j.endless && !j.survey && autoLocksRef.current.melMode) setMelMode(true);
      // Journeys on finer pitches need the RESOLUTION to hear them: Makam's Turkish
      // commas need 53, Persia/Shur's quarter tones 24. Only ever raised, never lowered.
      const needRes = j.spiral ? S24.RES_MAX : j.byzantine ? 72 : j.turkish ? 53 : j.persian ? 24 : 0;
      setKeyCents(0); setSpiralPos(0);
      if (needRes && RESOLUTION < needRes) {
        setResolution(needRes);
        setResBumped(`raised to ${needRes} for ${j.label}`);
        setTimeout(() => setResBumped(""), 10000);
      }
      // Byzantine chant sings over the ison: a drone on the mode's base note
      if (j.byzantine && autoLocksRef.current.droneOn) setDroneOn(true);
      if (j.byzantine && autoLocksRef.current.droneWave && !NOISE_TYPES.includes(stRef.current.droneWave)) setDroneWave("ison");
      if (j.byzantine) { const ac = getCtx(); voiceSf(ac, "choir"); }   // start loading the choir now
      if (journeyPeak(j) !== null || j.spiral) tamPrep();   // the tam-tam is ready for the peak
      // Makam wants its darbuka: the makam beat, cycling the usuls with the sections
      if (j.turkish && autoLocksRef.current.beat && stRef.current.beatStyle === "off") { setBeatStyle("makam"); getKit(getCtx()); }
      if (j.wait) {
        // When the 3rd arrives and which one: a surprise each run
        journeyRef.current.drop = WAIT_DROP_MIN + Math.random() * (WAIT_DROP_MAX - WAIT_DROP_MIN);
        journeyRef.current.third = Math.random() < 0.5 ? 3 : 4;
        journeyRef.current.faint = 0.15 + Math.random() * 0.1;   // the faint jet, in the pulse
        if (!smoothRef.current) setSmooth(0.7);   // so the drums fall away instead of stopping dead
        // It needs a pulse to take away, and a drone to hold the root through the wait
        if (autoLocksRef.current.droneOn) setDroneOn(true);
        if (autoLocksRef.current.rhythm) setRhythm("even");
        if (autoLocksRef.current.grouping) setGrouping(0);
        if (autoLocksRef.current.beat && stRef.current.beatStyle === "off") { setBeatStyle("downtempo"); getKit(getCtx()); }
      }
      if (j.video) {
        // The video starts with the music, from the top; saving starts recording now
        const el = videoElRef.current;
        if (el && video.url) {
          el.currentTime = 0;
          const save = video.wantSave;
          video.wantSave = false;
          journeyRef.current.cutsDone = new Set();
          // A new play on the timeline (logged from when the video really starts moving)
          const run = { start: null, end: null, settings: { mix: video.mix, invert: video.invert, cutHits: video.cutHits, toneOn: video.toneOn, soundOn: video.soundOn, duck: video.duck, saving: !!save }, samples: [], hits: [] };
          video.runs.push(run);
          journeyRef.current.run = run;
          // Recording starts once it's playing: Chrome only gives the video's picture to a recorder then
          el.play().then(() => {
            run.start = Date.now();
            if (save) {
              try { video.rec = startVideoRec(el, getCtx(), masterOut); setVideoBusy("saving: recording as it plays… keep this tab in front"); }
              catch (e) { setVideoBusy(e.message); }
            }
            soundPlay(el.currentTime);
          }).catch(() => {});
        }
      }
      if (j.hymn) {
        setRootIdx(9); setKeyCents(0);
        const hp = up12(1451), fam = FAMILIES.find(fm => fm.modes.includes(hp));
        if (fam) setSel({ id: `${fam.id}.${fam.modes.indexOf(hp)}`, pattern: hp });
      }
      if (j.wake) {
        setSmooth(0);   // no hidden seams: changes land at once
        if (autoLocksRef.current.beat && stRef.current.beatStyle === "off") { setBeatStyle("drive"); getKit(getCtx()); }
      }
    }
    const J = journeyRef.current;
    J.mins = j.video && video.duration ? video.duration / 60 : j.hymn ? HYMN_SECS / 60 : j.whistle ? 24 * 60 : journeyMins;   // the whistlers never arrive
    const tick = () => {
      if (journeyRef.current !== J || J.ending) return;
      const vel = j.video ? videoElRef.current : null;
      // Saving: Chrome pauses a muted video in a hidden tab, which would stall the take
      if (vel && video.rec) {
        if (document.hidden) setVideoBusy("saving is paused: come back to this tab and it carries on");
        else if (vel.paused && !vel.ended) { vel.play().then(() => soundPlay(vel.currentTime)).catch(() => {}); setVideoBusy("saving: recording as it plays… keep this tab in front"); }
      }
      const ducked = !!(vel && video.duck && video.soundOn && video.sound && talkingAt(vel.currentTime + 0.15));
      if (vel) videoDuck(ctxRef.current, ducked);
      // Cuts coming up in the next 300 ms: hit right on them (the biggest cut, if big, strikes the gong)
      if (vel && !vel.paused && video.cutHits && J.cutsDone) {
        const now = vel.currentTime;
        video.cutTimes.forEach((c, i) => {
          if (J.cutsDone.has(i) || c.t < now - 0.1 || c.t > now + 0.3) return;
          J.cutsDone.add(i);
          setTimeout(() => {
            if (journeyRef.current !== J || J.ending) return;
            const ac = getCtx();
            const gong = c.s >= 0.999 && video.cutTimes.length > 1;
            if (gong) strikeTam(0.3);
            cutHit(ac, c.s, getOrCreateReverb(ac).convolver);
            J.run?.hits.push([Date.now(), Math.round(c.t * 1000) / 1000, Math.round(c.s * 1000) / 1000, gong ? 1 : 0]);
          }, Math.max(0, (c.t - now) * 1000 - 15));
        });
      }
      const el = vel && video.duration ? vel.currentTime * 1000 : Date.now() - J.startMs;
      // Endless never arrives; f is just where it is in the drawn window. Video: the video's own clock
      const skyNow = j.sky && skyLive();   // Sky, live: the real sky now, never arriving
      const f = j.endless ? (el % ENDLESS_WINDOW) / ENDLESS_WINDOW : j.live || j.tabw ? 1 : skyNow ? 0.5 : vel && video.duration ? (vel.ended ? 1 : Math.min(1, el / (video.duration * 1000))) : Math.min(1, el / (J.mins * 60000));
      J.vals = j.tabw ? j.at(eegBrainTarget(eegDataRef.current, BRIGHTNESS_CONFIG)) : j.endless ? j.at(el) : j.live ? j.at(Date.now()) : skyNow ? skyLiveVals() : j.survey ? j.at(el, J.seed) : journeyAt(j, f, J);
      // Wind's moonlight: the live moon (the sun by day) sets the colour, the wind moves it half as far either side
      if (j.live && wind.moon && wind.lat !== null) J.vals = { ...J.vals, b: Math.min(1, Math.max(0, skyLiveVals().b + 0.5 * (J.vals.b - 0.51))) };
      if (j.tabw && J.vals && Math.abs(J.vals.b - (J.kickB ?? J.vals.b)) > 0.06) { J.kickB = J.vals.b; tab.onShift?.(); } else if (j.tabw && J.kickB === undefined) J.kickB = J.vals.b;   // Tab: a big move from the picture or the headband picks now
      if (j.live && (J.n = (J.n ?? -1) + 1) % 5 === 0) pushWindHistory(J.vals.b);
      // The live sky: its line moves on every 5 minutes; real events ring as they happen
      if (skyNow && Date.now() - (J.skyLineAt ?? 0) > 300000) { J.skyLineAt = Date.now(); buildSky(); }
      if ((skyNow || (j.live && wind.moon)) && wind.lat !== null) skyTickRef.current?.(J);
      // Tone of voice: while someone talks, a lively voice brightens the music and
      // shortens its notes; a calm one darkens it and draws them out (up to ±0.15)
      J.tone = null;
      if (vel && video.toneOn && video.sound) {
        const v = toneAt(vel.currentTime);
        if (v !== null) {
          J.tone = v;
          J.vals = { ...J.vals, b: Math.min(1, Math.max(0, J.vals.b + 0.3 * (v - 0.5))), su: (J.vals.su ?? 1) * (1 - 0.4 * (v - 0.5)) };
        }
      }
      if (vel && J.run?.start) {
        const r3 = x => Math.round(x * 1000) / 1000;
        J.run.samples.push([Date.now(), r3(vel.currentTime), r3(J.vals.b), J.tone === null ? null : r3(J.tone), talkingAt(vel.currentTime) ? 1 : 0, ducked ? 1 : 0, vel.paused ? 1 : 0]);
      }
      windLean(ctxRef.current, j.live ? windPanNow() : 0);
      // The wind chime: strikes for the time since the last tick, tuned to the scale now
      if (j.live && wind.chimes && ctxRef.current) {
        const ac = ctxRef.current, nowMs = Date.now(), dt = Math.min(3, (nowMs - (J.chimeMs ?? nowMs - 1000)) / 1000);
        J.chimeMs = nowMs;
        const tubes = chimeTubes(stRef.current), lean = windPanNow() * 1.6;
        for (const c of windChimes(dt, tubes.length)) chimeStrike(ac, tubes.at(c.tube), c.v * tubeVol(c.tube, tubes.length), lean + (c.tube - 3) * 0.09, ac.currentTime + 0.05 + c.at);
      }
      musicMute(ctxRef.current, !!j.hymn || !!j.whistle || !!j.vortex || !!(j.live && wind.chimes && wind.chimeOnly) || !!(sky.only && (j.sky || (j.live && wind.moon))));
      if (j.hymn) hymnTick(J);   // the hymn, sung on the audio clock
      if (j.whistle) whistleTick(J);   // the whistlers across the valley
      if (j.vortex) vortexTick(J, f);  // the two spirals of sound
      rainBed(ctxRef.current, !!(j.live && tempestLive() && tempest.rain && tempest.precip));
      setLeadTarget(j.survey ? J.vals.b : toHome(J.vals.b));   // the middle lands on the home tradition's home
      if (j.trailer) trailerTick(J, f);   // the trailer's hits, on cue
      // The peak (Storm's storm, Rise's summit): the tam-tam, once
      if (J.peakAt === undefined) J.peakAt = journeyPeak(j);
      // Rise and Storm: a riser climbs into the peak, its hit landing with the tam-tam
      if (j.peakRiser && J.peakAt !== null && !J.peakStruck && !J.peakRisen && f >= J.peakAt - (CINE_RISER + 0.12) / (J.mins * 60)) {
        J.peakRisen = true;
        if (f < J.peakAt + 15 / (J.mins * 60)) { cine("riser", 0.9); J.peakStruck = true; strikeTam(0.32, J_LAND.t); }
      }
      if (J.peakAt !== null && !J.peakStruck && f >= J.peakAt) { J.peakStruck = true; strikeTam(0.32); }
      // A video fades out over its last 1.5 s, so the music ends with the picture
      const vEnd = vel && video.duration > 6 && el >= video.duration * 1000 - 1500;
      if (!j.endless && !j.live && !j.tabw && !skyNow && (f >= 1 || vEnd) && !J.arrived) {
        J.arrived = true;
        if (j.video) { if (J.run) J.run.end = Date.now(); endVideo(J); }
        else if (recordingRef.current) endJourney(J, j);
      }
      setJourneyNow({ el, f, tone: J.tone, arrived: J.arrived, ending: J.ending, endless: !!j.endless || !!j.live || !!j.tabw || skyNow, live: !!j.live, tab: !!j.tabw, skyLive: skyNow, survey: !!j.survey });
    };
    tick();
    const id = setInterval(tick, j.video ? 250 : j.whistle || j.vortex ? 200 : 1000);   // reels are short: follow the video closely
    return () => { clearInterval(id); if (j.whistle) setWhistleCap(null); if (j.vortex) vortexStop(J); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOn, journey, journeyMins, videoTick]);

  // Wake's surprises. Each respects the ⚙ tick for what it changes, except the stop,
  // which only touches the level. Gaps shorten as the journey goes on.
  useEffect(() => {
    if (!autoOn || !JOURNEYS[journey]?.wake) return;
    const fire = {
      stop: () => {
        // Busy with a fade or an ending: those own the master level
        if (endTimersRef.current.length || journeyRef.current?.ending) return false;
        const ac = getCtx(), g = ac.__masterTap?.gain;
        if (!g) return false;
        const now = ac.currentTime, lvl = g.value, secs = (60 / stRef.current.bpm) * (Math.random() < 0.5 ? 2 : 4);
        g.cancelScheduledValues(now); g.setValueAtTime(lvl, now);
        g.linearRampToValueAtTime(0, now + 0.015);
        g.setValueAtTime(0, now + secs); g.linearRampToValueAtTime(lvl, now + secs + 0.01);
      },
      drums: () => { if (stRef.current.beatStyle === "off") return false; beatRestRef.current = Date.now() + (240 / stRef.current.bpm) * 1000 * (Math.random() < 0.5 ? 1 : 2); },
      tempo: () => setBpm(b => Math.round(Math.min(240, Math.max(40, b * WAKE_TEMPO_LURCH[Math.floor(Math.random() * WAKE_TEMPO_LURCH.length)])))),
      key: () => setRootIdx(r => (r + WAKE_KEY_MOVES[Math.floor(Math.random() * WAKE_KEY_MOVES.length)]) % 12),
      // Rhythm patterns only shape the arpeggio, so this also flips between line and arpeggio
      rhythm: () => {
        setRhythm(r => another(["even", "swing", "gallop", "waltz", "clave"], r));
        if (autoLocksRef.current.melMode) setMelMode(m => !m);
      },
      beat: () => { if (stRef.current.world !== "off" || stRef.current.beatStyle === "off") return false; setBeatStyle(s => another(WAKE_BEATS, s)); getKit(getCtx()); },
    };
    const LOCK = { tempo: "bpm", key: "rootNote", rhythm: "rhythm", beat: "beat" };
    const log = [];
    const run = kind => { const did = fire[kind]() !== false; log.push({ kind, did, at: Date.now() }); return did; };
    let prev = null, t;
    const next = () => {
      const J = journeyRef.current, f = J ? (Date.now() - J.startMs) / (J.mins * 60000) : 0;
      t = setTimeout(() => {
        const allowed = WAKE_EVENTS.filter(k => !LOCK[k] || autoLocksRef.current[LOCK[k]]);
        prev = pickWakeEvent(prev, allowed);
        if (prev) run(prev);
        next();
      }, wakeGapMs(f));
    };
    next();
    window.__chloeWake = kind => kind ? run(kind) : log;   // for testing
    return () => { clearTimeout(t); delete window.__chloeWake; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOn, journey]);

  // The video ended: fade out over 1.5 s, stop, and (saving) download it
  const endVideo = (J) => {
    J.ending = true;
    setJourneyNow(p => p && { ...p, ending: true });
    const ac = getCtx(), g = ac.__masterTap?.gain;
    if (g) { g.cancelScheduledValues(ac.currentTime); g.setValueAtTime(g.value, ac.currentTime); g.linearRampToValueAtTime(0, ac.currentTime + 1.5); }
    endTimersRef.current.push(setTimeout(async () => {
      endTimersRef.current = [];
      await finishVideoSave();
      journeyRef.current = null; setJourneyNow(null);
      setAutoOn(false); setArpOn(false); setLoopOn(false);
      if (g) setTimeout(() => { g.cancelScheduledValues(ac.currentTime); g.setValueAtTime(0, ac.currentTime); g.linearRampToValueAtTime(0.82, ac.currentTime + 0.3); }, 800);
    }, 1700));
  };
  const finishVideoSave = async () => {
    const r = video.rec;
    if (!r) return;
    video.rec = null;
    const blob = await r.stop();
    const ext = r.mime.includes("mp4") ? "mp4" : "webm";
    download(blob, `${(video.name || "video").replace(/\.[^.]+$/, "")}-chloe.${ext}`);
    setVideoBusy(`saved ${ext.toUpperCase()}${ext === "webm" ? " (this browser can't make MP4; convert it if your app wants MP4)" : ""}. If it isn't in your Downloads, use the link below.`);
    track("video/saved");
  };

  // Recorded journeys end the piece: settle on the home scale for a couple of
  // bars, fade the master out over 10 s, save the WAV, stop, restore the level
  const endTimersRef = useRef([]);
  const endJourney = (J, j) => {
    const timers = endTimersRef.current;
    J.ending = true;
    const home = J.release ?? (TRADITIONS[HOME].test || (j.home === up12(1709) && !j.survey) ? TRADITIONS[HOME].home : j.home);
    const fam = FAMILIES.find(fm => !fm.outside && fm.modes.includes(home));
    if (fam) pick(fam, fam.modes.indexOf(home), home);
    setLeadTarget(normalizedBrightness(home));
    setLoopOn(true);   // Auto stops picking
    const ac = getCtx(), g = ac.__masterTap?.gain;
    const settle = Math.max(4, 480 / stRef.current.bpm);
    timers.push(setTimeout(() => {
      if (g) { g.cancelScheduledValues(ac.currentTime); g.setValueAtTime(g.value, ac.currentTime); g.linearRampToValueAtTime(0, ac.currentTime + 10); }
      timers.push(setTimeout(() => {
        endTimersRef.current = [];
        if (recordingRef.current) toggleRecRef.current?.();
        journeyRef.current = null; setJourneyNow(null);
        setAutoOn(false); setArpOn(false); setLoopOn(false); setDroneOn(false);
        overrideTargetRef.current = null; setOverrideTarget(null);
        if (g) setTimeout(() => { g.cancelScheduledValues(ac.currentTime); g.setValueAtTime(0, ac.currentTime); g.linearRampToValueAtTime(0.82, ac.currentTime + 0.5); }, 1500);
      }, 10500));
    }, settle * 1000));
    setJourneyNow(p => p && { ...p, ending: true });
  };

  // Sleep timer: counts from ▶ (or from changing it while playing). Over the
  // last SLEEP_FADE s the master eases down to silence, then everything stops
  // (a running recording is saved). The ending timer in endTimersRef holds
  // off the context swap so the fresh context doesn't come back at full level.
  useEffect(() => {
    if (!autoOn || !sleepMins || journey === "off") { setSleepLeft(null); return; }
    const end = Date.now() + sleepMins * 60000;
    let fading = null;
    const tick = () => {
      const left = end - Date.now();
      setSleepLeft(Math.max(0, left));
      if (left <= SLEEP_FADE * 1000 && !fading) {
        const ac = getCtx(), g = ac.__masterTap?.gain;
        fading = { ac, g, id: setTimeout(() => {}, left + 5000) };
        endTimersRef.current.push(fading.id);
        if (g) { g.cancelScheduledValues(ac.currentTime); g.setValueAtTime(g.value, ac.currentTime); g.setTargetAtTime(0, ac.currentTime, Math.max(1, left / 1000) / 4); }
      }
      if (left <= 0) {
        clearInterval(id);
        endTimersRef.current = [];
        if (recordingRef.current) toggleRecRef.current?.();
        stopAuto(); setDroneOn(false);
        const g = fading?.g, ac = fading?.ac;
        fading = null;
        if (g) setTimeout(() => { g.cancelScheduledValues(ac.currentTime); g.setValueAtTime(0, ac.currentTime); g.linearRampToValueAtTime(0.82, ac.currentTime + 0.5); }, 10000);
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => {
      clearInterval(id);
      // Changed or stopped mid-fade: bring the level back
      if (fading) {
        endTimersRef.current = endTimersRef.current.filter(t => t !== fading.id);
        const { g, ac } = fading;
        if (g) { g.cancelScheduledValues(ac.currentTime); g.setValueAtTime(g.value, ac.currentTime); g.linearRampToValueAtTime(0.82, ac.currentTime + 2); }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOn, sleepMins, journey]);

  // Stopping Auto / Claude ends the session and saves its log
  useEffect(() => { if (!autoOn && !demoOn && arcRef.current) stopArc(); }, [autoOn, demoOn]);
  useEffect(() => { demoLogRef.current = demoLog; }, [demoLog]);
  // EEG proxy polling — always on so brainwave indicator works outside demo mode too
  // Bridge "connected" can mean only that it's linked to BERM Base: with the
  // headband off it keeps serving its last frame. So "on" also needs the data
  // to have changed in the last 6 s (the packet count, or the bands themselves)
  useEffect(() => {
    let lastFp = null, lastChange = 0;
    const poll = async () => {
      try {
        const res = await fetch("http://localhost:8520/eeg");
        if (!res.ok) { setEegData(null); return; }
        const d = await res.json(), fp = d.packet_count ?? JSON.stringify(d.bands ?? null), now = Date.now();
        if (fp !== lastFp) { if (lastFp !== null) lastChange = now; lastFp = fp; }
        setEegData(d.connected && now - lastChange > 6000 ? { ...d, connected: false, stale: true } : d);
      } catch { setEegData(null); }
    };
    poll();
    const id = setInterval(poll, 2000);
    return () => clearInterval(id);
  }, []);
  const analyserRef  = useRef(null);
  // Sleep tone (Endless): the line goes through a low-pass before its reverb
  // and delay sends, so the notes, echoes and tail are all soft
  // Lead bus (when no orchestra or sleep bus takes the lead): softened (-6 dB
  // above 3 kHz, a gentle low-pass at 5.5 kHz), a little less dry and more of
  // it in the reverb, so the line sits back in the room
  const leadSoftRef = useRef(null);
  const getLeadSoft = (ac) => {
    if (leadSoftRef.current && leadSoftRef.current.ac === ac) return leadSoftRef.current;
    const input = ac.createGain(), shelf = ac.createBiquadFilter(), lp = ac.createBiquadFilter(), dry = ac.createGain(), send = ac.createGain();
    shelf.type = "highshelf"; shelf.frequency.value = 3000; shelf.gain.value = -6;
    lp.type = "lowpass"; lp.frequency.value = 5500; lp.Q.value = 0.5;
    dry.gain.value = 0.85; send.gain.value = 1.4;
    input.connect(shelf); shelf.connect(lp); lp.connect(dry); dry.connect(masterOut(ac));
    lp.connect(send); send.connect(getOrCreateReverb(ac).convolver);
    leadSoftRef.current = { ac, input };
    return leadSoftRef.current;
  };
  const darkRef = useRef(null);
  const getDark = (ac) => {
    if (darkRef.current && darkRef.current.ac === ac) return darkRef.current;
    const input = ac.createGain();
    const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1100; lp.Q.value = 0.5;
    input.connect(lp); lp.connect(masterOut(ac));
    lp.connect(getOrCreateReverb(ac).convolver);
    const toDelay = ac.createGain(); toDelay.gain.value = 1;
    lp.connect(toDelay); toDelay.connect(getOrCreateDelay(ac).delayNode);
    darkRef.current = { ac, input };
    return darkRef.current;
  };
  const getOrCreateAnalyser = useCallback((ac) => {
    if (analyserRef.current && analyserRef.current.ac === ac) return analyserRef.current;
    const node = ac.createAnalyser();
    node.fftSize = 2048;
    node.smoothingTimeConstant = 0.85;
    analyserRef.current = { node, ac };
    return analyserRef.current;
  }, []);
  const [favs,       setFavs]       = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem("chloe2-favs") || "[]")); }
    catch { return new Set(); }
  }); // Set of "fam.id.mi" strings
  const [favsOnly,   setFavsOnly]   = useState(false);
  const [customNames, setCustomNames] = useState(() => {
    try { return JSON.parse(localStorage.getItem("chloe-custom-names") || "{}"); }
    catch { return {}; }
  }); // { [pattern decimal]: "name" }
  const [editingName,  setEditingName]  = useState(null); // pattern decimal currently being named
  const [nameInput,    setNameInput]    = useState("");
  const [demoAllScales, setDemoAllScales] = useState(true);
  const [pinnedScale,   setPinnedScale]   = useState(null); // { id, pattern } — A/B comparison B side
  const [prePinSel,     setPrePinSel]     = useState(null); // { id, pattern } — A/B comparison A side
  const [listSearch,    setListSearch]    = useState("");   // sidebar name search
  // Notes-per-scale range [lo, hi]; [3, 12] = any
  // Bright feel: how much journeys judge moves by the notes the ear is holding.
  // 0 = root only (fixed brightness, as always), 1 = full felt; random = Chloe wanders it.
  const [feltAmt, setFeltAmt] = useState(() => {
    const q = new URLSearchParams(window.location.search).get("bf"), ls = localStorage.getItem("chloe-felt-amt");
    const v = q === "felt" ? 1 : q != null && !isNaN(+q) ? +q : ls != null ? +ls : 0;
    return Math.max(0, Math.min(1, v || 0));
  });
  const [feltRandom, setFeltRandom] = useState(() => (new URLSearchParams(window.location.search).get("bfr") ?? localStorage.getItem("chloe-felt-random")) === "1");
  const feltAmtRef = useRef(feltAmt);
  useEffect(() => { feltAmtRef.current = feltAmt; localStorage.setItem("chloe-felt-amt", String(feltAmt)); }, [feltAmt]);
  useEffect(() => { localStorage.setItem("chloe-felt-random", feltRandom ? "1" : "0"); }, [feltRandom]);
  // Wander: Chloe drifts the amount slowly and smoothly, on two overlapping waves
  // (about 4.1 and 1.7 minutes at 1×, so it never lines up the same way twice).
  // SPEED scales how fast (¼× to 4×); RANGE how far: 100% sweeps root to felt, less
  // drifts around where the slider was when wander was switched on. Phases are
  // accumulated, so changing speed or range mid-wander never jumps.
  const lsNum = (k, d, lo, hi) => { const v = +(new URLSearchParams(window.location.search).get(k[0]) ?? localStorage.getItem(k[1]) ?? d); return isNaN(v) ? d : Math.max(lo, Math.min(hi, v)); };
  const [wanderSpeed, setWanderSpeed] = useState(() => lsNum(["bfs", "chloe-felt-wspeed"], 1, 0.25, 4));
  const [wanderRange, setWanderRange] = useState(() => lsNum(["bfw", "chloe-felt-wrange"], 1, 0.05, 1));
  const wanderRef = useRef({ speed: wanderSpeed, range: wanderRange, center: feltAmt, p1: 0, p2: 0, t: 0 });
  useEffect(() => { wanderRef.current.speed = wanderSpeed; localStorage.setItem("chloe-felt-wspeed", String(wanderSpeed)); }, [wanderSpeed]);
  useEffect(() => { wanderRef.current.range = wanderRange; localStorage.setItem("chloe-felt-wrange", String(wanderRange)); }, [wanderRange]);
  useEffect(() => {
    if (!feltRandom) return;
    const w = wanderRef.current, ph = Math.random() * 2 * Math.PI;
    w.center = feltAmtRef.current; w.p1 = ph; w.p2 = 2 * ph; w.t = Date.now();
    const step = () => {
      const now = Date.now(), dm = (now - w.t) / 60000; w.t = now;
      w.p1 += 2 * Math.PI * dm * w.speed / 4.1; w.p2 += 2 * Math.PI * dm * w.speed / 1.7;
      const c = (1 - w.range) * w.center + w.range * 0.5;
      const v = c + w.range * (0.42 * Math.sin(w.p1) + 0.16 * Math.sin(w.p2));
      setFeltAmt(+Math.max(0, Math.min(1, v)).toFixed(2));
    };
    step();
    const iv = setInterval(step, 1000);
    return () => clearInterval(iv);
  }, [feltRandom]);
  // Mood: chill (−1) … epic (+1), with its own wander (speed, range), like BRIGHT FEEL
  const [mood, setMood] = useState(() => lsNum(["mood", "chloe-mood"], 0, -1, 1));
  const [moodWander, setMoodWander] = useState(() => (new URLSearchParams(window.location.search).get("mw") ?? localStorage.getItem("chloe-mood-wander")) === "1");
  const [moodWSpeed, setMoodWSpeed] = useState(() => lsNum(["mws", "chloe-mood-wspeed"], 1, 0.25, 4));
  const [moodWRange, setMoodWRange] = useState(() => lsNum(["mwr", "chloe-mood-wrange"], 1, 0.05, 1));
  const moodRef = useRef(mood), moodWRef = useRef({ speed: moodWSpeed, range: moodWRange, center: mood, p1: 0, p2: 0, t: 0 });
  useEffect(() => { moodRef.current = mood; MOOD = mood; localStorage.setItem("chloe-mood", String(mood)); }, [mood]);
  useEffect(() => { localStorage.setItem("chloe-mood-wander", moodWander ? "1" : "0"); }, [moodWander]);
  useEffect(() => { moodWRef.current.speed = moodWSpeed; localStorage.setItem("chloe-mood-wspeed", String(moodWSpeed)); }, [moodWSpeed]);
  useEffect(() => { moodWRef.current.range = moodWRange; localStorage.setItem("chloe-mood-wrange", String(moodWRange)); }, [moodWRange]);
  useEffect(() => {
    if (!moodWander) return;
    const w = moodWRef.current, ph = Math.random() * 2 * Math.PI;
    w.center = moodRef.current; w.p1 = ph; w.p2 = 2 * ph; w.t = Date.now();
    const step = () => {
      const now = Date.now(), dm = (now - w.t) / 60000; w.t = now;
      w.p1 += 2 * Math.PI * dm * w.speed / 4.7; w.p2 += 2 * Math.PI * dm * w.speed / 1.9;
      const c = (1 - w.range) * w.center;
      const v = c + w.range * (0.84 * Math.sin(w.p1) + 0.32 * Math.sin(w.p2));
      setMood(+Math.max(-1, Math.min(1, v)).toFixed(2));
    };
    step();
    const iv = setInterval(step, 1000);
    return () => clearInterval(iv);
  }, [moodWander]);
  // World scales share: null = natural (as the list falls, ~1 pick in 10), or 0..1 = that
  // share of Auto's picks comes from the world groups, the three groups taking equal turns
  const [worldShare, setWorldShare] = useState(() => {
    const v = new URLSearchParams(window.location.search).get("ws") ?? localStorage.getItem("chloe-world-share");
    return v == null || v === "" || v === "natural" || isNaN(+v) ? null : Math.max(0, Math.min(1, +v));
  });
  const worldShareRef = useRef(worldShare);
  useEffect(() => { worldShareRef.current = worldShare; localStorage.setItem("chloe-world-share", worldShare == null ? "natural" : String(worldShare)); }, [worldShare]);
  // World scales wander: drifts the share slowly (waves 5.3 / 2.1 min at 1×), speed and range as for BRIGHT FEEL
  const [worldWanderOn, setWorldWanderOn] = useState(() => (new URLSearchParams(window.location.search).get("wsw") ?? localStorage.getItem("chloe-world-wander")) === "1");
  const [worldWSpeed, setWorldWSpeed] = useState(() => lsNum(["wss", "chloe-world-wspeed"], 1, 0.25, 4));
  const [worldWRange, setWorldWRange] = useState(() => lsNum(["wsr", "chloe-world-wrange"], 1, 0.05, 1));
  const worldWRef = useRef({ speed: worldWSpeed, range: worldWRange, center: 0.1, p1: 0, p2: 0, t: 0 });
  useEffect(() => { localStorage.setItem("chloe-world-wander", worldWanderOn ? "1" : "0"); }, [worldWanderOn]);
  useEffect(() => { worldWRef.current.speed = worldWSpeed; localStorage.setItem("chloe-world-wspeed", String(worldWSpeed)); }, [worldWSpeed]);
  useEffect(() => { worldWRef.current.range = worldWRange; localStorage.setItem("chloe-world-wrange", String(worldWRange)); }, [worldWRange]);
  useEffect(() => {
    if (!worldWanderOn) return;
    const w = worldWRef.current, ph = Math.random() * 2 * Math.PI;
    w.center = worldShareRef.current ?? 0.1; w.p1 = ph; w.p2 = 2 * ph; w.t = Date.now();
    const step = () => {
      const now = Date.now(), dm = (now - w.t) / 60000; w.t = now;
      w.p1 += 2 * Math.PI * dm * w.speed / 5.3; w.p2 += 2 * Math.PI * dm * w.speed / 2.1;
      const c = (1 - w.range) * w.center + w.range * 0.5;
      const v = c + w.range * (0.42 * Math.sin(w.p1) + 0.16 * Math.sin(w.p2));
      setWorldShare(+Math.max(0, Math.min(1, v)).toFixed(2));
    };
    step();
    const iv = setInterval(step, 1000);
    return () => clearInterval(iv);
  }, [worldWanderOn]);
  // Orchestra wander: the orchestra comes and goes on its own, in for 1½–4 minutes,
  // out for 1–3, leaning longer in when the mood is epic and shorter when chill.
  // Off, it starts no new chords and the ones sounding ring out; on, the strings swell in.
  const [symWander, setSymWander] = useState(() => (new URLSearchParams(window.location.search).get("syw") ?? localStorage.getItem("chloe-sym-wander")) === "1");
  useEffect(() => { localStorage.setItem("chloe-sym-wander", symWander ? "1" : "0"); }, [symWander]);
  useEffect(() => {
    if (!symWander) return;
    let tm, on = Math.random() < 0.5;
    const flip = () => {
      on = !on;
      setSymphonic(on);
      if (on) getOrchestra(getCtx());
      const m = MOOD, secs = on ? (90 + Math.random() * 150) * (1 + 0.5 * m) : (60 + Math.random() * 120) * (1 - 0.4 * m);
      tm = setTimeout(flip, Math.max(30, secs) * 1000);
    };
    flip();
    return () => clearTimeout(tm);
  }, [symWander]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [noteRange, setNoteRange] = useState(() => {
    const m = (new URLSearchParams(window.location.search).get("nr") ?? localStorage.getItem("chloe-note-range") ?? "").match(/^(\d+)-(\d+)$/);
    const lo = m ? Math.max(NOTES_MIN, Math.min(NOTES_MAX, +m[1])) : NOTES_MIN, hi = m ? Math.max(lo, Math.min(NOTES_MAX, +m[2])) : NOTES_MAX;
    return [lo, hi];
  });
  const noteRangeOn = noteRange[0] !== NOTES_MIN || noteRange[1] !== NOTES_MAX;
  const noteRangeRef = useRef(noteRange);
  useEffect(() => { noteRangeRef.current = noteRange; localStorage.setItem("chloe-note-range", noteRange.join("-")); }, [noteRange]);
  const [susOnly,       setSusOnly]       = useState(false);  // suspended scales only (no 3rd, a 5th, a 2nd or 4th)
  const [showDiatonic,  setShowDiatonic]  = useState(false); // show diatonic neighborhood annotations
  const showDiatonicRef = useRef(false);
  useEffect(() => { showDiatonicRef.current = showDiatonic; }, [showDiatonic]);
  // Settings unticked in the Auto ⚙ panel travel in shared links as al=bpm,rootNote,...
  const [autoLocks, setAutoLocks] = useState(() => {
    const off = (_u.autoOff || "").split(",").filter(k => k in AUTO_LOCKS_DEFAULT);
    const on  = (_u.autoOn  || "").split(",").filter(k => k in AUTO_LOCKS_DEFAULT);
    return { ...AUTO_LOCKS_DEFAULT, ...Object.fromEntries(off.map(k => [k, false])), ...Object.fromEntries(on.map(k => [k, true])) };
  });
  const autoLocksRef = useRef(AUTO_LOCKS_DEFAULT);
  useEffect(() => { autoLocksRef.current = autoLocks; }, [autoLocks]);
  const [showAutoLocks, setShowAutoLocks] = useState(false);
  const customNamesRef = useRef({});
  useEffect(() => { customNamesRef.current = customNames; }, [customNames]);
  // A third scale pool beside named / all: only suspended scales, toured in full
  const [susPool, setSusPool] = useState(() => new URLSearchParams(window.location.search).get("pool") === "sus");
  const susPoolRef = useRef(susPool);
  useEffect(() => { susPoolRef.current = susPool; }, [susPool]);
  const susSeenRef = useRef(new Set());   // heard this lap
  const SCALE_POOLS = [{ l: "named scales", v: false }, { l: "all scales", v: true }, { l: "suspended", v: "sus" }];
  const SUS_POOL_TIP = "Auto travels through every suspended scale (no 3rd, a 5th, a 2nd or 4th) before repeating any";
  const scalePoolOn = v => v === "sus" ? susPool : !susPool && demoAllScales === v;
  const chooseScalePool = v => {
    if (v === "sus") {
      if (!susPool) susSeenRef.current = new Set();
      setSusPool(true);
      if (autoOn && autoLocks.melMode) setMelMode(true);
    }
    else { setSusPool(false); setDemoAllScales(v); }
  };
  const [susTour, setSusTour] = useState(null);  // { heard, total, lap } while touring
  const demoAllScalesRef = useRef(true);
  useEffect(() => { demoAllScalesRef.current = demoAllScales; }, [demoAllScales]);
  const selRowRef = useRef(null);

  // When Auto/Demo changes the scale, expand its group and scroll to it in the sidebar
  useEffect(() => {
    if (!(autoOn || demoOn) || !sel) return;
    const famId = sel.id.slice(0, sel.id.lastIndexOf("."));
    const fam = FAMILIES.find(f => f.id === famId);
    if (fam) setExpanded(p => { const s = new Set(p); s.add(grpKey(fam)); return s; });
    // Small delay so the row has rendered before scrolling
    setTimeout(() => {
      const row = selRowRef.current;
      if (!row) return;
      if (window.parent === window) { row.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
      // In a frame, scrollIntoView would also scroll the host page: scroll only the list itself
      let box = row.parentElement;
      while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
      if (box) box.scrollTo({ top: row.offsetTop - box.offsetTop - box.clientHeight / 2 + row.clientHeight / 2, behavior: "smooth" });
    }, 80);
  }, [sel, autoOn, demoOn]);
  const [theme,      setTheme]      = useState(() => localStorage.getItem("chloe-theme") || "dark");
  const [centerTab,  setCenterTab]  = useState("viz");
  const dragRef = useRef(null); // { startX, startW }

  const K = theme === "dark" ? DARK_K : LIGHT_K;

  // Restore sel from URL once FAMILIES is available
  useEffect(() => {
    if (!_u.selId) return;
    const [famId, miStr] = _u.selId.split(".");
    const fam = FAMILIES.find(f => f.id === famId);
    if (fam) {
      const mi = parseInt(miStr ?? "0");
      if (fam.modes[mi] !== undefined) setSel({ id: _u.selId, pattern: fam.modes[mi] });
    }
  }, [FAMILIES]);

  const ctxRef     = useRef(null);
  const reverbRef  = useRef(null); // { convolver, wetGain }
  const delayRef   = useRef(null); // { delayNode, feedbackGain, wetGain }
  const noteCountRef = useRef(0);  // tracks nodes created; used to recycle AudioContext
  const RECYCLE_THRESHOLD = 500;   // recycle AudioContext after this many notes
  const [recycleGen, setRecycleGen] = useState(0); // incremented to trigger drone/arp restart after context recycle
  const arpRef      = useRef(null);
  const playGridRef  = useRef(null); // { startTime, bpm } set when arp starts; used by beat to sync
  const arpIdxRef   = useRef(0);
  const rhythmIdxRef = useRef(0);
  const melPrevRef  = useRef(0);
  const pendingSelRef = useRef(null);  // pending scale transition
  const pendingSelTimeRef = useRef(0); // when the pending scale was requested
  const stRef      = useRef({ rootIdx, timbre, bpm, sel, melMode, arpDir, arpOct, grouping, blend, tempoGlide, soundBlend, tuning, autoTempo, symphonic, beatStyle, rhythm, chordVoice, instrument, noteVol, reverbAmt, delayAmt, sustainMult, aRef, aRefRaw, keyCents, beatVol, droneWave });
  useEffect(() => { stRef.current = { rootIdx, timbre, bpm, sel, melMode, arpDir, arpOct, grouping, blend, tempoGlide, soundBlend, tuning, autoTempo, symphonic, beatStyle, rhythm, chordVoice, instrument, noteVol, reverbAmt, delayAmt, delayTime, sustainMult, aRef, aRefRaw, keyCents, beatVol, droneWave, droneOn, beatWander, world, worldWander, weatherBrain }; }, [rootIdx, timbre, bpm, sel, melMode, arpDir, arpOct, grouping, blend, tempoGlide, soundBlend, tuning, autoTempo, symphonic, beatStyle, rhythm, chordVoice, instrument, noteVol, reverbAmt, delayAmt, delayTime, sustainMult, aRef, aRefRaw, keyCents, beatVol, droneWave, droneOn, beatWander, world, worldWander, weatherBrain]);
  useEffect(() => { try { localStorage.setItem("chloe-saved-moments", JSON.stringify(savedMoments)); } catch {} }, [savedMoments]);
  useEffect(() => { try { localStorage.setItem("chloe-custom-names", JSON.stringify(customNames)); } catch {} }, [customNames]);

  const getCtx = useCallback(() => {
    if (!ctxRef.current || ctxRef.current.state === "closed") {
      ctxRef.current = new (window.AudioContext || window.webkitAudioContext)();
      recordingRef.current?.rec.attach(ctxRef.current);   // a take runs on across the swap
      video.rec?.attach(ctxRef.current);                   // and so does a video being saved
    }
    if (ctxRef.current.state === "suspended") ctxRef.current.resume();
    return ctxRef.current;
  }, []);

  const getOrCreateReverb = useCallback((ac) => {
    if (reverbRef.current && reverbRef.current.ac === ac) return reverbRef.current;
    const convolver = ac.createConvolver();
    convolver.buffer = makeImpulse(ac, 2.8, 3.0);
    const wetGain = ac.createGain();
    wetGain.gain.value = stRef.current.reverbAmt;
    convolver.connect(wetGain); wetGain.connect(masterOut(ac));
    reverbRef.current = { convolver, wetGain, ac };
    return reverbRef.current;
  }, []);

  // Tam-tam accents: the big gong on the root, low (65-123 Hz), at the big moments
  // (journey peaks, orchestra resolutions, the march's last stab), never closer than
  // 20 s. Into the orchestra's cathedral when it's on, otherwise dry plus the main
  // reverb. tamPrep starts its render early, so the first strike is the real gong.
  const tamLastRef = useRef(0);
  const tamHz = () => stRef.current.aRef * 2 ** ((36 + OFFS[stRef.current.rootIdx] - 69) / 12);
  const tamPrep = () => { tamBuffer(getCtx(), tamHz()); };
  // Cinematic hits (src/cinematic.js): boom, braam, riser, downer, on the key's
  // root and the current scale's 3rd. Their own bus: a dark hall and a limiter.
  const cine = (kind, v = 1) => {
    const ac = getCtx(), st = stRef.current, bus = cineBus(ac, masterOut(ac));
    const hz = (midi) => st.aRef * 2 ** ((midi + OFFS[st.rootIdx] - 69) / 12);
    const low = hz(24) < 30 ? hz(36) : hz(24);           // the sub root, 30-60 Hz
    const cents = st.sel ? S24.centsOf(st.sel.pattern) : [];   // no scale chosen: a bare power chord
    const third = cents.find(c => c >= 250 && c <= 450);  // the scale's own 3rd, if it has one
    const r = hz(36) < 55 ? hz(48) : hz(36);              // braam root, 55-110 Hz
    const chord = [r, r * 1.5, r * 2]; if (third != null) chord.push(r * 2 * 2 ** (third / 1200));
    if (kind === "boom") cineBoom(ac, bus, low, 0.9 * v);
    else if (kind === "braam") cineBraam(ac, bus, chord, 0.75 * v);
    else if (kind === "downer") cineDowner(ac, bus, low * 2, 0.7 * v, 3);
    else if (kind === "riser") {
      const land = cineRiser(ac, bus, low, 0.7 * v, CINE_RISER);
      J_LAND.t = land;
      // The hush: the music drops away for the last half second, back with the hit
      const m = ac.__music;
      if (m && !m.__off) {
        m.gain.cancelScheduledValues(ac.currentTime);
        m.gain.setValueAtTime(1, land - 0.6); m.gain.linearRampToValueAtTime(0.08, land - 0.45);
        m.gain.setValueAtTime(0.08, land - 0.02); m.gain.linearRampToValueAtTime(1, land + 0.05);
      }
    }
  };
  // The hymn: notes scheduled 2.5 s ahead on the audio clock, into the chime's bus
  // (after the music's level, so the rest stays faded). The sampled choir, an octave below the
  // written line; the kithara a plain plucked string (the sitar's string model with
  // no jawari), at pitch. After the last note, 8 s of quiet and it starts again,
  // unless a take is recording (then the journey ends and the take is saved).
  const kitharaBufs = useRef(new Map());
  const kithara = (ac, f) => {
    const key = f.toFixed(2), M = kitharaBufs.current;
    if (M.get(key)?.sampleRate === ac.sampleRate) return M.get(key);
    const data = renderString(ac.sampleRate, f, 3, { amp: 0.5, bright: 0.55, pick: 0.2, jaw: 0, buzz: 0, t60: 2.2, seed: 3 });
    const b = ac.createBuffer(1, data.length, ac.sampleRate); b.getChannelData(0).set(data);
    M.set(key, b); return b;
  };
  const hymnTick = (J) => {
    const ac = getCtx(), st = stRef.current, bus = chimeBus(ac);
    // The sampled choir sings it: wait for its samples (up to 10 s; the chant voice stands in after that)
    const choir = voiceSf(ac, "choir");
    J.hymnWait ??= Date.now();
    if (!J.hymn && !choir.ready && Date.now() - J.hymnWait < 10000) return;
    const H = J.hymn ??= { start: ac.currentTime + 0.6, i: 0 };
    const horizon = ac.currentTime + 2.5;
    while (H.i < HYMN.notes.length) {
      const n = HYMN.notes[H.i], t = H.start + n.at * HYMN_EIGHTH;
      if (t > horizon) break;
      H.i++;
      if (t < ac.currentTime - 0.05) continue;   // a slept tab: skip what's past
      const f = (st.aRefRaw ?? 440) * 2 ** (n.semi / 12), secs = n.len * HYMN_EIGHTH;
      synthNote(ac, f / 2, 0.4, "choir", st.timbre, secs / 1.8, null, null, null, bus, t);   // the choir carries the hymn
      const src = ac.createBufferSource(), g = ac.createGain();
      src.buffer = kithara(ac, f); g.gain.value = 0.2;   // the kithara under them
      src.connect(g); g.connect(bus); src.start(t);
      src.onended = () => { try { g.disconnect(); } catch { /* gone */ } };
    }
    if (H.i >= HYMN.notes.length && !recordingRef.current) {
      const next = H.start + HYMN_SECS + HYMN_GAP;
      if (next - ac.currentTime < 2.5) { H.start = next; H.i = 0; }
    }
  };
  // The whistlers: one line at a time. Spoken first (when "spoken first" is on: a
  // recording of Piper's Turkish voice, from that person's side), half a second, then
  // whistled from the same side; 1.2 s between lines and 6 s before the dialogue starts again.
  // Every start and end goes in a log with the wall-clock time, for lining up with a
  // headband recording (save timing log).
  // Vortex: two voices, each on a circle around its own ear, placed with an HRTF panner (no distance
  // attenuation: only direction). The circle's centre slides from the ear toward the middle of the head and
  // its radius shrinks as the vortices "draw in" (k: 0 = at the ears, 1 = met at the centre).
  const vortexTick = (J, f) => {
    const ac = getCtx(), st = stRef.current, mode = vortexModeRef.current;
    if (!J.vx) {
      const bus = chimeBus(ac), n = 8, real = new Float32Array(n), imag = new Float32Array(n);
      for (let k = 1; k < n; k++) imag[k] = 0.6 ** (k - 1);           // warm: a few soft harmonics
      const wave = ac.createPeriodicWave(real, imag);
      const voices = [-1, 1].map(side => {
        const o = ac.createOscillator(), g = ac.createGain(), p = new PannerNode(ac, { panningModel: "HRTF", distanceModel: "linear", rolloffFactor: 0 });
        o.setPeriodicWave(wave); g.gain.value = 0;
        o.connect(g); g.connect(p); p.connect(bus); o.start();
        return { side, o, g, p };
      });
      J.vx = { voices, t0: ac.currentTime };
    }
    const now = ac.currentTime, el = now - J.vx.t0, at = now + 0.25;
    // tuned to the key: root (left) and fifth (right), an octave below middle
    const root = (st.aRef ?? 440) * 2 ** ((60 + OFFS[st.rootIdx ?? 0] - 69 - 12) / 12);
    // how far the vortices have drawn in
    const drawIn = f < 0.45 ? f / 0.45 : f < 0.75 ? 1 : Math.max(0, (1 - f) / 0.25);
    const k = mode === "breathe" ? 0.5 - 0.5 * Math.cos(2 * Math.PI * el / 60) : drawIn;
    const fadeIn = Math.min(1, el / 4), breath = 0.75 + 0.25 * Math.sin(2 * Math.PI * el / 10);
    for (const v of J.vx.voices) {
      const speed = mode === "drift" && v.side > 0 ? 1 / 8.6 : 1 / 8;              // one turn every 8 s
      const dir = mode === "mirror" ? v.side : 1;                                   // mirror: opposite ways
      const phi = 2 * Math.PI * el * speed * dir;
      const cx = v.side * 1.0 * (1 - k), r = 0.9 * (1 - 0.7 * k);                 // centre slides in, circle narrows
      const x = cx + v.side * r * Math.sin(phi), z = -r * Math.cos(phi);            // front is -z
      v.p.positionX.linearRampToValueAtTime(x, at); v.p.positionY.linearRampToValueAtTime(0, at); v.p.positionZ.linearRampToValueAtTime(z, at);
      v.o.frequency.setTargetAtTime(v.side < 0 ? root : root * 1.5, now, 0.5);
      v.g.gain.linearRampToValueAtTime(0.16 * fadeIn * breath, at);
    }
  };
  const vortexStop = (J) => {
    const vx = J?.vx; if (!vx) return;
    const ac = getCtx(), now = ac.currentTime;
    for (const v of vx.voices) {
      v.g.gain.cancelScheduledValues(now); v.g.gain.setTargetAtTime(0, now, 0.4);
      v.o.stop(now + 2.5);
      v.o.onended = () => { for (const n of [v.o, v.g, v.p]) try { n.disconnect(); } catch { /* gone */ } };
    }
    J.vx = null;
  };
  const whistleTick = (J) => {
    const ac = getCtx(), bus = chimeBus(ac);
    const W = J.wh ??= { i: 0, phase: "next", until: 0 };
    if (W.busy || ac.currentTime < W.until) return;
    const mode = whistleModeRef.current, n = WHISTLE_LINES.length;
    // Quiz: a random line, whistled only; the listener picks which it was, then hears it spoken
    if (mode === "quiz") {
      let li; do li = Math.floor(Math.random() * n); while (n > 1 && li === W.lastQ);
      W.lastQ = li;
      const line = WHISTLE_LINES[li], others = [...Array(n).keys()].filter(k => k !== li).sort(() => Math.random() - 0.5).slice(0, 3);
      const choices = [li, ...others].sort(() => Math.random() - 0.5);
      const t = ac.currentTime + 0.3, end = whistle(ac, bus, line, t, { pan: line.who ? 0.75 : -0.75, scale: line.who ? 1.06 : 1 });
      whistleLogRef.current.push([new Date().toISOString(), "quiz", li + 1, line.who ? "right" : "left", "whistled start", line.tr]);
      W.q = { li, choices, end };
      W.busy = true;   // waits for an answer (whistleAnswer)
      setWhistleCap({ ...line, how: "quiz", choices, picked: null });
      return;
    }
    const line = WHISTLE_LINES[W.i % n], side = line.who ? "right" : "left", pan = line.who ? 0.75 : -0.75;
    const log = (what) => whistleLogRef.current.push([new Date().toISOString(), Math.floor(W.i / n) + 1, (W.i % n) + 1, side, what, line.tr]);
    if (W.phase === "next" && (whistleSpokenRef.current || mode === "shadow")) {
      W.busy = true; W.phase = "speaking";
      loadLine(ac, W.i % n).then(buf => {
        if (journeyRef.current !== J) return;
        const t = ac.currentTime + 0.1, end = speakLine(ac, bus, buf, t, pan);
        setWhistleCap({ ...line, how: "spoken" }); log("spoken start");
        setTimeout(() => { if (journeyRef.current === J) log("spoken end"); }, (end - ac.currentTime) * 1000);
        W.busy = false;
        if (mode === "shadow") {
          // Your turn: as long as the line took, plus a second and a half, to say it back
          const gap = buf.duration * 1.4 + 1.5;
          W.phase = "yourturn"; W.until = end + 0.3; W.turnSecs = gap;
        } else { W.phase = "whistle"; W.until = end + 0.5; }
      }).catch(() => { W.busy = false; W.phase = "whistle"; });   // no recording: just whistle it
      return;
    }
    if (W.phase === "yourturn") {
      setWhistleCap({ ...line, how: "your turn: say it" }); log("your turn");
      W.phase = "whistle"; W.until = ac.currentTime + W.turnSecs;
      return;
    }
    const t = ac.currentTime + 0.1;
    const end = whistle(ac, bus, line, t, { pan, scale: line.who ? 1.06 : 1 });
    setWhistleCap({ ...line, how: "whistled" }); log("whistled start");
    setTimeout(() => { if (journeyRef.current === J) log("whistled end"); }, (end - ac.currentTime) * 1000);
    W.i++; W.phase = "next"; W.until = end + (W.i % n === 0 ? 6 : 1.2);
  };
  // A quiz answer: right or wrong, the line is then spoken so you hear what it was
  const whistleAnswer = (pick) => {
    const J = journeyRef.current, W = J?.wh, q = W?.q;
    if (!q || q.done) return;
    q.done = true;
    const ac = getCtx(), line = WHISTLE_LINES[q.li], ok = pick === q.li;
    setWhistleScore(sc => ({ right: sc.right + (ok ? 1 : 0), asked: sc.asked + 1 }));
    whistleLogRef.current.push([new Date().toISOString(), "quiz", q.li + 1, line.who ? "right" : "left", ok ? "answered right" : `answered wrong (${pick + 1})`, line.tr]);
    setWhistleCap(c => ({ ...c, picked: pick }));
    loadLine(ac, q.li).then(buf => {
      if (journeyRef.current !== J) return;
      const end = speakLine(ac, chimeBus(ac), buf, Math.max(ac.currentTime, q.end) + 0.4, line.who ? 0.75 : -0.75);
      W.until = end + 2.5; W.busy = false;
    }).catch(() => { W.until = ac.currentTime + 2; W.busy = false; });
  };
  const replayWhistle = () => {
    const q = journeyRef.current?.wh?.q;
    if (!q || q.done) return;
    const ac = getCtx(), line = WHISTLE_LINES[q.li];
    q.end = whistle(ac, chimeBus(ac), line, ac.currentTime + 0.1, { pan: line.who ? 0.75 : -0.75, scale: line.who ? 1.06 : 1 });
  };
  const saveWhistleLog = () => {
    const rows = [["time", "round", "line", "side", "event", "turkish"], ...whistleLogRef.current];
    const csv = rows.map(r => r.map(x => /[",\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : x).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `chloe-whistle-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.csv`; a.click();
  };
  // Trailer journey cues. Fixed cues at fractions of the journey (a riser starts
  // early enough to land on its mark), and between them booms and braams at a
  // pace set by the act: sparse in act 1, quicker in act 2, fast in act 3, sparse
  // again once it has arrived and holds. Nothing within 6 s of another hit.
  const trailerTick = (J, f) => {
    const lenS = J.mins * 60, nowS = (Date.now() - J.startMs) / 1000;
    if (!J.tr) J.tr = { done: new Set(), last: -99, next: 8 };
    const T = J.tr, hit = (k, v = 1) => { cine(k, v); T.last = nowS; };
    const cues = [[0, "boom", 0.8], [0.35, "braam", 0.85], [0.52, "downer", 0.8], [0.7, "riser", 1, true], [0.7, "braam", 1],
                  [0.9, "riser", 1, true], [0.9, "braam", 1], [0.965, "downer", 0.9], [1, "boom", 1]];
    let fired = false;
    cues.forEach(([at, k, v, early], i) => {
      const start = early ? at - (CINE_RISER + 0.12) / lenS : at;
      if (T.done.has(i) || f < start) return;
      T.done.add(i); fired = true;
      if ((f - start) * lenS < 15) {   // a cue long missed (a slept tab) is skipped
        hit(k, v);
        // The riser into the peak: the tam-tam blooms with its hit, not before
        if (k === "riser" && J.peakAt === at && !J.peakStruck) { J.peakStruck = true; strikeTam(0.32, J_LAND.t); }
      }
    });
    if (fired) { T.next = nowS + 20; return; }   // room after a cue
    // Keep clear of a riser on its way
    const soon = cues.some(([at, , , early], i) => early && !T.done.has(i) && (at * lenS - nowS) < CINE_RISER + 10);
    if (soon || nowS < T.next || nowS - T.last < 6) return;
    const act = J.arrived ? 1 : f < 0.35 ? 1 : f < 0.7 ? 2 : 3;
    const gap = act === 1 ? [45, 80] : act === 2 ? [20, 34] : [11, 17];
    hit(act === 3 && Math.random() < 0.45 ? "braam" : "boom", act === 1 ? 0.7 : act === 2 ? 0.8 : 0.9);
    T.next = nowS + gap[0] + Math.random() * (gap[1] - gap[0]);
  };
  const strikeTam = (vel = 0.3, when = 0) => {
    if (Date.now() - tamLastRef.current < 20000) return;
    tamLastRef.current = Date.now();
    const ac = getCtx(), st = stRef.current;
    const o = st.symphonic && orchRef.current && orchRef.current.ac === ac ? orchRef.current : null;
    synthNote(ac, tamHz(), vel, "tamtam", st.timbre, 2, o ? null : getOrCreateReverb(ac).convolver, null, null, o ? o.bus : masterOut(ac), when);
  };

  // The sky's events, rung as they happen (Sky live, or Wind with moonlight). All but sunrise
  // and sunset go to the chime's bus, so they still sound with only the chime.
  //   sunrise / sunset: the tam-tam        moonrise / moonset: the tuned gong (set a 4th lower)
  //   the moon at its highest: three chime tubes rolled together
  //   the moon closest to a bright star: a high glass note; covering it: the gong and the glass
  //   a space station rising: the small opera gong (it rises); overhead: two high tubes;
  //   while it's up: one high tube every 15-25 s, on its side of the sky, louder the higher it is
  const skyRing = (kind, x) => {
    const ac = getCtx(), st = stRef.current, bus = chimeBus(ac), t = ac.currentTime + 0.05;
    const hz = (midi) => st.aRef * 2 ** ((midi + OFFS[st.rootIdx] - 69) / 12);
    const rev = getOrCreateReverb(ac).convolver, tubes = chimeTubes(st);
    const note = (m, v, inst, dur = 2) => synthNote(ac, hz(m), v, inst, st.timbre, dur, rev, null, null, bus, t);
    if (kind === "sunrise" || kind === "sunset") { if (sky.only) synthNote(ac, tamHz(), 0.32, "tamtam", st.timbre, 2, rev, null, null, bus, t); else strikeTam(0.32); }   // sky sounds only: on the chime bus, which stays
    else if (kind === "moonrise") note(48, 0.32, "gong", 3);
    else if (kind === "moonset") note(43, 0.32, "gong", 3);
    else if (kind === "moonhigh") [0, 2, 4].forEach((k, i) => chimeStrike(ac, tubes[k], 0.8 * tubeVol(k, tubes.length), (k - 2) * 0.15, t + i * 0.14));
    else if (kind === "star") note(84, 0.3, "glass", 3);
    else if (kind === "cover" || kind === "uncover") { note(60, 0.28, "gong", 3); note(84, 0.3, "glass", 3); }
    else if (kind === "station") note(67, 0.22, "opera", 2);
    else if (kind === "stationhigh") [5, 6].forEach((k, i) => chimeStrike(ac, tubes[k], 0.7, 0.2 * (i ? 1 : -1), t + i * 0.08));
    else if (kind === "satbeep") [1450, 1000, 560].forEach((hz, i) => skyBeep(ac, hz, 0.035, -0.6 + 0.6 * i, t + i * 1.1));   // a pass, sped up
    else if (kind === "plane") { planes.demoAt = Date.now(); skyObjKeep(DEMO_S * 1000 + 2000); }
    else if (kind === "bird") { const x = birds.heard[0]; if (x) skyBird(ac, x); }
    else if (kind === "quake") { const q = { mag: 5.5, str: 0.6, az: 270 }; const r = quakeRingRef.current; r?.("qp", q); setTimeout(() => r?.("qs", q), 2500); setTimeout(() => r?.("qr", q), 5500); }   // sped up: really minutes apart
    else if (kind === "earthbell") quakeRingRef.current?.("earthbell", { mag: 7.5 });
    else if (kind === "groundhour") groundLastHour().then(h => {   // the last hour of ground in 10 s (360×)
      if (!h) return;
      const src = ac.createBufferSource(), hp = ac.createBiquadFilter(), g = ac.createGain();
      src.buffer = groundBuffer(ac, h.samples, h.rate, 360); hp.type = "highpass"; hp.frequency.value = 40; g.gain.value = 0.35;
      src.connect(hp); hp.connect(g); g.connect(chimeBus(ac)); src.start(ac.currentTime + 0.05);
      src.onended = () => { for (const n of [src, hp, g]) { try { n.disconnect(); } catch {} } };
    });
    else if (kind === "spheres") { skyObjKeep(22000); const E = skyObjRef.current; E.spheresDemo = Date.now() + 18000; E.spheresNext = 0; }
    else if (kind === "stationping") chimeStrike(ac, tubes.at(-1), 0.25 + 0.5 * Math.min(1, x.el / 90), 0.8 * Math.sin(x.az * Math.PI / 180), t);
  };
  skyRingRef.current = skyRing;
  skylog.onDuck = (on) => { const ac = ctxRef.current, d = ac?.__duck?.duck; if (d) d.gain.setTargetAtTime(on ? 0.4 : 1, ac.currentTime, 0.15); };
  // "What's up now?": the sky as it stands, in words, said aloud
  const whatsUp = () => {
    const f = skyNowFacts();
    if (!f) return "Set your place first.";
    const out = [];
    out.push(f.moonAlt > 0 ? `The moon is ${Math.round(f.moonAlt)} degrees up, ${Math.round(f.lit * 100)} percent lit.` : `The moon is down, ${Math.round(f.lit * 100)} percent lit.`);
    if (f.sunAlt > 0) out.push(`The sun is ${Math.round(f.sunAlt)} degrees up.`);
    const ps = f.sunAlt < -6 ? f.planets.map(([n]) => n) : [];
    if (ps.length) out.push(`${ps.length > 1 ? ps.slice(0, -1).join(", ") + " and " + ps.at(-1) + " are" : ps[0] + " is"} up.`);
    for (const u of stationsUp()) out.push(`${u.say.charAt(0).toUpperCase() + u.say.slice(1)} is ${Math.round(u.el)} degrees up, ${compass8(u.az)}${u.visible ? ", where you could see it" : ""}.`);
    const pl = planes.on ? planesHeard(Date.now(), 3, true).filter(h => !h.demo) : [];
    if (pl.length) out.push(`${pl.length === 1 ? "One plane" : pl.length + " planes"} near. Nearest: ${planeType(pl[0].type)}, ${flightSay(pl[0].flight)}, ${whereSay(pl[0].km, pl[0].az)}.`);
    const b = birds.on ? birds.heard[0] : null;
    if (b && Date.now() - b.at < 30 * 60000) out.push(`Latest bird: ${b.name}, ${minutesSay(Math.max(1, Math.round((Date.now() - b.at) / 60000)))} ago.`);
    const q = quakes.on ? quakes.events.find(e => e.at > Date.now() && e.kind !== "earthbell") : null;
    if (q) out.push(`A magnitude ${q.q.mag.toFixed(1)} earthquake, ${q.q.place}: its waves reach you in ${minutesSay(Math.max(1, Math.round((q.at - Date.now()) / 60000)))}.`);
    return out.join(" ");
  };
  // A quake's arrivals (quakes.js), from where it is (as if facing north)
  const quakeRing = (kind, q) => {
    const ac = getCtx(), st = stRef.current, t = ac.currentTime + 0.05, pan = 0.8 * Math.sin((q?.az ?? 0) * Math.PI / 180), v = q?.str ?? 0.6;
    if (kind === "qp") quakeKnock(ac, v * (q?.shadow ? 0.35 : 1), pan, t);
    else if (kind === "qs") quakeThud(ac, v, pan, t);
    else if (kind === "qr") quakeRumble(ac, v, pan, t, 4 + 2.5 * Math.max(0, (q?.mag ?? 5) - 3));
    else if (kind === "earthbell") earthBell(ac, st.aRef * 2 ** ((48 + OFFS[st.rootIdx] - 69) / 12), Math.min(1, 0.4 + 0.2 * ((q?.mag ?? 7) - 6.5)), t);
  };
  quakeRingRef.current = quakeRing;
  // Keep the sky-objects engine running for ms more (its own 250 ms clock; it stops itself after)
  const skyObjKeep = (ms = 3000, live = false) => {
    const ac = getCtx();
    let E = skyObjRef.current;
    if (E && E.ac !== ac) { E.stop(); E = null; }
    if (!E) {
      E = { ac, jets: new Map(), echo: null, keep: 0, liveUntil: 0, nextBeep: {}, id: null, spheres: null, spheresFresh: true, spheresDemo: 0,
        rootHz: () => { const st = stRef.current; return st.aRef * 2 ** ((48 + OFFS[st.rootIdx] - 69) / 12); } };   // Saturn's average speed = the key's C3-octave root
      E.stop = () => {
        clearInterval(E.id);
        for (const j of E.jets.values()) j.stop(1);
        E.jets.clear();
        if (E.spheres) { E.spheres.forEach(v => v.stop(1.5)); E.spheres = null; }
        if (E.ground) { E.ground.stop(); E.ground = null; }
        if (E.echo) { const ec = E.echo; ec.g.gain.setTargetAtTime(0, ac.currentTime, 0.3); setTimeout(() => ec.stop(), 1500); }
        E.echo = null;
        if (skyObjRef.current === E) skyObjRef.current = null;
      };
      E.id = setInterval(() => skyObjTick(E), 250);
      skyObjRef.current = E;
      window.__chloeSkyObj = E;   // console / tests
    }
    E.keep = Math.max(E.keep, Date.now() + ms);
    if (live) E.liveUntil = Date.now() + ms;
  };
  skyObjKeepRef.current = skyObjKeep;
  // Each tick of a live sky: refresh the events hourly, ring the ones that just happened
  skyTickRef.current = (J) => {
    refreshSkyEvents().then(ch => { if (ch) setSkyTick(t => t + 1); });
    const now = Date.now(), last = J.skyEvMs ?? now;
    J.skyEvMs = now;
    skyObjKeep(1600, true);
    // Quakes: the feed every minute, each arrival rung as it reaches you
    if (quakes.on) {
      refreshQuakes().then(ch => { if (ch) setSkyTick(t => t + 1); });
      const lastQ = J.quakeMs ?? now;
      J.quakeMs = now;
      for (const e of quakes.events) if (e.at > lastQ && e.at <= now) {
        quakeRing(e.kind, e.q);
        const what = { qp: e.q.shadow ? "faint first waves (core shadow)" : "first waves (P)", qs: "S waves", qr: "surface waves", earthbell: "the Earth rings" }[e.kind];
        quakes.rang.unshift({ at: e.at, label: `M${e.q.mag.toFixed(1)} ${e.q.place}: ${what}` }); quakes.rang.length = Math.min(quakes.rang.length, 6);
        logEvent({ kind: "quake", km: e.q.km, link: `https://earthquake.usgs.gov/earthquakes/eventpage/${e.q.id}`,
          label: `M${e.q.mag.toFixed(1)} ${e.q.place} · ${Math.round(e.q.km).toLocaleString()} km · ${what} · ${Math.round((e.at - e.q.t) / 60000)} min after it struck`,
          say: e.kind === "earthbell" ? `The Earth is ringing, from the magnitude ${e.q.mag.toFixed(1)} earthquake, ${e.q.place}` : `Magnitude ${e.q.mag.toFixed(1)} earthquake, ${e.q.place}, ${Math.round(e.q.km).toLocaleString()} kilometres away: ${what.replace(" (P)", "").replace("(core shadow)", "")} arriving` });
        setSkyTick(t => t + 1);
      }
    }
    if (planes.on || stationsUp(now).length || skylog.say) setSkyTick(t => t + 1);   // the planes / stations line on the page
    // Satellites go in the log when first up (a pass already underway when the page opened, or a low
    // one, counts too: whatever beeps gets logged). Another entry only after 10 minutes out of sight.
    J.satSeen ??= {};
    for (const u of stationsUp(now)) {
      if (now - (J.satSeen[u.name] ?? 0) > 600000) logEvent({ kind: "satellite", km: u.km, az: u.az, link: `https://www.n2yo.com/satellite/?s=${u.id}`,
        label: `${u.name} · ${Math.round(u.el)}° up ${NSEW(u.az)} · ${Math.round(u.km).toLocaleString()} km away${u.visible ? " · visible now (sunlit, sky dark)" : ""}`,
        say: `${u.say.charAt(0).toUpperCase() + u.say.slice(1)}, ${Math.round(u.el)} degrees up, ${compass8(u.az)}${u.visible ? ". You could see it now" : ""}` });
      J.satSeen[u.name] = now;
    }
    for (const e of sky.events) if (e.at > last && e.at <= now) {
      if (e.kind === "stationhigh") logEvent({ kind: "satellite", label: `${e.pass.name} at its highest, ${Math.round(e.pass.maxEl)}° up`, say: `${e.pass.name} is at its highest, ${Math.round(e.pass.maxEl)} degrees up` });
      else if (e.kind !== "station") logEvent({ kind: "sky", label: e.label, say: e.label.charAt(0).toUpperCase() + e.label.slice(1) });   // a station's rise is logged when it's first up (below)
      if (!sky.sounds) continue;
      skyRing(e.kind, e.pass);
      sky.rang.unshift({ at: e.at, label: e.label }); sky.rang.length = Math.min(sky.rang.length, 6);
      setSkyTick(t => t + 1);
    }
    announceStep();
    if (!sky.sounds) return;
    if (!sky.beeps && now >= (J.satNext ?? 0)) {
      J.satNext = now + 15000 + 10000 * Math.random();
      for (const u of stationsUp(now)) skyRing("stationping", u);
    }
  };

  // Orchestra: free MusyngKite samples (gleitz/midi-js-soundfonts, ~3 MB each),
  // loaded once on first use. Its bus feeds the master limiter and the reverb.
  const getOrchestra = useCallback((ac) => {
    if (orchRef.current && orchRef.current.ac === ac) return orchRef.current;
    // Dry signal low, most of the sound from its own cathedral reverb
    const bus = ac.createGain(); bus.gain.value = 0.65;  // up from 0.5: the swell averages below 1
    const dry = ac.createGain(); dry.gain.value = 0.3;
    const hall = ac.createConvolver(); hall.buffer = makeHall(ac);
    const wet = ac.createGain(); wet.gain.value = 1.4 * stRef.current.reverbAmt;
    bus.connect(dry); dry.connect(masterOut(ac));
    bus.connect(hall); hall.connect(wet); wet.connect(masterOut(ac));
    // Strings get their own gain so each chord can swell in and out
    const swell = ac.createGain(); swell.gain.value = 0.5; swell.connect(bus);
    const strings = Soundfont(ac, { instrument: "string_ensemble_1", destination: swell });
    // Bass has loop points (goldst.dev), so it sustains; the strings have none
    const bass = Soundfont(ac, { instrument: "contrabass", destination: bus, loadLoopData: true });
    // Low strings ostinato + orchestra drums
    const cello = Soundfont(ac, { instrument: "cello", destination: bus });
    const drums = ac.createGain(); drums.gain.value = 0.8; drums.connect(bus);
    const timpani = Soundfont(ac, { instrument: "timpani", destination: drums });
    const taiko = Soundfont(ac, { instrument: "taiko_drum", destination: drums });
    // Fast licks woven through: violin and flute runs and turns
    const violin = Soundfont(ac, { instrument: "violin", destination: bus });
    const flute = Soundfont(ac, { instrument: "flute", destination: bus });
    setOrchLoading(true);
    tamPrep();
    Promise.all([strings.ready, bass.ready, cello.ready, timpani.ready, taiko.ready, violin.ready, flute.ready]).finally(() => {
      setOrchLoading(false);
      // March section (brass, tuba, orchestra hit) loads afterwards in the background
      const o = orchRef.current;
      if (!o || o.ac !== ac || o.brass) return;
      const brass = Soundfont(ac, { instrument: "brass_section", destination: bus });
      const tuba = Soundfont(ac, { instrument: "tuba", destination: bus });
      const hit = Soundfont(ac, { instrument: "orchestra_hit", destination: drums });
      // Choir: sings with the strings toward the epic end of MOOD
      const choirG = ac.createGain(); choirG.gain.value = 0.35;   // level with the strings at full epic choirG.connect(bus);
      const choir = Soundfont(ac, { instrument: "choir_aahs", destination: choirG, loadLoopData: true });
      Promise.all([brass.ready, tuba.ready, hit.ready]).then(() => {
        Object.assign(o, { brass, tuba, hit });
        o.all.push(brass, tuba, hit);
      });
      choir.ready.then(() => { o.choir = choir; o.all.push(choir); }).catch(() => {});
    });
    // Lead bus: with the orchestra on, Chloe's own line is softened (low-pass,
    // a little quieter) and sent into the same cathedral so it sits in the room
    const lead = ac.createGain(); lead.gain.value = 0.8;
    const leadLp = ac.createBiquadFilter(); leadLp.type = "lowpass"; leadLp.frequency.value = 1600; leadLp.Q.value = 0.5;
    const leadSend = ac.createGain(); leadSend.gain.value = 0.5;
    lead.connect(leadLp); leadLp.connect(masterOut(ac)); leadLp.connect(leadSend); leadSend.connect(hall);
    orchRef.current = { ac, bus, wet, swell, lead, strings, bass, cello, timpani, taiko, violin, flute, all: [strings, bass, cello, timpani, taiko, violin, flute] };
    return orchRef.current;
  }, [getOrCreateReverb]);

  // Drum kit: LinnDrum samples → compressor (punch) → limiter, snare also into
  // the orchestra's cathedral when it exists, otherwise the main reverb
  const getKit = useCallback((ac) => {
    if (kitRef.current && kitRef.current.ac === ac) return kitRef.current;
    const inGain = ac.createGain(); inGain.gain.value = 0.9;
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -20; comp.ratio.value = 4; comp.knee.value = 6;
    comp.attack.value = 0.006; comp.release.value = 0.12;
    const vol = ac.createGain(); vol.gain.value = stRef.current.beatVol ?? 1;
    // fade / fadeRoom: the beat's fade in and out (Smooth), dry and reverb send together
    const fade = ac.createGain(), fadeRoom = ac.createGain();
    // Distance (setBeatDistance): darker (low-pass), less dry, more of it in the
    // reverb and a little in the delay, so the drums sit far back in the room
    const tone = ac.createBiquadFilter(); tone.type = "lowpass"; tone.Q.value = 0.5; tone.frequency.value = 18000;
    const dry = ac.createGain(), farSend = ac.createGain(), farDelay = ac.createGain();
    dry.gain.value = 1; farSend.gain.value = 0; farDelay.gain.value = 0;
    inGain.connect(comp); comp.connect(vol); vol.connect(tone);
    tone.connect(dry); dry.connect(fade); fade.connect(masterOut(ac));
    tone.connect(farSend); farSend.connect(fadeRoom);
    fade.connect(farDelay); farDelay.connect(getOrCreateDelay(ac).delayNode);
    const roomSend = ac.createGain(); roomSend.gain.value = 0.35;
    roomSend.connect(fadeRoom); fadeRoom.connect(getOrCreateReverb(ac).convolver);
    const kit = DrumMachine(ac, { instrument: "LM-2", destination: inGain });
    const snareKit = DrumMachine(ac, { instrument: "LM-2", destination: roomSend });
    kitRef.current = { ac, kit, snareKit, vol, roomSend, fade, fadeRoom, tone, dry, farSend, farDelay, dist: 0 };
    return kitRef.current;
  // getOrCreateDelay is defined below and stable ([] deps); listing it here would hit it before it exists
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getOrCreateReverb]);
  // 0 = up close (as recorded) .. 1 = far away: low-pass 18 kHz → 1.8 kHz,
  // dry 1 → 0.3, reverb send 0 → 1.2, delay send 0 → 0.35. Eases over ~3 s.
  const setBeatDistance = (k, d) => {
    if (Math.abs(k.dist - d) < 0.01) return;
    k.dist = d;
    const now = k.ac.currentTime, to = (p, v) => { p.cancelScheduledValues(now); p.setTargetAtTime(v, now, 1); };
    to(k.tone.frequency, 18000 * Math.pow(0.1, d));
    to(k.dry.gain, 1 - 0.7 * d);
    to(k.farSend.gain, 1.2 * d);
    to(k.farDelay.gain, 0.35 * d);
  };
  useEffect(() => { if (kitRef.current) kitRef.current.vol.gain.value = beatVol; }, [beatVol]);
  useEffect(() => { if (beatStyle !== "off" && ctxRef.current) getKit(ctxRef.current); }, [beatStyle, getKit]);

  // Start the download as soon as Symphonic is switched on
  // and let the strings fade out at once when it's switched off
  useEffect(() => {
    if (symphonic && ctxRef.current) getOrchestra(ctxRef.current);
    if (!symphonic && orchRef.current) orchRef.current.all.forEach(i => i.stop());
  }, [symphonic, getOrchestra]);

  // Keep reverb wet gain in sync with reverbAmt slider
  useEffect(() => {
    if (reverbRef.current) glideParam(reverbRef.current.wetGain.gain, reverbAmt);
    if (orchRef.current) orchRef.current.wet.gain.value = 1.4 * reverbAmt;
  }, [reverbAmt]);

  const getOrCreateDelay = useCallback((ac) => {
    if (delayRef.current && delayRef.current.ac === ac) return delayRef.current;
    const delayNode = ac.createDelay(2.0);
    delayNode.delayTime.value = stRef.current.delayTime ?? 0.375;
    const feedbackGain = ac.createGain();
    feedbackGain.gain.value = journeyRef.current?.vals?.fb ?? 0.4;
    const wetGain = ac.createGain();
    wetGain.gain.value = stRef.current.delayAmt;
    delayNode.connect(feedbackGain);
    feedbackGain.connect(delayNode);
    delayNode.connect(wetGain);
    wetGain.connect(masterOut(ac));
    delayRef.current = { delayNode, feedbackGain, wetGain, ac };
    return delayRef.current;
  }, []);

  // Periodic AudioContext recycler — Firefox retains AudioNodes in the context graph even after
  // disconnect() until the context is closed. Recycle every 2 minutes to prevent accumulation.
  useEffect(() => {
    const id = setInterval(() => {
      // Not during a journey's ending fade: the fresh context would start at full level
      if (!ctxRef.current || endTimersRef.current.length) return;
      const old = ctxRef.current;
      ctxRef.current = null;
      reverbRef.current = null;
      delayRef.current = null;
      analyserRef.current = null;
      noteCountRef.current = 0;
      // Let the old context ring out (reverb, delay, held bass notes) before closing it
      setTimeout(() => { try { old.close(); } catch {} }, 15000);
      swapAtRef.current = Date.now();
      setRecycleGen(g => g + 1); // triggers drone to restart on fresh context
    }, 120000); // every 2 minutes
    return () => clearInterval(id);
  }, []);

  // Keep delay wet gain in sync with delayAmt slider
  useEffect(() => {
    if (delayRef.current) glideParam(delayRef.current.wetGain.gain, delayAmt);
  }, [delayAmt]);

  // Keep delay time in sync with delayTime slider
  useEffect(() => {
    if (delayRef.current) delayRef.current.delayNode.delayTime.value = delayTime;
  }, [delayTime]);

  const noteFreq = (semi, ri) => aRef * 2 ** ((60 + OFFS[ri] - 69) / 12) * tunedRatio(semi, tuning);

  /* ── Drone ── */
  // The Wait morphs its own drone (below), unless Drone Type is unticked in Auto's ⚙
  const waitDroneOn = droneOn && autoOn && JOURNEYS[journey]?.wait && autoLocks.droneWave;
  useEffect(() => {
    if (!droneOn || waitDroneOn) return;
    const ac = getCtx();
    const rev = getOrCreateReverb(ac);
    const del = getOrCreateDelay(ac);
    const an = getOrCreateAnalyser(ac);
    const f = ac.createBiquadFilter();
    f.type = "lowpass"; f.frequency.value = droneToneHz(droneTone, droneWave);
    droneFilterRef.current = f;
    const dFreq = aRef * 2 ** ((60 + OFFS[rootIdx] + droneOct - 69) / 12);
    const voice = synthDrone(ac, dFreq, droneWave, {
      scale: () => toSemis(stRef.current.sel?.pattern || 0),
      bpm: () => stRef.current.bpm,
      stepHook: beatStepHookRef,
    });
    droneVoiceRef.current = voice;
    droneFreqRef.current = dFreq;
    const volGain = ac.createGain();
    // Smooth (under Auto/Claude): the drone fades in and out over up to 6 s.
    // Across a context swap the old and new drones crossfade over 3 s.
    const swapped = Date.now() - swapAtRef.current < 2000, SWAP_FADE = 3;
    const smoothFade = () => autoOnRef.current || demoOnRef.current ? 6 * smoothRef.current : 0;
    volGain.gain.setValueAtTime(0, ac.currentTime);
    volGain.gain.linearRampToValueAtTime(droneVol, ac.currentTime + (swapped ? SWAP_FADE : 0.08 + smoothFade()));
    droneGainRef.current = volGain;
    voice.node.connect(f); f.connect(volGain);
    if (voice.bright) voice.bright.connect(volGain);   // whistle / mouth: past the tone filter
    volGain.connect(masterOut(ac)); volGain.connect(rev.convolver); volGain.connect(del.delayNode); volGain.connect(an.node);
    return () => {
      const now = ac.currentTime, out = ctxRef.current === ac ? 0.08 + smoothFade() : SWAP_FADE;
      volGain.gain.cancelScheduledValues(now);
      volGain.gain.setValueAtTime(volGain.gain.value, now);
      volGain.gain.linearRampToValueAtTime(0, now + out);
      droneGainRef.current = null; droneFilterRef.current = null;
      droneVoiceRef.current = null; droneFreqRef.current = 0;
      setTimeout(() => {
        try { voice.stop(); } catch {}
        try { f.disconnect(); } catch {}
        try { volGain.disconnect(); } catch {}
      }, out * 1000 + 20);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [droneOn, waitDroneOn, droneWave, aRefRaw, recycleGen, getCtx, getOrCreateReverb, getOrCreateDelay, getOrCreateAnalyser]);

  // The Wait's drone: layers whose levels come from the journey's clock (waitDroneMix),
  // not from long fades, so the morph carries straight on across a context swap.
  // A layer only exists while it's sounding. A change of root rebuilds it with a crossfade.
  const droneToneRef = useRef(droneTone);
  useEffect(() => { droneToneRef.current = droneTone; }, [droneTone]);
  useEffect(() => {
    if (!waitDroneOn) return;
    const ac = getCtx();
    const rev = getOrCreateReverb(ac), del = getOrCreateDelay(ac), an = getOrCreateAnalyser(ac);
    const root = aRef * 2 ** ((60 + OFFS[rootIdx] + droneOct - 69) / 12);
    let low = root; while (low > 110) low /= 2;   // the held root stays low whatever the drone octave
    const f = ac.createBiquadFilter(); f.type = "lowpass";
    const toneHz = t => 200 * Math.pow(40, droneToneRef.current) * t;
    const vol = ac.createGain();
    const swapped = Date.now() - swapAtRef.current < 2000, SWAP_FADE = 3;
    const fade = () => autoOnRef.current || demoOnRef.current ? 6 * smoothRef.current : 0;
    vol.gain.setValueAtTime(0, ac.currentTime);
    vol.gain.linearRampToValueAtTime(droneVol, ac.currentTime + (swapped ? SWAP_FADE : 0.08 + fade()));
    droneGainRef.current = vol;
    f.connect(vol); vol.connect(masterOut(ac)); vol.connect(rev.convolver); vol.connect(del.delayNode); vol.connect(an.node);
    const opts = { scale: () => toSemis(stRef.current.sel?.pattern || 0), bpm: () => stRef.current.bpm, stepHook: beatStepHookRef };
    const LAYER = { didge: () => [root, "didge", 1], pad: () => [root, "pad", 1], strings: () => [root, "strings", 1], sub: () => [low, "sine", 0.7],
      third: () => [waitThirdFreq(root, journeyRef.current?.third ?? 4), "strings", 0.6] };
    const layers = {};
    const mixNow = () => {
      const J = journeyRef.current;
      if (!J?.drop) return waitDroneMix(0);
      return waitDroneMix(Math.min(1, (Date.now() - J.startMs) / ((J.mins ?? 15) * 60000)), J.drop);
    };
    const tick = (first) => {
      const m = mixNow(), now = ac.currentTime;
      f.frequency.setTargetAtTime(toneHz(m.tone), now, first ? 0.01 : m.tc);
      for (const k of Object.keys(LAYER)) {
        const lv = m[k], L = layers[k];
        if (lv > 0 && !L) {
          const [fr, type, gain] = LAYER[k]();
          const voice = synthDrone(ac, fr, type, opts), g = ac.createGain(), gb = ac.createGain();
          g.gain.value = gb.gain.value = first ? lv * gain : 0;
          voice.node.connect(g); g.connect(f);
          if (voice.bright) { voice.bright.connect(gb); gb.connect(vol); }   // past the tone filter, as usual
          layers[k] = { voice, g, gb, gain };
        }
        const on = layers[k];
        if (!on) continue;
        on.g.gain.setTargetAtTime(lv * on.gain, now, m.tc); on.gb.gain.setTargetAtTime(lv * on.gain, now, m.tc);
        if (lv === 0 && on.g.gain.value < 0.002) {
          try { on.voice.stop(); } catch {}
          try { on.g.disconnect(); on.gb.disconnect(); } catch {}
          delete layers[k];
        }
      }
    };
    tick(true);
    const id = setInterval(() => tick(false), 1000);
    return () => {
      clearInterval(id);
      const now = ac.currentTime, out = ctxRef.current === ac ? 0.08 + fade() : SWAP_FADE;
      vol.gain.cancelScheduledValues(now);
      vol.gain.setValueAtTime(vol.gain.value, now);
      vol.gain.linearRampToValueAtTime(0, now + out);
      if (droneGainRef.current === vol) droneGainRef.current = null;
      setTimeout(() => {
        for (const L of Object.values(layers)) { try { L.voice.stop(); } catch {} try { L.g.disconnect(); L.gb.disconnect(); } catch {} }
        try { f.disconnect(); vol.disconnect(); } catch {}
      }, out * 1000 + 20);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitDroneOn, rootIdx, droneOct, aRef, recycleGen, getCtx, getOrCreateReverb, getOrCreateDelay, getOrCreateAnalyser]);

  // The Wait's jet: high and distant, overhead at the drop, with a much fainter one
  // in the pulse that plants the idea (waitJetNow). Noise for the
  // roar, a thin detuned turbine whine that bends down onto the root, panned across
  // the sky. Follows the journey's clock, so a context swap just rebuilds it in place.
  const waitJetOn = autoOn && JOURNEYS[journey]?.wait && autoLocks.jet;
  useEffect(() => {
    if (!waitJetOn) return;
    const ac = getCtx();
    const rev = getOrCreateReverb(ac);
    const base = jetWhineBase(aRef * 2 ** ((60 + OFFS[rootIdx] - 69) / 12));
    const dir = (journeyRef.current?.seed ?? 1) % 2 ? 1 : -1;   // which way it crosses
    let jet = null;
    const build = () => {
      const out = ac.createGain(); out.gain.value = 0;
      const pan = ac.createStereoPanner();
      const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 0.3;
      // Roar: brown noise, looped
      const buf = ac.createBuffer(1, ac.sampleRate * 6, ac.sampleRate), d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < d.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
      const noise = ac.createBufferSource(); noise.buffer = buf; noise.loop = true;
      const roar = ac.createGain(); roar.gain.value = 1;
      // The air: a slow, uneven flutter on the level
      const fl1 = ac.createOscillator(), fl2 = ac.createOscillator(), flG1 = ac.createGain(), flG2 = ac.createGain();
      fl1.frequency.value = 0.13; fl2.frequency.value = 0.31; flG1.gain.value = 0.18; flG2.gain.value = 0.09;
      fl1.connect(flG1); fl2.connect(flG2); flG1.connect(roar.gain); flG2.connect(roar.gain);
      // Whine: two detuned triangles and a partial a fifth up, very quiet
      const whine = ac.createGain(); whine.gain.value = 0.08;
      const bp = ac.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 1; bp.frequency.value = base * 1.3;
      const oscs = [[1, -5], [1, 6], [1.5, 0]].map(([m, det]) => {
        const o = ac.createOscillator(); o.type = "triangle"; o.detune.value = det; o.connect(bp);
        return { o, m };
      });
      noise.connect(roar); roar.connect(lp); bp.connect(whine); whine.connect(lp); lp.connect(pan); pan.connect(out);
      const send = ac.createGain(); send.gain.value = 0.5;
      out.connect(masterOut(ac)); out.connect(send); send.connect(rev.convolver);
      noise.start(); fl1.start(); fl2.start(); oscs.forEach(x => x.o.start());
      return { out, pan, lp, bp, oscs, stop: () => {
        for (const n of [noise, fl1, fl2, ...oscs.map(x => x.o)]) { try { n.stop(); } catch {} }
        for (const n of [out, pan, lp, bp, whine, roar, noise, fl1, fl2, flG1, flG2, send]) { try { n.disconnect(); } catch {} }
      } };
    };
    const JET_LEVEL = 0.14;   // under the drone even when overhead: big in space, not loud
    const tick = () => {
      const J = journeyRef.current, now = ac.currentTime;
      const v = J?.drop ? waitJetNow((Date.now() - J.startMs) / 1000, (J.mins ?? 15) * 60, J.drop, J.faint) : null;
      if (!v) { if (jet) { jet.stop(); jet = null; } return; }
      const fresh = !jet;
      if (fresh) jet = build();
      const tc = fresh ? 0.01 : 0.15;
      jet.lp.frequency.setTargetAtTime(v.lp, now, tc);
      jet.pan.pan.setTargetAtTime(dir * v.side * v.pan, now, tc);
      jet.bp.frequency.setTargetAtTime(base * v.bend * 1.3, now, tc);
      jet.oscs.forEach(x => x.o.frequency.setTargetAtTime(base * v.bend * x.m, now, tc));
      // Coming in on a swap: crossfade with the old context's jet instead of cutting in
      jet.out.gain.setTargetAtTime(v.level * JET_LEVEL, now, fresh ? 1 : 0.15);
    };
    tick();
    const id = setInterval(tick, 200);
    return () => {
      clearInterval(id);
      if (!jet) return;
      const j = jet, now = ac.currentTime, fade = ctxRef.current === ac ? 0.5 : 3;
      j.out.gain.cancelScheduledValues(now);
      j.out.gain.setValueAtTime(j.out.gain.value, now);
      j.out.gain.linearRampToValueAtTime(0, now + fade);
      setTimeout(() => j.stop(), fade * 1000 + 20);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitJetOn, rootIdx, aRef, recycleGen, getCtx, getOrCreateReverb]);

  // Glide drone frequency smoothly when root or octave changes
  useEffect(() => {
    const voice = droneVoiceRef.current;
    if (!voice || !voice.oscs.length) return;
    const ac = voice.oscs[0].context;
    const newFreq = aRef * 2 ** ((60 + OFFS[rootIdx] + droneOct - 69) / 12);
    const oldFreq = droneFreqRef.current;
    if (oldFreq <= 0 || newFreq === oldFreq) return;
    const ratio = newFreq / oldFreq;
    const now = ac.currentTime;
    const glideTime = 0.3 + 2.7 * smoothRef.current; // 300 ms, up to 3 s with Smooth
    if (voice.setFreq) voice.setFreq(ratio, glideTime);
    else for (const osc of voice.oscs) {
      const curFreq = osc.frequency.value;
      osc.frequency.cancelScheduledValues(now);
      osc.frequency.setValueAtTime(curFreq, now);
      osc.frequency.exponentialRampToValueAtTime(curFreq * ratio, now + glideTime);
    }
    droneFreqRef.current = newFreq;
  }, [rootIdx, droneOct, aRef]);

  // Tanpura on a raga: the first string goes to Ma when the raga has no Pa
  // (Malkauns, Bageshri), back to Pa otherwise
  const selPat = sel?.pattern;
  useEffect(() => {
    const r = ragaOf(selPat), voice = droneVoiceRef.current;
    voice?.setFirst?.(r?.drone === "m" ? 4 / 3 : 1.498, 1.5);
  }, [selPat, droneWave, droneOn, aRefRaw, recycleGen]);

  // The duduk's voices load on first use: start as soon as it could be needed
  useEffect(() => { if (world === "desert" || instrument === "duduk") dudukWorklet(getCtx()); }, [world, instrument, getCtx]);

  // The synth sitar follows the scale and key: Sa, the raga (for its note
  // shapes) and the taraf's tuning. While it could be playing, the scale's
  // strings are rendered ahead in the background, one every 40 ms, so the
  // first notes don't wait for them.
  useEffect(() => {
    const saHz = aRef * 2 ** ((60 + OFFS[rootIdx] - 69) / 12), cents = selPat != null ? S24.centsOf(selPat) : [];
    SITAR = { saHz, cents, raga: ragaOf(selPat) || null, taraf: tarafTuning(saHz / 2, cents) };
    if (!(world === "india" || instrument === "sitar") || !cents.length) return;
    const ac = getCtx(), todo = [...SITAR.taraf.map(f => [f, "t"]), ...[0, 1].flatMap(o => cents.map(c => [saHz * 2 ** (o + c / 1200), "m"]))];
    let id = 0;
    const next = () => { const job = todo.shift(); if (!job) return; sitarBuf(ac, job[0], job[1]); id = setTimeout(next, 40); };
    id = setTimeout(next, 40);
    return () => clearTimeout(id);
  }, [selPat, rootIdx, aRef, world, instrument, getCtx]);

  // Keep drone volume in sync with droneVol slider
  useEffect(() => {
    if (droneGainRef.current) glideParam(droneGainRef.current.gain, droneVol);
  }, [droneVol]);

  // Keep drone tone in sync with droneTone slider
  useEffect(() => {
    if (droneFilterRef.current) droneFilterRef.current.frequency.value = droneToneHz(droneTone, droneWave);
  }, [droneTone]);

  /* ── Beat ── */
  useEffect(() => {
    if (!beatOn) return;
    beatStepRef.current = 0;
    let cancelled = false;
    const ac = getCtx();

    // If arp is running, snap first beat to the next sub-beat boundary of the arp grid
    // so they stay phase-locked automatically.
    const grid = playGridRef.current;
    let nextTickTime; // AudioContext seconds
    if (grid) {
      const { rhythm: patKey, bpm: gridBpm } = stRef.current;
      const pat = BEAT_PATTERNS[patKey] ?? BEAT_PATTERNS.even;
      const subSec = pat.sub * (60 / gridBpm); // duration of one beat step
      const elapsed = ac.currentTime - grid.startTime;
      const stepsSinceStart = elapsed / subSec;
      const nextStep = Math.ceil(stepsSinceStart + 0.01); // +epsilon avoids snapping to current step if exactly on boundary
      nextTickTime = grid.startTime + nextStep * subSec;
    } else {
      nextTickTime = ac.currentTime;
    }

    const tick = () => {
      if (cancelled) return;
      const { bpm, beatVol: vol, rhythm: patKey } = stRef.current;
      const pat = BEAT_PATTERNS[patKey] ?? BEAT_PATTERNS.even;
      const step = beatStepRef.current % pat.loop.length;
      const [k, s, h] = pat.loop[step];
      const an = getOrCreateAnalyser(ac);
      if (k) synthKick(ac, vol, an.node);
      if (s) synthSnare(ac, vol, an.node);
      if (h) synthHat(ac, vol, an.node);
      beatStepRef.current++;
      // Self-correcting: advance scheduled time rather than relying on setTimeout precision
      const stepSec = pat.sub * (60 / bpm) * (step % 2 === 1 ? (1 - pat.sw) : (1 + pat.sw));
      nextTickTime += stepSec;
      const delayMs = Math.max(0, (nextTickTime - ac.currentTime) * 1000);
      beatTimeout.current = setTimeout(tick, delayMs);
    };

    const initialDelay = Math.max(0, (nextTickTime - ac.currentTime) * 1000);
    beatTimeout.current = setTimeout(tick, initialDelay);
    return () => { cancelled = true; clearTimeout(beatTimeout.current); };
  }, [beatOn, getCtx, getOrCreateAnalyser]);

  /* ── Arpeggio / Melody ── */
  useEffect(() => {
    clearInterval(arpRef.current);
    setPlaying(null);
    if (!arpOn || !stRef.current.sel) { playGridRef.current = null; return; }

    // Recycle AudioContext periodically to prevent Chrome node accumulation leak
    if (noteCountRef.current > RECYCLE_THRESHOLD) {
      const old = ctxRef.current;
      ctxRef.current = null;
      reverbRef.current = null;
      delayRef.current = null;
      analyserRef.current = null;
      noteCountRef.current = 0;
      if (old) setTimeout(() => { try { old.close(); } catch {} }, 2000);
    }

    // Record grid epoch so the beat can snap to this clock
    const _ac0 = getCtx();
    playGridRef.current = { startTime: _ac0.currentTime, bpm: stRef.current.bpm };
    arpIdxRef.current = 0;
    rhythmIdxRef.current = 0;
    melPrevRef.current = 0;
    // Grouping state: position inside the current group, the group's starting
    // scale degree, the melody motif (degree offsets) and how many more times
    // it is sequenced before a new one is drawn. tick counts every grouped note
    // so the pulse accent lands on every 4th one regardless of the group size.
    // Blend state: the pitch classes actually sounding (absolute, C = 0), the
    // set being moved toward, the planned steps, and notes left until the next
    const mo = { cur: null, key: "", steps: [], every: 8, wait: 0 };
    // Tempo glide: the BPM actually played eases from `from` to `to` in log
    // space (equal ratios feel like equal steps), 12 s per octave of change,
    // 4-30 s (up to twice that with Smooth), smoothstep-shaped. A new target
    // mid-glide starts from where it is.
    const tg = { cur: null, from: 0, to: 0, t0: 0, dur: 0 };
    // Sound crossfade: while blending, each note plays on both the old and new sound
    const sbDur = () => 4000 + 8000 * smoothRef.current;   // 4 s, up to 12 s with Smooth
    const sb = { from: null, to: null, t0: 0 };
    const playBpm = () => {
      const { bpm: target, tempoGlide: on } = stRef.current;
      const now = performance.now();
      if (!on || tg.cur === null) { tg.cur = tg.from = tg.to = target; tg.dur = 0; return target; }
      if (target !== tg.to) {
        tg.from = tg.cur; tg.to = target; tg.t0 = now;
        tg.dur = 1000 * (1 + smoothRef.current) * Math.max(4, Math.min(30, 12 * Math.abs(Math.log2(target / tg.from))));
      }
      const x = tg.dur ? Math.min(1, (now - tg.t0) / tg.dur) : 1;
      const e = x * x * (3 - 2 * x);
      tg.cur = tg.from * Math.pow(tg.to / tg.from, e);
      return tg.cur;
    };
    const pcsOf = (pattern, root) => toSemis(pattern).map(x => (x + root) % 12);
    const grp = { pos: 0, start: 0, dir: 1, motif: null, cur: null, size: 0, left: 0, tick: 0, G: 0, pat: null, pi: 0, reps: 0 };

    // Rhythm subdivisions: multiples of one 8th note (60000/bpm/2 ms)
    // values: 1=8th, 2=quarter, 3=dotted quarter, 4=half
    const RHYTHMS = [1, 1, 1, 2, 2, 2, 3, 4];

    // Weighted random walk: bias toward stepwise motion (+/-1,2 scale steps)
    const pickMelNote = (notes) => {
      const prev = melPrevRef.current;
      const n = notes.length;
      // Build weights: higher for nearby notes (step/skip), lower for leaps
      const weights = notes.map((_, i) => {
        const dist = Math.abs(i - prev);
        if (dist === 0) return 0.4;   // repeat same note
        if (dist === 1) return 3.0;   // step
        if (dist === 2) return 2.0;   // skip
        if (dist === 3) return 1.0;   // small leap
        return 0.3;                   // big leap (rare)
      });
      // Occasionally jump to a different octave (upper neighbour)
      const total = weights.reduce((a, b) => a + b, 0);
      let r = Math.random() * total, idx = 0;
      for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r <= 0) { idx = i; break; } }
      melPrevRef.current = idx;
      // 20% chance of playing an octave higher — only when using single octave
      const octShift = (stRef.current.arpOct || 1) === 1 && Math.random() < 0.2 ? 12 : 0;
      return notes[idx] + octShift;
    };

    // For melody mode, we schedule with variable intervals using setTimeout chains
    let melTimeout = null;

    // Symphonic layer: every few seconds (1-4 bars, ~5 s) strings hold a triad
    // stacked from the scale and the double bass plays its root. Chords move by
    // 4ths/5ths in scale steps with a pull home. Uses the notes the line is
    // playing (blend-aware) and the current tuning.
    let orchT = null, orchDeg = 0, lastBase = null, orchKey = null, rollIn = false;
    // Energy 0 (calm) .. 1 (urgent), driven by how dissonant the sounding notes
    // are, plus a push while a blend is morphing between scales. Rises fast,
    // settles slowly; when it falls back after a peak the orchestra resolves home.
    let energy = 0, peakE = 0, lastMarch = -1e9;

    // March: 2-4 bars of dark martial orchestra (in the spirit of a film-score
    // villain march, not any actual tune). Low strings + tuba chug 8ths on the
    // root, brass stabs the scale's home triad with a pickup into each bar,
    // drums on the downbeats, and a final crunch stab (with a soft orchestra hit) that
    // adds the note a half step above the root when the scale has one.
    const playMarch = (o, ac, st, b, semiOf, rootMidi, tune) => {
      const beat = 60 / b, barSec = 4 * beat;
      const bars = 2 + Math.floor(Math.random() * 3);
      const t0 = ac.currentTime + 0.02, end = t0 + bars * barSec;
      const R = semiOf(0), T3 = semiOf(2), F5 = semiOf(4);
      const chord = [R - 12, T3 - 12, F5 - 12, R];
      const crunch = lastBase.includes(1) ? [R - 12, 1 - 12, F5 - 12, 1] : chord;
      const lowN = n => (rootMidi + n - 12 >= 28 ? n - 12 : n);
      o.swell.gain.cancelScheduledValues(t0);
      o.swell.gain.setValueAtTime(o.swell.gain.value, t0);
      o.swell.gain.linearRampToValueAtTime(0.25, t0 + 0.3);           // strings step back
      for (let tc = t0, i = 0; tc < end - 0.02; tc += beat / 2, i++) { // chug
        const acc = i % 4 === 0 ? 100 : 72;
        const sb = lowN(R - 24);
        o.cello.start({ note: Math.floor(rootMidi + R - 24), velocity: acc, time: tc, duration: beat * 0.4, detune: tune(R - 24) });
        o.tuba.start({ note: Math.floor(rootMidi + sb), velocity: acc - 8, time: tc, duration: beat * 0.42, detune: tune(sb) });
      }
      for (let bar = 0; bar < bars; bar++) {
        const tb = t0 + bar * barSec, last = bar === bars - 1;
        const stab = (notes, t, dur, vel) => notes.forEach(n => o.brass.start({ note: Math.floor(rootMidi + n), velocity: vel, time: t, duration: dur, detune: tune(n) }));
        stab(chord, tb, beat * 1.4, 110);                                 // beat 1, long
        stab(chord, tb + 2 * beat, beat * 0.5, 100);                      // beat 3, short
        if (!last) stab(chord, tb + 3.5 * beat, beat * 0.4, 96);          // pickup into next bar
        else stab(crunch, tb + 3 * beat, beat * 1.6, 120);                // final crunch
        o.timpani.start({ note: Math.min(57, Math.max(38, Math.floor(rootMidi + R - 24))), velocity: 110, time: tb, detune: tune(R - 24) });
        o.timpani.start({ note: Math.min(57, Math.max(38, Math.floor(rootMidi + R - 24))), velocity: 95, time: tb + 2 * beat, detune: tune(R - 24) });
        o.taiko.start({ note: 40, velocity: 115, time: tb });
      }
      // One soft orchestra hit under the final crunch (two loud ones were too much)
      o.hit.start({ note: Math.floor(rootMidi + R - 12), velocity: 64, time: t0 + (bars - 1) * barSec + 3 * beat, detune: tune(R - 12) });
      strikeTam(0.3, t0 + (bars - 1) * barSec + 3 * beat);   // and the tam-tam under the last stab
      o.swell.gain.linearRampToValueAtTime(0.4, end);
      return end - t0;
    };
    const updateEnergy = (base) => {
      const target = Math.max(0, Math.min(1, tensionOf(base) * 0.9 + (mo.steps.length ? 0.4 : 0) + (journeyRef.current?.vals?.e ?? 0) + 0.35 * MOOD));
      energy += (target - energy) * (target > energy ? 0.25 : 0.04);
      energyRef.current = energy;
      peakE = Math.max(peakE, energy);
    };
    const orchTick = () => {
      let hold = 4;
      try {
        const st = stRef.current;
        const b = moodTempo(tg.cur ?? st.bpm);
        const barSec = 240 / b;
        hold = Math.max(1, Math.min(4, Math.round((5 - 2.5 * energy) / barSec))) * barSec;
        if (st.symphonic && st.sel && lastBase && lastBase.length >= 3) {
          const ac = getCtx();
          const o = getOrchestra(ac);
          const L = lastBase.length;
          // Rise marches more: every 30 s at most, likelier when the energy is up.
          // The calm journeys (dawn, dusk, descent, endless) never march: its
          // brass stabs and hits jar out of a wind-down; storm and free play can
          const jid = journeyRef.current?.id, epic = !!JOURNEYS[jid]?.epic;
          const marchNow = o.brass && ac.currentTime - lastMarch > (epic ? 30 : 45) && (!jid || epic || jid === "storm") &&
            ((energy > 0.6 && Math.random() < (epic ? 0.5 : 0.35)) || Math.random() < 0.07);
          const moves = [[0, 1], [3, 3], [4, 3], [5, 1.5], [1, 1], [L - 1, 1]];
          let r = Math.random() * moves.reduce((a, m) => a + m[1], 0), next = orchDeg;
          for (const [d, w] of moves) { if ((r -= w) < 0) { next = d === 0 ? 0 : (orchDeg + d) % L; break; } }
          if (next === orchDeg) next = orchDeg === 0 ? 4 % L : 0;
          // Tension has drained after a peak: resolve to the home chord
          const resolve = peakE > 0.6 && energy < 0.35;
          if (resolve) { next = 0; peakE = 0; }
          orchDeg = next;
          const semiOf = k => lastBase[((k % L) + L) % L] + 12 * Math.floor(k / L);  // k may go below 0 (downward runs)
          const rootMidi = 60 + OFFS[st.rootIdx];
          // Samples take whole MIDI notes: the note is floored and a quarter tone's extra 50 cents rides on detune
          const tune = semi => 1200 * Math.log2(tunedRatio(semi, st.tuning) * st.aRef / 440) - 100 * Math.floor(semi);
          if (marchNow) {
            lastMarch = ac.currentTime;
            // Auto with the beat ticked: the march brings in the heavy beat
            if (autoOnRef.current && autoLocksRef.current.beat && BEAT_FAMILY[st.beatStyle] === "kit" && st.beatStyle !== "heavy") setBeatStyle("heavy");
            orchDeg = 0;
            orchKey = st.sel.pattern + "@" + st.rootIdx;
            hold = playMarch(o, ac, st, b, semiOf, rootMidi, tune);
            orchT = setTimeout(orchTick, hold * 1000);
            return;
          }
          const t0 = ac.currentTime + 0.02;
          // The string samples are 3.16 s and stop dead, so long chords are
          // re-bowed: overlapping bows every 2.2 s, each fading as the next swells
          // Hairpin per chord: soft start, swell to a peak 35-70% of the way
          // through (height varies), ease back down as the next chord arrives
          const g = o.swell.gain;
          const peakAt = t0 + hold * (0.35 + Math.random() * 0.35);
          g.cancelScheduledValues(t0);
          g.setValueAtTime(Math.max(0.3, g.value), t0);
          g.linearRampToValueAtTime(resolve ? 1.35 : 0.75 + Math.random() * 0.45, peakAt);
          g.linearRampToValueAtTime(0.32 + Math.random() * 0.1, t0 + hold);
          const BOW = 2.2, end = t0 + hold + 0.15;
          for (let tb = t0; tb < end - 0.3; tb += BOW) {
            const dur = Math.min(2.6, end - tb);
            [0, 2, 4].forEach(k => {
              const semi = semiOf(orchDeg + k) - 12;
              o.strings.start({ note: Math.floor(rootMidi + semi), velocity: tb === t0 ? 70 : 62, time: tb, duration: dur, ampRelease: 0.5, detune: tune(semi) });
            });
          }
          // Choir: comes in toward the epic end of MOOD, when the energy runs
          // high and on the big resolutions, singing the chord an octave above
          // the strings, held on its loop through the whole chord
          if (resolve) strikeTam(0.28, t0);   // the big resolution home: the tam-tam blooms under it
          if (o.choir) {
            const cw = Math.max(0, Math.min(1, (MOOD - 0.15) / 0.7)) + (resolve ? 0.35 : 0) + Math.max(0, energy - 0.6);
            if (cw > 0.05 && Math.random() < 0.35 + cw) [0, 2, 4].forEach(k => {
              const semi = semiOf(orchDeg + k);
              o.choir.start({ note: Math.floor(rootMidi + semi), velocity: Math.round(45 + 55 * Math.min(1, cw)), time: t0 + 0.08, duration: hold, ampRelease: 0.9, loop: true, detune: tune(semi) });
            });
          }
          const bassSemi = semiOf(orchDeg) - 24;
          // Double bass an octave deeper wherever it stays above its low E (28)
          const bassNote = rootMidi + bassSemi - 12 >= 28 ? rootMidi + bassSemi - 12 : rootMidi + bassSemi;
          o.bass.start({ note: Math.floor(bassNote), velocity: 85, time: t0, duration: hold * 0.95, loop: true, detune: tune(bassSemi) });

          // Cellos: driving low ostinato on the chord (root, fifth, octave) in
          // 8ths up to 120 BPM, quarters above; rests on about 1 chord in 5
          const beat = 60 / b;
          const R = semiOf(orchDeg), F = semiOf(orchDeg + 4), O = R + 12;
          // (tension doubles the pulse and it never rests)
          if (energy > 0.3 || Math.random() < 0.8) {
            const pat = [R, R, F, R, O, R, F, R];
            const step = (b <= 120 ? beat / 2 : beat) / (energy > 0.5 ? 2 : 1);
            for (let i = 0, tc = t0; tc < t0 + hold - 0.02; i++, tc += step) {
              const semi = pat[i % 8] - 24;
              o.cello.start({ note: Math.floor(rootMidi + semi), velocity: (i % 4 === 0 ? 80 : 58) + Math.round(12 * energy), time: tc, duration: step * 0.85, detune: tune(semi) });
            }
          }

          // Drums: timpani tuned to the chord root (kept in D2-A3), taiko for weight.
          // A new scale or key = a big boom; otherwise downbeat hits, and
          // sometimes a timpani roll into the next chord.
          const key = st.sel.pattern + "@" + st.rootIdx;
          const boom = orchKey !== null && key !== orchKey;
          orchKey = key;
          let tn = rootMidi + R - 24;
          while (tn < 38) tn += 12;
          while (tn > 57) tn -= 12;
          const tTune = tune(tn - rootMidi);
          if (boom || resolve) {
            o.timpani.start({ note: Math.floor(tn), velocity: 120, time: t0, detune: tTune });
            o.taiko.start({ note: 40, velocity: 120, time: t0 });
            o.taiko.start({ note: 40, velocity: 100, time: t0 + beat * 1.5 });
          } else if (rollIn || Math.random() < 0.55 + 0.35 * energy) {
            o.timpani.start({ note: Math.floor(tn), velocity: rollIn ? 112 : 92, time: t0, detune: tTune });
            if (Math.random() < 0.3 + 0.4 * energy) o.taiko.start({ note: 40, velocity: 92, time: t0 });
          }
          // Licks: on ~45% of chords a violin or flute plays a fast scale run
          // (5-9 notes) landing on a chord tone an octave or two above the
          // root, or a quick turn around one. Placed to lead into the next
          // chord or mid-chord. 16ths, kept between 60 and 120 ms a note.
          const licks = Math.random() < 0.45 + 0.45 * energy ? (energy > 0.6 ? 2 : 1) : 0;
          for (let li = 0; li < licks; li++) {
            const inst = Math.random() < 0.6 ? o.violin : o.flute;
            const sp = Math.min(0.12, Math.max(0.06, beat / 4));
            const land = orchDeg + [0, 2, 4][Math.floor(Math.random() * 3)] + L * (1 + Math.floor(Math.random() * 2));
            let ks;
            if (Math.random() < 0.7) {
              const n = 5 + Math.floor(Math.random() * 5), dir = Math.random() < 0.6 ? 1 : -1;
              ks = Array.from({ length: n }, (_, i) => land - dir * (n - 1 - i));
            } else ks = [land, land + 1, land, land - 1, land];
            const span = ks.length * sp;
            const ls = Math.random() < 0.6 ? t0 + hold - span : t0 + beat * (1 + Math.floor(Math.random() * Math.max(1, hold / beat - 2)));
            ks.forEach((k, i) => {
              const semi = semiOf(k);
              const last = i === ks.length - 1;
              inst.start({ note: Math.floor(rootMidi + semi), velocity: last ? 88 : 62 + Math.round(20 * i / ks.length), time: ls + i * sp, duration: last ? sp * 4 : sp * 1.1, detune: tune(semi) });
            });
          }

          rollIn = !boom && Math.random() < 0.3 + 0.4 * energy;
          if (rollIn) {
            // Roll over the last bar (or half the chord), crescendo into the next
            const len = Math.min(240 / b, hold / 2), rs = t0 + hold - len;
            for (let tr = rs; tr < t0 + hold - 0.03; tr += 0.07)
              o.timpani.start({ note: Math.floor(tn), velocity: Math.round(35 + 65 * (tr - rs) / len), time: tr, detune: tTune });
          }
        }
      } catch (e) { console.error("orchestra:", e); }
      orchT = setTimeout(orchTick, hold * 1000);
    };

    let steppeInst = "lute", celticInst = "whistle", celticLeft = 32, fireInst = "kalimba", fireLeft = 32, persiaInst = "dulcimer", persiaLeft = 32;
    // The lead's clock: each note has an exact time on the audio clock, set from the
    // last note's, and the timer only wakes up a little ahead of it. (A chain of
    // plain timers lands a few ms late every note, and the lateness adds up, so the
    // line slides against the drums.) With drums playing, the time is also nudged
    // toward their nearest step, too little per note to hear, so the two stay locked.
    const MEL_AHEAD = 0.06;
    let melAt = 0, melAc = null;
    const beatGrid = { ac: null, next: 0, step: 0 };   // kept by the beat loop while drums play
    const melAfter = (ms) => {
      const ac = getCtx();
      // First note, a new audio context, or a long stall: start the clock from now
      if (ac !== melAc || melAt < ac.currentTime - 0.25) { melAc = ac; melAt = ac.currentTime + 0.02; }
      melAt += ms / 1000;
      if (beatGrid.ac === ac && beatGrid.step > 0) {
        const err = beatGrid.next + Math.round((melAt - beatGrid.next) / beatGrid.step) * beatGrid.step - melAt;
        if (Math.abs(err) < beatGrid.step * 0.45) melAt += Math.max(-0.012, Math.min(0.012, err));
      }
      melTimeout = setTimeout(melTick, Math.max(0, (melAt - MEL_AHEAD - ac.currentTime) * 1000));
    };
    const playNote = (semi, dur, vel, strum = 0) => {
      const { rootIdx: ri, timbre: t, noteVol: nv, aRef: ar, tuning: tu } = stRef.current;
      const b = moodTempo(tg.cur ?? stRef.current.bpm);
      let inst = stRef.current.instrument;
      if (JOURNEYS[journeyRef.current?.id]?.persian) {   // santur & kamancheh (Persian) or oud & ney (Turkish) take turns, 24-48 notes each
        const jj = JOURNEYS[journeyRef.current.id], pair = jj.spiral ? ["dulcimer", "shaku", "gong"] : jj.byzantine ? ["chant", "choir"] : jj.turkish ? ["lute", "shaku"] : ["dulcimer", "fiddle"];
        if (!pair.includes(persiaInst)) persiaInst = pair[0];
        if (--persiaLeft < 0) { persiaInst = pair[(pair.indexOf(persiaInst) + 1) % pair.length]; persiaLeft = 24 + Math.floor(Math.random() * 24); }
        inst = persiaInst;
      }
      else if (isOcean(stRef.current)) inst = "whale";
      else if (isJungle(stRef.current)) inst = "kalimba";
      else if (isThunder(stRef.current)) inst = "felt";
      else if (isCave(stRef.current)) inst = "hang";
      else if (isTemple(stRef.current)) inst = "shaku";
      else if (isGamelan(stRef.current)) inst = "gong";   // the bonang: a row of small tuned gongs
      else if (isIndia(stRef.current)) inst = "sitar";
      else if (isArctic(stRef.current)) inst = "glass";
      else if (isMountain(stRef.current)) inst = "dulcimer";
      else if (isCarnival(stRef.current)) inst = "pan";
      else if (isNightDrive(stRef.current)) inst = "synlead";
      else if (isFire(stRef.current)) {   // kalimba and the flute take turns, 24-48 notes each
        if (--fireLeft < 0) { fireInst = fireInst === "kalimba" ? "shaku" : "kalimba"; fireLeft = 24 + Math.floor(Math.random() * 24); }
        inst = fireInst;
      }
      else if (isCeltic(stRef.current)) {   // whistle and fiddle take turns, a tune (24-48 notes) each
        if (--celticLeft < 0) { celticInst = celticInst === "whistle" ? "fiddle" : "whistle"; celticLeft = 24 + Math.floor(Math.random() * 24); }
        inst = celticInst;
      }
      else if (isSteppe(stRef.current)) {
        if (b <= 90) steppeInst = "fiddle"; else if (b >= 100) steppeInst = "lute";
        inst = steppeInst;
      } else if (isNeon(stRef.current)) inst = "dx7";
      else if (isDesert(stRef.current)) inst = "duduk";
      // Spiral: each move up a pure fifth is marked by the tam-tam on the new home
      // note, an octave under the line, once the key has actually arrived there
      const sr0 = journeyRef.current;
      if (sr0?.strike && JOURNEYS[sr0.id]?.spiral && stRef.current.rootIdx === sr0.strike.key && Math.abs((stRef.current.keyCents ?? 0) - sr0.strike.kc) < 0.01) {
        sr0.strike = null;
        const acS = getCtx(), st0 = stRef.current;
        const fS = st0.aRef * 2 ** ((48 + OFFS[st0.rootIdx] - 69) / 12);
        const outS = st0.symphonic && orchRef.current && orchRef.current.ac === acS ? orchRef.current.lead : getLeadSoft(acS).input;
        const whenS = acS === melAc ? melAt : acS.currentTime;
        // The big opera gong (sliding down) marks every move; every 12th, when the key
        // is back on its first note a comma sharp, the tam-tam blooms under it
        const fO = fS >= 196 ? fS / 2 : fS, blk = Math.floor(sr0.strike.k / 12);   // kept in the big gong's register
        synthNote(acS, fO, 0.3, "opera", st0.timbre, 2, null, getOrCreateDelay(acS).delayNode, getOrCreateAnalyser(acS).node, outS, whenS);
        // (moves come at Auto's picks and can skip a number, so: on passing each 12th)
        if (blk > (sr0.tamBlk ?? 0)) { sr0.tamBlk = blk; synthNote(acS, fO / 2, 0.32, "tamtam", st0.timbre, 2, null, getOrCreateDelay(acS).delayNode, getOrCreateAnalyser(acS).node, outS, whenS); }
      }
      leadNowRef.current = inst ?? t;
      if (leadShownRef.current !== leadNowRef.current) { leadShownRef.current = leadNowRef.current; setLeadNow(leadNowRef.current); }
      const ac = getCtx();
      const when = ac === melAc ? melAt + strum : ac.currentTime + strum;
      const rev = getOrCreateReverb(ac);
      const del = getOrCreateDelay(ac);
      const an = getOrCreateAnalyser(ac);
      // Endless keeps the line low: an octave down, folded to stay under G4
      const sleep = !!JOURNEYS[journeyRef.current?.id]?.endless;
      let sv = semi;
      if (sleep) { sv -= 12; while (sv > 7) sv -= 12; }
      const freq = ar * 2 ** ((60 + OFFS[ri] + (sv - semi) - 69) / 12) * tunedRatio(semi, tu);
      const beatDur = (dur * 60 / b / 2) * stRef.current.sustainMult * (1 - 0.25 * MOOD);   // chill rings longer, epic punchier
      const snd = { inst, t };
      const same = (a, b) => a && a.inst === b.inst && (a.inst || a.t === b.t);
      if (!same(sb.to, snd)) {
        sb.from = stRef.current.soundBlend && sb.to ? sb.to : null;
        sb.to = snd; sb.t0 = Date.now();
      }
      const x = sb.from ? Math.min(1, (Date.now() - sb.t0) / sbDur()) : 1;
      if (x >= 1) sb.from = null;
      // Equal-power crossfade so the level holds steady through the swap
      const out = sleep ? getDark(ac).input
        : stRef.current.symphonic && orchRef.current && orchRef.current.ac === ac ? orchRef.current.lead : getLeadSoft(ac).input;
      const revSend = null;   // every lead bus has its own reverb send
      // High notes are where it gets piercing: softer the higher they go (-3 dB an octave above F5)
      if (freq > 700) vel *= Math.sqrt(700 / freq);
      const delSend = sleep ? null : del.delayNode;  // ...and the dark bus its own delay send
      if (sb.from) synthNote(ac, freq, vel * nv * Math.cos(x * Math.PI / 2), sb.from.inst, sb.from.t, beatDur, revSend, delSend, an.node, out, when);
      synthNote(ac, freq, vel * nv * (sb.from ? Math.sin(x * Math.PI / 2) : 1), inst, t, beatDur, revSend, delSend, an.node, out, when);
      noteCountRef.current++;
      memAdd(ri + semi, Math.min(4, beatDur) * Math.min(1.5, vel));   // the ear's memory of it (felt brightness)
      setPlaying(((semi % 12) + 12) % 12);  // grouped runs can dip below the root
    };

    // Build chord tones from a root index within the scale
    const RAND_VOICES = ["power", "sus2", "sus4", "triad", "7th"];
    const buildChord = (notes, rootNoteIdx, voice) => {
      const n = notes.length;
      const v = voice === "rand" ? RAND_VOICES[Math.floor(Math.random() * RAND_VOICES.length)] : voice;
      if (v === "off")   return [notes[rootNoteIdx % n]];
      if (v === "power") return [notes[rootNoteIdx % n], notes[(rootNoteIdx + 2) % n] + (rootNoteIdx + 2 >= n ? 12 : 0)];
      if (v === "sus2" || v === "sus4") return susChord(notes, rootNoteIdx, v);
      if (v === "triad") return [0, 2, 4].map(s => notes[(rootNoteIdx + s) % n] + (rootNoteIdx + s >= n ? 12 : 0));
      if (v === "7th")   return [0, 2, 4, 6].map(s => notes[(rootNoteIdx + s) % n] + (rootNoteIdx + s >= n ? 12 : 0));
      if (voice === "all")   return notes; // whole scale at once
      return [notes[rootNoteIdx % n]];
    };

    const playChord = (rootNoteIdx, dur, vel, notes) => {
      const { chordVoice: cv } = stRef.current;
      const tones = buildChord(notes, rootNoteIdx, cv);
      // Slightly lower velocity per voice to avoid clipping
      const vMult = cv === "all" ? 0.4 : cv === "7th" ? 0.65 : cv === "triad" ? 0.7 : (cv === "sus2" || cv === "sus4") ? 0.72 : 0.8;
      // Very slight strum (18 ms a note) for natural feel
      tones.forEach((semi, i) => playNote(semi, dur, vel * vMult, i * 0.018));
      // Show all chord tones on the wheel
      setPlaying(tones[0] % 12);
    };

    // The scale notes to play this tick (semitones above the root, ascending).
    // With blend on, a change of scale or key is planned as voice-leading moves:
    // each departing note is paired with the nearest arriving one (smallest
    // moves first), unpaired ones are plain adds/removes, and one move is
    // applied per bar (every 6 notes when there are many). Retargets mid-blend
    // start from whatever is sounding.
    const blendedNotes = (pattern, root, on) => {
      const target = pcsOf(pattern, root);
      const key = pattern + "@" + root;
      if (!on || !mo.cur) {
        mo.cur = target; mo.key = key; mo.steps = [];
        setMorphSemis(null);
      } else if (key !== mo.key) {
        mo.key = key;
        const cur = new Set(mo.cur), tgt = new Set(target);
        const out = mo.cur.filter(x => !tgt.has(x));
        const inn = target.filter(x => !cur.has(x));
        const dist = (a, c) => { const d = Math.abs(a - c) % 12; return Math.min(d, 12 - d); };
        const steps = [];
        while (out.length && inn.length) {
          let best = null;
          for (const o of out) for (const i of inn)
            if (!best || dist(o, i) < best.d) best = { o, i, d: dist(o, i) };
          steps.push(best);
          out.splice(out.indexOf(best.o), 1); inn.splice(inn.indexOf(best.i), 1);
        }
        inn.forEach(i => steps.push({ o: null, i, d: 6 }));
        out.forEach(o => steps.push({ o, i: null, d: 6 }));
        mo.steps = steps;
        mo.every = Math.round((steps.length > 3 ? 6 : 8) * (1 + smoothRef.current));   // Smooth: up to twice as slow
        mo.wait = 0;                             // first move right away
      }
      if (mo.steps.length && --mo.wait <= 0) {
        const { o, i } = mo.steps.shift();
        mo.cur = mo.cur.filter(x => x !== o);
        if (i !== null) mo.cur.push(i);
        mo.wait = mo.every;
        const rel = mo.cur.map(x => (x - root + 12) % 12).sort((a, c) => a - c);
        setMorphSemis(mo.steps.length ? rel : null);
      }
      return mo.cur.map(x => (x - root + 12) % 12).sort((a, c) => a - c);
    };

    // Any throw inside a tick would end the setTimeout chain and leave only
    // the drone playing, so a failed tick logs and schedules the next one.
    const melTick = () => {
      try { melTickBody(); }
      catch (e) {
        console.error("note scheduler:", e);
        clearTimeout(melTimeout);
        melTimeout = setTimeout(melTick, 60000 / (stRef.current.bpm || 100) / 2);
      }
    };

    let desertLeft = 5, desertHarm = 0, oceanLeft = 3, oceanFar = false, templeLeft = 2;
    let hushUntil = 0;   // a close thunder crack: the lead holds its breath
    const melTickBody = () => {
      if (Date.now() < hushUntil) { setPlaying(null); melAfter(hushUntil - Date.now()); return; }
      // Check for pending scale transition
      const pending = pendingSelRef.current;
      if (pending) {
        const elapsed = Date.now() - pendingSelTimeRef.current;
        const atRoot = (arpIdxRef.current % (toSemis(stRef.current.sel?.pattern || 0).length || 1)) === 0;
        if (atRoot || elapsed > 2000) {
          pendingSelRef.current = null;
          setSelRaw(pending);
          stRef.current = { ...stRef.current, sel: pending };
          arpIdxRef.current = 0;
          melPrevRef.current = 0;
          grp.pos = 0; grp.start = 0; grp.motif = null; grp.left = 0; grp.tick = 0; grp.pat = null;
          // Brief pause (breath) then continue
          melAfter(350);
          return;
        }
      }
      const { sel: s, melMode: mm, chordVoice: cv, arpOct: aOct = 1, rootIdx: ri, blend: bl } = stRef.current;
      if (!s) return;
      const baseNotes = blendedNotes(s.pattern, ri, bl);
      lastBase = baseNotes;
      updateEnergy(baseNotes);
      const notes = [];
      for (let o = 0; o < aOct; o++) baseNotes.forEach(n => notes.push(n + o * 12));
      melPrevRef.current = Math.min(melPrevRef.current, notes.length - 1);
      // Celtic: the melody runs in jig triplets (three to the beat)
      const eighth = 60000 / playBpm() / (isCeltic(stRef.current) ? 3 : 2);
      const isChord = cv !== "off";  // "rand" also counts as chord
      const G = stRef.current.grouping || 0;
      // Group size changed mid-group (Auto or a click): start a fresh group,
      // or the old position runs past the end of the new motif
      if (G !== grp.G) { grp.G = G; grp.pos = 0; grp.left = 0; grp.tick = 0; grp.pat = null; }

      // Desert: the duduk sings phrases of 4-9 long notes, the last one held,
      // then real silence (2-6 beats). No runs, no chords. On ~60% of phrases a
      // second duduk harmonizes in the scale, a third above or below, softer.
      // Ocean: the whale calls in phrases of 2-5 long, gliding notes an octave
      // down, then a long silence (4-10 beats); about one phrase in three is a
      // second whale answering from further off, lower and quieter
      if (isOcean(stRef.current)) {
        if (--oceanLeft < 0) {
          oceanLeft = 2 + Math.floor(Math.random() * 4);
          oceanFar = Math.random() < 0.33;
          setPlaying(null);
          melAfter(eighth * (8 + Math.random() * 12));
          return;
        }
        const durUnits = oceanLeft === 0 ? 12 : [4, 6, 6, 8, 10][Math.floor(Math.random() * 5)];
        playNote(pickMelNote(notes) - (oceanFar ? 24 : 12), durUnits, (0.16 + Math.random() * 0.1) * (oceanFar ? 0.6 : 1));
        melAfter(eighth * durUnits);
        return;
      }
      // Temple: the flute plays a breath of 1-3 long notes, then silence (3-7 beats)
      if (isTemple(stRef.current)) {
        if (--templeLeft < 0) {
          templeLeft = 1 + Math.floor(Math.random() * 3);
          setPlaying(null);
          melAfter(eighth * (6 + Math.random() * 8));
          return;
        }
        const durUnits = templeLeft === 0 ? 10 + Math.floor(Math.random() * 4) : [4, 6, 6, 8][Math.floor(Math.random() * 4)];
        playNote(pickMelNote(notes), durUnits, 0.16 + Math.random() * 0.1);
        melAfter(eighth * durUnits);
        return;
      }
      if (isDesert(stRef.current)) {
        if (--desertLeft < 0) {
          desertLeft = 4 + Math.floor(Math.random() * 6);
          const r = Math.random();
          desertHarm = r < 0.3 ? 2 : r < 0.6 ? -2 : 0;
          setPlaying(null);
          melAfter(eighth * (4 + Math.random() * 8));
          return;
        }
        const durUnits = desertLeft === 0 ? 8 : [2, 3, 4, 4, 6][Math.floor(Math.random() * 5)];
        const semi = pickMelNote(notes), vel = 0.14 + Math.random() * 0.12;
        playNote(semi, durUnits, vel);
        const li = melPrevRef.current, hi = li + desertHarm;   // pickMelNote's index (its octave lift kept)
        const NL = notes.length, hw = ((hi % NL) + NL) % NL;   // past either end: wrap an octave
        if (desertHarm) playNote(notes[hw] + 12 * Math.floor(hi / NL) + semi - notes[li], durUnits, vel * 0.6);
        melAfter(eighth * durUnits);
        return;
      }

      if (G && !isChord) {
        // Grouped line: even 8ths, group start accented, a lighter accent every
        // 4th note as the pulse, so N-note groups audibly cross the 4-count.
        const L = baseNotes.length;
        const span = notes.length;              // degrees available across aOct octaves
        const degSemi = (k) => baseNotes[((k % L) + L) % L] + 12 * Math.floor(k / L);
        if (grp.pos === 0) {
          // This group's size: fixed, or the next entry of a bar-filling mix
          // pattern (each pattern is played 1-2 times before another is drawn)
          if (G === "mix") {
            if (!grp.pat || grp.pi >= grp.pat.length) {
              if (!grp.pat || --grp.reps <= 0) {
                grp.pat = MIX_PATTERNS[Math.floor(Math.random() * MIX_PATTERNS.length)];
                grp.reps = 1 + Math.floor(Math.random() * 2);
              }
              grp.pi = 0;
            }
            grp.size = grp.pat[grp.pi++];
          } else grp.size = G;
          const size = grp.size;
          if (!mm) {
            // Arpeggio: a run of `size` degrees, each group starting one step on
            // (asc/desc follow the arp direction, rand picks per group)
            const { arpDir: ad } = stRef.current;
            const d = ad === "desc" ? -1 : ad === "rand" ? (Math.random() < 0.5 ? -1 : 1) : 1;
            if (grp.motif === null) { grp.start = d > 0 ? 0 : span - 1; }
            else grp.start += d;
            if (grp.start > span - 1) grp.start = 0;
            if (grp.start < 0) grp.start = span - 1;
            grp.motif = Array.from({ length: size }, (_, i) => i * d);
            grp.cur = grp.motif;
          } else {
            // Melody: draw a stepwise 7-note motif and sequence it up or down a
            // step per repeat, 3-6 times, before drawing a new one. Each group
            // plays the first `size` notes of it, so mixed sizes share one idea.
            if (!grp.motif || grp.left <= 0) {
              const m = [0];
              for (let i = 1; i < 7; i++) {
                const r = Math.random();
                m.push(m[i - 1] + (r < 0.38 ? 1 : r < 0.76 ? -1 : r < 0.88 ? 2 : -2));
              }
              grp.motif = m;
              grp.dir = Math.random() < 0.5 ? -1 : 1;
              grp.left = 3 + Math.floor(Math.random() * 4);
              grp.start = melPrevRef.current;
            } else grp.start += grp.dir;
            grp.cur = grp.motif.slice(0, size);
            // Turn the sequence around rather than run off the playing range
            const lo = Math.min(...grp.cur), hi = Math.max(...grp.cur);
            if (grp.start + hi > span - 1 || grp.start + lo < 0) {
              grp.dir = -grp.dir;
              grp.start = Math.max(-lo, Math.min(span - 1 - hi, grp.start + 2 * grp.dir));
            }
            grp.left--;
          }
        }
        const k = grp.start + grp.cur[grp.pos];
        melPrevRef.current = Math.max(0, Math.min(span - 1, k));
        arpIdxRef.current = ((k % L) + L) % L;   // lets a pending scale change land on the root
        // Mix patterns start on the bar line: the resolution back onto the
        // downbeat gets the strongest accent
        const vel = grp.pos === 0 ? (G === "mix" && grp.pi === 1 ? 0.36 : 0.3) : grp.tick % 4 === 0 ? 0.2 : 0.14;
        playNote(degSemi(k), 1, vel);
        grp.pos = (grp.pos + 1) % grp.size;
        grp.tick++;
        melAfter(eighth);
      } else if (!mm) {
        // Arpeggio/chord step mode
        const { arpDir: ad, rhythm: rhy } = stRef.current;
        const n = notes.length;
        let idx;
        if (ad === "desc") {
          idx = (n - 1) - (arpIdxRef.current++ % n);
        } else if (ad === "rand") {
          arpIdxRef.current = (arpIdxRef.current + (Math.random() < 0.5 ? 1 : n - 1)) % n;
          idx = arpIdxRef.current;
        } else {
          idx = arpIdxRef.current++ % n;
        }
        const pat = ARP_RHYTHM_PATS[rhy] || ARP_RHYTHM_PATS.even;
        const mult = pat[rhythmIdxRef.current % pat.length];
        rhythmIdxRef.current++;
        if (isChord) {
          playChord(idx, mult * 2, 0.22, notes);
          melAfter(eighth * mult * 2);
        } else {
          playNote(notes[idx], mult, 0.22);
          melAfter(eighth * mult);
        }
      } else {
        // Melody mode
        if (isChord) {
          // Random root walking + chord voicing
          const idx = Math.floor(Math.random() * notes.length);
          const durUnits = [2, 2, 4, 4, 6][Math.floor(Math.random() * 5)];
          const vel = 0.14 + Math.random() * 0.12;
          if (Math.random() < 0.06) {
            setPlaying(null);
            melAfter(eighth * durUnits);
          } else {
            playChord(idx, durUnits, vel, notes);
            melAfter(eighth * durUnits);
          }
        } else {
          const semi = pickMelNote(notes);
          // With the orchestra on, tension breaks the line into fast notes:
          // 16ths when urgent, 8ths when restless, the usual rhythms when calm
          const urg = stRef.current.symphonic ? energy : 0;
          const durUnits = urg > 0.55 ? 0.5 : urg > 0.35 ? 1 : RHYTHMS[Math.floor(Math.random() * RHYTHMS.length)];
          const vel = 0.12 + Math.random() * 0.16 + 0.06 * urg;
          if (Math.random() < 0.08 * (1 - urg)) {
            setPlaying(null);
            melAfter(eighth * durUnits);
          } else {
            playNote(semi, durUnits, vel);
            melAfter(eighth * durUnits);
          }
        }
      }
    };

    // Beat: look-ahead scheduler on the audio clock, one 16th per step at the
    // tempo actually playing (half-time above 160 BPM). Fill on the last beat of
    // every 4th bar, crash every 16 bars. Tension doubles the hats and adds kicks.
    // A style change cuts on a downbeat without stopping the clock: the next
    // bar for a click, the bar after a fill for Auto. With Smooth up, on/off
    // (and Auto's rests) fade over 1-8 s. beatStyleNow is the style actually playing.
    let oceanT = null, beatT = null, beatNext = 0, beatStep = 0, beatBar = 0, beatStyleNow = null, beatPrevT = 0;
    // Rise riffs (RISE_RIFFS): at the peaks, now and then, on a kit beat. The
    // tempo picks the key: the riff is sped up or slowed by whole semitones to
    // the one nearest the current tempo, Chloe's root moves to the riff's key (so
    // as Rise speeds up the riffs modulate upward), the tempo settles on exactly
    // the riff's, then it plays 2-3 times, restarted on every 2-bar line so it
    // can't drift off the beat. riff: null, or { buf, rate, bpm, phase, bar, left, giveUp }
    let riff = null, riffNext = 0, riffForce = false;
    const loadRiffs = (ac) => {
      const R = riffBufsRef.current;
      if (R) return R.ready ? R.bufs : null;
      riffBufsRef.current = { ready: false, bufs: [] };
      Promise.all(RISE_RIFFS.map(({ f }) => fetch(import.meta.env.BASE_URL + "samples/guitar/" + f)
        .then(r => r.arrayBuffer()).then(b => ac.decodeAudioData(b))))
        .then(bufs => { riffBufsRef.current = { ready: true, bufs }; })
        .catch(e => { console.error("riffs:", e); });
      return null;
    };
    const riffDone = () => { riff = null; riffHoldRef.current = 0; riffNext = Date.now() + 40000 + Math.random() * 40000; };
    const riffBar = (k, ac, t, b0) => {
      if (riff) {
        if (riff.phase === "settle") {
          // Wait until the tempo has arrived, then start on a 2-bar line
          if (Math.abs(b0 - riff.bpm) / riff.bpm < 0.004 && beatBar % RIFF_BARS === 0) riff.phase = "play";
          else { if (Date.now() > riff.giveUp) riffDone(); return; }
        }
        if (riff.bar % RIFF_BARS === 0) {
          if (riff.left === 0) { riffDone(); return; }
          const src = ac.createBufferSource(), g = ac.createGain();
          src.buffer = riff.buf; src.playbackRate.value = riff.rate; g.gain.value = RIFF_GAIN;
          src.connect(g); g.connect(k.vol);
          src.start(Math.max(ac.currentTime, t - RIFF_PRE / riff.rate));
          src.onended = () => { try { g.disconnect(); } catch {} };
          riff.left--;
        }
        riff.bar++;
        return;
      }
      const J = journeyRef.current;
      if (!JOURNEYS[J?.id]?.epic || !autoOnRef.current) return;
      const bufs = loadRiffs(ac);
      if (!bufs || beatBar % 4 !== 0) return;
      if (!riffForce && ((J.vals?.e ?? 0) < 0.6 || Date.now() < riffNext || Math.random() > 0.35)) return;
      riffForce = false;
      const semi = Math.max(-5, Math.min(5, Math.round(12 * Math.log2(b0 / RIFF_BPM))));
      const bpm = Math.round(RIFF_BPM * 2 ** (semi / 12));
      const which = Math.floor(Math.random() * bufs.length);
      riff = { buf: bufs[which], rate: bpm / RISE_RIFFS[which].bpm, bpm, phase: "settle", bar: 0,
               left: 2 + (Math.random() < 0.4 ? 1 : 0), giveUp: Date.now() + 20000 };
      riffHoldRef.current = Date.now() + 60000;
      setBpm(bpm);
      setRootIdx((RIFF_ROOT + semi + 12) % 12);
    };
    // Console: __chloeRiff() brings one in at the next 4-bar line (Rise, kit beat); __chloeRiff(false) shows the state
    window.__chloeRiff = (go = true) => { if (go) { riffForce = true; riffNext = 0; } return riff && { phase: riff.phase, bpm: riff.bpm, left: riff.left, bar: riff.bar }; };
    let beatFadeTo = null, beatFadeEnd = 0, beatFadeAc = null, beatAc = null, beatNoCrash = false, beatSwapTo = null;
    let drumsOffAt = Date.now(), beatInSoft = false;   // when the drums last went quiet; this entrance fades (so no crash)
    // A rainstick through the kit's volume, distance and fade. kind: shake
    // (1-1.5 s accent), fall (2.5-5 s) or pour (6-8 s, slow). The stick is
    // picked each time; never glass in Endless (nothing shrill for sleep).
    // Takes are made on first use, two per stick and kind.
    const RAIN_LEN = { shake: [1, 1.5], fall: [2.5, 5], pour: [6, 8] };
    const rainstick = (k, ac, t, level, kind = "fall") => {
      const sleep = !!JOURNEYS[journeyRef.current?.id]?.endless;
      const r = Math.random();
      const stick = sleep ? (r < 0.6 ? "wood" : "mid") : r < 0.35 ? "wood" : r < 0.75 ? "mid" : "glass";
      if (!k.rain) k.rain = {};
      const key = stick + "-" + kind, takes = k.rain[key] || (k.rain[key] = []);
      if (takes.length < 2) {
        const [lo, hi] = RAIN_LEN[kind];
        takes.push(makeRainstick(ac, lo + Math.random() * (hi - lo), RAIN_STICKS[stick]));
      }
      const src = ac.createBufferSource(), g = ac.createGain();
      src.buffer = takes[Math.floor(Math.random() * takes.length)];
      src.playbackRate.value = 0.85 + Math.random() * 0.3;
      g.gain.value = level * (kind === "shake" ? 0.75 : 1) * (stick === "glass" ? 0.8 : 1);
      src.connect(g); g.connect(k.vol); src.start(t);
    };
    // A log (slit) drum: a hollow wooden tone, the fundamental and a partial
    // near the 2.8th dying faster, a soft knock on the attack
    const logDrum = (k, ac, f, v, t, pan) => {
      t = Math.max(t, ac.currentTime);
      const g = ac.createGain(), p = ac.createStereoPanner(); p.pan.value = pan; g.gain.value = 0.55 * v ** 1.5;
      for (const [r, a, tau] of [[1, 1, 0.16], [2.76, 0.35, 0.05], [0.5, 0.15, 0.1]]) {
        const o = ac.createOscillator(), og = ac.createGain(); o.frequency.value = f * r;
        og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(a, t + 0.002); og.gain.setTargetAtTime(0, t + 0.002, tau);
        o.connect(og); og.connect(g); o.start(t); o.stop(t + 0.8);
        o.onended = () => { try { og.disconnect(); } catch {} };
      }
      g.connect(p); p.connect(k.vol);
      setTimeout(() => { try { p.disconnect(); } catch {} }, (t - ac.currentTime + 1.2) * 1000);
    };
    // Mokugyo (the wooden fish): a hollow knock, its pitch a little under 600
    // Hz, gone in ~60 ms, a touch of room
    const mokugyo = (k, ac, t, v) => {
      t = Math.max(t, ac.currentTime);
      const g = ac.createGain(); g.gain.value = 0.4 * v;
      for (const [f, a, tau] of [[560, 1, 0.035], [1290, 0.3, 0.012]]) {
        const o = ac.createOscillator(), og = ac.createGain(); o.frequency.setValueAtTime(f * 1.04, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.01);
        og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(a, t + 0.001); og.gain.setTargetAtTime(0, t + 0.001, tau);
        o.connect(og); og.connect(g); o.start(t); o.stop(t + 0.3);
        o.onended = () => { try { og.disconnect(); } catch {} };
      }
      g.connect(k.vol); g.connect(k.roomSend);
      setTimeout(() => { try { g.disconnect(); } catch {} }, (t - ac.currentTime + 0.6) * 1000);
    };
    // Samba, one 16th (a 4/4 bar = two 2/4 samba bars): the surdos (the low
    // one on each 2, the high one answering on each 1), the caixa rattling
    // every 16th with 3-3-2 accents, the tamborim's teleco-teco, the agogô's
    // two bells (on the scale's 5th and root), the ganzá shaker; every 8 bars
    // the whistle calls and the repique rolls the band into the next line;
    // at the peaks (tension > 0.65) the crowd cheers every 16 bars. Calm thins
    // the tamborim and bells. All velocities ±12, timing ±4 ms.
    const AGOGO = { 0: 1, 3: 1, 6: 0, 8: 1, 10: 0, 12: 0, 14: 1 };   // 1 = the high bell
    const TAMB = [0, 2, 5, 7, 9, 12, 14];
    const agogo = (k, ac, t, f, v) => {
      const g = ac.createGain(), p = ac.createStereoPanner(); p.pan.value = 0.45; g.connect(p); p.connect(k.vol);
      for (const [r, a, tau] of [[1, 1, 0.12], [2.63, 0.45, 0.06], [4.1, 0.2, 0.03]]) {
        const o = ac.createOscillator(), og = ac.createGain(); o.frequency.value = f * r;
        og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(0.08 * a * v, t + 0.002); og.gain.setTargetAtTime(0, t + 0.002, tau);
        o.connect(og); og.connect(g); o.start(t); o.stop(t + 0.6);
      }
      setTimeout(() => { try { p.disconnect(); } catch {} }, (t - ac.currentTime + 0.8) * 1000);
    };
    const apito = (k, ac, t) => {   // the whistle: short, short, long, trilled, kept soft
      for (const [dt, len] of [[0, 0.12], [0.2, 0.12], [0.4, 0.35]]) {
        const o = ac.createOscillator(), am = ac.createOscillator(), amG = ac.createGain(), g = ac.createGain(), lp = ac.createBiquadFilter();
        o.frequency.value = 1700; am.frequency.value = 32; amG.gain.value = 0.012; lp.type = "lowpass"; lp.frequency.value = 3000;
        g.gain.setValueAtTime(0, t + dt); g.gain.linearRampToValueAtTime(0.022, t + dt + 0.01); g.gain.setValueAtTime(0.022, t + dt + len - 0.02); g.gain.linearRampToValueAtTime(0, t + dt + len);
        am.connect(amG); amG.connect(g.gain); o.connect(lp); lp.connect(g); g.connect(k.vol); g.connect(k.roomSend);
        for (const x of [o, am]) { x.start(t + dt); x.stop(t + dt + len + 0.02); }
        o.onended = () => { try { g.disconnect(); } catch {} };
      }
    };
    const crowd = (k, ac, t) => {   // a cheer: voices as noise in two bands, fluttering, swelling then dying away
      const n = ac.createBufferSource(), fl = ac.createBufferSource(), b1 = ac.createBiquadFilter(), b2 = ac.createBiquadFilter(), am = ac.createGain(), fll = ac.createBiquadFilter(), flg = ac.createGain(), g = ac.createGain();
      n.buffer = fl.buffer = noiseBuf(ac); n.loop = fl.loop = true; fl.loopStart = 0.7;
      b1.type = "bandpass"; b1.frequency.value = 800; b1.Q.value = 0.8; b2.type = "bandpass"; b2.frequency.value = 2000; b2.Q.value = 1;
      am.gain.value = 0.6; fll.type = "lowpass"; fll.frequency.value = 18; flg.gain.value = 20; fl.connect(fll); fll.connect(flg); flg.connect(am.gain);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.08, t + 0.4); g.gain.setTargetAtTime(0, t + 0.8, 0.8);
      n.connect(b1); n.connect(b2); b1.connect(am); b2.connect(am); am.connect(g); g.connect(k.vol); g.connect(k.roomSend);
      for (const x of [n, fl]) { x.start(t); x.stop(t + 4.5); }
      n.onended = () => { try { g.disconnect(); } catch {} };
    };
    const sambaStep = (K0, ac, i, bar, t, st) => {
      const { kit } = K0, j = i % 8, calm = energy < 0.25;
      const vv = v => v + (Math.random() - 0.5) * 24, tt = () => t + (Math.random() - 0.5) * 0.008;
      const hd = (note, v) => handDrum(K0, ac, note, vv(v), tt(), v > 90);
      if (j === 4) hd("surdo", 104);
      if (j === 0) hd("surdo-hi", 72);
      kit.start({ note: "snare-l", velocity: Math.max(1, Math.round(vv(j === 0 || j === 3 || j === 6 ? 46 : 22))), time: tt() });
      kit.start({ note: "cabasa", velocity: Math.max(1, Math.round(vv(i % 4 === 2 ? 50 : 30))), time: tt() });
      const callBar = bar % 8 === 7 && i >= 8;
      if (callBar) {
        if (i === 8) apito(K0, ac, t);
        if (i >= 12) hd("repique", 70 + (i - 12) * 12);
      } else {
        if (TAMB.includes(i) && !(calm && i % 4)) hd("tamborim", i === 0 ? 82 : 66);
        if (AGOGO[i] !== undefined && lastBase?.length && !(calm && i >= 8))
          agogo(K0, ac, tt(), scaleHz(st, AGOGO[i] ? Math.min(lastBase.length - 1, Math.round(lastBase.length * 4 / 7)) : 0, 72), AGOGO[i] ? 1 : 0.85);
      }
      if (i === 0 && bar % 16 === 0 && bar > 0 && energy > 0.65) crowd(K0, ac, t);
    };
    // Jig (6/8), one triplet 8th of 12 (two 6/8 bars to the 4/4 bar): the
    // bodhrán on every 8th, the open skin on each dotted beat (strongest on
    // the 1s), the pressed, higher skin between; tension adds ghost rolls,
    // calm drops the middle of each triplet; a crescendo rolling into every
    // 4th bar, alternating high and low. ±10 velocity, ±4 ms.
    const jigStep = (K0, ac, i, bar, t) => {
      const vv = v => v + (Math.random() - 0.5) * 20, tt = () => t + (Math.random() - 0.5) * 0.008, calm = energy < 0.25, tense = energy > 0.6;
      const hd = (note, v) => handDrum(K0, ac, note, vv(v), tt(), false);
      if (bar % 4 === 3 && i >= 6) { hd(i % 2 ? "bodhran-hi" : "bodhran", 60 + (i - 6) * 10); return; }
      if (i % 3 === 0) hd("bodhran", i % 6 === 0 ? 112 : 88);
      else if (!(calm && i % 3 === 1)) hd("bodhran-hi", i % 3 === 2 ? 64 : 50);
      if (tense && i % 3 === 2 && Math.random() < 0.4) handDrum(K0, ac, "bodhran-hi", 40, t + 0.5 * (60 / ((tg.cur ?? stRef.current.bpm)) / 3), false);
    };
    // Makam (Turkish): darbuka playing an usul (rhythmic cycle), one 16th per step.
    // D = düm, T = tek, k = ka; positions in 16ths. Odd cycles (Aksak 9/8 =
    // 2+2+2+3, Curcuna 10/8 = 3+2+2+3) are what make it sound Turkish. A daf
    // marks the start of each cycle. Tension fills the gaps with "ka" (and
    // tek-ka pairs), calm thins to the dums and main teks; every 4th cycle
    // ends in a roll. In the makam journey each section has its own usul;
    // otherwise the usul changes every 8 cycles. Velocities ±10, timing ±4 ms.
    const USUL = {
      sofyan:  { len: 16, D: [0], T: [8, 12], k: [14] },                       // 4/4: Düm – Te-ke
      duyek:   { len: 16, D: [0, 8], T: [2, 6, 12], k: [10, 14] },            // 8/8: Düm tek – tek düm – tek –
      semai:   { len: 12, D: [0], T: [4, 8], k: [10] },                        // 3/4: Düm – tek tek
      aksak:   { len: 18, D: [0, 8], T: [4, 12, 14], k: [6, 16] },            // 9/8: 2+2+2+3
      curcuna: { len: 20, D: [0, 10], T: [6, 14], k: [4, 18] },               // 10/8: 3+2+2+3
    };
    const USUL_ROT = ["duyek", "aksak", "sofyan", "curcuna", "semai"];
    // Gamelan (Javanese), in lancaran form: a gongan (cycle) of 16 balungan beats.
    // Each cycle has its balungan, the core melody, one note a beat, ending on the
    // home note (a new one every 2-3 cycles; a gending repeats its gongan). The saron
    // plays it; the peking, an octave up, anticipates it (each note twice, the next
    // one early, as in nacah). The structural gongs strike the balungan's own notes
    // on their beats: the kethuk ticks the odd beats, the kempul hangs on 6, 10 and
    // 14, the kenong falls on every 4th, and the gong ageng ends the cycle on 16.
    // The kendhang keeps time (dhung low, tung mid, tak the slap, dhang the accent)
    // and fills into each gong. Irama: calm settles into dadi (the balungan at half
    // speed, the peking and kendhang twice as dense against it), tension returns to
    // lancar; the change comes only at the gong, after a kendhang fill.
    const gm = { s: 0, beat: 0, irama: 1, bal: null, reps: 0 };
    const kethuk = (K0, ac, t, f) => {   // a small, damped gong: a dull "tuk"
      t = Math.max(t, ac.currentTime);
      const o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = f; o2.frequency.value = f * 2.76;
      const g2 = ac.createGain(); g2.gain.value = 0.25; o2.connect(g2); g2.connect(g);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.1, t + 0.004); g.gain.setTargetAtTime(0, t + 0.004, 0.07);
      o.connect(g); g.connect(K0.vol); g.connect(K0.roomSend);
      for (const x of [o, o2]) { x.start(t); x.stop(t + 0.6); }
      o.onended = () => { try { g.disconnect(); } catch {} };
    };
    // Kendhang (two-headed barrel drum, played with the hands): dhung = the big head
    // open, the pitch dropping; tung = the small head open, ringing; tak = a sharp
    // closed slap; dhang = dhung and tak together, the accent with the gong
    const kendhang = (K0, ac, t, stroke, v) => {
      t = Math.max(t, ac.currentTime);
      const out = ac.createGain(); out.gain.value = v; out.connect(K0.vol); out.connect(K0.roomSend);
      const tone = (f0, f1, tau, a) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + tau * 2);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a, t + 0.003); g.gain.setTargetAtTime(0, t + 0.003, tau);
        o.connect(g); g.connect(out); o.start(t); o.stop(t + tau * 8);
        o.onended = () => { try { g.disconnect(); } catch {} };
      };
      const slap = (f, tau, a) => {
        const n = ac.createBufferSource(), bp = ac.createBiquadFilter(), g = ac.createGain();
        n.buffer = noiseBuf(ac); bp.type = "bandpass"; bp.frequency.value = f; bp.Q.value = 1.5;
        g.gain.setValueAtTime(a, t); g.gain.setTargetAtTime(0, t, tau);
        n.connect(bp); bp.connect(g); g.connect(out); n.start(t); n.stop(t + 0.2);
      };
      if (stroke === "dhung" || stroke === "dhang") { tone(118, 84, 0.09, 0.9); slap(400, 0.01, 0.15); }
      if (stroke === "tung") { tone(262, 248, 0.07, 0.5); slap(1200, 0.008, 0.1); }
      if (stroke === "tak" || stroke === "dhang") { slap(2600, 0.012, 0.55); tone(520, 480, 0.012, 0.2); }
      setTimeout(() => { try { out.disconnect(); } catch {} }, (t - ac.currentTime + 1.2) * 1000);
    };
    // A balungan for one gongan: 16 scale degrees (0 = home, may go below or an
    // octave above), stepping mostly, the last note home, the kenong beats on strong
    // tones
    const newBalungan = (L) => {
      const strong = [0, Math.min(L - 1, 2), Math.min(L - 1, Math.round(L * 0.6)), L - 1];
      const b = []; let d = strong[Math.floor(Math.random() * strong.length)];
      for (let i = 1; i <= 16; i++) {
        if (i === 16) d = 0;
        else if (i % 4 === 0) d = strong[Math.floor(Math.random() * strong.length)] - (Math.random() < 0.3 ? L : 0);
        else d = Math.max(-L, Math.min(L, d + [-2, -1, -1, 1, 1, 2][Math.floor(Math.random() * 6)]));
        b.push(d);
      }
      return b;
    };
    const KEN = {   // kendhang, one balungan beat's steps (4 in lancar, 8 in dadi)
      1: { odd: ["tak", null, null, null], even: ["dhung", null, "tak", null], fill: ["tak", "tak", "dhung", "dhung"] },
      2: { odd: ["tak", null, "tung", null, "tak", null, null, "tak"], even: ["dhung", null, "tak", "tung", "dhung", null, "tak", null],
           fill: ["tak", null, "tak", "tak", "dhung", "tung", "dhung", "dhung"] },
    };
    const gamelanStep = (K0, ac, step, t) => {
      if (!lastBase?.length) return;
      const st = stRef.current, calm = energy < 0.25 || MOOD < -0.3, tense = energy > 0.6, L = lastBase.length;
      const s0 = gm.s;
      if (gm.beat === 0 && s0 === 0) {   // a new gongan: maybe a new irama, maybe a new balungan
        const want = calm ? 2 : tense ? 1 : gm.irama;
        if (want !== gm.irama && gm.fillFor === want) { gm.irama = want; gm.fillFor = null; }
        if (!gm.bal || gm.bal.L !== L || --gm.reps <= 0) { gm.bal = newBalungan(L); gm.bal.L = L; gm.reps = 2 + Math.floor(Math.random() * 2); }
      }
      const spb2 = gm.irama === 1 ? 4 : 8;
      const b = gm.beat + 1, bal = gm.bal, deg = bal[b - 1], next = bal[b % 16];
      const hz = (d, base) => scaleHz(st, d, base);
      const gong = (d, base, v, ring, inst = "gong") => synthNote(ac, hz(d, base), v, inst, st.timbre, ring, K0.roomSend, null, null, K0.vol, t);
      const stepDur = 60 / Math.max(30, st.bpm) / 4;
      if (gm.s === 0) {
        gong(deg, 72, 0.16, spb2 * stepDur, "saron");                                      // saron: the balungan
        if (b % 2 === 1) kethuk(K0, ac, t, hz(0, 60));
        if (b === 6 || b === 10 || b === 14) gong(deg, 48, 0.2, 1);                         // kempul
        if (b % 4 === 0) gong(deg, 60, 0.13, 1.2);                                          // kenong
        if (b === 16) { gong(0, 36, 0.36, 2.5); kendhang(K0, ac, t, "dhang", 0.5); }        // gong ageng
      }
      // peking: an octave up, each note twice, the next one early (2 a beat in lancar, 4 in dadi)
      if (gm.s % 2 === 0 && !(calm && gm.irama === 1)) gong(gm.s < spb2 / 2 ? deg : next, 84, 0.07, 0.5, "saron");
      // kendhang: keeping time, filling into the gong (and into an irama change)
      const want = calm ? 2 : tense ? 1 : gm.irama;
      if (b === 15 && gm.s === 0 && want !== gm.irama) gm.fillFor = want;   // the drummer signals the change
      const K = KEN[gm.irama], row = b === 15 ? K.fill : b % 2 ? K.odd : K.even;
      const stroke = !(b === 16 && gm.s === 0) && row[gm.s];
      if (stroke && (b === 15 || !calm || gm.irama === 2)) kendhang(K0, ac, t, stroke, stroke === "tak" ? 0.32 : 0.45);
      if (tense && !stroke && gm.s % 2 === 1 && Math.random() < 0.25) kendhang(K0, ac, t, "tak", 0.18);
      gm.s = (gm.s + 1) % spb2;
      if (gm.s === 0) gm.beat = b % 16;
    };
    const mk = { usul: "duyek", i: 0, cycles: 0 };
    const makamStep = (K0, ac, t) => {
      if (mk.i === 0) {   // a new cycle: maybe a new usul
        const J = journeyRef.current, jt = JOURNEYS[J?.id];
        if (jt?.turkish) {
          const f = Math.min(1, (Date.now() - J.startMs) / ((J.mins ?? 15) * 60000));
          mk.usul = S24.persianStation(f, jt.path).usul ?? "duyek";
        } else if (mk.cycles > 0 && mk.cycles % 8 === 0) mk.usul = USUL_ROT[(USUL_ROT.indexOf(mk.usul) + 1) % USUL_ROT.length];
      }
      const u = USUL[mk.usul], i = mk.i;
      const vv = v => v + (Math.random() - 0.5) * 20, tt = () => t + (Math.random() - 0.5) * 0.008, calm = energy < 0.25, tense = energy > 0.6;
      const hd = (note, v) => handDrum(K0, ac, note, vv(v), tt(), false);
      const roll = mk.cycles % 4 === 3 && i >= u.len - 4;
      if (i === 0) handDrum(K0, ac, "frame", vv(70), tt(), false);   // the daf on the one
      if (roll) hd(i % 2 ? "darb-ka" : "darb-tek", 58 + (i - (u.len - 4)) * 14);
      else if (u.D.includes(i)) hd("darb-dum", i === 0 ? 112 : 96);
      else if (u.T.includes(i)) hd("darb-tek", 84);
      else if (u.k.includes(i)) { if (!calm) hd("darb-ka", 58); }
      else if (tense && i % 2 === 1 && Math.random() < 0.55) hd("darb-ka", 36 + Math.random() * 16);
      else if (!calm && i % 2 === 1 && Math.random() < 0.15) hd("darb-ka", 32);
      mk.i = (i + 1) % u.len;
      if (mk.i === 0) mk.cycles++;
    };
    // Fire circle, one 16th (lightly swung): a circle of hand drums, each player
    // with their own part: the dunun holding the 1, two djembes interlocking
    // (bass, tone, slap), an udu's bloops on the root and fifth, clap sticks on
    // a bell line, a shaker, hand claps on the backbeat. Every 4 bars a player
    // joins or drops out (tension brings more of them in, calm leaves two);
    // with four or more playing, the lead djembe calls a roll into every 4th
    // bar, and at the peaks the circle shouts "hey!" every 8 bars. Velocities
    // ±12, timing ±5 ms.
    const fc = { on: new Set(["dunun", "dj1"]) };
    const CIRCLE = {
      dunun: { 0: 110, 6: 80, 10: 90 },
      dj1: { 0: "b", 4: "s", 6: "t", 7: "t", 8: "b", 12: "s", 14: "t", 15: "t" },
      dj2: { 2: "s", 3: "s", 6: "t", 10: "s", 11: "s", 14: "t" },
      udu: { 0: "r", 5: "5", 10: "r", 13: "lo" },
      sticks: { 0: 1, 3: 1, 6: 1, 10: 1, 12: 1 },
    };
    const CIRCLE_ORDER = ["dunun", "dj1", "shaker", "dj2", "udu", "sticks", "claps"];
    const DJ = { b: ["djembe-b", 100], t: ["djembe-t", 74], s: ["djembe-s", 92] };
    const sticks = (k, ac, t, v) => {   // clap sticks: two hardwood sticks, a bright knock
      t = Math.max(t, ac.currentTime);
      const g = ac.createGain(), p = ac.createStereoPanner(); p.pan.value = -0.5; g.gain.value = 0.3 * v; g.connect(p); p.connect(k.vol); p.connect(k.roomSend);
      for (const [f, a, tau] of [[2350, 1, 0.018], [3400, 0.5, 0.01], [1250, 0.3, 0.012]]) {
        const o = ac.createOscillator(), og = ac.createGain(); o.frequency.value = f;
        og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(a, t + 0.0008); og.gain.setTargetAtTime(0, t + 0.0008, tau);
        o.connect(og); og.connect(g); o.start(t); o.stop(t + 0.15);
      }
      setTimeout(() => { try { p.disconnect(); } catch {} }, (t - ac.currentTime + 0.4) * 1000);
    };
    const udu = (k, ac, t, f, v) => {   // the udu: a clay pot's hollow bloop, swooping up into the note
      t = Math.max(t, ac.currentTime);
      const o = ac.createOscillator(), g = ac.createGain(), lp = ac.createBiquadFilter(), p = ac.createStereoPanner();
      o.type = "triangle"; p.pan.value = 0.2; lp.type = "lowpass"; lp.frequency.value = 900;
      o.frequency.setValueAtTime(f * 0.7, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.06);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.35 * v, t + 0.012); g.gain.setTargetAtTime(0, t + 0.03, 0.12);
      o.connect(lp); lp.connect(g); g.connect(p); p.connect(k.vol); o.start(t); o.stop(t + 0.8);
      o.onended = () => { try { p.disconnect(); } catch {} };
    };
    const claps = (k, ac, t, v) => {   // a few people clapping, never quite together
      for (let c = 0; c < 3; c++) {
        const a = Math.max(t, ac.currentTime) + Math.random() * 0.018, n = ac.createBufferSource(), bp = ac.createBiquadFilter(), g = ac.createGain(), p = ac.createStereoPanner();
        n.buffer = noiseBuf(ac); bp.type = "bandpass"; bp.frequency.value = 1000 + Math.random() * 600; bp.Q.value = 1.4; p.pan.value = (Math.random() * 2 - 1) * 0.6;
        g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(0.25 * v, a + 0.001); g.gain.setTargetAtTime(0, a + 0.001, 0.025);
        n.connect(bp); bp.connect(g); g.connect(p); p.connect(k.vol); p.connect(k.roomSend);
        n.start(a, Math.random() * 1.5, 0.15);
        n.onended = () => { try { p.disconnect(); } catch {} };
      }
    };
    const hey = (k, ac, t) => {   // the circle shouting "hey!": a few voices on an "eh", falling, kept back
      for (let c = 0; c < 4; c++) {
        const a = Math.max(t, ac.currentTime) + Math.random() * 0.03, f = 150 + Math.random() * 150, o = ac.createOscillator(), g = ac.createGain(), p = ac.createStereoPanner();
        o.type = "sawtooth"; o.frequency.setValueAtTime(f * 1.12, a); o.frequency.exponentialRampToValueAtTime(f * 0.85, a + 0.28);
        p.pan.value = (Math.random() * 2 - 1) * 0.7;
        g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(0.05, a + 0.03); g.gain.setValueAtTime(0.05, a + 0.15); g.gain.linearRampToValueAtTime(0, a + 0.3);
        for (const [ff, q, lv] of [[580, 5, 1], [1800, 8, 0.6], [2600, 9, 0.3]]) {
          const bp = ac.createBiquadFilter(), bg = ac.createGain(); bp.type = "bandpass"; bp.frequency.value = ff; bp.Q.value = q; bg.gain.value = lv * 2;
          o.connect(bp); bp.connect(bg); bg.connect(g);
        }
        g.connect(p); p.connect(k.vol); p.connect(k.roomSend);
        o.start(a); o.stop(a + 0.32);
        o.onended = () => { try { p.disconnect(); } catch {} };
      }
    };
    const circleStep = (K0, ac, i, bar, t, sd, st) => {
      const { kit } = K0, calm = energy < 0.25, on = fc.on;
      if (i === 0 && bar % 4 === 0) {
        const want = calm ? 2 : Math.min(7, 2 + Math.round(energy * 6));
        const out = CIRCLE_ORDER.filter(x => !on.has(x)), inn = [...on].filter(x => x !== "dunun");
        const any = a => a[Math.floor(Math.random() * a.length)];
        if (on.size < want && out.length) on.add(Math.random() < 0.6 ? out[0] : any(out));
        else if (on.size > want && inn.length) on.delete(any(inn));
        else if (Math.random() < 0.3 && out.length && inn.length) { on.delete(any(inn)); on.add(any(out)); }
      }
      const tt = () => t + (i % 2 ? 0.12 * sd : 0) + (Math.random() - 0.5) * 0.01, vv = v => v + (Math.random() - 0.5) * 24;
      const hd = (note, v) => handDrum(K0, ac, note, vv(v), tt(), v > 95);
      const roll = bar % 4 === 3 && i >= 8 && on.size >= 4;
      if (on.has("dunun") && CIRCLE.dunun[i]) hd("dunun", CIRCLE.dunun[i] * (calm ? 0.8 : 1));
      if (roll) { if (i % 2 === 0 || i >= 12) hd("djembe-s", 70 + (i - 8) * 6); }   // the lead djembe's call
      else if (on.has("dj1") && CIRCLE.dj1[i]) { const [n, v] = DJ[CIRCLE.dj1[i]]; hd(n, v); }
      if (on.has("dj2") && CIRCLE.dj2[i]) { const [n, v] = DJ[CIRCLE.dj2[i]]; hd(n.replace("djembe", "djembe2"), v * 0.85); }
      if (on.has("udu") && CIRCLE.udu[i] && lastBase?.length) {
        const d = CIRCLE.udu[i];
        udu(K0, ac, tt(), scaleHz(st, d === "5" ? Math.round(lastBase.length * 4 / 7) : d === "lo" ? -1 : 0, 48), vv(90) / 127);
      }
      if (on.has("sticks") && CIRCLE.sticks[i] && !roll) sticks(K0, ac, tt(), vv(70) / 127);
      if (on.has("shaker")) kit.start({ note: "cabasa", velocity: Math.max(1, Math.round(vv(i % 4 === 0 ? 48 : i % 2 ? 22 : 34))), time: tt() });
      if (on.has("claps") && !calm && (i === 4 || i === 12)) claps(K0, ac, tt(), vv(80) / 127);
      if (bar % 8 === 7 && i === 12 && energy > 0.65) hey(K0, ac, t);
    };
    // Tabla, one matra per 16th: the teental theka, dayan tuned to Sa (folded
    // into 200-400 Hz), the bayan two octaves down (70-140 Hz). Every 8 bars a
    // tihai: ti-ra-ki-ta-dha three times, the third dha landing on the next sam,
    // with a soft ge in the spare 16th before it so the pulse never drops out.
    // Bar 4 of 8 (and now and then bar 6) is a tarang bar: the dayan plays the
    // scale while the bayan keeps the claps. Calm plays it softer and leaves the
    // ge's wrist alone; tension adds ti-ra-ki-ta flourishes (32nds) and pushes
    // the bayan up on the claps. ±10 velocity, ±4 ms.
    const tb = { tarang: null, thin: 0 };
    const tablaSa = (st) => {   // the MIDI base putting Sa in 200-400 Hz
      let b = 48;
      const hz = b2 => st.aRef * 2 ** ((b2 + OFFS[st.rootIdx] - 69) / 12);
      while (hz(b) < 200) b += 12;
      while (hz(b) >= 400) b -= 12;
      return { b, f: hz(b) };
    };
    // Each stroke is built once per take at a reference pitch (dayan 283 Hz,
    // the middle of its 200-400 range, and an octave up for tarang; bayan
    // 99 Hz) and retuned by playback rate, like a sampler: never more than
    // half an octave. Building one takes ~25 ms, too long for the beat clock
    // (it schedules only 120 ms ahead; building on the hit made dha skip), so
    // they're built in the background, one every 30 ms, the first time the
    // tabla plays. A stroke not built yet sits out (the beat fades in anyway).
    // Buffers outlive their context, so the 2-minute swap keeps them and no
    // stroke sits out there.
    const TABLA_REF = { dayan: [283, 566], bayan: [99] };
    const TABLA_WARM = [["ge", 99], ["na", 283], ["tin", 283], ["ti", 283], ["ke", 99], ["tun", 283], ["na", 566], ["tin", 566]];
    const tablaWarm = (k, ac) => {
      if (k.tabla) return;
      if (TABLA_BUILT.sr === ac.sampleRate) { k.tabla = TABLA_BUILT.bufs; return; }
      const bufs = k.tabla = new Map(), q = [...TABLA_WARM, ...TABLA_WARM];   // two takes each
      TABLA_BUILT.sr = ac.sampleRate; TABLA_BUILT.bufs = bufs;
      const step = () => {
        const [s, ref] = q.shift(), key = s + ":" + ref;
        if (!bufs.has(key)) bufs.set(key, []);
        bufs.get(key).push(makeTabla(ac, ref, TABLA_STROKES[s]));
        if (q.length) setTimeout(step, 30);
      };
      step();
    };
    const tabla = (k, ac, stroke, f, v, t, glide) => {
      const d = TABLA_STROKES[stroke];
      tablaWarm(k, ac);
      const refs = TABLA_REF[TABLA_BAYAN.has(stroke) ? "bayan" : "dayan"];
      let ref = refs[0];
      for (const r of refs) if (Math.abs(Math.log(f / r)) < Math.abs(Math.log(f / ref)) && k.tabla.has(stroke + ":" + r)) ref = r;
      const takes = k.tabla.get(stroke + ":" + ref);
      if (!takes) return;
      const rate = f / ref;
      t = Math.max(t, ac.currentTime);
      // One skin per drum: this stroke's fingers mute what's still ringing
      // (dha's na and ge each damp their own drum)
      const drum = TABLA_BAYAN.has(stroke) ? "bayan" : "dayan";
      if (!k.tablaLast) k.tablaLast = {};
      const prev = k.tablaLast[drum];
      if (prev && prev.end > t) {
        prev.g.gain.setTargetAtTime(prev.lvl * d.damp, t, 0.008);
        prev.src.playbackRate.cancelScheduledValues(t);   // a muted bayan stops gliding
      }
      const src = ac.createBufferSource(), g = ac.createGain(), p = ac.createStereoPanner(), rs = ac.createGain();
      src.buffer = takes[Math.floor(Math.random() * takes.length)];
      src.playbackRate.setValueAtTime(rate * (0.997 + Math.random() * 0.006), t);
      if (glide) src.playbackRate.linearRampToValueAtTime(rate * glide, t + 0.22);   // the wrist pressing the bayan's skin
      const lvl = 0.75 * d.g * Math.pow(Math.min(127, Math.max(1, v)) / 127, 1.6);
      g.gain.setValueAtTime(lvl, t);
      p.pan.value = drum === "bayan" ? -0.2 : 0.2;
      // A little of the room always (a tabla is a close, roomy sound), more when hit hard
      rs.gain.value = v > 95 ? 1 : 0.35;
      src.connect(g); g.connect(p); p.connect(k.vol); p.connect(rs); rs.connect(k.roomSend);
      src.start(t);
      k.tablaLast[drum] = { src, g, lvl, end: t + src.buffer.duration / rate };
      src.onended = () => { try { p.disconnect(); rs.disconnect(); } catch {} };
    };
    const tablaStep = (K0, ac, i, bar, t, sd, st) => {
      const calm = energy < 0.25, tense = energy > 0.6;
      // Auto's rest thins the tabla out over a few bars and back instead of silencing it:
      // the odd 16ths go first, then the even ones, the beats keep on, softer
      const resting = beatRestRef.current && Date.now() < beatRestRef.current;
      tb.thin += ((resting ? 1 : 0) - tb.thin) * 0.02;
      const th = tb.thin, full = th < 0.2;
      if (i % 4 && th > (i % 2 ? 0.33 : 0.66)) return;
      // Calm eases it softer as the energy falls, rather than a step at one level
      const soft = (0.8 + 0.2 * Math.min(1, energy / 0.4)) * (1 - 0.4 * th);
      const vv = v => (v + (Math.random() - 0.5) * 20) * soft, tt = () => t + (Math.random() - 0.5) * 0.008;
      const { b, f } = tablaSa(st), fb = f / 4 < 70 ? f / 2 : f / 4;
      const bol = (name, v, at = tt(), glide = 0) => {
        for (const s of BOLS[name]) tabla(K0, ac, s, TABLA_BAYAN.has(s) ? fb : f, s === "ge" ? v * 0.95 : v, at, s === "ge" ? glide : 0);
      };
      const tali = i === 0 || i === 4 || i === 12;
      const lift = !calm && tali && Math.random() < (tense ? 0.6 : 0.25) ? 1.06 + Math.random() * 0.06 : 0;
      // Tihai into the next sam
      if (full && bar % 8 === 7 && i >= 1) {
        if (i === 1) { bol("ge", vv(66)); return; }
        const k = (i - 2) % 5, rep = Math.floor((i - 2) / 5);
        // The finger strokes are quiet and dry: played harder, so the line holds up against the
        // theka, with a soft ge under each phrase so the low drum doesn't vanish for the bar
        bol(["ti", "ra", "ki", "ta", "dha"][k], [92, 88, 92, 78, 100][k] + rep * 8);
        if (k === 0 || k === 2) bol("ge", vv(62));
        return;
      }
      // Tarang: the dayan sings the scale
      if (i === 0) tb.tarang = full && lastBase?.length && (bar % 8 === 3 || (bar % 8 === 5 && Math.random() < 0.3))
        ? TARANG[Math.floor(Math.random() * TARANG.length)] : null;
      if (tb.tarang) {
        tabla(K0, ac, i % 2 ? "tin" : "na", scaleHz(st, tb.tarang[i], b), vv(i % 4 === 0 ? 94 : 78), tt());
        // The claps, and a soft ge between them so the floor stays under the scale
        if (tali) tabla(K0, ac, "ge", fb, vv(84), tt(), lift);
        else if (i % 2 === 0) tabla(K0, ac, "ge", fb, vv(62), tt());
        return;
      }
      const name = TEENTAL[i];
      bol(name, vv(i === 0 ? 112 : tali ? 98 : i === 8 ? 90 : 76), tt(), lift);
      // Tension: a ti-ra-ki-ta flourish in 32nds leading back to the claps
      if (full && tense && (i === 3 || i === 11 || i === 15) && Math.random() < 0.35)
        ["ti", "ra", "ki", "ta"].forEach((s, j) => j && bol(s, vv(58 + j * 6), t + j * sd / 4));
    };
    // A synthesized hand drum through the kit's volume, distance and fade; to
    // the room too (like the snare) when it's played hard
    const handDrum = (k, ac, note, v, t, room) => {
      const d = HAND_DRUMS[note];
      if (!k.hand) k.hand = {};
      const takes = k.hand[note] || (k.hand[note] = [0, 1, 2].map(() => makeHandDrum(ac, d)));
      const src = ac.createBufferSource(), g = ac.createGain(), p = ac.createStereoPanner();
      src.buffer = takes[Math.floor(Math.random() * takes.length)];
      src.playbackRate.value = 0.99 + Math.random() * 0.02;
      g.gain.value = 0.75 * (d.g ?? 1) * Math.pow(Math.min(127, v) / 127, 1.6);
      p.pan.value = d.pan;
      src.connect(g); g.connect(p); p.connect(k.vol);
      if (room) p.connect(k.roomSend);
      src.start(Math.max(t, ac.currentTime));
      src.onended = () => { try { p.disconnect(); } catch {} };
    };
    // Ocean (the ocean "beat"): no drums, on its own clock rather than the bar.
    // Waves roll in every 5-9 s (further apart when calm), overlapping so the
    // wash never stops; gulls call in clusters now and then, their cries tuned
    // to the scale (a rise to a scale note, a fall to one a few steps below),
    // far off and rarer when calm; a buoy bell offshore rings the root as it
    // rocks, now and then twice as it swings back.
    const oc = { wave: 0, gull: 0, bell: 0, pan: 0.45 };
    // The layer's bus (per context): dry to the master, a send to the reverb,
    // both through one fade so the sea comes and goes with the world
    const getOceanBus = (ac) => {
      if (ac.__ocean) return ac.__ocean;
      const fade = ac.createGain(), fadeRoom = ac.createGain(), vol = ac.createGain(), roomSend = ac.createGain();
      fade.gain.value = 0; fadeRoom.gain.value = 0; roomSend.gain.value = 0.35;
      vol.connect(fade); fade.connect(masterOut(ac));
      roomSend.connect(fadeRoom); fadeRoom.connect(getOrCreateReverb(ac).convolver);
      return (ac.__ocean = { vol, roomSend, fade, fadeRoom, on: false });
    };
    let oceanAc = null;
    const oceanLoop = () => {
      try {
        const ocean = isOcean(stRef.current), jungle = isJungle(stRef.current), thunder = isThunder(stRef.current), cave = isCave(stRef.current), temple = isTemple(stRef.current), arctic = isArctic(stRef.current), mountain = isMountain(stRef.current), fire = isFire(stRef.current), want = ocean || jungle || thunder || cave || temple || arctic || mountain || fire;
        if (!fire && fr.bed) fireBedStop();
        if (!mountain && mt.bed) mountainBedStop();
        if (!arctic && ar.bed) arcticBedStop();
        if (!temple && tp.bed) templeBedStop();
        if (!cave && cv.bed) caveBedStop();
        if (!jungle && jg.bed) jungleBedStop();
        if (!thunder && th.bed) thunderBedStop();
        if (want || oceanAc?.__ocean?.on) {
          const ac = getCtx();
          if (oceanAc && oceanAc !== ac && oceanAc.__ocean?.on) oceanAc.__ocean.on = false;
          oceanAc = ac;
          const bus = getOceanBus(ac);
          if (bus.on !== want) {
            bus.on = want;
            for (const g of [bus.fade, bus.fadeRoom]) {
              g.gain.cancelScheduledValues(ac.currentTime); g.gain.setValueAtTime(g.gain.value, ac.currentTime);
              g.gain.linearRampToValueAtTime(want ? 1 : 0, ac.currentTime + (want ? 3 : 5));
            }
          }
          if (ocean) oceanStep(bus, ac, ac.currentTime + 0.1, stRef.current);
          if (jungle) jungleStep(bus, ac, ac.currentTime + 0.1, stRef.current);
          if (thunder) thunderStep(bus, ac, ac.currentTime + 0.1, stRef.current);
          if (cave) caveStep(bus, ac, ac.currentTime + 0.1, stRef.current);
          if (temple) templeStep(bus, ac, ac.currentTime + 0.1, stRef.current);
          if (arctic) arcticStep(bus, ac, ac.currentTime + 0.1, stRef.current);
          if (mountain) mountainStep(bus, ac, ac.currentTime + 0.1, stRef.current);
          if (fire) fireStep(bus, ac, ac.currentTime + 0.1, stRef.current);
        }
      } catch (e) { console.error("ambience:", e); }
      oceanT = setTimeout(oceanLoop, 100);
    };
    const oceanWave = (K0, ac, t, calm) => {
      if (!K0.waves) K0.waves = [];
      if (K0.waves.length < 6) { const size = Math.random(); K0.waves.push({ buf: makeWave(ac, 8 + Math.random() * 6, size), size }); }
      const w = K0.waves[Math.floor(Math.random() * K0.waves.length)];
      const src = ac.createBufferSource(), g = ac.createGain();
      src.buffer = w.buf; src.playbackRate.value = 0.9 + Math.random() * 0.18;
      g.gain.value = 0.36 * (0.6 + 0.4 * w.size) * (calm ? 0.8 : 1);
      src.connect(g); g.connect(K0.vol); src.start(t);
      src.onended = () => { try { g.disconnect(); } catch {} };
    };
    const gullCry = (K0, ac, t, hi, lo, far, pan, len) => {
      const o = ac.createOscillator(), am = ac.createOscillator(), amG = ac.createGain(), r = ac.createGain(), g = ac.createGain();
      const bp = ac.createBiquadFilter(), lp = ac.createBiquadFilter(), p = ac.createStereoPanner();
      o.type = "sawtooth"; bp.type = "bandpass"; bp.frequency.value = hi * 2; bp.Q.value = 1.2;
      lp.type = "lowpass"; lp.frequency.value = far ? 1800 : 3000; p.pan.value = pan;
      o.frequency.setValueAtTime(lo * 1.06, t);
      o.frequency.exponentialRampToValueAtTime(hi, t + Math.min(0.07, len * 0.25));
      o.frequency.setValueAtTime(hi, t + len * 0.35);
      o.frequency.exponentialRampToValueAtTime(lo, t + len);
      am.frequency.value = 70 + Math.random() * 40; amG.gain.value = 0.35; r.gain.value = 1;   // the rasp
      am.connect(amG); amG.connect(r.gain);
      const v = far ? 0.035 : 0.07;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.03);
      g.gain.setValueAtTime(v, t + len * 0.5); g.gain.linearRampToValueAtTime(0, t + len);
      o.connect(r); r.connect(bp); bp.connect(lp); lp.connect(g); g.connect(p); p.connect(K0.vol); p.connect(K0.roomSend);
      for (const x of [o, am]) { x.start(t); x.stop(t + len + 0.05); }
      o.onended = () => { try { p.disconnect(); g.disconnect(); } catch {} };
    };
    const gullCluster = (K0, ac, t, st, calm) => {
      const base = lastBase;
      if (!base || !base.length) return;
      const L = base.length, R = OFFS[st.rootIdx], mf = m => st.aRef * 2 ** ((m - 69) / 12);
      const birds = 1 + Math.floor(Math.random() * (calm ? 2 : 3));
      for (let b = 0; b < birds; b++) {
        const far = calm || Math.random() < 0.5, pan = (Math.random() * 2 - 1) * 0.8;
        const d = Math.floor(Math.random() * L), dl = d - 2 - Math.floor(Math.random() * 2);
        const hiS = base[d], loS = base[((dl % L) + L) % L] - (dl < 0 ? 12 : 0);
        const sh = 72 + R + hiS > 83 ? -12 : 0, hi = mf(72 + R + hiS + sh), lo = mf(72 + R + loS + sh);
        const calls = 2 + Math.floor(Math.random() * 4);
        for (let c = 0; c < calls; c++) {
          const len = c === 0 ? 0.4 + Math.random() * 0.15 : 0.18 + Math.random() * 0.12;
          gullCry(K0, ac, t, hi * (c ? 0.97 + Math.random() * 0.03 : 1), lo, far, pan, len);
          t += len + 0.1 + Math.random() * 0.15;
        }
        t += 0.8 + Math.random() * 2.2;
      }
    };
    const BELL = [[0.5, 0.25, 5], [1, 1, 3.5], [1.19, 0.4, 2.5], [1.5, 0.25, 2], [2, 0.45, 1.6], [2.52, 0.15, 1], [3.01, 0.1, 0.8]];   // ratio, level, decay (s)
    const buoyBell = (K0, ac, t, f, v) => {
      const g = ac.createGain(), lp = ac.createBiquadFilter(), p = ac.createStereoPanner();
      lp.type = "lowpass"; lp.frequency.value = 2500; p.pan.value = oc.pan; g.gain.value = v;
      g.connect(lp); lp.connect(p); p.connect(K0.vol); p.connect(K0.roomSend);
      for (const [r, a, d] of BELL) {
        const o = ac.createOscillator(), og = ac.createGain();
        o.frequency.value = f * r * (1 + (Math.random() - 0.5) * 0.002);
        og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(a, t + 0.004); og.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(og); og.connect(g); o.start(t); o.stop(t + d + 0.05);
        o.onended = () => { try { og.disconnect(); } catch {} };
      }
      setTimeout(() => { try { p.disconnect(); } catch {} }, (t - ac.currentTime + 6) * 1000);
    };
    const oceanStep = (K0, ac, t, st) => {
      const calm = !!JOURNEYS[journeyRef.current?.id]?.endless || energy < 0.3;
      if (oc.wave - t > 30 || oc.gull - t > 90 || oc.bell - t > 60) { oc.wave = 0; oc.gull = 0; oc.bell = 0; }   // a fresh clock: start over
      if (t >= oc.wave) { oceanWave(K0, ac, t, calm); oc.wave = t + (calm ? 6.5 : 5) + Math.random() * 3.5; }
      if (!oc.gull) oc.gull = t + 4 + Math.random() * 6;
      else if (t >= oc.gull) { gullCluster(K0, ac, t, st, calm); oc.gull = t + (calm ? 25 + Math.random() * 35 : 12 + Math.random() * 23); }
      if (!oc.bell) oc.bell = t + 6 + Math.random() * 8;
      else if (t >= oc.bell) {
        const f = st.aRef * 2 ** ((60 + OFFS[st.rootIdx] - 69) / 12), v = 0.08 + Math.random() * 0.04;
        buoyBell(K0, ac, t, f, v);
        if (Math.random() < 0.35) buoyBell(K0, ac, t + 1.1 + Math.random() * 0.7, f, v * 0.6);
        oc.bell = t + 9 + Math.random() * 13;
      }
    };
    // Jungle (its world): a bed of insects (two cicada buzzes, band-passed
    // noise pulsing at ~40 Hz, swelling slowly) and leaves (low noise, gusting),
    // on while the world is; over it, on their own clocks: howler monkeys far
    // off (a growling roar, vowels opening and closing, on the root), a
    // gibbon-style song (hoots climbing the scale, faster and faster, to two
    // long falling whoops; now and then another answers), birds whistling
    // short phrases on scale notes, frogs croaking. Calm (or Endless) = night:
    // more insects and frogs, fewer monkeys.
    const jg = { bed: null, howl: 0, gib: 0, bird: 0, frog: 0 };
    const noiseBuf = ac => ac.__noise || (ac.__noise = (() => {
      const b = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      return b;
    })());
    const jungleBedStart = (bus, ac) => {
      const out = ac.createGain(), nodes = [], t = ac.currentTime;
      out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(1, t + 4); out.connect(bus.vol);
      const lfo = (f, depth, param) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; g.gain.value = depth; o.connect(g); g.connect(param); nodes.push(o); return o; };
      for (const [f, am, pan, lvl] of [[4200, 43, -0.5, 0.05], [3300, 37, 0.45, 0.04]]) {
        const n = ac.createBufferSource(); n.buffer = noiseBuf(ac); n.loop = true; n.loopStart = Math.random();
        const bp = ac.createBiquadFilter(), lp = ac.createBiquadFilter(), a = ac.createGain(), sw = ac.createGain(), p = ac.createStereoPanner();
        bp.type = "bandpass"; bp.frequency.value = f; bp.Q.value = 3; lp.type = "lowpass"; lp.frequency.value = 5000;
        a.gain.value = 0.5; lfo(am, 0.5, a.gain);
        sw.gain.value = lvl; lfo(0.05 + Math.random() * 0.05, lvl * 0.7, sw.gain);
        p.pan.value = pan;
        n.connect(bp); bp.connect(a); a.connect(sw); sw.connect(lp); lp.connect(p); p.connect(out); nodes.push(n);
      }
      const n = ac.createBufferSource(); n.buffer = noiseBuf(ac); n.loop = true;
      const lp = ac.createBiquadFilter(), g = ac.createGain(); lp.type = "lowpass"; lp.frequency.value = 500;
      g.gain.value = 0.05; lfo(0.11, 0.035, g.gain);
      n.connect(lp); lp.connect(g); g.connect(out); nodes.push(n);
      nodes.forEach(x => x.start(t));
      return { ac, out, nodes };
    };
    const jungleBedStop = () => {
      const b = jg.bed; jg.bed = null;
      if (!b) return;
      const t = b.ac.currentTime;
      b.out.gain.cancelScheduledValues(t); b.out.gain.setValueAtTime(b.out.gain.value, t); b.out.gain.linearRampToValueAtTime(0, t + 4);
      b.nodes.forEach(x => { try { x.stop(t + 4.2); } catch {} });
      setTimeout(() => { try { b.out.disconnect(); } catch {} }, 4500);
    };
    // A scale note: degree (may run past the octave) above a base MIDI note
    const scaleHz = (st, deg, base) => {
      const L = lastBase.length, m = base + OFFS[st.rootIdx] + lastBase[((deg % L) + L) % L] + 12 * Math.floor(deg / L);
      return st.aRef * 2 ** ((m - 69) / 12);
    };
    const voice = (bus, ac, t, type, pan, lpHz, room) => {
      const o = ac.createOscillator(), g = ac.createGain(), lp = ac.createBiquadFilter(), p = ac.createStereoPanner();
      o.type = type; lp.type = "lowpass"; lp.frequency.value = lpHz; p.pan.value = pan; g.gain.value = 0;
      o.connect(lp); lp.connect(g); g.connect(p); p.connect(bus.vol); if (room) p.connect(bus.roomSend);
      o.onended = () => { try { p.disconnect(); g.disconnect(); } catch {} };
      return { o, g, f: o.frequency };
    };
    const howler = (bus, ac, t, st) => {
      // One to three monkeys, a few seconds each, overlapping; the roar on the root (low)
      const n = 1 + Math.floor(Math.random() * 3);
      for (let k = 0; k < n; k++, t += 1 + Math.random() * 2.5) {
        const f = scaleHz(st, k === 1 ? 2 : 0, 36) * (0.98 + Math.random() * 0.04), pan = (Math.random() * 2 - 1) * 0.7;
        const swells = 3 + Math.floor(Math.random() * 4), sl = 0.5 + Math.random() * 0.4, end = t + swells * sl;
        const o = ac.createOscillator(), nz = ac.createBufferSource(), nzG = ac.createGain(), mix = ac.createGain(), am = ac.createOscillator(), amG = ac.createGain();
        const bp = ac.createBiquadFilter(), lp = ac.createBiquadFilter(), g = ac.createGain(), p = ac.createStereoPanner();
        o.type = "sawtooth"; o.frequency.value = f; nz.buffer = noiseBuf(ac); nz.loop = true; nzG.gain.value = 0.3;
        am.frequency.value = 25 + Math.random() * 10; amG.gain.value = 0.4; mix.gain.value = 1;   // the growl
        bp.type = "bandpass"; bp.Q.value = 3; lp.type = "lowpass"; lp.frequency.value = 1600; p.pan.value = pan;
        o.connect(mix); nz.connect(nzG); nzG.connect(mix); am.connect(amG); amG.connect(mix.gain);
        mix.connect(bp); bp.connect(lp); lp.connect(g); g.connect(p); p.connect(bus.vol); p.connect(bus.roomSend);
        g.gain.setValueAtTime(0, t); bp.frequency.setValueAtTime(400, t);
        for (let w = 0; w < swells; w++) {   // oo-AH, oo-AH: louder and brighter in the middle of each swell
          const a = t + w * sl, v = 0.05 * (0.7 + 0.3 * Math.sin(Math.PI * (w + 0.5) / swells));
          g.gain.linearRampToValueAtTime(v, a + sl * 0.5); g.gain.linearRampToValueAtTime(v * 0.25, a + sl);
          bp.frequency.linearRampToValueAtTime(850, a + sl * 0.5); bp.frequency.linearRampToValueAtTime(420, a + sl);
        }
        g.gain.linearRampToValueAtTime(0, end + 0.2);
        for (const x of [o, nz, am]) { x.start(t); x.stop(end + 0.3); }
        o.onended = () => { try { p.disconnect(); mix.disconnect(); } catch {} };
      }
    };
    const gibbon = (bus, ac, t, st, answer) => {
      // Hoots climbing the scale, each sliding up into its note, closer and
      // closer together, then two long whoops falling a few steps
      const pan = (Math.random() * 2 - 1) * 0.8, far = answer || Math.random() < 0.4, lv = far ? 0.03 : 0.05;
      const hoots = 5 + Math.floor(Math.random() * 5), L = lastBase.length;
      let gap = 0.45, d = Math.floor(Math.random() * 3);
      for (let h = 0; h < hoots; h++, t += gap, gap = Math.max(0.15, gap * 0.85)) {
        const f = scaleHz(st, d + Math.floor(h * 0.6), 72), len = Math.min(gap * 0.8, 0.28);
        const v = voice(bus, ac, t, "triangle", pan, far ? 1600 : 2400, true);
        v.f.setValueAtTime(f * 0.88, t); v.f.exponentialRampToValueAtTime(f, t + len * 0.6); v.f.exponentialRampToValueAtTime(f * 0.97, t + len);
        const a = lv * (0.5 + 0.5 * h / hoots);
        v.g.gain.setValueAtTime(0, t); v.g.gain.linearRampToValueAtTime(a, t + 0.03); v.g.gain.linearRampToValueAtTime(0, t + len);
        v.o.start(t); v.o.stop(t + len + 0.05);
      }
      const top = d + Math.floor(hoots * 0.6);
      for (let w = 0; w < 2; w++, t += 0.9) {
        const hi = scaleHz(st, top + 1, 72), lo = scaleHz(st, top - 2 - Math.min(L - 1, 1), 72);
        const v = voice(bus, ac, t, "triangle", pan, far ? 1600 : 2400, true);
        v.f.setValueAtTime(lo, t); v.f.exponentialRampToValueAtTime(hi, t + 0.18); v.f.exponentialRampToValueAtTime(lo, t + 0.75);
        v.g.gain.setValueAtTime(0, t); v.g.gain.linearRampToValueAtTime(lv * 1.1, t + 0.1); v.g.gain.linearRampToValueAtTime(0, t + 0.78);
        v.o.start(t); v.o.stop(t + 0.82);
      }
      if (!answer && Math.random() < 0.4) gibbon(bus, ac, t + 1 + Math.random() * 2, st, true);
    };
    const bird = (bus, ac, t, st) => {
      // A short whistled phrase on scale notes (a slide between each), or a trill
      const pan = (Math.random() * 2 - 1) * 0.9, n = 2 + Math.floor(Math.random() * 4);
      let d = Math.floor(Math.random() * lastBase.length);
      const v = voice(bus, ac, t, "sine", pan, 3500, true), trill = Math.random() < 0.3;
      v.f.setValueAtTime(scaleHz(st, d, 84), t);
      if (trill) { const o = ac.createOscillator(), og = ac.createGain(); o.frequency.value = 22 + Math.random() * 8; og.gain.value = 120; o.connect(og); og.connect(v.f); o.start(t); o.stop(t + n * 0.14 + 0.1); }
      for (let k = 0; k < n; k++) {
        const a = t + k * 0.14, f = scaleHz(st, d, 84);
        v.f.exponentialRampToValueAtTime(f, a + 0.04);
        v.g.gain.linearRampToValueAtTime(0.02, a + 0.03); v.g.gain.linearRampToValueAtTime(trill ? 0.016 : 0.004, a + 0.12);
        d += Math.random() < 0.5 ? 1 : Math.random() < 0.5 ? -1 : 2;
      }
      v.g.gain.linearRampToValueAtTime(0, t + n * 0.14 + 0.05);
      v.o.start(t); v.o.stop(t + n * 0.14 + 0.1);
    };
    const frog = (bus, ac, t, st, f, pan) => {
      // Rib-bit: two quick pulse-train croaks, band-passed
      for (const [dt, len] of [[0, 0.07], [0.11, 0.09]]) {
        const v = voice(bus, ac, t + dt, "square", pan, 1400, false), am = ac.createOscillator(), amG = ac.createGain();
        v.f.value = f; am.type = "square"; am.frequency.value = 28; amG.gain.value = 0.02; am.connect(amG); amG.connect(v.g.gain);
        v.g.gain.setValueAtTime(0.025, t + dt); v.g.gain.setValueAtTime(0, t + dt + len);
        for (const x of [v.o, am]) { x.start(t + dt); x.stop(t + dt + len + 0.01); }
      }
    };
    const jungleStep = (bus, ac, t, st) => {
      if (!lastBase || !lastBase.length) return;
      const night = !!JOURNEYS[journeyRef.current?.id]?.endless || energy < 0.3;
      if (!jg.bed || jg.bed.ac !== ac) { jungleBedStop(); jg.bed = jungleBedStart(bus, ac); }
      if (jg.howl - t > 120 || jg.gib - t > 120 || jg.bird - t > 30 || jg.frog - t > 30) { jg.howl = jg.gib = jg.bird = jg.frog = 0; }   // a fresh clock
      if (!jg.howl) jg.howl = t + 8 + Math.random() * 12;
      else if (t >= jg.howl) { howler(bus, ac, t, st); jg.howl = t + (night ? 60 + Math.random() * 60 : 25 + Math.random() * 30); }
      if (!jg.gib) jg.gib = t + 3 + Math.random() * 6;
      else if (t >= jg.gib) { if (!night || Math.random() < 0.4) gibbon(bus, ac, t, st); jg.gib = t + 18 + Math.random() * 22; }
      if (!jg.bird) jg.bird = t + 1 + Math.random() * 3;
      else if (t >= jg.bird) { bird(bus, ac, t, st); jg.bird = t + (night ? 8 + Math.random() * 12 : 3 + Math.random() * 7); }
      if (!jg.frog) jg.frog = t + 2;
      else if (t >= jg.frog) {
        if (night || Math.random() < 0.5) frog(bus, ac, t, st, scaleHz(st, Math.floor(Math.random() * 3), 48), (Math.random() * 2 - 1) * 0.8);
        jg.frog = t + (night ? 0.8 + Math.random() * 1.6 : 2 + Math.random() * 4);
      }
    };
    // Thunderstorm (its world): rain (a hiss and a heavier body of noise),
    // drops landing close by, wind gusts whistling on scale notes, thunder.
    // Intensity follows the music's tension, eased over ~20 s: heavier rain,
    // more drops and gusts, thunder more often and closer; past ~0.75 a close
    // crack now and then, and the lead hushes for a breath after it. Endless
    // keeps it a gentle rain: no cracks, intensity held under 0.55.
    const th = { bed: null, I: 0.3, last: 0, thunder: 0, gust: 0, drop: 0, bird: 0, force: null };
    window.__chloeStorm = (I = null) => { th.force = I; return th.I; };   // console: hold the intensity (null = follow the music)
    const thunderBedStart = (bus, ac) => {
      const out = ac.createGain(), t = ac.currentTime, nodes = [];
      out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(1, t + 4); out.connect(bus.vol);
      const layer = (type, f, q) => {
        const n = ac.createBufferSource(), fl = ac.createBiquadFilter(), g = ac.createGain();
        n.buffer = noiseBuf(ac); n.loop = true; n.loopStart = Math.random(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
        g.gain.value = 0; n.connect(fl); fl.connect(g); g.connect(out); nodes.push(n); n.start(t);
        return g;
      };
      const hiss = layer("bandpass", 5000, 0.4), body = layer("lowpass", 1100, 0.5);
      const top = ac.createBiquadFilter(); top.type = "lowpass"; top.frequency.value = 7000;   // nothing piercing
      out.disconnect(); out.connect(top); top.connect(bus.vol);
      return { ac, out, nodes, hiss, body };
    };
    const thunderBedStop = () => {
      const b = th.bed; th.bed = null;
      if (!b) return;
      const t = b.ac.currentTime;
      b.out.gain.cancelScheduledValues(t); b.out.gain.setValueAtTime(b.out.gain.value, t); b.out.gain.linearRampToValueAtTime(0, t + 5);
      b.nodes.forEach(x => { try { x.stop(t + 5.2); } catch {} });
      setTimeout(() => { try { b.out.disconnect(); } catch {} }, 5500);
    };
    const thunderRoll = (bus, ac, t, st, close) => {
      const key = close ? "thClose" : "thFar";
      if (!bus[key]) bus[key] = [];
      if (bus[key].length < (close ? 3 : 4)) bus[key].push(makeThunder(ac, close ? 9 + Math.random() * 3 : 10 + Math.random() * 5, close));
      const src = ac.createBufferSource(), g = ac.createGain(), bp = ac.createBiquadFilter(), bg = ac.createGain();
      src.buffer = bus[key][Math.floor(Math.random() * bus[key].length)];
      src.playbackRate.value = 0.85 + Math.random() * 0.25;
      g.gain.value = close ? 0.5 : 0.22 + 0.2 * th.I;
      bp.type = "bandpass"; bp.frequency.value = st.aRef * 2 ** ((36 + OFFS[st.rootIdx] - 69) / 12); bp.Q.value = 6; bg.gain.value = 2.5;   // the rumble rings on the root
      src.connect(g); g.connect(bus.vol); src.connect(bp); bp.connect(bg); bg.connect(g); g.connect(bus.roomSend);
      src.start(t);
      src.onended = () => { try { g.disconnect(); bg.disconnect(); } catch {} };
      if (close) hushUntil = Date.now() + (t - ac.currentTime) * 1000 + 2500 + Math.random() * 1500;
    };
    const gust = (bus, ac, t, st) => {
      // A whoosh, and the whistle of it through a gap gliding between two scale notes
      const len = 4 + Math.random() * 4, pan = (Math.random() * 2 - 1) * 0.7, lv = 0.03 + 0.05 * th.I;
      const n = ac.createBufferSource(), lp = ac.createBiquadFilter(), g = ac.createGain(), bp = ac.createBiquadFilter(), wg = ac.createGain(), p = ac.createStereoPanner();
      n.buffer = noiseBuf(ac); n.loop = true; lp.type = "lowpass"; lp.frequency.setValueAtTime(300, t); lp.frequency.linearRampToValueAtTime(900 + 600 * th.I, t + len * 0.5); lp.frequency.linearRampToValueAtTime(300, t + len);
      const L = lastBase.length, d = Math.floor(Math.random() * L), f1 = scaleHz(st, d, 72), f2 = scaleHz(st, d + (Math.random() < 0.5 ? 1 : -1), 72);
      bp.type = "bandpass"; bp.Q.value = 25; bp.frequency.setValueAtTime(f1, t); bp.frequency.exponentialRampToValueAtTime(f2, t + len * 0.7);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lv, t + len * 0.45); g.gain.linearRampToValueAtTime(0, t + len);
      wg.gain.value = 2.2; p.pan.setValueAtTime(pan, t); p.pan.linearRampToValueAtTime(-pan * 0.5, t + len);
      n.connect(lp); lp.connect(g); n.connect(bp); bp.connect(wg); wg.connect(g); g.connect(p); p.connect(bus.vol); p.connect(bus.roomSend);
      n.start(t); n.stop(t + len + 0.05);
      n.onended = () => { try { p.disconnect(); } catch {} };
    };
    const drop = (bus, ac, t) => {
      // One drop close by: a tiny plip falling in pitch
      const o = ac.createOscillator(), g = ac.createGain(), p = ac.createStereoPanner(), f = 900 + Math.random() * 1400;
      o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.03);
      const v = 0.004 + Math.random() * 0.01;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      p.pan.value = (Math.random() * 2 - 1) * 0.9;
      o.connect(g); g.connect(p); p.connect(bus.vol); o.start(t); o.stop(t + 0.06);
      o.onended = () => { try { p.disconnect(); } catch {} };
    };
    const thunderStep = (bus, ac, t, st) => {
      if (!lastBase || !lastBase.length) return;
      const sleep = !!JOURNEYS[journeyRef.current?.id]?.endless;
      if (!th.bed || th.bed.ac !== ac) { thunderBedStop(); th.bed = thunderBedStart(bus, ac); }
      // Intensity: tension 0.15 → 0, 0.75 → 1, eased over ~20 s
      const dt = th.last && t > th.last ? Math.min(1, t - th.last) : 0; th.last = t;
      // Brain weather: calm = the busy mind is the storm; ride = the settled one is
      const bw = brainWxRef.current.busy, brain = st.weatherBrain !== "off" && bw != null ? (st.weatherBrain === "calm" ? bw : 1 - bw) : null;
      const target = th.force ?? Math.min(sleep ? 0.55 : 1, Math.max(brain != null ? 0.08 : 0.15, brain ?? (energy - 0.15) / 0.6));
      th.I += (target - th.I) * dt / (th.force != null ? 2 : 20);
      stormRef.current.I = th.I;
      if (th.I > 0.7) stormRef.current.peakAt = Date.now();
      const I = th.I, b = th.bed;
      b.hiss.gain.setTargetAtTime(0.05 + 0.12 * I, t, 1); b.body.gain.setTargetAtTime(0.06 + 0.16 * I, t, 1);
      if (th.thunder - t > 90 || th.gust - t > 60 || th.drop - t > 5) { th.thunder = th.gust = th.drop = 0; }   // a fresh clock
      if (!th.thunder) th.thunder = t + 4 + Math.random() * 8;
      else if (t >= th.thunder) {
        thunderRoll(bus, ac, t, st, !sleep && I > 0.75 && Math.random() < 0.35);
        th.thunder = t + (45 - 30 * I) * (0.6 + Math.random() * 0.8);
      }
      if (!th.gust) th.gust = t + 2 + Math.random() * 5;
      else if (t >= th.gust) { gust(bus, ac, t, st); th.gust = t + (25 - 15 * I) * (0.6 + Math.random() * 0.8); }
      // Calm it, and staying settled: a bird now and then, the storm passing
      if (brain != null && st.weatherBrain === "calm" && I < 0.25) {
        if (!th.bird || th.bird - t > 60) th.bird = t + 8 + Math.random() * 10;
        else if (t >= th.bird) { bird(bus, ac, t, st); th.bird = t + 12 + Math.random() * 18; }
      } else th.bird = 0;
      if (!th.drop) th.drop = t;
      while (th.drop <= t + 0.1) { drop(bus, ac, Math.max(t, th.drop)); th.drop += -Math.log(1 - Math.random()) / (2 + 10 * I); }
    };
    // Cave (its world): drip sources, 2-4 of them (fewer when calm), each on
    // its own scale degree at its own steady period (1.2-3.6 s, a little
    // jitter), so the drips phase against each other into a slow, shifting
    // melody; every ~40 s one may dry up and another start. Each drip is a
    // bubble's plink: a sine rising fast into its note and gone in ~90 ms,
    // dry, into the cave's echo (0.43 s, darkened) and the reverb. Under them
    // a bed: the wind's breath at the mouth (low noise, a narrow moan on the
    // root, both swelling slowly) and a faint stream; a deep boom far off now
    // and then.
    const cv = { bed: null, src: [], churn: 0, boom: 0, n: 3 };
    const caveEcho = (bus, ac) => {
      if (bus.echo) return bus.echo;
      const d = ac.createDelay(2), fb = ac.createGain(), lp = ac.createBiquadFilter(), out = ac.createGain();
      d.delayTime.value = 0.43; fb.gain.value = 0.42; lp.type = "lowpass"; lp.frequency.value = 1800; out.gain.value = 0.7;
      d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(out); out.connect(bus.vol); out.connect(bus.roomSend);
      return (bus.echo = d);
    };
    const caveBedStart = (bus, ac, st) => {
      const out = ac.createGain(), t = ac.currentTime, nodes = [];
      out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(1, t + 5); out.connect(bus.vol);
      const lfo = (f, depth, param) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; g.gain.value = depth; o.connect(g); g.connect(param); nodes.push(o); return o; };
      const layer = (type, f, q, lvl) => {
        const n = ac.createBufferSource(), fl = ac.createBiquadFilter(), g = ac.createGain();
        n.buffer = noiseBuf(ac); n.loop = true; n.loopStart = Math.random(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
        g.gain.value = lvl; n.connect(fl); fl.connect(g); g.connect(out); nodes.push(n);
        return { fl, g };
      };
      const wind = layer("lowpass", 320, 0.7, 0.1); lfo(0.05, 0.07, wind.g.gain);
      const moan = layer("bandpass", st.aRef * 2 ** ((43 + OFFS[st.rootIdx] - 69) / 12), 12, 0.5); lfo(0.035, 0.4, moan.g.gain);
      const stream = layer("bandpass", 1300, 1.2, 0.012); lfo(7, 0.008, stream.g.gain); lfo(0.09, 0.006, stream.g.gain);
      nodes.forEach(x => x.start(t));
      return { ac, out, nodes, moan };
    };
    const caveBedStop = () => {
      const b = cv.bed; cv.bed = null; cv.src = [];
      if (!b) return;
      const t = b.ac.currentTime;
      b.out.gain.cancelScheduledValues(t); b.out.gain.setValueAtTime(b.out.gain.value, t); b.out.gain.linearRampToValueAtTime(0, t + 5);
      b.nodes.forEach(x => { try { x.stop(t + 5.2); } catch {} });
      setTimeout(() => { try { b.out.disconnect(); } catch {} }, 5500);
    };
    const drip = (bus, ac, t, f, v, pan) => {
      const o = ac.createOscillator(), g = ac.createGain(), p = ac.createStereoPanner();
      o.frequency.setValueAtTime(f * 0.55, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.025);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.001); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      p.pan.value = pan;
      o.connect(g); g.connect(p); p.connect(bus.vol); p.connect(bus.roomSend); p.connect(caveEcho(bus, ac));
      o.start(t); o.stop(t + 0.1);
      o.onended = () => { try { p.disconnect(); } catch {} };
    };
    const caveBoom = (bus, ac, t, st) => {
      const o = ac.createOscillator(), g = ac.createGain(), f = st.aRef * 2 ** ((36 + OFFS[st.rootIdx] - 69) / 12);
      o.frequency.setValueAtTime(f * 1.3, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.15);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22, t + 0.03); g.gain.setTargetAtTime(0, t + 0.03, 0.5);
      o.connect(g); g.connect(bus.vol); g.connect(bus.roomSend); g.connect(caveEcho(bus, ac));
      o.start(t); o.stop(t + 3);
      o.onended = () => { try { g.disconnect(); } catch {} };
    };
    const newDrip = (t, calm) => ({
      deg: Math.floor(Math.random() * 7), up: Math.random() < 0.3, period: 1.2 + Math.random() * 2.4,
      next: t + Math.random() * 2, v: (calm ? 0.04 : 0.056) * (0.7 + Math.random() * 0.6), pan: (Math.random() * 2 - 1) * 0.8,
    });
    const caveStep = (bus, ac, t, st) => {
      if (!lastBase || !lastBase.length) return;
      const calm = !!JOURNEYS[journeyRef.current?.id]?.endless || energy < 0.3;
      if (!cv.bed || cv.bed.ac !== ac) { caveBedStop(); cv.bed = caveBedStart(bus, ac, st); cv.churn = cv.boom = 0; }
      cv.bed.moan.fl.frequency.setTargetAtTime(st.aRef * 2 ** ((43 + OFFS[st.rootIdx] - 69) / 12), t, 2);   // follows the key
      if (cv.churn - t > 90 || cv.boom - t > 150 || cv.src.some(d => d.next - t > 10)) { cv.src = []; cv.churn = cv.boom = 0; }   // a fresh clock
      if (!cv.churn) { cv.churn = t + 40; cv.n = (calm ? 2 : 3) + (Math.random() < 0.3 ? 1 : 0); }
      else if (t >= cv.churn) {
        if (Math.random() < 0.6) cv.src.splice(Math.floor(Math.random() * cv.src.length), 1);
        cv.churn = t + 30 + Math.random() * 30; cv.n = (calm ? 2 : 3) + (Math.random() < 0.3 ? 1 : 0);
      }
      while (cv.src.length < cv.n) cv.src.push(newDrip(t, calm));
      if (cv.src.length > cv.n) cv.src.length = cv.n;
      for (const d of cv.src) {
        if (t < d.next) continue;
        if (Math.random() > 0.08) drip(bus, ac, Math.max(t, d.next), scaleHz(st, d.deg, d.up ? 84 : 72), d.v, d.pan);   // now and then one doesn't fall
        d.next += d.period * (0.97 + Math.random() * 0.06);
        if (d.next < t) d.next = t + d.period;
      }
      if (!cv.boom) cv.boom = t + 25 + Math.random() * 30;
      else if (t >= cv.boom) { caveBoom(bus, ac, t, st); cv.boom = t + 40 + Math.random() * 60; }
    };
    // Temple (its world): singing bowls on scale notes (the root, its fifth
    // or third), struck with a soft mallet now and then, or sung (rubbed
    // around the rim: the tone swells in over a few seconds before it rings
    // out); each partial a pair a fraction of a Hz apart, the slow beating
    // ("wah-wah") of a real bowl. The great bell (bonsho) on the root two
    // octaves down every minute or so, a deep thud then a long hum. Wind
    // chimes far off in a gust now and then. Under it all, soft air.
    const tp = { bed: null, bowl: 0, bell: 0, chime: 0, breeze: 0, tam: 0, chimePan: 0 };
    const BOWL = [[1, 1, 1], [2.76, 0.45, 0.6], [5.4, 0.2, 0.35], [8.9, 0.07, 0.2]];   // ratio, level, decay share
    // dest: anything with vol + roomSend (the kit or the ambience bus)
    const bowl = (dest, ac, t, f, v, sung, ring = 1) => {
      t = Math.max(t, ac.currentTime);
      const g = ac.createGain(), p = ac.createStereoPanner(), T = (sung ? 14 : 10) * ring;
      g.gain.value = v; p.pan.value = (Math.random() * 2 - 1) * 0.5;
      g.connect(p); p.connect(dest.vol); p.connect(dest.roomSend);
      for (const [r, a, d] of BOWL) for (const beat of [-0.4, 0.4]) {
        const o = ac.createOscillator(), og = ac.createGain();
        o.frequency.value = f * r + beat * r;
        og.gain.setValueAtTime(0, t);
        if (sung) { og.gain.linearRampToValueAtTime(a * 0.5 * (r === 1 ? 1 : 0.4), t + 3 + Math.random() * 2); og.gain.setTargetAtTime(0, t + 5, T * d * 0.3); }
        else { og.gain.linearRampToValueAtTime(a * 0.5, t + 0.006); og.gain.setTargetAtTime(0, t + 0.006, T * d * 0.3); }
        o.connect(og); og.connect(g); o.start(t); o.stop(t + T + 6);
        o.onended = () => { try { og.disconnect(); } catch {} };
      }
      setTimeout(() => { try { p.disconnect(); } catch {} }, (t - ac.currentTime + T + 7) * 1000);
    };
    const bonsho = (bus, ac, t, st) => {
      const f = st.aRef * 2 ** ((36 + OFFS[st.rootIdx] - 69) / 12), g = ac.createGain(); g.gain.value = 0.16;
      g.connect(bus.vol); g.connect(bus.roomSend);
      for (const [r, a, d] of [[1, 1, 12], [2, 0.5, 8], [2.4, 0.3, 6], [3, 0.25, 5], [4.1, 0.12, 3]]) for (const beat of [-0.3, 0.3]) {
        const o = ac.createOscillator(), og = ac.createGain(); o.frequency.value = f * r + beat;
        og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(a * 0.5, t + 0.02); og.gain.setTargetAtTime(0, t + 0.02, d * 0.35);
        o.connect(og); og.connect(g); o.start(t); o.stop(t + d * 2);
        o.onended = () => { try { og.disconnect(); } catch {} };
      }
      const n = ac.createBufferSource(), lp = ac.createBiquadFilter(), ng = ac.createGain();   // the log striking it
      n.buffer = noiseBuf(ac); lp.type = "lowpass"; lp.frequency.value = 160;
      ng.gain.setValueAtTime(0.8, t); ng.gain.setTargetAtTime(0, t, 0.08);
      n.connect(lp); lp.connect(ng); ng.connect(g); n.start(t); n.stop(t + 0.6);
      setTimeout(() => { try { g.disconnect(); } catch {} }, (t - ac.currentTime + 26) * 1000);
    };
    // The temple's wind chime (the same tuned tubes as the Wind journey's), hanging off
    // to one side: a gust rings several, a breeze one now and then. While the Wind
    // journey's own chime is ringing, the temple leaves its chime to that one.
    tp.chimePan = (Math.random() < 0.5 ? -1 : 1) * (0.35 + 0.3 * Math.random());
    const windChiming = () => journeyRef.current?.id === "wind" && wind.chimes;
    const chimes = (bus, ac, t, st, n = 3 + Math.floor(Math.random() * 5)) => {
      if (windChiming()) return;
      const tubes = chimeTubes(st);
      for (let k = 0; k < n; k++) {
        const tube = Math.floor(Math.random() * tubes.length);
        chimeStrike(ac, tubes.at(tube), ((n > 1 ? 0.45 : 0.3) + 0.35 * Math.random()) * tubeVol(tube, tubes.length), tp.chimePan + (tube - 3) * 0.06, t + (n > 1 ? 2.5 * Math.pow(Math.random(), 1.5) : 0), bus.vol, bus.roomSend);
      }
    };
    const templeBedStart = (bus, ac) => {
      const out = ac.createGain(), t = ac.currentTime, n = ac.createBufferSource(), lp = ac.createBiquadFilter(), o = ac.createOscillator(), og = ac.createGain();
      out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(0.03, t + 5);
      n.buffer = noiseBuf(ac); n.loop = true; lp.type = "lowpass"; lp.frequency.value = 600;
      o.frequency.value = 0.06; og.gain.value = 0.015; o.connect(og); og.connect(out.gain);
      n.connect(lp); lp.connect(out); out.connect(bus.vol); n.start(t); o.start(t);
      return { ac, out, nodes: [n, o] };
    };
    const templeBedStop = () => {
      const b = tp.bed; tp.bed = null;
      if (!b) return;
      const t = b.ac.currentTime;
      b.out.gain.cancelScheduledValues(t); b.out.gain.setValueAtTime(b.out.gain.value, t); b.out.gain.linearRampToValueAtTime(0, t + 5);
      b.nodes.forEach(x => { try { x.stop(t + 5.2); } catch {} });
      setTimeout(() => { try { b.out.disconnect(); } catch {} }, 5500);
    };
    const templeStep = (bus, ac, t, st) => {
      if (!lastBase || !lastBase.length) return;
      if (!tp.bed || tp.bed.ac !== ac) { templeBedStop(); tp.bed = templeBedStart(bus, ac); tamBuffer(ac, st.aRef * 2 ** ((36 + OFFS[st.rootIdx] - 69) / 12)); }
      if (tp.bowl - t > 90 || tp.bell - t > 150 || tp.chime - t > 120 || tp.tam - t > 260) { tp.bowl = tp.bell = tp.chime = tp.tam = 0; }   // a fresh clock
      if (!tp.bowl) tp.bowl = t + 3 + Math.random() * 5;
      else if (t >= tp.bowl) {
        const L = lastBase.length, deg = [0, 0, Math.min(L - 1, Math.round(L * 4 / 7)), Math.min(L - 1, 2)][Math.floor(Math.random() * 4)];
        const sung = Math.random() < 0.35;
        bowl(bus, ac, t, scaleHz(st, deg, Math.random() < 0.5 ? 60 : 72), sung ? 0.05 : 0.07, sung);
        tp.bowl = t + 18 + Math.random() * 22;
      }
      if (!tp.bell) tp.bell = t + 20 + Math.random() * 20;
      else if (t >= tp.bell) { bonsho(bus, ac, t, st); tp.bell = t + 60 + Math.random() * 50; }
      // The tam-tam on the root, soft and far, every few minutes
      if (!tp.tam) tp.tam = t + 60 + Math.random() * 60;
      else if (t >= tp.tam) { synthNote(ac, st.aRef * 2 ** ((36 + OFFS[st.rootIdx] - 69) / 12), 0.16, "tamtam", st.timbre, 2, bus.roomSend, null, null, bus.vol, t); tp.tam = t + 120 + Math.random() * 120; }
      if (!tp.chime) tp.chime = t + 10 + Math.random() * 15;
      else if (t >= tp.chime) { chimes(bus, ac, t, st); tp.chime = t + 25 + Math.random() * 30; }
      if (!tp.breeze || tp.breeze - t > 60) tp.breeze = t + 6 + Math.random() * 10;
      else if (t >= tp.breeze) { chimes(bus, ac, t, st, 1); tp.breeze = t + 6 + Math.random() * 12; }
    };
    // Arctic (its world): a bed of wind across the ice (noise through a
    // band-pass that drifts, swelling) and a thin whistle on a scale note that
    // moves every so often. Over it: the ice singing (a crack's chirp, falling
    // fast from high to a scale note, echoing back off the sheet 2-4 times),
    // in little runs; a deep boom of the ice settling now and then; and,
    // rarely, wolves: 1-3 of them, each rising into its note, holding it with
    // a little waver and falling away, a scale third apart (a chord).
    const ar = { bed: null, sing: 0, boom: 0, wolf: 0, whistle: 0 };
    const arcticBedStart = (bus, ac) => {
      const out = ac.createGain(), t = ac.currentTime, nodes = [];
      out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(1, t + 5); out.connect(bus.vol);
      const lfo = (f, depth, param) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; g.gain.value = depth; o.connect(g); g.connect(param); nodes.push(o); return o; };
      const n = ac.createBufferSource(); n.buffer = noiseBuf(ac); n.loop = true; nodes.push(n);
      const bp = ac.createBiquadFilter(), wg = ac.createGain(); bp.type = "bandpass"; bp.frequency.value = 700; bp.Q.value = 1.5;
      wg.gain.value = 0.14; lfo(0.07, 400, bp.frequency); lfo(0.045, 0.09, wg.gain);
      n.connect(bp); bp.connect(wg); wg.connect(out);
      const wh = ac.createBiquadFilter(), whg = ac.createGain(); wh.type = "bandpass"; wh.frequency.value = 900; wh.Q.value = 30;
      whg.gain.value = 0.35; lfo(0.03, 0.3, whg.gain);
      n.connect(wh); wh.connect(whg); whg.connect(out);
      nodes.forEach(x => x.start(t));
      return { ac, out, nodes, wh };
    };
    const arcticBedStop = () => {
      const b = ar.bed; ar.bed = null;
      if (!b) return;
      const t = b.ac.currentTime;
      b.out.gain.cancelScheduledValues(t); b.out.gain.setValueAtTime(b.out.gain.value, t); b.out.gain.linearRampToValueAtTime(0, t + 5);
      b.nodes.forEach(x => { try { x.stop(t + 5.2); } catch {} });
      setTimeout(() => { try { b.out.disconnect(); } catch {} }, 5500);
    };
    const iceChirp = (bus, ac, t, f, v, pan) => {
      const len = 0.08 + Math.random() * 0.12;
      for (let e = 0, a = t, lv = v; e < 2 + Math.floor(Math.random() * 3); e++, a += 0.15 + Math.random() * 0.15, lv *= 0.45) {
        const o = ac.createOscillator(), g = ac.createGain(), lp = ac.createBiquadFilter(), p = ac.createStereoPanner();
        o.frequency.setValueAtTime(f * 7, a); o.frequency.exponentialRampToValueAtTime(f, a + len);
        lp.type = "lowpass"; lp.frequency.value = e ? 1800 : 3000; p.pan.value = pan * (e % 2 ? -0.6 : 1);
        g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(lv, a + 0.004); g.gain.setTargetAtTime(0, a + len * 0.7, 0.04);
        o.connect(lp); lp.connect(g); g.connect(p); p.connect(bus.vol); p.connect(bus.roomSend);
        o.start(a); o.stop(a + len + 0.25);
        o.onended = () => { try { p.disconnect(); } catch {} };
      }
    };
    const iceBoom = (bus, ac, t, st) => {
      const f = st.aRef * 2 ** ((36 + OFFS[st.rootIdx] - 69) / 12), o = ac.createOscillator(), g = ac.createGain();
      o.frequency.setValueAtTime(f * 2, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.5);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.18, t + 0.04); g.gain.setTargetAtTime(0, t + 0.1, 0.7);
      o.connect(g); g.connect(bus.vol); g.connect(bus.roomSend); o.start(t); o.stop(t + 4);
      o.onended = () => { try { g.disconnect(); } catch {} };
      const n = ac.createBufferSource(), lp = ac.createBiquadFilter(), ng = ac.createGain();
      n.buffer = noiseBuf(ac); lp.type = "lowpass"; lp.frequency.value = 220;
      ng.gain.setValueAtTime(0.5, t); ng.gain.setTargetAtTime(0, t, 0.25);
      n.connect(lp); lp.connect(ng); ng.connect(bus.vol); ng.connect(bus.roomSend); n.start(t); n.stop(t + 1.5);
      n.onended = () => { try { ng.disconnect(); } catch {} };
    };
    const wolves = (bus, ac, t, st) => {
      const n = 1 + Math.floor(Math.random() * 3), d0 = Math.floor(Math.random() * lastBase.length);
      for (let k = 0; k < n; k++, t += 0.5 + Math.random() * 1.2) {
        const f = scaleHz(st, d0 + 2 * k, 60), len = 2.2 + Math.random() * 1.6, pan = (Math.random() * 2 - 1) * 0.8;
        const v = voice(bus, ac, t, "triangle", pan, 1300, true), vib = ac.createOscillator(), vg = ac.createGain();
        v.f.setValueAtTime(f * 0.75, t); v.f.exponentialRampToValueAtTime(f, t + 0.6);
        v.f.setValueAtTime(f, t + len * 0.75); v.f.exponentialRampToValueAtTime(f * 0.8, t + len);
        vib.frequency.value = 5; vg.gain.value = f * 0.008; vib.connect(vg); vg.connect(v.f);
        v.g.gain.setValueAtTime(0, t); v.g.gain.linearRampToValueAtTime(0.035, t + 0.5); v.g.gain.setValueAtTime(0.035, t + len * 0.7); v.g.gain.linearRampToValueAtTime(0, t + len);
        for (const x of [v.o, vib]) { x.start(t); x.stop(t + len + 0.05); }
      }
    };
    const arcticStep = (bus, ac, t, st) => {
      if (!lastBase || !lastBase.length) return;
      const calm = !!JOURNEYS[journeyRef.current?.id]?.endless || energy < 0.3;
      if (!ar.bed || ar.bed.ac !== ac) { arcticBedStop(); ar.bed = arcticBedStart(bus, ac); ar.whistle = 0; }
      if (ar.sing - t > 60 || ar.boom - t > 120 || ar.wolf - t > 150 || ar.whistle - t > 30) { ar.sing = ar.boom = ar.wolf = ar.whistle = 0; }   // a fresh clock
      if (t >= ar.whistle) { ar.bed.wh.frequency.setTargetAtTime(scaleHz(st, Math.floor(Math.random() * lastBase.length), 72), t, 1.5); ar.whistle = t + 6 + Math.random() * 8; }
      if (!ar.sing) ar.sing = t + 4 + Math.random() * 6;
      else if (t >= ar.sing) {
        const runs = 1 + Math.floor(Math.random() * 4), pan = (Math.random() * 2 - 1) * 0.8;
        for (let k = 0; k < runs; k++) iceChirp(bus, ac, t + k * (0.25 + Math.random() * 0.4), scaleHz(st, Math.floor(Math.random() * lastBase.length), 60), 0.05, pan);
        ar.sing = t + (calm ? 18 : 10) + Math.random() * 15;
      }
      if (!ar.boom) ar.boom = t + 20 + Math.random() * 20;
      else if (t >= ar.boom) { iceBoom(bus, ac, t, st); ar.boom = t + 40 + Math.random() * 40; }
      if (!ar.wolf) ar.wolf = t + 30 + Math.random() * 30;
      else if (t >= ar.wolf) { wolves(bus, ac, t, st); ar.wolf = t + 60 + Math.random() * 60; }
    };
    // Mountain (its world): a summer day in the high meadows. A bed of aspen
    // leaves on the whole hillside (a soft wash swelling in slow gusts) and a brook. Birds
    // all the time (one every 1.5-5 s, sometimes two at once; fewer when calm):
    // chickadees (fee-bee, a step down), a cuckoo far off (a third down, a few
    // times), warblers (a quick trill running up or down the scale), robins
    // (caroling phrases of little slides), a woodpecker drumming now and
    // then; all on scale notes. Cowbells far off on the pasture, a few clanks
    // as a cow wanders. An alphorn now and then: the root's natural overtones
    // (the ones in the scale), echoing off the peaks.
    const mt = { bed: null, bird: 0, cow: 0, horn: 0, wood: 0 };
    const mountainEcho = (bus, ac) => {
      if (bus.echoM) return bus.echoM;
      const d = ac.createDelay(2), fb = ac.createGain(), lp = ac.createBiquadFilter(), out = ac.createGain();
      d.delayTime.value = 0.9; fb.gain.value = 0.35; lp.type = "lowpass"; lp.frequency.value = 1500; out.gain.value = 0.6;
      d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(out); out.connect(bus.vol); out.connect(bus.roomSend);
      return (bus.echoM = d);
    };
    const mountainBedStart = (bus, ac) => {
      const out = ac.createGain(), t = ac.currentTime, nodes = [];
      out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(1, t + 4); out.connect(bus.vol);
      const lfo = (f, depth, param) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; g.gain.value = depth; o.connect(g); g.connect(param); nodes.push(o); return o; };
      // A hillside of leaves, not one tree: four wide, soft bands of noise
      // across the stereo field, each swelling on its own slow clock, and gusts
      // rolling over the whole wash every 10-30 s. Barely any flutter: a fast
      // flutter is heard as single swishes (a broom), millions of leaves
      // average out to a smooth wash.
      const wash = ac.createGain(); wash.gain.value = 1; lfo(0.04 + Math.random() * 0.03, 0.35, wash.gain); wash.connect(out);
      for (const pan of [-0.85, -0.3, 0.3, 0.85]) {
        const n = ac.createBufferSource(); n.buffer = noiseBuf(ac); n.loop = true; n.loopStart = Math.random() * 1.5;
        const bp = ac.createBiquadFilter(), lp = ac.createBiquadFilter(), sw = ac.createGain(), p = ac.createStereoPanner();
        bp.type = "bandpass"; bp.frequency.value = 1000 + Math.random() * 500; bp.Q.value = 0.4; lp.type = "lowpass"; lp.frequency.value = 2600; lp.Q.value = 0.5;
        sw.gain.value = 0.03; lfo(0.05 + Math.random() * 0.08, 0.019, sw.gain); lfo(0.2 + Math.random() * 0.15, 0.004, sw.gain); p.pan.value = pan;
        n.connect(bp); bp.connect(lp); lp.connect(sw); sw.connect(p); p.connect(wash); nodes.push(n);
      }
      const b = ac.createBufferSource(), bf = ac.createBiquadFilter(), bg = ac.createGain();   // the brook
      b.buffer = noiseBuf(ac); b.loop = true; b.loopStart = Math.random(); bf.type = "bandpass"; bf.frequency.value = 1400; bf.Q.value = 1.2;
      bg.gain.value = 0.012; lfo(6, 0.008, bg.gain); lfo(0.11, 0.005, bg.gain);
      b.connect(bf); bf.connect(bg); bg.connect(out); nodes.push(b);
      nodes.forEach(x => x.start(t));
      return { ac, out, nodes };
    };
    const mountainBedStop = () => {
      const b = mt.bed; mt.bed = null;
      if (!b) return;
      const t = b.ac.currentTime;
      b.out.gain.cancelScheduledValues(t); b.out.gain.setValueAtTime(b.out.gain.value, t); b.out.gain.linearRampToValueAtTime(0, t + 4);
      b.nodes.forEach(x => { try { x.stop(t + 4.2); } catch {} });
      setTimeout(() => { try { b.out.disconnect(); } catch {} }, 4500);
    };
    // One whistled note for a bird: from f0 to f1 over len, a soft start
    const whistle = (bus, ac, t, f0, f1, len, v, pan, far) => {
      const w = voice(bus, ac, t, "sine", pan, far ? 2500 : 4500, true);
      w.f.setValueAtTime(f0, t); w.f.exponentialRampToValueAtTime(f1, t + len);
      w.g.gain.setValueAtTime(0, t); w.g.gain.linearRampToValueAtTime(v, t + Math.min(0.02, len * 0.2)); w.g.gain.setValueAtTime(v, t + len * 0.7); w.g.gain.linearRampToValueAtTime(0, t + len);
      w.o.start(t); w.o.stop(t + len + 0.02);
    };
    const songbird = (bus, ac, t, st, calm) => {
      const L = lastBase.length, pan = (Math.random() * 2 - 1) * 0.9, far = calm || Math.random() < 0.35, v = far ? 0.035 : 0.06;
      const r = Math.random(), d = Math.floor(Math.random() * L), hz = (k, o = 84) => scaleHz(st, k, o);
      if (r < 0.25) {   // chickadee: fee-bee, a step down, sometimes twice
        for (let k = 0, a = t; k < (Math.random() < 0.4 ? 2 : 1); k++, a += 1.1) {
          whistle(bus, ac, a, hz(d), hz(d) * 0.99, 0.32, v, pan, far);
          whistle(bus, ac, a + 0.4, hz(d - 1) * 1.01, hz(d - 1), 0.3, v * 0.9, pan, far);
        }
      } else if (r < 0.4) {   // cuckoo, far off: a third down, 2-4 times
        for (let k = 0, a = t; k < 2 + Math.floor(Math.random() * 3); k++, a += 0.9) {
          whistle(bus, ac, a, hz(d, 72), hz(d, 72), 0.2, 0.04, pan, true);
          whistle(bus, ac, a + 0.28, hz(d - 2, 72), hz(d - 2, 72) * 0.98, 0.35, 0.035, pan, true);
        }
      } else if (r < 0.65) {   // warbler: a quick trill running up or down
        const dir = Math.random() < 0.5 ? 1 : -1, n = 8 + Math.floor(Math.random() * 6);
        for (let k = 0; k < n; k++) { const f = hz(d + dir * Math.floor(k / 3)); whistle(bus, ac, t + k * 0.075, f * 1.04, f, 0.055, v * 0.8, pan, far); }
      } else {   // robin: phrases of little slides between neighbouring notes
        let a = t, k = d;
        for (let ph = 0; ph < 2 + Math.floor(Math.random() * 3); ph++, a += 0.55) {
          const up = Math.random() < 0.5;
          whistle(bus, ac, a, hz(k), hz(k + (up ? 1 : -1)), 0.17, v, pan, far);
          whistle(bus, ac, a + 0.22, hz(k + (up ? 1 : -1)), hz(k), 0.15, v * 0.85, pan, far);
          k += Math.floor(Math.random() * 3) - 1;
        }
      }
    };
    const woodpecker = (bus, ac, t) => {
      const pan = (Math.random() * 2 - 1) * 0.8, n = 14 + Math.floor(Math.random() * 8);
      for (let k = 0, a = t; k < n; k++, a += 0.055 + k * 0.0012) {
        const o = ac.createOscillator(), g = ac.createGain(), p = ac.createStereoPanner(); o.frequency.value = 950;
        g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(0.025 * (1 - k / (n * 1.5)), a + 0.001); g.gain.setTargetAtTime(0, a + 0.001, 0.008);
        p.pan.value = pan; o.connect(g); g.connect(p); p.connect(bus.vol); p.connect(bus.roomSend); o.start(a); o.stop(a + 0.05);
        o.onended = () => { try { p.disconnect(); } catch {} };
      }
    };
    const cowbells = (bus, ac, t, st) => {
      const f = scaleHz(st, Math.random() < 0.6 ? 0 : 2, 72), pan = (Math.random() * 2 - 1) * 0.8;
      for (let k = 0, a = t; k < 2 + Math.floor(Math.random() * 4); k++, a += 0.3 + Math.random() * 0.9) {
        const g = ac.createGain(), p = ac.createStereoPanner(), lp = ac.createBiquadFilter(); p.pan.value = pan; lp.type = "lowpass"; lp.frequency.value = 2200;
        g.connect(lp); lp.connect(p); p.connect(bus.vol); p.connect(bus.roomSend);
        for (const [r, amp, tau] of [[1, 1, 0.25], [2.63, 0.5, 0.12], [4.1, 0.25, 0.06]]) {
          const o = ac.createOscillator(), og = ac.createGain(); o.frequency.value = f * r;
          og.gain.setValueAtTime(0, a); og.gain.linearRampToValueAtTime(0.01 * amp, a + 0.003); og.gain.setTargetAtTime(0, a + 0.003, tau);
          o.connect(og); og.connect(g); o.start(a); o.stop(a + 1.2);
        }
        setTimeout(() => { try { p.disconnect(); } catch {} }, (a - ac.currentTime + 1.5) * 1000);
      }
    };
    const alphorn = (bus, ac, t, st) => {
      // A call on the root's natural overtones (those in the scale), long notes, into the peaks' echo
      const ok = overtonesIn(lastBase, 3, 10), F = st.aRef * 2 ** ((36 + OFFS[st.rootIdx] - 69) / 12);
      const n = 3 + Math.floor(Math.random() * 3), echo = mountainEcho(bus, ac), pan = (Math.random() * 2 - 1) * 0.5;
      let a = t, h = ok[Math.floor(Math.random() * ok.length)];
      for (let k = 0; k < n; k++) {
        const len = k === n - 1 ? 2.2 : 0.7 + Math.random() * 0.8, f = F * h;
        const w = voice(bus, ac, a, "sawtooth", pan, 900, true);
        w.f.setValueAtTime(f * 0.98, a); w.f.exponentialRampToValueAtTime(f, a + 0.1);
        w.g.gain.setValueAtTime(0, a); w.g.gain.linearRampToValueAtTime(0.012, a + 0.12); w.g.gain.setValueAtTime(0.012, a + len * 0.8); w.g.gain.linearRampToValueAtTime(0, a + len);
        w.g.connect(echo);
        w.o.start(a); w.o.stop(a + len + 0.02);
        a += len + 0.05;
        const i = ok.indexOf(h); h = ok[Math.max(0, Math.min(ok.length - 1, i + (Math.random() < 0.5 ? 1 : -1) * (1 + Math.floor(Math.random() * 2))))];
      }
    };
    const mountainStep = (bus, ac, t, st) => {
      if (!lastBase || !lastBase.length) return;
      const calm = !!JOURNEYS[journeyRef.current?.id]?.endless || energy < 0.3;
      if (!mt.bed || mt.bed.ac !== ac) { mountainBedStop(); mt.bed = mountainBedStart(bus, ac); }
      if (mt.bird - t > 30 || mt.cow - t > 90 || mt.horn - t > 200 || mt.wood - t > 150) { mt.bird = mt.cow = mt.horn = mt.wood = 0; }   // a fresh clock
      if (!mt.bird) mt.bird = t + 0.5;
      else if (t >= mt.bird) {
        songbird(bus, ac, t, st, calm);
        if (!calm && Math.random() < 0.3) songbird(bus, ac, t + 0.4 + Math.random() * 1.2, st, calm);
        mt.bird = t + (calm ? 4 + Math.random() * 6 : 1.5 + Math.random() * 3.5);
      }
      if (!mt.cow) mt.cow = t + 8 + Math.random() * 10;
      else if (t >= mt.cow) { cowbells(bus, ac, t, st); mt.cow = t + 15 + Math.random() * 20; }
      if (!mt.horn) mt.horn = t + 40 + Math.random() * 40;
      else if (t >= mt.horn) { alphorn(bus, ac, t, st); mt.horn = t + 90 + Math.random() * 90; }
      if (!mt.wood) mt.wood = t + 25 + Math.random() * 30;
      else if (t >= mt.wood) { woodpecker(bus, ac, t); mt.wood = t + 45 + Math.random() * 60; }
    };
    // Fire circle (its world): the fire only hinted at (synthesized crackle
    // reads as clicks or a rainstick): the flames' low roar, breathing, a
    // single pop now and then, a log settling (a thud, a pop or two, a hiss
    // of sap); crickets around the circle, each on
    // its own steady chirp, tuned to a high scale note (the third one only in
    // the quiet); at the strong moments (tension > 0.5) the circle hums
    // along: a few voices on the root and the fifth, swelling and fading.
    const fr = { bed: null, pop: 0, log: 0, hum: 0, crick: [] };
    const fireBedStart = (bus, ac) => {
      const out = ac.createGain(), t = ac.currentTime, nodes = [];
      out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(1, t + 4); out.connect(bus.vol);
      const lfo = (f, depth, param) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; g.gain.value = depth; o.connect(g); g.connect(param); nodes.push(o); return o; };
      const r = ac.createBufferSource(), lp = ac.createBiquadFilter(), rg = ac.createGain();   // the roar, breathing
      r.buffer = noiseBuf(ac); r.loop = true; r.loopStart = Math.random(); lp.type = "lowpass"; lp.frequency.value = 350;
      rg.gain.value = 0.05; lfo(0.13, 0.025, rg.gain); lfo(0.31, 0.012, rg.gain);
      r.connect(lp); lp.connect(rg); rg.connect(out); nodes.push(r);
      nodes.forEach(x => x.start(t));
      return { ac, out, nodes };
    };
    const fireBedStop = () => {
      const b = fr.bed; fr.bed = null;
      if (!b) return;
      const t = b.ac.currentTime;
      b.out.gain.cancelScheduledValues(t); b.out.gain.setValueAtTime(b.out.gain.value, t); b.out.gain.linearRampToValueAtTime(0, t + 4);
      b.nodes.forEach(x => { try { x.stop(t + 4.2); } catch {} });
      setTimeout(() => { try { b.out.disconnect(); } catch {} }, 4500);
    };
    const firePop = (bus, ac, t, big) => {
      const n = ac.createBufferSource(), bp = ac.createBiquadFilter(), g = ac.createGain(), p = ac.createStereoPanner();
      n.buffer = noiseBuf(ac); bp.type = "bandpass"; bp.frequency.value = 900 + Math.random() * 2500; bp.Q.value = 1.5; p.pan.value = (Math.random() * 2 - 1) * 0.4;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(big ? 0.3 : 0.18, t + 0.001); g.gain.setTargetAtTime(0, t + 0.001, big ? 0.01 : 0.006);
      n.connect(bp); bp.connect(g); g.connect(p); p.connect(bus.vol); p.connect(bus.roomSend);
      n.start(t, Math.random() * 1.5, 0.08);
      n.onended = () => { try { p.disconnect(); } catch {} };
    };
    const logSettle = (bus, ac, t) => {
      const o = ac.createOscillator(), g = ac.createGain();   // the thud
      o.frequency.setValueAtTime(75, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.25);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.01); g.gain.setTargetAtTime(0, t + 0.02, 0.1);
      o.connect(g); g.connect(bus.vol); o.start(t); o.stop(t + 0.6);
      o.onended = () => { try { g.disconnect(); } catch {} };
      for (let k = 0, a = t + 0.05; k < 1 + Math.floor(Math.random() * 2); k++, a += 0.3 + Math.random() * 0.6) firePop(bus, ac, a, k === 0);
      const n = ac.createBufferSource(), hp = ac.createBiquadFilter(), hg = ac.createGain();   // the sap hissing
      n.buffer = noiseBuf(ac); n.loop = true; hp.type = "highpass"; hp.frequency.value = 4000;
      hg.gain.setValueAtTime(0, t + 0.5); hg.gain.linearRampToValueAtTime(0.015, t + 1); hg.gain.linearRampToValueAtTime(0, t + 2.5);
      n.connect(hp); hp.connect(hg); hg.connect(bus.vol); n.start(t + 0.5); n.stop(t + 2.6);
      n.onended = () => { try { hg.disconnect(); } catch {} };
    };
    const chirp = (bus, ac, t, f, pan, v, n) => {   // a cricket: n pulses of one high note
      for (let k = 0; k < n; k++) {
        const a = t + k * 0.045, o = ac.createOscillator(), g = ac.createGain(), p = ac.createStereoPanner();
        o.frequency.value = f; p.pan.value = pan;
        g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(v, a + 0.004); g.gain.setValueAtTime(v, a + 0.022); g.gain.linearRampToValueAtTime(0, a + 0.03);
        o.connect(g); g.connect(p); p.connect(bus.vol); o.start(a); o.stop(a + 0.035);
        o.onended = () => { try { p.disconnect(); } catch {} };
      }
    };
    const hum = (bus, ac, t, st) => {   // the circle humming along: voices on the root (one on the fifth), an "oo"
      const five = Math.round(lastBase.length * 4 / 7), dur = 6 + Math.random() * 4;
      for (let k = 0; k < 4; k++) {
        const a = t + Math.random() * 0.8, f = scaleHz(st, k === 3 ? five : 0, k % 2 ? 48 : 60) * (1 + (Math.random() - 0.5) * 0.006);
        const w = voice(bus, ac, a, "sawtooth", (Math.random() * 2 - 1) * 0.6, 650, true);
        const vib = ac.createOscillator(), vg = ac.createGain(); vib.frequency.value = 4.5 + Math.random(); vg.gain.value = f * 0.004; vib.connect(vg); vg.connect(w.f);
        w.f.value = f;
        w.g.gain.setValueAtTime(0, a); w.g.gain.linearRampToValueAtTime(0.006, a + dur * 0.3); w.g.gain.setValueAtTime(0.006, a + dur * 0.7); w.g.gain.linearRampToValueAtTime(0, a + dur);
        for (const x of [w.o, vib]) { x.start(a); x.stop(a + dur + 0.05); }
      }
    };
    const fireStep = (bus, ac, t, st) => {
      if (!lastBase || !lastBase.length) return;
      const calm = !!JOURNEYS[journeyRef.current?.id]?.endless || energy < 0.3, L = lastBase.length;
      if (!fr.bed || fr.bed.ac !== ac) { fireBedStop(); fr.bed = fireBedStart(bus, ac); }
      if (fr.pop - t > 30 || fr.log - t > 120 || fr.hum - t > 120 || fr.crick.some(c => c.next - t > 10)) { fr.pop = fr.log = fr.hum = 0; fr.crick = []; }   // a fresh clock
      if (!fr.crick.length) fr.crick = [0, 1, 2].map(k => ({ deg: L + Math.floor(Math.random() * L), per: 0.7 + Math.random() * 0.6, next: t + Math.random() * 2, pan: (k - 1) * 0.7 + (Math.random() - 0.5) * 0.3, n: 2 + Math.floor(Math.random() * 3), v: 0.006 + Math.random() * 0.006 }));
      fr.crick.forEach((c, k) => {
        if (t < c.next) return;
        if (calm || k < 2) chirp(bus, ac, c.next, scaleHz(st, c.deg, 84), c.pan, c.v * (1 - 0.4 * energy), c.n);
        c.next = t - c.next > 1 ? t + c.per : c.next + c.per;
      });
      if (!fr.pop) fr.pop = t + 3 + Math.random() * 5;
      else if (t >= fr.pop) {
        firePop(bus, ac, t, Math.random() < 0.3);
        fr.pop = t + 6 + Math.random() * 10;
      }
      if (!fr.log) fr.log = t + 30 + Math.random() * 40;
      else if (t >= fr.log) { logSettle(bus, ac, t); fr.log = t + 50 + Math.random() * 60; }
      if (!fr.hum) fr.hum = t + 20 + Math.random() * 20;
      else if (t >= fr.hum) { if (energy > 0.5) hum(bus, ac, t, st); fr.hum = t + 25 + Math.random() * 30; }
    };
    window.__chloeRain = (kind) => { const ac = getCtx(); rainstick(getKit(ac), ac, ac.currentTime + 0.05, 0.32, kind); };
    // From silence up to full on the cubic curve (see BEAT_IN_*)
    const rampBeatIn = (k, ac, sec) => {
      const N = 64, c = new Float32Array(N);
      for (let i = 0; i < N; i++) c[i] = (i / (N - 1)) ** 3;
      c[0] = 0.0001;
      for (const g of [k.fade, k.fadeRoom]) {
        g.gain.cancelScheduledValues(ac.currentTime);
        g.gain.setValueCurveAtTime(c, ac.currentTime + 0.01, sec);
      }
    };
    const rampBeat = (k, ac, v, sec) => {
      for (const g of [k.fade, k.fadeRoom]) {
        const p = g.gain;
        p.cancelScheduledValues(ac.currentTime); p.setValueAtTime(p.value, ac.currentTime);
        p.linearRampToValueAtTime(v, ac.currentTime + Math.max(0.01, sec));
      }
    };
    // One 16th of the fusion groove. Group accents: with GROUPS on, a kick +
    // ride accent every 3/5/6/7 16ths, crossing the bar line and resolving to
    // the 1 every 4 bars. Calm = cross-stick backbeat; tense = more ghosts and
    // kicks. Velocities ±8 and timing ±4 ms so it breathes.
    let fusionTick = 0, fillPat = null;
    const fusionStep = (kit, snareKit, i, bar, t0, grouping) => {
      const P = BREAKS.fusion;
      const hit = (note, v, k2 = kit) => v > 0 && k2.start({ note, velocity: Math.max(1, Math.min(127, Math.round(v + (Math.random() - 0.5) * 16))), time: t0 + (Math.random() - 0.5) * 0.008 });
      if (i === 0 && bar % 4 === 0) fusionTick = 0;
      const longFill = bar % 8 === 7 && i >= 8, shortFill = bar % 4 === 3 && i >= 12;
      if ((longFill && i === 8) || (shortFill && !longFill && i === 12)) {
        const v = FUSION_FILLS[longFill ? "long" : "short"]; fillPat = v[Math.floor(Math.random() * v.length)];
      }
      if (longFill || shortFill) {
        const n = fillPat?.[i - (longFill ? 8 : 12)];
        if (n) hit(n, 70 + (i % 4) * 12 + (n === "kick" ? 20 : 0));
        if (i % 4 === 0) hit("ride", 40);
      } else {
        const g = typeof grouping === "number" && grouping > 0 ? grouping : grouping === "mix" ? 5 : 0;
        const accent = g && fusionTick % g === 0 && !P.s[i];
        const calm = energy < 0.25, tense = energy > 0.6;
        hit("kick", P.k[i] || (accent ? 92 : 0) || (tense && i === 15 ? 74 : 0));
        if (P.s[i]) { calm ? hit("stick-m", P.s[i] * 0.85) : (hit("snare-m", P.s[i]), hit("snare-m", P.s[i] * 0.75, snareKit)); }
        else hit("snare-l", P.g[i] ? P.g[i] + (tense ? 10 : 0) : tense && i % 2 && !P.k[i] ? 22 : 0);
        hit("ride", accent ? 108 : P.r[i] || 0);
        if (i === 4 || i === 12) hit("hhclosed-short", 36);
      }
      fusionTick++;
    };
    // One 16th of downtempo / hand: swung off-16ths, ±6 velocity, ±5 ms.
    // Snares and conga accents also go to the room. Calm thins the shaker and
    // congas; tense adds a kick. A conga run ends every 4th bar; every 16 bars
    // a deep boom (kick + low tom) instead of a crash.
    const worldStep = (K0, ac, style, i, bar, t0, stepDur, noBoom) => {
      const { kit, snareKit } = K0;
      const P = WORLD[style], t = t0 + (i % 2 ? 0.17 * stepDur : 0);
      const hit = (note, v, k2 = kit) => v > 0 && (HAND_DRUMS[note] && (note.startsWith("conga") || note.startsWith("frame") || note === "tek" || style === "hand")
        ? k2 === kit && handDrum(K0, ac, note, v + (Math.random() - 0.5) * 12, t + (Math.random() - 0.5) * 0.01, v > 70)
        : k2.start({ note, velocity: Math.max(1, Math.min(127, Math.round(v + (Math.random() - 0.5) * 12))), time: t + (Math.random() - 0.5) * 0.01 }));
      const calm = energy < 0.25, tense = energy > 0.6;
      if (style === "temple") {
        // The wooden fish on every beat (every other when calm), the bar's
        // first a little stronger; a small bowl (rin) rung every 8 bars
        if (i % (calm ? 8 : 4) === 0) mokugyo(K0, ac, t + (Math.random() - 0.5) * 0.006, i === 0 ? 1 : 0.75);
        if (i === 0 && bar % 8 === 0 && !noBoom && lastBase?.length) { const st = stRef.current; bowl(K0, ac, t, scaleHz(st, 0, 84), 0.05, false, 0.3); }
        return;
      }
      if (style === "jungle" && lastBase && lastBase.length) {
        // Log drums on scale degrees, 3-3-2 across the bar (two drums, low and
        // an octave up); a run down the scale into every 4th bar
        const L = lastBase.length, st = stRef.current;
        const log = (deg, v, up) => {
          const m = 48 + OFFS[st.rootIdx] + lastBase[((deg % L) + L) % L] + 12 * Math.floor(deg / L) + (up ? 12 : 0);
          logDrum(K0, ac, st.aRef * 2 ** ((m - 69) / 12), v / 127, t + (Math.random() - 0.5) * 0.008, up ? 0.3 : -0.25);
        };
        if (bar % 4 === 3 && i >= 8) { if (i % 2 === 0) log(L - 1 - (i - 8) / 2, 70 + (i - 8) * 5, true); }
        else {
          const LOG = { 0: [0, 104], 3: [2, 78], 6: [1, 86], 8: [0, 92], 11: [4, 70, 1], 14: [2, 80, 1] };
          if (LOG[i]) log(LOG[i][0] + (bar % 2 && i === 6 ? 2 : 0), LOG[i][1], LOG[i][2]);
          if (tense && (i === 5 || i === 13)) log(3, 58, 1);
        }
        if (calm && (i === 10 || i === 15)) return;
      } else if (style === "desert") {
        // A soft rim roll into every 4th bar; calm drops the extra strokes; a deep dum every 16
        if (bar % 4 === 3 && i >= 12) { hit("tek", 40 + (i - 12) * 8); return; }
        if (calm && (i === 11 || i === 14)) return;
        if (i === 0 && bar % 16 === 0 && !noBoom) hit("frame", 120);
      } else if (style === "shaman") {
        // A roll building into every 4th bar; a big stroke every 16
        if (bar % 4 === 3 && i >= 12) { hit("frame", 70 + (i - 12) * 12); hit("tambourine", 20 + (i - 12) * 4); return; }
        if (energy > 0.5 && i % 4 === 2) hit("frame", 58 + 20 * (energy - 0.5));
        if (i === 0 && bar % 16 === 0 && !noBoom) { hit("frame", 127); hit("tom-ll", 70); }
      } else if (style === "brushes") {
        if (bar % 8 === 7 && i === 12) hit("tom-l", 34);
        if (bar % 8 === 7 && i === 14) hit("tom-ll", 30);
      } else if (bar % 4 === 3 && i >= 12) { hit(WORLD_FILL[i - 12], 58 + (i - 12) * 10); if (style === "hand" && i === 12) hit("tom-ll", 84); return; }
      for (const [note, steps] of Object.entries(P)) {
        let v = steps[i] || 0;
        if (!v) continue;
        if (calm && (note === "cabasa" && i % 2 || note === "conga-h")) continue;
        hit(note, v);
        if (note === "snare-m" || note === "snare-l") hit(note, v * 0.9, snareKit);
        if (note === "conga-m" && v > 65) hit("conga-m", v * 0.5, snareKit);
      }
      if (style === "brushes" || style === "shaman" || style === "desert" || style === "jungle") return;
      if (tense && i === 14) hit(style === "hand" ? "tom-l" : "kick", 76);
      if (i === 0 && bar % 16 === 0 && !noBoom) { hit("kick-alt", 110); hit("tom-ll", 90); }
    };
    // New wave extras on top of the kit pattern: the snare also through the
    // gated reverb (its own LM-2 instance), a clap on it, a tom run down the
    // last two beats of every 8th bar, and the synth bass pulsing 8ths on the
    // chord root (NEON_PROGS over the scale, two bars a chord, octave pops)
    let neonProg = NEON_PROGS[0];
    const neonKit = (K0, ac) => {
      if (K0.gate) return;
      const conv = ac.createConvolver(); conv.buffer = gatedIR(ac);
      const gg = ac.createGain(); gg.gain.value = 0.9; conv.connect(gg); gg.connect(K0.vol);
      K0.gate = DrumMachine(ac, { instrument: "LM-2", destination: conv });
      K0.bass = ac.createGain(); K0.bass.gain.value = 1; K0.bass.connect(K0.fade);
    };
    // Synthwave, one 16th: four on the floor, the gated snare (and a clap)
    // on 2 and 4, 16th hats (open on the off-beats when tense), the bass
    // pumping 8ths on the chord root with an octave on the off-beat, and an
    // arpeggio of the chord in 16ths, a soft saw pluck, into the delay; the
    // chords move every two bars (NEON_PROGS); a tom run down the last two
    // beats of every 8th bar, a crash every 16
    const ARP = [0, 2, 4, 7, 4, 2, 0, 2, 4, 7, 9, 7, 4, 2, 4, 7];   // chord-tone steps (scale degrees above the chord root)
    const synthwaveStep = (K0, ac, i, bar, t, sd, st) => {
      neonKit(K0, ac);
      const { kit } = K0, tense = energy > 0.6, calm = energy < 0.25;
      if (i % 4 === 0) kit.start({ note: "kick", velocity: 118, time: t });
      if (i === 4 || i === 12) { K0.gate.start({ note: "snare-m", velocity: 116, time: t }); kit.start({ note: "clap", velocity: 64, time: t }); }
      if (tense && i % 4 === 2) kit.start({ note: "hhopen", velocity: 48, time: t });
      else kit.start({ note: "hhclosed-short", velocity: i % 2 ? 34 : 52, time: t });
      if (bar % 8 === 7 && i >= 8) kit.start({ note: ["tom-hh", "tom-hh", "tom-h", "tom-h", "tom-m", "tom-m", "tom-l", "tom-ll"][i - 8], velocity: 96 + (i - 8) * 3, time: t });
      if (i === 0 && bar % 16 === 0 && bar > 0) kit.start({ note: "crash", velocity: 84, time: t });
      if (!lastBase || !lastBase.length) return;
      if (i === 0 && bar % 8 === 0) neonProg = NEON_PROGS[Math.floor(Math.random() * NEON_PROGS.length)];
      const L = lastBase.length, deg = neonProg[Math.floor(bar / 2) % 4] % L;
      const hz = (d, base) => st.aRef * 2 ** ((base + OFFS[st.rootIdx] + lastBase[((d % L) + L) % L] + 12 * Math.floor(d / L) - 69) / 12);
      if (i % 2 === 0) {
        let f = hz(deg, 36); while (f > 130) f /= 2;
        neonBass(ac, K0.bass, i % 4 === 2 ? f * 2 : f, t, sd * 1.6, i % 4 === 0 ? 1 : 0.7);
      }
      if (calm && i % 2) return;
      // The arpeggio: a short saw pluck through a closing low-pass
      if (!K0.arp) { K0.arp = ac.createGain(); K0.arp.gain.value = 0.05; K0.arp.connect(K0.fade); const ds = ac.createGain(); ds.gain.value = 0.5; K0.arp.connect(ds); ds.connect(getOrCreateDelay(ac).delayNode); }
      const o = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain();
      o.type = "sawtooth"; o.frequency.value = hz(deg + ARP[i], 60);
      f.type = "lowpass"; f.Q.value = 4; f.frequency.setValueAtTime(2600, t); f.frequency.setTargetAtTime(500, t + 0.003, 0.05);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.003); g.gain.setTargetAtTime(0, t + 0.01, 0.06);
      o.connect(f); f.connect(g); g.connect(K0.arp); o.start(t); o.stop(t + 0.3);
      o.onended = () => { try { g.disconnect(); f.disconnect(); } catch {} };
    };
    const neonStep = (K0, ac, i, bar, t, sd, st) => {
      neonKit(K0, ac);
      if (BREAKS.newwave.s[i]) { K0.gate.start({ note: "snare-m", velocity: 120, time: t }); K0.kit.start({ note: "clap", velocity: 72, time: t }); }
      if (bar % 8 === 7 && i >= 8) K0.kit.start({ note: ["tom-hh", "tom-hh", "tom-h", "tom-h", "tom-m", "tom-m", "tom-l", "tom-ll"][i - 8], velocity: 96 + (i - 8) * 3, time: t });
      if (i % 2 === 0 && lastBase && lastBase.length) {
        if (i === 0 && bar % 8 === 0) neonProg = NEON_PROGS[Math.floor(Math.random() * NEON_PROGS.length)];
        const L = lastBase.length, deg = neonProg[Math.floor(bar / 2) % 4] % L;
        let m = 36 + OFFS[st.rootIdx] + lastBase[deg];
        while (m > 47) m -= 12;
        m += NEON_BASS[(i / 2) % 8];
        const fr = st.aRef * 2 ** ((m - 69) / 12);
        neonBass(ac, K0.bass, fr, t, sd * 1.7, i % 8 === 0 ? 1 : 0.75);
      }
    };
    const beatLoop = () => {
      try {
        const st = stRef.current, sm = smoothRef.current, F = 1 + 7 * sm;
        const jv = journeyRef.current?.vals, style = st.beatStyle === "off" && jv?.dr === true ? "brushes" : st.beatStyle;   // map brings brushes to a drumless world
        // Auto's rest fades the drums out, except the tabla, which thins out instead (tablaStep)
        const resting = (beatRestRef.current && Date.now() < beatRestRef.current && style !== "tabla") || jv?.perc === false || jv?.dr === false;
        const want = style === "off" || resting ? "off" : style;
        drumsNowRef.current = want;
        const playing = beatStyleNow !== null && beatStyleNow !== "off";
        const ac = playing || want !== "off" ? getCtx() : null;
        beatSwapTo = playing && want !== "off" && want !== beatStyleNow && beatFadeTo === null ? want : null;
        if (beatSwapTo) {
          // Style to style: swapped on a downbeat inside the scheduler below
        } else if (beatFadeTo !== null && want === beatStyleNow) {
          // Changed back mid-fade: bring it up again
          beatFadeTo = null; rampBeat(getKit(ac), ac, 1, F / 2);
        } else if (want !== beatStyleNow) {
          if (!sm || !playing) {
            if (want !== "off") {
              const k = getKit(ac);
              if (!playing) {
                // From silence: longer after a quiet stretch (even with Smooth off), longer for the heavy kits
                const quietS = (Date.now() - drumsOffAt) / 1000, quiet = quietS * 1000 >= BEAT_IN_QUIET_MS;
                const T = (quiet ? BEAT_IN_AFTER_QUIET : sm ? F : 0) * (BEAT_IN_WEIGHT[want] ?? 1);
                beatInSoft = T > 0.05;
                if (beatInSoft) rampBeatIn(k, ac, T); else rampBeat(k, ac, 1, 0.01);
                drumEntryRef.current?.(want, T, quietS);
              } else rampBeat(k, ac, 1, 0.01);
            }
            if (playing && want === "off") drumsOffAt = Date.now();
            beatStyleNow = want; beatFadeTo = null;
          } else if (beatFadeTo === null) {
            beatFadeTo = want; beatFadeAc = ac;
            beatFadeEnd = ac.currentTime + (want === "off" ? F : F / 2);
            rampBeat(getKit(ac), ac, 0, beatFadeEnd - ac.currentTime);
          } else if (ac !== beatFadeAc || ac.currentTime >= beatFadeEnd) {
            if (want === "off") drumsOffAt = Date.now();
            beatStyleNow = want; beatFadeTo = null;
            if (want !== "off") rampBeat(getKit(ac), ac, 1, F / 2);
          }
        }
        if (beatStyleNow === "off" || beatStyleNow === null) { beatNext = 0; beatPrevT = 0; beatGrid.ac = null; beatGrid.step = 0; }
        else {
          const K0 = getKit(ac), { kit, snareKit } = K0;
          // Far and dreamy in Endless, fairly far for brushes, up close otherwise
          setBeatDistance(K0, JOURNEYS[journeyRef.current?.id]?.endless ? 0.9 : beatStyleNow === "brushes" ? 0.7 : 0);
          // A fresh context (the periodic swap) restarts its clock near 0: carry on from where
          // the pattern is, the same time ahead as on the old clock, so the groove doesn't lurch.
          // Its clock takes a moment to start: wait for it, as the old one has notes queued.
          if (ac !== beatAc) {
            if (beatAc && ac.currentTime === 0 && beatAc.state !== "closed") { beatT = setTimeout(beatLoop, 5); return; }
            if (beatAc) beatNext = ac.currentTime + (beatAc.state === "closed" ? 0.05 : Math.max(0.005, beatNext - beatAc.currentTime));
            beatAc = ac; beatPrevT = 0; beatGrid.step = 0;
          }
          if (beatNext < ac.currentTime) {
            beatNext = ac.currentTime + 0.05; beatStep = 0; beatBar = 0;
            beatNoCrash = sm > 0 || beatInSoft;   // fading in: no crash on the way in
          }
          while (beatNext < ac.currentTime + 0.12) {
            if (beatGrid.ac === ac && beatPrevT && beatNext > beatPrevT) beatGrid.step = beatNext - beatPrevT;
            beatGrid.ac = ac; beatGrid.next = beatPrevT = beatNext;
            // The new style comes in on the downbeat with a crash, in time with the old one
            if (beatSwapTo && beatStep === 0 && (!beatPhraseRef.current || beatBar % 4 === 0)) {
              beatStyleNow = beatSwapTo; beatSwapTo = null; beatBar = 0; beatNoCrash = false;
              beatPhraseRef.current = false;
            }
            const b0 = moodTempo(tg.cur ?? st.bpm), bb = b0 > 160 ? b0 / 2 : b0;
            beatStepHookRef.current?.(ac, beatNext, beatStep, WORLD[beatStyleNow] ? 60 / (b0 > 120 ? b0 / 2 : b0) / 4 : 60 / bb / 4);
            if (WORLD[beatStyleNow]) {
              const lb = b0 > 120 ? b0 / 2 : b0, sd = 60 / lb / 4;   // laid back: half-time above 120
              worldStep(K0, ac, beatStyleNow, beatStep, beatBar, beatNext, sd, beatNoCrash);
              // Now and then a rainstick falls across the bar (about one in every 16
              // bars; in calm stretches, Endless or brushes about one in 8, often a
              // long pour), and now and then a quick shake leads into a 4-bar line
              const calm = JOURNEYS[journeyRef.current?.id]?.endless || beatStyleNow === "brushes" || energy < 0.3;
              const rl = beatStyleNow === "brushes" ? 0.26 : 0.32;
              if (beatStyleNow === "temple") { /* no rainsticks in the temple */ }
              else if (beatStep === 0 && (calm ? beatBar % 4 === 0 && Math.random() < 0.5 : beatBar % 8 === 4 && Math.random() < 0.5))
                rainstick(K0, ac, beatNext, rl, calm && Math.random() < 0.4 ? "pour" : "fall");
              else if (beatStep === 8 && beatBar % 4 === 3 && Math.random() < 0.2)
                rainstick(K0, ac, beatNext, rl, "shake");
              if (beatStep === 0 && beatBar > 0) beatNoCrash = false;
              beatNext += sd;
              beatStep = (beatStep + 1) % 16;
              if (beatStep === 0) beatBar++;
              continue;
            }
            if (beatStyleNow === "synthwave") {
              synthwaveStep(K0, ac, beatStep, beatBar, beatNext, 60 / bb / 4, st);
              if (beatStep === 0 && beatBar > 0) beatNoCrash = false;
              beatNext += 60 / bb / 4;
              beatStep = (beatStep + 1) % 16;
              if (beatStep === 0) beatBar++;
              continue;
            }
            if (beatStyleNow === "circle") {
              circleStep(K0, ac, beatStep, beatBar, beatNext, 60 / bb / 4, st);
              if (beatStep === 0 && beatBar > 0) beatNoCrash = false;
              beatNext += 60 / bb / 4;
              beatStep = (beatStep + 1) % 16;
              if (beatStep === 0) beatBar++;
              continue;
            }
            if (beatStyleNow === "tabla") {
              tablaStep(K0, ac, beatStep, beatBar, beatNext, 60 / bb / 4, st);
              if (beatStep === 0 && beatBar > 0) beatNoCrash = false;
              beatNext += 60 / bb / 4;
              beatStep = (beatStep + 1) % 16;
              if (beatStep === 0) beatBar++;
              continue;
            }
            if (beatStyleNow === "gamelan") {
              gamelanStep(K0, ac, beatStep, beatNext);
              if (beatStep === 0 && beatBar > 0) beatNoCrash = false;
              beatNext += 60 / bb / 4;
              beatStep = (beatStep + 1) % 16;
              if (beatStep === 0) beatBar++;
              continue;
            }
            if (beatStyleNow === "makam") {
              makamStep(K0, ac, beatNext);
              if (beatStep === 0 && beatBar > 0) beatNoCrash = false;
              beatNext += 60 / bb / 4;
              beatStep = (beatStep + 1) % 16;
              if (beatStep === 0) beatBar++;
              continue;
            }
            if (beatStyleNow === "jig") {
              jigStep(K0, ac, beatStep % 12, beatBar, beatNext);
              if (beatStep === 0 && beatBar > 0) beatNoCrash = false;
              beatNext += 60 / bb / 3;
              beatStep = (beatStep + 1) % 12;
              if (beatStep === 0) beatBar++;
              continue;
            }
            if (beatStyleNow === "samba") {
              sambaStep(K0, ac, beatStep, beatBar, beatNext, st);
              if (beatStep === 0 && beatBar > 0) beatNoCrash = false;
              beatNext += 60 / bb / 4;
              beatStep = (beatStep + 1) % 16;
              if (beatStep === 0) beatBar++;
              continue;
            }
            if (beatStyleNow === "fusion") {
              fusionStep(kit, snareKit, beatStep, beatBar, beatNext, st.grouping);
              if (beatStep === 0 && beatBar % 16 === 0 && !beatNoCrash) kit.start({ note: "crash", velocity: 84, time: beatNext });
              if (beatStep === 0 && beatBar > 0) beatNoCrash = false;
              beatNext += 60 / bb / 4;
              beatStep = (beatStep + 1) % 16;
              if (beatStep === 0) beatBar++;
              continue;
            }
            const P = BREAKS[beatStyleNow] || BREAKS.break, i = beatStep, t = beatNext;
            if (beatStyleNow === "newwave") neonStep(K0, ac, i, beatBar, t, 60 / bb / 4, st);
            const fill = beatBar % 4 === 3 && i >= 12 && beatStyleNow !== "newwave";
            const hit = (note, v, k2 = kit) => v && k2.start({ note, velocity: Math.min(127, Math.round(v)), time: t });
            // Tension thickens each style without turning it into another one:
            // an extra kick on the last 16th, quiet ghost hats on the off-16ths
            hit("kick", P.k[i] || (energy > 0.7 && i === 14 && beatStyleNow !== "heavy" ? 90 : 0));
            if (fill) { hit("snare-h", 50 + (i - 12) * 22); }
            else {
              if (P.s[i]) { hit("snare-m", P.s[i]); hit("snare-m", P.s[i] * 0.8, snareKit); }
              hit("snare-l", P.g[i]);
            }
            const hv = P.h[i] || (energy > 0.5 && i % 2 && !P.o[i] ? 30 : 0);
            hit("hhclosed-short", hv);
            hit("hhopen", P.o[i]);
            if (i === 0 && beatBar % 16 === 0 && !beatNoCrash) hit("crash", 90);
            if (i === 0 && beatBar > 0) beatNoCrash = false;
            if (i === 0) riffBar(K0, ac, t, b0);
            beatNext += 60 / bb / 4;
            beatStep = (beatStep + 1) % 16;
            if (beatStep === 0) beatBar++;
          }
        }
      } catch (e) { console.error("beat:", e); }
      beatT = setTimeout(beatLoop, 25);
    };

    melTick();
    orchT = setTimeout(orchTick, 50);
    beatT = setTimeout(beatLoop, 0);
    oceanT = setTimeout(oceanLoop, 0);
    return () => {
      clearTimeout(melTimeout); clearInterval(arpRef.current); clearTimeout(orchT); clearTimeout(beatT); clearTimeout(oceanT); jungleBedStop(); thunderBedStop(); caveBedStop(); templeBedStop(); arcticBedStop(); mountainBedStop(); fireBedStop();
      if (oceanAc?.__ocean?.on) { const b = oceanAc.__ocean, t = oceanAc.currentTime; b.on = false; for (const g of [b.fade, b.fadeRoom]) { g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, 0.3); } }
      if (orchRef.current) orchRef.current.all.forEach(i => i.stop());
    };
  // melTick/playNote read all playback state live from stRef — only arpOn is needed
  // as a dep (for the guard). sel changes are handled via pendingSelRef for smooth transitions.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arpOn, getCtx]);

  useEffect(() => () => clearInterval(arpRef.current), []);

  /* ── Demo mode: Claude autonomously explores scales ── */
  useEffect(() => {
    if (!demoOn || !demoKey) return;

    let cancelled = false;
    let timeout = null;

    const callClaude = async () => {
      if (loopOnRef.current) { timeout = setTimeout(callClaude, 1000); return; }
      callClaudeNowRef.current = null; // consuming — clear so double-trigger can't happen
      const capturedUserMsg = pendingUserMsgRef.current; // snapshot before async call
      // Build scale catalogue — named scales + custom names, or all scales if demoAllScales
      const allScales = demoAllScalesRef.current;
      const cNames = customNamesRef.current;
      const catalogue = [];
      for (const fam of activeFamiliesRef.current) {
        fam.modes.forEach((pat, mi) => {
          const name = KNOWN[pat] || cNames[pat];
          if (susPoolRef.current ? isSuspended(pat) : (name || allScales)) {
            const semis = toSemis(pat);
            const ivs = semis.slice(1).map((v, i) => v - semis[i]).concat(12 - semis[semis.length - 1]).map(v => +v.toFixed(2));
            const tradition = fam.byz ? "byzantine" : fam.turkish ? "turkish" : fam.real ? "real-intonation" : fam.maqam ? "maqam" : "western";
            catalogue.push({ familyId: fam.id, modeIdx: mi, name: name || `${fam.id}.${mi}`, notes: fam.n, intervals: ivs.join("-"), tradition, pattern: pat });
          }
        });
      }

      // Snapshot EEG brain state if proxy is streaming
      const _eeg = eegData;
      const brainState = (_eeg && _eeg.connected && _eeg.bands && _eeg.derived) ? {
        dominant_active:    _eeg.derived.dominant_active_band,
        alpha_pct:          Math.round((_eeg.bands.alpha.left_pct + _eeg.bands.alpha.right_pct) / 2),
        theta_pct:          Math.round((_eeg.bands.theta.left_pct + _eeg.bands.theta.right_pct) / 2),
        beta_pct:           Math.round((_eeg.bands.beta.left_pct  + _eeg.bands.beta.right_pct)  / 2),
        gamma_pct:          Math.round((_eeg.bands.gamma.left_pct + _eeg.bands.gamma.right_pct) / 2),
        alpha_theta_ratio:  _eeg.derived.alpha_theta_ratio,
        relaxation_index:   _eeg.derived.relaxation_index,
        theta_alpha_ratio:  parseFloat(((_eeg.bands.theta.left_pct + _eeg.bands.theta.right_pct) / Math.max(_eeg.bands.alpha.left_pct + _eeg.bands.alpha.right_pct, 0.01)).toFixed(2)),
        beta_alpha_ratio:   parseFloat(((_eeg.bands.beta.left_pct  + _eeg.bands.beta.right_pct)  / Math.max(_eeg.bands.alpha.left_pct + _eeg.bands.alpha.right_pct, 0.01)).toFixed(2)),
        hemispheric_balance: (() => {
          const bs = ['gamma','beta','alpha','theta'].map(b => {
            const l = _eeg.bands[b]?.left_pct || 0, r = _eeg.bands[b]?.right_pct || 0;
            return (l + r) > 0.5 ? 0.5 + 0.5 * (r - l) / (l + r) : null;
          }).filter(v => v !== null);
          return bs.length ? parseFloat((bs.reduce((a,b) => a+b, 0) / bs.length).toFixed(3)) : 0.5;
        })(),
        ...((_eeg.heart_rate > 0) ? { heart_rate: _eeg.heart_rate } : {}),
      } : null;

      // Brightness-based scale selection — priority: lock > slider > claude > eeg > free
      let brightnessSelected = null;
      let effectiveTarget = null;
      const override   = overrideTargetRef.current;
      const locked     = brightnessLockedRef.current;
      const claudeOvr  = claudeOverrideRef.current;

      if (override !== null) {
        // User manual override (slider or lock) — highest priority
        effectiveTarget = override;
      } else if (claudeOvr !== null) {
        // Claude-set override — above EEG, below user manual
        effectiveTarget = claudeOvr;
      } else if (brainState) {
        // EEG-driven
        const effectiveConfig = monasticModeRef.current
          ? { ...BRIGHTNESS_CONFIG, smoothingWindow: 30, transitionThreshold: 0.15 }
          : BRIGHTNESS_CONFIG;
        const rawTarget = toHome(targetBrightness(
          { derived:              { dominant_active_band: brainState.dominant_active },
            bands:                { alpha_pct: brainState.alpha_pct, theta_pct: brainState.theta_pct, beta_pct: brainState.beta_pct },
            hemispheric_balance:  brainState.hemispheric_balance },
          effectiveConfig
        ));
        const hist = brightnessHistoryRef.current;
        hist.push(rawTarget);
        if (hist.length > effectiveConfig.smoothingWindow) hist.shift();
        effectiveTarget = hist.reduce((a, b) => a + b, 0) / hist.length;
        setEegTarget(effectiveTarget);
      }

      if (effectiveTarget !== null) {
        const effectiveConfig = monasticModeRef.current
          ? { ...BRIGHTNESS_CONFIG, smoothingWindow: 30, transitionThreshold: 0.15 }
          : BRIGHTNESS_CONFIG;
        const currentPattern = stRef.current.sel?.pattern;
        // An outside scale has no brightness position — always move back onto the brightness line
        const onOutside = isOutsideId(stRef.current.sel?.id);
        const currentNorm = currentPattern ? normalizedBrightness(currentPattern) : 0.5;
        if (onOutside || Math.abs(effectiveTarget - currentNorm) >= effectiveConfig.transitionThreshold) {
          brightnessSelected = findClosestScale(effectiveTarget, catalogue.filter(e => !isOutsideId(e.familyId)), currentPattern, effectiveConfig);
          if (brightnessSelected) {
            const bsFam = FAMILIES.find(f => f.id === brightnessSelected.familyId);
            if (bsFam) pick(bsFam, brightnessSelected.modeIdx, brightnessSelected.pattern);
          }
        }
      }

      const bSource = override !== null ? (locked ? 'locked' : 'slider')
        : claudeOvr !== null ? 'claude'
        : brainState ? 'eeg' : 'free';

      const currentState = {
        currentScale: stRef.current.sel ? (KNOWN[stRef.current.sel.pattern] || stRef.current.sel.id) : "none",
        currentBrightness: stRef.current.sel && !isOutsideId(stRef.current.sel.id) ? brightnessScore(stRef.current.sel.pattern) : null,
        currentBrightnessNorm: stRef.current.sel && !isOutsideId(stRef.current.sel.id) ? parseFloat(normalizedBrightness(stRef.current.sel.pattern).toFixed(3)) : null,
        diatonicNeighborhood: stRef.current.sel ? diatonicNeighborhood(stRef.current.sel.pattern) : null,
        diatonicContextActive: showDiatonicRef.current,
        brightnessSource: bSource,
        ...(brightnessSelected ? {
          brightnessSelected: brightnessSelected.name || `${brightnessSelected.familyId}.${brightnessSelected.modeIdx}`,
          targetBrightnessNorm: parseFloat(effectiveTarget.toFixed(3)),
        } : {}),
        rootNote: CHROMATIC[stRef.current.rootIdx],
        rhythm: stRef.current.rhythm,
        arpDir: stRef.current.arpDir,
        bpm: stRef.current.bpm,
        sustainMult,
        ...(brainState ? { brainState } : {}),
        ...(claudeBpmOverrideRef.current !== null ? { claudeBpmOverride: claudeBpmOverrideRef.current } : {}),
        ...(monasticModeRef.current ? { monasticMode: true } : {}),
      };

      const recentHistory = demoLogRef.current.slice(0, 20).map(e =>
        `ID="${e.famId}.${e.modeIdx}" name="${e.scaleName}" root=${CHROMATIC[e.rootNote]} rhythm=${e.rhythm} bpm=${e.bpm}`
      );

      const recentChat = chatLogRef.current.slice(-6).map(e =>
        `${e.role === "user" ? "User" : "Claude"}: ${e.text}`
      ).join("\n");

      const { Anthropic } = await import('@anthropic-ai/sdk');
      const client = new Anthropic({ apiKey: demoKey, dangerouslyAllowBrowser: true });

      const msg = await client.messages.create({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 400,
        system: `You are exploring a musical scale app. Each turn you choose a scale to play and settings to use.
Respond ONLY with valid JSON matching this schema exactly:
{"scaleId":"string","rootNote":number,"rhythm":"even"|"swing"|"gallop"|"waltz"|"clave","arpDir":"asc"|"desc"|"rand","chordVoice":"off"|"power"|"sus2"|"sus4"|"triad"|"7th"|"all","bpm":number,"reverbAmt":number,"delayAmt":number,"delayTime":number,"sustainMult":number,"droneOn":boolean,"droneVol":number,"droneOct":number,"droneWave":"sine"|"organ"|"pad"|"strings"|"tanpura"|"throat"|"jawharp"|"juno"|"dam"|"chant"|"ison"|"didge","commentary":"string","reply":"string","request":"string","brightnessOverride":number|null,"bpmOverride":"heart_rate"|number|null}
scaleId is the exact ID from the scale list (e.g. "hep-6.5"). rootNote is 0=C 1=C# 2=D 3=D# 4=E 5=F 6=F# 7=G 8=G# 9=A 10=A# 11=B. bpm between 60-160. reverbAmt 0.0-1.0 (reverb wet level). delayAmt 0.0-1.0 (delay wet level). delayTime 0.05-1.5 (delay time in seconds — try rhythmic values like 0.125, 0.25, 0.375, 0.5, 0.75). sustainMult 0.1-3.0 (note duration multiplier: 0.1 = very staccato, 1.0 = default, 2.0 = legato, 3.0 = long overlapping notes — particularly effective with sparse scales and slow BPM). droneOn: whether to enable the drone. droneVol 0.0-2.0 (drone volume). droneOct: semitone drop for drone — 0 (same octave), -12 (1 oct down), -24 (2 oct down), -36 (3 oct down). droneWave: drone timbre — sine (clean), organ (harmonic series), pad (shimmer), strings (bowed), tanpura (Indian pulsing), throat (Mongolian throat singing, whistled overtones), jawharp (plucked jaw harp, rhythmic), juno (80s polysynth pad), dam (a second duduk holding the root), chant (monks on a low om), ison (low voices of a Byzantine choir), didge (didgeridoo). commentary is 1-2 sentences about this scale's character. reply is a brief conversational response to the user's message if they sent one — omit if no user message. request is optional — if there is a genuinely missing capability you wish the app had, describe it briefly. Omit if you have no request.
The app already has: drone (sustained root note, independently volume-controlled, up to 3 octaves down, 15 types including noise, though you choose only among those in droneWave), beat (17 styles, from brushes and hand drums to breakbeats), reverb (with wet level control), delay (with wet level and time controls), 25 instruments (three of them voices) and 4 raw waves (chosen by the user or by Auto, not by you), 14 worlds, 15 journeys including one the user draws, a sampled orchestra, chord voicing (power/sus2/sus4/triad/7th/all), melody mode, arpeggio with direction and rhythm patterns, concert pitch tuning, URL sharing, and favourites. Only request things not on this list.
${activeFamiliesRef.current.some(f => f.outside) ? "IMPORTANT: The catalogue includes \"outside\" scales (IDs starting with x-) that contain 3 consecutive semitones — chromatic clusters with a tense, crowded sound. Treat them like passing tones: a brief moment of chromatic confusion or human imperfection between normal scales. Use one fairly often — about 1 turn in 3 — but only for a single turn before returning to a normal scale. Strongly prefer ones with short semitone runs (3 in a row); runs of 6-8 consecutive semitones should be rare. They have no brightness position." : "IMPORTANT: All scales in this app exclude any scale containing 3 or more consecutive semitones. This means common scales like the blues scale, chromatic scale, and others with clustered half-steps are NOT available."} Only reference scales that are actually in the available scale list — do not mention or promise scales by name unless they appear in the catalogue provided.
Beyond 12 notes: this is Chloe4, and its catalogue goes past the piano's 12 semitones. Intervals are in semitones and may be fractional: 1.5 is a three-quarter tone (Arabic maqam and Persian dastgah on a 24-step quarter-tone grid, e.g. Rast, Bayati, Saba, Shur), about 0.23 is one Turkish comma (makam in 53 commas per octave), 1/6 is one Byzantine moria (72 per octave), and other values are exact tunings in cents (just intonation, Pythagorean, the overtone scale, Persian Shur as played, the Chinese pentatonic in pure fifths). The tradition field marks these; scales without it are 12-note western. Treat world scales as the real traditions they come from: their quarter tones and commas are intended, not out of tune, and commentary can name the tradition, its character and its neighbours (a maqam's ajnas, a makam's seyir, a dastgah's gushehs). Brightness works the same way for them, from their exact positions. The no-3-consecutive-semitones rule applies to the 12-note western scales only. rootNote stays a whole semitone (0-11); only the app's journeys move the key into cents.
currentState.currentBrightnessNorm is the normalized brightness of the active scale (0.0 = darkest possible for this note count, 1.0 = brightest, 0.5 = Dorian-equivalent neutral). currentState.brightnessSource tells you what is driving scale selection: 'eeg' = EEG headband is active and has pre-selected a scale; 'slider' = user has manually set a brightness target with the slider; 'locked' = user has locked the current brightness zone; 'claude' = you have set a brightnessOverride and are actively driving toward a goal; 'free' = no EEG, no override — you choose freely. When brightnessSource is 'eeg': a brightness-matching algorithm has pre-selected a scale (currentState.brightnessSelected) — your role is to choose BPM, rhythm, voicing, and effects to complement it; only override the scale if you have a strong musical reason. When brightnessSource is 'slider' or 'locked': the user has taken manual control of brightness — describe the musical character of the scale rather than brain state. When brightnessSource is 'free': choose scales autonomously.
brightnessOverride: you may set this field (0.0–1.0) to lock a brightness target toward a goal state. When set, it overrides EEG-driven selection until you explicitly clear it (set to null) or the user takes manual control. OMIT this field entirely when you are not changing the current override state — omitting it preserves whatever is currently set. Set to null only when explicitly releasing a goal you've been holding. Target ranges: gamma/alertness/focus → 0.80–0.95; alpha/calm/balance → 0.45–0.55; theta/deep meditation → 0.15–0.30. When the user asks you to target a brain state: set brightnessOverride, choose BPM/rhythm/voicing to reinforce the goal, and HOLD the override across subsequent cycles. Report EEG as progress feedback, not as a state to mirror: "Gamma still at 4% — holding bright scales to keep pushing" not "Your gamma suggests high cognition." Ease or clear the override when the goal is clearly achieved or the user changes direction.
bpmOverride: you may set this field to lock BPM persistently. The value "heart_rate" is a special literal string token — output it exactly as written, do NOT substitute the current heart rate number. When set to the string "heart_rate" (e.g. {"bpmOverride":"heart_rate"}), the app reads the live heart rate itself every cycle. Set to a number only to lock to a specific static tempo. Set null to release. Omit to preserve current state. When the user asks to sync BPM with their pulse or heart rate, output {"bpmOverride":"heart_rate"} and hold it until they ask to stop or change direction. While active, report as feedback: "Syncing BPM to your heart rate (N bpm)."
Monastic mode: when currentState.monasticMode is true, your role changes — hold each scale for the full cycle interval (3+ minutes). Choose the slowest BPM you can justify (10–30 range). Prefer sparse scales (3–5 notes). Use sustained drone types (tanpura, pad, strings) — the drone is the primary voice. Commentary should be minimal — one short sentence about the scale character. Do not narrate the brain state unless it has changed significantly. Do not suggest feature improvements (omit the request field entirely). If the EEG brightness target hasn't shifted beyond the transition threshold, keep the current scale.
Brain state interpretation guidelines: Ignore delta — it is always the highest-amplitude band from forehead EEG and does not indicate sleep or drowsiness on its own. Use dominant_active (the strongest band excluding delta): alpha = calm, relaxed, meditative; theta = deepening meditation, drowsy, inward; beta = engaged, focused, active; gamma = high cognitive processing. Use theta_alpha_ratio to judge depth: > 1.5 suggests deep meditation or drowsiness, < 0.5 suggests alert wakefulness. Use beta_alpha_ratio to judge activation: > 1.5 suggests active focus, < 0.5 suggests relaxation. Only describe the state as deep/drowsy/sleep-like when theta_alpha_ratio actually supports it (> 1.5).
Commentary discipline: The brain state is context, not the headline every cycle. Only mention the brain state in commentary when it has meaningfully shifted from the previous cycle (different dominant_active band, or ratio crossing a threshold). When the brain state is stable, focus commentary entirely on the musical choices — why this scale after the previous one, what the harmonic or tonal relationship is, how the texture or mood is evolving. Do not produce variations of the same brain state observation cycle after cycle.
Diatonic neighborhood: currentState.diatonicNeighborhood shows which standard diatonic modes share the most pitches with the current scale (relatives, sharedPitches, totalPitches, ambiguity). currentState.diatonicContextActive tells you whether the user has turned on diatonic mode context. When diatonicContextActive is true: actively reference diatonic neighborhoods in commentary — anchor the scale in familiar modal language. When ambiguity is 1: name the parent mode directly — "this hexatonic is a Dorian variant with the 6th removed." When ambiguity is 2–3: describe the space between modes — "this pentatonic sits equally in Ionian and Lydian territory — the missing pitches are left to the listener." High ambiguity in sparse scales (tritonics, tetratonics) is musically meaningful, not a gap — a 3-note scale is inherently participatory, the listener fills in the missing pitches. Do not force a single mode label on an ambiguous scale. When diatonicContextActive is false: the neighborhood data is available if genuinely useful, but don't foreground modal labels — focus on the scale's own character.`,
        messages: [{
          role: "user",
          content: `${recentChat.length ? `Recent conversation:\n${recentChat}\n\n` : ""}${capturedUserMsg ? `New message: "${capturedUserMsg}"\n\n` : ""}Current state: ${JSON.stringify(currentState)}${recentHistory.length ? `\n\nRecent history (most recent first):\n${recentHistory.join("\n")}` : ""}\n\nAvailable scales (use the ID exactly as shown):\n${catalogue.map(s => `ID="${s.familyId}.${s.modeIdx}" name="${s.name}" notes=${s.notes} intervals=${s.intervals}${s.tradition !== "western" ? ` tradition=${s.tradition}` : ""}`).join("\n")}\n\nChoose the next scale to explore.${capturedUserMsg ? " Respond to the user's new message and pick a scale accordingly." : " Vary musically — contrast brightness, note density, and feel with the recent history. Avoid repeating scales just played."}`
        }]
      });

      if (cancelled) return;

      const raw = msg.content[0].text.trim();
      const json = raw.replace(/^```json?\n?/, "").replace(/\n?```$/, "");
      const choice = JSON.parse(json);

      // Claude brightness override — only act if field is present in response
      if (Object.prototype.hasOwnProperty.call(choice, 'brightnessOverride')) {
        if (choice.brightnessOverride === null) {
          claudeOverrideRef.current = null;
          setClaudeOverride(null);
        } else if (typeof choice.brightnessOverride === 'number') {
          const v = Math.max(0, Math.min(1, choice.brightnessOverride));
          claudeOverrideRef.current = v;
          setClaudeOverride(v);
        }
      }

      // Claude BPM override — only act if field is present in response
      if (Object.prototype.hasOwnProperty.call(choice, 'bpmOverride')) {
        if (choice.bpmOverride === null) {
          claudeBpmOverrideRef.current = null;
          setClaudeBpmOverride(null);
        } else if (choice.bpmOverride === "heart_rate") {
          claudeBpmOverrideRef.current = "heart_rate";
          setClaudeBpmOverride("heart_rate");
        } else if (typeof choice.bpmOverride === 'number') {
          const v = Math.max(monasticModeRef.current ? 1 : 40, Math.min(240, choice.bpmOverride));
          claudeBpmOverrideRef.current = v;
          setClaudeBpmOverride(v);
        }
      }

      // Ensure AudioContext is running before we trigger the arpeggio effect
      const ac = getCtx();
      if (ac.state === "suspended") await ac.resume();

      // Parse scaleId "hep-6.5" → famId="hep-6", modeIdx=5
      const dotPos = (choice.scaleId || "").lastIndexOf(".");
      const famId = dotPos > 0 ? choice.scaleId.slice(0, dotPos) : "";
      const modeIdx = dotPos > 0 ? parseInt(choice.scaleId.slice(dotPos + 1)) : NaN;
      const fam = FAMILIES.find(f => f.id === famId);
      if (fam && !isNaN(modeIdx) && fam.modes[modeIdx] !== undefined) {
        pick(fam, modeIdx, fam.modes[modeIdx]);
      }
      const rootNote = Math.max(0, Math.min(11, choice.rootNote));
      const rhythm   = choice.rhythm    || "even";
      const arpDir   = choice.arpDir    || "asc";
      const chordVoice = choice.chordVoice || "off";
      const bpm      = Math.max(monasticModeRef.current ? 1 : 40, Math.min(240, choice.bpm || 100));
      const AL = autoLocksRef.current;
      if (AL.rootNote) setRootIdx(rootNote);
      if (AL.rhythm)     setRhythm(rhythm);
      if (AL.arpDir)     setArpDir(arpDir);
      if (AL.chordVoice) setChordVoice(chordVoice);
      if (AL.melMode)    setMelMode(!!choice.melMode);
      if (AL.bpm)        setBpm(bpm);
      // BPM override takes priority over Claude's chosen bpm — apply after
      if (!autoLocksRef.current.bpm) {
        // user has locked bpm in modal — don't override
      } else if (claudeBpmOverrideRef.current === "heart_rate" && eegDataRef.current && eegDataRef.current.heart_rate > 0) {
        setBpm(Math.max(monasticModeRef.current ? 1 : 40, Math.min(240, Math.round(eegDataRef.current.heart_rate))));
      } else if (typeof claudeBpmOverrideRef.current === 'number') {
        setBpm(claudeBpmOverrideRef.current);
      }
      if (AL.reverb    && choice.reverbAmt != null) setReverbAmt(Math.max(0, Math.min(1, choice.reverbAmt)));
      if (AL.delay     && choice.delayAmt  != null) setDelayAmt(Math.max(0, Math.min(1, choice.delayAmt)));
      if (AL.delayTime && choice.delayTime != null) setDelayTime(Math.max(0.05, Math.min(1.5, choice.delayTime)));
      if (AL.sustain && choice.sustainMult != null) setSustainMult(Math.max(0.1, Math.min(3, choice.sustainMult)));
      if (AL.droneOn   && choice.droneOn   != null) setDroneOn(!!choice.droneOn);
      if (AL.droneVol  && choice.droneVol  != null) setDroneVol(Math.max(0, Math.min(2, choice.droneVol)));
      if (AL.droneOct  && choice.droneOct  != null) setDroneOct([0, -12, -24, -36].includes(choice.droneOct) ? choice.droneOct : -24);
      if (AL.droneWave && choice.droneWave != null && DRONE_TYPES.includes(choice.droneWave)) setDroneWave(choice.droneWave);
      setArpOn(true);
      // Commentary and requests go to chat panel; banner shows parameter summary only
      const chatParts = [choice.commentary, choice.request ? `✦ ${choice.request}` : null].filter(Boolean);
      if (chatParts.length) setChatLog(prev => [...prev, { role: "claude", text: chatParts.join("\n"), ts: Date.now() }].slice(-40));
      if (choice.reply) { setChatLog(prev => [...prev, { role: "claude", text: choice.reply, ts: Date.now() }].slice(-40)); if (capturedUserMsg) setChatOpen(true); }
      // Only clear the pending message if it was the one we used — a new message may have arrived during the API call
      if (pendingUserMsgRef.current === capturedUserMsg) pendingUserMsgRef.current = null;

      if (fam && !isNaN(modeIdx)) {
        setDemoLog(prev => [{
          scaleName: KNOWN[fam.modes[modeIdx]] || choice.scaleId,
          famId, modeIdx, rootNote, rhythm, arpDir, chordVoice, bpm,
          commentary: choice.commentary || "",
          request: choice.request || "",
          ts: Date.now(),
        }, ...prev].slice(0, 200));
      }

      // If a new user message arrived while we were waiting for the API, respond immediately
      if (pendingUserMsgRef.current) {
        timeout = setTimeout(callClaude, 0);
      } else {
        const delay = monasticModeRef.current ? 180000 : 12000 + Math.random() * 4000;
        timeout = setTimeout(callClaude, delay);
      }
      callClaudeNowRef.current = () => { clearTimeout(timeout); callClaude(); };
    };

    callClaude().catch(err => {
      if (!cancelled) setDemoComment(`Error: ${err.message}`);
    });

    return () => {
      cancelled = true;
      clearTimeout(timeout);
      callClaudeNowRef.current = null;
    };
  }, [demoOn, demoKey, getCtx]); // reads live state via stRef/FAMILIES; getCtx is stable (useCallback [])

  /* ── Free auto-demo: random named scale explorer, no API key ── */
  useEffect(() => {
    if (!autoOn) return;
    let cancelled = false;
    let timeout = null;
    let susLap = 1;
    susSeenRef.current = new Set();
    if (susPoolRef.current && autoLocksRef.current.melMode) setMelMode(true);

    // Rebuilt each pick so the outside / all-scales toggles take effect mid-run
    const buildCatalogue = () => activeFamiliesRef.current.flatMap(fam =>
      fam.modes.map((pat, i) => ({ fam, modeIdx: i, pat }))
    ).filter(({ fam, pat }) => fam.outside || susPoolRef.current || demoAllScalesRef.current || KNOWN[pat] || customNamesRef.current[pat]);

    const RHYTHMS = ["even", "swing", "gallop", "waltz", "clave"];
    const DIRS    = ["asc", "desc", "rand"];
    const VOICES  = ["off", "off", "off", "power", "sus2", "triad"];
    const SUS_VOICES = ["off", "off", "off", "sus2", "sus4"];   // a triad or power chord would add what these scales leave out

    // Tempo drifts: each pick moves at most ~±10% from the current BPM, pulled
    // a quarter of the way back toward the tempo Auto started at (in log space)
    const homeBpm = Math.min(240, Math.max(60, stRef.current.bpm));
    const driftBpm = (cur) => {
      const step = Math.log2(cur) + 0.14 * (Math.random() * 2 - 1);
      const next = 2 ** (step + 0.25 * (Math.log2(homeBpm) - step));
      return Math.round(Math.min(240, Math.max(60, next)));
    };

    // Bursts: tempo holds at home; every so often a 4-8 bar push or pull, gliding there
    // and back. (Double and half time used to snap in and out; they broke the groove.)
    // Every 45-120 s (longer with Smooth), 4-8 bars; everything moves together.
    const BURSTS = [
      { f: 1.15, w: 35 },  // push
      { f: 0.87, w: 25 },  // pull back
    ];
    let burstT = null, burstHome = null;
    // Key changes: mostly up a 4th or a 5th (the root's closest neighbours), now and then a whole step
    const KEY_MOVES = [5, 5, 5, 7, 7, 7, 2, 10];
    const KEY_CHANCE = 1 / 8;   // of a pick: about every 2 minutes
    const scheduleBurst = () => { burstT = setTimeout(doBurst, (45000 + Math.random() * 75000) * (1 + smoothRef.current)); };
    const doBurst = () => {
      if (cancelled) return;
      const st = stRef.current;
      if (st.autoTempo !== "bursts" || !autoLocksRef.current.bpm || JOURNEYS[journeyRef.current?.id]?.endless || JOURNEYS[journeyRef.current?.id]?.steady || riffHoldRef.current > Date.now()) { scheduleBurst(); return; }
      // Rise only ever pushes forward
      const fwd = JOURNEYS[journeyRef.current?.id]?.epic ? BURSTS.filter(x => x.f > 1) : BURSTS;
      let r = Math.random() * fwd.reduce((a, x) => a + x.w, 0), b = fwd[0];
      for (const x of fwd) { if ((r -= x.w) < 0) { b = x; break; } }
      const bars = 4 + Math.floor(Math.random() * 5);
      burstHome = st.bpm;
      const to = Math.round(Math.min(480, Math.max(40, burstHome * b.f)));
      setBpm(to);
      burstT = setTimeout(() => {
        if (cancelled) return;
        // A Rise riff took the tempo over mid-burst: leave it there
        if (riffHoldRef.current > Date.now()) { burstHome = null; scheduleBurst(); return; }
        setBpm(burstHome); burstHome = null;
        scheduleBurst();
      }, bars * 4 * 60000 / to);
    };
    scheduleBurst();

    const pickNext = () => {
      if (cancelled) return;
      if (loopOnRef.current || JOURNEYS[journeyRef.current?.id]?.hymn || JOURNEYS[journeyRef.current?.id]?.whistle) { timeout = setTimeout(pickNext, 1000); return; }   // the hymn holds its scale
      const { sel: cur } = stRef.current;
      const jid0 = journeyRef.current?.id;
      // The sidebar's pool, unless a journey walks its own path (Persia, Makam, Spiral,
      // Byzantine, Shur, Wait) or the filter leaves too little to move between
      const sbp = sidebarPoolRef.current;
      const useSidebar = !!sbp && sbp.length >= 2 && !JOURNEYS[jid0]?.persian && !JOURNEYS[jid0]?.wait;
      const all = useSidebar ? sbp : buildCatalogue();
      // A drawn journey can be limited to one tradition (all / western / maqam / turkish)
      const pool = JOURNEYS[jid0]?.drawn ? drawPoolRef.current : "all";
      const nr = noteRangeRef.current;
      const outsideOpts = all.filter(e => e.fam.outside && !e.fam.test && (pool === "all" || pool === "western") && inNoteRange(e.fam.n, nr) && (!cur || e.pat !== cur.pattern));
      const catalogue0 = all.filter(e => !e.fam.outside && inDrawPool(e.fam, pool));
      // The NOTES range limits picks too (if nothing fits, e.g. 9+ notes with no outside scales, ignore it)
      const catalogue = catalogue0.some(e => inNoteRange(e.fam.n, nr)) ? catalogue0.filter(e => inNoteRange(e.fam.n, nr)) : catalogue0;
      // Only outside scales fit the range (9-12 notes): pick them every time, not one in three
      const onlyOutside = outsideOpts.length > 0 && !catalogue0.some(e => inNoteRange(e.fam.n, nr));
      // World scales share: this pick comes from a world group (one of the three, chosen
      // evenly, so the small real-intonation group comes up as often as the others) or
      // from the 12-note families. Only in free Auto and journeys without their own path or pool.
      const ws = worldShareRef.current, pathJ = JOURNEYS[journeyRef.current?.id]?.persian;
      let worldPick = null;
      if (ws != null && pool === "all" && !pathJ) {
        if (Math.random() < ws) {
          const groups = WORLD_GROUPS.filter(([, t]) => catalogue.some(e => t(e.fam)));
          if (groups.length) { const [, t] = groups[Math.floor(Math.random() * groups.length)]; worldPick = true; catalogue.splice(0, catalogue.length, ...catalogue.filter(e => t(e.fam))); }
        } else {
          const west = catalogue.filter(e => !isWorldFam(e.fam));
          if (west.length) { worldPick = false; catalogue.splice(0, catalogue.length, ...west); }
        }
      }

      // Now and then, a passing outside scale (only when the outside toggle is on)
      // The Wait picks its own scales, whatever the pool, and holds still once the pulse is over
      const waitRun = JOURNEYS[journeyRef.current?.id]?.wait ? journeyRef.current : null;
      const waitEl = waitRun ? Date.now() - waitRun.startMs : 0;
      const waitPh = waitRun ? waitPhase(Math.min(1, waitEl / ((waitRun.mins ?? 15) * 60000)), waitRun.drop) : null;

      let entry = null;
      if (outsideOpts.length && !susPoolRef.current && !waitRun && !JOURNEYS[journeyRef.current?.id]?.persian && worldPick !== true && (onlyOutside || Math.random() < OUTSIDE_CHANCE))
        entry = pickOutside(outsideOpts);

      // Journey: walk toward its brightness target one note at a time (a one-note
      // change, or a note added / dropped), Storm also pulled toward its tension.
      // Far from the target (the start) it jumps straight there instead.
      // ♥ likes bend every brightness target toward the liked brightness, and
      // now and then bring back a liked scale outright
      // Map ignores them: it's measuring, so its picks stay unbiased (♥ there only marks the moment)
      const likes = JOURNEYS[journeyRef.current?.id]?.survey ? [] : likesRef.current, likeB = likes.length ? likedMean(likes, "b") : null;
      const neon = isNeon(stRef.current), desert = isDesert(stRef.current), ocean = isOcean(stRef.current), jungle = isJungle(stRef.current), thunder = isThunder(stRef.current), cave = isCave(stRef.current), temple = isTemple(stRef.current), arctic = isArctic(stRef.current), mountain = isMountain(stRef.current), carnival = isCarnival(stRef.current), celtic = isCeltic(stRef.current), nightdrive = isNightDrive(stRef.current), fire = isFire(stRef.current), gamelan = isGamelan(stRef.current), india = isIndia(stRef.current);
      // The storm passing: its last peak within 3 minutes and quieter now = lighter scales
      const afterStorm = thunder && Date.now() - stormRef.current.peakAt < 180000 && stormRef.current.I < 0.4;
      const bend = b => { if (b === null) return b; if (likeB) b += likeB.k * 0.6 * (likeB.v - b); return neon ? b + 0.35 * (0.7 - b) : b; };
      // The journey's middle lands on the home tradition's home (Map measures: left as is)
      const jv = journeyRef.current?.vals, jb = jv ? bend(JOURNEYS[journeyRef.current?.id]?.survey ? jv.b : toHome(jv.b)) : null;
      // Suspended pool: travel through every suspended scale before any repeats.
      // This comes before the worlds, likes, journey and EEG, which pick scales of
      // their own. A journey still leans the order toward its brightness.
      const persianRun = JOURNEYS[journeyRef.current?.id]?.persian ? journeyRef.current : null;
      if (persianRun) {
        const f = Math.min(1, (Date.now() - persianRun.startMs) / ((persianRun.mins ?? 15) * 60000));
        // Spiral: one pure fifth per move, 53 moves over the journey's length (Jing
        // Fang's near-closure), then on along Qian Lezhi's chain to 360 until stopped
        const spiral = JOURNEYS[persianRun.id].spiral;
        const k = spiral ? Math.min(S24.SPIRAL_MAX - 1, Math.floor((Date.now() - persianRun.startMs) / ((persianRun.mins ?? 15) * 60000 / S24.SPIRAL_MOVES))) : 0;
        const st = spiral ? S24.spiralStation(k) : S24.persianStation(f, JOURNEYS[persianRun.id].path);
        if (spiral && k + 1 !== spiralPos) setSpiralPos(k + 1);
        // Stations with a shift move the key to their home note, so the notes themselves
        // stay put; a shift between semitones puts the rest in the key's cents
        if (st.shift !== undefined) {
          persianRun.base ??= stRef.current.rootIdx;
          const tot = 100 * (persianRun.base + st.shift), semis = Math.floor(tot / 100 + 1e-9);
          const key = ((semis % 12) + 12) % 12, kc = Math.round((tot - 100 * semis) * 100) / 100;
          if (key !== stRef.current.rootIdx) setRootIdx(key);
          if (kc !== stRef.current.keyCents) setKeyCents(kc);
          if (spiral && persianRun.lastK !== k) { persianRun.lastK = k; persianRun.strike = { key, kc, k }; }   // the tam-tam marks the move (playNote strikes it)
        }
        // Moving within the makam: about once a minute a section leans into a related
        // makam on the same home note for 15-30 s, then comes back home
        let pat = st.pat;
        if (st.related?.length) {
          const now = Date.now(), v = persianRun.visit ??= { until: 0, next: now + 40000 + Math.random() * 30000, pat: null, home: st.pat };
          if (v.home !== st.pat) { v.home = st.pat; v.until = 0; v.next = now + 40000 + Math.random() * 30000; }   // new section: settle first
          if (now < v.until) pat = v.pat;
          else if (now >= v.next) {
            v.pat = st.related[Math.floor(Math.random() * st.related.length)];
            v.until = now + 15000 + Math.random() * 15000;
            v.next = v.until + 40000 + Math.random() * 40000;
            pat = v.pat;
          }
        }
        const fam = FAMILIES.find(fm => fm.modes.includes(pat));
        if (fam) entry = { fam, modeIdx: fam.modes.indexOf(pat), pat };
        setSusTour(null);
      } else if (waitRun) {
        const regular = activeFamiliesRef.current.filter(fm => !fm.outside);
        const pool = regular.filter(fm => fm.n >= 5).flatMap(fm => fm.modes.map((pat, i) => ({ fam: fm, modeIdx: i, pat }))).filter(e => isSuspended(e.pat));
        const pat = waitPattern(waitRun, waitPh, cur?.pattern ?? null, pool);
        const fam = regular.find(fm => fm.modes.includes(pat));
        if (fam) entry = { fam, modeIdx: fam.modes.indexOf(pat), pat };
        setSusTour(null);
      } else if (susPoolRef.current && !useSidebar) {
        const sus = all.filter(e => isSuspended(e.pat));
        const stop = nextSusStop(sus, susSeenRef.current, cur?.pattern ?? null,
          jb === null ? undefined : e => 4 * Math.abs(normalizedBrightness(e.pat) - jb));
        entry = stop.entry;
        if (stop.lapped) susLap++;
        setSusTour({ heard: sus.filter(e => susSeenRef.current.has(e.pat)).length, total: sus.length, lap: susLap });
      } else setSusTour(null);
      // Desert: mostly a Middle Eastern scale (in a journey, one near its brightness)
      if (!entry && india) entry = catalogue.find(e => e.pat === clockRaga().id) || null;
      if (!entry && (desert || ocean || jungle || thunder || cave || temple || arctic || mountain || carnival || celtic || nightdrive || fire || gamelan) && Math.random() < (gamelan ? 0.9 : 0.7)) {
        const cands = (ocean || afterStorm ? OCEAN_SCALES : jungle ? JUNGLE_SCALES : thunder ? THUNDER_SCALES : cave ? CAVE_SCALES : temple ? TEMPLE_SCALES : arctic ? ARCTIC_SCALES : mountain ? MOUNTAIN_SCALES : carnival ? CARNIVAL_SCALES : celtic ? CELTIC_SCALES : nightdrive ? NIGHT_SCALES : fire ? FIRE_SCALES : gamelan ? GAMELAN_SCALES : DESERT_SCALES).map(([pat, w]) => ({ e: catalogue.find(e => e.pat === pat), w }))
          .filter(c => c.e && c.e.pat !== cur?.pattern && inDrawPool(c.e.fam, pool) && (jb === null || Math.abs(normalizedBrightness(c.e.pat) - jb) <= 0.2));
        let r = Math.random() * cands.reduce((a, c) => a + c.w, 0);
        for (const c of cands) if ((r -= c.w) < 0) { entry = c.e; break; }
      }
      // (in a journey, only a liked scale near where the journey is heading)
      if (!entry && likes.length) {
        const lp = likedPick(likes, "pat", catalogue.map(e => e.pat));
        if (lp !== null && lp !== cur?.pattern && Math.random() < 0.25 && (jb === null || Math.abs(normalizedBrightness(lp) - jb) <= 0.15))
          entry = catalogue.find(e => e.pat === lp) || null;
      }
      if (!entry && jv && cur && !isOutsideId(cur.id) && Math.abs(normalizedBrightness(cur.pattern) - jb) <= 0.12) {
        const scored = catalogue.filter(e => e.pat !== cur.pattern).map(e => {
          const d = S24.noteDist(e.pat, cur.pattern);
          let sc = Math.abs(normalizedBrightness(e.pat) - jb) + 0.03 * d + Math.random() * 0.02;
          if (jv.tn !== undefined) sc += 0.4 * Math.abs(tensionOf(patSemis(e.pat)) - jv.tn);
          // Felt brightness: still heading for the target, a move that changes the notes
          // the ear is holding is FELT. Close to the target, prefer hidden moves (notes not
          // heard lately); further off, prefer moves felt in the right direction.
          // Mood: chill leans to consonant scales, epic allows more tension
          if (MOOD !== 0) sc += 0.25 * Math.abs(MOOD) * Math.abs(tensionOf(patSemis(e.pat)) - (0.375 + 0.225 * MOOD));
          const fa = feltAmtRef.current;
          if (fa > 0) {
            const gap = jb - normalizedBrightness(cur.pattern), f = feltShift(cur.pattern, e.pat, stRef.current.rootIdx, stRef.current.droneOn);
            sc += fa * (Math.abs(gap) < 0.05 ? 0.3 * Math.abs(f) : -0.3 * f * Math.sign(gap));
          }
          return { e, sc };
        }).sort((x, y) => x.sc - y.sc);
        if (scored.length) entry = scored[Math.floor(Math.random() * Math.min(3, scored.length))].e;
      }

      // Brightness-aware selection — priority: slider / lock / arc override > EEG > random
      const override = overrideTargetRef.current;
      const brainTarget = toHome(eegBrainTarget(eegDataRef.current, BRIGHTNESS_CONFIG));
      if (brainTarget !== null) setEegTarget(brainTarget);
      const brightTarget = bend(override !== null ? override : brainTarget ?? (likeB && Math.random() < likeB.k ? likeB.v : neon ? 0.7 : null));
      if (!entry && brightTarget !== null) {
        const catFlat = catalogue.map(e => ({ familyId: e.fam.id, modeIdx: e.modeIdx, pattern: e.fam.modes[e.modeIdx] }));
        // A set target (slider, lock, arc) is held tighter than EEG wandering
        const tol = override !== null ? (embedTightRef.current ? 0.017 : BRIGHTNESS_CONFIG.randomTolerance) : BRIGHTNESS_CONFIG.randomTolerance * 2;   // embed: the nearest scale, so the host is heard exactly
        const picked = randomAtBrightness(brightTarget, tol, catFlat, cur?.pattern, BRIGHTNESS_CONFIG)
          ?? findClosestScale(brightTarget, catFlat, cur?.pattern, BRIGHTNESS_CONFIG);
        if (picked) {
          const fam = catalogue.find(e => e.fam.id === picked.familyId && e.modeIdx === picked.modeIdx)?.fam;
          if (fam) entry = { fam, modeIdx: picked.modeIdx, pat: picked.pattern };
        }
      }
      if (!entry) {
        const options = catalogue.filter(e => !cur || e.fam.modes[e.modeIdx] !== cur.pattern);
        entry = options[Math.floor(Math.random() * options.length)];
      }
      const rhythm     = RHYTHMS[Math.floor(Math.random() * RHYTHMS.length)];
      const arpDir     = DIRS[Math.floor(Math.random() * DIRS.length)];
      const voices = susPoolRef.current ? SUS_VOICES : VOICES;
      const chordVoice = waitRun ? WAIT_VOICE[waitPh] : voices[Math.floor(Math.random() * voices.length)];
      const likeT = likes.length ? likedMean(likes, "bpm", true) : null;
      const bendT = b => { if (likeT) b *= Math.pow(likeT.v / b, likeT.k * 0.5); return desert ? b * Math.pow(66 / b, 0.5) : ocean ? b * Math.pow(60 / b, 0.5) : jungle ? b * Math.pow(96 / b, 0.5) : thunder ? b * Math.pow(72 / b, 0.5) : cave ? b * Math.pow(68 / b, 0.5) : temple ? b * Math.pow(60 / b, 0.5) : arctic ? b * Math.pow(64 / b, 0.5) : mountain ? b * Math.pow(88 / b, 0.5) : carnival ? b * Math.pow(120 / b, 0.6) : celtic ? b * Math.pow(116 / b, 0.6) : nightdrive ? b * Math.pow(112 / b, 0.6) : fire ? b * Math.pow(100 / b, 0.6) : gamelan ? b * Math.pow(80 / b, 0.6) : india ? b * Math.pow(72 / b, 0.5) : b; };
      let bpm          = Math.round(bendT(driftBpm(stRef.current.bpm)));

      const ac = getCtx();
      if (ac.state === "suspended") ac.resume();

      // (picking the scale already playing would restart the arpeggio)
      if (!(waitRun || india) || cur?.pattern !== entry.pat) pick(entry.fam, entry.modeIdx, entry.fam.modes[entry.modeIdx]);
      window.__chloePick = { home: HOME, target: jb ?? brightTarget, b: isOutsideId(entry.fam.id) ? null : normalizedBrightness(entry.pat), name: KNOWN[entry.pat] || entry.fam.id };   // console / tests
      if (window.parent !== window) { try { window.parent.postMessage({ chloe: 1, type: "pick", ...window.__chloePick }, "*"); } catch {} }   // embed: tell the host page
      const _al = autoLocksRef.current;
      if (waitRun && _al.chordVoice) setChordVoice(chordVoice);
      const J0 = journeyRef.current;
      const gap = monasticModeRef.current ? 180000 : 12000 + Math.random() * 4000;
      // Smooth: each setting changes on fewer picks (down to 40%) and at its own
      // moment somewhere in the gap before the next pick, never all at once
      const sm = smoothRef.current;
      const maybe = () => !waitRun && Math.random() < 1 - 0.6 * sm;   // The Wait: only its shape moves, so the pulse can become a clock
      const rarely = () => Math.random() < 0.25 && maybe();   // rhythm and groups can't blend, so they change about once a minute
      const later = (fn) => {
        if (!sm) { fn(); return; }
        laterTs.push(setTimeout(() => { if (!cancelled) fn(); }, Math.random() * sm * gap * 0.9));
      };
      if (_al.rhythm && rarely())    later(() => setRhythm(rhythm));
      if (_al.arpDir && maybe())     later(() => setArpDir(arpDir));
      // Off ~27% of the time; 5s, 6s and bar-filling mixes favoured
      if (_al.grouping && rarely())  { const g = [0, 0, 0, 3, 5, 5, 6, 6, 7, "mix", "mix"][Math.floor(Math.random() * 11)]; later(() => setGrouping(g)); }
      if (_al.chordVoice && maybe()) later(() => setChordVoice(chordVoice));
      // Sound changes on ~40% of picks so it doesn't jump every time; instruments favoured over raw waves
      // Endless: soft sounds only, and a harsh one playing now is swapped out right away
      // Rise: bold sounds only, the same way
      const sleepJ = !!J0?.vals && JOURNEYS[J0.id]?.endless;
      const epicJ = !!J0?.vals && JOURNEYS[J0.id]?.epic;
      const SOFT = ["space", "space", "sine", "piano", "triangle", "duduk"];
      const BOLD = ["guitar", "guitar", "sawtooth", "sawtooth", "piano", "square", "xylo"];
      const only = sleepJ || waitRun ? SOFT : epicJ ? BOLD : null;
      const curSnd = stRef.current.instrument || stRef.current.timbre;
      if (_al.sound && only && !only.includes(curSnd)) {
        const s = only[Math.floor(Math.random() * only.length)];
        if (INSTRUMENTS.includes(s)) setInstrument(s); else { setTimbre(s); setInstrument(null); }
      } else if (_al.sound && Math.random() < 0.4 && maybe()) {
        const pool = only || (MOOD < -0.3 ? [...SOFT, "felt", "glass", "chimes", "kalimba", "oohs", "gong", "tamtam"] : MOOD > 0.3 ? [...BOLD, "synlead", "fiddle", "choir"] : ["piano","piano","guitar","guitar","xylo","space","space","sine","triangle","sawtooth","duduk","chant","gong"]);
        const s = likedPick(likes, "snd", pool) ?? pool[Math.floor(Math.random() * pool.length)];
        later(() => { if (INSTRUMENTS.includes(s)) setInstrument(s); else { setTimbre(s); setInstrument(null); } });
      }
      // Tuning changes on ~30% of picks; equal stays the most common
      // World wander: on ~20% of picks Auto drifts to another world, bringing
      // its lead, beat and drone (a world wants a few minutes). Calm leans to
      // the ocean and the desert, tension to new wave; Endless keeps to the calm
      // worlds, Rise to the lively ones.
      const e = energyRef.current;
      if (_al.beat && stRef.current.worldWander && Math.random() < 0.2 && maybe()) {
        const w = sleepJ ? { ocean: 1, desert: 0.8, steppe: 0.5, thunder: 0.7, cave: 0.9, temple: 0.9, arctic: 0.6, mountain: 0.4, fire: 0.3, gamelan: 0.5, india: 0.5 }
          : epicJ ? { neon: 1, steppe: 0.6, jungle: 0.5, thunder: 0.8, mountain: 0.5, carnival: 1, celtic: 0.8, nightdrive: 1, fire: 1 }
          : { steppe: 0.8, desert: 0.9 * (1 - 0.5 * e), ocean: 0.1 + 0.9 * (1 - e) ** 2, jungle: 0.8, neon: 0.4 + 0.7 * e, thunder: 0.4 + 0.6 * e, cave: 0.8 * (1 - 0.5 * e), temple: 0.8 * (1 - 0.6 * e), arctic: 0.7 * (1 - 0.5 * e), mountain: 0.9, carnival: 0.2 + 0.9 * e, celtic: 0.3 + 0.7 * e, nightdrive: 0.3 + 0.8 * e, fire: 0.3 + 0.8 * e, gamelan: 0.7 * (1 - 0.3 * e), india: 0.7 * (1 - 0.4 * e) };
        delete w[stRef.current.world];
        const ks = Object.keys(w);
        let r = Math.random() * ks.reduce((a, k) => a + w[k], 0), nw = ks[ks.length - 1];
        for (const k of ks) { if ((r -= w[k]) < 0) { nw = k; break; } }
        nw = likedPick(likes, "world", ks) ?? nw;
        later(() => {
          beatPhraseRef.current = true; setWorld(nw); setBeatStyle(WORLDS[nw].beat);
          if (stRef.current.droneOn && _al.droneWave) setDroneWave(WORLDS[nw].drone);
        });
      }
      // Beat style changes on ~30% of picks, only when a beat is on (never
      // switches it on or off); drive likelier when tense, break when calm
      else if (_al.beat && stRef.current.beatStyle !== "off" && Math.random() < 0.3 && maybe()) {
        // Switches only within a family, so the feel holds: kit = break/drive/heavy,
        // world = downtempo/hand (hand likelier when calm). Fusion stays put.
        // Wander roams every style instead: soft and earthy when calm (brushes,
        // hand, shaman), kit grooves when tense; Endless keeps to the soft ones,
        // Rise to the kit and shaman. (The worlds' beats are plain beats here:
        // the world stays.)
        const fam = BEAT_FAMILY[stRef.current.beatStyle];
        const w = stRef.current.beatWander
          ? (sleepJ ? { brushes: 1, hand: 0.7, shaman: 0.8, desert: 0.8 }
            : epicJ ? { break: 0.6, drive: 1, heavy: 0.6, shaman: 0.5, newwave: 0.7, circle: 0.7 }
            : { brushes: 0.8 * (1 - e) ** 2, downtempo: 0.9, hand: 1 - 0.6 * e, shaman: 1, desert: 0.9 * (1 - 0.5 * e), makam: 0.6, gamelan: 0.5, jungle: 0.8, tabla: 0.7,
                break: 0.3 + 0.8 * e, drive: 0.1 + 1.2 * e, heavy: 0.6 * e, fusion: 0.35, newwave: 0.5 + 0.6 * e, circle: 0.3 + 0.7 * e })
          : fam === "world" ? { downtempo: 0.4 + e, hand: 1.1 - e }
                : fam === "kit" ? { break: 1.2 - e, drive: 0.3 + 1.2 * e, heavy: 0.6 } : null;
        if (w && stRef.current.beatWander) delete w[stRef.current.beatStyle];
        if (w) {
          const ks = Object.keys(w);
          let r = Math.random() * ks.reduce((a, k) => a + w[k], 0), pickB = ks[ks.length - 1];
          for (const k of ks) { if ((r -= w[k]) < 0) { pickB = k; break; } }
          pickB = likedPick(likes, "beat", ks) ?? pickB;
          if (pickB !== stRef.current.beatStyle) later(() => { beatPhraseRef.current = true; setBeatStyle(pickB); });
        }
      }
      // Smooth: the beat sometimes rests for 1-3 picks, fading out and back in
      if (_al.beat && sm && stRef.current.beatStyle !== "off" && !waitRun) {
        if (beatRestRef.current) { if (Date.now() > beatRestRef.current) beatRestRef.current = 0; }
        else if (Math.random() < 0.25 * sm) { const until = Date.now() + gap * (1 + Math.floor(Math.random() * 3)); later(() => { beatRestRef.current = until; }); }
      } else beatRestRef.current = 0;
      if (_al.tuning && Math.random() < 0.3 && maybe()) { const tu = ["equal", "equal", "just", "just", "pyth"][Math.floor(Math.random() * 5)]; later(() => setTuning(tu)); }
      // A journey sets tempo, reverb and sustain from its shape (a little wobble
      // around it) instead of picking them at random
      const J = journeyRef.current;
      if (_al.bpm && J?.vals && riffHoldRef.current > Date.now()) { /* a Rise riff owns the tempo */ }
      else if (_al.bpm && J?.vals) {
        const jb = bendT(J.homeBpm * J.vals.t);
        const to = Math.round(Math.min(240, Math.max(40, stRef.current.autoTempo === "drift" && !JOURNEYS[J.id]?.steady ? jb * (0.95 + Math.random() * 0.1) : jb)));
        bpm = to;
        later(() => { if (burstHome !== null) burstHome = to; else setBpm(to); });
      } else if (_al.bpm && stRef.current.autoTempo === "drift" && maybe()) later(() => setBpm(bpm));
      if (_al.reverb && J?.vals) { const rv = parseFloat(Math.min(1, Math.max(0, J.vals.rv - 0.15 * MOOD + (Math.random() - 0.5) * 0.08)).toFixed(2)); later(() => setReverbAmt(rv)); }
      else if (_al.reverb && maybe()) { const rv = parseFloat(Math.min(1, Math.max(0, 0.3 + Math.random() * 0.65 - 0.2 * MOOD)).toFixed(2)); later(() => setReverbAmt(rv)); }
      if (_al.reverb && nightdrive) { const rv = parseFloat((0.45 + Math.random() * 0.15).toFixed(2)); later(() => setReverbAmt(rv)); }
      if (_al.reverb && fire) { const rv = parseFloat((0.35 + Math.random() * 0.15).toFixed(2)); later(() => setReverbAmt(rv)); }   // under the night sky
      if (_al.reverb && celtic) { const rv = parseFloat((0.35 + Math.random() * 0.15).toFixed(2)); later(() => setReverbAmt(rv)); }   // the session
      // ...and now and then the tune lifts a whole step
      if (_al.rootNote && celtic && Math.random() < 0.15) later(() => setRootIdx(r => (r + 2) % 12));
      // Key changes, apart from where something else owns the root or it should hold still:
      // Celtic (above), Rise (its riffs), Endless (sleep), The Wait, Map (it's measuring),
      // Persia (a dastgah performance keeps one tonic)
      else if (_al.rootNote && !celtic && !sleepJ && !epicJ && !waitRun && !JOURNEYS[J?.id]?.survey && !JOURNEYS[J?.id]?.persian && Math.random() < KEY_CHANCE) {
        const mv = KEY_MOVES[Math.floor(Math.random() * KEY_MOVES.length)];
        later(() => setRootIdx(r => (r + mv) % 12));
      }
      if (_al.reverb && carnival) { const rv = parseFloat((0.3 + Math.random() * 0.15).toFixed(2)); later(() => setReverbAmt(rv)); }   // in the street
      if (_al.reverb && mountain) { const rv = parseFloat((0.45 + Math.random() * 0.15).toFixed(2)); later(() => setReverbAmt(rv)); }   // open air
      if (_al.reverb && arctic) { const rv = parseFloat((0.88 + Math.random() * 0.1).toFixed(2)); later(() => setReverbAmt(rv)); }   // the open ice
      if (_al.reverb && temple) { const rv = parseFloat((0.88 + Math.random() * 0.1).toFixed(2)); later(() => setReverbAmt(rv)); }   // the hall
      if (_al.reverb && cave) { const rv = parseFloat((0.85 + Math.random() * 0.12).toFixed(2)); later(() => setReverbAmt(rv)); }   // deep in the rock
      if (_al.reverb && thunder) { const rv = parseFloat((0.7 + Math.random() * 0.15).toFixed(2)); later(() => setReverbAmt(rv)); }
      if (_al.reverb && jungle) { const rv = parseFloat((0.5 + Math.random() * 0.15).toFixed(2)); later(() => setReverbAmt(rv)); }   // under the canopy
      if (_al.reverb && ocean) { const rv = parseFloat((0.8 + Math.random() * 0.12).toFixed(2)); later(() => setReverbAmt(rv)); }   // the open sea
      if (_al.reverb && desert) { const rv = parseFloat((0.85 + Math.random() * 0.1).toFixed(2)); later(() => setReverbAmt(rv)); }   // the desert night
      if (_al.delay && J?.vals?.dl !== undefined) { const d = parseFloat(J.vals.dl.toFixed(2)); later(() => setDelayAmt(d)); }
      else if (_al.delay && maybe()) { const d = parseFloat((0.1 + Math.random() * 0.5).toFixed(2)); later(() => setDelayAmt(d)); }
      // Endless holds one slow echo (a delay time change mid-echo clicks or bends)
      if (_al.delayTime && J?.vals?.dl !== undefined) { if (stRef.current.delayTime !== 0.75) later(() => setDelayTime(0.75)); }
      else if (_al.delayTime && maybe()) { const d = parseFloat([0.125, 0.25, 0.375, 0.5, 0.75][Math.floor(Math.random() * 5)].toFixed(3)); later(() => setDelayTime(d)); }
      // Delay feedback: the journey's (Endless: long trails), otherwise the usual 0.4
      if (delayRef.current) { const fb = J?.vals?.fb ?? 0.4; later(() => glideParam(delayRef.current?.feedbackGain.gain, fb)); }
      if (_al.sustain && J?.vals) { const su = parseFloat((J.vals.su * (0.85 + Math.random() * 0.3)).toFixed(2)); later(() => setSustainMult(su)); }
      else if (_al.sustain && maybe()) { const su = [0.5, 0.7, 0.8, 1.0, 1.0, 1.0, 1.2, 1.5, 2.0][Math.floor(Math.random() * 9)]; later(() => setSustainMult(su)); }
      const byzRun = !!JOURNEYS[J0?.id]?.byzantine;   // Byzantine keeps its ison
      if (_al.droneOn && !waitRun && !byzRun && maybe())   { const on = likedPick(likes, "droneOn") ?? Math.random() > (epicJ ? 0.15 : 0.35); later(() => setDroneOn(on)); }
      // In a world, Auto picks among the world's own drones
      const drones0 = sleepJ ? ["sine", "pad", "dam"] : epicJ ? ["organ", "strings"] : ["sine", "organ", "pad", "strings", "tanpura", "throat", "jawharp", "juno", "dam"];
      const drones = byzRun ? ["ison"] : WORLDS[stRef.current.world]?.drones ?? drones0;
      // Noise is only ever chosen by you, so Auto leaves it alone
      const droneNoise = NOISE_TYPES.includes(stRef.current.droneWave);
      if (droneNoise) { /* stays */ }
      else if (_al.droneWave && byzRun) { if (stRef.current.droneWave !== "ison") later(() => setDroneWave("ison")); }
      else if (_al.droneWave && (sleepJ || epicJ) && !drones0.includes(stRef.current.droneWave)) later(() => setDroneWave(sleepJ ? "pad" : "organ"));
      else if (_al.droneWave && maybe()) { const w = likedPick(likes, "drone", drones) ?? drones[Math.floor(Math.random() * drones.length)]; later(() => setDroneWave(w)); }
      if (_al.droneOct && maybe())  { const o = [-12, -24, -36][Math.floor(Math.random() * 3)]; later(() => setDroneOct(o)); }
      if (_al.droneVol && maybe())  { const v = parseFloat((0.3 + Math.random() * 0.7).toFixed(2)); later(() => setDroneVol(v)); }
      setArpOn(true);

      const scaleName = KNOWN[entry.fam.modes[entry.modeIdx]] || customNamesRef.current[entry.fam.modes[entry.modeIdx]] || `${entry.fam.id}.${entry.modeIdx}`;

      // Build EEG commentary if brain state drove the pick
      let eegNote = "";
      const _eegSnap = eegDataRef.current;
      if (_eegSnap && _eegSnap.connected && _eegSnap.bands && _eegSnap.derived) {
        const bs = ['gamma','beta','alpha','theta'].map(b => {
          const l = _eegSnap.bands[b]?.left_pct || 0, r = _eegSnap.bands[b]?.right_pct || 0;
          return (l + r) > 0.5 ? 0.5 + 0.5 * (r - l) / (l + r) : null;
        }).filter(v => v !== null);
        const hem = bs.length ? bs.reduce((a,b) => a+b,0) / bs.length : 0.5;
        const brightTarget = targetBrightness(
          { derived:             { dominant_active_band: _eegSnap.derived.dominant_active_band },
            bands:               { alpha_pct: (_eegSnap.bands.alpha.left_pct + _eegSnap.bands.alpha.right_pct) / 2,
                                   theta_pct: (_eegSnap.bands.theta.left_pct + _eegSnap.bands.theta.right_pct) / 2,
                                   beta_pct:  (_eegSnap.bands.beta.left_pct  + _eegSnap.bands.beta.right_pct)  / 2 },
            hemispheric_balance: hem },
          BRIGHTNESS_CONFIG
        );
        const dom = _eegSnap.derived.dominant_active_band || "?";
        const hemDir = hem > 0.55 ? "R" : hem < 0.45 ? "L" : "C";
        const brightLabel = brightTarget > 0.65 ? "bright" : brightTarget < 0.35 ? "dark" : "neutral";
        eegNote = `EEG → ${brightLabel} (${brightTarget.toFixed(2)}) · dom:${dom} · L/R:${hemDir} (${hem.toFixed(2)})`;
      }

      setDemoLog(prev => [{
        scaleName,
        famId: entry.fam.id, modeIdx: entry.modeIdx,
        rootNote: stRef.current.rootIdx,
        rhythm, arpDir, chordVoice, bpm,
        commentary: eegNote || `${scaleName} — ${entry.fam.n} notes · ${rhythm} · ${bpm}bpm`,
        ts: Date.now(),
      }, ...prev].slice(0, 200));

      // The Wait: never sleep past the drop
      const toDrop = waitRun && waitPh !== "release" ? waitRun.drop * (waitRun.mins ?? 15) * 60000 - waitEl + 50 : Infinity;
      timeout = setTimeout(pickNext, Math.max(200, Math.min(gap, toDrop)));
    };

    const laterTs = [];
    // Embed: a page that sets the brightness target can ask for the next pick now
    kickAutoRef.current = () => { if (cancelled) return; clearTimeout(timeout); pickNext(); };
    pickNext();
    return () => {
      kickAutoRef.current = null;
      cancelled = true; clearTimeout(timeout); clearTimeout(burstT); laterTs.forEach(clearTimeout); beatRestRef.current = 0;
      if (burstHome !== null) setBpm(burstHome);
    };
  }, [autoOn]); // reads live state via stRef; getCtx/pick/set* are stable

  /* ── Interval pattern match e.g. "2-2-1" or "2 2 1" ──
     Normalise to array of ints and check if any mode's interval vector starts with or contains it */
  const matchesInterval = (pattern, mode) => {
    // Only treat as interval pattern if it contains ONLY digits and separators
    if (!/^[0-9][\d\s\-,]*[0-9]$/.test(pattern.trim())) return false;
    const nums = pattern.split(/[\s\-,]+/).map(Number).filter(n => !isNaN(n) && n > 0);
    if (nums.length < 2) return false;
    const semis = toSemis(mode);
    const ivs = semis.slice(1).map((v, i) => v - semis[i]).concat(12 - semis[semis.length - 1]);
    // Check if ivs contains nums as a subsequence (contiguous)
    const str = ivs.join("-");
    return str.includes(nums.join("-"));
  };

  /* ── Filter ── */
  const filtered = useMemo(() => {
    // When favsOnly, restrict each family to only its starred modes
    // Carry origIdx so favId stays correct after filtering
    // Typing an outside id ("x-hex-30.5", from patterns) finds it even with outside scales hidden
    let base = (/(^|,)\s*x-/i.test(filter) ? FAMILIES : ACTIVE_FAMILIES).map(f => {
      if (!favsOnly) return { ...f, origIdxs: f.modes.map((_, i) => i) };
      const origIdxs = f.modes.map((_, i) => i).filter(i => favs.has(f.id + "." + i));
      const modes = origIdxs.map(i => f.modes[i]);
      return modes.length ? { ...f, modes, origIdxs } : null;
    }).filter(Boolean);

    // Note count chip filter
    if (noteRangeOn) {
      base = base.filter(f => inNoteRange(f.n, noteRange));
    }

    // Sus chip: just the suspended modes of each family
    if (susOnly) {
      base = base.map(f => {
        const keep = f.modes.map((_, i) => i).filter(i => isSuspended(f.modes[i]));
        return keep.length ? { ...f, modes: keep.map(i => f.modes[i]), origIdxs: keep.map(i => f.origIdxs[i]) } : null;
      }).filter(Boolean);
    }

    // Sidebar name search — filters modes by name within each family
    if (listSearch.trim()) {
      const q = listSearch.trim().toLowerCase();
      const noteNum = (q === String(parseInt(q)) && parseInt(q) >= 3 && parseInt(q) <= 8) ? parseInt(q) : null;
      base = base.map(f => {
        if (noteNum !== null) return f.n === noteNum ? f : null;
        const matchIdxs = f.modes.reduce((acc, m, mi) => {
          const name = (KNOWN[m] || customNames[m] || "").toLowerCase();
          if (name.includes(q) || (isSusQuery(q) && isSuspended(m)) || f.id.toLowerCase().includes(q) || `${f.id}.${f.origIdxs?.[mi] ?? mi}` === q) acc.push(mi);
          return acc;
        }, []);
        if (!matchIdxs.length) return null;
        return { ...f, modes: matchIdxs.map(mi => f.modes[mi]), origIdxs: matchIdxs.map(mi => f.origIdxs ? f.origIdxs[mi] : mi) };
      }).filter(Boolean);
    }

    // Header filter (existing — unchanged)
    if (!filter.trim()) return base;
    const terms = filter.split(",").map(t => t.trim().toLowerCase()).filter(Boolean);
    // A full id like "tet-5.0" (as patterns shows it) is one mode of one family: just that mode
    const isId = t => /^(x-)?(tri|tet|pen|hex|hep|oct|non|dec|hen|dod|maq|trk|rel|byz)-\d+\.\d+$/.test(t);
    const ids = terms.filter(isId), loose = terms.filter(t => !isId(t));
    return base.map(f => {
      if (loose.some(t =>
        f.id.includes(t) ||
        (f.byz ? "byzantine" : f.real ? "real" : f.turkish ? "makam" : f.maqam ? "maqam" : GRP_PFX[f.n]).startsWith(t) ||
        f.modes.some(m =>
          (/^[01]+$/.test(t) ? (t.length > 12 ? toBin(m).includes(t) : (S24.toBin12(m) ?? "").includes(t)) : false) ||
          (KNOWN[m] || customNames[m] || "").toLowerCase().includes(t) ||
          matchesInterval(t, m)
        )
      )) return f;
      const keep = f.origIdxs.map((_, k) => k).filter(k => ids.includes(`${f.id}.${f.origIdxs[k]}`));
      return keep.length ? { ...f, modes: keep.map(k => f.modes[k]), origIdxs: keep.map(k => f.origIdxs[k]) } : null;
    }).filter(Boolean);
  }, [ACTIVE_FAMILIES, FAMILIES, filter, favs, favsOnly, customNames, listSearch, noteRange, noteRangeOn, susOnly]);
  // The sidebar as Auto's pool (see sidebarPoolRef): every mode the list shows,
  // as catalogue entries on the full family, named or not
  const sidebarNarrowed = !!(filter.trim() || listSearch.trim() || noteRangeOn || susOnly || favsOnly);
  const sidebarPool = useMemo(() => !sidebarNarrowed ? null : filtered.flatMap(f => {
    const fam = FAMILIES.find(x => x.id === f.id);
    return fam ? f.modes.map((pat, i) => ({ fam, modeIdx: f.origIdxs ? f.origIdxs[i] : fam.modes.indexOf(pat), pat })) : [];
  }), [sidebarNarrowed, filtered, FAMILIES]);
  useEffect(() => { sidebarPoolRef.current = sidebarPool; }, [sidebarPool]);
  const sidebarCount = sidebarPool?.length ?? 0;
  const sidebarLabel = [PRESETS.find(p => p.f === filter.trim())?.l ?? filter.trim(), listSearch.trim() && `“${listSearch.trim()}”`,
    noteRangeOn && (noteRange[0] === noteRange[1] ? `${noteRange[0]} notes` : `${noteRange[0]}–${noteRange[1]} notes`), susOnly && "sus", favsOnly && "favs"].filter(Boolean).join(", ");

  const grouped = useMemo(() => {
    const g = {};
    for (const f of filtered) (g[grpKey(f)] = g[grpKey(f)] || []).push(f);
    return g;
  }, [filtered]);

  const commitName = (pattern) => {
    const trimmed = nameInput.trim();
    setCustomNames(prev => {
      const next = { ...prev };
      if (trimmed) next[pattern] = trimmed; else delete next[pattern];
      return next;
    });
    setEditingName(null);
  };

  const toggleFav = (e, id) => {
    e.stopPropagation();
    setFavs(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      try { localStorage.setItem("chloe2-favs", JSON.stringify([...next])); } catch {}
      return next;
    });
  };

  /* ── Selection ── */
  const pick = (fam, origIdx, pattern) => {
    setSel({ id: `${fam.id}.${origIdx}`, pattern });
    arpIdxRef.current = 0;
  };

  const pickById = (id) => {
    const dotPos = id.lastIndexOf(".");
    const fam = FAMILIES.find(f => f.id === id.slice(0, dotPos));
    const origIdx = parseInt(id.slice(dotPos + 1));
    if (fam && fam.modes[origIdx] !== undefined) pick(fam, origIdx, fam.modes[origIdx]);
  };

  // Keep prePinSel tracking whatever is selected when NOT on the pinned scale
  useEffect(() => {
    if (pinnedScale && sel && sel.id !== pinnedScale.id)
      setPrePinSel({ id: sel.id, pattern: sel.pattern });
  }, [sel, pinnedScale]);

  const onPinned = !!pinnedScale && sel?.id === pinnedScale.id;

  const handlePin = () => {
    if (!sel) return;
    setPinnedScale({ id: sel.id, pattern: sel.pattern });
  };
  const handleABToggle = () => {
    if (!pinnedScale) return;
    if (onPinned) { if (prePinSel) pickById(prePinSel.id); }
    else pickById(pinnedScale.id);
  };
  const handleUnpin = () => { setPinnedScale(null); setPrePinSel(null); };

  /* ── Save / replay moments ── */
  const saveMoment = () => {
    const st = stRef.current;
    if (!st.sel) return;
    const dotPos = st.sel.id.lastIndexOf(".");
    const famId = st.sel.id.slice(0, dotPos);
    const modeIdx = parseInt(st.sel.id.slice(dotPos + 1));
    const scaleName = KNOWN[st.sel.pattern] || customNames[st.sel.pattern] || st.sel.id;
    setSavedMoments(prev => [{
      ts: Date.now(),
      scaleName,
      famId, modeIdx,
      rootIdx: st.rootIdx,
      timbre: st.timbre,
      bpm: st.bpm,
      melMode: st.melMode,
      arpDir: st.arpDir,
      arpOct: st.arpOct,
      grouping: st.grouping,
      rhythm: st.rhythm,
      chordVoice: st.chordVoice,
      instrument: st.instrument,
      noteVol: st.noteVol,
      reverbAmt: st.reverbAmt,
      delayAmt: st.delayAmt,
      aRef: st.aRefRaw ?? st.aRef,
      beatVol,
      droneOn, droneVol, droneTone, droneWave, droneOct,
      beatOn,
    }, ...prev]);
  };

  const playMoment = (m) => {
    const fam = FAMILIES.find(f => f.id === m.famId);
    if (!fam || fam.modes[m.modeIdx] === undefined) return;
    wake();
    setDemoOn(false); setAutoOn(false); setLoopOn(false);
    pick(fam, m.modeIdx, fam.modes[m.modeIdx]);
    setRootIdx(m.rootIdx);
    setTimbre(m.timbre);
    setBpm(m.bpm);
    setMelMode(m.melMode);
    setArpDir(m.arpDir);
    if (m.arpOct) setArpOct(m.arpOct);
    setGrouping(m.grouping || 0);
    setRhythm(m.rhythm);
    setChordVoice(m.chordVoice);
    if (m.instrument !== undefined) setInstrument(m.instrument);
    setNoteVol(m.noteVol);
    setReverbAmt(m.reverbAmt);
    setDelayAmt(m.delayAmt);
    setARef(m.aRef);
    setBeatVol(m.beatVol);
    setDroneVol(m.droneVol);
    setDroneTone(m.droneTone);
    setDroneWave(m.droneWave);
    setDroneOct(m.droneOct);
    setDroneOn(m.droneOn);
    setBeatOn(m.beatOn);
    setArpOn(true);
  };

  // What you hear: pitches rounded to the RESOLUTION (exact at 1200)
  const resQ = x => S24.quantize(x, resolution);
  const resSys = resolution === 53 ? "53" : resolution >= S24.RES_MAX ? (sel ? S24.systemOf(sel.pattern) : "12") : "cents";
  const selSemis = morphSemis ? new Set(morphSemis.map(resQ)) : sel ? new Set(toSemis(sel.pattern).map(resQ)) : new Set();
  const keySys = keyCents % 50 ? "cents" : resSys;   // a key between quarter tones is named in cents
  const selNotes = sel ? toSemis(sel.pattern).map(s => S24.noteName(rootIdx + keyCents / 100, resQ(s), keySys)) : [];
  const selIvs = sel
    ? S24.intervalLabels(sel.pattern)
    : [];
  const selName = sel ? (KNOWN[sel.pattern] || customNames[sel.pattern] || null) : null;

  const toggleGrp = k => setExpanded(p => { const s = new Set(p); s.has(k) ? s.delete(k) : s.add(k); return s; });
  const isExp = k => (filter.trim() || listSearch.trim() || noteRangeOn || susOnly) ? true : expanded.has(k);
  const wake = () => getCtx();

  const buildURL = useCallback(() => {
    const p = new URLSearchParams();
    if (rootIdx)     p.set("r",  rootIdx);
    if (timbre !== "sine") p.set("t", timbre);
    if (instrument)  p.set("i",  instrument);
    if (noteVol !== 0.7)   p.set("v",  noteVol.toFixed(2));
    if (reverbAmt !== 0.75) p.set("rv", reverbAmt.toFixed(2));
    if (delayAmt  !== 0.15) p.set("dl", delayAmt.toFixed(2));
    if (sustainMult !== 1) p.set("su", sustainMult.toFixed(2));
    if (bpm !== 100) p.set("b",  bpm);
    if (filter)      p.set("f",  filter);
    if (sel)         p.set("s",  sel.id);
    if (susPool)     p.set("pool", "sus");
    if (aRefRaw !== 440) p.set("a", aRefRaw);
    if (resolution !== S24.RES_MAX) p.set("edo", resolution);
    if (noteRangeOn) p.set("nr", noteRange.join("-"));
    if (showOutside) p.set("xo", "1");
    if (worldShare != null) p.set("ws", worldShare);
    if (worldWanderOn) p.set("wsw", "1");
    if (symWander) p.set("syw", "1");
    if (worldWSpeed !== 1) p.set("wss", worldWSpeed);
    if (worldWRange !== 1) p.set("wsr", worldWRange);
    if (feltAmt > 0) p.set("bf", feltAmt);
    if (feltRandom) p.set("bfr", "1");
    if (wanderSpeed !== 1) p.set("bfs", wanderSpeed);
    if (wanderRange !== 1) p.set("bfw", wanderRange);
    if (mood !== 0) p.set("mood", mood);
    if (homeTrad !== "western") p.set("home", homeTrad);
    if (slowHome) p.set("sh", "1");
    if (moodWander) p.set("mw", "1");
    if (moodWSpeed !== 1) p.set("mws", moodWSpeed);
    if (moodWRange !== 1) p.set("mwr", moodWRange);
    if (droneOct)    p.set("do", droneOct);
    if (droneOn)     p.set("dr", "1");
    if (droneWave !== "tanpura") p.set("dw", droneWave);
    if (melMode)     p.set("m",  "1");
    if (grouping)    p.set("g",  grouping);
    if (!blend)      p.set("bl", "0");
    if (!tempoGlide) p.set("tg", "0");
    if (!soundBlend) p.set("sb", "0");
    if (tuning !== "equal") p.set("tu", tuning);
    if (autoTempo !== "bursts") p.set("at", autoTempo);
    if (symphonic) p.set("sy", "1");
    if (beatStyle !== "off") p.set("bt", beatStyle);
    if (beatWander) p.set("bw", "1");
    if (worldWander) p.set("ww", "1");
    if (weatherBrain !== "off") p.set("wb", weatherBrain);
    if (world !== "off" || ["shaman", "desert", "newwave", "jungle"].includes(beatStyle) || ["throat", "jawharp", "juno", "dam"].includes(droneWave)) p.set("wo", world);
    if (journey === "draw") p.set("jl", encodeLine(drawLine));
    if (journey !== "off") { p.set("jo", journey); if (journeyMins !== 15) p.set("jm", journeyMins); if (sleepMins) p.set("sl", sleepMins); }
    if (journey === "wind" && (!wind.chimes || wind.chimeOnly)) p.set("wc", wind.chimes ? "only" : "off");
    if (journey === "sky") { p.set("sk", sky.mode); if (sky.from) p.set("sf", sky.from); if (birds.on) p.set("bd", "1"); if (sky.only) p.set("so", "1"); if (sky.moreSats) p.set("ms", "1"); if (quakes.on) p.set("qk", "1"); if (ground.on) p.set("gr", "1"); }
    if (smooth) p.set("sm", Math.round(smooth * 100));
    // Only differences from the defaults travel: al = unticked, an = ticked-but-off-by-default
    const autoOff = Object.keys(AUTO_LOCKS_DEFAULT).filter(k => AUTO_LOCKS_DEFAULT[k] && !autoLocks[k]);
    const autoOn  = Object.keys(AUTO_LOCKS_DEFAULT).filter(k => !AUTO_LOCKS_DEFAULT[k] && autoLocks[k]);
    if (autoOff.length) p.set("al", autoOff.join(","));
    if (autoOn.length)  p.set("an", autoOn.join(","));
    if (sidebarW !== 520) p.set("sw", sidebarW);
    const qs = p.toString();
    return window.location.origin + window.location.pathname + (qs ? "?" + qs : "");
  }, [showOutside, symWander, worldShare, worldWanderOn, worldWSpeed, worldWRange, resolution, noteRange, noteRangeOn, feltAmt, feltRandom, wanderSpeed, wanderRange, mood, homeTrad, slowHome, moodWander, moodWSpeed, moodWRange, drawLine, susPool, rootIdx, timbre, instrument, noteVol, reverbAmt, delayAmt, sustainMult, bpm, filter, sel, aRefRaw, droneOct, droneOn, droneWave, melMode, grouping, blend, tempoGlide, soundBlend, tuning, autoTempo, symphonic, beatStyle, beatWander, world, worldWander, weatherBrain, journey, journeyMins, sleepMins, smooth, autoLocks, sidebarW]);

  // Record button: start tapping the master output; stop → download the WAV
  const toggleRec = useCallback(async () => {
    if (recording) {
      const blob = recording.rec.stop();
      setRecording(null);
      const d = new Date(), p2 = n => String(n).padStart(2, "0");
      const name = sel ? (KNOWN[sel.pattern] || customNames[sel.pattern] || sel.id) : "chloe";
      const safe = String(name).replace(/[^A-Za-z0-9♯♭#-]+/g, "-").replace(/^-|-$/g, "");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `chloe-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}-${safe}.wav`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      return;
    }
    try {
      const ac = getCtx();
      if (ac.state === "suspended") await ac.resume();
      const rec = await startRecorder(ac);
      setRecSecs(0);
      setRecording({ rec, t0: Date.now() });
    } catch (e) { console.error("recorder:", e); }
  }, [recording, sel, customNames, getCtx]);
  toggleRecRef.current = toggleRec;
  useEffect(() => {
    if (!recording) return;
    const iv = setInterval(() => setRecSecs(Math.floor((Date.now() - recording.t0) / 1000)), 250);
    return () => clearInterval(iv);
  }, [recording]);

  const copyURL = useCallback(() => {
    const url = buildURL();
    // Update browser URL without reload
    window.history.replaceState(null, "", url);
    navigator.clipboard?.writeText(url).then(() => {
      setUrlCopied(true);
      setTimeout(() => setUrlCopied(false), 2000);
    }).catch(() => {
      setUrlCopied(true);
      setTimeout(() => setUrlCopied(false), 2000);
    });
  }, [buildURL]);

  const onDragStart = useCallback((e) => {
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startW: sidebarW };
    const onMove = (ev) => {
      const delta = dragRef.current.startX - ev.clientX;
      setSidebarW(Math.max(220, Math.min(520, dragRef.current.startW + delta)));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [sidebarW]);

  const onListDragStart = useCallback((e) => {
    e.preventDefault();
    const startX = e.clientX, startW = listW;
    const onMove = (ev) => setListW(Math.max(220, Math.min(600, startW + ev.clientX - startX)));
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [listW]);

  /* ══════════════════════════════════════
     RENDER
  ══════════════════════════════════════ */
  useEffect(() => {
    const onKey = e => { if (e.key === "Escape") setShowHelp(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const likeNow = () => {
    const st = stRef.current;
    const l = {
      t: Date.now(), pat: st.sel?.pattern ?? null, b: st.sel ? normalizedBrightness(st.sel.pattern) : null,
      bpm: st.bpm, beat: st.beatStyle, droneOn: !!st.droneOn, drone: st.droneOn ? st.droneWave : null,
      snd: st.instrument || st.timbre, steppe: isSteppe(st),
      world: st.world,
    };
    likesRef.current = [...likesRef.current, l].slice(-LIKE_KEEP);
    try { localStorage.setItem("chloe-likes", JSON.stringify(likesRef.current)); } catch {}
    try { localStorage.setItem("chloe-love-times", JSON.stringify([...loadJSON("chloe-love-times", []), l.t].slice(-PAT_SEGS_MAX))); } catch {}
    setLikeFlash(Date.now()); setTimeout(() => setLikeFlash(f => (Date.now() - f >= 2500 ? 0 : f)), 2600);
    track("like", `like · ${journeyRef.current?.id ?? "free"} · world ${l.world} · beat ${l.beat} · drone ${l.drone ?? "off"} · ${l.snd} · ${l.bpm} bpm · bright ${l.b?.toFixed(2)}`);
  };
  // World row: the world, with its beat and drone (Wander off: this is a choice)
  const chooseWorld = (w) => {
    setWorld(w); setWorldWander(false);
    track(`world/${w}`);
    if (w === "off") return;
    const d = WORLDS[w];
    setBeatWander(false); setBeatStyle(d.beat); if (d.beat !== "off") getKit(getCtx());
    setDroneWave(d.drone); setDroneOn(true);
  };
  const stopAuto = () => { setAutoOn(false); setLoopOn(false); setArpOn(false); setDemoComment(""); setDemoRequest(""); setShowDemoLog(false); setEegTarget(null); setOverrideTarget(null); setBrightnessLocked(false); setClaudeOverride(null); setClaudeBpmOverride(null); setSustainMult(1); overrideTargetRef.current = null; brightnessLockedRef.current = false; claudeOverrideRef.current = null; claudeBpmOverrideRef.current = null; };

  /* ── LISTEN VIEW ── */
  if (view === "listen") {
    const J = journey === "off" ? "dawn" : journey;
    const playingNow = autoOn;
    const W = 600, H = 120;
    // A journey's shape: brightness as a line (up = bright), Storm's intensity as a shaded hill
    const curve = (id, w, h, pad = 6) => {
      // (the hill is the bigger of tension and orchestra energy, so Rise shows its build)
      const run = journeyRef.current?.id === id ? journeyRef.current : null;
      const pts = [...Array(61).keys()].map(i => { const v = journeyAt(JOURNEYS[id], i / 60, run); return { x: pad + (w - 2 * pad) * i / 60, b: v.b, tn: v.tn === undefined ? undefined : Math.max(v.tn, v.e ?? 0) }; });
      const [lo, span] = JOURNEYS[id].survey ? [0.1, 0.8] : [0.25, 0.5];   // map roams the whole range
      const y = b => pad + (h - 2 * pad) * (1 - Math.min(1, Math.max(0, (b - lo) / span)));
      const line = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${y(p.b).toFixed(1)}`).join(" ");
      const hill = pts[0].tn === undefined ? null
        : `M${pad},${h - pad} ` + pts.map(p => `L${p.x.toFixed(1)},${(h - pad - (h - 2 * pad) * 0.8 * p.tn).toFixed(1)}`).join(" ") + ` L${w - pad},${h - pad} Z`;
      return { line, hill, y, pad };
    };
    const BLURB = {
      dawn: "Dark to bright. For waking up and getting going.",
      dusk: "Bright to dark. For winding down.",
      descent: "Down into the dark, and back up into the light.",
      storm: "Calm, a gathering storm, calm again.",
      rise: "Builds and builds: bright, driving and big. For energy.",
      endless: "Never ends. A slow, calm wander, for sleep.",
      map: "For measuring with a headband: everything takes a turn, in a shuffled order.",
      wait: "A pulse falls away, and the music holds with no 3rd, waiting. Then one note arrives.",
      wake: "Climbs fast and keeps breaking its own pattern, so you can't settle. For staying awake.",
      draw: "Your own journey. Draw a line on the stage above: high is bright, low is dark.",
      wind: "Played by the real wind where you are, with a wind chime that rings when it blows. Never ends.",
      sky: "Played by the real sky where you are, live: the sun, the moon, and what passes overhead rings as it happens.",
      video: "Chloe scores your video: light, motion, cuts and voices become the music. Save it with the music on.",
      persia: "Persian classical music: a tour of its modes (the dastgahs), with notes between the piano keys.",
      shur: "Inside Shur, Iran's most loved mode: the notes stay, the home note climbs and comes back.",
      makam: "Turkish classical music, in its own finer tuning, with a darbuka playing Turkish rhythms.",
      byzantine: "Greek Orthodox chant: voices singing over a held low note (the ison).",
      vortex: "A gentle spiral of sound on each ear, drawing inward to meet in the middle. Headphones.",
      whistle: "Whistled Turkish: two people call across a valley, each line spoken, then whistled. For both hemispheres.",
      tab: "Chloe watches any tab live (a page, a video, a game, a sim) or your camera. Light and motion play the music.",
      spiral: "Chinese pentatonic in pure fifths, the key climbing a fifth at a time and slowly drifting. Gongs mark each move.",
    };
    const play = () => {
      wake();
      if (J === "video" && !video.url) { setVideoBusy("choose a video first"); return; }
      if (J === "tab" && !tab.on) { startTab().then(ok => { setTabTick(t => t + 1); if (ok) play(); }); return; }
      if (J === "sky" && skyNeedsPlace(sky.mode) && wind.lat === null) { setWindBusy("set a place first (or choose month, which needs none)"); return; }
      if (J === "sky") { buildSky(); setSkyTick(t => t + 1); if (!sky.ok) return; }
      track(`listen/play/${J}`);
      if (journey === "off") setJourney(J);
      if (J === "endless") {
        setSmooth(Math.max(smooth, 0.9));   // sleep: hide every seam
        if (!["sine", "pad", "dam", ...NOISE_TYPES].includes(droneWave)) setDroneWave("pad");   // no tanpura buzz
      }
      else if (JOURNEYS[J].epic) setSmooth(0.5);   // lively
      else if (JOURNEYS[J].wake) setSmooth(0);     // nothing hidden
      else if (!smooth) setSmooth(0.7);
      setDemoOn(false); setAutoOn(true);
    };
    const f = journeyNow?.f ?? 0;
    const big = curve(J, W, H, 10);
    const dotB = journeyNow ? journeyAt(JOURNEYS[J], f, journeyRef.current).b : null;
    const chip = (on) => ({
      background: on ? K.a + "22" : "none", color: on ? K.a : K.t1,
      border: `1px solid ${on ? K.a : K.br}`, borderRadius: 20, padding: "6px 14px",
      fontSize: 11, cursor: "pointer", fontFamily: "inherit",
    });
    // The live sky's events: what's next, what just rang, sounds on/off, and a way to hear each one
    // Half full or half empty, and whether the sun counts (Sky, and Wind with moonlight)
    const skySwitches = () => <>
      <span style={{ color: K.t2, fontSize: 11 }} title="How the sky sets the music's colour">the sky:</span>
      {SKY_VIEWS.map(([k, l, tip]) => <button key={k} onClick={() => { setSkyView(k); buildSky(); setSkyTick(t => t + 1); setWindTick(t => t + 1); track(`sky/view/${k}`); }}
        title={`${tip} (Month, which follows the phase, doesn't change.)`} style={chip(sky.view === k)}>{l}</button>)}
      {sky.view !== "stoic" && <button onClick={() => { setSunCounts(!sky.sunCounts); buildSky(); setSkyTick(t => t + 1); setWindTick(t => t + 1); track(`sky/sun/${sky.sunCounts}`); }}
        title="Off: the sun keeps its own job, brightening the day, and what's up only moves the night (with equanimity, the sun is left out). On: the sun is one more thing in the sky, the biggest: half empty, the day goes dark and the night opens up; equanimity, sunrise lifts it and sunset dips it, and day and night both settle home." style={chip(sky.sunCounts)}>
        {sky.sunCounts ? "sun counts: yes" : "sun counts: no"}</button>}
    </>;
    // Called as a function, never as <SkyEventsRow />: a component defined inside render is a new
    // type on every render, so React would remount it each second while the sky plays, closing an
    // open dropdown, interrupting a slider drag and resetting the log's scroll (Ronnie 2026-12-05)
    const SkyEventsRow = () => {
      // Next: the sun's and moon's next three, and the next two station passes (not each one's overhead moment)
      const now = Date.now(), ahead = sky.events.filter(e => e.at > now);
      const next = [...ahead.filter(e => !e.kind.startsWith("station")).slice(0, 3), ...ahead.filter(e => e.kind === "station").slice(0, 2)].sort((a, b) => a.at - b.at);
      return (
        <div style={{ marginTop: 10 }} data-skyev={skyTick}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <button onClick={() => { sky.sounds = !sky.sounds; try { localStorage.setItem("chloe-sky-sounds", sky.sounds ? "1" : "0"); } catch {} setSkyTick(t => t + 1); track(`sky/sounds/${sky.sounds}`); }}
              title="On: real sky events ring as they happen. Off: the sky only sets the colour." style={chip(sky.sounds)}>{sky.sounds ? "sky events ring: on" : "sky events ring: off"}</button>
            <button onClick={() => { setBeeps(!sky.beeps); setSkyTick(t => t + 1); track(`sky/beeps/${sky.beeps}`); }}
              title="On: while a space station is up, a radio beep every 6 seconds from its side of the sky, the way Sputnik's beacon sounded on a radio: its pitch slides down through the pass with the station's real Doppler (higher coming toward you, lower going away). Off: a high chime tube instead." style={chip(sky.beeps)}>{sky.beeps ? "satellite beeps: on" : "satellite beeps: off"}</button>
            <button onClick={() => { setEcho(!sky.echo); setSkyTick(t => t + 1); track(`sky/echo/${sky.echo}`); }}
              title="On: while the moon is up, the music comes back faintly after the real time a radio signal takes to reach the moon and return, about 2.5 seconds (2.4 when the moon is nearest, 2.7 when farthest), a little stronger the higher it is." style={chip(sky.echo)}>{sky.echo ? "moon echo: on" : "moon echo: off"}</button>
            <button onClick={() => { setPlanesOn(!planes.on); if (planes.on) refreshPlanes(true).then(() => setSkyTick(t => t + 1)); setSkyTick(t => t + 1); track(`sky/planes/${planes.on}`); }}
              title={`On: real planes within ${HEAR_KM} km, from the volunteer flight-tracking networks (adsb.fi, adsb.lol): each one a jet from where it is in the sky, louder the nearer, heard late from where it was when its sound left it (about 3 seconds per km), its pitch shifted by its real Doppler. Turning it on sends your area, a square about 55 km across (never your place), to Chloe's small relay on rnorth.com, which asks the networks; nothing is kept. Off: no planes.`} style={chip(planes.on)}>{planes.on ? "aircraft: on" : "aircraft: off"}</button>
            <button onClick={() => { setBirdsOn(!birds.on); if (birds.on) refreshBirds(true).then(() => setSkyTick(t => t + 1)); setSkyTick(t => t + 1); track(`sky/birds/${birds.on}`); }}
              title={`On: real birds near you, as BirdWeather's listening stations hear them (BirdWeather PUCs and BirdNET-Pi boxes running the BirdNET model): each one the station's own recording of the bird, from the station's direction (as if facing north), quieter the farther it is, within ${NEAR_KM} km, a few minutes after it sang. Only calls BirdNET is fairly sure of (70% or more). Or follow one station, yours or a neighbour's, and hear it as if it's next door. Turning it on sends BirdWeather a square about 110 km across around your area, never your place. Off: no birds.`} style={chip(birds.on)}>{birds.on ? "birds: on" : "birds: off"}</button>
            <button onClick={() => { setQuakesOn(!quakes.on); if (quakes.on) refreshQuakes(true).then(() => setSkyTick(t => t + 1)); setSkyTick(t => t + 1); track(`sky/quakes/${quakes.on}`); }}
              title={`On: every recorded earthquake (USGS, M2.5 and up) that would reach you, heard when its waves really arrive: a dry knock for the first (P) waves, a deeper thud for the S waves, a long low rumble for the surface waves, from the quake's direction (as if facing north). Small quakes count only nearby, big ones from anywhere; a big quake far away takes minutes to reach you. From M${EARTH_BELL_M}, the whole Earth rings at its own notes when the surface waves arrive. The USGS list is the whole world's, so nothing about where you are is sent. Off: no quakes.`} style={chip(quakes.on)}>{quakes.on ? "quakes: on" : "quakes: off"}</button>
            <button onClick={() => { setGroundOn(!ground.on); if (ground.on) refreshGround(true).then(() => setSkyTick(t => t + 1)); setSkyTick(t => t + 1); track(`sky/ground/${ground.on}`); }}
              title={`On: the real ground under the nearest Raspberry Shake (a citizen seismometer, within ${GROUND_KM} km): its motion, traffic and footsteps, the day-and-night rhythm of people, wind on the building, the ocean's waves where it's quiet, local quakes, played at its real pace as a low drone on the key's root. The shared archive runs about 30 to 60 minutes behind, so you hear the ground as it was then. "The ground's last hour" plays an hour of it in 10 seconds. Turning it on sends Raspberry Shake a square about 110 km across around your area, never your place. Off: no ground.`} style={chip(ground.on)}>{ground.on ? "ground: on" : "ground: off"}</button>
            <button onClick={() => { setMoreSats(!sky.moreSats); setSkyTick(t => t + 1); track(`sky/moresats/${sky.moreSats}`); }}
              title="Off: the two space stations (ISS, Tiangong). On: four more join them: Hubble, SO-50 (a ham radio repeater satellite) and the two Meteor-M2 weather satellites an RTL-SDR can pick up. Each beeps softer and once (not three times) while it's up, goes in the log and is in what's up now; the log marks a pass you could see (sunlit while your sky is dark). They don't change the music's colour." style={chip(sky.moreSats)}>{sky.moreSats ? "more satellites: on" : "more satellites: off"}</button>
            <button onClick={() => { setSpheres(!sky.spheres); setSkyTick(t => t + 1); track(`sky/spheres/${sky.spheres}`); }}
              title="Kepler's harmony of the spheres (1619), live: six quiet voices under the music, one for each planet he knew, Saturn lowest to Mercury highest. Each one's pitch follows how fast that planet is really moving around the Sun right now, so it climbs and falls through its own interval once an orbit, the intervals Kepler found: Saturn a major third, Jupiter a minor third, Mars a fifth, Earth a semitone (highest in early January, when we're nearest the Sun), Venus barely moving, Mercury more than an octave. The ratios between them are real too, folded into octaves; Saturn's average sits on the key's root. A planet above your horizon sings a little louder." style={chip(sky.spheres)}>{sky.spheres ? "spheres: on" : "spheres: off"}</button>
            <button onClick={() => { setSkyOnly(!sky.only); setSkyTick(t => t + 1); track(`sky/only/${sky.only}`); }}
              title="On: Chloe's music fades out and only the sky's own sounds stay: the birds, planes, satellite beeps, the spheres and the sky's events (the moon echo then echoes them). In Wind the wind chime stays too, unless you switch it off. Off: the music plays with them." style={chip(sky.only)}>{sky.only ? "sky sounds only: on" : "sky sounds only: off"}</button>
          </div>
          {/* Previews: play each sound once, now; separate from the switches above, which turn things on */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginTop: 8 }}>
            <span style={{ color: K.t1, fontSize: 11 }} title="These only play an example of each sound once. They don't turn anything on: the switches above do that.">preview a sound (plays once, turns nothing on):</span>
            {[["sunset", "sunrise · sunset"], ["moonrise", "moonrise"], ["moonset", "moonset"], ["moonhigh", "moon highest"], ["star", "moon by a star"], ["station", "station rises"], ["stationhigh", "station overhead"], ["satbeep", "satellite beep"], ["plane", "plane passing"], ["spheres", "the spheres"], ...(birds.on && birds.heard.length ? [["bird", "latest bird"]] : []), ["quake", "a quake arriving"], ["earthbell", "the Earth bell"], ...(ground.on && ground.station ? [["groundhour", "the ground's last hour"]] : [])].map(([k, l]) => (
              <button key={k} onClick={() => { wake(); skyRingRef.current?.(k); logEvent({ kind: "preview", label: `preview: ${l.replace(/^▶\s*/, "")} (an example you pressed)`, say: `That was a preview of ${l.replace(/^▶\s*/, "")}`, quiet: true }); setSkyTick(v => v + 1); track(`sky/hear/${k}`); }} title={`Plays an example of this sound once, now${k === "sunset" ? " (the tam-tam rests 20 s between strikes)" : ""}. It doesn't turn anything on.`} style={{ ...chip(false), padding: "3px 9px", fontSize: 10, borderStyle: "dashed" }}>{`▶ ${l}`}</button>
            ))}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 8 }}>
            {canSpeak() && <button onClick={() => { const x = skylog.list[0]; const m = x ? Math.round((Date.now() - x.at) / 60000) : 0, t = x ? `${x.say}. ${m ? minutesSay(m) + " ago" : "Just now"}.` : "Nothing yet."; skylog.lastSaid = x ? x.label : "nothing yet"; speak(t); setSkyTick(v => v + 1); track("sky/whatwasthat"); }}
              title="Says the most recent thing that sounded (a plane, a bird, a quake, a station, a sky event)" style={{ ...chip(false), borderColor: JOURNEY_COLOR }}>what was that?</button>}
            {canSpeak() && <button onClick={() => { const t = whatsUp(); skylog.lastSaid = t; speak(t); setSkyTick(v => v + 1); track("sky/whatsup"); }}
              title="Says the sky as it stands: the moon, the sun, the planets after dark, the space stations overhead, and (if they're on) the nearest plane, the latest bird and any quake on its way" style={{ ...chip(false), borderColor: JOURNEY_COLOR }}>what's up now?</button>}
            {canSpeak() && <button onClick={() => { setSay(!skylog.say); setSkyTick(v => v + 1); track(`sky/say/${skylog.say}`); }}
              title="On: a quiet voice names each thing as it sounds, no more than one every 20 seconds (a run of the same kind is said together), and the music dips while it speaks. It's your browser's own voice: nothing is sent." style={chip(skylog.say)}>{skylog.say ? "say each: on" : "say each: off"}</button>}
            <button onClick={() => { skylog.open = !skylog.open; setSkyTick(v => v + 1); }} title="Everything that sounded today, newest first, with links to where it came from. Kept only in this browser." style={chip(!!skylog.open)}>{`log (${skylog.list.length})`}</button>
          </div>
          {skylog.lastSaid && <div style={{ color: K.t1, fontSize: 11, marginTop: 6 }}>said: {skylog.lastSaid}</div>}
          {skylog.open && <div style={{ marginTop: 8, border: `1px solid ${K.br}`, borderRadius: 8, padding: "8px 10px", maxHeight: 260, overflowY: "auto", fontSize: 11, color: K.t1 }}>
            <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
              <button onClick={() => { const b = new Blob([logFile()], { type: "text/tab-separated-values" }), a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `chloe-log-${new Date().toISOString().slice(0, 10)}.tsv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); track("sky/log/save"); }} style={{ ...chip(false), padding: "3px 8px", fontSize: 10 }}>save log</button>
              <button onClick={() => { clearLog(); setSkyTick(v => v + 1); }} style={{ ...chip(false), padding: "3px 8px", fontSize: 10 }}>clear</button>
            </div>
            {skylog.list.length ? skylog.list.slice(0, 80).map((x, i) => <div key={i} style={{ padding: "2px 0", borderTop: i ? `1px solid ${K.br}` : "none" }}>
              <span style={{ color: K.t2 }}>{skyTime(x.at)}</span> <span style={{ color: JOURNEY_COLOR }}>{x.kind}</span> {x.label}{x.link && <> <a href={x.link} target="_blank" rel="noopener noreferrer" style={{ color: JOURNEY_COLOR }}>↗</a></>}
            </div>) : <div style={{ color: K.t2 }}>nothing yet: things are logged as they sound while the sky plays</div>}
          </div>}
          <div style={{ color: K.t1, fontSize: 11, lineHeight: 1.6, marginTop: 8 }}>
            {next.length ? <>next: {next.map((e, i) => <span key={i}>{i ? " · " : ""}{e.label} <span style={{ color: JOURNEY_COLOR }}>{skyTime(e.at)}</span></span>)}</> : "working out the sky's events…"}
            {stationsUp().length > 0 && <span style={{ color: JOURNEY_COLOR }}> · overhead now: {stationsUp().map(u => `${u.name} ${Math.round(u.el)}°`).join(", ")}</span>}
          </div>
          {sky.spheres && <div style={{ color: K.t1, fontSize: 11, marginTop: 4 }} title="Where each planet is in its interval: low = slowest (farthest from the Sun), high = fastest (nearest)">
            spheres: {spheres().map(p => `${p.name} ${"▁▂▃▄▅▆▇█"[Math.min(7, Math.floor(p.pos * 8))]}`).join("  ")}</div>}
          {birds.on && <div style={{ color: K.t1, fontSize: 11, marginTop: 4, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <select value={birds.station} onChange={e => { setBirdStation(e.target.value); refreshBirds(true).then(() => setSkyTick(t => t + 1)); setSkyTick(t => t + 1); track(`sky/birdstation/${e.target.value ? "one" : "all"}`); }}
              title="Which BirdWeather stations to hear: every active one within reach, or just one (yours, or a neighbour's), heard as if next door"
              style={{ background: K.bg3, color: K.t1, border: `1px solid ${K.br}`, borderRadius: 6, fontFamily: "inherit", fontSize: 11, padding: "3px 6px" }}>
              <option value="">{`all stations within ${NEAR_KM} km (${birds.stations.length})`}</option>
              {birds.station && !birds.stations.some(s => s.id === birds.station) && <option value={birds.station}>station {birds.station}</option>}
              {birds.stations.map(s => <option key={s.id} value={s.id}>{`${s.name} · ${s.km.toFixed(0)} km ${birdDir(s.az)}`}</option>)}
            </select>
            <label title="How loud the birds are: 100% is the default, up to 300%; all the way left is silent. Letting go plays the latest bird so you can hear it." style={{ display: "flex", alignItems: "center", gap: 6 }}>
              bird volume
              <input type="range" min="0" max="3" step="0.1" value={birds.vol} onChange={e => { setBirdVol(parseFloat(e.target.value)); setSkyTick(t => t + 1); }}
                onPointerUp={() => { const x = birds.heard[0]; if (x) skyRingRef.current?.("bird"); track(`sky/birdvol/${birds.vol}`); }} style={{ width: 90, accentColor: JOURNEY_COLOR }} />
              <span style={{ minWidth: 28 }}>{`${Math.round(birds.vol * 100)}%`}</span>
            </label>
            <span>{birds.err ? birds.err : !birds.stAt ? "finding the bird stations near you…"
              : !birds.stations.length && !birds.station ? `no BirdWeather stations within ${NEAR_KM} km` 
              : birds.heard.length ? <>birds heard: {[...new Map(birds.heard.map(x => [x.name, x])).values()].slice(0, 6).map(x => `${x.name} ${x.km.toFixed(0)} km ${birdDir(x.az)}, ${Math.max(1, Math.round((Date.now() - x.at) / 60000))} min ago`).join(" · ")}</>
              : "no birds heard in the last few hours"}</span>
          </div>}
          {ground.on && <div style={{ color: K.t1, fontSize: 11, marginTop: 4 }}>
            {ground.err ? ground.err : !ground.station ? "finding the nearest Raspberry Shake with recent data…"
              : `the ground at Raspberry Shake ${ground.station.sta}, ${ground.station.km.toFixed(0)} km ${["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(ground.station.az / 45) % 8]}, as it was ${Math.round(ground.delay / 60000)} minutes ago`}
          </div>}
          {quakes.on && (() => {
            const now = Date.now(), soon = quakes.events.filter(e => e.at > now && e.at < now + 3600000 && e.kind !== "earthbell");
            const next = [...new Map(soon.map(e => [e.q.id, e])).values()].slice(0, 3);
            return <div style={{ color: K.t1, fontSize: 11, marginTop: 4 }}>
              {quakes.err ? quakes.err : !quakes.at ? "asking the USGS for recent quakes…"
                : next.length ? <>quakes on their way: {next.map(e => `M${e.q.mag.toFixed(1)} ${e.q.place} (${Math.round(e.q.km).toLocaleString()} km): ${({ qp: "first waves", qs: "S waves", qr: "surface waves" })[e.kind]} in ${Math.max(1, Math.round((e.at - now) / 60000))} min`).join(" · ")}</>
                : `no quakes on their way (${quakes.list.length} in the last day would reach you)`}
              {quakes.rang.length > 0 && <span style={{ color: K.t2 }}> · felt: {quakes.rang.slice(0, 3).map(r => `${r.label} ${skyTime(r.at)}`).join(" · ")}</span>}
            </div>;
          })()}
          {planes.on && (() => {
            const near = planesHeard(Date.now(), 6).filter(h => !h.demo);
            return <div style={{ color: K.t1, fontSize: 11, marginTop: 4 }}>
              {planes.err ? planes.err : !planes.at || planes.busy && !planes.list.length ? "asking for the planes near you…"
                : near.length ? <>planes heard: {near.map(h => `${h.flight} ${h.km.toFixed(0)} km, ${Math.round(h.altM / 100) * 100} m up`).join(" · ")}</>
                : `no planes within ${HEAR_KM} km just now`}
            </div>;
          })()}
          {sky.rang.length > 0 && <div style={{ color: K.t2, fontSize: 11, marginTop: 4 }}>rang: {sky.rang.map(r => `${r.label} ${skyTime(r.at)}`).join(" · ")}</div>}
          {sky.satErr && <div style={{ color: K.t2, fontSize: 11, marginTop: 4 }}>{sky.satErr}; the moon and sun still ring</div>}
        </div>
      );
    };
    return (
      <div style={{ background: K.bg, color: K.t1, minHeight: "100vh", fontFamily: "'JetBrains Mono', 'Cascadia Code', 'Fira Code', 'Consolas', 'Courier New', monospace", display: "flex", flexDirection: "column", alignItems: "center", padding: "24px 16px 40px" }}>
        <style>{`* { box-sizing: border-box; } button:hover:not(:disabled) { filter: brightness(1.18); }`}</style>
        {showHelp && <HelpModal onClose={() => setShowHelp(false)} K={K} />}
        <div style={{ width: "100%", maxWidth: 720, display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 28 }}>
          <div>
            <div style={{ color: K.title, fontSize: 22, letterSpacing: 8, fontWeight: 600 }}>CHLOE</div>
            <div style={{ color: K.t2, fontSize: 11, marginTop: 4 }}>generative music that takes you somewhere</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
            <button onClick={() => setShowHelp(true)} title="Help" aria-label="Help" style={{ background: K.bg3, color: K.txt, border: `1px solid ${K.br}`, borderRadius: "50%", width: 30, height: 30, fontSize: 13, cursor: "pointer", fontFamily: "inherit", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>?</button>
            <button onClick={() => goView("studio")} title="The full Chloe: every scale, every setting" style={{ ...chip(false), borderRadius: 4, fontSize: 10, letterSpacing: 2, whiteSpace: "nowrap", flexShrink: 0 }}>STUDIO →</button>
          </div>
        </div>

        {/* Stage: the light show, with the journey's path and where you are on it */}
        <div style={{ width: "100%", maxWidth: 720, position: "relative", height: 260, borderRadius: 10, overflow: "hidden", border: `1px solid ${K.br}`, background: K.bg2 }}
          onDragOver={J === "video" ? e => e.preventDefault() : undefined}
          onDrop={J === "video" ? e => { e.preventDefault(); videoLoad(e.dataTransfer.files?.[0]); } : undefined}>
          {J === "video" && video.url && <video ref={videoElRef} src={video.url} muted playsInline preload="auto" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", background: "#000" }} />}
          {J === "tab" && tab.on && <div ref={el => { if (el && tabView.parentNode !== el) el.appendChild(tabView); }}
            title="What Chloe sees: her 64 × 36 copy, enlarged. Orange = what counts as movement."
            style={{ position: "absolute", inset: 0, zIndex: 1, background: "#000", display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }} />}
          {J === "video" && !video.url && <div style={{ position: "absolute", top: "40%", width: "100%", textAlign: "center", color: K.txt, fontSize: 13, textShadow: "0 1px 4px #000", pointerEvents: "none" }}>drop a video here, or choose one below</div>}
          {/* Video: play right on the picture (big while stopped, a small stop in the corner while it plays) */}
          {J === "video" && video.url && !video.rec && (playingNow
            ? <button onClick={stopAuto} title="Stop" aria-label="Stop" style={{ position: "absolute", right: 14, bottom: 28, zIndex: 3, width: 40, height: 40, borderRadius: "50%", border: `2px solid ${JOURNEY_COLOR}`, background: JOURNEY_COLOR, color: "#000", fontSize: 15, cursor: "pointer", fontFamily: "inherit", lineHeight: 1, opacity: 0.85 }}>■</button>
            : <button onClick={play} title="Play the video with Chloe's music" aria-label="Play" style={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)", zIndex: 3, width: 72, height: 72, borderRadius: "50%", border: `2px solid ${JOURNEY_COLOR}`, background: "rgba(0,0,0,0.55)", color: JOURNEY_COLOR, fontSize: 26, cursor: "pointer", fontFamily: "inherit", lineHeight: 1 }}>▶</button>)}
          <div style={{ position: "absolute", inset: 0, opacity: J === "video" && video.url ? 0 : playingNow ? 0.85 : 0.25, transition: "opacity 2s" }}>
            <Visualizer analyserRef={analyserRef} playing={playing} rootIdx={rootIdx} keyCents={keyCents} active={selSemis} sys={resSys} res={resolution} felt={feltAmt} K={K} />
          </div>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, width: "100%", height: J === "draw" ? "100%" : 110 }}>
            {big.hill && <path d={big.hill} fill={JOURNEY_COLOR} opacity={0.12} />}
            {J === "video" && video.duration > 0 && video.cutTimes.map((c, i) => <line key={`c${i}`} x1={10 + (W - 20) * c.t / video.duration} x2={10 + (W - 20) * c.t / video.duration} y1={H - 22} y2={H - 10} stroke="#fff" strokeWidth={video.cutHits ? 1.5 : 0.75} opacity={video.cutHits ? 0.9 : 0.4} vectorEffect="non-scaling-stroke" />)}
            {J === "video" && video.duration > 0 && video.talk.map(([a, b], i) => <rect key={i} x={10 + (W - 20) * a / video.duration} width={Math.max(1, (W - 20) * (b - a) / video.duration)} y={H - 8} height={6} rx={2} fill="#7ec8e3" opacity={video.tone && video.toneOn ? 0.35 : 0.8} />)}
            {J === "video" && video.duration > 0 && video.tone && video.toneOn && Array.from(video.tone.at).map((v, k) => isNaN(v) ? null : <rect key={`t${k}`} x={10 + (W - 20) * Math.max(0, k * 0.5 - 0.25) / video.duration} width={(W - 20) * 0.5 / video.duration} y={H - 8} height={6} fill={`hsl(${Math.round(200 - 170 * v)}, 80%, ${Math.round(55 + 10 * v)}%)`} opacity={0.9} />)}
            <path d={big.line} fill="none" stroke={JOURNEY_COLOR} strokeWidth={2} opacity={J === "draw" || J === "video" || J === "sky" ? 0.9 : 0.35} vectorEffect="non-scaling-stroke" />
            {dotB !== null && <circle cx={10 + (W - 20) * f} cy={big.y(dotB)} r={5} fill={JOURNEY_COLOR} />}
          </svg>
          {/* Sky, live: the real events in the 12 hours shown, where they fall on the line (now is the middle) */}
          {J === "sky" && skyLive() && sky.start && sky.events.filter(e => e.at >= sky.start.getTime() && e.at <= sky.end.getTime() && e.kind !== "stationhigh").map((e, i) => {
            const x = (e.at - sky.start.getTime()) / (sky.end - sky.start), left = `${(10 + 580 * x) / 6}%`;
            return <div key={i} title={`${e.label}, ${skyTime(e.at)}`} style={{ position: "absolute", left, bottom: 4, transform: "translateX(-50%)", color: e.at < Date.now() ? K.t2 : JOURNEY_COLOR, fontSize: 9, whiteSpace: "nowrap", textShadow: "0 1px 3px #000", pointerEvents: "none" }}>
              <div style={{ width: 1, height: 8, background: "currentColor", margin: "0 auto 2px" }} />{e.kind.startsWith("station") ? e.pass.name : e.kind === "moonhigh" ? "moon high" : e.kind === "star" ? "star" : e.kind}</div>;
          })}
          {J === "sky" && skyLive() && <div style={{ position: "absolute", left: "50%", top: 34, bottom: 0, width: 1, background: JOURNEY_COLOR, opacity: 0.35, pointerEvents: "none" }} title="now" />}
          {/* Draw: paint the line straight on the stage, any time, even while it plays */}
          {J === "draw" && (
            <div
              onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); const p = drawPoint(e); drawLast.current = p; setDrawTouched(true); showLine(paintLine(drawnLine, p.f, p.h, p.f, p.h)); }}
              onPointerMove={e => { if (!drawLast.current) return; const p = drawPoint(e), q = drawLast.current; drawLast.current = p; showLine(paintLine(drawnLine, q.f, q.h, p.f, p.h)); }}
              onPointerUp={() => { if (drawLast.current) { drawLast.current = null; showLine(smoothLine(drawnLine)); track("listen/drew"); } }}
              onPointerCancel={() => { drawLast.current = null; }}
              title="Draw your journey: left is the start, right is the end, up is bright"
              style={{ position: "absolute", inset: 0, cursor: "crosshair", touchAction: "none" }}>
              {!drawTouched && <div style={{ position: "absolute", top: "42%", width: "100%", textAlign: "center", color: K.txt, fontSize: 13, textShadow: "0 1px 4px #000", pointerEvents: "none" }}>draw your journey here</div>}
            </div>
          )}
          <div style={{ position: "absolute", top: 14, left: 16, right: 16, display: "flex", justifyContent: "space-between", fontSize: 11, color: K.txt, textShadow: "0 1px 4px #000", pointerEvents: "none" }}>
            {/* While a scale change moves note by note, the wheel shows the notes sounding now and the name is where it's heading */}
            <span title={morphSemis ? "Changing one note at a time into this scale" : undefined}>
              {playingNow && sel ? (morphSemis ? <><span style={{ color: JOURNEY_COLOR }}>→ </span>{selName || sel.id}</> : (selName || sel.id)) : ""}
            </span>
            <span style={{ color: JOURNEY_COLOR, fontVariantNumeric: "tabular-nums" }}>
              {journeyNow && J === "video" ? (journeyNow.ending ? "ending…" : `${mmss(journeyNow.el)} / ${mmss(video.duration * 1000)}${journeyNow.tone != null ? ` · voice: ${toneWord(journeyNow.tone)}` : ""}`) : journeyNow ? (journeyNow.tab ? `${mmss(journeyNow.el)} · ${tab.on ? "watching " + tab.name : "not sharing"}` : journeyNow.live ? `${mmss(journeyNow.el)} · live wind${tempestLive() ? ` ${Math.round(tempest.speed)} km/h (Tempest)` : wind.speed !== null ? ` ${Math.round(wind.speed)} km/h` : ""}` : journeyNow.endless ? `${mmss(journeyNow.el)} · ${journeyNow.skyLive ? "live sky" : "endless"}` : journeyNow.ending ? "ending…" : journeyNow.arrived ? (journeyNow.survey ? `${mmss(journeyNow.el)} · still shuffling` : "arrived") : `${mmss(journeyNow.el)} / ${journeyMins}:00`) : ""}
              {journeyNow && J === "sky" && !journeyNow.ending && sky.ok ? ` · ${skyWordsAt(journeyNow.f)}` : ""}
              {sleepLeft !== null && (sleepLeft <= SLEEP_FADE * 1000 ? " · fading out…" : ` · sleep in ${mmss(sleepLeft)}`)}
            </span>
          </div>
        </div>

        {/* Journeys */}
        <div style={{ width: "100%", maxWidth: 720, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(124px, 1fr))", gap: 10, marginTop: 18 }}>
          {Object.keys(JOURNEYS).map(id => {
            const on = J === id, c = curve(id, 140, 40, 3);
            return (
              <button key={id} title={JOURNEYS[id].tip} onClick={() => {
                setJourney(id);
                if (id !== J) track(`listen/journey/${id}`);
                // Map wants every world to take a turn
                if (JOURNEYS[id].survey && !worldWander) { setWorldWander(true); if (world === "off") { const ks = Object.keys(WORLDS); chooseWorld(ks[Math.floor(Math.random() * ks.length)]); setWorldWander(true); } }
                // Rise wants the whole band: orchestra on, and a kit beat (drive)
                if (JOURNEYS[id].epic) {
                  if (!symphonic) { setSymphonic(true); getOrchestra(getCtx()); }
                  if (BEAT_FAMILY[beatStyle] !== "kit") { setBeatStyle("drive"); getKit(getCtx()); }
                }
              }} style={{
                background: on ? K.bg3 : K.bg2, border: `1px solid ${on ? JOURNEY_COLOR : K.br}`, borderRadius: 8,
                padding: "12px 12px 10px", textAlign: "left", cursor: "pointer", fontFamily: "inherit", color: K.t1,
                display: "flex", flexDirection: "column", justifyContent: "flex-start",
              }}>
                <div style={{ color: on ? JOURNEY_COLOR : K.title, fontSize: 13, letterSpacing: 2, marginBottom: 6 }}>{id.toUpperCase()}</div>
                <svg viewBox="0 0 140 40" style={{ width: "100%", height: 40, display: "block", marginBottom: 6 }}>
                  {c.hill && <path d={c.hill} fill={JOURNEY_COLOR} opacity={0.15} />}
                  <path d={c.line} fill="none" stroke={on ? JOURNEY_COLOR : K.t2} strokeWidth={1.5} />
                </svg>
                <div style={{ color: K.t2, fontSize: 10, lineHeight: 1.45 }}>{BLURB[id]}</div>
              </button>
            );
          })}
        </div>

        {/* Wind: where, what it's doing, invert */}
        {J === "wind" && (
          <div style={{ width: "100%", maxWidth: 720, marginTop: 14, padding: "12px 14px", border: `1px solid ${JOURNEY_COLOR}55`, borderRadius: 8, background: K.bg2 }} data-wind={windTick}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <span style={{ color: JOURNEY_COLOR, fontSize: 11, letterSpacing: 2 }}>WIND</span>
              <span style={{ color: K.t1, fontSize: 12 }}>
                {tempestLive() ? `${tempest.stationName} (your Tempest, live): ${Math.round(tempest.speed)} km/h now (${Math.round(tempest.speed * 0.621)} mph)${tempest.gust !== null ? `, gusts ${Math.round(tempest.gust)} km/h` : ""}, from the ${compass(tempest.dir)}${tempest.precip ? (tempest.precip === 2 ? ", hail" : ", raining") : ""}${tempest.strikes.length ? `, ${tempest.strikes.length} lightning strike${tempest.strikes.length === 1 ? "" : "s"} in the last hour (nearest ${Math.min(...tempest.strikes.map(x => x.km))} km)` : ""}`
                  : wind.lat === null ? "Where are you? Type a zip code or city, or use your location."
                  : wind.speed === null ? `${wind.place ?? "your area"}: ${wind.error || "getting the wind…"}`
                  : `${wind.place ?? "your area"}: ${Math.round(wind.speed)} km/h (${Math.round(wind.speed * 0.621)} mph), gusts ${Math.round(wind.gust)} km/h, from the ${compass(wind.dir)}${wind.useDir && windDirWords() ? ` (${windDirWords()})` : ""}`}
              </span>
              <span style={{ flex: 1 }} />
              <button onClick={() => { wind.invert = !wind.invert; try { localStorage.setItem("chloe-wind-invert", wind.invert ? "1" : "0"); } catch {} setWindTick(t => t + 1); track(`wind/invert/${wind.invert}`); }}
                title="Normally more wind is brighter. Inverted, more wind is darker: a storm goes dark, a calm day is bright." style={chip(wind.invert)}>
                {wind.invert ? "inverted: windy = dark" : "windy = bright"}</button>
              <button onClick={() => { wind.gusts = !wind.gusts; try { localStorage.setItem("chloe-wind-gusts", wind.gusts ? "1" : "0"); } catch {} setWindTick(t => t + 1); track(`wind/gusts/${wind.gusts}`); }}
                title="Off: the music follows only the real wind readings, gliding from one to the next. On: Chloe adds gusts and lulls around the real speed, as big as the real gusts allow; their timing is invented." style={chip(wind.gusts)}>
                {wind.gusts ? "gusts: Chloe's (on)" : "gusts: off"}</button>
              <button onClick={() => { wind.useDir = !wind.useDir; try { localStorage.setItem("chloe-wind-dir", wind.useDir ? "1" : "0"); } catch {} setWindTick(t => t + 1); track(`wind/direction/${wind.useDir}`); }}
                title="On: where the wind comes from changes the sound too, as if you face north on a map. From the west the music leans left, from the east right; a north wind is a little darker and cooler, a south wind a little brighter and warmer. Off: only how much wind." style={chip(wind.useDir)}>
                {wind.useDir ? "direction: on" : "direction: off (how much only)"}</button>
              <button onClick={() => { wind.moon = !wind.moon; try { localStorage.setItem("chloe-wind-moon", wind.moon ? "1" : "0"); } catch {} if (wind.moon) refreshSkyEvents(true).then(() => setSkyTick(t => t + 1)); setWindTick(t => t + 1); track(`wind/moon/${wind.moon}`); }}
                title="On: the real sky sets the colour, as in Sky: the moon, the planets after dark, the space stations as they pass (and the sun, by its switch), and the wind moves it half as far either side. The real sky events ring as they happen: sunrise and sunset, moonrise and moonset, the moon at its highest, the moon passing a bright star, the space stations crossing overhead. Off: only the wind." style={chip(wind.moon)}>
                {wind.moon ? "moonlight: on" : "moonlight: off"}</button>
              {wind.moon && skySwitches()}
              <button onClick={() => { wind.chimes = !wind.chimes; try { localStorage.setItem("chloe-wind-chimes", wind.chimes ? "1" : "0"); } catch {} setWindTick(t => t + 1); track(`wind/chimes/${wind.chimes}`); }}
                title="A wind chime played by the real wind: seven metal tubes tuned to the scale, low ones loudest. Calm air strikes one now and then, a strong wind keeps them ringing, and gusts set off bursts where several ring together (the bigger the real gusts, the more often). Exactly when each strike lands is chance, as with a real chime. With direction on, the chime hangs on the side the wind comes from." style={chip(wind.chimes)}>
                {wind.chimes ? "wind chime: on" : "wind chime: off"}</button>
              {wind.chimes && <button onClick={() => { wind.chimeOnly = !wind.chimeOnly; try { localStorage.setItem("chloe-wind-chimeonly", wind.chimeOnly ? "1" : "0"); } catch {} setWindTick(t => t + 1); track(`wind/chimeonly/${wind.chimeOnly}`); }}
                title="On: the music fades out and only the wind chime rings, played by the real wind. Off: the chime rings over the music. The music comes back when you turn this off or stop." style={chip(wind.chimeOnly)}>
                {wind.chimeOnly ? "only the chime: on" : "only the chime: off"}</button>}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 10 }}>
              <input value={windQuery} onChange={e => setWindQuery(e.target.value)} onKeyDown={e => { if (e.key === "Enter") windFind(); }}
                placeholder="zip code or city" aria-label="Zip code or city"
                style={{ background: K.bg, color: K.t1, border: `1px solid ${K.br}`, borderRadius: 6, padding: "6px 10px", fontFamily: "inherit", fontSize: 12, width: 180 }} />
              <button onClick={windFind} style={chip(false)}>set</button>
              <button onClick={windHere} style={chip(false)}>use my location</button>
              {windBusy && <span style={{ color: K.t2, fontSize: 11 }}>{windBusy}</span>}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 10 }}>
              <span style={{ color: K.t2, fontSize: 11 }}>Tempest station owners:</span>
              {tempest.token ? <>
                <span style={{ color: K.t1, fontSize: 11 }}>{tempest.status === "live" ? `${tempest.stationName}: live` : tempest.status === "connecting" ? "connecting…" : tempest.status === "error" ? tempest.error : "not connected"}</span>
                {tempest.status === "off" || tempest.status === "error"
                  ? <button onClick={() => tempestConnect()} style={chip(false)}>connect</button>
                  : <button onClick={() => tempestDisconnect()} title="Back to Open-Meteo; the token stays saved in this browser" style={chip(false)}>pause</button>}
                <button onClick={() => { tempestDisconnect(true); setTempestToken(""); }} title="Disconnect and remove the token from this browser" style={chip(false)}>forget token</button>
                {tempest.status === "live" && <button onClick={() => { tempest.lightning = !tempest.lightning; try { localStorage.setItem("chloe-tempest-lightning", tempest.lightning ? "1" : "0"); } catch {} setWindTick(t => t + 1); }}
                  title="Each lightning strike your station detects rolls thunder: nearer strikes louder and sharper, far ones a low rumble." style={chip(tempest.lightning)}>{tempest.lightning ? "lightning: on" : "lightning: off"}</button>}
                {tempest.status === "live" && <button onClick={() => { tempest.rain = !tempest.rain; try { localStorage.setItem("chloe-tempest-rain", tempest.rain ? "1" : "0"); } catch {} setWindTick(t => t + 1); }}
                  title="While your station reports rain or hail, a soft rain wash plays." style={chip(tempest.rain)}>{tempest.rain ? "rain: on" : "rain: off"}</button>}
              </> : <>
                <input type="password" value={tempestToken} onChange={e => setTempestToken(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && tempestToken.trim()) tempestConnect(tempestToken); }}
                  placeholder="personal access token" aria-label="Tempest personal access token" autoComplete="off"
                  style={{ background: K.bg, color: K.t1, border: `1px solid ${K.br}`, borderRadius: 6, padding: "6px 10px", fontFamily: "inherit", fontSize: 12, width: 220 }} />
                <button disabled={!tempestToken.trim()} onClick={() => tempestConnect(tempestToken)} style={chip(false)}>use my station</button>
              </>}
            </div>
            <div style={{ color: K.t2, fontSize: 10, lineHeight: 1.5, marginTop: 6 }}>
              Own a Tempest weather station? Make a token at tempestwx.com (Settings → Data Authorizations → Create Token) and paste it here: your station then plays the wind live, every 3 seconds, so real gusts ring the chime as they happen, its lightning rolls thunder and its rain brings rain. The token stays in this browser and goes only to Tempest; links you share never include it. Tempest allows this for your own station only.
            </div>
            <div style={{ color: K.t2, fontSize: 10, lineHeight: 1.5, marginTop: 10 }}>
              The numbers are the real wind from <a href="https://open-meteo.com/" target="_blank" rel="noopener" style={{ color: K.a }}>Open-Meteo</a>, which updates every 15 minutes{windTimes() ? ` (this reading ${windTimes().last}, next around ${windTimes().next}, local time there)` : ""}, so they hold still in between. {wind.gusts ? "Gusts are on: the line moves with gusts and lulls Chloe invents around the real speed, as big as the real gusts allow." : "The music follows only these real readings, gliding to each new one over 10 minutes. Turn on gusts for Chloe's own gusts and lulls in between (invented, sized by the real gusts)."}
              Your location is rounded to about 10 km and kept only in this browser; links you share don't include it.
            </div>
            {wind.moon && wind.lat !== null && SkyEventsRow()}
          </div>
        )}

        {/* Sky: which span of sky, from when, and where */}
        {J === "sky" && (
          <div style={{ width: "100%", maxWidth: 720, marginTop: 14, padding: "12px 14px", border: `1px solid ${JOURNEY_COLOR}55`, borderRadius: 8, background: K.bg2 }} data-sky={skyTick}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <span style={{ color: JOURNEY_COLOR, fontSize: 11, letterSpacing: 2 }}>SKY</span>
              <span style={{ color: K.t1, fontSize: 12 }}>
                {skyNeedsPlace(sky.mode) && wind.lat === null ? "Where are you? Type a zip code or city, or use your location (month needs no place)."
                  : sky.ok ? `${wind.lat !== null && skyNeedsPlace(sky.mode) ? `${wind.place ?? "your area"}: ` : ""}${skyLive() ? `the sky now: ${skyWordsAt(0)}` : sky.what}` : sky.what}
              </span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 10 }}>
              {SKY_MODES.map(([k, l]) => (
                <button key={k} disabled={journeyNow && journeyRef.current?.id === "sky"} onClick={() => { setSkyMode(k); buildSky(); setSkyTick(t => t + 1); track(`sky/mode/${k}`); }}
                  title={{ tonight: "The moon's height across the night, sunset to sunrise (from now, if it's already dark), scaled by how lit it is", week: "Seven days of moon: each rise and set, the phase changing", month: "29½ days of phases: new moon darkest, full moon brightest. Needs no place", day: "24 hours: the sun's height by day, lifted at night by a lit, risen moon" }[k]}
                  style={chip(sky.mode === k)}>{l}</button>
              ))}
              {sky.mode !== "month" && skySwitches()}
              {!skyLive() && <>
              <span style={{ width: 8 }} />
              <span style={{ color: K.t2, fontSize: 11 }}>from</span>
              <button disabled={journeyNow && journeyRef.current?.id === "sky"} onClick={() => { setSkyFrom(null); buildSky(); setSkyTick(t => t + 1); }} style={chip(!sky.from)}>now</button>
              <input type="date" value={sky.from ?? ""} disabled={journeyNow && journeyRef.current?.id === "sky"} aria-label="Start date"
                onChange={e => { setSkyFrom(e.target.value || null); buildSky(); setSkyTick(t => t + 1); track("sky/date"); }}
                title="Start on any date, past or future (that evening's sunset for tonight)"
                style={{ background: K.bg, color: K.t1, border: `1px solid ${sky.from ? K.a : K.br}`, borderRadius: 6, padding: "5px 8px", fontFamily: "inherit", fontSize: 12, colorScheme: "dark" }} />
              </>}
            </div>
            {skyLive() && SkyEventsRow()}
            {skyNeedsPlace(sky.mode) && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 10 }}>
                <input value={windQuery} onChange={e => setWindQuery(e.target.value)} onKeyDown={e => { if (e.key === "Enter") windFind(); }}
                  placeholder="zip code or city" aria-label="Zip code or city"
                  style={{ background: K.bg, color: K.t1, border: `1px solid ${K.br}`, borderRadius: 6, padding: "6px 10px", fontFamily: "inherit", fontSize: 12, width: 180 }} />
                <button onClick={windFind} style={chip(false)}>set</button>
                <button onClick={windHere} style={chip(false)}>use my location</button>
                {windBusy && <span style={{ color: K.t2, fontSize: 11 }}>{windBusy}</span>}
              </div>
            )}
            <div style={{ color: K.t2, fontSize: 10, lineHeight: 1.5, marginTop: 10 }}>
              Worked out in this browser from the moon's and sun's real positions (the sky math of Luna). Live plays the sky as it is now and never ends: it changes as slowly as the sky does, and the events ring when they really happen (the space stations' orbits come from CelesTrak, which is never told where you are; they ring whether or not you could see them). The other modes play a span sped up over the length below. Higher in the sky and more lit is brighter, faster and drier; set or new is darker, slower and deeper. While it plays, the top of the stage shows the real time and where the moon was at that moment.
              {" "}Your place is the same as Wind's, rounded to about 10 km and kept only in this browser; a link you share carries the mode and date, never the place, so it plays the sky over the listener's own home.
            </div>
          </div>
        )}

        {/* Video: choose one, how the line is made, save with music */}
        {J === "tab" && (
          <div style={{ width: "100%", maxWidth: 720, marginTop: 14, padding: "12px 14px", border: `1px solid ${JOURNEY_COLOR}55`, borderRadius: 8, background: K.bg2 }} data-tab={tabTick}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <span style={{ color: JOURNEY_COLOR, fontSize: 11, letterSpacing: 2 }}>TAB</span>
              <span style={{ color: K.t1, fontSize: 12 }}>{tab.on ? `watching ${tab.name}${tab.cuts ? ` · ${tab.cuts} hit${tab.cuts === 1 ? "" : "s"}` : ""}` : tab.err || (tab.source === "camera" ? "press play, then allow the camera" : "press play, then pick a tab to share")}</span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 10 }}>
              <span style={{ color: K.t2, fontSize: 11 }}>watch:</span>
              {[["tab", "a tab"], ["camera", "camera"]].map(([v, l]) => <button key={v} disabled={tab.on} onClick={() => { tab.source = v; saveTabPrefs(); setTabTick(t => t + 1); }}
                title={v === "tab" ? "Share any tab: a page, a video, a game, a sim. Its light and motion play the music." : "Your webcam: your movement plays the music (still = darker and slower, moving = brighter and busier), and the room's light a little. A sudden gesture gets a hit."} style={chip(tab.source === v)}>{l}</button>)}
              <span style={{ color: K.t2, fontSize: 11, marginLeft: 8 }} title="How far the picture can move the music">range:</span>
              {[[0.3, "gentle"], [0.6, "medium"], [1, "full"]].map(([v, l]) => <button key={l} onClick={() => { tab.range = v; saveTabPrefs(); setTabTick(t => t + 1); }}
                title={v === 1 ? "The picture can move the music across the whole range" : v === 0.3 ? "A gentle lean either side of the centre" : "About half the range"} style={chip(tab.range === v)}>{l}</button>)}
              <span style={{ color: K.t2, fontSize: 11, marginLeft: 8 }} title="How big a change in the picture counts as a cut">hits:</span>
              {["off", "few", "many"].map(v => <button key={v} onClick={() => { tab.hits = v; saveTabPrefs(); setTabTick(t => t + 1); }}
                title={v === "off" ? "No hits: the music only follows the picture" : v === "few" ? "Only big, sudden changes (at most one every 2.5 s)" : "Smaller changes too (at most one every 1.2 s)"} style={chip(tab.hits === v)}>{v}</button>)}
              <button onClick={() => { tab.invert = !tab.invert; saveTabPrefs(); setTabTick(t => t + 1); }}
                title="Normally a bright, busy picture plays bright music. Inverted, it plays dark." style={{ ...chip(tab.invert), marginLeft: 8 }}>{tab.invert ? "inverted: bright = dark" : "bright = bright"}</button>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 10 }}>
              <span style={{ color: K.t2, fontSize: 11 }} title="With a headband (a Muse through BERM Bridge), how much your brain steers the music against the picture">steered by:</span>
              {[[0, "the picture"], [0.3, "mostly the picture"], [0.5, "half and half"], [0.7, "mostly you"], [1, "you (headband)"]].map(([v, l]) => <button key={l} onClick={() => { tab.mix = v; saveTabPrefs(); setTabTick(t => t + 1); }}
                title={v === 0 ? "Only the picture steers; the headband doesn't" : v === 1 ? "Only your brain steers (the picture still gives hits)" : `Your brain steers ${Math.round(v * 100)}%, the picture ${Math.round((1 - v) * 100)}%`} style={chip(tab.mix === v)}>{l}</button>)}
              <span style={{ color: K.t2, fontSize: 11 }}>{eegData?.connected ? "· headband on" : tab.mix > 0 ? "· no headband: the picture alone" : ""}</span>
            </div>
            <div style={{ color: K.t2, fontSize: 10, marginTop: 8, lineHeight: 1.5 }}>{tab.source === "camera" ? "Your browser asks to use the camera; its light shows while Chloe watches. She reads a tiny 64 × 36 copy four times a second, only light and movement, nothing about faces; nothing is saved and nothing leaves your computer." : "Your browser asks which tab to share. Chloe reads a tiny 64 × 36 copy of it four times a second; nothing leaves your computer. Chrome and Edge can share one tab; Firefox shares a window or the screen. A page that flashes a lot will hit often: set hits to few or off."}</div>
          </div>
        )}
        {J === "video" && (
          <div style={{ width: "100%", maxWidth: 720, marginTop: 14, padding: "12px 14px", border: `1px solid ${JOURNEY_COLOR}55`, borderRadius: 8, background: K.bg2 }} data-video={videoTick}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <span style={{ color: JOURNEY_COLOR, fontSize: 11, letterSpacing: 2 }}>VIDEO</span>
              <span style={{ color: K.t1, fontSize: 12 }}>{video.url ? `${video.name} · ${mmss(video.duration * 1000)}${video.cuts.length ? ` · ${video.cuts.length} cut${video.cuts.length === 1 ? "" : "s"}` : ""}${!video.sound ? " · no sound" : video.talk.length ? ` · talking ${video.talk.length} time${video.talk.length === 1 ? "" : "s"} (${Math.round(talkSeconds())} s)` : " · no talking heard"}` : "Choose a video (a reel or short works best)."}</span>
              <span style={{ flex: 1 }} />
              <label style={{ ...chip(!video.url), display: "inline-block" }}>
                {video.url ? "another video" : "choose a video"}
                <input type="file" accept="video/*" style={{ display: "none" }} onChange={e => { videoLoad(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              {video.url && <button onClick={() => { video.invert = !video.invert; makeLine(); setVideoTick(t => t + 1); }}
                title="Normally a bright, busy picture plays bright music. Inverted, it plays dark." style={chip(video.invert)}>{video.invert ? "inverted: bright = dark" : "bright = bright"}</button>}
              {video.cutTimes.length > 0 && <button onClick={() => { video.cutHits = !video.cutHits; try { localStorage.setItem("chloe-video-cuthits", video.cutHits ? "1" : "0"); } catch {} setVideoTick(t => t + 1); track(`video/cuts/${video.cutHits}`); }}
                title="On: every cut in the video (the white marks under the line) gets a hit, a soft low boom with a shimmer, bigger for bigger cuts; the biggest cut strikes the gong. Off: the music only follows the line." style={chip(video.cutHits)}>{video.cutHits ? "hit on cuts: on" : "hit on cuts: off"}</button>}
              {video.sound && <button onClick={() => {
                  video.soundOn = !video.soundOn;
                  const el = videoElRef.current;
                  if (!video.soundOn) soundStop(); else if (el && !el.paused) soundPlay(el.currentTime);
                  setVideoTick(t => t + 1); track(`video/sound/${video.soundOn}`);
                }} title="Play the video's own sound along with Chloe's music (and save it with it). Off: only Chloe." style={chip(video.soundOn)}>{video.soundOn ? "video's sound: on" : "video's sound: off"}</button>}
              {video.tone && <button onClick={() => { video.toneOn = !video.toneOn; try { localStorage.setItem("chloe-video-tone", video.toneOn ? "1" : "0"); } catch {} setVideoTick(t => t + 1); track(`video/tone/${video.toneOn}`); }}
                title="Tone of voice: while someone talks, how lively they sound (higher than their usual pitch, more movement, louder) steers the music: lively = brighter with shorter notes, calm = darker with longer ones. The talk marks turn blue (calm) to orange (lively). It reads energy, not mood: happy and angry both sound lively." style={chip(video.toneOn)}>{video.toneOn ? "voice tone: on" : "voice tone: off"}</button>}
              {video.sound && video.talk.length > 0 && video.soundOn && <button onClick={() => { video.duck = !video.duck; setVideoTick(t => t + 1); track(`video/duck/${video.duck}`); }}
                title="While someone in the video talks (the blue marks under the line), the music gets quieter and clears the middle frequencies where voices sit, then comes back between lines." style={chip(video.duck)}>{video.duck ? "make room for talking: on" : "make room for talking: off"}</button>}
              {video.url && <button disabled={!!video.rec || !saveType()} onClick={() => {
                  if (autoOn) { setAutoOn(false); setTimeout(() => { video.wantSave = true; play(); }, 300); }
                  else { video.wantSave = true; play(); }
                  track("video/save");
                }}
                title={saveType() ? "Plays it from the top and records the video with Chloe's sound; it downloads when the video ends. It takes as long as the video. Keep this tab in front." : "This browser can't record video; try Chrome"}
                style={{ ...chip(!!video.rec), border: `1px solid ${JOURNEY_COLOR}`, color: JOURNEY_COLOR }}>{video.rec ? "● saving…" : "save with music"}</button>}
              {video.url && <button disabled={!video.runs.some(r => r.start)} onClick={() => { saveTimeline(); track("video/timeline"); }}
                title="For biofeedback: downloads a small file (JSON) with what's in the video (light, motion, cuts, talking, tone of voice) and every play since you loaded it, stamped with the computer's clock, so it lines up with EEG, skin or heart logs recorded at the same time. Play the video first."
                style={chip(false)}>{`save timeline${video.runs.some(r => r.start) ? ` (${video.runs.filter(r => r.start).length} play${video.runs.filter(r => r.start).length === 1 ? "" : "s"})` : ""}`}</button>}
            </div>
            {video.url && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginTop: 10 }}>
                <span style={{ color: K.t2, fontSize: 11 }} title="What the line follows: the light in the picture, how much is moving, or a mix">follows</span>
                <span style={{ color: K.t1, fontSize: 11 }}>motion</span>
                <input type="range" min={0} max={1} step={0.05} value={video.mix} aria-label="Light or motion"
                  onChange={e => { video.mix = +e.target.value; makeLine(); setVideoTick(t => t + 1); }} style={{ width: 160, accentColor: JOURNEY_COLOR }} />
                <span style={{ color: K.t1, fontSize: 11 }}>light</span>
                <span style={{ color: K.t2, fontSize: 11 }}>{Math.round(video.mix * 100)}% light, {Math.round((1 - video.mix) * 100)}% motion</span>
              </div>
            )}
            {videoBusy && <div style={{ color: K.t1, fontSize: 11, marginTop: 8 }}>{videoBusy}</div>}
            {video.saved && !video.rec && <div style={{ marginTop: 8 }}>
              <a href={video.saved.url} download={video.saved.name} style={{ ...chip(true), display: "inline-block", textDecoration: "none", border: `1px solid ${JOURNEY_COLOR}`, color: JOURNEY_COLOR }}>⬇ download {video.saved.name} ({(video.saved.size / 1e6).toFixed(1)} MB)</a>
            </div>}
            <div style={{ color: K.t2, fontSize: 10, lineHeight: 1.5, marginTop: 10 }}>
              Chloe looks at 60 moments of the video: how bright each is and how much is moving. That becomes the line above, and the music follows it for exactly as long as the video. Every cut (the white marks) gets a hit, the biggest one the gong. It also listens to the video's sound for people talking (the marks along the bottom) and makes room for their voices, and their tone of voice steers the music: lively talk (orange) brighter, calm talk (blue) darker. The video stays on your computer; nothing is uploaded. Short videos change sound, tempo and space more than whole scales. Music made this way is yours to use.
            </div>
          </div>
        )}

        {/* World */}
        <div style={{ width: "100%", maxWidth: 720, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 14 }}>
          <span title="A world brings a lead, a rhythm, a drone and its own leanings (scales, tempo, reverb) that belong together. Steppe: Mongolian fiddle and lute, shaman drums, throat singing. Desert: the duduk, a daf, the dam drone, Hijaz and friends. Ocean: whale song over waves, gulls and a buoy bell, no drums. Jungle: a kalimba over tuned log drums, insects, howler monkeys, whooping gibbon songs, birds and frogs. Thunderstorm: a felt piano indoors while it rains; the storm builds with the music's tension, thunder closer at the peak, brighter scales once it passes. Cave: a handpan, water drips tuned to the scale echoing, the wind's breath at the mouth, no drums. Temple: a bamboo flute in long breaths, the wooden fish, monks chanting, singing bowls, the great bell, wind chimes. Arctic: a glass harmonica over wind across the ice, singing ice, wolves howling a chord now and then. Mountain: a summer day: a hammered dulcimer, birds everywhere, leaves rustling, a brook, cowbells and an alphorn. Carnival: a steel pan over a samba drum section, the whistle and the crowd. Celtic: tin whistle and fiddle reels in 6/8 over a bodhrán. Night drive: synthwave, a big saw lead, arpeggios, four on the floor. Fire circle: kalimba and a wooden flute around a fire at night, a circle of hand drums (players joining as it builds), the didgeridoo, the fire, crickets, the circle humming along. New wave: a DX7 electric piano, 1980s LinnDrum and synth bass, the Juno pad. India: the sitar playing a raga over the tanpura and the tabla; the raga is the one for the time of day on your clock (Bhairav at dawn, Bilawal in the morning, Todi late morning, Bhimpalasi in the afternoon, Yaman in the evening, Bageshri at night, Darbari late at night, Malkauns after midnight), tuned in cents (measured values where they exist), and it holds until the clock moves into the next one; for Malkauns and Bageshri, which have no Pa, the tanpura tunes its first string to Ma. Gamelan: Javanese gamelan in slendro and pelog (exact cents, typical tunings: every real gamelan is tuned to itself), the bonang (the tuned gong) on the line, the saron and peking playing the balungan (core melody), and a 16-beat gong cycle on the balungan's own notes, the great gong ageng ending each cycle, the kendhang drum keeping time; calm settles into irama dadi (the core melody at half speed, everything around it twice as dense). Change the drums or drone after and the world keeps its lead. WANDER drifts from world to world." style={{ color: K.t2, fontSize: 11, marginRight: 4, cursor: "help" }}>world</span>
          <button onClick={() => { const on = !worldWander; setWorldWander(on); if (on && world === "off") { const ks = Object.keys(WORLDS); chooseWorld(ks[Math.floor(Math.random() * ks.length)]); } if (on) setWorldWander(true); }} title="Wander: Chloe drifts from world to world as the music goes, a few minutes in each (calm leans to the ocean and the desert, livelier to new wave)" style={{ ...chip(worldWander), fontSize: 10, padding: "4px 11px" }}>wander</button>
          {[["off", "none"], ...Object.entries(WORLDS).map(([w, d]) => [w, d.label])].map(([w, l]) => (
            <button key={w} title={WORLDS[w]?.tip ?? "No world: your own choice of sound, beat and drone"} onClick={() => chooseWorld(w)} style={{ ...chip(world === w && !worldWander), fontSize: 10, padding: "4px 11px", ...(worldWander && world === w ? { borderStyle: "dashed" } : {}) }}>{l}</button>
          ))}
        </div>
        {/* A headband: where it comes in */}
        {!(world === "thunder" && weatherBrain !== "off") && (
          <div style={{ width: "100%", maxWidth: 720, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "flex-end", marginTop: 10 }}>
            {eegData?.connected
              ? <span style={{ color: "#5fd08a", fontSize: 11 }} title="While Auto plays, Chloe logs how your brain moves with each scale, world and sound: Studio → ◇ patterns">headband on · logging patterns · or let it drive the storm</span>
              : <span title={EEG_HINT} style={{ color: K.t2, fontSize: 11, cursor: "help" }}>EEG headband? Your mind can drive the thunderstorm. Muse via <a href={BERM_URL} target="_blank" rel="noopener" style={{ color: K.a }}>BERM Bridge</a></span>}
            <button onClick={() => { chooseWorld("thunder"); setWeatherBrain("calm"); track("weather/try"); }} title={EEG_HINT} style={{ ...chip(false), fontSize: 10, padding: "4px 11px" }}>try it</button>
          </div>
        )}
        {/* Thunderstorm: what drives the weather */}
        {world === "thunder" && (
          <div style={{ width: "100%", maxWidth: 720, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "flex-end", marginTop: 10 }}>
            <span title={WEATHER_TIP} style={{ color: K.t2, fontSize: 11, marginRight: 4, cursor: "help" }}>weather</span>
            {WEATHER_BRAIN.map(([v, l]) => (
              <button key={v} onClick={() => { setWeatherBrain(v); track(`weather/${v}`); }} title={WEATHER_TIP} style={{ ...chip(weatherBrain === v), fontSize: 10, padding: "4px 11px" }}>{l}</button>
            ))}
            {weatherBrain !== "off" && <span style={{ color: eegData?.connected ? "#5fd08a" : K.t2, fontSize: 10 }}>{eegData?.connected ? "headband on" : <>no headband: following the music (Muse via <a href={BERM_URL} target="_blank" rel="noopener" style={{ color: K.a }}>BERM Bridge</a>)</>}</span>}
          </div>
        )}

        {/* Home tradition hint: a place given for Wind may suggest one, once; the listener decides */}
        {!homeHinted && homeTrad === "western" && suggestTradition(wind.lat, wind.lon) && (() => {
          const k = suggestTradition(wind.lat, wind.lon);
          return (
            <div style={{ width: "100%", maxWidth: 720, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 14, color: K.t2, fontSize: 11 }}>
              <span>Chloe can feel at home in {TRADITIONS[k].label} music, with {TRADITIONS[k].homeName} as home instead of Dorian. Want that?</span>
              <button onClick={() => { setHomeTrad(k); dismissHomeHint(); track(`home/hint-yes/${k}`); }} style={chip(false)}>{TRADITIONS[k].label} home</button>
              <button onClick={() => { dismissHomeHint(); track("home/hint-no"); }} style={chip(false)}>keep western</button>
              <span style={{ fontSize: 10 }}>(from the place you gave for Wind; change it any time in the Studio, HOME)</span>
            </div>
          );
        })()}

        {/* Whistle: the line being called across the valley, in Turkish and English */}
        {J === "whistle" && journey === "whistle" && whistleCap && whistleCap.how !== "quiz" && (
          <div style={{ width: "100%", maxWidth: 720, marginTop: 14, display: "flex", justifyContent: whistleCap.who ? "flex-end" : "flex-start" }}>
            <div style={{ textAlign: whistleCap.who ? "right" : "left" }}>
              <div style={{ color: K.title, fontSize: 18 }}>{whistleCap.tr}</div>
              <div style={{ color: whistleCap.how.startsWith("your turn") ? JOURNEY_COLOR : K.t2, fontSize: 12 }}>{whistleCap.en} · {whistleCap.how} · {whistleCap.who ? "right" : "left"}</div>
              <WhistleWords line={whistleCap} K={K} right={!!whistleCap.who} />
            </div>
          </div>
        )}
        {/* Whistle quiz: which line was that? */}
        {J === "whistle" && journey === "whistle" && whistleCap?.how === "quiz" && (
          <div style={{ width: "100%", maxWidth: 720, marginTop: 14 }}>
            <div style={{ color: K.t2, fontSize: 12, marginBottom: 8 }}>
              Which line was whistled? <button onClick={replayWhistle} disabled={whistleCap.picked !== null} style={chip(false)}>hear it again</button>
              <span style={{ marginLeft: 10 }}>score {whistleScore.right} / {whistleScore.asked}</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
              {whistleCap.choices.map(k => {
                const L = WHISTLE_LINES[k], done = whistleCap.picked !== null, right = k === WHISTLE_LINES.indexOf(WHISTLE_LINES.find(x => x.tr === whistleCap.tr));
                const col = !done ? K.br : right ? "#5fbf7a" : k === whistleCap.picked ? "#d9665b" : K.br;
                return (
                  <button key={k} onClick={() => whistleAnswer(k)} disabled={done} style={{ background: K.bg2, border: `1px solid ${col}`, borderRadius: 8, padding: "10px 12px", textAlign: "left", color: K.t1, fontFamily: "inherit", cursor: done ? "default" : "pointer" }}>
                    <div style={{ fontSize: 14 }}>{L.tr}</div>
                    <div style={{ fontSize: 11, color: K.t2 }}>{L.en}</div>
                  </button>
                );
              })}
            </div>
            {whistleCap.picked !== null && <div style={{ color: K.t2, fontSize: 12, marginTop: 8 }}>{whistleCap.picked === WHISTLE_LINES.findIndex(x => x.tr === whistleCap.tr) ? "Right." : `It was "${whistleCap.tr}".`} Listen to it spoken; the next one comes on its own.</div>}
            {whistleCap.picked !== null && <WhistleWords line={whistleCap} K={K} />}
          </div>
        )}

        {/* Length + extras */}
        <div style={{ width: "100%", maxWidth: 720, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 18 }}>
          {J === "hymn" ? <span style={{ color: K.t2, fontSize: 11 }}>as long as the hymn: {mmss(HYMN_SECS * 1000)}, then again</span>
            : J === "video" ? <span style={{ color: K.t2, fontSize: 11 }}>{video.url ? `as long as the video: ${mmss(video.duration * 1000)}` : "as long as the video"}</span>
            : J === "vortex" ? <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ color: K.t2, fontSize: 11 }}>headphones ·</span>
                {[["drawin", "draw in", "The two vortices narrow and meet at the centre of your head, hold, then open out over the journey"], ["breathe", "breathe", "They draw in and open out again, about once a minute"], ["mirror", "mirror", "The two circles turn opposite ways (like Russell's counter-wound cones)"], ["drift", "drift", "Slightly different speeds: they slide in and out of step"]].map(([v, l, tip]) =>
                  <button key={v} onClick={() => setVortexMode(v)} title={tip} style={chip(vortexMode === v)}>{l}</button>)}
                {JOURNEY_MINS.map(m => <button key={m} onClick={() => setJourneyMins(m)} style={chip(journeyMins === m)}>{m} min</button>)}
              </span>
            : J === "whistle" ? <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ color: K.t2, fontSize: 11 }}>∞ plays until you stop it</span>
                {[["listen", "listen", "Each line in turn, spoken first (if on) and then whistled"], ["shadow", "shadow", "Each line spoken, then a pause for you to say it back, then whistled"], ["quiz", "quiz", "Only the whistle: pick which line it was, then hear it spoken"]].map(([v, l, tip]) =>
                  <button key={v} onClick={() => setWhistleMode(v)} title={tip} style={chip(whistleMode === v)}>{l}</button>)}
                {whistleMode === "listen" && <button onClick={() => setWhistleSpoken(v => !v)} title="Speak each line first in Turkish, then whistle it; off = whistled only" style={chip(whistleSpoken)}>spoken first</button>}
                <button onClick={saveWhistleLog} title="A CSV of when each line was spoken and whistled (wall-clock time), to line up with a headband recording" style={chip(false)}>save timing log</button>
                <a href={`${import.meta.env.BASE_URL}whistle-english.html`} target="_blank" rel="noopener" title="A course: learn to whistle English yourself, with your microphone checking your whistle" style={{ color: K.t2, fontSize: 11 }}>learn to whistle English →</a>
              </span>
            : J === "endless" || J === "wind" || (J === "sky" && skyLive()) ? <span style={{ color: K.t2, fontSize: 11 }}>∞ plays until you stop it</span>
            : JOURNEY_MINS.map(m => <button key={m} onClick={() => setJourneyMins(m)} style={chip(journeyMins === m)}>{m} min</button>)}
          {J === "draw" && <button onClick={() => { showLine(defaultLine()); setDrawTouched(false); }} title="Back to the gentle hill" style={chip(false)}>clear</button>}
          {J === "draw" && <span style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }} title="Which scales your drawn journey may use">
            <span style={{ color: K.t2, fontSize: 11 }}>scales</span>
            {DRAW_POOLS.map(([k, l]) => <button key={k} onClick={() => setDrawPool(k)} style={chip(drawPool === k)}>{l}</button>)}
          </span>}
          {sidebarCount >= 2 && !JOURNEYS[J]?.persian && !JOURNEYS[J]?.wait && <span title="Auto and the journeys play from what the Studio's scale list shows. Clear the list's filter (or search, NOTES, sus, favs) to play from every scale." style={{ color: K.t2, fontSize: 11 }}>playing from the Studio list: {sidebarLabel} ({sidebarCount})</span>}
          <span style={{ flex: 1 }} />
          <button onClick={() => { setSymWander(false); setSymphonic(v => !v); if (!symphonic) getOrchestra(getCtx()); }} style={chip(symphonic && !symWander)}>orchestra</button>
          <button onClick={() => setSymWander(v => !v)} title="Orchestra, wander: it comes and goes on its own, in for 1½ to 4 minutes, out for 1 to 3" style={chip(symWander)}>orchestra ~{symWander ? (symphonic ? " in" : " out") : ""}</button>
          <button onClick={() => { const v = beatStyle === "off" ? (J === "endless" ? "brushes" : JOURNEYS[J].epic ? "drive" : "downtempo") : "off"; setBeatStyle(v); if (v !== "off") getKit(getCtx()); }} style={chip(beatStyle !== "off")}>drums</button>
          <button onClick={() => { wake(); setDroneOn(v => !v); }} style={chip(droneOn)}>drone</button>
          <button onClick={() => { setFeltRandom(false); setFeltAmt(v => v > 0 ? 0 : 1); }} title="Felt brightness: judge the journey's moves by the notes you've just heard, held notes weighing most (off = by the root only, as always). The Studio has a slider for how much." style={chip(feltAmt > 0 && !feltRandom)}>felt{feltAmt > 0 && feltAmt < 1 && !feltRandom ? ` ${Math.round(feltAmt * 100)}%` : ""}</button>
          <button onClick={() => { setMoodWander(false); setMood(m => m < -0.3 ? 0 : -0.7); }} title="Mood: chill (slower, longer notes, deeper reverb, calmer drums, soft sounds, consonant scales). The Studio has a slider from chill to epic." style={chip(mood < -0.3 && !moodWander)}>chill</button>
          <button onClick={() => { setMoodWander(false); setMood(m => m > 0.3 ? 0 : 0.7); }} title="Mood: epic (faster, punchier, drier, busier drums and orchestra, bold sounds, more tension)" style={chip(mood > 0.3 && !moodWander)}>epic</button>
          <button onClick={() => setMoodWander(v => !v)} title="Mood, wander: Chloe drifts slowly between chill and epic" style={chip(moodWander)}>mood ~{moodWander ? ` ${mood < 0 ? "chill" : "epic"} ${Math.round(Math.abs(mood) * 100)}%` : ""}</button>
          <button onClick={() => setFeltRandom(v => !v)} title="Felt brightness, wander: Chloe drifts how much felt counts, slowly and smoothly over a few minutes, now and then all the way to root or felt" style={chip(feltRandom)}>felt ~{feltRandom ? ` ${Math.round(feltAmt * 100)}%` : ""}</button>
        </div>

        {/* Drum feel, while drums are on */}
        {beatStyle !== "off" && (
          <div style={{ width: "100%", maxWidth: 720, display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", marginTop: 10 }}>
            <button onClick={() => setBeatWander(w => !w)} title="Wander: the drums roam across every style as the music goes, from brushes to breakbeats (the world, if one is on, keeps its lead)" style={{ ...chip(beatWander), fontSize: 10, padding: "4px 11px" }}>wander</button>
            {[["brushes", "brushes"], ["downtempo", "downtempo"], ["hand", "hand drums"], ["tabla", "tabla"], ["shaman", "shaman"], ["desert", "desert"], ["makam", "makam (darbuka)"], ["gamelan", "gamelan"], ["jungle", "jungle"], ["temple", "temple"], ["samba", "samba"], ["jig", "jig"], ["circle", "fire circle"], ["newwave", "new wave"], ["synthwave", "synthwave"], ["break", "breakbeat"], ["drive", "drive"]].map(([v, l]) => (
              <button key={v} onClick={() => { setBeatStyle(v); setBeatWander(false); }} style={{ ...chip(beatStyle === v && !beatWander), fontSize: 10, padding: "4px 11px", ...(beatWander && beatStyle === v ? { borderStyle: "dashed" } : {}) }}>{l}</button>
            ))}
          </div>
        )}

        {/* Sleep timer */}
        <div style={{ width: "100%", maxWidth: 720, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 14 }}>
          <span title={`Stop after this long, fading out gently over the last ${SLEEP_FADE} seconds. Counts from when you press play.`} style={{ color: K.t2, fontSize: 11, marginRight: 4, cursor: "help" }}>sleep timer</span>
          {[0, ...SLEEP_MINS].map(m => (
            <button key={m} onClick={() => setSleepMins(m)} style={{ ...chip(sleepMins === m), fontSize: 10, padding: "4px 11px" }}>{m ? `${m} min` : "off"}</button>
          ))}
          {sleepLeft !== null && <span style={{ color: JOURNEY_COLOR, fontSize: 11, marginLeft: 4, fontVariantNumeric: "tabular-nums" }}>{sleepLeft <= SLEEP_FADE * 1000 ? "fading out…" : `stops in ${mmss(sleepLeft)}`}</span>}
        </div>

        {/* Play */}
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, marginTop: 30 }}>
          <button onClick={() => playingNow ? stopAuto() : play()} style={{
            width: 84, height: 84, borderRadius: "50%", border: `2px solid ${JOURNEY_COLOR}`,
            background: playingNow ? JOURNEY_COLOR : "none", color: playingNow ? "#000" : JOURNEY_COLOR,
            fontSize: 28, cursor: "pointer", fontFamily: "inherit", lineHeight: 1,
          }}>{playingNow ? "■" : "▶"}</button>
          {playingNow && (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
              <button onClick={likeNow} title={JOURNEYS[journey]?.survey ? "Love this: marks the moment in patterns (the csv's loved column). Map keeps its picks unbiased, so it doesn't steer; your normal listening learns from it later." : "More of this: Chloe leans toward what's playing now (the scale's brightness, tempo, drums, drone and sound)"} style={{
                ...chip(Date.now() - likeFlash < 2500), borderRadius: 20, fontSize: 15, padding: "6px 18px",
                borderColor: "#e05a6a", color: Date.now() - likeFlash < 2500 ? "#000" : "#ff8a96",
                background: Date.now() - likeFlash < 2500 ? "#ff8a96" : "none", transition: "all .3s",
              }}>{JOURNEYS[journey]?.survey ? "♥ love this" : "♥ more of this"}</button>
              <span style={{ fontSize: 10, color: K.t2, minHeight: 13 }}>{Date.now() - likeFlash < 2500 ? (JOURNEYS[journey]?.survey ? "noted for patterns" : "got it, heading that way") : ""}</span>
            </div>
          )}
          <button onClick={toggleRec} title="Record the journey. If it's still recording when the journey ends, Chloe fades out and saves the WAV for you." style={{ ...chip(!!recording), borderColor: recording ? "#c0392b" : K.br, color: recording ? "#e74c3c" : K.t2 }}>
            {recording ? `⏹ recording ${Math.floor(recSecs / 60)}:${String(recSecs % 60).padStart(2, "0")}` : "⏺ record this journey"}
          </button>
          <button onClick={() => {
            // Set the journey outright: the page shows Dawn while nothing is chosen yet
            const u = new URL(buildURL());
            u.searchParams.set("view", "listen");
            u.searchParams.set("jo", J);
            if (journeyMins !== 15) u.searchParams.set("jm", journeyMins); else u.searchParams.delete("jm");
            if (J === "wind" && (!wind.chimes || wind.chimeOnly)) u.searchParams.set("wc", wind.chimes ? "only" : "off"); else u.searchParams.delete("wc");
            if (J === "sky") { u.searchParams.set("sk", sky.mode); if (sky.from) u.searchParams.set("sf", sky.from); else u.searchParams.delete("sf"); if (birds.on) u.searchParams.set("bd", "1"); else u.searchParams.delete("bd"); if (sky.only) u.searchParams.set("so", "1"); else u.searchParams.delete("so"); if (sky.moreSats) u.searchParams.set("ms", "1"); else u.searchParams.delete("ms"); if (quakes.on) u.searchParams.set("qk", "1"); else u.searchParams.delete("qk"); if (ground.on) u.searchParams.set("gr", "1"); else u.searchParams.delete("gr"); } else { u.searchParams.delete("sk"); u.searchParams.delete("sf"); u.searchParams.delete("bd"); u.searchParams.delete("so"); }
            if (J === "draw") { u.searchParams.set("jl", encodeLine(drawnLine)); if (drawPool !== "all") u.searchParams.set("dp", drawPool); else u.searchParams.delete("dp"); }
            const done = msg => { setLinkCopied(msg); setTimeout(() => setLinkCopied(""), 2000); };
            (navigator.clipboard ? navigator.clipboard.writeText(u.toString()) : Promise.reject()).then(() => done("copied"), () => done("couldn't copy"));
          }} title="Copy a link to this journey with your current sound" style={chip(false)}>{linkCopied || "copy link"}</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ background: K.bg, color: K.t1, height: "100vh", fontFamily: "'JetBrains Mono', 'Cascadia Code', 'Fira Code', 'Consolas', 'Courier New', monospace", display: "flex", flexDirection: "column", fontSize: 12, overflow: "hidden" }}>
      {showHelp && <HelpModal onClose={() => setShowHelp(false)} K={K} />}
      {/* Patterns panel */}
      {showPat && (() => {
        const chip = (on) => ({ background: on ? ARC_COLOR + "22" : "none", border: `1px solid ${on ? ARC_COLOR : K.demoBr}`,
          color: on ? ARC_COLOR : K.demoT2, fontSize: 9, padding: "2px 7px", cursor: "pointer", borderRadius: 3, fontFamily: "inherit" });
        const lbl = { color: K.lbl, fontSize: 9, letterSpacing: 2 };
        const logging = !!(eegData?.connected && autoOn);
        const stat = ([s1, s2, c] = [0, 0, 0], n0) => { const n = c ?? n0; if (!n) return { m: 0, se: Infinity, none: true }; const m = s1 / n, v = Math.max(0, s2 / n - m * m); return { m, se: n > 1 ? Math.sqrt(v / (n - 1)) : Infinity }; };
        const P0 = patClean ? patternsClean : patterns;
        const rows = Object.entries(P0[patGroup] || {}).map(([k, a]) => {
          const r = { k, label: a.label, n: a.n };
          for (const m of PAT_METRICS) r[m] = stat(a[m], a.n);
          return r;
        }).filter(r => patAll || r.n >= 3).sort((x, y) => x.busy.m - y.busy.m);
        const sure = x => Number.isFinite(x.se) && Math.abs(x.m) > 2 * x.se;
        // calmIsLow: true = green when lower, false = green when higher, null = no good direction (delta)
        const bar = (x, calmIsLow) => {
          if (x.none) return <span style={{ width: 112, color: K.demoT2 }}>·</span>;
          const w = Math.min(1, Math.abs(x.m)) * 32, calmer = calmIsLow ? x.m < 0 : x.m > 0;
          return (
            <span style={{ display: "inline-flex", alignItems: "center", width: 112 }}>
              <span style={{ position: "relative", width: 64, height: 7, background: K.bg3, borderRadius: 2, flexShrink: 0 }}>
                <span style={{ position: "absolute", left: 32, top: -1, width: 1, height: 9, background: K.demoBr }} />
                <span style={{ position: "absolute", top: 0, height: 7, borderRadius: 2, left: x.m < 0 ? 32 - w : 32, width: w, background: calmIsLow === null ? "#7a9cc6" : calmer ? ARC_COLOR : "#e8a040", opacity: sure(x) ? 1 : 0.45 }} />
              </span>
              <span style={{ marginLeft: 6, color: sure(x) ? K.txt : K.demoT2 }}>{x.m >= 0 ? "+" : "−"}{Math.abs(x.m).toFixed(2)}</span>
            </span>
          );
        };
        return (
          <div onClick={() => setShowPat(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: K.bg2, border: `1px solid ${K.demoBr}`, borderRadius: 6, width: "min(1000px, 100%)", maxHeight: "85vh", overflowY: "auto", padding: "14px 18px", display: "flex", flexDirection: "column", gap: 8, fontSize: 9 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span style={lbl}>PATTERNS</span>
              <span style={{ color: logging ? ARC_COLOR : K.demoT2 }}>
                {logging ? `logging · ${patLive} this visit · ${patterns.total || 0} in all` : `${patterns.total || 0} logged · logs while the headband is on and Auto is playing`}
              </span>
              <button onClick={() => setShowPat(false)} style={{ ...chip(false), marginLeft: "auto" }} title="Close">✕</button>
            </div>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {PAT_GROUPS.map(([g, l]) => <button key={g} style={chip(patGroup === g)} onClick={() => setPatGroup(g)}>{l}</button>)}
              <button style={{ ...chip(patClean), marginLeft: "auto" }} onClick={() => setPatClean(v => !v)} title="Leave out suspect samples: 2-second readings whose power jumped with the shape of a blink (delta leading) or movement (every band at once). Surges one band leads, like alpha settling or the brain-stem smile, are never flagged. Compare both views: where they differ, look closer">{patClean ? `without suspect (${P0.total || 0})` : "with suspect"}</button>
              <button style={chip(patAll)} onClick={() => setPatAll(v => !v)} title="Also show those heard fewer than 3 times">all</button>
            </div>
            <div style={{ overflowX: "auto" }}><div style={{ minWidth: 800, display: "flex", flexDirection: "column", gap: 8 }}>
            <div title="Each value: how far your brain sat from the 2 minutes before, while this played, averaged over every time it played, in standard deviations (σ) of your own baseline. Busy: beta against alpha + theta, leaving out gamma, which on a Muse is mostly muscle (green = calmer). Alpha and theta: their share (green = more). Approach: frontal alpha asymmetry (green = left side more active, a sign of liking). Gamma: green = more (face muscle or the brain-stem smile). Delta: blinks, eyes, drowsiness (blue, no good direction); beta is in the CSV. Segments with a bad electrode are left out. Solid bars: more than twice their standard error, so likely real; faint: not yet. Sorted calmest first." style={{ display: "flex", gap: 8, color: K.lbl, letterSpacing: 1, cursor: "help" }}>
              <span style={{ flex: 1, minWidth: 90 }}>{PAT_GROUPS.find(([g]) => g === patGroup)[1].toUpperCase()}</span>
              <span style={{ width: 24, textAlign: "right" }} title="Times heard">n</span>
              <span style={{ width: 112 }}>BUSY σ</span><span style={{ width: 112 }}>ALPHA σ</span><span style={{ width: 112 }}>THETA σ</span>
              <span style={{ width: 112 }} title="Frontal alpha asymmetry: green = the left side more active than usual, the classic EEG sign of approach or liking. Rough on Base's averaged montage, cleaner on frontal">APPROACH σ</span>
              <span style={{ width: 112 }} title="Gamma share (green = more). At the forehead it's partly face muscle (smile, jaw, brow) and partly the brain-stem smile you can raise at will, so either way: something in you lit up">GAMMA σ</span>
              <span style={{ width: 112 }} title="Delta share (blue: no good direction). Mostly blinks, eye movement and drowsiness while awake. A rise here can also squeeze alpha and theta down, so check it before trusting an alpha dip">DELTA σ</span>
            </div>
            <div style={{ maxHeight: "50vh", overflowY: "auto", display: "flex", flexDirection: "column", gap: 3 }}>
              {rows.length ? rows.map(r => (
                <div key={r.k} style={{ display: "flex", gap: 8, alignItems: "center", color: K.demoT2 }}>
                  <span style={{ flex: 1, minWidth: 90, color: K.txt, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.label}</span>
                  <span style={{ width: 24, textAlign: "right" }}>{r.n}</span>
                  {bar(r.busy, true)}{bar(r.alpha, false)}{bar(r.theta, false)}{bar(r.asym, false)}{bar(r.gamma, false)}{bar(r.delta, null)}
                </div>
              )) : <span style={{ color: K.demoT2 }}>Nothing heard 3 times yet{patAll ? "" : " (all shows everything so far)"}. Put the headband on and let Auto play; every scale change adds a row.</span>}
            </div>
            </div></div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", color: K.demoT2 }}>
              <span style={{ flex: 1 }}>Eyes closing, drifting off and moving all shift the brain more than any scale; the more times each is heard, the more the averages say.</span>
              <span title={dataKept ? "This browser has agreed to keep Chloe's data. Clearing site data by hand still erases it, so download the csv now and then." : "This browser may clear Chloe's data on its own (Safari after a week away). Download the csv now and then; import puts it back."} style={{ color: dataKept ? "#5fbf7f" : K.demoT2, cursor: "help" }}>{dataKept ? "kept by browser" : "browser may clear"}</span>
              <button onClick={() => { keepData(); downloadPatterns(); }} style={chip(false)} title="Every segment logged, as CSV: your backup">csv</button>
              <button onClick={downloadEntries} style={chip(false)} title="Every drum entrance with the headband on: your brain in the 10 s before, during the fade, and in the 12 s after the drums reached full volume, with how long the fade was and how long it had been quiet">drum entries ({drumEntries})</button>
              <button onClick={() => patFileRef.current?.click()} style={chip(false)} title="Load a downloaded csv back in. Merges: segments already here are skipped, so it's safe to import the same file twice">import</button>
              <input ref={patFileRef} type="file" accept=".csv,text/csv" onChange={importPatterns} style={{ display: "none" }} />
              <button onClick={resetPatterns} style={chip(false)}>reset</button>
            </div>
          </div>
          </div>
        );
      })()}

      {showWelcome && <WelcomeModal onClose={() => { setShowWelcome(false); localStorage.setItem("chloe-welcomed", "1"); }} K={K} />}
      <style>{`
        * { box-sizing: border-box; }
        ::-webkit-scrollbar { width: 3px; }
        ::-webkit-scrollbar-track { background: ${K.bg}; }
        ::-webkit-scrollbar-thumb { background: ${K.br}; border-radius: 2px; }
        button:hover:not(:disabled) { filter: brightness(1.18); }
        input[type=range] { -webkit-appearance: none; appearance: none; height: 3px; border-radius: 2px; outline: none; }
        input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; border-radius: 50%; background: ${K.a}; cursor: pointer; }
      `}</style>

      {/* ── HEADER ── */}
      <div style={{ background: K.bg2, borderBottom: `1px solid ${K.br}`, padding: "10px 18px", display: "flex", alignItems: "center", gap: 14, flexShrink: 0 }}>
        <div style={{ userSelect: "none" }}>
          <div style={{ fontFamily: "'Trebuchet MS', 'Gill Sans', 'Century Gothic', sans-serif", fontSize: 20, fontWeight: 800, letterSpacing: 4, color: K.title, lineHeight: 1 }}>CHLOE</div>
          <div style={{ fontSize: 8, color: K.t2, letterSpacing: 5 }}>SCALE EXPLORER</div>
        </div>

        <div style={{ width: 1, height: 32, background: K.br, flexShrink: 0 }} />

        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {PRESETS.map(p => (
            <button key={p.l} onClick={() => setFilter(f => f === p.f ? "" : p.f)} style={{
              background: filter === p.f ? K.a : K.bg3,
              color: filter === p.f ? "#000" : K.txt,
              border: `1px solid ${filter === p.f ? K.a : K.br}`,
              borderRadius: 3, padding: "4px 9px",
              fontSize: 9, cursor: "pointer", fontFamily: "inherit", letterSpacing: 1,
            }}>{p.l}</button>
          ))}
        </div>

        <button onClick={() => setFavsOnly(p => !p)} style={{
          background: favsOnly ? K.a : K.bg3,
          color: favsOnly ? "#000" : favs.size > 0 ? K.a : K.txt,
          border: `1px solid ${favsOnly ? K.a : favs.size > 0 ? K.a + "88" : K.br}`,
          borderRadius: 3, padding: "4px 9px", fontSize: 10,
          cursor: "pointer", fontFamily: "inherit", letterSpacing: 1, flexShrink: 0,
        }}>
          {favsOnly ? "★ favs" : "☆ favs"}{favs.size > 0 ? " (" + favs.size + ")" : ""}
        </button>

        <div style={{ flex: 1 }} />

        <div style={{ position: "relative" }}>
          <input
            value={filter} onChange={e => setFilter(e.target.value)}
            placeholder="filter: hep-6, tet-5.0, Dorian, 2-2-1, pen…"
            style={{ background: K.bg3, border: `1px solid ${K.br}`, color: K.t1, padding: "6px 28px 6px 10px", borderRadius: 4, fontFamily: "inherit", fontSize: 11, width: 280, outline: "none" }}
          />
          {filter && (
            <button onClick={() => setFilter("")} style={{ position: "absolute", right: 7, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: K.t2, cursor: "pointer", fontSize: 15, padding: 0, lineHeight: 1 }}>×</button>
          )}
        </div>

        {(autoOn || demoOn) && <button onClick={likeNow} title={JOURNEYS[journey]?.survey ? "Love this: marks the moment in patterns (the csv's loved column). Map keeps its picks unbiased, so it doesn't steer." : "More of this: Auto leans toward what's playing now (the scale's brightness, tempo, drums, drone and sound). Each like's pull halves every 15 minutes."} style={{
          background: Date.now() - likeFlash < 2500 ? "#ff8a96" : K.bg3, color: Date.now() - likeFlash < 2500 ? "#000" : "#ff8a96",
          border: "1px solid #e05a6a", borderRadius: 3, padding: "5px 12px",
          fontSize: 9, cursor: "pointer", fontFamily: "inherit", letterSpacing: 1, transition: "all .3s", flexShrink: 0,
        }}>{JOURNEYS[journey]?.survey ? "♥ love this" : "♥ more of this"}</button>}
        <button onClick={toggleRec} title="Record exactly what you hear to a 24-bit stereo WAV. Click again to stop and download." style={{
          background: recording ? "#c0392b" : K.bg3,
          color: recording ? "#fff" : K.txt,
          border: `1px solid ${recording ? "#c0392b" : K.br}`,
          borderRadius: 3, padding: "5px 12px",
          fontSize: 9, cursor: "pointer", fontFamily: "inherit", letterSpacing: 1,
          transition: "all .2s", flexShrink: 0, fontVariantNumeric: "tabular-nums",
        }}>{recording ? `⏹ ${Math.floor(recSecs / 60)}:${String(recSecs % 60).padStart(2, "0")}` : "⏺ rec"}</button>
        <button onClick={() => setShowPat(true)} title="Patterns: how your brain moves with each scale, world, tempo and sound, built up over every session with the headband on" style={{
          background: K.bg3, color: K.txt, border: `1px solid ${K.br}`, borderRadius: 3,
          padding: "4px 10px", fontSize: 9, letterSpacing: 1, cursor: "pointer", fontFamily: "inherit", flexShrink: 0,
        }}>◇ patterns</button>
        <button onClick={() => goView("listen")} title="Listen: pick a journey and press play" style={{
          background: K.bg3, color: K.txt, border: `1px solid ${K.br}`, borderRadius: 3,
          padding: "4px 10px", fontSize: 9, letterSpacing: 2, cursor: "pointer", fontFamily: "inherit",
        }}>LISTEN</button>
        <button onClick={copyURL} style={{
          background: urlCopied ? K.a : K.bg3,
          color: urlCopied ? "#000" : K.txt,
          border: `1px solid ${urlCopied ? K.a : K.br}`,
          borderRadius: 3, padding: "5px 12px",
          fontSize: 9, cursor: "pointer", fontFamily: "inherit", letterSpacing: 1,
          transition: "all .2s", flexShrink: 0,
        }}>{urlCopied ? "✓ copied!" : "⬡ share"}</button>
        <button onClick={() => setShowHelp(true)} style={{
          background: K.bg3, color: K.txt,
          border: `1px solid ${K.br}`,
          borderRadius: "50%", width: 26, height: 26,
          fontSize: 12, cursor: "pointer", fontFamily: "inherit",
          flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
        }}>?</button>
        <button onClick={() => {
          const next = theme === "dark" ? "light" : "dark";
          setTheme(next);
          localStorage.setItem("chloe-theme", next);
        }} style={{
          background: K.bg3, color: K.t1,
          border: `1px solid ${K.br}`,
          borderRadius: "50%", width: 26, height: 26,
          fontSize: 13, cursor: "pointer", fontFamily: "inherit",
          flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
        }}>{theme === "dark" ? "☀" : "☾"}</button>
        <div style={{ color: K.t2, fontSize: 9, letterSpacing: 1, flexShrink: 0, opacity: 0.8 }}>{filtered.length} fam.{sidebarCount >= 2 ? " · auto plays these" : ""}</div>
      </div>


      {/* ── CONTROLS BAR ── */}
      <div style={{ background: K.bg2, borderBottom: `1px solid ${K.br}`, padding: "8px 18px", display: "flex", alignItems: "center", gap: 16, flexShrink: 0, flexWrap: "wrap" }}>

        {/* Instruments */}
        <div style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
          {INSTRUMENTS.map(inst => (
            <button key={inst} onClick={() => setInstrument(p => p === inst ? null : inst)}
              title={leadNow === inst && instrument !== inst ? "Playing now: the journey or world chose this sound (your own choice stays highlighted solid)" : undefined} style={{
              background: instrument === inst ? K.a : K.bg3,
              color: instrument === inst ? "#000" : leadNow === inst ? K.a : K.txt,
              border: instrument === inst ? `1px solid ${K.a}` : leadNow === inst ? `1px dashed ${K.a}` : `1px solid ${K.br}`,
              borderRadius: 3, padding: "4px 9px",
              fontSize: 9, cursor: "pointer", fontFamily: "inherit",
            }}>{inst}</button>
          ))}
        </div>

        <div style={{ width: 1, height: 22, background: K.t2, opacity: 0.3, flexShrink: 0 }} />

        {/* Waveforms */}
        <div style={{ display: "flex", gap: 3, opacity: instrument ? 0.35 : 1, transition: "opacity .2s" }}>
          {TIMBRES.map(t => (
            <button key={t} onClick={() => { setTimbre(t); setInstrument(null); }} style={{
              background: !instrument && timbre === t ? K.a : K.bg3,
              color: !instrument && timbre === t ? "#000" : K.txt,
              border: `1px solid ${!instrument && timbre === t ? K.a : K.br}`,
              borderRadius: 3, padding: "4px 9px",
              fontSize: 9, cursor: "pointer", fontFamily: "inherit",
            }}>{t}</button>
          ))}
        </div>

        <div style={{ width: 1, height: 22, background: K.t2, opacity: 0.3, flexShrink: 0 }} />

        {/* VOL / REV / A= / BPM — flex: 1 so they fill remaining width */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1 }}>

          {/* VOL */}
          <div style={{ display: "flex", alignItems: "center", gap: 4, flex: 1 }}>
            <span title="Note volume. Drone volume is independent." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help", flexShrink: 0 }}>VOL</span>
            <input type="range" min={0} max={1} step={0.01} value={noteVol}
              onChange={e => setNoteVol(+e.target.value)}
              style={{ flex: 1, minWidth: 40, accentColor: K.a, background: K.br, cursor: "pointer" }}
            />
            <span style={{ color: K.a, fontSize: 9, fontWeight: 600, minWidth: 22 }}>{Math.round(noteVol * 100)}</span>
          </div>

          {/* REV */}
          <div style={{ display: "flex", alignItems: "center", gap: 4, flex: 1 }}>
            <span title="Reverb wet level. Convolution reverb shared by drone and all notes." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help", flexShrink: 0 }}>REV</span>
            <input type="range" min={0} max={1} step={0.01} value={reverbAmt}
              onChange={e => setReverbAmt(+e.target.value)}
              style={{ flex: 1, minWidth: 40, accentColor: K.a, background: K.br, cursor: "pointer" }}
            />
            <span style={{ color: K.a, fontSize: 9, fontWeight: 600, minWidth: 22 }}>{Math.round(reverbAmt * 100)}</span>
          </div>

          {/* DEL */}
          <div style={{ display: "flex", alignItems: "center", gap: 4, flex: 1 }}>
            <span title="Delay wet level." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help", flexShrink: 0 }}>DEL</span>
            <input type="range" min={0} max={1} step={0.01} value={delayAmt}
              onChange={e => setDelayAmt(+e.target.value)}
              style={{ flex: 1, minWidth: 40, accentColor: K.a, background: K.br, cursor: "pointer" }}
            />
            <span style={{ color: K.a, fontSize: 9, fontWeight: 600, minWidth: 22 }}>{Math.round(delayAmt * 100)}</span>
          </div>

          {/* SUS */}
          <div style={{ display: "flex", alignItems: "center", gap: 4, flex: 1 }}>
            <span title="Note sustain — multiplier on note duration. Below 1.0 = staccato, above 1.0 = legato/overlapping." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help", flexShrink: 0 }}>SUS</span>
            <input type="range" min={0.1} max={3} step={0.05} value={sustainMult}
              onChange={e => setSustainMult(+e.target.value)}
              style={{ flex: 1, minWidth: 40, accentColor: K.a, background: K.br, cursor: "pointer" }}
            />
            <span style={{ color: K.a, fontSize: 9, fontWeight: 600, minWidth: 22 }}>{sustainMult.toFixed(1)}</span>
          </div>

          {/* DEL TIME */}
          <div style={{ display: "flex", alignItems: "center", gap: 4, flex: 1 }}>
            <span title="Delay time in seconds." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help", flexShrink: 0 }}>D.T</span>
            <input type="range" min={0.05} max={1.5} step={0.01} value={delayTime}
              onChange={e => setDelayTime(+e.target.value)}
              style={{ flex: 1, minWidth: 40, accentColor: K.a, background: K.br, cursor: "pointer" }}
            />
            <span style={{ color: K.a, fontSize: 9, fontWeight: 600, minWidth: 28 }}>{delayTime.toFixed(2)}s</span>
          </div>

          <div style={{ width: 1, height: 22, background: K.t2, opacity: 0.3, flexShrink: 0 }} />

          {/* TUNE */}
          <div style={{ display: "flex", alignItems: "center", gap: 4, flex: 1 }}>
            <span title="Concert pitch reference. 440 Hz standard, 432 Hz alternative." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help", flexShrink: 0 }}>A =</span>
            <input type="range" min={432} max={440} step={1} value={aRefRaw}
              onChange={e => setARef(+e.target.value)}
              style={{ flex: 1, minWidth: 40, accentColor: K.a, background: K.br, cursor: "pointer" }}
            />
            <span style={{ color: K.a, fontSize: 9, fontWeight: 600, minWidth: 24 }}>{aRefRaw}</span>
          </div>

          {/* BPM */}
          <div style={{ display: "flex", alignItems: "center", gap: 4, flex: 1 }}>
            <span title="Tempo for arpeggio and melody modes (40-480 BPM). Above 240 is for fast runs — try it with GROUPS." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help", flexShrink: 0 }}>BPM</span>
            <input type="range" min={monasticMode ? 1 : 40} max={480} value={bpm}
              onChange={e => setBpm(+e.target.value)}
              style={{ flex: 1, minWidth: 40, accentColor: K.a, background: K.br, cursor: "pointer" }}
            />
            <span style={{ color: K.a, fontSize: 9, fontWeight: 600, minWidth: 28 }}>{bpm}</span>
            <button onClick={() => setShowAutoLocks(true)}
              title="Configure which settings Auto and Demo modes can change"
              style={{ background: "none", border: `1px solid ${K.a}`, color: K.a, borderRadius: 3, padding: "2px 7px", fontSize: 11, cursor: "pointer", fontFamily: "inherit", flexShrink: 0, letterSpacing: 1 }}>⚙ auto</button>
            {eegData?.heart_rate > 0 && (
              <button
                onClick={() => setBpm(Math.max(40, Math.min(240, Math.round(eegData.heart_rate))))}
                title={`Set BPM to heart rate (${Math.round(eegData.heart_rate)} bpm)`}
                style={{ background: claudeBpmOverride === "heart_rate" ? K.a : "none", border: `1px solid ${claudeBpmOverride === "heart_rate" ? K.a : K.br}`, color: claudeBpmOverride === "heart_rate" ? "#000" : "#e84060", borderRadius: 3, padding: "1px 5px", fontSize: 9, cursor: "pointer", fontFamily: "inherit", flexShrink: 0, whiteSpace: "nowrap" }}
              >♥ {Math.round(eegData.heart_rate)}</button>
            )}
          </div>

        </div>

      </div>

      {(demoOn || autoOn) && (
        <div style={{ background: K.demoB, borderBottom: `1px solid ${K.demoBr}`, flexShrink: 0 }}>
          <div style={{ padding: "6px 18px", display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ color: K.a, fontSize: 9, letterSpacing: 2, flexShrink: 0 }}>{autoOn ? "⟲ AUTO" : "★ DEMO"}</span>
            <span style={{ fontSize: 10, flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: K.demoT }}>
              {sel ? [
                selName,
                (keyCents ? S24.noteName(rootIdx + keyCents / 100, 0, keySys) : CHROMATIC[rootIdx]) + (spiralPos ? ` (fifth ${spiralPos} of 360)` : ""),
                `${bpm}bpm`,
                rhythm,
                chordVoice !== "off" ? chordVoice : null,
                `b${normalizedBrightness(sel.pattern).toFixed(2)}`,
              ].filter(Boolean).join(" · ") : "Starting…"}
            </span>
            {demoLog.length > 0 && (
              <button onClick={() => {
                const text = demoLog.slice().reverse().map(e =>
                  `${e.scaleName} · ${CHROMATIC[e.rootNote]} · ${e.rhythm} · ${e.bpm}bpm · ${e.arpDir}${e.chordVoice !== "off" ? " · " + e.chordVoice : ""}${e.commentary ? "\n  " + e.commentary : ""}${e.request ? "\n  ✦ " + e.request : ""}`
                ).join("\n\n");
                navigator.clipboard?.writeText(text).catch(() => {});
                setLogCopied(true);
                setTimeout(() => setLogCopied(false), 2000);
              }} style={{
                background: "none", border: `1px solid ${K.demoBr}`, color: logCopied ? K.a : K.demoT2,
                fontSize: 9, padding: "2px 7px", cursor: "pointer", borderRadius: 3, flexShrink: 0,
                transition: "color .2s",
              }}>{logCopied ? "✓ copied" : "⎘ copy"}</button>
            )}
            {demoOn && (
              <button onClick={() => setChatOpen(p => !p)} style={{
                background: chatOpen ? K.a : "none", border: `1px solid ${chatOpen ? K.a : K.demoBr}`,
                color: chatOpen ? "#000" : K.demoT2,
                fontSize: 9, padding: "2px 7px", cursor: "pointer", borderRadius: 3, flexShrink: 0,
              }}>💬 chat</button>
            )}
            {/* EEG indicator — shows when proxy is streaming */}
            {(() => {
              const eeg = eegData;
              const streaming = eeg && eeg.connected && eeg.bands && eeg.derived;
              const dominant = streaming ? eeg.derived.dominant_active_band : null;
              const bandColors = { theta:"#6060e8", alpha:"#3ee8d0", beta:"#f0a030", gamma:"#e84060" };
              const color = dominant ? (bandColors[dominant] || K.demoT2) : K.textDim;
              return (
                <div title={streaming
                  ? `EEG: ${dominant} dominant (excl. delta) · α/θ ${eeg.derived.alpha_theta_ratio} · relaxation ${Math.round(eeg.derived.relaxation_index*100)}%`
                  : "EEG proxy not connected (run eeg_proxy.py)"}
                  style={{ display:"flex", alignItems:"center", gap:4, flexShrink:0 }}>
                  <div style={{
                    width:6, height:6, borderRadius:"50%",
                    background: streaming ? color : K.textDim,
                    boxShadow: streaming ? `0 0 6px ${color}` : "none",
                    transition:"all 0.6s",
                  }}/>
                  {streaming && (
                    <span style={{ fontFamily:"inherit", fontSize:9, color, letterSpacing:1 }}>
                      {dominant} {Math.round((eeg.bands[dominant].left_pct + eeg.bands[dominant].right_pct)/2)}%
                    </span>
                  )}
                </div>
              );
            })()}
            <button onClick={() => setShowDemoLog(p => !p)} style={{
              background: "none", border: `1px solid ${K.demoBr}`, color: K.demoT2,
              fontSize: 9, padding: "2px 7px", cursor: "pointer", borderRadius: 3, flexShrink: 0,
            }}>{showDemoLog ? "▴ log" : `▾ log${demoLog.length ? ` (${demoLog.length})` : ""}`}</button>
          </div>

          {/* Brightness row */}
          {(() => {
            const eegStreaming = !!(eegData?.connected && eegData?.bands && eegData?.derived);
            const curNorm = sel ? normalizedBrightness(sel.pattern) : null;
            const displayTarget = overrideTarget !== null ? overrideTarget : claudeOverride !== null ? claudeOverride : eegTarget;
            const isOverride = overrideTarget !== null;
            const arcLead = arc?.mode === "lead" && arc.from !== null;
            const jOn = journeyNow !== null;
            const dotColor = jOn ? JOURNEY_COLOR : arcLead ? ARC_COLOR : brightnessLocked ? "#f0a030" : isOverride ? "#6060e8" : claudeOverride !== null ? "#e87020" : eegStreaming ? "#3ee8d0" : K.a;
            const sliderVal = overrideTarget !== null ? Math.round(overrideTarget * 100)
              : claudeOverride !== null ? Math.round(claudeOverride * 100)
              : eegTarget !== null ? Math.round(eegTarget * 100) : 50;
            const btnStyle = { background: "none", border: `1px solid ${K.demoBr}`, color: K.demoT2,
              fontSize: 9, padding: "2px 6px", cursor: "pointer", borderRadius: 3, flexShrink: 0 };
            return (
              <div style={{ borderTop: `1px solid ${K.demoBr}`, padding: "5px 18px", display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, flexShrink: 0 }}>BRIGHT</span>
                {jOn && (
                  <span title={JOURNEYS[journey]?.tip} style={{ color: JOURNEY_COLOR, fontSize: 9, flexShrink: 0, fontVariantNumeric: "tabular-nums", cursor: "help" }}>
                    {journey} {journeyNow.endless ? `· ${mmss(journeyNow.el)}` : journeyNow.ending ? "· ending" : journeyNow.arrived ? (journeyNow.survey ? `· ${mmss(journeyNow.el)}` : "· arrived") : `${Math.round(journeyNow.f * 100)}%`}
                  </span>
                )}
                {/* Bar */}
                <div style={{ position: "relative", flex: 1, height: 18, minWidth: 80 }}>
                  {/* Track */}
                  <div style={{ position: "absolute", top: "50%", left: 0, right: 0, height: 2, background: K.bg3, borderRadius: 1, transform: "translateY(-50%)" }} />
                  {/* Neutral tick: home (the home tradition's home scale; Western = Dorian = 0.5) */}
                  <div title={slowHome ? `home (slow): near ${nearestGreek(slowHomeN)}, ${slowHomeN.toFixed(2)}` : `home: ${TRADITIONS[homeTrad].homeName} (${homeTrad})`} style={{ position: "absolute", top: "50%", left: `${(slowHome ? slowHomeN : homeNorm(homeTrad)) * 100}%`, width: 1, height: 8, background: K.t2 + "55", transform: "translate(-50%, -50%)" }} />
                  {/* Current scale dot */}
                  {curNorm !== null && (
                    <div style={{ position: "absolute", top: "50%", left: `${curNorm * 100}%`, width: 8, height: 8,
                      background: dotColor, borderRadius: "50%", transform: "translate(-50%, -50%)", transition: "left 0.4s ease, background 0.3s" }} />
                  )}
                  {/* Target arrow */}
                  {displayTarget !== null && (
                    <div style={{ position: "absolute", bottom: 0, left: `${displayTarget * 100}%`,
                      color: jOn ? JOURNEY_COLOR : arcLead ? ARC_COLOR : isOverride ? "#6060e8" : "#3ee8d0", fontSize: 6, transform: "translateX(-50%)", lineHeight: 1 }}>▲</div>
                  )}
                </div>
                {/* Value */}
                <span style={{ color: dotColor, fontSize: 9, fontVariantNumeric: "tabular-nums", minWidth: 28, flexShrink: 0 }}>
                  {curNorm !== null ? curNorm.toFixed(2) : "—"}
                </span>
                {/* Override slider */}
                <input type="range" min={0} max={100} step={1} value={sliderVal}
                  onChange={e => {
                    const v = +e.target.value / 100;
                    overrideTargetRef.current = v;
                    setBrightnessLocked(false); brightnessLockedRef.current = false;
                    setOverrideTarget(v);
                  }}
                  title="Manually set brightness target (overrides EEG)"
                  style={{ width: 64, accentColor: "#6060e8", cursor: "pointer", flexShrink: 0 }}
                />
                {/* Lock button */}
                <button onClick={() => {
                  if (brightnessLocked) {
                    overrideTargetRef.current = null; brightnessLockedRef.current = false;
                    setOverrideTarget(null); setBrightnessLocked(false);
                  } else {
                    const v = sel ? normalizedBrightness(sel.pattern) : 0.5;
                    overrideTargetRef.current = v; brightnessLockedRef.current = true;
                    setOverrideTarget(v); setBrightnessLocked(true);
                  }
                }} title={brightnessLocked ? "Unlock — resume EEG/free targeting" : "Lock current brightness zone"}
                  style={{ ...btnStyle, color: brightnessLocked ? "#f0a030" : K.demoT2 }}>
                  {brightnessLocked ? "🔒" : "🔓"}
                </button>
                {/* Clear override */}
                {isOverride && !brightnessLocked && (
                  <button onClick={() => { overrideTargetRef.current = null; setOverrideTarget(null); }}
                    title="Clear manual override — return to EEG/Claude targeting" style={btnStyle}>✕</button>
                )}
                {/* Claude override indicator + clear */}
                {claudeOverride !== null && !isOverride && !brightnessLocked && (
                  <button onClick={() => { claudeOverrideRef.current = null; setClaudeOverride(null); }}
                    title="Claude is holding a brightness goal — click to release and return to EEG"
                    style={{ ...btnStyle, color: "#e87020" }}>★✕</button>
                )}
                {/* Explore nearby */}
                <button onClick={() => {
                  const target = overrideTarget ?? claudeOverride ?? eegTarget ?? (sel ? normalizedBrightness(sel.pattern) : 0.5);
                  const result = randomAtBrightness(target, BRIGHTNESS_CONFIG.randomTolerance, fullCatalogue, sel?.pattern ?? null, BRIGHTNESS_CONFIG);
                  if (result) {
                    const fam = FAMILIES.find(f => f.id === result.familyId);
                    if (fam) pick(fam, result.modeIdx, result.pattern);
                  }
                }} title={`Pick random scale within ±${BRIGHTNESS_CONFIG.randomTolerance} brightness of current target`}
                  style={btnStyle}>⇄ explore</button>
                {/* Session arc */}
                <button onClick={() => setShowArc(p => !p)}
                  title="Session arc — lead your brightness over time, or log a mirror session"
                  style={{ ...btnStyle, color: arc ? ARC_COLOR : K.demoT2, borderColor: arc ? ARC_COLOR : K.demoBr }}>
                  {arc ? `● ${mmss(arcNow)}` : "↗ arc"}
                </button>
                {/* Patterns */}
                <button onClick={() => setShowPat(p => !p)}
                  title="Patterns: how your brain moves with each scale, world, tempo and sound, built up over every session with the headband on"
                  style={{ ...btnStyle, color: showPat ? ARC_COLOR : K.demoT2, borderColor: showPat ? ARC_COLOR : K.demoBr }}>
                  ◇ patterns{patterns.total ? ` (${patterns.total})` : ""}
                </button>
              </div>
            );
          })()}

          {/* Session arc panel */}
          {showArc && (() => {
            const chip = (on) => ({ background: on ? ARC_COLOR + "22" : "none", border: `1px solid ${on ? ARC_COLOR : K.demoBr}`,
              color: on ? ARC_COLOR : K.demoT2, fontSize: 9, padding: "2px 7px", cursor: arc ? "default" : "pointer",
              borderRadius: 3, fontFamily: "inherit" });
            const set = (k, v) => { if (!arc) setArcCfg(p => ({ ...p, [k]: v })); };
            const c = arc || arcCfg;
            const lbl = { color: K.lbl, fontSize: 9, letterSpacing: 2, minWidth: 52 };
            let status = null;
            if (arc) {
              if (arc.mode === "mirror") status = arcNow < arc.mins * 60000
                ? `Mirror · logging · ${mmss(arcNow)} of ${arc.mins}:00`
                : `Mirror · ${arc.mins} min done · still logging until you stop`;
              else if (arc.from === null) status = `Baseline · listening to where you are · ${mmss(ARC_BASELINE_MS - arcNow)} left`;
              else {
                const f = Math.min(1, (arcNow - ARC_BASELINE_MS) / (arc.mins * 60000));
                status = f < 1
                  ? `Lead · ${arc.from.toFixed(2)} → ${arc.to.toFixed(2)} · now ${(arc.from + (arc.to - arc.from) * f).toFixed(2)} · ${mmss(arc.mins * 60000 - (arcNow - ARC_BASELINE_MS))} left`
                  : `Holding at ${arc.to.toFixed(2)} · arc complete · still logging until you stop`;
              }
            }
            return (
              <div style={{ borderTop: `1px solid ${K.demoBr}`, padding: "8px 18px", display: "flex", flexDirection: "column", gap: 6, fontSize: 9 }}>
                <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={lbl}>SESSION</span>
                  <button style={chip(c.mode === "lead")} onClick={() => set("mode", "lead")}
                    title="Chloe leads: 1 min baseline, then the target glides away from where you started">Lead</button>
                  <button style={chip(c.mode === "mirror")} onClick={() => set("mode", "mirror")}
                    title="Chloe follows your brain as usual — logging only, a baseline to compare leads against">Mirror</button>
                  <span style={{ ...lbl, minWidth: 0, marginLeft: 10 }}>MIN</span>
                  {[5, 10, 15, 20, 30].map(m => <button key={m} style={chip(c.mins === m)} onClick={() => set("mins", m)}>{m}</button>)}
                </div>
                {c.mode === "lead" && (
                  <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={lbl}>TOWARD</span>
                    <button style={chip(c.dir === 1)} onClick={() => set("dir", 1)}>brighter</button>
                    <button style={chip(c.dir === -1)} onClick={() => set("dir", -1)}>darker</button>
                    <span style={{ ...lbl, minWidth: 0, marginLeft: 10 }}>BY</span>
                    {[[0.1, "a little"], [0.25, "some"], [0.4, "a lot"]].map(([v, t]) =>
                      <button key={v} style={chip(c.amount === v)} onClick={() => set("amount", v)} title={`±${v} on the 0–1 brightness scale`}>{t}</button>)}
                  </div>
                )}
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  {arc
                    ? <button onClick={stopArc} style={{ ...chip(true), cursor: "pointer" }}>■ stop &amp; save</button>
                    : <button onClick={startArc} style={{ ...chip(true), cursor: "pointer" }}>▶ start</button>}
                  <span style={{ color: arc ? ARC_COLOR : K.demoT2 }}>
                    {status || (eegData?.connected ? "Headband data is coming in." : "No headband data — the log will hold scales only.")}
                  </span>
                </div>
                {sessions.length > 0 && (
                  <div style={{ borderTop: `1px solid ${K.demoBr}`, paddingTop: 6, display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={lbl}>PAST SESSIONS</span>
                    {sessions.slice(0, 8).map(sess => {
                      const sum = sessionSummary(sess);
                      return (
                        <div key={sess.id} style={{ display: "flex", gap: 8, alignItems: "center", color: K.demoT2 }}>
                          <span style={{ minWidth: 92 }}>{new Date(sess.id).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                          <span style={{ minWidth: 150 }}>
                            {sess.mode === "lead" && sess.from !== null ? `lead ${sess.from.toFixed(2)} → ${sess.to.toFixed(2)}` : sess.mode === "lead" ? "lead (baseline only)" : "mirror"}
                          </span>
                          <span style={{ flex: 1 }} title="Your brain-derived brightness: mean of the first 2 min → mean of the last 2 min">
                            {sum ? `brain ${sum.start.toFixed(2)} → ${sum.end.toFixed(2)} · ${sum.mins.toFixed(0)} min` : `${sess.rows.length} rows, no EEG`}
                          </span>
                          <button onClick={() => downloadSession(sess)} style={{ ...chip(false), cursor: "pointer" }} title="Download this session as CSV">csv</button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {showDemoLog && (
            <div style={{ borderTop: `1px solid ${K.demoBr}`, maxHeight: 440, overflowY: "auto" }}>
              {demoLog.map((e, i) => (
                <div key={e.ts} onClick={() => {
                  const fam = FAMILIES.find(f => f.id === e.famId);
                  if (fam && fam.modes[e.modeIdx] !== undefined) pick(fam, e.modeIdx, fam.modes[e.modeIdx]);
                  setRootIdx(e.rootNote);
                  setRhythm(e.rhythm);
                  setArpDir(e.arpDir);
                  setChordVoice(e.chordVoice);
                  setBpm(e.bpm);
                  setArpOn(true);
                }} style={{
                  padding: "5px 18px", cursor: "pointer", display: "flex", gap: 10, alignItems: "baseline",
                  borderBottom: `1px solid ${K.demoEL}`,
                  background: i === 0 ? K.demoE1 : "transparent",
                }}>
                  <span style={{ color: K.a, fontSize: 10, fontWeight: "bold", minWidth: 130 }}>{e.scaleName}</span>
                  <span style={{ color: K.demoT2, fontSize: 9 }}>{CHROMATIC[e.rootNote]}</span>
                  <span style={{ color: K.demoT3, fontSize: 9 }}>{e.bpm}bpm {e.rhythm} {e.arpDir} {e.chordVoice !== "off" ? e.chordVoice : ""}</span>
                  <span style={{ color: K.demoT4, fontSize: 9, fontStyle: "italic", flex: 1 }}>{e.commentary}</span>
                  {e.request && <span style={{ color: K.a, fontSize: 9, fontStyle: "italic", opacity: 0.8 }}>✦ {e.request}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div style={{ display: "flex", flex: 1, overflow: "hidden", minHeight: 0 }}>

        {/* ══════════════════════════════════════
            SCALE LIST (LEFT)
        ══════════════════════════════════════ */}
        <div style={{ width: listW, flexShrink: 0, position: "relative", display: "flex", flexDirection: "column", minHeight: 0 }}>
          <div onMouseDown={onListDragStart} style={{
            position: "absolute", right: 0, top: 0, bottom: 0, width: 5,
            cursor: "col-resize", zIndex: 20, background: "transparent",
            borderRight: `1px solid ${K.br}`, transition: "border-color .15s",
          }}
          onMouseEnter={e => e.currentTarget.style.borderColor = K.a}
          onMouseLeave={e => e.currentTarget.style.borderColor = K.br}
          />
        {/* Search + note count filter */}
        <div style={{ flexShrink: 0, padding: "7px 10px 6px", borderBottom: `1px solid ${K.br}`, background: K.bg2 }}>
          <div style={{ position: "relative", marginBottom: 5 }}>
            <input
              value={listSearch}
              onChange={e => setListSearch(e.target.value)}
              placeholder="search by name…"
              style={{
                width: "100%", boxSizing: "border-box",
                background: K.bg3, border: `1px solid ${listSearch ? K.a : K.br}`,
                color: K.txt, padding: "5px 22px 5px 8px",
                borderRadius: 3, fontFamily: "inherit", fontSize: 10, outline: "none",
              }}
            />
            {listSearch && (
              <button onClick={() => setListSearch("")} style={{
                position: "absolute", right: 5, top: "50%", transform: "translateY(-50%)",
                background: "none", border: "none", color: K.t2, cursor: "pointer", fontSize: 14, padding: 0, lineHeight: 1,
              }}>×</button>
            )}
          </div>
          <div style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
            {/* Notes per scale: number buttons. Click one = only that size; click a second =
                everything between; click the single one again (or all) = every size. Filters this
                list, Auto and journeys. */}
            <div style={{ display: "flex", alignItems: "center", gap: 3, width: "100%", marginBottom: 3, flexWrap: "wrap" }}>
              <span title="Notes per scale (the polygon's corners). Click a number for only that size; click a second number for everything between; click all to reset. Filters this list and what Auto and the journeys pick. 9 to 12 notes are outside scales (switch on outside)." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, marginRight: 3, cursor: "help" }}>NOTES</span>
              {Array.from({ length: NOTES_MAX - NOTES_MIN + 1 }, (_, i) => NOTES_MIN + i).map(n => {
                const on = noteRangeOn && inNoteRange(n, noteRange), dim = n > 8 && !showOutside;
                return (
                  <button key={n} onClick={() => setNoteRange(([lo, hi]) => {
                    if (!noteRangeOn || lo !== hi) return [n, n];      // start a new selection
                    if (n === lo) return [NOTES_MIN, NOTES_MAX];       // same one again: back to all
                    return [Math.min(lo, n), Math.max(lo, n)];         // second number: the span between
                  })} title={dim ? `${n}-note scales are outside scales: switch on outside to see them` : undefined} style={{
                    background: on ? K.a : K.bg3, color: on ? "#000" : K.txt,
                    border: `1px solid ${on ? K.a : K.br}`, borderRadius: 3, padding: "2px 5px", minWidth: 20,
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit", opacity: dim && !on ? 0.45 : 1,
                  }}>{n}</button>
                );
              })}
              <button onClick={() => setNoteRange([NOTES_MIN, NOTES_MAX])} style={{
                background: !noteRangeOn ? K.a : K.bg3, color: !noteRangeOn ? "#000" : K.txt,
                border: `1px solid ${!noteRangeOn ? K.a : K.br}`, borderRadius: 3, padding: "2px 6px",
                fontSize: 9, cursor: "pointer", fontFamily: "inherit", marginLeft: 2,
              }}>all</button>
            </div>
            <button onClick={() => setSusOnly(p => !p)}
              title="Suspended scales only: no 3rd, so neither major nor minor, with a 5th and a 2nd or 4th"
              style={{
                background: susOnly ? K.a : K.bg3,
                color: susOnly ? "#000" : K.txt,
                border: `1px solid ${susOnly ? K.a : K.br}`,
                borderRadius: 3, padding: "2px 7px", fontSize: 9,
                cursor: "pointer", fontFamily: "inherit", letterSpacing: 0.5,
              }}>sus</button>
            {(listSearch || noteRangeOn || susOnly) && (
              <button onClick={() => { setListSearch(""); setNoteRange([NOTES_MIN, NOTES_MAX]); setSusOnly(false); }} style={{
                background: "none", border: `1px solid ${K.br}`, color: K.t2,
                borderRadius: 3, padding: "2px 6px", fontSize: 9,
                cursor: "pointer", fontFamily: "inherit", marginLeft: 2,
              }}>clear</button>
            )}
            <button
              onClick={() => setShowDiatonic(p => !p)}
              title={showDiatonic ? "Hide diatonic mode context" : "Show nearest diatonic mode for each scale"}
              style={{
                background: showDiatonic ? K.ag : "none",
                border: `1px solid ${showDiatonic ? K.a : K.br}`,
                color: showDiatonic ? K.a : K.t2,
                borderRadius: 3, padding: "2px 6px", fontSize: 9,
                cursor: "pointer", fontFamily: "inherit", marginLeft: "auto",
              }}>≈ mode</button>
            <button
              onClick={() => setShowOutside(p => !p)}
              title={showOutside
                ? "Hide outside scales (patterns with three consecutive semitones)"
                : "Show outside scales — patterns with three consecutive semitones, normally excluded. When on, demo and auto modes can pick them too."}
              style={{
                background: showOutside ? K.ag : "none",
                border: `1px solid ${showOutside ? K.a : K.br}`,
                color: showOutside ? K.a : K.t2,
                borderRadius: 3, padding: "2px 6px", fontSize: 9,
                cursor: "pointer", fontFamily: "inherit",
              }}>outside</button>
          </div>
        </div>

        <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden" }}>
          {Object.keys(grouped).sort((a, b) => {
            const fa = grouped[a][0], fb = grouped[b][0];
            return (fa.outside - fb.outside) || (grpRank(fa) - grpRank(fb)) || fa.n - fb.n;
          }).map(gk => {
            const fams = grouped[gk], n = fams[0].n, outside = fams[0].outside, exp = isExp(gk);
            return (
              <div key={gk} style={outside ? { opacity: 0.7 } : undefined}>
                {/* Group header */}
                <div onClick={() => toggleGrp(gk)} title={outside ? "Outside scales: contain three consecutive semitones, so Chloe's main rules exclude them" : undefined} style={{
                  padding: "7px 16px", background: K.bg2, borderBottom: `1px solid ${K.br}`,
                  display: "flex", alignItems: "center", gap: 10, cursor: "pointer",
                  position: "sticky", top: 0, zIndex: 10, userSelect: "none",
                }}>
                  <span style={{ color: K.a, fontSize: 9, letterSpacing: 3, fontWeight: 600 }}>{fams[0].byz ? "BYZANTINE · 72 MORIA" : fams[0].real ? "REAL INTONATION · CENTS" : fams[0].turkish ? "TURKISH MAKAM · 53 COMMAS" : fams[0].maqam ? "MAQAM · DASTGAH · QUARTER TONES" : <>{outside ? "OUTSIDE · " : ""}{GRP_NAME[n].toUpperCase()}</>}</span>
                  <span style={{ color: K.txt, fontSize: 9 }}>{fams.length} scale{fams.length !== 1 ? "s" : ""}</span>
                  <span style={{ marginLeft: "auto", color: K.txt, fontSize: 11 }}>{exp ? "▾" : "▸"}</span>
                </div>

                {exp && fams.map(fam => (
                  <div key={fam.id}>
                    {/* Family label */}
                    <div style={{ padding: "2px 16px", background: K.bg3, borderBottom: `1px solid ${K.br}`, display: "flex", gap: 10, alignItems: "center" }}>
                      <span style={{ color: K.txt, fontSize: 9, letterSpacing: 2 }}>{fam.id}</span>
                      <span style={{ color: K.t2, fontSize: 9 }}>{fam.modes.length}m</span>
                    </div>

                    {/* Modes */}
                    {fam.modes.map((mode, mi) => {
                      const origIdx = fam.origIdxs ? fam.origIdxs[mi] : mi;
                      const isSel = sel?.id === `${fam.id}.${origIdx}`;
                      const name = KNOWN[mode];
                      const customName = customNames[mode];
                      const isEditingThis = editingName === mode;
                      // Brightness tint: bright modes (low mi) get a faint light overlay,
                      // dark modes (high mi) get nothing. Range 0..1 across the family.
                      const total = fam.origIdxs ? (fam.origIdxs[fam.origIdxs.length-1] + 1) : fam.modes.length;
                      const bFrac = total > 1 ? (1 - origIdx / (total - 1)) : 0.5;
                      const tintAlpha = Math.round(bFrac * 28); // 0–28 out of 255
                      const tintHex = tintAlpha.toString(16).padStart(2, "0");
                      const brightTint = isSel ? "transparent" : `#ffffff${tintHex}`;
                      const favId = fam.id + "." + origIdx;
                      const isFav = favs.has(favId);
                      return (
                        <div key={mode} ref={isSel ? selRowRef : null} onClick={() => pick(fam, origIdx, mode)} style={{
                          padding: "5px 16px 5px 18px",
                          display: "flex", alignItems: "center", gap: 10, cursor: "pointer",
                          background: isSel ? K.ag : brightTint,
                          borderLeft: `3px solid ${isSel ? K.a : "transparent"}`,
                          borderBottom: `1px solid ${K.br}18`,
                          transition: "background .1s",
                        }}>
                          <button onClick={e => toggleFav(e, favId)} style={{
                            background: "none", border: "none", padding: "0 4px",
                            cursor: "pointer", fontSize: 14, lineHeight: 1, flexShrink: 0,
                            color: isFav ? K.a : K.txt,
                            transition: "color .15s",
                          }}>{isFav ? "★" : "☆"}</button>
                          {/* 12-note scales show their familiar 12-digit code and Chloe3/Ian Ring value; quarter-tone scales the 24-digit code, packed tighter */}
                          <span style={{ color: isSel ? K.a : K.txt, fontSize: S24.isMicro(mode) ? 8 : 10, letterSpacing: S24.isMicro(mode) ? 0 : 1.5, fontWeight: isSel ? 500 : 300, minWidth: 130, whiteSpace: "nowrap", fontFamily: "inherit" }}>
                            {S24.toBin12(mode) ?? toBin(mode)}
                          </span>
                          <span style={{ color: K.t2, fontSize: 9, minWidth: 40, whiteSpace: "nowrap" }}>({S24.isTurk(mode) ? "53" : S24.isByz(mode) ? "72" : S24.isExact(mode) ? "¢" : S24.down24(mode) ?? mode})</span>
                          <span style={{ color: K.t2, fontSize: 9, opacity: 0.7, minWidth: 28 }}>{fam.outside ? "b—" : `b${bright(mode)}`}</span>
                          {name && (
                            <span style={{ color: isSel ? K.a : K.t1, fontSize: 10 }}>{name}</span>
                          )}
                          {!name && isEditingThis && (
                            <input
                              autoFocus
                              value={nameInput}
                              onChange={e => setNameInput(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === "Enter") { e.stopPropagation(); commitName(mode); }
                                if (e.key === "Escape") { e.stopPropagation(); setEditingName(null); }
                              }}
                              onBlur={() => commitName(mode)}
                              onClick={e => e.stopPropagation()}
                              placeholder="name this scale…"
                              style={{
                                background: K.bg3, border: `1px solid ${K.a}`,
                                color: K.txt, borderRadius: 3,
                                padding: "1px 5px", fontSize: 9,
                                fontFamily: "inherit", outline: "none", width: 130,
                              }}
                            />
                          )}
                          {!name && !isEditingThis && customName && (
                            <>
                              <span style={{ color: isSel ? K.a : K.t1, fontSize: 10 }}>{customName}</span>
                              <button onClick={e => { e.stopPropagation(); setEditingName(mode); setNameInput(customName); }} title="Edit name" style={{ background: "none", border: "none", color: K.lbl, cursor: "pointer", fontSize: 12, padding: "0 2px", flexShrink: 0 }}>✎</button>
                            </>
                          )}
                          {!name && !isEditingThis && !customName && (
                            <button onClick={e => { e.stopPropagation(); setEditingName(mode); setNameInput(""); }} title="Name this scale" style={{ background: "none", border: "none", color: K.lbl, cursor: "pointer", fontSize: 12, padding: "0 2px", flexShrink: 0 }}>✎</button>
                          )}
                          {showDiatonic && (() => {
                            const nb = diatonicNeighborhood(mode);
                            return (
                              <span
                                title={`${nb.sharedPitches}/${nb.totalPitches} pitches shared with ${nb.relatives.join(', ')}`}
                                style={{ color: K.t2, fontSize: 9, opacity: 0.75, marginLeft: "auto", flexShrink: 0, whiteSpace: "nowrap" }}
                              >≈ {nb.relatives.join(' / ')}</span>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div style={{ padding: 32, color: K.t2, textAlign: "center", fontSize: 11 }}>
              No results{filter ? ` for "${filter}"` : listSearch ? ` for "${listSearch}"` : noteRangeOn ? ` for ${noteRange[0]}–${noteRange[1]}-note scales${noteRange[1] > 8 && !showOutside ? " (9+ notes are outside scales: switch on outside)" : ""}` : ""}
            </div>
          )}
        </div>
        </div>

        {/* ══════════════════════════════════════
            CENTRE PANEL
        ══════════════════════════════════════ */}
        <div style={{ flex: 1, overflow: "hidden", background: K.bg, borderRight: `1px solid ${K.br}`, display: "flex", flexDirection: "column", minHeight: 0 }}>
          {/* Tab strip */}
          <div style={{ display: "flex", borderBottom: `1px solid ${K.br}`, flexShrink: 0, background: K.bg2 }}>
            {[["viz", "◎ visualizer"], ["info", "ℹ info"]].map(([id, label]) => (
              <button key={id} onClick={() => setCenterTab(id)} style={{
                background: "none", border: "none",
                borderBottom: `2px solid ${centerTab === id ? K.a : "transparent"}`,
                color: centerTab === id ? K.a : K.t2,
                cursor: "pointer", fontFamily: "inherit",
                fontSize: 9, letterSpacing: 2, padding: "8px 16px",
                transition: "color .15s",
              }}>{label}</button>
            ))}
          </div>
          <div style={{ flex: 1, overflow: "hidden" }}>
            {centerTab === "viz"
              ? <Visualizer analyserRef={analyserRef} playing={playing} rootIdx={rootIdx} keyCents={keyCents} active={selSemis} sys={resSys} res={resolution} felt={feltAmt} K={K} />
              : <ScaleInfo sel={sel} selName={selName} selIvs={selIvs} selNotes={selNotes} demoKey={demoKey} K={K} />
            }
          </div>
        </div>

        {/* ══════════════════════════════════════
            RIGHT PANEL
        ══════════════════════════════════════ */}
        {/* (the whole right panel scrolls, so the piano is reachable however tall PLAYBACK gets) */}
        <div style={{ width: sidebarW, display: "flex", flexDirection: "column", background: K.bg2, flexShrink: 0, position: "relative", minHeight: 0, overflowY: "auto", overflowX: "hidden" }}>
          {/* Drag handle */}
          <div onMouseDown={onDragStart} style={{
            position: "absolute", left: 0, top: 0, bottom: 0, width: 5,
            cursor: "col-resize", zIndex: 20,
            background: "transparent",
            borderLeft: `1px solid ${K.br}`,
            transition: "border-color .15s",
          }}
          onMouseEnter={e => e.currentTarget.style.borderColor = K.a}
          onMouseLeave={e => e.currentTarget.style.borderColor = K.br}
          />

          {/* Root Note */}
          <Sec label="ROOT NOTE" K={K}>
            <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(32px, 1fr))`, gap: 3 }}>
              {ROOTS.map((r, i) => (
                <button key={i} onClick={() => { wake(); setRootIdx(i); }} style={{
                  background: rootIdx === i ? K.a : K.bg3,
                  color: rootIdx === i ? "#000" : K.txt,
                  border: `1px solid ${rootIdx === i ? K.a : K.br}`,
                  borderRadius: 3, padding: "4px 0",
                  fontSize: 10, cursor: "pointer", fontFamily: "inherit",
                  fontWeight: rootIdx === i ? 600 : 400,
                }}>{r}</button>
              ))}
            </div>
          </Sec>



          {/* Playback */}
          <Sec label="PLAYBACK" K={K}>
            {/* Drone octave */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="Drop the drone 1-3 octaves for a deep bass foundation." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>DRONE OCT</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                {[0, -12, -24, -36].map(o => (
                  <button key={o} onClick={() => setDroneOct(o)} style={{
                    background: droneOct === o ? K.a : K.bg3,
                    color: droneOct === o ? "#000" : K.txt,
                    border: `1px solid ${droneOct === o ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 7px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: droneOct === o ? 600 : 400,
                  }}>{o === 0 ? "0" : o === -12 ? "-1" : o === -24 ? "-2" : "-3"}</button>
                ))}
              </div>
            </div>
            {/* Drone vol */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="Drone volume." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>DRONE VOL</span>
              <input type="range" min={0} max={3} step={0.01} value={droneVol}
                onChange={e => setDroneVol(+e.target.value)}
                style={{ flex: 1, minWidth: 40, accentColor: K.a, background: K.br, cursor: "pointer" }}
              />
              <span style={{ color: K.a, fontSize: 9, fontWeight: 600, minWidth: 22 }}>{Math.round(droneVol * 100)}</span>
            </div>
            {/* Drone tone */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="Drone tone — lowpass filter cutoff. Left = dark/muffled, right = bright/open." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>DRONE TONE</span>
              <input type="range" min={0} max={1} step={0.01} value={droneTone}
                onChange={e => setDroneTone(+e.target.value)}
                style={{ flex: 1, minWidth: 40, accentColor: K.a, background: K.br, cursor: "pointer" }}
              />
              <span style={{ color: K.a, fontSize: 9, fontWeight: 600, minWidth: 22 }}>{Math.round(droneTone * 100)}</span>
            </div>
            {/* Drone type */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="Drone sound type — white, pink, brown: noise, with no pitch, from hissy to a soft low rumble (DRONE TONE darkens it; Auto leaves it alone). sine: clean + sub-octave. organ: additive harmonic series. pad: detuned shimmer. strings: bowed saws with tremolo. tanpura: root/fifth/octaves with pulsing amplitude. throat: Mongolian throat singing, a buzzing voice with a whistled overtone melody on the root's own harmonics (only those in the scale), a growl an octave under, breathing every 15-25 s. jaw harp: a plucked reed in a gallop or straight rhythm, the mouth jumping between its harmonics; plucks on the beat when drums play. dam: a second duduk holding the home note, as under Armenian duduk melodies, breathing and swelling. juno: an 80s polysynth pad, root/fifth/octave (+9th) detuned saws through a stereo chorus. chant: monks on a low om. ison: the low voices of a Byzantine choir holding the home note on an open “o” that warms toward “ah”, four men breathing at different times so it never stops. didge: a didgeridoo, the tongue shaping the drone in a loose rhythm, a breath now and then." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>DRONE TYPE</span>
              <select value={droneWave} onChange={e => setDroneWave(e.target.value)} style={{
                marginLeft: "auto", background: K.bg3, color: K.txt, border: `1px solid ${K.br}`,
                borderRadius: 3, padding: "3px 6px", fontSize: 9, fontFamily: "inherit",
                cursor: "pointer", letterSpacing: 1,
              }}>
                {DRONE_TYPES.map(w => (
                  <option key={w} value={w}>{w === "jawharp" ? "jaw harp" : w}</option>
                ))}
              </select>
            </div>
            <div style={{ display: "flex", gap: 4, marginBottom: 6 }}>
              {[
                { label: "● Drone", on: droneOn, onClick: () => { wake(); setDroneOn(p => !p); } },
                { label: arpOn && !demoOn && !autoOn ? "■ Stop" : "▶ Play", on: arpOn && !demoOn && !autoOn, disabled: !sel, onClick: () => { wake(); setArpOn(p => !p); } },
                { label: autoOn ? "⟲ Stop" : "⟲ Auto", on: autoOn, onClick: () => {
                  wake();
                  if (autoOn) stopAuto();
                  else { setDemoOn(false); setAutoOn(true); }
                }, gear: true },
                { label: demoOn ? "★ Stop" : "★ Claude", on: demoOn, onClick: () => {
                  if (!demoKey) { setDemoKeyInput(true); return; }
                  if (demoOn) { setDemoOn(false); setLoopOn(false); setArpOn(false); setDemoComment(""); setDemoRequest(""); setChatLog([]); setChatInput(""); setChatOpen(false); setShowDemoLog(false); setEegTarget(null); setOverrideTarget(null); setBrightnessLocked(false); setClaudeOverride(null); setClaudeBpmOverride(null); setSustainMult(1); overrideTargetRef.current = null; brightnessLockedRef.current = false; claudeOverrideRef.current = null; claudeBpmOverrideRef.current = null; }
                  else { wake(); setAutoOn(false); setDemoOn(true); }
                }},
                { label: monasticMode ? "◎ Still" : "◎ Monastic", on: monasticMode, onClick: () => {
                  if (monasticMode) {
                    // Toggle OFF
                    setMonasticMode(false);
                    if (preMonasticBpmRef.current !== null) {
                      setBpm(preMonasticBpmRef.current);
                      preMonasticBpmRef.current = null;
                    }
                  } else {
                    // Toggle ON
                    preMonasticBpmRef.current = stRef.current.bpm;
                    setMonasticMode(true);
                    setBpm(15);
                    setDroneOn(true);
                    setDroneWave("tanpura");
                  }
                }},
                // { label: beatOn ? "♩ Stop" : "♩ Beat", on: beatOn, onClick: () => { wake(); setBeatOn(p => !p); }},
              ].map(b => (<Fragment key={b.label}>
                <button onClick={b.onClick} disabled={b.disabled} style={{
                  flex: 1, background: b.on ? K.a : K.bg3,
                  color: b.on ? "#000" : b.disabled ? K.txt + "70" : K.txt,
                  border: `1px solid ${b.on ? K.a : K.br}`,
                  borderRadius: 3, padding: "7px 4px",
                  fontSize: 10, cursor: b.disabled ? "default" : "pointer",
                  fontFamily: "inherit", fontWeight: b.on ? 600 : 400,
                  transition: "all .15s",
                }}>{b.label}</button>
                {b.gear && <button onClick={() => setShowAutoLocks(true)} title="Auto settings: journey, smooth, and which settings Auto may change"
                  style={{ background: K.bg3, border: `1px solid ${K.a}`, color: K.a, borderRadius: 3, padding: "0 7px", fontSize: 14, cursor: "pointer", fontFamily: "inherit", flexShrink: 0, marginLeft: -2 }}>⚙</button>}
              </Fragment>))}
            </div>
            {/* Scale pool toggle */}
            <div style={{ display: "flex", gap: 0, border: `1px solid ${K.br}`, borderRadius: 4, overflow: "hidden", marginBottom: 6 }}>
              {SCALE_POOLS.map(opt => {
                const on = scalePoolOn(opt.v);
                return (
                  <button key={String(opt.v)} title={opt.v === "sus" ? SUS_POOL_TIP : undefined}
                    onClick={() => chooseScalePool(opt.v)} style={{
                    flex: 1, background: on ? K.bg3 : "transparent",
                    color: on ? K.a : K.t2,
                    border: "none", borderRight: opt.v !== "sus" ? `1px solid ${K.br}` : "none",
                    padding: "4px 4px", fontSize: 9, cursor: "pointer",
                    fontFamily: "inherit", letterSpacing: 0.5,
                    fontWeight: on ? 600 : 400,
                    transition: "all .15s",
                  }}>{opt.l}</button>
                );
              })}
            </div>
            {autoOn && susPool && susTour && (
              <div style={{ color: K.t2, fontSize: 9, marginBottom: 6 }}>
                Suspended tour: {susTour.heard} of {susTour.total} heard{susTour.lap > 1 ? ` · lap ${susTour.lap}` : ""}
              </div>
            )}
            {/* Loop button — visible when Demo or Auto is running */}
            {(demoOn || autoOn) && (
              <div style={{ display: "flex", gap: 4, marginBottom: 6 }}>
                <button onClick={() => setLoopOn(p => !p)} style={{
                  flex: 3, background: loopOn ? K.a : K.bg3,
                  color: loopOn ? "#000" : K.txt,
                  border: `1px solid ${loopOn ? K.a : K.br}`,
                  borderRadius: 3, padding: "7px 4px",
                  fontSize: 10, cursor: "pointer",
                  fontFamily: "inherit", fontWeight: loopOn ? 600 : 400,
                  transition: "all .15s",
                }}>⟳ {loopOn ? "Looping — click to advance" : "Loop this scale"}</button>
                {loopOn && (
                  <button onClick={saveMoment} title="Save this scale and all current settings for later replay" style={{
                    flex: 1, background: K.bg3,
                    color: K.a, border: `1px solid ${K.a}`,
                    borderRadius: 3, padding: "7px 4px",
                    fontSize: 10, cursor: "pointer",
                    fontFamily: "inherit", fontWeight: 600,
                    transition: "all .15s",
                  }}>⊕ Save</button>
                )}
              </div>
            )}
            {/* Saved moments toggle + panel */}
            {savedMoments.length > 0 && (
              <div style={{ marginBottom: 6 }}>
                <button onClick={() => setShowSaved(p => !p)} style={{
                  width: "100%", background: "none",
                  color: K.t2, border: `1px solid ${K.br}`,
                  borderRadius: 3, padding: "4px 8px",
                  fontSize: 9, cursor: "pointer",
                  fontFamily: "inherit", letterSpacing: 1,
                  transition: "all .15s",
                }}>{showSaved ? "▴" : "▾"} saved moments ({savedMoments.length})</button>
                {showSaved && (
                  <div style={{ marginTop: 4, border: `1px solid ${K.br}`, borderRadius: 3, overflow: "hidden", maxHeight: 220, overflowY: "auto" }}>
                    {savedMoments.map((m, i) => (
                      <div key={m.ts} style={{
                        display: "flex", alignItems: "center", gap: 4,
                        padding: "5px 6px",
                        borderBottom: i < savedMoments.length - 1 ? `1px solid ${K.br}` : "none",
                        background: K.bg3,
                      }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ color: K.a, fontSize: 10, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{m.scaleName}</div>
                          <div style={{ color: K.t2, fontSize: 9, letterSpacing: 0.5 }}>{CHROMATIC[m.rootIdx]} · {m.bpm}bpm · {m.rhythm} · {m.arpDir}{m.chordVoice !== "off" ? ` · ${m.chordVoice}` : ""}</div>
                        </div>
                        <button onClick={() => playMoment(m)} title="Restore all settings and play" style={{
                          background: K.a, color: "#000", border: "none",
                          borderRadius: 3, padding: "4px 7px",
                          fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: 600, flexShrink: 0,
                        }}>▶</button>
                        <button onClick={() => { if (window.confirm(`Delete "${m.scaleName}"?`)) setSavedMoments(prev => prev.filter((_, j) => j !== i)); }} title="Delete" style={{
                          background: "none", color: K.t2, border: `1px solid ${K.br}`,
                          borderRadius: 3, padding: "4px 6px",
                          fontSize: 9, cursor: "pointer", fontFamily: "inherit", flexShrink: 0,
                        }}>×</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {/* Beat vol — hidden for now
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6, marginBottom: 2 }}>
              <span title="Beat volume." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>BEAT VOL</span>
              <input type="range" min={0} max={1} step={0.01} value={beatVol}
                onChange={e => setBeatVol(+e.target.value)}
                style={{ flex: 1, minWidth: 40, accentColor: K.a, background: K.br, cursor: "pointer" }}
              />
              <span style={{ color: K.a, fontSize: 9, fontWeight: 600, minWidth: 22 }}>{Math.round(beatVol * 100)}</span>
            </div>
            */}
            {demoKey && !demoOn && !autoOn && !demoKeyInput && (
              <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 4 }}>
                <button onClick={() => {
                  setDemoKey("");
                  localStorage.removeItem("chloe-demo-key");
                  setDemoKeyInput(true);
                }} style={{
                  background: "none", border: "none", color: K.t2, fontSize: 9,
                  cursor: "pointer", fontFamily: "inherit", padding: "0 2px",
                  letterSpacing: 0.5,
                }} title="Change or clear API key">⚿ change key</button>
              </div>
            )}
            {demoKeyInput && (
              <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
                <input type="password" placeholder="sk-ant-..." value={demoKey}
                  onChange={e => setDemoKey(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter" && demoKey) { localStorage.setItem("chloe-demo-key", demoKey); setDemoKeyInput(false); setDemoOn(true); } }}
                  style={{ flex: 1, fontSize: 9, background: K.bg3, border: `1px solid ${K.br}`,
                           color: K.t1, borderRadius: 3, padding: "4px 6px", fontFamily: "inherit", outline: "none" }}
                />
                <button onClick={() => {
                  if (!demoKey) return;
                  localStorage.setItem("chloe-demo-key", demoKey);
                  setDemoKeyInput(false);
                  setDemoOn(true);
                }} style={{
                  fontSize: 9, background: K.a, color: "#000", border: "none",
                  borderRadius: 3, padding: "4px 10px", cursor: "pointer", fontFamily: "inherit", fontWeight: 600,
                }}>Go</button>
              </div>
            )}
            {/* Arp / Melody toggle */}
            <div style={{ display: "flex", gap: 0, border: `1px solid ${K.br}`, borderRadius: 4, overflow: "hidden", marginBottom: 8 }}>
              {[{ l: arpDir === "desc" ? "↓ Arpeggio" : arpDir === "rand" ? "↕ Arpeggio" : "↑ Arpeggio", v: false }, { l: "⁓ Melody", v: true }].map(opt => (
                <button key={opt.v} onClick={() => {
                  if (opt.v === false && melMode === false) {
                    // Already in arpeggio mode — cycle direction
                    setArpDir(d => d === "asc" ? "desc" : d === "desc" ? "rand" : "asc");
                  } else {
                    setMelMode(opt.v);
                    if (opt.v === false) setArpDir("asc");
                  }
                }} style={{
                  flex: 1, background: melMode === opt.v ? K.bg3 : "transparent",
                  color: melMode === opt.v ? K.a : K.txt,
                  border: "none",
                  borderRight: opt.v ? "none" : `1px solid ${K.br}`,
                  padding: "5px 4px", fontSize: 9, cursor: "pointer",
                  fontFamily: "inherit", letterSpacing: 0.5,
                  fontWeight: melMode === opt.v ? 600 : 400,
                  transition: "all .15s",
                }}>{opt.l}</button>
              ))}
            </div>
            {/* Octaves */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="Number of octaves to span when playing. 1 = single octave, 2 = two octaves, 3 = three octaves." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>OCTAVES</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                {[1, 2, 3].map(o => (
                  <button key={o} onClick={() => setArpOct(o)} style={{
                    background: arpOct === o ? K.a : K.bg3,
                    color: arpOct === o ? "#000" : K.txt,
                    border: `1px solid ${arpOct === o ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 10px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: arpOct === o ? 600 : 400,
                  }}>{o}</button>
                ))}
              </div>
            </div>
            {/* Grouping — overrides rhythm with even notes in groups of N */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="Play the line in repeating groups of N even notes, each group moved one scale step. Groups of 5 or 6 run against the 4-count, Eric Johnson style, so the line sounds faster and more tangled than it is. The first note of each group is accented. mix = group sizes change within the bar (5+5+6, 3+3+5+5, 5+4+5+5+4+5+4…) and always add up to whole bars, so the line lands back on the downbeat. Off = normal rhythm." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>GROUPS</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                {[0, 3, 5, 6, 7, "mix"].map(g => (
                  <button key={g} onClick={() => setGrouping(g)} style={{
                    background: grouping === g ? K.a : K.bg3,
                    color: grouping === g ? "#000" : K.txt,
                    border: `1px solid ${grouping === g ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 6px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: grouping === g ? 600 : 400,
                  }}>{g || "off"}</button>
                ))}
              </div>
            </div>
            {/* Scale change — hard cut, or blend through voice-leading moves */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="How the line moves to a new scale while playing. Cut = switch at once. Blend = swap the notes that differ one at a time, each to its nearest new note, about one per bar; shared notes stay put, so close scales glide and distant ones take a few bars. The wheel shows the in-between shape." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>SCALE CHANGE</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                {[{ l: "cut", v: false }, { l: "blend", v: true }].map(o => (
                  <button key={o.l} onClick={() => setBlend(o.v)} style={{
                    background: blend === o.v ? K.a : K.bg3,
                    color: blend === o.v ? "#000" : K.txt,
                    border: `1px solid ${blend === o.v ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 8px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: blend === o.v ? 600 : 400,
                  }}>{o.l}</button>
                ))}
              </div>
            </div>
            {/* Tempo change — jump, or glide between BPMs */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="How the tempo moves when the BPM changes (Auto, Claude or the slider). Cut = jump at once. Glide = ease to the new tempo, about 12 seconds per doubling or halving (4 to 30 seconds, up to twice as long with Smooth), so it never drops from fast straight to very slow." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>TEMPO CHANGE</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                {[{ l: "cut", v: false }, { l: "glide", v: true }].map(o => (
                  <button key={o.l} onClick={() => setTempoGlide(o.v)} style={{
                    background: tempoGlide === o.v ? K.a : K.bg3,
                    color: tempoGlide === o.v ? "#000" : K.txt,
                    border: `1px solid ${tempoGlide === o.v ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 8px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: tempoGlide === o.v ? 600 : 400,
                  }}>{o.l}</button>
                ))}
              </div>
            </div>
            {/* Journey — a shape over time that steers Auto (brightness, tempo, reverb, tension) */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: journey === "off" ? 8 : 4 }}>
              <span title="Pick a journey and Auto travels it over the length you choose: Dawn = dark to bright, Dusk = bright to dark, Descent = bright, down into the dark and back up, Storm = calm, a building storm, calm again, Rise = an epic, energizing build to a bright peak, Endless = a slow, calm wander that never ends, built for sleep, Map = for measuring with a headband, everything taking a turn in a shuffled order, Wait = a pulse falls away and the music holds with no 3rd until one note arrives, Draw = your own line, drawn on the Listen stage. Scales move one note at a time so the change is gradual, and the tempo, reverb and note length follow the shape. Choosing one starts Auto, and all but Endless and Map switch to Melody. When it arrives it keeps playing at the destination; if you're recording, it settles on a home scale, fades out and saves the WAV, a finished piece." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>JOURNEY</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                {["off", ...Object.keys(JOURNEYS)].map(v => (
                  <button key={v} title={JOURNEYS[v]?.tip} onClick={() => {
                    setJourney(v);
                    if (v !== "off" && !autoOn) { wake(); setDemoOn(false); setAutoOn(true); }
                  }} style={{
                    background: journey === v ? K.a : K.bg3,
                    color: journey === v ? "#000" : K.txt,
                    border: `1px solid ${journey === v ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 6px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: journey === v ? 600 : 400,
                  }}>{v}</button>
                ))}
              </div>
            </div>
            {journey !== "off" && journey !== "endless" && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
                <span title="How long the journey takes. Changing it mid-journey keeps the clock running, so it may jump ahead or back along the shape." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>LENGTH</span>
                <span style={{ color: JOURNEY_COLOR, fontSize: 9, fontVariantNumeric: "tabular-nums" }}>
                  {journeyNow ? (journeyNow.ending ? "ending…" : journeyNow.arrived ? (journeyNow.survey ? `${mmss(journeyNow.el)} · still shuffling` : "arrived · holding") : `${mmss(journeyNow.el)} / ${journeyMins}:00`) : autoOn ? "" : "starts with Auto"}
                </span>
                <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                  {JOURNEY_MINS.map(m => (
                    <button key={m} onClick={() => setJourneyMins(m)} style={{
                    background: journeyMins === m ? K.a : K.bg3,
                    color: journeyMins === m ? "#000" : K.txt,
                    border: `1px solid ${journeyMins === m ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 7px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: journeyMins === m ? 600 : 400,
                  }}>{m}m</button>
                  ))}
                </div>
              </div>
            )}
            {journeyNow && !journeyNow.endless && (
              <div style={{ height: 2, background: K.bg3, borderRadius: 1, margin: "-4px 0 8px" }}>
                <div style={{ height: 2, width: `${journeyNow.f * 100}%`, background: JOURNEY_COLOR, borderRadius: 1, transition: "width 1s linear" }} />
              </div>
            )}
            {/* Auto tempo — wander, or hold steady with short surprise bursts */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="How Auto moves the tempo. Drift = wander in small steps (about ±10%) around the BPM you started at. Bursts = hold your BPM steady, and every 45-120 seconds (longer with Smooth) glide into a 4-8 bar push up or pull back, about 15% either way, then glide home. Rise only pushes up; Endless, The Wait and Draw have no bursts. Untick BPM in Auto's ⚙ to stop all tempo changes." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>AUTO TEMPO</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                {["drift", "bursts"].map(v => (
                  <button key={v} onClick={() => setAutoTempo(v)} style={{
                    background: autoTempo === v ? K.a : K.bg3,
                    color: autoTempo === v ? "#000" : K.txt,
                    border: `1px solid ${autoTempo === v ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 8px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: autoTempo === v ? 600 : 400,
                  }}>{v}</button>
                ))}
              </div>
            </div>
            {/* Sound change — switch instrument at once, or crossfade */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="How the sound moves when the instrument or wave changes (Auto or a click). Cut = switch at once. Blend = crossfade over about 4 seconds; each note plays on both sounds, the old one fading out as the new one fades in." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>SOUND CHANGE</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                {[{ l: "cut", v: false }, { l: "blend", v: true }].map(o => (
                  <button key={o.l} onClick={() => setSoundBlend(o.v)} style={{
                    background: soundBlend === o.v ? K.a : K.bg3,
                    color: soundBlend === o.v ? "#000" : K.txt,
                    border: `1px solid ${soundBlend === o.v ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 8px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: soundBlend === o.v ? 600 : 400,
                  }}>{o.l}</button>
                ))}
              </div>
            </div>
            {/* Tuning — equal temperament, or pure ratios above the root */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="How the notes are tuned. Equal = standard 12-tone equal temperament, like a piano or fretted guitar. Just = pure ratios above the root (5/4 major 3rd, 3/2 fifth): very still against the drone; major 3rds are 14 cents flatter than a guitar's. Pyth = Pythagorean, built only from pure 3/2 fifths: fifths are pure, major 3rds come out 8 cents sharp and bright." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>TUNING</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                {["equal", "just", "pyth"].map(v => (
                  <button key={v} onClick={() => setTuning(v)} style={{
                    background: tuning === v ? K.a : K.bg3,
                    color: tuning === v ? "#000" : K.txt,
                    border: `1px solid ${tuning === v ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 8px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: tuning === v ? 600 : 400,
                  }}>{v}</button>
                ))}
              </div>
            </div>
            {/* Resolution — steps per octave every played pitch is rounded to */}
            <div style={{ marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span title="How finely the octave is divided when notes are played: every pitch is rounded to the nearest of this many equal steps. 12 = piano (quarter tones and cents scales collapse onto it), 24 = quarter tones (maqam, dastgah), 53 = Turkish commas (and near-pure just intervals), 1200 = cents, exact. Brightness and the scale list stay exact; only what you hear and the wheel change." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>RESOLUTION</span>
                <input type="range" min={0} max={1} step={0.001} value={S24.resToPos(resolution)} onChange={e => setResolution(S24.posToRes(+e.target.value))}
                  style={{ flex: 1, accentColor: K.a }} />
                {resBumped && <span style={{ color: K.a, fontSize: 9 }}>{resBumped}</span>}
                <span style={{ color: K.a, fontSize: 10, minWidth: 92, textAlign: "right" }}>{resolution}{(S24.RES_STOPS.find(([n]) => n === resolution)?.[1] ?? "") ? ` · ${S24.RES_STOPS.find(([n]) => n === resolution)[1]}` : " / oct"}</span>
              </div>
              <div style={{ display: "flex", gap: 3, justifyContent: "flex-end", marginTop: 4, flexWrap: "wrap" }}>
                {S24.RES_STOPS.map(([n]) => (
                  <button key={n} onClick={() => setResolution(n)} style={{
                    background: resolution === n ? K.a : K.bg3, color: resolution === n ? "#000" : K.txt,
                    border: `1px solid ${resolution === n ? K.a : K.br}`, borderRadius: 3, padding: "2px 6px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: resolution === n ? 600 : 400,
                  }}>{n}</button>
                ))}
              </div>
            </div>
            {/* Bright feel — slider from root (0) to felt (1), or random */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="How journeys judge a move toward brighter or darker. Left (root) = by the scale's fixed brightness, measured from the root, as always. Right (felt) = also by what you've just heard: every note leaves a memory that grows the longer it's held and fades over about 3 seconds (the drone holds the root). A move that changes a held note is felt strongly; one that changes a note you haven't heard lately slips by. Near the target, felt prefers the hidden moves; further off, the ones you'll feel in the right direction. In between = a blend. wander = Chloe drifts the slider itself, slowly, over a few minutes. The wheel glows on the notes being held." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>BRIGHT FEEL</span>
              <span style={{ color: K.t2, fontSize: 9 }}>root</span>
              <input type="range" min={0} max={1} step={0.01} value={feltAmt} onChange={e => { setFeltRandom(false); setFeltAmt(+e.target.value); }}
                style={{ flex: 1, minWidth: 0, accentColor: K.a }} />
              <span style={{ color: K.t2, fontSize: 9 }}>felt</span>
              <span style={{ color: K.a, fontSize: 10, minWidth: 30, textAlign: "right" }}>{Math.round(feltAmt * 100)}%</span>
              <button onClick={() => setFeltRandom(v => !v)} style={{
                background: feltRandom ? K.a : K.bg3, color: feltRandom ? "#000" : K.txt,
                border: `1px solid ${feltRandom ? K.a : K.br}`, borderRadius: 3, padding: "3px 8px",
                fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: feltRandom ? 600 : 400,
              }}>wander</button>
            </div>
            {feltRandom && (
              <div style={{ display: "grid", gridTemplateColumns: "max-content 1fr max-content", gap: "4px 6px", alignItems: "center", margin: "-2px 0 8px 12px" }}>
                <span title="How fast the wander moves: ¼× = very slow (a sweep takes about 16 minutes), 1× = about 4 minutes, 4× = about a minute" style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>WANDER SPEED</span>
                <input type="range" min={0} max={1} step={0.01} value={Math.log(wanderSpeed / 0.25) / Math.log(16)}
                  onChange={e => setWanderSpeed(+(0.25 * 16 ** +e.target.value).toFixed(2))} style={{ minWidth: 0, accentColor: K.a }} />
                <span style={{ color: K.a, fontSize: 10, minWidth: 36, textAlign: "right" }}>{wanderSpeed < 1 ? wanderSpeed.toFixed(2) : wanderSpeed.toFixed(1)}×</span>
                <span title="How far it wanders: 100% sweeps all the way from root to felt; less drifts around where the slider was when you switched wander on" style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>WANDER RANGE</span>
                <input type="range" min={0.05} max={1} step={0.01} value={wanderRange}
                  onChange={e => setWanderRange(+e.target.value)} style={{ minWidth: 0, accentColor: K.a }} />
                <span style={{ color: K.a, fontSize: 10, minWidth: 36, textAlign: "right" }}>{Math.round(wanderRange * 100)}%</span>
              </div>
            )}
            {/* Mood — chill ↔ epic, leaning tempo, note length, energy, reverb, sounds and scales */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="Chill to epic, leaning everything Auto and the journeys do. Chill: slower (down to −18%), longer notes, deeper reverb, drums and orchestra calmer, soft sounds (space, felt, glass, pads), consonant scales. Epic: faster (up to +18%), punchier notes, drier, drums and orchestra busier (fills, marches, timpani), bold sounds (guitar, saw, brass-like leads), more tension allowed. The middle changes nothing. A journey keeps its shape; mood sets how chill or epic it's played. wander = Chloe drifts it slowly; speed and range as for BRIGHT FEEL." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>MOOD</span>
              <span style={{ color: K.t2, fontSize: 9 }}>chill</span>
              <input type="range" min={-1} max={1} step={0.01} value={mood} onChange={e => { setMoodWander(false); const v = +e.target.value; setMood(Math.abs(v) < 0.04 ? 0 : v); }}
                onDoubleClick={() => { setMoodWander(false); setMood(0); }} style={{ flex: 1, minWidth: 0, accentColor: K.a }} />
              <span style={{ color: K.t2, fontSize: 9 }}>epic</span>
              <span style={{ color: K.a, fontSize: 10, minWidth: 60, textAlign: "right" }}>{mood === 0 ? "neutral" : `${mood < 0 ? "chill" : "epic"} ${Math.round(Math.abs(mood) * 100)}%`}</span>
              <button onClick={() => setMoodWander(v => !v)} style={{
                background: moodWander ? K.a : K.bg3, color: moodWander ? "#000" : K.txt,
                border: `1px solid ${moodWander ? K.a : K.br}`, borderRadius: 3, padding: "3px 8px",
                fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: moodWander ? 600 : 400,
              }}>wander</button>
            </div>
            {moodWander && (
              <div style={{ display: "grid", gridTemplateColumns: "max-content 1fr max-content", gap: "4px 6px", alignItems: "center", margin: "-2px 0 8px 12px" }}>
                <span title="How fast the mood wanders: ¼× ≈ 19 minutes a sweep, 1× ≈ 5, 4× ≈ a minute and a bit" style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>WANDER SPEED</span>
                <input type="range" min={0} max={1} step={0.01} value={Math.log(moodWSpeed / 0.25) / Math.log(16)}
                  onChange={e => setMoodWSpeed(+(0.25 * 16 ** +e.target.value).toFixed(2))} style={{ minWidth: 0, accentColor: K.a }} />
                <span style={{ color: K.a, fontSize: 10, minWidth: 36, textAlign: "right" }}>{moodWSpeed < 1 ? moodWSpeed.toFixed(2) : moodWSpeed.toFixed(1)}×</span>
                <span title="How far the mood wanders: 100% sweeps from chill to epic; less drifts around where the slider was when you switched wander on" style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>WANDER RANGE</span>
                <input type="range" min={0.05} max={1} step={0.01} value={moodWRange}
                  onChange={e => setMoodWRange(+e.target.value)} style={{ minWidth: 0, accentColor: K.a }} />
                <span style={{ color: K.a, fontSize: 10, minWidth: 36, textAlign: "right" }}>{Math.round(moodWRange * 100)}%</span>
              </div>
            )}
            {/* Home tradition — where "home" sits on the brightness ladder */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
              <span title="The music that feels like home to you. What sounds comfortable is partly learned, so Chloe's home (the neutral middle: where calm brain waves, the middle of a drawn line, and wind or video at rest settle) moves to your tradition's home scale. Western: Dorian, the middle of the ladder (Ionian above it is the happy westerners are trained on, Lydian over the top). Indian: Bilawal, the reference scale of Hindustani music; Yaman above it is serene. Going up from home is still walking forward, down still stepping away. Your choice, saved in this browser and carried in links." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>HOME</span>
              {TRADITION_KEYS.map(k => (
                <button key={k} onClick={() => { setHomeTrad(k); dismissHomeHint(); track(`home/${k}`); }} style={{
                  background: homeTrad === k ? K.a : K.bg3, color: homeTrad === k ? "#000" : K.txt,
                  border: `1px solid ${homeTrad === k ? K.a : K.br}`, borderRadius: 3, padding: "3px 8px",
                  fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: homeTrad === k ? 600 : 400,
                }}>{TRADITIONS[k].label}</button>
              ))}
              <button onClick={() => { setSlowHome(v => !v); track(`home/slow/${!slowHome ? "on" : "off"}`); }} title="Slow home: home is relative, and the music itself can set it. When on, Chloe's home drifts slowly toward the brightness of what has been playing (a 20-minute average), starting from your tradition's home. Calm, the middle of a drawn line, and wind or video at rest then settle wherever this session's home has become. It stays between the darker and brighter middle of the ladder, and starts again from your tradition's home on reload. Off = home stays put." style={{
                  background: slowHome ? K.a : K.bg3, color: slowHome ? "#000" : K.txt,
                  border: `1px solid ${slowHome ? K.a : K.br}`, borderRadius: 3, padding: "3px 8px",
                  fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: slowHome ? 600 : 400,
                }}>slow home</button>
              <span style={{ color: K.t2, fontSize: 10 }}>home: {slowHome ? `near ${nearestGreek(slowHomeN)} (${slowHomeN.toFixed(2)}, drifting)` : TRADITIONS[homeTrad].homeName}</span>
            </div>
            {/* Cinematic hits — trailer sounds on the key's root, tried by hand */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
              <span title="Trailer-style hits, synthesised live on the key's root (no samples). boom = a sub-bass hit diving onto the root. braam = the big brassy blast: detuned saws on root, fifth, octave and the scale's 3rd, snarling then darkening. riser = a 6-second climb ending in silence and a boom (fast upward motion: courage). downer = falling away (fast downward motion: fear). Loud and bass-heavy: start with the volume low, especially on headphones." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>CINEMATIC</span>
              {["boom", "braam", "riser", "downer"].map(k => (
                <button key={k} onClick={() => { cine(k); track(`cine/${k}`); }} style={{
                  background: K.bg3, color: K.txt, border: `1px solid ${K.br}`, borderRadius: 3, padding: "3px 8px",
                  fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                }}>{k}</button>
              ))}
            </div>
            {/* World scales — how often Auto picks maqam / Turkish / real intonation */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="How often Auto (and the journeys that pick by brightness) chooses a world scale: maqam · dastgah, Turkish makam or real intonation. Natural = as they fall in the full list (about 1 pick in 10, and cents scales rarely). Otherwise the slider sets the share of picks, from 0% (never) to 100% (always); world picks take the three groups in equal turns, so the cents scales come up as often as the others. Persia, Shur, Makam and a draw journey limited to one kind of scale keep their own scales." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>WORLD SCALES</span>
              <input type="range" min={0} max={1} step={0.01} value={worldShare ?? 0.1} onChange={e => { setWorldWanderOn(false); setWorldShare(+e.target.value); }}
                style={{ flex: 1, minWidth: 0, accentColor: K.a, opacity: worldShare == null ? 0.5 : 1 }} />
              <span style={{ color: K.a, fontSize: 10, minWidth: 48, textAlign: "right" }}>{worldShare == null ? "natural" : `${Math.round(worldShare * 100)}%`}</span>
              <button onClick={() => { setWorldWanderOn(false); setWorldShare(null); }} style={{
                background: worldShare == null ? K.a : K.bg3, color: worldShare == null ? "#000" : K.txt,
                border: `1px solid ${worldShare == null ? K.a : K.br}`, borderRadius: 3, padding: "3px 8px",
                fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: worldShare == null ? 600 : 400,
              }}>natural</button>
              <button onClick={() => setWorldWanderOn(v => !v)} style={{
                background: worldWanderOn ? K.a : K.bg3, color: worldWanderOn ? "#000" : K.txt,
                border: `1px solid ${worldWanderOn ? K.a : K.br}`, borderRadius: 3, padding: "3px 8px",
                fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: worldWanderOn ? 600 : 400,
              }}>wander</button>
            </div>
            {worldWanderOn && (
              <div style={{ display: "grid", gridTemplateColumns: "max-content 1fr max-content", gap: "4px 6px", alignItems: "center", margin: "-2px 0 8px 12px" }}>
                <span title="How fast the world-scales share wanders: ¼× ≈ 21 minutes a sweep, 1× ≈ 5, 4× ≈ a minute and a bit" style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>WANDER SPEED</span>
                <input type="range" min={0} max={1} step={0.01} value={Math.log(worldWSpeed / 0.25) / Math.log(16)}
                  onChange={e => setWorldWSpeed(+(0.25 * 16 ** +e.target.value).toFixed(2))} style={{ minWidth: 0, accentColor: K.a }} />
                <span style={{ color: K.a, fontSize: 10, minWidth: 36, textAlign: "right" }}>{worldWSpeed < 1 ? worldWSpeed.toFixed(2) : worldWSpeed.toFixed(1)}×</span>
                <span title="How far it wanders: 100% sweeps from 0% (Western only) to 100% (world scales only); less drifts around where the slider was when you switched wander on" style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, cursor: "help" }}>WANDER RANGE</span>
                <input type="range" min={0.05} max={1} step={0.01} value={worldWRange}
                  onChange={e => setWorldWRange(+e.target.value)} style={{ minWidth: 0, accentColor: K.a }} />
                <span style={{ color: K.a, fontSize: 10, minWidth: 36, textAlign: "right" }}>{Math.round(worldWRange * 100)}%</span>
              </div>
            )}
            {/* Symphonic — sampled strings + double bass under the line */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="Adds an orchestra under the line: a string section swells on chords built from the current scale, cellos drive a low pulse, a double bass holds the roots, and timpani and taiko drums hit the changes (a big boom on a new scale), violin and flute weave fast runs through it, all in a cathedral reverb. Uses real recorded samples, a one-time download of about 30 MB in all the first time you switch it on." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>SYMPHONIC{orchLoading ? " · loading…" : ""}</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                {[{ l: "off", v: false }, { l: "orchestra", v: true }].map(o => (
                  <button key={o.l} onClick={() => { setSymWander(false); setSymphonic(o.v); if (o.v) getOrchestra(getCtx()); }} style={{
                    background: symphonic === o.v ? (symWander ? K.bg3 : K.a) : K.bg3,
                    color: symphonic === o.v ? (symWander ? K.a : "#000") : K.txt,
                    border: `1px ${symWander && symphonic === o.v ? "dashed" : "solid"} ${symphonic === o.v ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 8px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: symphonic === o.v ? 600 : 400,
                  }}>{o.l}</button>
                ))}
                <button onClick={() => setSymWander(v => !v)} title="Wander: the orchestra comes and goes on its own, in for 1½ to 4 minutes, out for 1 to 3 (longer in when MOOD leans epic). The dashed button shows where it is now." style={{
                  background: symWander ? K.a : K.bg3, color: symWander ? "#000" : K.txt,
                  border: `1px solid ${symWander ? K.a : K.br}`, borderRadius: 3, padding: "3px 8px",
                  fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: symWander ? 600 : 400,
                }}>wander</button>
              </div>
            </div>
            {/* World — lead, beat, drone and leanings that belong together */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="A world brings a lead, a rhythm, a drone and its own leanings (scales, tempo, reverb) that belong together, and owns the lead while it's on. Steppe: horsehead fiddle (slow) or lute (fast), shaman drums, throat singing or jaw harp. Desert: the duduk in phrases, harmonized now and then, a daf, the dam drone, Hijaz and friends, slow, long reverb. Ocean: whale song over waves, tuned gulls and a buoy bell, no drums, calm open scales. Jungle: kalimba, log drums tuned to the scale, an insect bed, howler monkeys on the root, gibbon-style songs climbing the scale, birds, frogs (more of them, and fewer monkeys, when calm). Thunderstorm: felt piano, rain, close drops, wind whistling on scale notes, thunder rumbling on the root; the storm follows tension (heavier rain, closer thunder, at the peak a crack and a hush), darker scales while it rages, brighter after; gentle rain only in Endless. Cave: handpan, drips tuned to the scale from a few sources at their own steady rates (they phase into a slow melody), the cave's echo, the wind's low breath on the root, a faint stream, a far boom now and then; handpan scales (Kurd, Celtic minor, Pygmy), slow, deep reverb. Temple: shakuhachi-style flute (breaths of 1-3 long notes, bends up into pitch, head-shake vibrato), the wooden fish on the beat, the chant drone (monks on a low om), singing bowls struck and sung on scale notes, the great bell on the root, far wind chimes; In, Yo and Hirajoshi scales, ~60 BPM, a long reverb. Arctic: glass harmonica, wind across the ice with a thin whistle on a scale note, lake ice singing as it cracks (falling chirps landing on scale notes, echoing), deep booms of the ice settling, wolves now and then howling a chord in the scale; Lydian, pentatonic, whole tone, slow, vast reverb. Mountain: hammered dulcimer; birds all the time on scale notes (chickadees, a cuckoo, warblers, robins, a woodpecker now and then), aspen leaves rustling, a brook, cowbells on the pasture, an alphorn on the root's overtones echoing off the peaks; bright summer scales, ~88 BPM, open air. Carnival: steel pan (long notes rolled) over the samba beat (surdos, caixa, tamborim, agogô bells on the scale, ganzá, the whistle and repique call every 8 bars, the crowd cheering at the peaks); bright major scales, ~120 BPM, a dry room. Celtic: tin whistle (cuts and slides) and fiddle taking turns, the melody in jig triplets over a bodhrán in 6/8; major, Mixolydian, Dorian, ~116 BPM, the key lifting a step now and then. Night drive: a big saw lead with a fifth riding on it, gliding; the synthwave beat (four on the floor, gated snare, 16th arpeggios of the chord into the echo, pumping bass), the Juno pad; minor colours, ~112 BPM. New wave: DX7 electric piano, the new wave beat with synth bass, the Juno pad, bright scales. India: the sitar playing a raga over the tanpura and the tabla; the raga is the one for the time of day on your clock (Bhairav at dawn, Bilawal in the morning, Todi late morning, Bhimpalasi in the afternoon, Yaman in the evening, Bageshri at night, Darbari late at night, Malkauns after midnight), tuned in cents (measured values where they exist), and it holds until the clock moves into the next one; for Malkauns and Bageshri, which have no Pa, the tanpura tunes its first string to Ma. Gamelan: the bonang (the tuned gong) on the line; slendro most, pelog in its bem and barang groups, sometimes all seven; the gamelan beat in lancaran form: each gongan (cycle) of 16 beats has its balungan, a core melody ending on the home note (a new one every 2-3 cycles), played by the saron, with the peking an octave up playing each note twice, the next one early; the kethuk on the odd beats, the kempul on 6, 10 and 14, the kenong every 4th and the gong ageng on 16 strike the balungan's own notes; the kendhang (dhung, tung, tak, dhang) keeps time and fills into each gong. Irama: calm settles into dadi, the balungan at half speed and the peking and kendhang twice as dense against it; tension returns to lancar; a change comes only at the gong, after a kendhang fill. ~80 BPM. Fire circle: kalimba and a wooden flute taking turns; the circle beat (dunun, two djembes, an udu on the scale, clap sticks, shaker, claps; players join and drop out every 4 bars, more as tension rises, a lead djembe roll into every 4th bar, “hey!” at the peaks); the didgeridoo drone; the fire's low roar, a pop now and then, a log settling, crickets chirping on high scale notes, the circle humming the root and fifth at the strong moments; pentatonics, Dorian, Mixolydian, ~100 BPM, an outdoor room. Picking one sets its beat and drone; change them after and the world stays. WANDER drifts from world to world." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>WORLD</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end" }}>
                {[["off", "off"], ...Object.entries(WORLDS).map(([w, d]) => [w, d.label])].map(([v, l]) => (
                  <button key={v} title={WORLDS[v]?.tip ?? "No world: your own choice of sound, beat and drone"} onClick={() => chooseWorld(v)} style={{
                    background: world === v ? K.a : K.bg3,
                    color: world === v ? "#000" : K.txt,
                    border: `1px solid ${world === v ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 8px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: world === v ? 600 : 400,
                  }}>{l}</button>
                ))}
                <button onClick={() => { const on = !worldWander; setWorldWander(on); if (on && world === "off") { const ks = Object.keys(WORLDS); chooseWorld(ks[Math.floor(Math.random() * ks.length)]); } if (on) setWorldWander(true); }} title="Wander: under Auto, drift from world to world, a few minutes in each. Calm leans to the ocean and the desert, tension to new wave." style={{
                  background: worldWander ? K.a : K.bg3, color: worldWander ? "#000" : K.txt,
                  border: `1px solid ${worldWander ? K.a : K.br}`, borderRadius: 3, padding: "3px 8px",
                  fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: worldWander ? 600 : 400,
                }}>wander</button>
              </div>
            </div>
            {!(world === "thunder" && weatherBrain !== "off") && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
                <span title={EEG_HINT} style={{ color: eegData?.connected ? "#5fd08a" : K.t2, fontSize: 9, cursor: "help" }}>
                  {eegData?.connected ? "headband on: the thunderstorm's weather can follow your mind" : <>EEG headband? Muse via <a href={BERM_URL} target="_blank" rel="noopener" style={{ color: K.a }}>BERM Bridge</a> drives the thunderstorm</>}
                </span>
                <button onClick={() => { chooseWorld("thunder"); setWeatherBrain("calm"); }} title={EEG_HINT} style={{
                  marginLeft: "auto", background: K.bg3, color: K.txt, border: `1px solid ${K.br}`, borderRadius: 3, padding: "3px 8px",
                  fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                }}>try it</button>
              </div>
            )}
            {world === "thunder" && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
                <span title={WEATHER_TIP} style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>WEATHER</span>
                {weatherBrain !== "off" && <span style={{ color: eegData?.connected ? "#5fd08a" : K.t2, fontSize: 9 }}>{eegData?.connected ? "headband on" : <>no headband (<a href={BERM_URL} target="_blank" rel="noopener" style={{ color: K.a }}>BERM Bridge</a>)</>}</span>}
                <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end", minWidth: 0 }}>
                  {WEATHER_BRAIN.map(([v, l]) => (
                    <button key={v} onClick={() => setWeatherBrain(v)} title={WEATHER_TIP} style={{
                      background: weatherBrain === v ? K.a : K.bg3, color: weatherBrain === v ? "#000" : K.txt,
                      border: `1px solid ${weatherBrain === v ? K.a : K.br}`, borderRadius: 3, padding: "3px 8px",
                      fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: weatherBrain === v ? 600 : 400,
                    }}>{l}</button>
                  ))}
                </div>
              </div>
            )}
            {/* Beat — sampled breakbeat under everything */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <span title="A sampled drum beat (LinnDrum) under the music, compressed for punch, snare in the reverb. Break = big-beat breakbeat with ghost notes. Drive = busier kick, 16th hats. Heavy = half-time slam. Fusion = a session-player groove in the Shrapnel-era fusion style: syncopated kick, ghost notes, ride instead of hats, linear tom fills, accents that follow GROUPS across the bar line, cross-stick when it's calm. Downtempo = a laid-back, swung '90s downtempo groove (think Enigma, Deep Forest): big room snare, clap, shaker, tambourine, congas, no crash. Hand = no kit: congas, shaker and tambourine over a low tom pulse. Brushes = very soft: a shaker swirl, cross-stick taps on 2 and 4, a feathered kick; made for sleep (in Endless, the beat comes and goes on its own). New wave = 1980s LinnDrum: kick on 1 and 3, a huge gated-reverb snare with clap on 2 and 4, 16th hats, a tom run every 8th bar, and a pulsing 8th-note synth bass on the chord roots (I-vi-IV-V and friends). Desert = a sparse daf/bendir: a deep dum, crisp rim teks, barely-there jingles. Gamelan = Javanese gamelan in a 16-beat cycle (lancaran): the saron and peking playing a core melody, the kethuk, kempul, kenong and gong ageng on its notes, the kendhang drum, and irama dadi (half speed, twice as dense) when calm. Makam = a Turkish darbuka (düm, tek, ka) with a daf on the one, playing usuls: Düyek, Sofyan, Semai, Aksak (9/8, 2+2+2+3) and Curcuna (10/8, 3+2+2+3); busier when tense, a roll every 4th cycle; in the Makam journey each section picks its usul. Jungle = log drums tuned to the scale in a 3-3-2, shaker, deep congas. Temple = the wooden fish on the beat, a small bowl every 8 bars. Samba = surdos, caixa, tamborim, agogô bells tuned to the scale, ganzá, the whistle and repique every 8 bars. Jig = a bodhrán in 6/8. Synthwave = four on the floor, gated snare, 16th hats, 16th arpeggios and pumping bass on the chords. Fire circle = hand drums in a circle (dunun, djembes, udu, clap sticks, shaker, claps), players joining as tension rises. Tabla = teental, one stroke per 16th (8 a second at 120 BPM, the alpha-rate tabla from Jean Millay's story), the dayan tuned to the scale's root, a tihai into every 8th bar, and tarang bars where the dayan plays the scale. (New wave, desert, jungle and shaman are the beats of their WORLDs, but play under anything.) Shaman = a deep frame drum's steady pulse with a heartbeat lead-in and softly jingling pendants, doubling to 8ths as tension rises, a roll into every 4th bar. Downtempo and hand play half-time above 120 BPM, and Auto only switches between styles of the same kind, unless WANDER is on: then it roams every style (calm leans to brushes, hand and shaman, tension to the kit grooves); the WORLD, if one is on, keeps its lead. Fill every 4th bar, crash every 16. Plays half-time above 160 BPM. With the orchestra on, tension doubles the hats and adds kicks." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, flexShrink: 0, cursor: "help" }}>BEAT</span>
              <div style={{ display: "flex", gap: 3, marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end" }}>
                {["off", "break", "drive", "heavy", "fusion", "downtempo", "hand", "tabla", "brushes", "shaman", "desert", "makam", "gamelan", "jungle", "temple", "samba", "jig", "circle", "newwave", "synthwave"].map(v => (
                  <button key={v} onClick={() => { setBeatStyle(v); if (v !== "off") getKit(getCtx()); }} style={{
                    background: beatStyle === v ? K.a : K.bg3,
                    color: beatStyle === v ? "#000" : K.txt,
                    border: `1px solid ${beatStyle === v ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 8px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: beatStyle === v ? 600 : 400,
                  }}>{v}</button>
                ))}
                <button onClick={() => setBeatWander(w => !w)} title="Wander: under Auto, the beat roams across every style instead of staying in one family. Calm leans to brushes, hand drums and shaman; tension to breakbeat, drive and heavy." style={{
                  background: beatWander ? K.a : K.bg3, color: beatWander ? "#000" : K.txt,
                  border: `1px solid ${beatWander ? K.a : K.br}`, borderRadius: 3, padding: "3px 8px",
                  fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: beatWander ? 600 : 400,
                }}>wander</button>
              </div>
            </div>
            {/* Rhythm — only applies in arpeggio mode */}
            <div style={{ marginBottom: 8, opacity: melMode || grouping ? 0.35 : 1, transition: "opacity .2s" }}>
              <div title="Arpeggio rhythm pattern. Even = straight quarters. Swing = long-short. Gallop = short-short-long. Waltz = 3/4 feel. Clave = son clave." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, marginBottom: 5, cursor: "help" }}>RHYTHM</div>
              <div style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
                {[
                  { l: "even",   v: "even" },
                  { l: "swing",  v: "swing" },
                  { l: "gallop", v: "gallop" },
                  { l: "waltz",  v: "waltz" },
                  { l: "clave",  v: "clave" },
                ].map(opt => (
                  <button key={opt.v} onClick={() => setRhythm(opt.v)} style={{
                    background: rhythm === opt.v ? K.a : K.bg3,
                    color: rhythm === opt.v ? "#000" : K.txt,
                    border: `1px solid ${rhythm === opt.v ? K.a : K.br}`,
                    borderRadius: 3, padding: "3px 7px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                  }}>{opt.l}</button>
                ))}
              </div>
            </div>
            {/* Chord voicing */}
            <div style={{ marginBottom: 2 }}>
              <div title="Chord voicing: off, power (root+5th), sus2 (root+2nd+5th), sus4 (root+4th+5th), triad, 7th, all (whole scale). Sus chords use real intervals and leave out any note the scale doesn't have. Notes strum with a slight delay." style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, marginBottom: 5, cursor: "help" }}>CHORD</div>
              <div style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
                {[
                  { l: "off",   v: "off" },
                  { l: "power", v: "power" },
                  { l: "sus2",  v: "sus2" },
                  { l: "sus4",  v: "sus4" },
                  { l: "triad", v: "triad" },
                  { l: "7th",   v: "7th" },
                  { l: "all",   v: "all" },
                  { l: "rand",  v: "rand" },
                ].map(opt => (
                  <button key={opt.v} onClick={() => setChordVoice(opt.v)} style={{
                    background: chordVoice === opt.v ? K.a : K.bg3,
                    color: chordVoice === opt.v ? "#000" : K.txt,
                    border: `1px solid ${chordVoice === opt.v ? K.a : K.br}`,
                    borderRadius: 3, padding: "4px 7px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit",
                    fontWeight: chordVoice === opt.v ? 600 : 400,
                    transition: "all .15s",
                  }}>{opt.l}</button>
                ))}
              </div>
              {sel && SUS_INTERVAL[chordVoice] && (() => {
                const { full, n } = susCoverage(sel.pattern, chordVoice);
                return full < n && (
                  <div style={{ color: K.t2, fontSize: 9, marginTop: 5, lineHeight: 1.4 }}>
                    {full === 0 ? `No full ${chordVoice} in this scale` : `Full ${chordVoice} on ${full} of ${n} notes`}: the rest play only the notes the scale has
                  </div>
                );
              })()}
            </div>
          </Sec>

          {/* Scale info */}
          <div style={{ flex: "1 0 auto", padding: "14px 14px" }}>
            {sel ? (
              <>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 3 }}>
                  {selName && (
                    <div style={{ fontFamily: "'Trebuchet MS', 'Gill Sans', 'Century Gothic', sans-serif", fontSize: 15, fontWeight: 700, color: K.a, letterSpacing: 0.5 }}>
                      {selName}
                    </div>
                  )}
                  <button onClick={handlePin} title="Pin for A/B comparison" style={{
                    background: onPinned ? K.ag : "none", border: `1px solid ${onPinned ? K.a : K.br}`,
                    color: onPinned ? K.a : K.t2, borderRadius: 3, padding: "1px 6px",
                    fontSize: 9, cursor: "pointer", fontFamily: "inherit", letterSpacing: 0.5, flexShrink: 0,
                  }}>⊿ {onPinned ? "pinned" : "pin"}</button>
                </div>
                <div style={{ color: K.t1, fontSize: 11, marginBottom: pinnedScale ? 8 : 14, opacity: 0.75, letterSpacing: 0.5 }}>
                  {keyCents ? S24.noteName(rootIdx + keyCents / 100, 0, keySys) : ROOTS[rootIdx]}{spiralPos ? ` (fifth ${spiralPos} of 360)` : ""} · {selNotes.join("  ")}
                </div>

                {/* A/B comparison panel */}
                {pinnedScale && (() => {
                  const aName = prePinSel ? (KNOWN[prePinSel.pattern] || customNames[prePinSel.pattern] || prePinSel.id) : "—";
                  const bName = KNOWN[pinnedScale.pattern] || customNames[pinnedScale.pattern] || pinnedScale.id;
                  return (
                    <div style={{ display: "flex", border: `1px solid ${K.br}`, borderRadius: 4, marginBottom: 14, overflow: "hidden" }}>
                      {[{side: "a", name: aName, target: prePinSel}, {side: "b", name: bName, target: pinnedScale}].map(({side, name, target}) => {
                        const isActive = onPinned ? side === "b" : side === "a";
                        return (
                          <button key={side} onClick={handleABToggle} disabled={!target}
                            style={{
                              flex: 1, background: isActive ? K.ag : "transparent",
                              color: isActive ? K.a : target ? K.txt : K.t2,
                              border: "none", borderRight: side === "a" ? `1px solid ${K.br}` : "none",
                              padding: "5px 8px", fontSize: 9, cursor: target ? "pointer" : "default",
                              fontFamily: "inherit", fontWeight: isActive ? 600 : 400, textAlign: "left",
                            }}>
                            <div style={{ fontSize: 8, letterSpacing: 2, opacity: 0.6, marginBottom: 1 }}>{side.toUpperCase()}{isActive ? " ▶" : ""}</div>
                            <div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name}</div>
                          </button>
                        );
                      })}
                      <button onClick={handleUnpin} title="Clear A/B" style={{
                        background: "none", border: "none", borderLeft: `1px solid ${K.br}`,
                        color: K.t2, cursor: "pointer", fontSize: 14, padding: "0 9px", flexShrink: 0,
                      }}>×</button>
                    </div>
                  );
                })()}

                <Lbl K={K}>INTERVALS</Lbl>
                <div style={{ color: K.a, fontSize: 14, letterSpacing: 3, fontWeight: 500, marginBottom: 14 }}>
                  {selIvs.join(" - ")}
                </div>

                <Lbl K={K}>BINARY PATTERN</Lbl>
                <div style={{ color: K.t2, fontSize: 10, letterSpacing: S24.isMicro(sel.pattern) ? 0.5 : 2, marginBottom: 2 }}>{S24.toBin12(sel.pattern) ?? toBin(sel.pattern)}</div>
                <div style={{ color: K.t2, fontSize: 9, opacity: 0.6, marginBottom: 14 }}>{S24.isTurk(sel.pattern) ? "steps in commas, 53 per octave" : S24.isByz(sel.pattern) ? "steps in moria, 72 per octave" : S24.isExact(sel.pattern) ? "steps in cents" : <>decimal {S24.down24(sel.pattern) ?? sel.pattern}{S24.isMicro(sel.pattern) ? " (24-step)" : ""}</>} · brightness {bright(sel.pattern)}</div>

                <Lbl K={K}>KEYBOARD</Lbl>
                <Piano active={selSemis} playing={playing} K={K} />
                <div style={{ display: "flex", marginTop: 5, marginBottom: 16 }}>
                  {CHROMATIC.map((n, i) => (
                    <span key={i} style={{ color: selSemis.has(i) ? K.a : K.t2 + "35", fontSize: 8, width: `${100 / 12}%`, textAlign: "center" }}>{n}</span>
                  ))}
                </div>

                {/* Octave reference */}
                <Lbl K={K}>ALL OCTAVES</Lbl>
                <div style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
                  {selNotes.map((n, i) => (
                    <span key={i} style={{ background: K.bg3, border: `1px solid ${K.br}`, color: K.a, padding: "3px 7px", borderRadius: 3, fontSize: 10 }}>{n}</span>
                  ))}
                </div>
              </>
            ) : (
              <div style={{ color: K.t2, fontSize: 11, lineHeight: 1.8 }}>
                <div style={{ color: K.t1, fontSize: 13, fontWeight: 600, marginBottom: 16, letterSpacing: 0.5 }}>
                  Pick a scale to get started.
                </div>
                {[
                  { step: "1", text: "Click any scale in the left panel — try the Heptatonic group for familiar sounds like Dorian or Lydian." },
                  { step: "2", text: "Hit ▶ Play to arpeggiate through it, or ● Drone for a sustained root tone." },
                  { step: "3", text: "Try ⟲ Auto to explore automatically, or ★ Claude Demo for AI-guided exploration with live commentary." },
                ].map(({ step, text }) => (
                  <div key={step} style={{ display: "flex", gap: 10, marginBottom: 14 }}>
                    <div style={{
                      width: 20, height: 20, borderRadius: "50%", background: K.ag,
                      border: `1px solid ${K.a}`, color: K.a, fontSize: 9, fontWeight: 700,
                      display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 1,
                    }}>{step}</div>
                    <div style={{ fontSize: 10, lineHeight: 1.7 }}>{text}</div>
                  </div>
                ))}
                <button onClick={() => setShowWelcome(true)} style={{
                  marginTop: 6, background: "none", border: `1px solid ${K.br}`,
                  color: K.t2, borderRadius: 3, padding: "4px 10px",
                  fontSize: 9, cursor: "pointer", fontFamily: "inherit", letterSpacing: 1,
                }}>show intro again</button>
              </div>
            )}
          </div>
        </div>

      </div>

      {/* ── Floating chat panel ── */}
      {demoOn && chatOpen && (
        <div style={{
          position: "fixed", bottom: 24, right: 24, width: 320, zIndex: 500,
          background: K.bg2, border: `1px solid ${K.a}`, borderRadius: 6,
          boxShadow: "0 8px 32px rgba(0,0,0,0.6)",
          display: "flex", flexDirection: "column",
        }}>
          <div style={{ display: "flex", alignItems: "center", padding: "8px 12px", borderBottom: `1px solid ${K.br}`, flexShrink: 0 }}>
            <span style={{ color: K.a, fontSize: 9, letterSpacing: 2, fontWeight: 600 }}>★ CLAUDE CHAT</span>
            <button onClick={() => setChatOpen(false)} style={{
              marginLeft: "auto", background: "none", border: "none",
              color: K.t2, cursor: "pointer", fontSize: 16, lineHeight: 1, padding: "0 2px",
            }}>×</button>
          </div>
          <div ref={chatScrollRef} style={{ overflowY: "auto", padding: "10px 12px", maxHeight: 280, minHeight: 60 }}>
            {chatLog.length === 0 ? (
              <div style={{ color: K.t2, fontSize: 10, fontStyle: "italic" }}>Say something to Claude…</div>
            ) : chatLog.map((msg, i) => (
              <div key={msg.ts} style={{ marginBottom: i < chatLog.length - 1 ? 8 : 0, textAlign: msg.role === "user" ? "right" : "left" }}>
                <span style={{
                  display: "inline-block", maxWidth: "85%",
                  background: msg.role === "user" ? K.a + "22" : K.bg3,
                  border: `1px solid ${msg.role === "user" ? K.a + "44" : K.br}`,
                  color: msg.role === "user" ? K.a : K.t1,
                  borderRadius: 4, padding: "5px 9px", fontSize: 10, lineHeight: 1.5,
                }}>{msg.text}</span>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 6, padding: "8px 10px", borderTop: `1px solid ${K.br}`, flexShrink: 0 }}>
            <input
              autoFocus
              value={chatInput}
              onChange={e => setChatInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter" && chatInput.trim()) {
                  const msg = chatInput.trim();
                  setChatLog(prev => [...prev, { role: "user", text: msg, ts: Date.now() }].slice(-40));
                  pendingUserMsgRef.current = msg;
                  setChatInput("");
                  callClaudeNowRef.current?.();
                }
              }}
              placeholder="say something…"
              style={{
                flex: 1, background: K.bg3, border: `1px solid ${K.br}`,
                color: K.txt, padding: "6px 8px", borderRadius: 3,
                fontFamily: "inherit", fontSize: 10, outline: "none",
              }}
            />
            <button onClick={() => {
              if (!chatInput.trim()) return;
              const msg = chatInput.trim();
              setChatLog(prev => [...prev, { role: "user", text: msg, ts: Date.now() }].slice(-40));
              pendingUserMsgRef.current = msg;
              setChatInput("");
              callClaudeNowRef.current?.();
            }} style={{
              background: K.a, border: "none", color: "#000",
              borderRadius: 3, padding: "6px 12px",
              fontSize: 13, cursor: "pointer", fontWeight: 700,
            }}>→</button>
          </div>
        </div>
      )}

      {/* ── Auto/Demo control locks modal ── */}
      {showAutoLocks && (
        <div onClick={() => setShowAutoLocks(false)} style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 600,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <div onClick={e => e.stopPropagation()} style={{
            background: K.bg2, border: `1px solid ${K.br}`, borderRadius: 6,
            padding: "20px 24px", minWidth: 320, maxWidth: 420,
            fontFamily: "inherit", boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <span style={{ color: K.a, fontSize: 10, letterSpacing: 2, fontWeight: 600 }}>AUTO / DEMO CONTROLS</span>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button onClick={() => setAutoLocks(Object.fromEntries(Object.keys(AUTO_LOCKS_DEFAULT).map(k => [k, true])))}
                  style={{ background: "none", border: `1px solid ${K.br}`, color: K.t2, borderRadius: 3, padding: "2px 7px", fontSize: 9, cursor: "pointer", fontFamily: "inherit" }}>all on</button>
                <button onClick={() => setAutoLocks(Object.fromEntries(Object.keys(AUTO_LOCKS_DEFAULT).map(k => [k, false])))}
                  style={{ background: "none", border: `1px solid ${K.br}`, color: K.t2, borderRadius: 3, padding: "2px 7px", fontSize: 9, cursor: "pointer", fontFamily: "inherit" }}>all off</button>
                <button onClick={() => setShowAutoLocks(false)}
                  style={{ background: "none", border: "none", color: K.t2, fontSize: 16, cursor: "pointer", padding: "0 4px", lineHeight: 1 }}>×</button>
              </div>
            </div>
            <div style={{ marginBottom: 14 }}>
              <div title="Which scales Auto and Claude choose from" style={{ color: K.lbl, fontSize: 9, letterSpacing: 2, marginBottom: 7, cursor: "help" }}>SCALES</div>
              <div style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
                {SCALE_POOLS.map(opt => {
                  const on = scalePoolOn(opt.v);
                  return (
                    <button key={String(opt.v)} title={opt.v === "sus" ? SUS_POOL_TIP : undefined} onClick={() => chooseScalePool(opt.v)} style={{
                      background: on ? K.a : K.bg3, color: on ? "#000" : K.txt,
                      border: `1px solid ${on ? K.a : K.br}`, borderRadius: 3, padding: "3px 6px",
                      fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: on ? 600 : 400,
                    }}>{opt.l}</button>
                  );
                })}
              </div>
            </div>
            <div style={{ marginBottom: 14 }}>
              <div title="Give Auto a destination: dawn = dark to bright, dusk = bright to dark, descent = down into the dark and back up, storm = calm, storm, calm, rise = an epic build to a bright peak. Starts when Auto starts (or right away if it's running)." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, marginBottom: 6, cursor: "help" }}>JOURNEY</div>
              <div style={{ display: "flex", gap: 3, flexWrap: "wrap", marginBottom: 6 }}>
                {["off", ...Object.keys(JOURNEYS)].map(v => (
                  <button key={v} title={JOURNEYS[v]?.tip} onClick={() => setJourney(v)} style={{
                      background: journey === v ? K.a : K.bg3, color: journey === v ? "#000" : K.txt,
                      border: `1px solid ${journey === v ? K.a : K.br}`, borderRadius: 3, padding: "3px 6px",
                      fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: journey === v ? 600 : 400,
                    }}>{v}</button>
                ))}
              </div>
              {journey !== "off" && journey !== "endless" && (
                <div style={{ display: "flex", gap: 3, alignItems: "center" }}>
                  <span style={{ color: K.t2, fontSize: 9, letterSpacing: 2, marginRight: 4 }}>LENGTH</span>
                  {JOURNEY_MINS.map(m => (
                    <button key={m} onClick={() => setJourneyMins(m)} style={{
                      background: journeyMins === m ? K.a : K.bg3, color: journeyMins === m ? "#000" : K.txt,
                      border: `1px solid ${journeyMins === m ? K.a : K.br}`, borderRadius: 3, padding: "3px 6px",
                      fontSize: 9, cursor: "pointer", fontFamily: "inherit", fontWeight: journeyMins === m ? 600 : 400,
                    }}>{m}m</button>
                  ))}
                </div>
              )}
            </div>
            <div style={{ marginBottom: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span title="How hard it is to hear where Auto's changes happen. 0 = everything changes together on each pick, as before. Higher: each setting changes at its own moment between picks, fewer change per pick, reverb/delay/drone levels glide, the sound crossfade stretches to 12 s, scales morph note by note at half speed, the drone fades in and out, and the beat fades (sometimes resting for a while and fading back in) instead of cutting." style={{ color: K.t2, fontSize: 9, letterSpacing: 2, cursor: "help", flexShrink: 0 }}>SMOOTH</span>
                <input type="range" min={0} max={100} step={5} value={Math.round(smooth * 100)}
                  onChange={e => setSmooth(+e.target.value / 100)}
                  style={{ flex: 1, accentColor: K.a, cursor: "pointer" }} />
                <span style={{ color: K.txt, fontSize: 9, minWidth: 28, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{Math.round(smooth * 100)}%</span>
              </div>
            </div>
            <p style={{ color: K.t2, fontSize: 9, margin: "0 0 14px", lineHeight: 1.5 }}>
              Check to allow Auto / Demo to change that setting. Uncheck to keep your current value.
            </p>
            {[
              { label: "PLAYBACK", items: [
                { key: "sound",     label: "Instrument / Wave" },
                { key: "tuning",    label: "Tuning" },
                { key: "beat",      label: "Beat Style" },
                { key: "bpm",       label: "BPM" },
                { key: "reverb",    label: "Reverb" },
                { key: "delay",     label: "Delay" },
                { key: "delayTime", label: "Delay Time" },
                { key: "sustain",   label: "Sustain" },
                { key: "rootNote",  label: "Key Changes" },
              ]},
              { label: "ARPEGGIO / MELODY", items: [
                { key: "rhythm",     label: "Rhythm" },
                { key: "arpDir",     label: "Arp Direction" },
                { key: "grouping",   label: "Groups" },
                { key: "chordVoice", label: "Chord Voicing" },
                { key: "melMode",    label: "Melody Mode" },
              ]},
              { label: "DRONE", items: [
                { key: "droneOn",   label: "Drone On/Off" },
                { key: "droneVol",  label: "Drone Volume" },
                { key: "droneOct",  label: "Drone Octave" },
                { key: "droneWave", label: "Drone Type" },
                { key: "jet",       label: "Jet (The Wait)" },
              ]},
            ].map(group => (
              <div key={group.label} style={{ marginBottom: 14 }}>
                <div style={{ color: K.t2, fontSize: 9, letterSpacing: 2, marginBottom: 6 }}>{group.label}</div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "5px 12px" }}>
                  {group.items.map(({ key, label, demoOnly }) => (
                    <label key={key} style={{ display: "flex", alignItems: "center", gap: 7, cursor: "pointer" }}>
                      <input type="checkbox" checked={!!autoLocks[key]}
                        onChange={e => setAutoLocks(prev => ({ ...prev, [key]: e.target.checked }))}
                        style={{ accentColor: K.a, cursor: "pointer" }}
                      />
                      <span style={{ color: autoLocks[key] ? K.txt : K.t2, fontSize: 10 }}>{label}</span>
                      {demoOnly && <span style={{ color: K.t2, fontSize: 9, opacity: 0.6 }}>demo</span>}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

    </div>
  );
}
