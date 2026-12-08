# Glossary: the words for what Chloe measures

2026-12-07 · Ronnie · written with Claude Code (Claude Opus 5.5)

The math is clear; the words are the hard part. "The labeling is the hard part. Finding the right words
for what things are. The math is clear, but what it means, or how to explain it, I have to use words."
(Ronnie, 2026-12-07)

Every axis here has two names:

- **Measured name:** exactly what is computed. It can't be wrong, because it only describes the math.
- **Felt name:** the word for what it means to a listener. This is the claim, and it needs ears or EEG to
  check.

The scale numbers already work this way: 1709 is the measured name and "Dorian" is the felt name. The
Greek mode names drifted a step in the Middle Ages because people kept the felt names and lost what they
pointed to (see "Mode names" below). Keep both names, and say which one you mean.

**Names are pointers; numbers are values.** "Imagine losing your pointers." (Ronnie, 2026-12-07)
A felt name is a reference: it points at a meaning stored somewhere else. The Greek mode names became
*dangling pointers*: the original meaning was lost, the address was reused, and "Dorian" went on
pointing at something valid, just a different scale. It didn't fail like a null pointer, which would
have crashed and been noticed. Every lookup returned clean, plausible data, so the bug ran for about 600
years. Girolamo Mei was the debugger: he went back to the original memory, the Greek texts, and showed
the addresses didn't match (1570s). Nobody refactored.

A number like 1709 is a value, not a reference: it *is* the scale, so it can't be freed out from under
anyone, and copying it doesn't change it. The measured name is the value. The felt name is a pointer,
and this glossary is the table that says where each pointer points.

The same bug happens with AI sessions: a fresh session keeps the felt words ("home", "minor",
"courage") but not what Ronnie decided they point to, and fills the gap with textbook defaults (Ionian
as home). That is why sessions read this file and `SCALE_GROUND_TRUTH.md` first.

Read with `SCALE_GROUND_TRUTH.md`, which says what is known by ear (only the seven Greek modes).

**Status words used below.** *Ear-verified* = Ronnie is sure by ear. *Decided* = Ronnie's definition.
*Proposed* = an idea, not decided. *Sourced* = from published work. *Design choice* = how Chloe is built,
not a finding.

---

## Brightness: dark ↔ bright

- **Measured:** sum of the scale's positions above the root (in semitones, or cents/100). For comparing
  scales with different note counts, Chloe 4 normalizes it to 0–1 per note count (Dorian = 0.5).
- **Felt:** dark ↔ bright.
- **Why this word:** it describes the sound, not the listener, and musicians have long used light words
  for scales. It is the least loaded of the pairs.
- **What it wrongly suggests:** that dark = sad and bright = happy. They aren't the same axis: Ionian is
  the scale westerners are *trained* to hear as happy, and Lydian, brighter still, is over the top. Also
  that the 0–1 numbers mean the same thing across note counts, which is unchecked.
- **Status:** ear-verified for the seven Greek modes (Lydian, Ionian, Mixolydian, Dorian, Aeolian,
  Phrygian, Locrian). Everything else is computed. The 2017 binary order and the sum agree in only 125 of
  345 families (`tools/binary_vs_sum.py`); the listening test is on the run list.

## Home, neutral, centre

- **Measured:** Dorian (W H W W W H W) is a palindrome, the mirror line of the diatonic family, and sits at
  the middle of the brightness ladder (0.5).
- **Felt:** *neutral* (Dorian) and *home* (where a listener feels settled). These are two different
  words.
- **Why these words:** "neutral" is exact for the palindrome: it leans neither way. "Home" is about the
  listener.
- **What they wrongly suggest:** that home is fixed. It isn't: "Dorian is a palindrome. It is pure
  neutral.. home is relative." (Ronnie, 2026-12-06). Home moves with tradition (Chloe's Indian setting
  uses Bilawal) and, with slow home on, with what has been playing.
