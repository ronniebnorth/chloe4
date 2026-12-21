"""Make the spoken lines for the Whistle journey (public/whistle/*.mp3).

Each line of WHISTLE_LINES in src/whistle.js is spoken by Piper's Turkish voice
(tr_TR-dfki-medium, CC BY-NC-SA 4.0, https://github.com/marytts/dfki-ot-data/),
run locally. The second person (B, on the right) is the same voice raised 6%, as
the second whistler is, so the two can be told apart.

Needs: a Piper install (Python venv at ~/.local/share/piper-venv) and the voice in
~/.local/share/piper-voices/. Run from the chloe4 folder:
    python3 tools/make_whistle_voice.py
"""
import json, os, re, subprocess, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PIPER = os.path.expanduser("~/.local/share/piper-venv/bin/piper")
MODEL = os.path.expanduser("~/.local/share/piper-voices/tr_TR-dfki-medium.onnx")
OUT = os.path.join(ROOT, "public", "whistle")

src = open(os.path.join(ROOT, "src", "whistle.js"), encoding="utf-8").read()
lines = re.findall(r'\{ who: (\d), tr: "([^"]+)"', src)
assert lines, "no lines found in src/whistle.js"
os.makedirs(OUT, exist_ok=True)
info = []
for i, (who, tr) in enumerate(lines, 1):
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "a.wav")
        subprocess.run([PIPER, "-m", MODEL, "-f", wav, "--length-scale", "1.08"], input=tr.encode(), check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        mp3 = os.path.join(OUT, f"line{i:02d}.mp3")
        filt = "asetrate=22050*1.06,aresample=44100,atempo=1/1.06" if who == "1" else "aresample=44100"
        filt += ",loudnorm=I=-20:TP=-2"
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-af", filt, "-ac", "1", "-b:a", "64k", mp3], check=True)
        dur = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp3]))
    info.append({"line": i, "who": int(who), "tr": tr, "secs": round(dur, 2)})
    print(f"line{i:02d}.mp3  {dur:4.2f} s  {'B' if who == '1' else 'A'}  {tr}")
json.dump(info, open(os.path.join(OUT, "lines.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
open(os.path.join(OUT, "LICENSE.txt"), "w", encoding="utf-8").write(
    "The spoken lines in this folder (line01.mp3 ... line10.mp3) were made with Piper text-to-speech\n"
    "(https://github.com/rhasspy/piper) and its Turkish voice tr_TR-dfki-medium, trained on the DFKI\n"
    "dataset (https://github.com/marytts/dfki-ot-data/). That voice is licensed CC BY-NC-SA 4.0\n"
    "(https://creativecommons.org/licenses/by-nc-sa/4.0/), so these clips are too: credit as above,\n"
    "non-commercial use only, share alike. The second speaker's lines are the same voice raised 6%.\n"
    "The rest of Chloe is MIT-licensed; this folder is the exception.\n")
