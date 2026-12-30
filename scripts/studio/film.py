"""Cuts the start-up film of an enclosure from the layers written by plates.py.

    python film.py <layer dir> <out dir> <model> [--still name]
"""
import json, math, subprocess, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

GAIN = {'btc': 2.0, 'doge': 1.8, 'alph': 1.8, 'kda': 2.0, 'ckb': 1.8, 'etc': 4.0, 'sc': 1.7}
GLOW = {'btc': '#ff7818', 'doge': '#ff2230', 'alph': '#19d3ff', 'kda': '#c43bff', 'ckb': '#2dff6a', 'etc': '#e6eeff', 'sc': '#2f5bff'}


def tint(code):
    v = np.array([int(code[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    v = np.where(v <= .04045, v / 12.92, ((v + .055) / 1.055) ** 2.4)
    return (v / (v @ [.35, .5, .15]) * .55).astype('float32')           # same perceived output for every colour


def develop(c, exposure=1.05):
    """A camera's curve: soft toe, long shoulder, and lamps that burn out to near white the way a sensor clips them."""
    c = np.maximum(c * exposure, 0) @ np.array([[.86, .05, .03], [.10, .90, .12], [.04, .05, .85]], 'float32')
    x = c * .62; y = ((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14)).clip(0, 1)
    grey = (y @ np.array([.3, .59, .11], 'float32'))[..., None]; y = (grey + (y - grey) * 1.03).clip(0, 1)
    y = np.maximum(y - .007, 0) * .99 + .0015
    return np.where(y <= .0031308, y * 12.92, 1.055 * y ** (1 / 2.4) - .055)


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
    c = develop((lens * fall[..., None]).clip(0, None))
    # Lateral colour of the lens: red and blue images differ by a hair in size.
    def stretch(ch, k):
        im = Image.fromarray(ch.astype('float32'), 'F'); cx, cy = w / 2, h / 2
        return np.asarray(im.transform((w, h), Image.AFFINE, (1 / k, 0, cx - cx / k, 0, 1 / k, cy - cy / k), Image.BICUBIC))
    c = np.stack([stretch(c[..., 0], 1.0004), c[..., 1], stretch(c[..., 2], .9997)], -1).clip(0, 1)
    rng = np.random.default_rng(seed)
    return ((c + rng.normal(0, grain, (h, w, 1)) * (.35 + .65 * (1 - c))).clip(0, 1) * 255 + .5).astype('uint8')


# The score of each start-up: same times as src/components/studio/ignition.ts.
# fans: bottom to top, then the supply fans top to bottom. path: (time, where, zoom).
SCORE = {
    'btc': dict(fans=[.46, .36], power=.12, fill='strike', time=.55, spin=.55, kick=.16, shake=1, path=[(.0, 'body', 1), (.2, 'deck', 1.5), (.5, 'intake', 1.28), (.86, 'body', 1)]),
    'doge': dict(fans=[.28, .42, .54, .13], power=.1, fill='rise', time=.5, spin=.36, kick=.34, shake=1.9, path=[(.0, 'body', 1), (.18, 'foot', 1.42), (.48, 'intake', 1.32), (.84, 'body', 1)]),
    'alph': dict(fans=[.4, .46, .24, .31], power=.14, fill='wipe', time=1.15, spin=.95, kick=.04, shake=.35, path=[(.0, 'body', 1), (.24, 'side', 1.3), (.56, 'intake', 1.22), (.92, 'body', 1)]),
    'kda': dict(fans=[.52, .52, .13, .22, .31], power=.1, fill='comet', time=.6, spin=.5, kick=.22, shake=1.3, path=[(.0, 'body', 1), (.22, 'supply', 1.55), (.6, 'intake', 1.3), (.88, 'body', 1)]),
    'ckb': dict(fans=[.42, .42, .42, .42, .42], power=.36, fill='comet', time=.8, spin=.5, kick=.24, shake=1.2, path=[(.0, 'body', 1), (.36, 'intake', 1.16), (.44, 'intake', 1.2), (.8, 'body', 1)]),
    'etc': dict(fans=[.44, .31, .18], power=.12, fill='fall', time=.7, spin=.9, kick=0, shake=0, path=[(.0, 'body', 1), (.2, 'deck', 1.4), (.5, 'intake', 1.34), (.88, 'body', 1)]),
    'sc': dict(fans=[.42, .5], power=.3, fill='wipe', time=.42, spin=.32, kick=.26, shake=.7, path=[(.0, 'body', 1), (.3, 'side', 1.18), (.52, 'intake', 1.4), (.84, 'body', 1)]),
}
LENGTH, FPS, IDLE = 4.6, 30, 4.0            # seconds of start-up, frames a second, seconds of the running loop
STEP = 3                                    # blade phases per frame at full speed (8 phases make one pitch)
ease = lambda x: (lambda v: v * v * (3 - 2 * v))(np.clip(x, 0, 1))


def camera(path, t, spots):
    """Monotone glide through the marks: returns centre and zoom."""
    for (a, wa, za), (b, wb, zb) in zip(path, path[1:]):
        if t <= b:
            k = ease((t - a) / (b - a)); pa, pb = np.array(spots[wa]), np.array(spots[wb]); z = np.exp(np.log(za) * (1 - k) + np.log(zb) * k); return pa * (1 - k) + pb * k, z
    return np.array(spots['body']), 1.0


class Machine:
    """All layers of one enclosure, tinted once; each frame is then a weighted sum."""

    def __init__(self, folder, model):
        self.model = model; self.score = SCORE[model]
        color, red = tint(GLOW[model]), tint('#f32135'); gain = GAIN.get(model, 1)
        hero = Plate(f'{folder}/hero.npz'); self.w, self.h = hero.w, hero.h

        def paint(plate):
            out = {'base': plate.layers['base']}
            for k, light in plate.layers.items():
                if k == 'base': continue
                light = light * (gain if k != 'link' else 1); lum = light.max(-1, keepdims=True)
                soft = np.where(lum > .7, .7 + (lum - .7) / (1 + (lum - .7) * .28), lum) / np.maximum(lum, 1e-6)
                out[k] = (light * soft * film_color(red if k == 'link' else color, lum)).astype('float32')
            return out
        self.still = paint(hero)
        spins = [Plate(f'{folder}/hero_spin{i}.npz') for i in range(8)]; self.box = spins[0].box(); self.spins = [paint(p) for p in spins]
        self.groups = [k for k in self.still if k != 'base']
        self.fans = sorted(hero.meta['rings'], key=lambda g: int(g[1:]))
        bx, by, bw, bh = self.box; yy, xx = np.mgrid[by:by + bh, bx:bx + bw].astype('float32')
        self.disc, self.angle, self.radius = {}, {}, {}
        for g in self.fans:
            cx, cy, ax, ay, ux, uy = hero.meta['rings'][g]
            cx, cy, ax, ay, ux, uy = cx * self.w, cy * self.h, ax * self.w, -ay * self.h, ux * self.w, -uy * self.h
            det = ax * uy - ay * ux; dx, dy = xx - cx, yy - cy
            u, v = (dx * uy - dy * ux) / det, (ax * dy - ay * dx) / det
            rad = np.hypot(u, v); self.radius[g] = rad; self.angle[g] = (np.arctan2(u, v) / (2 * np.pi)) % 1   # 0 at the top, clockwise
            self.disc[g] = np.clip((1.0 - rad) / .03, 0, 1)[..., None]
        self.left = min(hero.meta['rings'][g][0] - hero.meta['rings'][g][2] * 1.3 for g in self.fans)      # the page sets its title before this
        at = lambda gs: np.mean([[hero.meta['rings'][g][0], hero.meta['rings'][g][1]] for g in gs], 0)
        big = [g for g in self.fans if int(g[1:]) < (3 if model == 'etc' else 2)]; small = [g for g in self.fans if g not in big] or big
        m = at(big); top = min(hero.meta['rings'][g][1] for g in self.fans)
        self.spots = {'body': (.5, .5), 'intake': m, 'supply': at(small), 'deck': (m[0] + .03, top - .16), 'foot': (m[0] + .05, .74), 'side': (m[0] + .16, .46)}

    def ring_mask(self, g, p, spark):
        """How far the ring has closed, per pixel, and how much light it throws meanwhile."""
        fill = self.score['fill']; a = self.angle[g]
        if p <= 0: return 0., 0.
        if fill == 'strike':
            v = 0. if p >= 1 else (0, 1.2, .15, .15, .9, .3, 1.05, .8, 1)[min(8, int(p * 9))]
            v = 1. if p >= 1 else v; return v, v
        if p >= 1: return 1., 1.
        edge = .08
        if fill == 'wipe': m = np.clip((p * (1 + edge) - a) / edge, 0, 1); head = np.exp(-((a - p) / .03) ** 2)
        elif fill == 'comet':
            d = (p * 2.2 - a) % 1; m = np.maximum(np.clip(1 - d / .45, 0, 1) ** 1.6 * (1 - ease((p - .55) / .45)), ease((p - .45) / .55)); head = np.exp(-(np.minimum(d, 1 - d) / .03) ** 2) * (1 - p)
        else:
            y = (1 - np.cos(a * 2 * np.pi)) / 2                       # 0 at the top, 1 at the foot
            y = 1 - y if fill == 'rise' else y; m = np.clip((p * (1 + edge) - y) / edge, 0, 1); head = np.exp(-((y - p) / .05) ** 2)
        return m + head * .9, float(np.mean(m))

    def frame(self, gains, phases, link, run, blend):
        """gains: per fan (mask, spill). phases: rotor position. blend: 0 still blades, 1 blurred blades."""
        out = self.still['base'].copy(); bx, by, bw, bh = self.box; win = (slice(by, by + bh), slice(bx, bx + bw))
        level = {'link': link, 'run': run}; level.update({g: gains[g][1] for g in self.fans})
        for k in self.groups:
            if level.get(k, 0) > 0: out += self.still[k] * level[k]
        for g in self.fans:
            b = blend[g]
            if b > 0:
                i = int(phases[g]) % 8; f = phases[g] % 1; a, c = self.spins[i], self.spins[(i + 1) % 8]
                patch = a['base'] * (1 - f) + c['base'] * f
                for k in self.groups:
                    if level.get(k, 0) > 0: patch = patch + (a[k] * (1 - f) + c[k] * f) * level[k]
                m = self.disc[g] * b; out[win] = out[win] * (1 - m) + patch * m
            mask, spill = gains[g]
            if not np.isscalar(mask):
                ring = np.clip(1 - np.abs(self.radius[g] - 1.012) / .07, 0, 1) ** .5
                out[win] += self.still[g][win] * ((mask - spill) * ring)[..., None]
        return np.maximum(out, 0)


def view(img, centre, zoom, shift=(0, 0)):
    if zoom <= 1.0005 and max(map(abs, shift)) < .02: return img
    h, w = img.shape[:2]; vw, vh = w / zoom, h / zoom
    x = np.clip(centre[0] * w - vw / 2, 0, w - vw) + shift[0]; y = np.clip(centre[1] * h - vh / 2, 0, h - vh) + shift[1]
    return np.stack([np.asarray(Image.fromarray(img[..., i], 'F').transform((w, h), Image.AFFINE, (1 / zoom, 0, x, 0, 1 / zoom, y), Image.BICUBIC)) for i in range(3)], -1)


def writer(path, w, h):
    return subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{w}x{h}', '-r', str(FPS), '-i', '-', '-vf', 'format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-profile:v', 'high', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', path], stdin=subprocess.PIPE)


def film(folder, target, model, only=None):
    m = Machine(folder, model); sc = m.score; T = LENGTH
    Path(target).mkdir(parents=True, exist_ok=True)
    out = lambda name, img, q=88: Image.fromarray(img).save(f'{target}/{model}-{name}.webp', quality=q, method=6)
    zero = {g: (0., 0.) for g in m.fans}; one = {g: (1., 1.) for g in m.fans}; rest = {g: 0. for g in m.fans}; full = {g: 1. for g in m.fans}
    print_ = lambda lin, seed: grade(lin, seed, grain=.004)
    out('scene', print_(m.frame(zero, rest, 0, 0, rest), 0)); out('scene-on', print_(m.frame(one, rest, 1, 1, full), 0))
    if only == 'stills': return
    # Start-up.
    speed = {g: 0. for g in m.fans}; phase = {g: 0. for g in m.fans}; n = round(T * FPS)
    pipe = writer(f'{target}/{model}-boot.part.mp4', m.w, m.h)
    for f in range(n):
        t = f / FPS; u = t / T; gains, blend = {}, {}
        for k, g in enumerate(m.fans):
            since = t - sc['fans'][k] * T
            p = since / sc['time']; mask, spill = m.ring_mask(g, p, 0); surge = 1 + sc['kick'] * np.exp(-max(0, since - sc['time'] * .6) / .22) * (since > sc['time'] * .6)
            gains[g] = (mask * surge, spill * surge)
            speed[g] = 0 if since < 0 else 1 - np.exp(-since / sc['spin'])
            phase[g] += STEP * speed[g]; blend[g] = float(ease(speed[g] * 3.2))
        p0 = t - sc['power'] * T; link = 0 if p0 < 0 else (1.4 if p0 < .06 else 1 if p0 > .5 else (.25 if int(p0 * 17) % 2 else 1)); r0 = t - max(sc['fans']) * T - .5; run = float(ease(r0 / .25))
        c, z = camera(sc['path'], u, m.spots); c = np.array([min(c[0], m.left + .07 / z) if z > 1 else c[0], c[1]]); rough = sum(4 * speed[g] * (1 - speed[g]) for g in m.fans) / len(m.fans) * sc['shake']
        shift = (np.sin(t * 91) * .8 * rough, np.sin(t * 117 + 1) * .9 * rough)
        pipe.stdin.write(print_(view(m.frame(gains, phase, link, run, blend), c, z, shift), f % 7).tobytes())
    pipe.stdin.close(); assert pipe.wait() == 0
    Path(f'{target}/{model}-boot.part.mp4').rename(f'{target}/{model}-boot.mp4')
    # Running: closes on itself.
    n = round(IDLE * FPS); pipe = writer(f'{target}/{model}-run.part.mp4', m.w, m.h); offset = {g: phase[g] % 8 for g in m.fans}
    for f in range(n):
        breath = 1 + .035 * np.sin(2 * np.pi * f / n); link = .45 if (f % 40) in (11, 12, 13, 19, 20) else 1
        pipe.stdin.write(print_(m.frame({g: (breath, breath) for g in m.fans}, {g: offset[g] + STEP * (f + 1) for g in m.fans}, link, 1, full), f % 7).tobytes())
    pipe.stdin.close(); assert pipe.wait() == 0
    Path(f'{target}/{model}-run.part.mp4').rename(f'{target}/{model}-run.mp4')


def cutout(path, target, model):
    """Transparent stills, off and on, for cards and lists."""
    p = Plate(path); a = p.layers.pop('alpha')[..., :1].clip(0, 1); color = tint(GLOW[model])
    for name, on in (('', 0), ('-on', 1)):
        lin = mix(p, {k: on * (GAIN.get(model, 1) if k != 'link' else 1) for k in p.layers if k != 'base'}, color)
        rgb = develop((lin * .95 / np.maximum(a, 1e-3)).clip(0, None))
        im = Image.fromarray((np.concatenate([rgb, a], -1) * 255 + .5).astype('uint8'), 'RGBA')
        im.resize((860, 860), Image.LANCZOS).save(f'{target}/{model}{name}.webp', quality=90, method=6)


if __name__ == '__main__':
    if sys.argv[1].endswith('.npz'): cutout(sys.argv[1], sys.argv[2], sys.argv[3])
    else: film(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else None)
