/* Whistled Turkish, as in Kuşköy (Giresun, on the Black Sea): Turkish speech carried
   by a whistle across valleys. The words and grammar stay Turkish; the whistle keeps
   the vowels as pitch levels and turns the consonants into glides and breaks.

   What the numbers rest on (sourced):
   - Meyer 2005, "Whistled speech: a natural phonetic description of languages"
     (Interspeech): the eight Turkish vowels are whistled in bands of decreasing pitch,
     /i/ always highest; in the most common use they group as [(i, ü, ı, u), (e, ö),
     (a, o)], centred on about 2600, 2100 and 1600 Hz. A vowel occupies about 150 Hz,
     stressed vowels sit higher in their band or last longer. In "kolay" /a/ is whistled
     higher than /o/ to keep them apart. Long-distance whistles run 100-250 Hz higher.
     Data from adult men; women and children whistle higher.
   - Meyer (same series): whistled vowels last on average 26% longer than spoken ones,
     up to about 50%, the longest at the end of a phrase.
   - Özaydın 2018 (Open Journal of Modern Linguistics 8:99-107), reviewing Meyer 2007:
     consonants are modulations of frequency and amplitude, shaped by the neighbouring
     vowels and close to the spoken second formant; when the amplitude shuts off the
     consonant is a silent gap. Whistled amplitude range under 20 dB.

   What is Chloe's (a simplified model, not a recording):
   - one pitch per vowel, interpolated inside Meyer's three bands in the order above;
   - consonant shapes by place: lips pull the pitch down, the tongue tip (t, d, n, s, l,
     r, ş, ç...) pulls it toward about 2300 Hz, the back of the mouth (k, g) follows the
     vowel's side; stops are short silences, nasals and l dips, r a quick flutter, y a
     rise toward /i/; ğ lengthens the vowel before it;
   - the timing (a vowel 200 ms, consonants 60-80 ms) and the second whistler 6%
     higher so the two voices can be told apart;
   - the dialogue itself: everyday lines written for this, not transcribed from Kuşköy. */

// Whistled pitch of each vowel (Hz, adult man, common distance)
const VOWEL = { i: 2650, "ü": 2500, "ı": 2400, u: 2250, e: 2150, "ö": 2050, a: 1700, o: 1600 };
const FRONT = new Set(["i", "ü", "e", "ö"]);
const LABIAL = new Set(["p", "b", "m", "f", "v"]);
const TIP = new Set(["t", "d", "n", "s", "z", "l", "r", "ş", "ç", "c", "j"]);
const VELAR = new Set(["k", "g", "h"]);
const STOP = new Set(["p", "b", "t", "d", "k", "g", "ç", "c"]);
const VOICELESS = new Set(["p", "t", "k", "ç"]);

/* The dialogue: two people calling across a valley, A on the left, B on the right.
   `words` is the word-by-word breakdown, suffixes split with hyphens (Turkish builds a word
   from a root and suffixes in order: gel-iyor-um = come · -ing · I).
   `w` is the line for the whistle: lowercase, a ´ after the stressed vowel (stress here
   is approximate: Turkish words mostly stress the last syllable, with exceptions). */
export const WHISTLE_LINES = [
  { who: 0, tr: "Hasan! Neredesin?", en: "Hasan! Where are you?", w: "ha´san, ne´redesin",
    words: [["Hasan", "Hasan (a name)"], ["Nerede-sin", "where · you are"]] },
  { who: 1, tr: "Fındık bahçesindeyim!", en: "I'm in the hazelnut orchard!", w: "fındı´k bahçesi´ndeyim",
    words: [["Fındık", "hazelnut"], ["Bahçe-si-nde-yim", "garden · its · in · I am"]] },
  { who: 0, tr: "Çay hazır, gel!", en: "Tea's ready, come!", w: "çay hazı´r, ge´l",
    words: [["Çay", "tea"], ["hazır", "ready"], ["gel", "come"]] },
  { who: 1, tr: "Geliyorum, bekle!", en: "I'm coming, wait!", w: "geli´yorum, be´kle",
    words: [["Gel-iyor-um", "come · -ing · I"], ["bekle", "wait"]] },
  { who: 0, tr: "İnekler nerede?", en: "Where are the cows?", w: "inekle´r ne´rede",
    words: [["İnek-ler", "cow · -s"], ["nerede", "where"]] },
  { who: 1, tr: "Derenin yanında.", en: "By the stream.", w: "dereni´n yanında´",
    words: [["Dere-nin", "stream · of"], ["Yan-ı-nda", "side · its · at (beside)"]] },
  { who: 0, tr: "Kolay gelsin!", en: "May your work go easy!", w: "kola´y ge´lsin",
    words: [["Kolay", "easy"], ["Gel-sin", "come · may it"]] },
  { who: 1, tr: "Sağ ol!", en: "Thanks!", w: "sa´ğ ol",
    words: [["Sağ", "healthy, alive"], ["ol", "be"]] },
  { who: 0, tr: "Akşam yemeği hazır.", en: "Dinner's ready.", w: "akşa´m yemeği´ hazı´r",
    words: [["Akşam", "evening"], ["Yemeğ-i", "meal · its"], ["hazır", "ready"]] },
  { who: 1, tr: "Tamam, eve dönüyorum.", en: "OK, I'm heading home.", w: "tama´m, eve´ dönü´yorum",
    words: [["Tamam", "OK"], ["Ev-e", "home · to"], ["Dön-üyor-um", "turn back · -ing · I"]] },
];

