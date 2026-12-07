/* Cinematic hits: the trailer sounds, synthesised live in Web Audio, no samples.

   boom   — the low hit: a sine diving from ~4× the root down to the root
            (sub-bass), a short noise click for the impact, a long dark tail.
   braam  — the big brassy blast: detuned sawtooth stacks on the root, fifth
            and octave (plus the scale's 3rd), low, through a low-pass that
            opens hard and closes slowly, so it snarls then darkens.
   riser  — the build: noise and a pitch climbing over `secs`, getting louder
            and brighter, ending in a boom. Courage: fast upward motion.
   downer — the reverse: pitch and noise falling away into the dark. Fear:
            fast downward motion.

   Everything goes through one bus with its own long dark hall and a limiter,
   so the hits are big but can't spike. `out` is where the bus lands
   (Chloe's master). The bus is cached per AudioContext. */

function hallIR(ac, secs = 5.5) {
  const sr = ac.sampleRate, n = Math.floor(sr * secs), buf = ac.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0, e2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n, a = 0.6 + 0.38 * t;          // darkens as it decays
      lp = a * lp + (1 - a) * (Math.random() * 2 - 1);
      d[i] = lp * Math.pow(1 - t, 2.2) * (i < sr * 0.03 ? i / (sr * 0.03) : 1);
      e2 += d[i] * d[i];
    }
    const k = 1 / Math.sqrt(e2 / sr * 2 || 1);
    for (let i = 0; i < n; i++) d[i] *= k;
  }
  return buf;
}

function noiseBuf(ac, secs = 2) {
  const n = Math.floor(ac.sampleRate * secs), b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

export function cineBus(ac, out) {
  if (ac.__cine) return ac.__cine;
  const input = ac.createGain(); input.gain.value = 1;
  const vol = ac.createGain(); vol.gain.value = 0.5;   // safe default: these are loud
  const lim = ac.createDynamicsCompressor();
  lim.threshold.value = -10; lim.knee.value = 3; lim.ratio.value = 12;
  lim.attack.value = 0.003; lim.release.value = 0.25;
  // A high-pass at 25 Hz: below that is felt, not heard, and only eats headroom
  const hp = ac.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 25; hp.Q.value = 0.7;
  const hall = ac.createConvolver(); hall.buffer = hallIR(ac);
  const send = ac.createGain(); send.gain.value = 0.45;
  input.connect(hp); hp.connect(lim);
  input.connect(send); send.connect(hall); hall.connect(lim);
  lim.connect(vol); vol.connect(out);
  ac.__cine = { input, vol, noise: noiseBuf(ac) };
  return ac.__cine;
}

const env = (g, t, peak, a, d, end = 0.0001) => {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(end, t + a + d);
};

/* root: Hz of the low root (aim for 30-60 Hz). vel 0..1. */
export function boom(ac, bus, root, vel = 0.8, when = 0) {
  const t = Math.max(ac.currentTime, when) + 0.01;
  // Sub: pitch dive 4× → 1× over ~0.35 s, long body
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(root * 4, t);
  o.frequency.exponentialRampToValueAtTime(root * 1.15, t + 0.12);
  o.frequency.exponentialRampToValueAtTime(root, t + 0.6);
  env(g, t, 0.9 * vel, 0.004, 3.2);
  // A touch of soft saturation on the sub so small speakers hear the hit
  const sh = ac.createWaveShaper(), c = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; c[i] = Math.tanh(2.2 * x) / Math.tanh(2.2); }
  sh.curve = c;
  o.connect(sh); sh.connect(g); g.connect(bus.input);
  o.start(t); o.stop(t + 3.4);
  // Impact: band-passed noise click
  const n = ac.createBufferSource(), nf = ac.createBiquadFilter(), ng = ac.createGain();
  n.buffer = bus.noise; nf.type = "lowpass"; nf.frequency.setValueAtTime(3500, t); nf.frequency.exponentialRampToValueAtTime(200, t + 0.25);
  env(ng, t, 0.35 * vel, 0.002, 0.4);
  n.connect(nf); nf.connect(ng); ng.connect(bus.input);
  n.start(t); n.stop(t + 0.5);
}

