"""Draws the map of use that plates.py lays over every sheet: python marks.py <scans dir>

Half a metre square. Red: hairline scratches. Green: grease of fingers and wiping cloths. Blue: lint and dust.
Every mark has a cause: scratches come in bundles along one stroke, prints in groups of two to four.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

N = 4096; PER = N / 500                       # pixels per millimetre
rng = np.random.default_rng(11)


def cloud(cell, octaves=4):
    out = np.zeros((N, N), 'float32'); amp = 1; total = 0
    for _ in range(octaves):
        n = max(2, int(N / cell)); g = Image.fromarray(rng.random((n, n)).astype('float32'), 'F').resize((N, N), Image.BICUBIC)
        out += np.asarray(g) * amp; total += amp; amp *= .55; cell /= 2.1
    return out / total


def line(draw, x, y, a, length, bend, tone, width=1):
    pts = []
    for i in range(24):
        t = i / 23; pts.append((x + np.cos(a + bend * t) * length * t, y + np.sin(a + bend * t) * length * t))
    # Pressure fades in and out along the stroke.
    for i, (p, q) in enumerate(zip(pts, pts[1:])): draw.line([p, q], fill=int(tone * np.sin(np.pi * (i + 1) / 24) ** .6), width=width)


scratch = Image.new('L', (N, N)); d = ImageDraw.Draw(scratch)
for _ in range(30):                            # bundles: something was dragged over the sheet
    x, y = rng.random(2) * N; a = rng.normal(.15, .45) + (np.pi / 2 if rng.random() < .25 else 0); length = rng.gamma(2.2, 14) * PER
    for _ in range(rng.integers(2, 9)):
        off = rng.normal(0, 1.6 * PER, 2); line(d, x + off[0], y + off[1], a + rng.normal(0, .035), length * rng.uniform(.4, 1.1), rng.normal(0, .09), rng.uniform(60, 215))
for _ in range(240): line(d, *(rng.random(2) * N), rng.random() * 6.28, rng.gamma(1.6, 5) * PER, rng.normal(0, .3), rng.uniform(25, 110))
for _ in range(9): line(d, *(rng.random(2) * N), rng.normal(.2, .7), rng.uniform(30, 90) * PER, rng.normal(0, .06), 255, 2)

grease = np.zeros((N, N), 'float32'); yy, xx = np.mgrid[0:N, 0:N].astype('float32'); wob = cloud(60) - .5; patchy = np.clip((cloud(26) - .32) / .3, 0, 1)


def pad(cx, cy, a, long, wide, tone):
    """One finger pad with its ridges."""
    r = int(long * 1.4); x0, x1, y0, y1 = max(0, int(cx - r)), min(N, int(cx + r)), max(0, int(cy - r)), min(N, int(cy + r))
    if x1 - x0 < 8 or y1 - y0 < 8: return
    X, Y = xx[y0:y1, x0:x1] - cx, yy[y0:y1, x0:x1] - cy; u, v = X * np.cos(a) + Y * np.sin(a), -X * np.sin(a) + Y * np.cos(a)
    e = np.hypot(u / long, v / wide); ridge = .62 + .38 * np.sin(np.hypot(u + long * .2, v * 1.35) * 2 * np.pi / (.55 * PER) + wob[y0:y1, x0:x1] * 30)
    grease[y0:y1, x0:x1] = np.maximum(grease[y0:y1, x0:x1], np.clip((1.02 - e) / .16, 0, 1) * ridge * tone * (.35 + .65 * patchy[y0:y1, x0:x1]))


for _ in range(17):                            # a hand that held the case
    x, y = rng.random(2) * N; a = rng.random() * 6.28
    for i in range(rng.integers(1, 5)):
        pad(x + np.cos(a + 1.57) * i * 19 * PER + rng.normal(0, 14), y + np.sin(a + 1.57) * i * 19 * PER + rng.normal(0, 14), a + rng.normal(0, .12), 11 * PER * rng.uniform(.8, 1.1), 7.5 * PER * rng.uniform(.8, 1.1), rng.uniform(.4, 1))
wipe = Image.new('L', (N, N)); d = ImageDraw.Draw(wipe)
for _ in range(15):                            # a cloth, or the side of a palm
    x, y = rng.random(2) * N; a = rng.normal(.3, .6); length = rng.uniform(50, 150) * PER; bend = rng.normal(0, .5)
    for i in range(9): line(d, x - np.sin(a) * (i - 4) * 4.4 * PER, y + np.cos(a) * (i - 4) * 4.4 * PER, a, length * rng.uniform(.75, 1), bend, rng.uniform(40, 150), int(rng.uniform(1.2, 4) * PER))
grease = np.maximum(grease, np.asarray(wipe.filter(ImageFilter.GaussianBlur(1.5 * PER)), 'float32') / 255 * (.25 + .75 * patchy) * .8)

lint = Image.new('L', (N, N)); d = ImageDraw.Draw(lint); thick = cloud(420, 3); thick = np.clip((thick - .45) / .16, 0, 1)
n = 0
while n < 5200:
    x, y = rng.random(2) * N
    if rng.random() > .08 + .92 * thick[int(y), int(x)]: continue
    n += 1; r = rng.pareto(3.2) * .10 * PER + .5; d.ellipse([x - r, y - r, x + r, y + r], fill=int(rng.uniform(90, 255)))
for _ in range(60): line(d, *(rng.random(2) * N), rng.random() * 6.28, rng.uniform(1.5, 7) * PER, rng.normal(0, 2.2), 190)
Image.merge('RGB', [scratch.filter(ImageFilter.GaussianBlur(.6)), Image.fromarray((np.clip(grease, 0, 1) * 255).astype('uint8')), lint.filter(ImageFilter.GaussianBlur(.7))]).save(sys.argv[1] + '/marks.png')