const V_MS = 200, C_MS = 70, GAP_MS = 55, COMMA_MS = 300;

/* A line → a pitch and loudness track, sampled every 5 ms: { f: Float32Array, a: Float32Array, secs } */
export function whistleTrack(w, scale = 1) {
  const s = w.toLocaleLowerCase("tr");
  // segments: { k: "v", hz, stress, final } or { k: "c", ch } or { k: "pause", ms }
  const seg = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "´") { const v = seg.findLast(x => x.k === "v"); if (v) v.stress = true; continue; }
    if (VOWEL[ch]) { seg.push({ k: "v", ch, hz: VOWEL[ch] }); continue; }
    if (ch === "ğ") { const v = seg.findLast(x => x.k === "v"); if (v) v.long = (v.long ?? 1) + 0.6; continue; }
    if (ch === "," ) { seg.push({ k: "pause", ms: COMMA_MS }); continue; }
    if (ch === " ") { seg.push({ k: "word" }); continue; }
    if (/[a-zçşöüıâîû]/.test(ch)) seg.push({ k: "c", ch: ch === "â" ? "a" : ch });
  }
  const lastV = seg.findLastIndex(x => x.k === "v");
  if (lastV >= 0) seg[lastV].final = true;
  // the vowel each consonant leans on: the next one, else the one before
  const vowelNear = (i) => {
    for (let j = i + 1; j < seg.length; j++) if (seg[j].k === "v") return seg[j];
    for (let j = i - 1; j >= 0; j--) if (seg[j].k === "v") return seg[j];
    return { ch: "a", hz: VOWEL.a };
  };
  const pts = [];   // [ms, hz, amp]
  let t = 0, hz = seg.find(x => x.k === "v")?.hz ?? 2000;
  const put = (ms, f, a) => { pts.push([t, f, a]); t += ms; hz = f; pts.push([t, f, a]); };
  for (let i = 0; i < seg.length; i++) {
    const x = seg[i];
    if (x.k === "v") {
      // stressed: higher in its band and a little longer; the end of the line held longest
      const f = x.hz + (x.stress ? 70 : 0);
      const ms = V_MS * (x.stress ? 1.15 : 1) * (x.final ? 1.8 : 1) * (x.long ?? 1);
      pts.push([t, hz, 1]);
      t += 35; pts.push([t, f, 1]);           // glide into the vowel
      if (x.final) { t += ms - 70; pts.push([t, f, 1]); t += 35; pts.push([t, f - 120, 0.6]); }   // the last vowel falls away
      else { t += ms - 35; pts.push([t, f, 1]); }
      hz = f;
    } else if (x.k === "c") {
      const v = vowelNear(i), c = x.ch;
      const locus = LABIAL.has(c) ? Math.min(hz, v.hz) - 280
        : TIP.has(c) ? 2300
        : VELAR.has(c) ? v.hz + (FRONT.has(v.ch) ? 150 : -150)
        : c === "y" ? 2700 : hz;
      if (STOP.has(c)) {
        // a silent break; the pitch jumps to where the tongue lets go
        pts.push([t, hz, 1]); t += 12; pts.push([t, locus, 0]);
        t += VOICELESS.has(c) ? GAP_MS : GAP_MS * 0.55; pts.push([t, locus, 0]);
        t += 12; pts.push([t, locus, 0.9]); hz = locus;
      } else if (c === "r") {
        // a quick flutter: three fast dips
        for (let k = 0; k < 3; k++) { put(12, locus, 0.5); put(12, locus - 120, 0.95); }
      } else if (c === "h") {
        put(C_MS * 0.6, hz, 0.45);   // breath: the whistle thins, the pitch holds
      } else {
        const a = c === "m" || c === "n" || c === "l" ? 0.55 : c === "y" || c === "v" ? 0.85 : 0.4;   // fricatives thinnest
        pts.push([t, hz, 1]); t += C_MS / 2; pts.push([t, locus, a]); t += C_MS / 2; pts.push([t, locus, a]); hz = locus;
      }
    } else if (x.k === "word") {
      pts.push([t, hz, 1]); t += 25; pts.push([t, hz, 0.7]);   // a slight dip between words
    } else if (x.k === "pause") {
      pts.push([t, hz, 1]); t += 25; pts.push([t, hz, 0]); t += x.ms; pts.push([t, hz, 0]);
    }
  }
  pts.push([t + 40, hz, 0]);
  // resample every 5 ms (linear between the points)
  const step = 5, n = Math.max(2, Math.ceil((t + 40) / step) + 1);
  const f = new Float32Array(n), a = new Float32Array(n);
  let j = 0;
  for (let k = 0; k < n; k++) {
    const ms = k * step;
    while (j < pts.length - 2 && pts[j + 1][0] <= ms) j++;
    const [t0, f0, a0] = pts[j], [t1, f1, a1] = pts[Math.min(j + 1, pts.length - 1)];
    const u = t1 > t0 ? Math.min(1, Math.max(0, (ms - t0) / (t1 - t0))) : 1;
    f[k] = (f0 + (f1 - f0) * u) * scale; a[k] = a0 + (a1 - a0) * u;
  }
  a[0] = 0; a[n - 1] = 0;
  return { f, a, secs: (n - 1) * step / 1000 };
}

