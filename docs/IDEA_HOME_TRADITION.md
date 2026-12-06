# Idea: home tradition (Chloe adapts "comfortable" to the listener's musical world)

2026-12-01 · Ronnie · written with Claude Code (Claude Opus 5.5)

Step 1 shipped 2026-12-01 (9c84783). Related: IDEA_RAGA.md, IDEA_MAQAM.md, the wind journey (already uses location).

## Where it came from (Ronnie's words)

> I think Lydian is just too heavenly for people, they are trained on Ionian to be comfortable.

> Well, I should say... westerners are trained on Ionian... what about the rest of the world?

> so, Chloe should use location.

## The idea

What sounds "home" and comfortable is partly learned. The courage idea itself travels: big leaps forward from
home are brave and bright, little steps beside it are shy and dark, because that's about distance from the home
note, which every tradition with a tonic has. But where "comfortable" sits on the ladder, and which scales are in
play, differ by tradition.

- **Western:** Ionian (major) is comfortable; Lydian reads as "too heavenly" (listening studies: Lydian rated
  less happy than Ionian, Temperley and Tan 2013).
- **India:** Lydian's cousin Kalyan (raga Yaman) is one of the first and best-loved ragas: serene, devotional,
  an evening raga. There, Lydian brightness is a warm home.
- **Arab world / Turkey:** maqam, with notes between the piano keys (Hijaz and others). See IDEA_MAQAM.md.
- **Indonesia:** gamelan tunings (slendro, pelog) outside the twelve notes.
- **East Asia:** pentatonic bases; Japanese in and yo scales.
- Cross-cultural research (from memory, to check): consonance preference is partly learned (e.g. the Tsimane
  study, Amazon).

## Western: neutral, happy, over the top (Ronnie, 2026-12-01)

> yes, it is dorian... good catch... ionian is just what westerns are trained as happy... lydian is over the top

So for Western listeners the ladder has three marks, and the default stays unchanged:

| Mark | Western | Normalized brightness |
| --- | --- | --- |
| neutral (the middle) | Dorian | 0.50 |
| trained happy | Ionian | 0.57 |
| over the top | Lydian | 0.60 |

(Claude's reading, to confirm: a home tradition may move where "happy" and "over the top" sit rather than the
neutral middle. In India, Lydian brightness (Yaman) is serene and devotional, not over the top.)

## Dorian is a palindrome, so it is neutral (Ronnie, 2026-12-01)

> I see Dorian as a palindrome.. it must be neutral. Can that be argued against?

Dorian's steps, W H W W W H W, read the same backwards. Turned upside down (each note's distance above the
tonic becomes its distance below), the diatonic modes swap in pairs: Ionian ↔ Phrygian, Lydian ↔ Locrian,
Mixolydian ↔ Aeolian. Dorian turns into itself: it is the mirror line of the family.

This is already in Chloe's brightness maths, exactly. **Every scale that is a palindrome normalizes to 0.5,
whatever its note count.** Inversion maps each position p to 12 − p, so a palindrome's positions pair off to
12 each, its raw brightness is 6(N − 1), and that is exactly halfway between the darkest (min) and brightest
(max) possible N-note scale, since min + max = 12(N − 1). Checked: Dorian 0.500, whole tone 0.500; not
palindromes: Ionian 0.567, Phrygian 0.433, diminished (half-whole) 0.429. So Chloe's 0.5 *is* the palindrome
point: the true middle of the bright–dark axis.

