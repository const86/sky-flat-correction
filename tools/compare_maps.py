#!/usr/bin/env python3
"""
compare_maps.py - what do two binned correction maps have in common?

    python3 compare_maps.py A_flat_correction_bin.xisf B_flat_correction_bin.xisf [picture.png]

Works on ln(map) with the plane removed, in percent. Splits each map into simple shapes (round,
astigmatic, coma, trefoil) plus the rest, and correlates what is left without the round part: a high
correlation is a real property of the optics, a low one is error of the individual maps.
Needs numpy (scipy and matplotlib for the picture).
"""
import re, struct, sys, zlib
import numpy as np


def read_xisf(path):
    """First image of an XISF file: Float32/64, plain or zlib, single channel."""
    b = open(path, "rb").read()
    head = b[16:16 + struct.unpack("<I", b[8:12])[0]].decode("utf8", "replace")
    tag = re.search(r"<Image [^>]*>", head)[0]
    w, h, _ = map(int, re.search(r'geometry="(\d+):(\d+):(\d+)"', tag).groups())
    at, size = map(int, re.search(r'location="attachment:(\d+):(\d+)"', tag).groups())
    data, kind = b[at:at + size], {"Float32": "<f4", "Float64": "<f8"}[re.search(r'sampleFormat="(\w+)"', tag)[1]]
    packed = re.search(r'compression="([^"]+)"', tag)
    if packed:
        method = packed[1].split(":")
        if not method[0].startswith("zlib"):
            sys.exit(f"{path}: compression {method[0]} is not supported; save it uncompressed")
        data = zlib.decompress(data)
        if method[0].endswith("+sh"):
            data = np.frombuffer(data, "u1").reshape(int(method[2]), -1).T.tobytes()
    return np.frombuffer(data, kind).reshape(h, w).astype(float)


if len(sys.argv) < 3:
    sys.exit(__doc__)
maps = [read_xisf(p) for p in sys.argv[1:3]]
if maps[0].shape != maps[1].shape:
    sys.exit("the maps have different sizes")
h, w = maps[0].shape
y, x = np.mgrid[:h, :w]
R = np.hypot((w - 1) / 2, (h - 1) / 2)
u, v = (x - (w - 1) / 2) / R, (y - (h - 1) / 2) / R
r2 = u * u + v * v
plane = np.c_[np.ones(w * h), u.ravel(), v.ravel()]
shapes = {"round": [r2, r2**2, r2**3], "astigmatic +": [u * u - v * v], "astigmatic x": [2 * u * v],
          "coma": [r2 * u, r2 * v], "trefoil": [u**3 - 3 * u * v * v, 3 * u * u * v - v**3]}
M = np.c_[plane, np.array([s.ravel() for g in shapes.values() for s in g]).T]


def flatten(m):
    l = 100 * np.log(m).ravel()
    return (l - plane @ np.linalg.lstsq(plane, l, rcond=None)[0]).reshape(h, w)


A, B = map(flatten, maps)
parts = []
for name, m in (("A", A), ("B", B), ("A - B", A - B)):
    c = np.linalg.lstsq(M, m.ravel(), rcond=None)[0]
    k, line = 3, []
    for g, s in shapes.items():
        line.append(f"{g} {(M[:, k:k + len(s)] @ c[k:k + len(s)]).std():.3f}")
        k += len(s)
    rest = (m.ravel() - M @ c).std()
    parts.append((M[:, 3:6] @ c[3:6]).reshape(h, w))
    print(f"{name:<6} RMS {m.std():.3f}%   of which {', '.join(line)}, rest {rest:.3f}")
a, b = (m - p + p.mean() for m, p in zip((A, B), parts))
corr = lambda p, q: np.corrcoef(p.ravel(), q.ravel())[0, 1]
print(f"correlation: whole maps {corr(A, B):.2f}, without the round part {corr(a, b):.2f} (their RMS {a.std():.3f}, {b.std():.3f})")

if len(sys.argv) > 3:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from scipy.ndimage import gaussian_filter
    fig, ax = plt.subplots(2, 3, figsize=(15, 7.5), layout="constrained")
    for p, m, t, lim in zip(ax.flat, (A, B, A - B, a, b, (a + b) / 2),
                            ("A", "B", "A - B", "A, round part removed", "B, round part removed", "mean of those two"), (1.2, 1.2, .6, .6, .6, .6)):
        i = p.imshow(gaussian_filter(m, 1), vmin=-lim, vmax=lim, cmap="RdBu_r")
        p.set_title(t + ", %")
        p.set_axis_off()
        fig.colorbar(i, ax=p, shrink=.8)
    fig.savefig(sys.argv[3], dpi=80)