/* freqs: the chord's notes in Hz (low: root ~55-110 Hz). secs: length. */
export function braam(ac, bus, freqs, vel = 0.7, secs = 3.5, when = 0) {
  const t = Math.max(ac.currentTime, when) + 0.01;
  const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 4;
  lp.frequency.setValueAtTime(120, t);
  lp.frequency.exponentialRampToValueAtTime(2200, t + 0.18);    // the snarl
  lp.frequency.exponentialRampToValueAtTime(350, t + secs * 0.8); // darkening
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.5 * vel, t + 0.08);
  g.gain.setTargetAtTime(0.32 * vel, t + 0.3, 0.6);
  g.gain.setTargetAtTime(0.0001, t + secs - 0.6, 0.25);
  lp.connect(g); g.connect(bus.input);
  const per = 1 / Math.sqrt(freqs.length * 3);
  for (const f of freqs) for (const det of [-9, 0, 8]) {
    const o = ac.createOscillator(), og = ac.createGain();
    o.type = "sawtooth"; o.frequency.value = f; o.detune.value = det + (Math.random() - 0.5) * 3;
    og.gain.value = per;
    o.connect(og); og.connect(lp);
    o.start(t); o.stop(t + secs + 0.5);
  }
  boom(ac, bus, freqs[0] / 2, vel * 0.7, t);
}

/* A climb over `secs`: noise sweep plus a rising tone from root up 2 octaves,
   ending in a boom on the root. Returns the time the boom lands. */
export function riser(ac, bus, root, vel = 0.7, secs = 6, when = 0) {
  const t = Math.max(ac.currentTime, when) + 0.01, end = t + secs;
  const n = ac.createBufferSource(), bp = ac.createBiquadFilter(), ng = ac.createGain();
  n.buffer = bus.noise; n.loop = true;
  bp.type = "bandpass"; bp.Q.value = 2.5;
  bp.frequency.setValueAtTime(300, t); bp.frequency.exponentialRampToValueAtTime(7000, end);
  ng.gain.setValueAtTime(0.0001, t); ng.gain.exponentialRampToValueAtTime(0.35 * vel, end - 0.02);
  ng.gain.linearRampToValueAtTime(0, end + 0.02);   // cut dead: the silence before the hit
  n.connect(bp); bp.connect(ng); ng.connect(bus.input);
  n.start(t); n.stop(end + 0.1);
  // Rising tone: two detuned saws, pitch climbing two octaves
  const lp = ac.createBiquadFilter(), tg = ac.createGain();
  lp.type = "lowpass"; lp.Q.value = 6;
  lp.frequency.setValueAtTime(400, t); lp.frequency.exponentialRampToValueAtTime(5000, end);
  tg.gain.setValueAtTime(0.0001, t); tg.gain.exponentialRampToValueAtTime(0.18 * vel, end - 0.02);
  tg.gain.linearRampToValueAtTime(0, end + 0.02);
  lp.connect(tg); tg.connect(bus.input);
  for (const det of [-12, 12]) {
    const o = ac.createOscillator();
    o.type = "sawtooth"; o.detune.value = det;
    o.frequency.setValueAtTime(root * 2, t); o.frequency.exponentialRampToValueAtTime(root * 8, end);
    o.connect(lp); o.start(t); o.stop(end + 0.1);
  }
  boom(ac, bus, root, vel, end + 0.12);   // a breath of silence, then the hit
  return end + 0.12;
}

/* Falling away: pitch dropping three octaves, noise closing down, fading. */
export function downer(ac, bus, root, vel = 0.7, secs = 3, when = 0) {
  const t = Math.max(ac.currentTime, when) + 0.01, end = t + secs;
  const o = ac.createOscillator(), o2 = ac.createOscillator(), lp = ac.createBiquadFilter(), g = ac.createGain();
  o.type = "sawtooth"; o2.type = "sine";
  o.frequency.setValueAtTime(root * 8, t); o.frequency.exponentialRampToValueAtTime(root, end);
  o2.frequency.setValueAtTime(root * 4, t); o2.frequency.exponentialRampToValueAtTime(root / 2, end);
  lp.type = "lowpass"; lp.Q.value = 3;
  lp.frequency.setValueAtTime(4000, t); lp.frequency.exponentialRampToValueAtTime(90, end);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.4 * vel, t + 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  o.connect(lp); o2.connect(lp); lp.connect(g); g.connect(bus.input);
  o.start(t); o2.start(t); o.stop(end + 0.1); o2.stop(end + 0.1);
  const n = ac.createBufferSource(), nf = ac.createBiquadFilter(), ng = ac.createGain();
  n.buffer = bus.noise; n.loop = true;
  nf.type = "lowpass"; nf.frequency.setValueAtTime(8000, t); nf.frequency.exponentialRampToValueAtTime(150, end);
  ng.gain.setValueAtTime(0.25 * vel, t); ng.gain.exponentialRampToValueAtTime(0.0001, end);
  n.connect(nf); nf.connect(ng); ng.connect(bus.input);
  n.start(t); n.stop(end + 0.1);
}
