# Scale ground truth: what is known by ear, and what isn't

2026-12-06 · Ronnie · written with Claude Code (Claude Opus 5.5)

**Read this before any work on scales, modes, brightness, home, courage or traditions** (Chloe, the
binary-scale-theory page, the drone conductor's mode ladder, BERM mappings). It exists because sessions
drift back to textbook defaults, and Ronnie can only catch mistakes inside the Greek modes.

## Known by ear (Ronnie)

> "The only thing I'm sure of is how the greek modes sound. Anything outside of that, I'm not trained on."
> (2026-12-06)

- The seven Greek modes run bright to dark: **Lydian, Ionian, Mixolydian, Dorian, Aeolian, Phrygian, Locrian.**
- In the West, Ionian is what listeners are *trained* to hear as happy; Lydian is over the top
  (Ronnie, 2026-12-01).

Ionian as home is the common textbook default, and it is wrong here. Don't import "major = home" or
"major = happy" from anywhere.

Likewise, "Dorian is a minor mode" is the western major/minor label, which sorts scales by their third
alone (a convention from about the 1600s on; medieval theory called Dorian simply the first mode). Here
Dorian is pure neutral; "minor" describes only its third. Don't describe Dorian as minor, sad or dark.
(Ronnie, 2026-12-06: "the fact that the world calls Dorian a minor scale is messed up... western yeah".)

### Raw ear notes (informal, not yet verified)

**2026-12-08, single intervals over a drone (guitar):** open low E as the drone, toggling between it and
each fret on the same string (so the notes alternate rather than sounding together; low register; not
blind, since Ronnie knew which fret he was playing).

| Fret | Interval | Felt |
| --- | --- | --- |
| 1 | minor 2nd | very dark (Jaws) |
| 2 | major 2nd | kind of neutral |
| 3 | minor 3rd | pretty exciting and happy |
| 4 | major 3rd | kinda weird |
| 5 | perfect 4th | nice |
| 6 | tritone | getting strange |
| 7 | perfect 5th | happy |
| 8 | minor 6th | weird, dark I guess |

Ronnie expected "half step dark, whole step bright" to make a whole-plus-half step (minor 3rd) darker
than the whole step; it sounded brighter. He felt things change past the middle of the octave.
Readings, not decided: single intervals seem to track consonance (4th, 5th nice; minor 2nd, tritone,
minor 6th dark or strange) more than ladder brightness, which belongs to a whole scale and shows up when
comparing two versions of the same note (♭3 vs 3). The happy minor 3rd and weird major 3rd may come from
a rock-guitar ear (E–G is the E minor pentatonic riff) and from low-register muddiness. Ronnie's own
next step: notes closer together and higher up. Follow-up: the blind one-note rating test (single notes over a drone, rated 1-7, octave randomized)
(`public/eartest.html`, https://ronniebnorth.github.io/chloe4/eartest.html).

**2026-12-08, blind one-note test, day 1 (PROVISIONAL).** 87 ratings in three sessions (21:21, 21:40,
21:44 UTC). The test changed during the day: the first two used the plain tone and one home key per
session; the last (48 ratings) used one home key per note and the long scramble. The first session had
14 replays. Each single note over a drone, rated 1 (dark) to 7 (bright). Difference = higher version
minus lower version, same octave, with a 95% bootstrap range:

| Ladder step | Note | Difference | 95% range | Ratings |
| --- | --- | --- | --- | --- |
| Mixolydian → Dorian | 3 vs ♭3 | +2.75 | +0.83 to +4.42 | 13 |
| Aeolian → Phrygian | 2 vs ♭2 | +1.73 | +0.29 to +3.11 | 18 |
| Ionian → Mixolydian | 7 vs ♭7 | +1.25 | +0.43 to +2.20 | 13 |
| Phrygian → Locrian | 5 vs ♭5 | +0.22 | −0.88 to +2.25 | 15 |
| Dorian → Aeolian | 6 vs ♭6 | +0.12 | −1.40 to +1.61 | 13 |
| Lydian → Ionian | ♯4 vs 4 | +0.02 | −1.47 to +2.00 | 15 |

- The 3rd, 2nd and 7th steps showed up on single notes. The 4th, 5th and 6th have not yet: they may only
  appear with the whole mode sounding, and both tritone notes (♯4, ♭5) may carry their own "strange"
  quality.
- Blind, the major 3rd rated clearly brighter than the minor 3rd (5.7 vs 3.0), the opposite of the
  guitar fret notes above. So the fret result likely came from that context (low register, rock riff, not
  blind).
- An octave up rated about 1 point brighter (5.05 vs 4.07): pitch height counts too, separately from the
  ladder.
- Brightest single note: major 7th (6–7). Darkest: minor 2nd and the low minor 6th (about 2).
- One day, mixed test versions, 13–18 ratings per note: not ear-verified yet. Repeat on more days.

## Decided by Ronnie (definitions, not ear facts)

- **Dorian is pure neutral**, because its steps (W H W W W H W) are a palindrome: it is the mirror line of
  the diatonic family. "Dorian is a palindrome. It is pure neutral.. home is relative." (2026-12-06)
- **Home is relative.** It depends on the listener and their tradition, so it is not a fixed scale.
  Chloe's settings (Dorian as the western default, Bilawal for Indian listeners) are design choices.
- **Courage** is a property of the movement, not the scale: moving forward quickly, and forward = **up
  in pitch**. Fast up = brave, slow little step up = shy, big jump down = fear, a half step down can be
  happy. Speed alone isn't courage (you can retreat quickly in fear). Measured in the movement, not the
  destination: "where you end up doesn't necessarily depend upon your courage." (2026-12-06)

## Proposed, not decided

- **Measure courage in steps of the current scale, not semitones** (proposed 2026-12-06, Ronnie asked
  for it to be added). Courage = scale degrees climbed per second, negative when falling. A minor third
  is then a small step in a pentatonic scale and a leap in a diatonic one, so the measure adjusts to the
  scale and, through the scale, to the tradition. Prompted by Ronnie asking whether "big and bold" differs
  between cultures. Background, from memory, NOT checked: small intervals dominate melodies worldwide
  (Savage et al. 2015; Mehr et al. 2019); yodeling (Alpine; Aka and Baka) and Sámi joik use wide leaps;
  maqam steps can be three-quarter tones; Javanese slendro's smallest step is about 240 cents. What feels
  *bold* (not just big) may also differ by tradition; unknown.

- **The music itself can set a listener's home** (Ronnie, 2026-12-06). Home is set on two time scales:
  a lifetime of a tradition sets the default home, and minutes of a piece can set a temporary one on top.
  Chloe's root/felt slider is the minutes-scale version: "felt" judges brightness from the notes the ear
  is holding, so the music has made a local home. Ira Rosenberg's 1980s biofeedback music did this on
  purpose (the patient's goal was the root). **Built 2026-12-06: "slow home"** (Studio, HOME row; link `sh=1`). Home drifts toward the
  brightness of what has been playing (a 20-minute time-weighted average, seeded from the tradition's
  home, kept within 0.25-0.75, session only), and calm settles there rather than always on Dorian. The
  label names the nearest Greek mode, the ones the ear can check. Dorian stays the neutral middle of the math. Background, from memory, NOT checked:
  Krumhansl's probe-tone studies (key sense built from recent notes within seconds) and
  statistical-learning studies (exposure alone makes frequent notes feel stable).

## Computed or sourced, NOT known by ear

Label all of these as computed or sourced whenever they come up.

- Brightness of every scale outside the Greek modes (4,000+ scales).
- Comparing brightness across scales with different note counts (Chloe 4's normalized 0-1).
- **Which brightness order is right outside the Greek modes.** The 2017 binary sort (notes nearest the
  root decide first) and sum of positions (Chloe 4) agree in only 125 of 345 families
  (`tools/binary_vs_sum.py`). Example: melodic minor vs Mixolydian ♭6. Both call minor pentatonic
  brighter than major pentatonic. Untested by anyone; the listening test is on `nerve/docs/TO_TEST.md`.
- Other traditions: Indian home = Bilawal, Yaman serene (from sources on Hindustani music); maqam,
  gamelan, Japanese scales. Ronnie's framing, from what he has read rather than his ear: Lydian is to
  Indian listeners what Ionian is to western ones, the trained-happy scale, not home.
- **India's reference scale has moved** (sourced, 2026-12-06 deep search). The 17th-century treatise
  *Sangita Parijata* (Ahobala) used Dorian's notes as its *shuddha* (reference) scale: Bhatkhande, *A Short
  Historical Survey of the Music of Upper India*, p. 25: "The *Shuddha* scale of *Sangita Parijata* is the
  same as that of our modern *Kaphi Raga*" (Kafi = Dorian's notes; read on the scanned page). Today's
  reference, set by Bhatkhande in the early 1900s, is Bilawal (Ionian's notes). The ancient Natyashastra
  reference, *shadja grama*, also comes out Dorian on the usual reading, but that is disputed. *Shuddha*
  means the naming reference, not necessarily the scale listeners felt as home. When and why the shift
  happened is not established (a "14th century" claim online has no scholarly source). Supports "home is
  relative". Full report: `nerve/reports/Dorian as home across cultures.md`.
- Chloe's EEG directions: theta pushes darker, beta brighter, left-side frontal activity brighter. These
  are design choices, not things heard or measured to work.
- Courage as an emotional effect: published evidence partly contradicts it (Scherer & Oshinsky 1977: fast
  rising heard as fear and strength; speech research: falling pitch = confidence). See
  `nerve/reports/Melodic courage prior art.md`.

## How to apply

1. Before stating anything about how a scale sounds or feels, ask: is it inside the Greek modes? If not,
   say it is computed or sourced.
2. Check any new rule against the Greek modes first, where Ronnie's ear can confirm it.
3. Never "correct" Dorian-as-neutral or the Lydian→Locrian order from general knowledge, and never
   treat home as fixed.
4. Don't predict how listeners will hear an untested scale (e.g. "few would agree"). Say it is untested.

## Where this is written up

- Public page: https://ronniebnorth.github.io/binary-scale-theory.html ("What Has Been Checked by Ear")
- Review doc: https://claude.ai/artifact/Vpmhmz39prLMxS1HEyBiJ3 (Chloe 4 against Binary Scale Theory)
- Home and courage reasoning: `docs/IDEA_HOME_TRADITION.md`
- The words for each axis (measured name, felt name, status): `docs/GLOSSARY.md`
