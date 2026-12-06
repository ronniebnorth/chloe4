"""Compare two brightness orders for the modes of every 12-TET scale family.

sum order:    sum of semitone positions above the root (Chloe 4's brightness)
binary order: Chloe 2's 2017 sort, root as the HIGHEST bit (major = 2773),
              ascending number = bright to dark. Equivalent to comparing the
              notes nearest the root first, like alphabetical order.

Prints, per note count, how many families the two orders agree on
(ignoring pairs that tie on sum), then a few named examples.
Run: python3 tools/binary_vs_sum.py
"""
from collections import Counter

def rot(p, k):
    return ((p >> k) | (p << (12 - k))) & 4095

def pos(p):
    return [i for i in range(12) if p >> i & 1]

def num2017(p):
    return sum(1 << (11 - i) for i in pos(p))

def agree(modes):
    b = {m: sum(pos(m)) for m in modes}
    return all(not (b[x] > b[y] and num2017(x) > num2017(y)) for x in modes for y in modes)

seen, good, tot = set(), Counter(), Counter()
for p in range(1, 4096, 2):
    modes = sorted({rot(p, k) for k in pos(p)})
    key = min(modes)
    if key in seen:
        continue
    seen.add(key)
    if len(modes) < 2:
        continue
    n = len(pos(p))
    tot[n] += 1
    good[n] += agree(modes)

print("notes  agree/families")
for n in sorted(tot):
    print(f"{n:5}  {good[n]}/{tot[n]}")
print(f"total  {sum(good.values())}/{sum(tot.values())}")

for name, ps in [("melodic minor", [0, 2, 3, 5, 7, 9, 11]),
                 ("harmonic minor", [0, 2, 3, 5, 7, 8, 11]),
                 ("major pentatonic", [0, 2, 4, 7, 9])]:
    p = sum(1 << i for i in ps)
    modes = sorted({rot(p, k) for k in pos(p)}, key=num2017)
    print(f"\n{name}: binary order (bright -> dark), with sums")
    for m in modes:
        print(f"  {pos(m)}  sum {sum(pos(m))}  2017# {num2017(m)}")
