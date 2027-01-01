// Tab: Chloe watches a shared tab, live. The browser's own screen-share prompt picks it
// (getDisplayMedia), so the listener grants it each time and the browser shows that it is shared.
// Four times a second the picture is read into a 64 × 36 canvas: light = mean brightness, motion =
// mean change since the last read. Each is scaled against its own recent range (which relaxes over a
// few minutes), mixed 70/30 like the Video journey, and smoothed. A sudden big change is a cut.
// Only that tiny sample is ever read, and nothing leaves the browser. See docs/IDEA_WATCH_A_TAB.md.
// 2026-12-31 · Ronnie · written with Claude Code (Claude Opus 5.5)

const W = 64, H = 36, EVERY = 250;
const clamp01 = x => Math.min(1, Math.max(0, x));

export const tab = {
  on: false, err: "", name: "",
  h: 0.5,                 // the smoothed picture value, 0 dark and still .. 1 bright and busy
  range: 0.6,             // how far the picture moves the music: 0.2 a gentle lean .. 1 the whole range
  hits: "few",            // off | few | many
  invert: false,
  source: "tab",
  mix: 0,                 // how much the headband steers, against the picture: 0 the picture only .. 1 the headband only          // tab (screen share) | camera (the webcam: your movement plays it)
  cuts: 0,
  onCut: null, onEnd: null, onShift: null,   // onShift: the picture moved a lot, pick again now
};
window.__chloeTab = tab;   // console / tests
try { const s = JSON.parse(localStorage.getItem("chloe-tab") || "{}"); if (s.range) tab.range = s.range; if (s.hits) tab.hits = s.hits; tab.invert = !!s.invert; if (s.source) tab.source = s.source; if (Number.isFinite(s.mix)) tab.mix = s.mix; } catch {}
export const saveTabPrefs = () => { try { localStorage.setItem("chloe-tab", JSON.stringify({ range: tab.range, hits: tab.hits, invert: tab.invert, source: tab.source, mix: tab.mix })); } catch {} };

let stream = null, el = null, timer = null, prev = null, lastCut = 0, moAvg = 0.01, shiftH = 0.5;
const R = { lL: 1, lH: 0, mL: 1, mH: 0 };
const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
const cx = cv.getContext("2d", { willReadFrequently: true });
// What Chloe sees, for the stage: her 64 × 36 copy in grey, the pixels that count as movement in orange
export const tabView = document.createElement("canvas"); tabView.width = W; tabView.height = H;
tabView.style.cssText = "height: 100%; max-width: 100%; aspect-ratio: 16 / 9; image-rendering: pixelated; opacity: 0.9";
const vx = tabView.getContext("2d"), vimg = vx.createImageData(W, H);

// The journey's values, the same mapping as a drawn line (drawn.js): bright and busy = brighter, faster,
// drier, shorter notes. Range squeezes the picture toward the middle. brain = the headband's brightness
// target (0..1, null without one); mix sets how much it steers against the picture.
export const tabVals = (brain = null) => {
  let h = tab.invert ? 1 - tab.h : tab.h;
  h = 0.5 + (h - 0.5) * tab.range;
  if (brain !== null && tab.mix > 0) h = (1 - tab.mix) * h + tab.mix * clamp01((brain - 0.25) / 0.5);   // the same 0.25-0.75 span as the line
  const lerp = (a, b, x) => a + (b - a) * x;
  return { b: lerp(0.25, 0.75, h), t: lerp(0.75, 1.15, h), rv: lerp(0.9, 0.42, h), su: lerp(1.6, 0.85, h), e: 0 };
};

const read = () => {
  if (!el || el.readyState < 2) return;
  cx.drawImage(el, 0, 0, W, H);
  const d = cx.getImageData(0, 0, W, H).data, n = W * H, lum = new Float32Array(n);
  let L = 0, M = 0;
  for (let i = 0; i < n; i++) {
    const y = (0.2126 * d[4 * i] + 0.7152 * d[4 * i + 1] + 0.0722 * d[4 * i + 2]) / 255;
    lum[i] = y; L += y; if (prev) M += Math.abs(y - prev[i]);
  }
  for (let i = 0; i < n; i++) {
    const g = lum[i] * 255, moved = prev && Math.abs(lum[i] - prev[i]) > 0.06;
    vimg.data[4 * i] = moved ? 255 : g; vimg.data[4 * i + 1] = moved ? 150 : g; vimg.data[4 * i + 2] = moved ? 40 : g; vimg.data[4 * i + 3] = 255;
  }
  vx.putImageData(vimg, 0, 0);
  L /= n; M = prev ? M / n : 0; prev = lum;
  const k = 0.004;   // the range relaxes toward the present over a few minutes
  R.lL = Math.min(L, R.lL + (R.lH - R.lL) * k); R.lH = Math.max(L, R.lH - (R.lH - R.lL) * k);
  R.mL = Math.min(M, R.mL + (R.mH - R.mL) * k); R.mH = Math.max(M, R.mH - (R.mH - R.mL) * k);
  const wl = tab.source === "camera" ? 0.3 : 0.7;   // a room's light hardly changes: on camera, movement does most of the playing
  const x = clamp01(wl * (L - R.lL) / (R.lH - R.lL + 1e-6) + (1 - wl) * (M - R.mL) / (R.mH - R.mL + 1e-6));
  tab.h += (x - tab.h) * 0.15;   // about 1.5 s to follow, so a flickering page doesn't churn
  if (Math.abs(tab.h - shiftH) * tab.range > 0.12) { shiftH = tab.h; tab.onShift?.(); }
  const now = Date.now();
  if (tab.hits !== "off") {
    const [mul, floor, gap] = tab.hits === "many" ? [3, 0.01, 1200] : [5, 0.02, 2500];
    if (M > Math.max(floor, mul * moAvg) && now - lastCut > gap) { lastCut = now; tab.cuts++; tab.onCut?.(Math.min(1, M / 0.1)); }
  }
  moAvg += (M - moAvg) * 0.1;
};

export async function startTab() {
  tab.err = "";
  const cam = tab.source === "camera", md = navigator.mediaDevices;
  if (!(cam ? md?.getUserMedia : md?.getDisplayMedia)) { tab.err = cam ? "this browser can't use a camera" : "this browser can't share a tab"; return false; }
  try {
    stream = cam ? await md.getUserMedia({ video: { width: 320, height: 180, frameRate: 8 }, audio: false })
                 : await md.getDisplayMedia({ video: { frameRate: 8 }, audio: false });
  } catch (e) {
    tab.err = e?.name === "NotAllowedError" ? (cam ? "the camera wasn't allowed" : "sharing was cancelled")
            : e?.name === "NotFoundError" ? "no camera found" : "couldn't start: " + (e?.message || e);
    return false;
  }
  const track = stream.getVideoTracks()[0];
  tab.name = cam ? "the camera" : track?.label || "a tab";
  track?.addEventListener("ended", () => { stopTab(); tab.onEnd?.(); });   // the browser's own "stop sharing"
  el = document.createElement("video");
  el.muted = true; el.playsInline = true; el.srcObject = stream;
  try { await el.play(); } catch {}
  prev = null; Object.assign(R, { lL: 1, lH: 0, mL: 1, mH: 0 }); tab.h = 0.5; shiftH = 0.5; tab.cuts = 0;
  timer = setInterval(read, EVERY);
  tab.on = true;
  return true;
}

export function stopTab() {
  clearInterval(timer); timer = null;
  stream?.getTracks().forEach(t => t.stop()); stream = null;
  if (el) { el.srcObject = null; el = null; }
  tab.on = false;
}
