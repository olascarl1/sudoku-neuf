#!/usr/bin/env python3
"""
Génère les grilles de Sudoku du jeu (www/js/puzzles.js).

Chaque grille :
  - a une solution unique (vérifiée par un solveur par backtracking),
  - est notée par un solveur « humain » selon la technique la plus difficile requise.

Niveaux de techniques :
  1  singletons nus / cachés
  2  candidats verrouillés (pointing / claiming)
  3  paires / triplets nus et cachés
  4  X-Wing, Swordfish, Y-Wing
  5  au-delà (chaînes, essais) -> Extrême

Répartition :
  facile     technique 1, 36–40 indices
  moyen      technique 1, 30–33 indices
  difficile  technique 2–3
  maitre     technique 4
  extreme    technique 5

Usage : python3 tools/generate_puzzles.py [nombre_par_niveau] [graine]
"""
import itertools
import json
import os
import random
import sys
import time

# ---------------------------------------------------------------- géométrie
ROWS = [[r * 9 + c for c in range(9)] for r in range(9)]
COLS = [[r * 9 + c for r in range(9)] for c in range(9)]
BOXES = [[(br * 3 + r) * 9 + bc * 3 + c for r in range(3) for c in range(3)]
         for br in range(3) for bc in range(3)]
UNITS = ROWS + COLS + BOXES
PEERS = [set() for _ in range(81)]
for u in UNITS:
    for i in u:
        PEERS[i].update(u)
for i in range(81):
    PEERS[i].discard(i)
