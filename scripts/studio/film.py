"""Cuts the start-up film of an enclosure from the layers written by plates.py.

    python film.py <layer dir> <out dir> <model> [--still name]
"""
import json, math, subprocess, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

GLOW = {'btc': '#ff7818', 'doge': '#ff2230', 'alph': '#19d3ff', 'kda': '#c43bff', 'ckb': '#2dff6a', 'etc': '#f4f7ff', 'sc': '#2f5bff'}


def tint(code):
    v = np.array([int(code[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    v = np.where(v <= .04045, v / 12.92, ((v + .055) / 1.055) ** 2.4)
    return (v / (v @ [.35, .5, .15]) * .55).astype('float32')           # same perceived output for every colour


def neutral(c):
    """Khronos PBR Neutral, then sRGB."""
    start, fade = .8 - .04, .15
    x = c.min(-1, keepdims=True); c = c - np.where(x < .08, x - 6.25 * x * x, .04)
    peak = c.max(-1, keepdims=True); d = 1 - start
    new = 1 - d * d / (np.maximum(peak, start) + d - start)
    squeezed = c * new / np.maximum(peak, 1e-6); g = 1 - 1 / (fade * (peak - new) + 1)
    c = np.where(peak < start, c, squeezed * (1 - g) + new * g).clip(0, 1)
    return np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)


class Plate:
    def __init__(self, path):
        z = np.load(path); self.meta = json.loads(str(z['meta'])); self.layers = {k: z[k].astype('float32') for k in z.files if k != 'meta'}
        self.crop = self.meta['crop']; self.w, self.h = self.meta['size']

    def box(self):
        a, b, c, d = self.crop; H = self.h
        x, y = round(a * self.w), round((1 - d) * H); h, w = self.layers['base'].shape[:2]; return x, y, w, h


def blur(img, radius):
    """Cheap wide blur of a linear image: downsample, box thrice, upsample."""
    k = max(1, int(radius / 3)); small = img[::k, ::k]; r = max(1, round(radius / k))
    for _ in range(3):
        for ax in (0, 1):
            p = np.concatenate([np.repeat(np.take(small, [0], ax), r + 1, ax), small, np.repeat(np.take(small, [-1], ax), r, ax)], ax)
            c = np.cumsum(p, ax, dtype='float32'); n = small.shape[ax]
            small = (np.take(c, range(2 * r + 1, 2 * r + 1 + n), ax) - np.take(c, range(0, n), ax)) / (2 * r + 1)
    out = [np.asarray(Image.fromarray(small[..., i], 'F').resize((img.shape[1], img.shape[0]), Image.BICUBIC)) for i in range(3)]
    return np.stack(out, -1)


def film_color(c, lum):
    """A lamp on film: deep hue where it is dim, the hue itself, then a hot, paler thread."""
    grey = c @ np.array([.35, .5, .15], 'float32')
    warm = c[0] > 2 * c[2] and c[1] > .1 * c[0]
    dim = c * .94 + grey * .06
    if warm: dim = dim * np.array([1.02, 1.05, .8], 'float32')
    hot = (np.array([1.5, .86, .26], 'float32') if warm else c * .5 + grey * .85) * (grey / .55)
    k = np.clip((lum - 1.1) / 1.6, 0, 1) ** 1.2
    return dim * (1 - k) + hot * k


def mix(plate, gains, color, base=1.0):
    out = plate.layers['base'] * base
    red = tint('#f32135')
    for k, g in gains.items():
        if g is None or k not in plate.layers: continue
        c = red if k == 'link' else color
        light = plate.layers[k] * g; lum = light.max(-1, keepdims=True)
        soft = np.where(lum > .7, .7 + (lum - .7) / (1 + (lum - .7) * .28), lum) / np.maximum(lum, 1e-6)
        out = out + light * soft * film_color(c, lum)
    return out


def grade(linear, seed=0, grain=.011, type_side=True):
    h, w = linear.shape[:2]
    bright = np.maximum(linear - .75, 0).clip(0, 6)
    glow = blur(bright, w * .004) * .16 + blur(bright, w * .012) * .08 + blur(bright, w * .035) * .04
    # Lens falloff, and the quiet left third where the page sets its type.
    x, y = np.meshgrid(np.linspace(0, 1, w), np.linspace(0, 1, h))
    fall = 1 - .5 * np.clip(np.hypot((x - .62) * 1.25, (y - .52) * 1.15) - .28, 0, 1) ** 1.1 * 1.5
    if type_side: fall = fall * (.1 + .9 * np.clip((x + .22 * np.clip((y - .62) / .3, 0, 1)) / .48, 0, 1) ** 1.5)
    # No lens is sharper than this: about half a pixel of softness, before the grain.
    a = .08; lens = linear + glow
    for ax in (0, 1): lens = lens * (1 - 2 * a) + a * (np.roll(lens, 1, ax) + np.roll(lens, -1, ax))
    c = neutral((lens * fall[..., None]).clip(0, None))
    # Lateral colour of the lens: red and blue images differ by a hair in size.
    def stretch(ch, k):
        im = Image.fromarray(ch.astype('float32'), 'F'); cx, cy = w / 2, h / 2
        return np.asarray(im.transform((w, h), Image.AFFINE, (1 / k, 0, cx - cx / k, 0, 1 / k, cy - cy / k), Image.BICUBIC))
    c = np.stack([stretch(c[..., 0], 1.0004), c[..., 1], stretch(c[..., 2], .9997)], -1).clip(0, 1)
    rng = np.random.default_rng(seed)
    return ((c + rng.normal(0, grain, (h, w, 1)) * (.35 + .65 * (1 - c))).clip(0, 1) * 255 + .5).astype('uint8')


if __name__ == '__main__':
    folder, target, model = sys.argv[1:4]
    color = tint(GLOW[model])
    p = Plate(f'{folder}/{sys.argv[5]}.npz')
    Image.fromarray(grade(mix(p, {k: 1 for k in p.layers if k != 'base'}, color))).save(f'{target}/{model}-{sys.argv[5]}.png')