/* Whistle a line at audio time t. A near-sine tone (a mouth whistle has almost no
   overtones) with a breath of noise riding the same pitch, a slight wobble, panned to
   its side, with a faint late echo from the far slope. Returns when it ends (s). */
export function whistle(ac, out, line, t, { pan = 0, scale = 1, gain = 0.22 } = {}) {
  const tr = whistleTrack(line.w, scale);
  const o = ac.createOscillator(), g = ac.createGain(), p = ac.createStereoPanner();
  const lfo = ac.createOscillator(), lg = ac.createGain();
  lfo.frequency.value = 5.2; lg.gain.value = 9;   // a small natural wobble (Hz)
  lfo.connect(lg); lg.connect(o.frequency);
  o.type = "sine";
  o.frequency.setValueAtTime(tr.f[0], t);
  o.frequency.setValueCurveAtTime(tr.f, t, tr.secs);
  g.gain.setValueAtTime(0, t);
  const amp = tr.a.map(x => x * gain);
  g.gain.setValueCurveAtTime(amp, t, tr.secs);
  // the breath: noise through a narrow band that follows the whistle
  const len = Math.ceil((tr.secs + 0.1) * ac.sampleRate), nb = ac.createBuffer(1, len, ac.sampleRate), d = nb.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const ns = ac.createBufferSource(), bp = ac.createBiquadFilter(), ng = ac.createGain();
  ns.buffer = nb; bp.type = "bandpass"; bp.Q.value = 18;
  bp.frequency.setValueAtTime(tr.f[0], t); bp.frequency.setValueCurveAtTime(tr.f, t, tr.secs);
  ng.gain.setValueAtTime(0, t); ng.gain.setValueCurveAtTime(tr.a.map(x => x * gain * 0.35), t, tr.secs);
  ns.connect(bp); bp.connect(ng); ng.connect(p);
  o.connect(g); g.connect(p);
  // the valley: the same whistle comes back softer and duller from the other side
  const dl = ac.createDelay(1), lp = ac.createBiquadFilter(), eg = ac.createGain(), ep = ac.createStereoPanner();
  dl.delayTime.value = 0.42; lp.type = "lowpass"; lp.frequency.value = 2600; eg.gain.value = 0.18; ep.pan.value = -pan * 0.6;
  p.pan.value = pan;
  p.connect(out); g.connect(dl); dl.connect(lp); lp.connect(eg); eg.connect(ep); ep.connect(out);
  const end = t + tr.secs;
  o.start(t); lfo.start(t); ns.start(t);
  o.stop(end + 0.05); lfo.stop(end + 0.05); ns.stop(end + 0.05);
  o.onended = () => setTimeout(() => { for (const n of [o, g, p, lfo, lg, ns, bp, ng, dl, lp, eg, ep]) try { n.disconnect(); } catch { /* gone */ } }, 800);
  return end;
}

/* The spoken lines: recordings made once with Piper's Turkish voice (tools/make_whistle_voice.py,
   public/whistle/, CC BY-NC-SA 4.0: see public/whistle/LICENSE.txt), so every browser hears the
   same natural voice. Line i (0-based) plays from its person's side; returns when it ends (s). */
const clips = new Map();
export function loadLine(ac, i) {
  const url = `${import.meta.env.BASE_URL}whistle/line${String(i + 1).padStart(2, "0")}.mp3`;
  if (!clips.has(url)) clips.set(url, fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
    .then(b => ac.decodeAudioData(b)).catch(e => { clips.delete(url); throw e; }));
  return clips.get(url);
}
export function speakLine(ac, out, buf, t, pan = 0) {
  const src = ac.createBufferSource(), g = ac.createGain(), p = ac.createStereoPanner();
  src.buffer = buf; g.gain.value = 0.8; p.pan.value = pan * 0.8;
  src.connect(g); g.connect(p); p.connect(out); src.start(t);
  src.onended = () => { for (const n of [src, g, p]) try { n.disconnect(); } catch { /* gone */ } };
  return t + buf.duration;
}