- **Status:** neutral = decided. Home = decided as relative; the per-tradition homes are design choices
  from sources.
- **Also: why lived homes sit above neutral: boring vs peaceful** (*proposed*, 2026-12-08). Every
  repertoire counted sits bright of Dorian (+0.65 to +1.74), none below. Ronnie: "I think it's because
  neutral is probably boring." The palindrome leans neither way, so a song resting there has no built-in
  colour and the least pull; a home one step off centre gives direction (a bright lean hopeful, a dark lean
  heavy), like Berlyne's idea that moderate stimulation is liked best (from memory, not checked). But
  "boring" and "peaceful" may be the same place seen from two sides: restless, neutral sounds boring; worn
  out, it sounds like peace. So "boring" may explain why most cultures live a step above neutral, and
  "peace" when one would come back down to it. Dorian is still loved as a place to visit (about 10% of
  Irish tunes; "Scarborough Fair", "So What"). Competing explanation: the dark end is structurally harder
  to rest on (Phrygian's half step above the root, Locrian's missing 5th). See the three-mode check in
  `nerve/reports/Repertoire brightness count.md`.
  **Result** (*computed*, 2026-12-08): comparing only the two structurally equal neighbours of Dorian,
  Mixolydian (+1) and Aeolian (−1) (both keep the perfect 5th, no half step above the root), China leans
  bright (95% Mixolydian, 151 vs 8 seven-note tunes), so its lean isn't just structure and "live a step
  above neutral" fits it. Europe leans dark (Mixolydian 13–38% of the pair: Ireland 1,059 vs 1,759, the
  Netherlands 111 vs 371, Germany 36 vs 148). Europe's bright average comes entirely from Ionian, its named
  home (8,079 Ionian vs 44 Phrygian Dutch tunes). So in Europe the named home holds the music up, and the
  near-neutral tunes slip to the dark side of Dorian.