What can be said against it (Claude's view, as discussed): nothing against Dorian as the neutral of
*brightness*. But brightness-neutral is not the same as *feeling* neutral, or as home:

1. Ears are not symmetric. We hear upward from the tonic, and the overtones of every note hold a major third,
   not a minor one, so the mirror in the patterns is not a mirror in the ear. Under a drone Dorian's minor
   third leans minor for most Western listeners (listening studies put it on the sad side of the middle).
2. The whole-tone scale is a perfect palindrome too (0.500) and nobody hears it as neutral: it floats.
   A palindrome gives balance between bright and dark, not calm.
3. Comfort is learned, which is the whole point of the home tradition.

### Why chromatic and whole tone don't feel neutral (Ronnie, 2026-12-01)

> btw, the reason chromatic doesn't seem neutral, is because it's a tiny step everywhere.. no courage.

> and the jump depends on what the listener perceives to be root.

The two palindromes that don't feel neutral both have every step the same size: chromatic (a half step
everywhere, only shy steps) and whole tone (a whole step everywhere, so it floats). With equal steps no note
stands out, so there is no home to walk forward from or step back toward, and no choice between a shy step
and a brave leap. Dorian is a palindrome *and* mixes step sizes. Summed up (Claude's wording of Ronnie's
point): **neutral = balanced (a palindrome) + a mix of step sizes (a home with courage around it).**

