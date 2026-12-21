"""Build the Whistled English course data: public/whistle-english/course.json and the spoken
clips (public/whistle-english/*.mp3).

Each item's pronunciation comes from the CMU Pronouncing Dictionary (ARPAbet with stress,
BSD-style licence, https://github.com/cmusphinx/cmudict); its spoken clip from Piper's
LJSpeech voice (en_US-ljspeech-high, trained on the public-domain LJ Speech dataset).
The whistle itself is made in the browser from the phonemes (public/whistle-english.html).

Needs ~/.local/share/piper-venv (Piper) and in ~/.local/share/piper-voices/ the voice and
cmudict.dict. Run from the chloe4 folder:  python3 tools/make_whistle_english.py
"""
import json, os, re, subprocess, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
VOICES = os.path.expanduser("~/.local/share/piper-voices")
PIPER = os.path.expanduser("~/.local/share/piper-venv/bin/piper")
MODEL = os.path.join(VOICES, "en_US-ljspeech-high.onnx")
OUT = os.path.join(ROOT, "public", "whistle-english")

# The course. kind: "drill" = an exercise with no words (unit 1); "words" = items to hear,
# whistle and practise; quiz = a which-was-it quiz at the end of the lesson.
COURSE = [
    {"title": "Your whistle", "intro": "Before words: a steady tone, your own range, and moving between high and low.",
     "lessons": [
        {"title": "Hold a steady tone", "kind": "drill", "drill": "steady",
         "intro": "Whistle one comfortable note and hold it. The line shows your pitch; try to keep it flat for 4 seconds."},
        {"title": "Find your range", "kind": "drill", "drill": "range",
         "intro": "Whistle your lowest comfortable note, then your highest. Every lesson after this is played in your range."},
        {"title": "Slide up and down", "kind": "drill", "drill": "slide",
         "intro": "Follow the moving line: a slow slide up, then down. Whistled speech is mostly slides."},
     ]},
    {"title": "The vowel ladder", "intro": "Each vowel is a pitch. \"ee\" is the top rung, \"aw\" the bottom. These are the classic h_d words phoneticians use to measure vowels.",
     "lessons": [
        {"title": "Top and bottom", "kind": "words", "quiz": True, "items": ["heed", "who'd", "hawk", "hid"]},
        {"title": "The middle rungs", "kind": "words", "quiz": True, "items": ["head", "had", "heard", "hud", "hot", "hood"]},
     ]},
    {"title": "Glides", "intro": "Some vowels move: \"hi\" starts low and climbs, \"how\" climbs and falls back. In the whistle you hear the slide.",
     "lessons": [
        {"title": "Two-way vowels", "kind": "words", "quiz": True, "items": ["hi", "how", "hey", "oh", "boy"]},
        {"title": "Short calls", "kind": "words", "quiz": True, "items": ["wow", "yeah", "you", "why", "we"]},
     ]},
    {"title": "Breaks", "intro": "p, t, k, b, d, g stop the air, so in the whistle they're short silences. The pitch jumps to where the tongue lets go.",
     "lessons": [
        {"title": "Stops", "kind": "words", "quiz": True, "items": ["tea", "key", "cup", "top", "back", "good", "bed"]},
     ]},
    {"title": "Smooth sounds", "intro": "m, n, l, r, w, y don't stop the whistle; they bend it. w pulls it down, y pulls it up.",
     "lessons": [
        {"title": "Bends", "kind": "words", "quiz": True, "items": ["yes", "no", "well", "more", "me", "love", "warm"]},
     ]},
    {"title": "Hiss sounds", "intro": "s, sh, f, th thin the whistle out for a moment, like breath through it.",
     "lessons": [
        {"title": "Thin spots", "kind": "words", "quiz": True, "items": ["see", "so", "fish", "she", "this", "five"]},
     ]},
    {"title": "Phrases", "intro": "Whole calls. The words run together the way whistlers run them, with the last vowel held.",
     "lessons": [
        {"title": "Calling out", "kind": "words", "quiz": True, "items": ["hi there", "come here", "where are you", "I'm coming", "dinner is ready"]},
        {"title": "Kind words", "kind": "words", "quiz": True, "items": ["how are you", "thank you", "good night", "see you soon", "I love you"]},
     ]},
    {"title": "Conversation", "intro": "Two people across a valley. Listen, then try recognising whole lines by the whistle alone.",
     "lessons": [
        {"title": "Across the valley", "kind": "words", "quiz": True,
         "items": ["where are you", "I'm in the garden", "dinner is ready", "I'm coming", "how are you", "good thank you", "good night", "see you soon"]},
     ]},
]

cmu = {}
for line in open(os.path.join(VOICES, "cmudict.dict"), encoding="utf-8"):
    parts = line.split("#")[0].split()
    if parts and parts[0] not in cmu:   # the first (most common) pronunciation
        cmu[parts[0]] = parts[1:]

def phones(text):
    words = []
    for w in re.findall(r"[a-z']+", text.lower()):
        if w not in cmu: raise SystemExit(f"not in cmudict: {w}")
        words.append(cmu[w])
    return words

os.makedirs(OUT, exist_ok=True)
items = {}
for u in COURSE:
    for l in u["lessons"]:
        for t in l.get("items", []):
            if t in items: continue
            slug = re.sub(r"[^a-z]+", "-", t.lower().replace("'", "")).strip("-")
            mp3 = os.path.join(OUT, slug + ".mp3")
            if not os.path.exists(mp3):
                with tempfile.TemporaryDirectory() as tmp:
                    wav = os.path.join(tmp, "a.wav")
                    say = t[0].upper() + t[1:] + ("." if not t.endswith("?") else "")
                    subprocess.run([PIPER, "-m", MODEL, "-f", wav], input=say.encode(), check=True,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-af", "aresample=44100,loudnorm=I=-20:TP=-2",
                                    "-ac", "1", "-b:a", "64k", mp3], check=True)
            items[t] = {"text": t, "ph": phones(t), "audio": slug + ".mp3"}
            print(f"{t:20s} {' | '.join(' '.join(w) for w in items[t]['ph'])}")

json.dump({"course": COURSE, "items": items}, open(os.path.join(OUT, "course.json"), "w", encoding="utf-8"), indent=1)
open(os.path.join(OUT, "CREDITS.txt"), "w", encoding="utf-8").write(
    "Spoken clips: Piper text-to-speech (https://github.com/rhasspy/piper), voice en_US-ljspeech-high,\n"
    "trained on the LJ Speech dataset (https://keithito.com/LJ-Speech-Dataset/, public domain).\n"
    "Pronunciations: the CMU Pronouncing Dictionary (https://github.com/cmusphinx/cmudict),\n"
    "Copyright (C) 1993-2015 Carnegie Mellon University, BSD-style licence.\n")
