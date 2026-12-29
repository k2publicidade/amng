"""Render the still of every machine (off and on) used before WebGL is ready.

Needs `npm run dev:web`, Python with playwright and pillow, and Chrome.
    python scripts/studio/render_posters.py
"""
import re
from io import BytesIO
from pathlib import Path
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'public/assets/studio'
MODELS = re.findall(r"^  (\w+):\s*\{ name", (ROOT / 'src/components/studio/catalog.ts').read_text(encoding='utf-8'), re.M)


def feather(image, border=.06):
    """The floor keeps going past the frame: let it fade instead of being cut."""
    a = np.asarray(image.convert('RGBA')).copy()
    n = a.shape[0]
    d = np.minimum(np.arange(n), np.arange(n)[::-1]) / (n * border)
    k = np.clip(np.minimum(d[None], d[:, None]), 0, 1)
    a[..., 3] = (a[..., 3] * k * k * (3 - 2 * k)).astype('uint8')
    return Image.fromarray(a, 'RGBA')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])

    def studio(scale):
        page = browser.new_page(viewport={'width': 860, 'height': 860}, device_scale_factor=scale)
        page.set_default_timeout(120000)
        page.goto('http://127.0.0.1:5173/render.html', wait_until='domcontentloaded')
        page.wait_for_selector('canvas[data-ready]')
        return page

    def shot(page, model, active):
        page.evaluate('([m,a])=>window.shot(m,a,false)', [model, active])
        return feather(Image.open(BytesIO(page.screenshot(omit_background=True))))

    page = studio(1)
    for model in MODELS:
        for active in (False, True):
            shot(page, model, active).save(OUT / f'{model}{"-on" if active else ""}.webp', quality=92, method=6)
        print(model, flush=True)
    page.close()
    shot(studio(2), 'btc', True).save(OUT / 'btc-detail.webp', quality=88, method=6)
    browser.close()
