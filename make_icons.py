#!/usr/bin/env python3
"""Génère les icônes PNG (sans dépendance) : une grille 3x3 stylisée."""
import os, struct, zlib

BG = (47, 110, 95)        # vert profond (accent)
CARD = (255, 253, 248)    # papier
LINE = (43, 48, 64)       # encre
HL = (181, 217, 201)      # case surlignée

def png(path, w, h, px):
    raw = b"".join(b"\x00" + bytes(px[y * w * 3:(y + 1) * w * 3]) for y in range(h))
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) \
        + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    open(path, "wb").write(data)

def icon(size, maskable=False):
    s = size
    px = bytearray(BG * (s * s))
    pad = s * (0.24 if maskable else 0.18)
    x0, x1 = pad, s - pad
    gap = s * 0.022
    cw = (x1 - x0 - 2 * gap) / 3
    r = cw * 0.16
    for y in range(s):
        for x in range(s):
            if not (x0 <= x <= x1 and x0 <= y <= x1):
                continue
            col = None
            for i in range(3):
                for j in range(3):
                    cx0 = x0 + j * (cw + gap); cy0 = x0 + i * (cw + gap)
                    if cx0 <= x <= cx0 + cw and cy0 <= y <= cy0 + cw:
                        # coins arrondis
                        dx = max(cx0 + r - x, 0, x - (cx0 + cw - r))
                        dy = max(cy0 + r - y, 0, y - (cy0 + cw - r))
                        if dx * dx + dy * dy <= r * r:
                            col = HL if (i, j) == (1, 1) else CARD
                            # petit trait « 9 » stylisé : pastille dans la case centrale
                            if (i, j) == (1, 1):
                                ccx, ccy = cx0 + cw / 2, cy0 + cw / 2
                                if (x - ccx) ** 2 + (y - ccy) ** 2 <= (cw * 0.2) ** 2:
                                    col = BG
                            elif (i + j) % 2 == 0:
                                ccx, ccy = cx0 + cw / 2, cy0 + cw / 2
                                if (x - ccx) ** 2 + (y - ccy) ** 2 <= (cw * 0.09) ** 2:
                                    col = LINE
            if col:
                k = (y * s + x) * 3
                px[k:k + 3] = bytes(col)
    return px

out = os.path.join(os.path.dirname(__file__), "..", "www", "icons")
os.makedirs(out, exist_ok=True)
for size, name, mask in ((1024, "icon-1024.png", False), (512, "icon-512.png", False),
                         (192, "icon-192.png", False), (180, "icon-180.png", False),
                         (512, "icon-maskable-512.png", True)):
    png(os.path.join(out, name), size, size, icon(size, mask))
    print("ok", name)
