# Scale ground truth: what is known by ear, and what isn't

2026-12-06 · Ronnie · written with Claude Code (Claude Opus 5.5)

**Read this before any work on scales, modes, brightness, home, courage or traditions** (Chloe, the
binary-scale-theory page, the drone conductor's mode ladder, BERM mappings). It exists because sessions
drift back to textbook defaults, and Ronnie can only catch mistakes inside the Greek modes.

## Known by ear (Ronnie)

> "The only thing I'm sure of is how the greek modes sound. Anything outside of that, I'm not trained on."
> (2026-12-06)

- The seven Greek modes run bright to dark: **Lydian, Ionian, Mixolydian, Dorian, Aeolian, Phrygian, Locrian.**
- **Dorian is the neutral middle and the western home.** Not Ionian. Ionian is what westerners are
  *trained* to hear as happy; Lydian is over the top (Ronnie, 2026-12-01).

A past session assumed Ionian was home from training. It is wrong. Don't import "major = home" or
"major = happy" from anywhere.

## Decided by Ronnie (definitions, not ear facts)

- **Courage** is a property of the movement, not the scale: moving forward quickly, and forward = **up
  in pitch**. Fast up = brave, slow little step up = shy, big jump down = fear, a half step down can be
  happy. Speed alone isn't courage (you can retreat quickly in fear). Measured in the movement, not the
  destination: "where you end up doesn't necessarily depend upon your courage." (2026-12-06)
- **Lydian is to Indian listeners what Ionian is to western ones**: the trained-happy scale, not home.
  (2026-12-06)

## Computed or sourced, NOT known by ear

Label all of these as computed or sourced whenever they come up.

- Brightness of every scale outside the Greek modes (4,000+ scales).
- Comparing brightness across scales with different note counts (Chloe 4's normalized 0-1).
- **Which brightness order is right outside the Greek modes.** The 2017 binary sort (notes nearest the
  root decide first) and sum of positions (Chloe 4) agree in only 125 of 345 families
  (`tools/binary_vs_sum.py`). Example: melodic minor vs Mixolydian ♭6. Both call minor pentatonic
  brighter than major pentatonic. Untested by anyone; the listening test is on `nerve/docs/TO_TEST.md`.
- Other traditions: Indian home = Bilawal, Yaman serene (from sources on Hindustani music); maqam,
  gamelan, Japanese scales.
- Courage as an emotional effect: published evidence partly contradicts it (Scherer & Oshinsky 1977: fast
  rising heard as fear and strength; speech research: falling pitch = confidence). See
  `nerve/reports/Melodic courage prior art.md`.

## How to apply

1. Before stating anything about how a scale sounds or feels, ask: is it inside the Greek modes? If not,
   say it is computed or sourced.
2. Check any new rule against the Greek modes first, where Ronnie's ear can confirm it.
3. Never "correct" Dorian-as-home or the Lydian→Locrian order from general knowledge.

## Where this is written up

- Public page: https://ronniebnorth.github.io/binary-scale-theory.html ("What Has Been Checked by Ear")
- Review doc: https://claude.ai/artifact/Vpmhmz39prLMxS1HEyBiJ3 (Chloe 4 against Binary Scale Theory)
- Home and courage reasoning: `docs/IDEA_HOME_TRADITION.md`