And a jump's size, brave or shy, is measured from the root the listener *hears*, which may not be the
written one. Connections in Chloe (Claude's, to check with Ronnie): the drone and held notes tell the ear
where the root is; "felt brightness" already judges moves by the notes just heard, held notes weighing most;
and which note sounds like the root is partly learned too, like home. (Chromatic also gets 0.5 in Chloe's
maths only by default: the darkest and brightest bounds are worked out on the semitone grid, and for 12 notes
they are the same, so every 12-note scale, quarter-tone ones included, scores 0.5.)

Chloe also plays notes between the piano keys (quarter tones, cents scales: maqam, makam, dastgah, ragas in
just intonation; Ronnie's reminder). The palindrome rule still holds there: inversion pairs positions to 12
semitones, halves included, so any palindrome, quarter tones and all, lands at exactly 0.5. And a quarter-tone
step is an even shier step than a half step.

So, in Chloe: **neutral** = Dorian, the palindrome, the same for everyone; the brightness bar measures from it
(0.5). **Home** = where a listener's ear rests, set by the home tradition (western: Dorian, so the two
coincide; indian: Bilawal). Ronnie, on reading this: "cool", and asked that it be in the docs.

## Decided: each tradition has its own home (Ronnie, 2026-12-01, "b")

(First written as "its own neutral"; after the palindrome talk the words are: Dorian stays the neutral of
brightness for everyone, and what moves is home, the resting point.)


The neutral moves with the tradition: calm EEG, the middle of a drawn line, and wind/video at rest land on that
tradition's home, not on Dorian. Western neutral stays Dorian (unchanged). Indian neutral: Bilawal (Ionian's
notes, the reference scale of Hindustani music), with Yaman (Lydian's notes) as serene/happy rather than over
the top (Claude's proposal; Ronnie to confirm the Indian marks).

## Shape (Claude's suggestion, not decided)

- A **home tradition** setting (Western, Indian, Arabic/Turkish, East Asian, ...). Location can *suggest* the
  starting choice, but the listener always picks: location is not musical culture (diaspora, global pop, people
  who move), and guessing ears from a map can feel like stereotyping.
- Each tradition moves the **comfort point** (Western neutral today = Dorian, brightness 36) and sets which scale
  set is used (ragas, maqams, pentatonics). The forward/back courage mapping stays the same.
- Location handled like the wind journey: rounded, browser only, never sent anywhere.

## Pending, also not done yet

- The first-lesson page draft (`~/rbn-projects/rnorth.com/various-apps/first_lesson.html`, not live): Ronnie
  may change the Lydian quote to "westerners are trained on Ionian" and add a line about Yaman. He said don't
  update yet.

## What Chloe already has (checked in src/scale24.js, 2026-12-01)

| Tradition | In Chloe now |
| --- | --- |
| Western | every 12-note family 3-8 notes (brightness ladder); just major, Pythagorean major, overtone scale |
| Indian (Hindustani) | 8 ragas with time of day: Bhairav, Bilawal, Todi, Bhimpalasi, Yaman, Bageshri, Darbari, Malkauns; ragaForHour(); sitar |
| Arabic | maqamat Rast, Bayati, Saba, Huzam; 12-note Hijaz, Nahawand, Kurd, Ajam, Nikriz (24-step grid) |
| Turkish | makam on the 53-comma system: Rast, Uşşak, Hicaz, Bûselik |
| Persian | dastgah Shur (incl. as played, Abdoli), Chahargah, Homayun, Mahur |
| Byzantine | diatonic, soft chromatic, hard chromatic, diatonic Zo lowered |
| Chinese | Pythagorean pentatonic (5 modes), old heptatonic |
| Javanese gamelan | slendro, pelog, pelog bem, pelog barang |
| Armenian | duduk voice |

Missing: Japanese (in, yo), African traditions, blues, flamenco, klezmer, Celtic.

So the work is mostly the home-tradition choice and moving the comfort point, not new scales.
Ronnie, 2026-12-01: "we need to do this".

## Built, step 1 (2026-12-01, shipped in 9c84783)

- `src/brightness.js`: `TRADITIONS` (western: Dorian home; indian: Bilawal home, the raga's just-intonation
  notes, normalized 0.554), `homeRemap(t, home)` (moves the 0.5 middle onto home, keeps 0 and 1),
  `suggestTradition(lat, lon)` (South Asia box: lat 5 to 37.5, lon 60.5 to 97.5; a suggestion only).
- `src/App.jsx`: the home tradition remaps every *neutral-relative* target: EEG (both paths), journey targets
  (draw, wind, video, dawn and the rest; Map is left alone because it measures), and a journey that rests on
  Dorian rests on the tradition's home. The manual slider and lock are absolute and not remapped. The arc
  protocol logs the raw brain target (unchanged).
- UI: Studio, HOME row (western · indian, shows the home scale). Listen page: a one-time hint when the place
  given for Wind is in South Asia ("indian home" / "keep western"). Saved in the browser (`chloe-home`),
  carried in links (`home=indian`). Brightness bar's neutral tick sits at home.
- Western is unchanged by construction: Dorian normalizes to exactly 0.5, so `homeRemap` returns the target
  as is.
- Indian marks from sources, not Ronnie (he said he doesn't know them): Bilawal = reference (shuddha) scale
  in Bhatkhande's thaat system; Yaman (Kalyan thaat) serene, not over the top.

### Open: the Indian scale set

Normalized brightness doesn't match raga feel: Malkauns (dark, midnight) scores 0.58 next to Yaman 0.585,
because it has 5 notes and is compared to the 5-note bounds. Bhairav, Todi and Bhimpalasi all sit near 0.50.
So "ragas only, steered by brightness" would misplace them. Options: place each raga by its thaat's
brightness (Malkauns → Bhairavi thaat, dark), or use the ten thaats (12-note parents) for brightness moves
and let the raga of the hour colour them. Needs Ronnie's ear. For now the Indian home moves the comfort
point only; the scales stay the full catalogue.

## Courage is a property of the movement, not the scale (Ronnie, 2026-12-06)

> courage is moving forward quickly.

Forward = **up in pitch** (his answer when asked: up in pitch, not toward brighter scales, "because where you end up doesn't
necessarily depend upon your courage"). So brightness
belongs to the scale (the landscape) and courage to how the melody moves through it (the frog): a big
jump up, made quickly, is brave; a slow little step up is shy; a big jump down is fear, a half step down
can be happy. Speed alone isn't courage ("you can move quickly in fear.. retreat"): direction gives
the feeling, speed its strength. That makes the two truly independent (a dark forest crossed bravely), which the old
binary-scale-theory page claimed but couldn't back. Computable as pitch climbed per unit of time, falls
counting against it. Not measured in Chloe 4 yet. Earlier candidates ruled out: tension (`tensionOf`),
courage as a version of brightness. Review: https://claude.ai/artifact/Vpmhmz39prLMxS1HEyBiJ3
