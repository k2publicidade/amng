"""Bake the floor shadow of every enclosure in src/components/studio/catalog.ts.

Each texel integrates two area lights (key at the left, room lamp at the back
right) and the ambient dome against the real footprint: feet, 9 mm gap, case.
The result hardens at the contact and softens with distance.

    python scripts/studio/bake_floor.py          (needs numpy and pillow)
"""
import re
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
SIZE, MARGIN = 384, 620            # MARGIN must match floorMargin in catalog.ts
LIGHTS = [((-375, 490, 660), 9, .18), ((2.7, 5.6, -4.2), 5, .6)]   # direction, radius in degrees, weight
AMBIENT = .22
rng = np.random.default_rng(4)


def cone(direction, degrees, n):
    axis = np.array(direction, float); axis /= np.linalg.norm(axis)
    side = np.cross(axis, [0, 1, 0]); side /= np.linalg.norm(side)
    up = np.cross(side, axis)
    k = np.arange(n) + .5
    r = np.sqrt(k / n) * np.tan(np.radians(degrees)); a = k * 2.39996
    d = axis + side * (r * np.cos(a))[:, None] + up * (r * np.sin(a))[:, None]
    return d / np.linalg.norm(d, axis=1)[:, None]


def dome(n):
    k = np.arange(n) + .5
    r = np.sqrt(k / n); a = k * 2.39996
    return np.c_[r * np.cos(a), np.sqrt(1 - r * r), r * np.sin(a)]


def boxes(s):
    w, h, d, psu, off = (s[k] for k in ('width', 'height', 'depth', 'psu', 'offset'))
    x = -psu / 2
    out = [(x, w, 9, h + 10, 0, d)]
    for i in (-1, 1):
        for j in (-1, 1):
            out.append((x + i * (w / 2 - 17), 27, 0, 9, j * (d / 2 - 23), 42))
    if psu:
        length = d - off - 42; z = d / 2 - off - length / 2; px = w / 2 + 4
        out.append((px, psu, 8, h + 8, z, length))
        out += [(px, psu - 13, 0, 8, z + j * (length / 2 - 23), 31) for j in (-1, 1)]
    return out


def visible(points, dirs, solids):
    seen = np.zeros(len(points))
    for d in dirs:
        blocked = np.zeros(len(points), bool)
        for x, w, y0, y1, z, l in solids:
            tx = np.sort(np.stack([(x - w / 2 - points[:, 0]) / d[0], (x + w / 2 - points[:, 0]) / d[0]]), 0)
            tz = np.sort(np.stack([(z - l / 2 - points[:, 1]) / d[2], (z + l / 2 - points[:, 1]) / d[2]]), 0)
            near = np.maximum(np.maximum(tx[0], tz[0]), y0 / d[1])
            far = np.minimum(np.minimum(tx[1], tz[1]), y1 / d[1])
            blocked |= (near < far) & (far > 0)
        seen += ~blocked
    return seen / len(dirs)


source = (ROOT / 'src/components/studio/catalog.ts').read_text(encoding='utf-8')
assert f'floorMargin = {MARGIN}' in source, 'floorMargin differs from MARGIN'
for name, body in re.findall(r"^  (\w+):\s*\{(.*?)\}", source, re.M):
    s = {k: float(v) for k, v in re.findall(r'(\w+): (-?[\d.]+)', body)}
    sx, sz = s['width'] + s['psu'] + 2 * MARGIN, s['depth'] + 2 * MARGIN
    c = (np.arange(SIZE) + .5) / SIZE - .5
    px, pz = np.meshgrid(c * sx, c * sz)              # first row is the back of the machine
    points = np.c_[px.ravel(), pz.ravel()]
    solids = boxes(s)
    light = AMBIENT * visible(points, dome(260), solids)
    for direction, degrees, weight in LIGHTS:
        light += weight * visible(points, cone(direction, degrees, 110), solids)
    # The concrete in the photograph is already lit: weigh the shadow accordingly.
    alpha = ((1 - light) ** .68 * .97).reshape(SIZE, SIZE)
    edge = np.clip((.5 - np.maximum(abs(c)[None], abs(c)[:, None])) / .16, 0, 1)
    alpha *= edge * edge * (3 - 2 * edge)
    a = Image.fromarray((np.clip(alpha, 0, 1) * 255 + rng.random(alpha.shape) - .5).clip(0, 255).astype('uint8')).filter(ImageFilter.GaussianBlur(.6))
    image = Image.new('RGBA', a.size, (0, 0, 0, 0)); image.putalpha(a)
    target = ROOT / f'public/assets/studio/floor-{name}.webp'
    image.save(target, quality=40, alpha_quality=82, method=6)
    print(name, target.stat().st_size)
