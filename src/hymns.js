/* Mesomedes of Crete (2nd century AD): the Hymn to the Sun, one of the three
   hymns Vincenzo Galilei printed in his Dialogo della musica antica e della
   moderna (1581), the first ancient Greek music ever published, from copies
   Girolamo Mei found in manuscripts.

   Notes from the transcription on Wikimedia Commons, "Mesomedes Hymn to the
   Sun.png" (Kanjuzi, 2018, CC BY-SA 4.0): the pitches of Pöhlmann & West,
   Documents of Ancient Greek Music (2001), barred in 2/4 after Landels, Music
   in Ancient Greece and Rome (1999). Read by eye from the score image, bar by
   bar; the rhythm is the modern editors' (the Greek notation gives the metre).

   The notes are A B♭ C D E F G ending on A: on today's names that's A Phrygian,
   the octave species the Greeks called Dorian (the naming slipped a step in the
   Middle Ages; see the binary scale page). That reading of the mode is ours,
   from the notes, not from the editors.

   Format: one string per bar, notes as Name+eighths (A2 = A for a quarter),
   r = rest, + = tied into the next note. Octave: G4 to F5 written. */

export const HYMN_SUN = {
  title: "Hymn to the Sun",
  composer: "Mesomedes of Crete, 2nd century AD",
  source: "Pöhlmann & West 2001, via Wikimedia Commons (CC BY-SA 4.0)",
  final: "A",
  bars: [
    "A1 A1",
    "A2 A1 D1", "A2 Bb1 A1", "G3 A1+", "A1 r1 G1 C1", "C2 C1 C1", "D2 A1 G1", "C1 D2 C1+",
    "C1 r1 C2", "D1 C1 D1 D1", "Bb2 C1 D1", "E3 E1+", "E1 r1 C2", "E1 C1 E1 D1", "C2 D1 D1", "C2 E1 D1+",
    "D1 r1 C1 D1", "E2 D1 C1", "D2 Bb1 G1", "A2 Bb1 Bb1", "A1 r1 A1 Bb1", "C2 A1 C1", "C2 C1 C1", "C2 D1 C1+",
    "C1 r1 D2", "C2 Bb1 C1", "D2 E1 D1", "C1 Bb2 Bb1", "A1 r1 A1 Bb1", "C2 C1 C1", "A2 F1 G1", "C3 C1+",
    "C1 r1 C1 D1", "E2 E1 E1", "E2 E1 F1", "D2 F1 E1+", "E1 r1 Bb2", "C2 D1 E1", "E2 D1 C1", "Bb2 D1 A1+",
    "A1 r1 A2", "G2 A1 Bb1", "C2 C1 C1", "Bb2 Bb1 A1+", "A1 r1 C1 D1", "C2 C1 D1", "Bb2 C1 D1", "E3 E1+",
    "E1 r1 E1 E1", "C2 E1 E1", "C2 E1 D1", "F3 E1+", "E1 r1 C2", "D2 E1 E1", "C2 D1 Bb1", "G2 E1 E1+",
    "E1 r1 A1 Bb1", "C2 C1 C1", "A2 Bb1 C1", "C1 D2 C1+", "C1 r1 D1 C1", "D2 C1 C1", "Bb2 C1 D1", "E3 E1+",
    "E1 r1 C1 D1", "E2 D1 C1", "D2 G1 A1", "Bb1 C1 Bb1 A1+", "A1 r1 A1 A1", "A2 A1 A1", "A2 Bb1 A1", "Bb1 G1 Bb1 C1+",
    "C1 r1 C1 D1", "E2 D1 C1", "D2 G1 A1", "Bb1 C1 Bb1 A1+", "A1 r1",
  ],
};

// Semitones from A4 (the final) for the written notes
const SEMI = { F: -4, G: -2, A: 0, Bb: 1, C: 3, D: 5, E: 7, F5: 8 };

/* The hymn as notes: [{ at, len, semi }] in eighths from the start, ties
   joined, rests left as gaps. F above C is F5 (the only F4 is in bar 30,
   approached from A below). */
export function hymnNotes(h = HYMN_SUN) {
  const out = []; let at = 0, tie = null, prev = 0;
  for (const bar of h.bars) for (const tok of bar.split(/\s+/)) {
    const m = tok.match(/^(r|Bb|[A-G])(\d+)(\+?)$/);
    if (!m) throw new Error("hymn: bad token " + tok);
    const len = +m[2];
    if (m[1] === "r") { at += len; tie = null; continue; }
    let semi = SEMI[m[1]];
    if (m[1] === "F" && prev > 0) semi = SEMI.F5;   // F next to the upper notes is the high F
    if (tie && tie.semi === semi) tie.len += len;
    else { tie = { at, len, semi }; out.push(tie); }
    if (!m[3]) tie = null;
    prev = semi; at += len;
  }
  return { notes: out, total: at };
}