PEERS = [sorted(p) for p in PEERS]
ROW_OF = [i // 9 for i in range(81)]
COL_OF = [i % 9 for i in range(81)]
BOX_OF = [(i // 27) * 3 + (i % 9) // 3 for i in range(81)]
ALL = 0x3FE  # bits 1..9


def popcount(x):
    return bin(x).count("1")


def bits(mask):
    return [d for d in range(1, 10) if mask >> d & 1]


# ---------------------------------------------------------------- backtracking
def count_solutions(grid, limit=2, rng=None, out=None):
    """Compte les solutions (jusqu'à `limit`). Si rng est fourni, ordre aléatoire."""
    g = list(grid)
    rows = [0] * 9
    cols = [0] * 9
    boxes = [0] * 9
    empties = []
    for i, v in enumerate(g):
        if v:
            b = 1 << v
            r, c, x = ROW_OF[i], COL_OF[i], BOX_OF[i]
            if rows[r] & b or cols[c] & b or boxes[x] & b:
                return 0
            rows[r] |= b
            cols[c] |= b
            boxes[x] |= b
        else:
            empties.append(i)
    count = 0

    def rec(n):
        nonlocal count
        if n == len(empties):
            count += 1
            if out is not None and not out:
                out.extend(g)
            return count >= limit
        # MRV : cellule la plus contrainte
        best_k, best_mask, best_n = n, 0, 10
        for k in range(n, len(empties)):
            i = empties[k]
            m = ALL & ~(rows[ROW_OF[i]] | cols[COL_OF[i]] | boxes[BOX_OF[i]])
            pc = popcount(m)
            if pc < best_n:
                best_k, best_mask, best_n = k, m, pc
                if pc <= 1:
                    break
        if best_n == 0:
            return False
        empties[n], empties[best_k] = empties[best_k], empties[n]
        i = empties[n]
        r, c, x = ROW_OF[i], COL_OF[i], BOX_OF[i]
        digits = bits(best_mask)
        if rng:
            rng.shuffle(digits)
        for d in digits:
            b = 1 << d
            g[i] = d
            rows[r] |= b
            cols[c] |= b
            boxes[x] |= b
            stop = rec(n + 1)
            rows[r] &= ~b
            cols[c] &= ~b
            boxes[x] &= ~b
            g[i] = 0
            if stop:
                empties[n], empties[best_k] = empties[best_k], empties[n]
                return True
        empties[n], empties[best_k] = empties[best_k], empties[n]
        return False

    rec(0)
    return count


def random_solution(rng):
    out = []
    count_solutions([0] * 81, limit=1, rng=rng, out=out)
    return out


# ---------------------------------------------------------------- solveur humain
class Grader:
    def __init__(self, puzzle):
        self.g = list(puzzle)
        self.c = [0] * 81
        for i in range(81):
            if not self.g[i]:
                m = ALL
                for p in PEERS[i]:
                    if self.g[p]:
                        m &= ~(1 << self.g[p])
                self.c[i] = m

    def place(self, i, d):
        self.g[i] = d
        self.c[i] = 0
        b = ~(1 << d)
        for p in PEERS[i]:
            self.c[p] &= b

    def elim(self, cells, mask):
        changed = False
        for i in cells:
            if self.c[i] & mask:
                self.c[i] &= ~mask
                changed = True
        return changed

    # niveau 1
    def singles(self):
        for i in range(81):
            if not self.g[i] and popcount(self.c[i]) == 1:
                self.place(i, bits(self.c[i])[0])
                return True
        for u in UNITS:
            for d in range(1, 10):
                b = 1 << d
                pos = [i for i in u if self.c[i] & b]
                if len(pos) == 1 and not any(self.g[i] == d for i in u):
                    self.place(pos[0], d)
                    return True
        return False

    # niveau 2
    def locked(self):
        for x, box in enumerate(BOXES):
            for d in range(1, 10):
                b = 1 << d
                pos = [i for i in box if self.c[i] & b]
                if len(pos) < 2:
                    continue
                rs = {ROW_OF[i] for i in pos}
                if len(rs) == 1:
                    others = [i for i in ROWS[rs.pop()] if BOX_OF[i] != x]
                    if self.elim(others, b):
                        return True
                cs = {COL_OF[i] for i in pos}
                if len(cs) == 1:
                    others = [i for i in COLS[cs.pop()] if BOX_OF[i] != x]
                    if self.elim(others, b):
                        return True
        for line in ROWS + COLS:
            for d in range(1, 10):
                b = 1 << d
                pos = [i for i in line if self.c[i] & b]
                if len(pos) < 2:
                    continue
                xs = {BOX_OF[i] for i in pos}
                if len(xs) == 1:
                    others = [i for i in BOXES[xs.pop()] if i not in line]
                    if self.elim(others, b):
                        return True
        return False

    # niveau 3
    def subsets(self):
        for k in (2, 3):
            for u in UNITS:
                empty = [i for i in u if not self.g[i]]
                if len(empty) <= k:
                    continue
                # nus
                for combo in itertools.combinations(empty, k):
                    m = 0
                    for i in combo:
                        m |= self.c[i]
                    if popcount(m) == k:
                        others = [i for i in empty if i not in combo]
                        if self.elim(others, m):
                            return True
                # cachés
                missing = [d for d in range(1, 10) if not any(self.g[i] == d for i in u)]
                for ds in itertools.combinations(missing, k):
                    dm = 0
                    for d in ds:
                        dm |= 1 << d
                    pos = {i for i in empty if self.c[i] & dm}
                    if len(pos) == k:
                        changed = False
                        for i in pos:
                            if self.c[i] & ~dm:
                                self.c[i] &= dm
                                changed = True
                        if changed:
                            return True
        return False

    # niveau 4
    def fish(self):
        for n in (2, 3):
            for d in range(1, 10):
                b = 1 << d
                for base, cover, idx in ((ROWS, COLS, COL_OF), (COLS, ROWS, ROW_OF)):
                    lines = []
                    for li, line in enumerate(base):
                        pos = {idx[i] for i in line if self.c[i] & b}
                        if 2 <= len(pos) <= n:
                            lines.append((li, pos))
                    for combo in itertools.combinations(lines, n):
                        union = set()
                        for _, p in combo:
                            union |= p
                        if len(union) == n:
                            used = {li for li, _ in combo}
                            others = []
                            for ci in union:
                                for i in cover[ci]:
                                    li = ROW_OF[i] if base is ROWS else COL_OF[i]
                                    if li not in used:
                                        others.append(i)
                            if self.elim(others, b):
                                return True
        return False

    def ywing(self):
        bivalue = [i for i in range(81) if not self.g[i] and popcount(self.c[i]) == 2]
        for p in bivalue:
            x, y = bits(self.c[p])
            wings = [w for w in bivalue if w != p and w in PEERS[p]]
            for w1 in wings:
                if not (self.c[w1] >> x & 1) or self.c[w1] >> y & 1:
                    continue
                z = bits(self.c[w1] & ~(1 << x))[0]
                for w2 in wings:
                    if self.c[w2] == (1 << y) | (1 << z):
                        common = set(PEERS[w1]) & set(PEERS[w2])
                        common.discard(p)
                        if self.elim(common, 1 << z):
                            return True
        return False

    def grade(self):
        level = 1
        while True:
            if all(self.g):
                return level
            if any(not self.g[i] and not self.c[i] for i in range(81)):
                return 99
            if self.singles():
                continue
            if self.locked():
                level = max(level, 2)
                continue
            if self.subsets():
                level = max(level, 3)
                continue
            if self.fish() or self.ywing():
                level = max(level, 4)
                continue
            return 5


def grade(puzzle):
    return Grader(puzzle).grade()


# ---------------------------------------------------------------- création
def symmetric_order(rng):
    """Paires de cellules symétriques (rotation 180°), en ordre aléatoire."""
    pairs = [(i, 80 - i) for i in range(41)]
    rng.shuffle(pairs)
    return pairs


def carve(solution, rng, min_clues=0, max_level=None):
    """Retire des indices par paires symétriques tant que la solution reste unique.
    S'arrête à min_clues ; si max_level, refuse un retrait qui dépasse ce niveau."""
    p = list(solution)
    clues = 81
    for a, b in symmetric_order(rng):
        cells = {a, b}
        if clues - len(cells) < min_clues:
            continue
        saved = {i: p[i] for i in cells}
        for i in cells:
            p[i] = 0
        if count_solutions(p) != 1 or (max_level and grade(p) > max_level):
            for i, v in saved.items():
                p[i] = v
        else:
            clues -= len(cells)
    return p


def to_str(g):
    return "".join(str(v) for v in g)


def main():
    per_level = int(sys.argv[1]) if len(sys.argv) > 1 else 20
    seed = int(sys.argv[2]) if len(sys.argv) > 2 else 2026
    rng = random.Random(seed)
    buckets = {k: [] for k in ("facile", "moyen", "difficile", "maitre", "extreme")}
    seen = set()
    t0 = time.time()

    def add(level, puzzle, solution, tech):
        key = to_str(puzzle)
        if key in seen or len(buckets[level]) >= per_level:
            return
        seen.add(key)
        buckets[level].append({
            "p": key,
            "s": to_str(solution),
            "clues": sum(1 for v in puzzle if v),
            "tech": tech,
        })

    # Facile & moyen : retrait jusqu'à un nombre d'indices cible, singletons seulement
    for level, lo, hi in (("facile", 36, 40), ("moyen", 30, 33)):
        while len(buckets[level]) < per_level:
            sol = random_solution(rng)
            target = rng.randint(lo, hi)
            p = carve(sol, rng, min_clues=target, max_level=1)
            n = sum(1 for v in p if v)
            if lo <= n <= hi + 1 and grade(p) == 1:
                add(level, p, sol, 1)

    # Difficile / maître / extrême : grilles minimales triées par technique
    tries = 0
    while any(len(buckets[k]) < per_level for k in ("difficile", "maitre", "extreme")):
        tries += 1
        sol = random_solution(rng)
        p = carve(sol, rng)
        lvl = grade(p)
        if lvl in (2, 3):
            add("difficile", p, sol, lvl)
        elif lvl == 4:
            add("maitre", p, sol, lvl)
        elif lvl == 5:
            add("extreme", p, sol, lvl)
        if tries % 25 == 0:
            print(f"  {tries} grilles minimales, "
                  + ", ".join(f"{k}={len(v)}" for k, v in buckets.items())
                  + f" ({time.time() - t0:.0f}s)", flush=True)

    # Ordre : de la plus accessible à la plus dure dans chaque niveau
    for k, lst in buckets.items():
        lst.sort(key=lambda e: (e["tech"], -e["clues"]))
        for n, e in enumerate(lst, 1):
            e["id"] = f"{k}-{n:02d}"
        # contrôle final
        for e in lst:
            g = [int(ch) for ch in e["p"]]
            assert count_solutions(g) == 1
            assert all(a == "0" or a == b for a, b in zip(e["p"], e["s"]))

    out = os.path.join(os.path.dirname(__file__), "..", "www", "js", "puzzles.js")
    data = {k: [{"id": e["id"], "p": e["p"], "s": e["s"]} for e in v] for k, v in buckets.items()}
    with open(out, "w") as f:
        f.write("// Fichier généré par tools/generate_puzzles.py — ne pas modifier à la main.\n")
        f.write("// Chaque grille : p = énoncé (0 = case vide), s = solution unique.\n")
        f.write("window.PUZZLES = ")
        json.dump(data, f, indent=1)
        f.write(";\n")
    print(f"OK : {sum(len(v) for v in buckets.values())} grilles en {time.time() - t0:.0f}s -> {os.path.normpath(out)}")
    for k, v in buckets.items():
        cl = [e["clues"] for e in v]
        print(f"  {k:10s} {len(v)} grilles, indices {min(cl)}–{max(cl)}")


if __name__ == "__main__":
    main()