- **Also: sorrow as not landing home** (*computed*, 2026-12-08). In the Essen German collection, laments
  (Klage, Leid, Abschied) and dance/play songs use equally bright scales: +1.78 vs +1.81 steps from Dorian,
  by the collectors' key. But 24.9% of laments end on the 3rd of their major scale instead of the home
  note, against 10.9% of dance songs. Counted by where the song lands, laments are clearly darker (+0.70 vs
  +1.26; the 95% intervals don't overlap). Sorrow showed up as *not coming home*, not as a darker scale.
  In China (Essen) laments and work/dance songs came out the same (+0.87 each). Only the mode order is
  ear-verified; this is counted from scores. Report: `nerve/reports/Repertoire brightness count.md`.

## Root vs felt brightness

- **Measured:** root = the scale's fixed brightness, measured from its root. Felt = brightness judged
  also against the notes just heard (a decaying memory of recent notes).
- **Felt:** "root" and "felt" are both measured names. The idea behind them: the music itself can set a
  temporary home on top of the lifetime one.
- **What it wrongly suggests:** that "felt" is what anyone actually feels. It's a model of it.
- **Status:** design choice (the BRIGHT FEEL slider). The idea that recent notes set the key sense is
  sourced from memory, not checked (Krumhansl's probe-tone studies).

## Courage ↔ fear

- **Measured:** signed speed of the melody in pitch: up = forward. Now semitones per second; proposed:
  steps of the current scale per second.
- **Felt:** courage ↔ fear.
- **Why this word:** "moving forward quickly", and forward = up in pitch. "Up" already means more,
  better, rising to the occasion.
- **What it wrongly suggests:** that speed alone is courage ("you can move quickly in fear.. retreat"),
  and that it describes the scale or where the melody lands ("where you end up doesn't necessarily depend
  upon your courage"). It is in the movement.
- **Status:** decided as a definition (2026-12-06). As an effect on listeners it is unproven and partly
  contradicted: Scherer & Oshinsky (1977) heard fast rising as fear *and* strength; in speech, falling pitch
  reads as confidence (`nerve/reports/Melodic courage prior art.md`). The trailer journey's risers and
  downers use it as a design choice.

## Approach ↔ withdrawal

- **Measured:** in Chloe, nothing directly. On the EEG side, frontal asymmetry (more left-frontal
  activity is linked to approach in Davidson's work); Chloe maps left-frontal activity to brighter.
- **Felt:** approach ↔ withdrawal: moving toward or away.
- **Why these words:** they are the motivation words from psychology, and they are body words: toward and
  away.
- **What they wrongly suggest:** that withdrawal is bad. In ordinary English it sounds like loss or
  illness, but in the frame below (wisdom) withdrawal is half of something good. Also that Chloe measures
  it; it doesn't.
- **Status:** sourced (Davidson's approach/withdrawal model, from memory here). Chloe's EEG direction is
  a design choice, not measured to work.

## Love: approach and separation

- **Measured:** nothing yet. A rhythm, not a level: coming together and coming apart, over time.
- **Felt:** love.
- **Source:** Ira Rosenberg's framework, from his book *Changing: On the Biodynamics of Moral Courage in
  Turning Points of Love and Wisdom* (2009) and his correspondence (paraphrased; his email stays private).
  See the Claude Doc "Love, wisdom and courage: Ira Rosenberg's rhythms and Chloe".
- **What it wrongly suggests:** that separation is the opposite of love. In this frame it is part of the
  rhythm.
- **Status:** sourced (Ira). How it would map to music is open.

## Wisdom: withdrawal and return

- **Measured:** nothing yet. Also a rhythm: stepping back and coming back.
- **Felt:** wisdom.
- **Source:** Ira Rosenberg (as above); compare Toynbee's "withdrawal and return" in *A Study of History*.
- **What it wrongly suggests:** see Approach ↔ withdrawal. Withdrawal here is a move, not a loss.
- **Status:** sourced. Open.

## Tension: calm ↔ urgent

- **Measured:** the average clash of every pair of notes in the scale (semitones and major 7ths clash
  most, the tritone next, whole tones and minor 7ths a little), mapped to 0–1 (`tensionOf` in `App.jsx`).
- **Felt:** calm ↔ urgent; Storm's "storm".
- **What it wrongly suggests:** that it's a measure of dissonance as heard. It's a simple model, and
  clash depends on context (a semitone in a melody isn't heard like a semitone in a chord).
- **Status:** design choice.

## Mood: chill ↔ epic

- **Measured:** nothing; it's a slider that leans a bundle of settings (tempo ±18%, note length, reverb,
  drums, instrument choice, how much tension is allowed).
- **Felt:** chill ↔ epic.
- **What it wrongly suggests:** that it's a reading of the listener or the music. It's a control.
- **Status:** design choice.

## Making vs listening: expression ↔ regulation

- **Measured:** nothing yet. It's a distinction about which way the music flows: out of a person
  (playing, singing, composing) or into them (choosing what to hear).
- **Felt:** "When I'm sad, if I pick up the guitar it's going to sound sad... but I'm playing Van Halen all
  day to lift me up" (Ronnie, 2026-12-08). **Making** expresses the mood: it mirrors how you feel and you
  can't easily play happier than you are. **Listening** regulates the mood: you choose what goes in, often
  to pull yourself up.
- **Why it matters:** "does hardship make music darker or brighter?" has no single answer until you say
  which. A culture's home scale and repertoire come from what people *make* and pass on, so they might lean
  toward the mood, while what people seek out to hear leans toward lifting it. Both can be true at once.
- **What the evidence covers:** mostly listening. Taruffi & Koelsch 2014 (N = 772): 54.4% liked sad music
  when sad vs 32.7% in a good mood. Garrido & Schubert 2015: sad music deepened low mood in people who
  ruminate. Garrido et al. 2017: in groups, sad music made people feel worse, inspiring music better.
  None of these study what people make when sad. *Sourced* via the deep-research notes, 2026-12-08:
  `nerve/research_notes/Home scale brightness and hardship/hardship_and_mode.md`.
- **Third case: making for someone else lifts.** "I whistled happy tunes (while I was down) just to lift
  mom up" (Ronnie, 2026-12-08). Making for yourself mirrors your mood; listening for yourself steers it;
  making *for others* lifts, even against your own mood. This is probably the case that shapes a culture's
  shared music most (songs for children, family, the group), and it may explain the laments count (see
  Home: sorrow as not landing home): the scale stays bright for each other, and grief shows only in where
  the song lands. *Proposed.*
- **What it wrongly suggests:** that the two never mix. Group music-making (work songs, worship, dance) is
  making that is also meant to lift, which may be why communal music leans energetic (dance songs are faster
  and more accented than lullabies and love songs across 86 societies, Mehr et al. 2019).
- **Status:** *proposed* (Ronnie's observation). For Chloe (a suggestion, not decided): EEG-driven brightness is closer to making (it
  mirrors the brain), and a journey toward brighter scales is closer to listening as regulation.

## Major / minor

- **Measured:** the scale's 3rd (4 semitones = major, 3 = minor).
- **Felt:** western shorthand for happy and sad.
- **What it wrongly suggests:** that the 3rd decides a scale's character. It sorts by one note. Dorian has
  a minor 3rd and is pure neutral here. "The fact that the world calls Dorian a minor scale is messed up"
  (Ronnie, 2026-12-06).
- **Status:** avoid as a description. Say "minor 3rd" if the 3rd is what you mean.

**Why Dorian ended up "minor": a different problem from the naming mixup.** The mode-name mixup is a
pointer problem: "Dorian" points at the wrong scale (see Mode names). Calling Dorian "minor" is a
*resolution* problem: a two-box label (one note, the 3rd) applied to a seven-step brightness ladder. The
middle step has to be pushed into one box. Dorian is that middle step, the scale that is its own mirror
(2 1 2 2 2 1 2). Its 3rd is minor and its 6th is major. The two disagree, which is what neutral looks
like. The label reads only the 3rd.

Where the zero sits decides how it looks. Counted from Ionian, Lydian is +1, Mixolydian −1, Dorian −2,
Aeolian −3, Phrygian −4, Locrian −5. Five of seven fall below zero and Dorian looks dark. Counted from
Dorian, the ladder is even, three steps each way. Same scales, different zero: "minor" says where the
listener stands, not what Dorian is (home is relative).

The West settled on two homes, not one: Ionian for major and Aeolian for minor. Dorian was neither. It
shares the minor 3rd with Aeolian, so it went in the minor box. (Ronnie's reading, 2026-12-08: the shift
came from Ionian becoming home for westerners. *Proposed*, not checked against a history of the change.)

*Sourced* (Wikipedia, read 2026-12-08):
- Glarean's *Dodecachordon* (1547) added Ionian and Aeolian to the modes.
- Music before about 1600 is described as modal. Modern tonality is dated from about Monteverdi
  (c. 1595), with full tonal harmony replacing the church modes more than a century later. Rameau's
  *Treatise on Harmony* (1722) is called the first coherent system of it.
- Bach's Toccata and Fugue in D minor, BWV 538, is nicknamed "Dorian" because it is written without a key
  signature (the page marks this "citation needed").

Not found in the sources and left out: any claim that Dorian-style key signatures were common and later
read as minor.

**Why Lydian isn't heard as the brightest: the same Ionian-centered view, from the other end.**
By arithmetic Lydian is the brightest mode, and Ronnie hears it as heavenly (*ear-verified*). Western
theory usually treats it as "major with a raised 4th": an altered major scale, not the top of the ladder.
Counted from Ionian, Lydian is the only mode above zero, so going past home reads as strange, not as
brighter. (Ronnie's question, 2026-12-08; the link to Ionian-as-home is *proposed*.)

*Sourced* (Wikipedia, read 2026-12-08):
- The Lydian mode page says the medieval F mode was "theoretically using B♮ but in practice more commonly
  featuring B♭", and that many theorists of the time noted this. With B♭ the F mode is the modern F major
  scale. So in practice the brightest mode was often sung as Ionian, long before Glarean named Ionian.
- Lydian's raised 4th makes a tritone above the root; only Lydian and Locrian have one. The tritone "was
  frequently avoided in medieval ecclesiastical singing." The nickname *diabolus in musica* is attested
  only from the early 1700s (Werckmeister 1702, Fux 1725). The page says there are "no known citations of
  this term from the Middle Ages, as is commonly asserted."
- George Russell's *Lydian Chromatic Concept of Tonal Organization* (1953) builds on Lydian because "it can
  be built with fifths" (C G D A E B F♯) and holds that "all music is based on the tonal gravity of the
  Lydian mode." It doesn't compare Lydian to Ionian directly.

*Our reasoning, not sourced:* to ears trained on major keys, a raised 4th can sound like a pull toward the
5th, so C Lydian can be heard as G major over a C bass. What Ronnie hears as lift, a tonal ear may hear as
the key starting to move.

Checked and not found, so left out: that Lydian is widely described as dreamy or full of wonder, or used
that way in film music. That may be true, but no source was read for it.

## Mode names

- **Measured:** the number (1709 = 0 2 3 5 7 9 10) or the step pattern.
- **Felt:** Dorian, Phrygian, and so on.
- **What they wrongly suggest:** that the name points to the same scale everywhere. Greek "Dorian" (E to E
  on the white notes) is modern Phrygian; the names slipped a step when medieval writers attached them to
  the church modes. Girolamo Mei and Vincenzo Galilei found the mismatch in the 1570s and the names stayed.
  The hymn journey plays A Phrygian, which is the Greeks' Dorian.
- **Also:** the Greeks had character words for their modes too. Plato advised that soldiers hear Dorian
  or Phrygian to harden them and avoid Lydian, Mixolydian and Ionian "for fear of being softened"
  (*Sourced*: Wikipedia, Mode (music), read 2026-12-08). When the names moved, those character words
  moved with them onto different scales. Words for meaning drift just as names do.
- **Also: the names claim an origin.** (Ronnie's point, 2026-12-08.) Each name is a people or a place:
  Dorians (a Greek group), Locris (a region of central Greece), and Lydia and Phrygia (non-Greek peoples
  of Anatolia). Mixolydian means "mixed Lydian." So the chain is longer than "Greek name → medieval
  scale": a people → a singing style linked with them → a Greek octave named after them → a different
  scale given the name later. Two links break:
  1. *Modern names point at the wrong Greek octaves.* On the Greek diatonic table: Mixolydian B–B,
     Lydian C–C, Phrygian D–D, Dorian E–E, Hypolydian F–F, Hypophrygian (also called Ionian) G–G,
     Hypodorian (also called Aeolian or Locrian) A–A. So Greek **Lydian was today's major scale**: the name
     Plato warned would soften soldiers sits on the West's later home. And Greek Ionian was today's Mixolydian.
  2. *Even the Greek names may not mean a scale.* A *harmonia* is described as "the epitome of the
     stylised singing of a particular district or people," not a scale. The names were tied to octave
     species by the harmonicists (Eratocles, c. 400 BC, known only through Aristoxenus), working in the
     enharmonic genus, which used quarter tones. Greek scales came in three genera (diatonic, chromatic,
     enharmonic), and our white-key versions match only the diatonic one. Wikipedia: the names "should not
     be taken to imply a historical continuity between the systems."
  The effect: calling modern Phrygian "Middle Eastern" because the Phrygians lived in Anatolia is a link
  made through the name, not the history. Plato's brave Dorian gets attached to D–D Dorian. And every
  theory class quietly credits scales to peoples who probably never sang them in that form. The number
  makes no claim about who sang it.
  *Sourced* (Wikipedia, read 2026-12-08): Musical system of ancient Greece, Mode (music), Lydian mode,
  Phrygian mode, Octave species. Not confirmed by those pages: that "Ionian" and "Aeolian" come from the
  Ionian and Aeolian peoples (the Mode page ties the Aeolian harmonia to Greeks speaking the Aeolic
  dialect).
- **Status:** the number is the name that can't drift (binary scale page).
- **Also: the two ends of the ladder, by number, across cultures.** (Ronnie's question, 2026-12-08:
  matched by notes, not names, because the names moved.) *Sourced* (Wikipedia, read 2026-12-08):
  - **Brightest, 2773 (0 2 4 6 7 9 11):** Hindustani **Kalyan** thaat (raga **Yaman**, sharp 4th the only
    altered note, first quarter of the night, "soothing and auspicious"), one of the ten basic thaats;
    Carnatic **Kalyani** (Mechakalyani, melakarta 65). "Many Polish folksongs, including the mazurka, are
    in the Lydian mode" (no specific piece found; some Polish music uses 0 2 4 6 7 9 10 instead, which is
    a different scale). Medieval Lydian was 2773 on paper but more often sung as 2741.
  - **Darkest, 1387 (0 1 3 5 6 8 10):** "almost never used in folk or popular music." The Greeks'
    **Mixolydian** (B–B diatonic) is this scale; its invention was credited to **Sappho**, and Aristotle
    said Mixolydian brings "more grief and anxiety." Maqam **Lami** has the same intervals. Japan's Iwato
    (0 1 5 6 10) uses five of its notes (koto; weakly sourced). Modern: metal, Björk's "Army of Me" bassline,
    John Kirkpatrick's "Dust to Dust" (English folk, deliberately, not traditional).
  - **No culture found made 1387 home.** *Our reasoning, not sourced:* it's the only mode without a perfect
    5th above the root, so the root has nothing stable to rest on. The ladder is symmetric in arithmetic
    but not in use: the bright end has whole traditions, the dark end named modes for grief or menace.
  - Name flips to watch: Greek Lydian = 2741 (major), Greek Mixolydian = 1387 (darkest), Greek
    Hypolydian (F–F) = 2773 (no evidence found on how it was regarded).
  - Shareable listening guide: https://claude.ai/artifact/PYgxMtqW5f97nyqpjNEvmd

---

## Principle: Chloe is pure math; people adjust to Chloe

- **Decided** (Ronnie, 2026-12-08): "let them adjust to Chloe, instead of Chloe adapting to them."
- **The core is the math:** the numbers, the brightness ladder, and Dorian as neutral. These are exact,
  and the order of the seven modes is checked by ear. They are Chloe's identity and its default.
- **Home stays one optional setting** that the listener chooses. It doesn't change the math; it only
  moves where the middle sits (home is relative).
- **No further cultural adaptation.** Chloe doesn't add presets that guess at a listener's culture or
  psychology, and doesn't guess on the listener's behalf.
- **Why:** the cultural evidence is thin and shifting. Mode feelings are mostly learned, brightness isn't
  happiness, and the four repertoires counted each lean their own way
  (`nerve/reports/Home scale brightness and hardship.md`, `nerve/reports/Repertoire brightness count.md`).
  If feelings are learned, people can learn Chloe's ladder, the way a number like 1709 stays the same in
  every culture.
- **Existing features:** the Indian home and the place-based home hint are left as they are for now; this
  principle governs what gets added, and any change to those is a separate decision.

## How to use this

1. When writing about an axis, give the measured name at least once, then use the felt word.
2. Label the felt word with its status (ear-verified, decided, proposed, sourced, design choice).
3. Don't swap in a stronger word than the one decided: "bright", not "happy"; "courage" as defined above,
   not "confidence" or "power".
4. When a word fights its meaning (withdrawal, minor), say so where it's used.
5. New axes go here with both names before they go in the UI or on the public page.
