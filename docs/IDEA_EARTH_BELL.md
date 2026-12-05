# Idea: the Earth bell (the planet as a wind chime)

2026-12-04 · Ronnie · written with Claude Code (Claude Opus 5.5)

Part B built 2026-12-05 as the Sky journey's "Earth bell" (src/App.jsx `earthBell`, rung by real M6.5+ quakes from src/quakes.js); the PREM ratios are still from memory and still want checking against a mode catalogue (0S0 checked against an observation: 0.8146567 mHz, Q about 5518, arXiv 2107.05449). Related: the wind journey (`src/wind.js`, the chime in `src/App.jsx`
around `CHIME` / `chimeStrike` / `chimeTubes`), IDEA_HOME_TRADITION.md,
HANDOFF_2026-11-24.md.

## Where it came from

Ronnie asked another Claude chat what note the Earth would ring if a meteor hit it
hard enough to ring like a bell, then whether the ringing can be detected now. He
brought both answers here to check: "Validate it, and I'm thinking about how I'm
using wind in Chloe.."

## The science (checked 2026-12-04)

- The Earth does ring. Seismologists call it **normal modes** or **free
  oscillations**. Very large earthquakes set them off: Chile 1960 (first clear
  observation), Sumatra 2004, Japan 2011.
- The lowest notes: **₀S₂** "football" mode at 0.309 mHz (period 53.9 min),
  **₀T₂** twisting mode at about 0.38 mHz (44 min), and **₀S₀** "breathing" mode at
  0.814 mHz (20.5 min). ₀S₀ is barely damped, and after Sumatra it rang for months.
- **The size of the hit doesn't change the pitch.** The Earth's size, density and
  stiffness set the notes, the way a bell's shape and metal set its note. A bigger
  hit only rings louder and longer. Chicxulub would have hit the same notes as 2004.
- Sped up by 2²⁰ (about a million), ₀S₂ lands at 324 Hz, about 30 cents flat of E4.
  That's 20.4 octaves below A440.
- **The hum.** With no earthquake at all, the Earth rings faintly at about 2–7 mHz.
  It was confirmed in 1998 with a superconducting gravimeter at Syowa Station in
  Antarctica, and traced to ocean waves in 2004 (Rhie & Romanowicz). Storms raise
  long-period ocean waves, the waves press on the seafloor, and the pressure keeps
  the planet ringing. The sources move with the seasons: the North Pacific in the
  northern winter, the southern oceans in the southern winter.

Small corrections to the other chat's answer:
- It calls the overtones "not neatly spaced", then says the hum is a "comb of evenly
  spaced" peaks. Both are roughly true: the lowest modes are irregular, while the
  ₀Sℓ series in the hum band is close to evenly spaced. Side by side, they read as a
  contradiction.
- "A billionth of g" undersells superconducting gravimeters by about 1000×.
- The Raspberry Shake geophone is 4.5 Hz, extended electronically to about 0.7 Hz.
  The conclusion holds: it's thousands of times too fast to catch these modes.
- To find ₀S₂ in real data, use at least 2 days. One day holds only about 27 cycles.

## Why it matters for Chloe

**The hum is driven by wind, so the Earth is a planet-sized wind chime.** Chloe's
wind journey already works like one, which raises a question about two of its
mappings.

1. **The chime already follows the bell rule.** The tubes are tuned to the scale.
   The real wind only sets how often and how hard they're struck, and how full the
   gust bursts are (`windChimes`). The instrument sets the notes, and the wind sets
   the energy, just as with the Earth.
2. **The brightness mapping breaks the bell rule, on purpose.** `windVals` moves
   brightness from 0.3 to 0.72 with wind speed, so the wind changes the scale
   itself. In bell terms, the wind is reshaping the bell. That's a fine artistic
   choice, but it isn't the same kind of mapping as the chime, and it's worth
   choosing knowingly.

## The proposals

### A. A "bell rule" switch for the wind journey

With the switch on, the scale stays put (brightness held at the listener's home,
from the home-tradition work, or at the current brightness). Wind then drives only
the chime rate, gust bursts, dynamics, density and note length, never the scale.

- The home becomes the bell. The wind strikes it and never retunes it.
- Open question: what to call it on the page. "Bell rule" is our shorthand, not a
  label a listener would understand. Maybe "Wind plays, scale stays", or a toggle
  under the invert switch: "Wind changes the scale: on/off".
- Default: keep today's behaviour (wind moves brightness) until Ronnie has heard
  both.

### B. An Earth-bell timbre for the chime tubes

Today each tube strike is a metal tube's bending modes, 1 : 2.76 : 5.40 : 8.93
(`CHIME` in App.jsx). The Earth-bell timbre would swap in the Earth's own mode
ratios, taken from real data, the way the wind and Tempest are. It would be an
option next to the tube sound, not a replacement.

The spheroidal modes (the ones a vertical seismometer or gravimeter hears), with
frequencies and Q from the PREM Earth model. **These numbers are from memory of the
PREM tables. Check them against Dziewonski & Anderson (1981), or a mode catalogue
such as REM, before shipping, and record the source in `docs/provenance/`.**

| Mode | mHz     | Period   | ×2²⁰ Hz | Ratio to ₀S₂ | Q    | Real e-fold decay | ×2²⁰ decay |
|------|---------|----------|---------|--------------|------|-------------------|------------|
| ₀S₂  | 0.30928 | 53.9 min | 324.3   | 1.000        | 510  | 6.1 days          | 0.50 s     |
| ₀S₃  | 0.46856 | 35.6 min | 491.3   | 1.515        | 417  | 3.3 days          | 0.27 s     |
| ₀S₄  | 0.64707 | 25.8 min | 678.5   | 2.092        | 373  | 2.1 days          | 0.18 s     |
| ₁S₂  | 0.67986 | 24.5 min | 712.9   | 2.198        | 310  | 1.7 days          | 0.14 s     |
| ₀S₀  | 0.81431 | 20.5 min | 853.9   | 2.633        | 5327 | 24 days           | 1.98 s     |
| ₀S₅  | 0.84042 | 19.8 min | 881.2   | 2.717        | 356  | 1.6 days          | 0.13 s     |

The decay column is the amplitude e-folding time, Q / (π f), sped up by the same
2²⁰ as the pitch.

Design notes:
- **Sped up honestly, the decays are too short** (a plucky 0.1–0.5 s, except ₀S₀).
  Proposal: stretch every decay by the same factor, so the real ordering survives.
  A factor of about 14 gives ₀S₂ a 7 s ring, matching today's tube fundamental, and
  then **₀S₀ rings for about 28 s**. After each strike the breathing mode would
  hang on as a long, pure tone after the clang has faded. That's the planet's own
  signature, and it's the most interesting thing in the table. It may need a cap,
  or its own level control, so the tones don't pile up in a strong wind.
- **₀S₀ and ₀S₅ are close** (2.633 vs 2.717), so they beat. On a 200 Hz tube that's
  about 17 Hz, a rough shimmer. Today's tube sound already pairs partials a
  fraction of a Hz apart for shimmer, so this may sound right, or it may sound
  sour. Try it by ear.
- **The partial levels are not real data.** How hard each mode rings depends on the
  quake (its depth and fault geometry), so a level table would be Chloe's
  invention. The page should say so, as the wind journey does for invented gusts.
  A starting point is to fall off like today's tube table, with ₀S₀ quieter but
  long.
- **Pitch.** Each tube keeps its scale note as the ₀S₂ fundamental and scales the
  ratios from there, so the scale and the home tradition still decide the notes.
  The Earth-bell timbre only colours them.
- The toroidal modes (₀T₂ at ratio about 1.226, ₀T₃ at about 1.895) are real, but a
  vertical instrument doesn't hear them because they twist without moving the
  ground up and down. Leave them out by default, or offer them as "the twist" for
  a fuller clang.

### C. Later, maybe: real hum data

The EarthScope (formerly IRIS) LHZ channels are free to download. A Python tool
(ObsPy: remove the tides, FFT over 2+ days) could pull the actual hum spectrum for
a recent week, so the Earth-bell levels would come from the planet's real ringing
instead of an invented table. It would fit the sky conductor too
(nerve/docs/SKY_CONDUCTOR.md). It's a weekend project, separate from A and B.

## Order, if Ronnie wants it

1. B first, because it's the cheapest to hear: one extra `CHIME`-style table and a
   tube/Earth choice. Render a few strikes to WAV and compare them by ear with the
   tube sound.
2. A next, because it needs a decision about where the held brightness comes from
   (home tradition or current value).
3. C only if B earns its place.
