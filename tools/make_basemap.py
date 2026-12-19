"""Maakt de reliëfachtergrond voor de kaart in de app (zoals een pistekaart).

Per gebied: app/data/<id>-relief.jpg + 'relief' in de json (grenzen in lat/lon).
Kleur naar hoogte (dal, bos, boven de boomgrens sneeuw), schaduw van het reliëf en
hoogtelijnen per 100 m. Bron: AWS Terrain Tiles (data/dem, zie fetch_dem.py).

Gebruik: python3 tools/make_basemap.py   (na fetch_labels.py, make_specials.py, export_app.py en export_excursion.py)
"""
import json, math, os
import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), '..')
DEM = os.path.join(ROOT, 'data', 'dem')
Z = 13
AREAS = {'net': 'net', 'zauchensee': 'zauchensee', 'obertauern': 'obertauern'}
M_PX = 12          # meter per pixel
MARGIN = (3000, 5000)   # meter rond het netwerk (oost-west, noord-zuid): de kaart staat meestal rechtop

_tiles = {}
def tile(x, y):
    if (x, y) not in _tiles:
        p = os.path.join(DEM, f'{Z}_{x}_{y}.png')
        if not os.path.exists(p):
            raise SystemExit(f'Hoogtetegel ontbreekt: {p} (draai tools/fetch_dem.py)')
        a = np.asarray(Image.open(p).convert('RGB')).astype(np.float64)
        _tiles[(x, y)] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    return _tiles[(x, y)]

def sample(lat, lon):
    """Bilineaire hoogte voor arrays lat/lon (graden)."""
    n = 2 ** Z
    fx = (lon + 180) / 360 * n * 256
    fy = (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n * 256
    x0, y0 = np.floor(fx - .5).astype(int), np.floor(fy - .5).astype(int)
    tx, ty = fx - .5 - x0, fy - .5 - y0
    def at(px, py):
        out = np.empty(px.shape)
        kx, ky = px // 256, py // 256
        for key in set(zip(kx.ravel().tolist(), ky.ravel().tolist())):
            m = (kx == key[0]) & (ky == key[1])
            out[m] = tile(*key)[py[m] % 256, px[m] % 256]
        return out
    return (at(x0, y0) * (1 - tx) * (1 - ty) + at(x0 + 1, y0) * tx * (1 - ty)
            + at(x0, y0 + 1) * (1 - tx) * ty + at(x0 + 1, y0 + 1) * tx * ty)

# kleurverloop naar hoogte: (hoogte, rgb)
RAMP = [(600, (232, 235, 232)), (1000, (214, 224, 212)), (1300, (190, 208, 192)), (1650, (200, 214, 203)),
        (1850, (236, 240, 242)), (2600, (252, 252, 255))]

def colorize(e):
    hs, cs = np.array([r[0] for r in RAMP]), np.array([r[1] for r in RAMP], float)
    return np.stack([np.interp(e, hs, cs[:, i]) for i in range(3)], -1)

def build(aid):
    path = os.path.join(ROOT, 'app', 'data', f'{AREAS[aid]}.json')
    net = json.load(open(path))
    la = [p[0] for p in net['nodes']]; lo = [p[1] for p in net['nodes']]
    lat0 = (min(la) + max(la)) / 2; mlat, mlon = 111320, 111320 * math.cos(math.radians(lat0))
    s, n = min(la) - MARGIN[1] / mlat, max(la) + MARGIN[1] / mlat
    w, e = min(lo) - MARGIN[0] / mlon, max(lo) + MARGIN[0] / mlon
    W, H = round((e - w) * mlon / M_PX), round((n - s) * mlat / M_PX)
    lats = np.linspace(n, s, H)[:, None] * np.ones((1, W))
    lons = np.linspace(w, e, W)[None, :] * np.ones((H, 1))
    el = sample(lats, lons)
    k = np.array([1, 4, 6, 4, 1], float); k /= k.sum()          # lichte vervaging tegen tegelruis
    el = np.apply_along_axis(lambda r: np.convolve(np.pad(r, 2, mode='edge'), k, 'valid'), 1, el)
    el = np.apply_along_axis(lambda c: np.convolve(np.pad(c, 2, mode='edge'), k, 'valid'), 0, el)

    # reliëfschaduw (licht uit het noordwesten), plus wat zachte schaduw voor diepte
    gy, gx = np.gradient(el, M_PX)
    slope = np.arctan(np.hypot(gx, gy) * 1.6)
    aspect = np.arctan2(-gx, gy)
    az, alt = math.radians(315), math.radians(42)
    shade = np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect)
    shade = np.clip(shade, 0, 1)
    col = colorize(el)
    lit = (0.52 + 0.58 * shade)[..., None]
    rgb = col * lit
    # blauwe tint in de schaduw (zoals geschilderde pistekaarten)
    rgb = rgb * np.array([0.96, 0.98, 1.04])
    # hoogtelijnen: dun per 100 m, iets sterker per 500 m
    def contour(step, strength):
        b = np.floor(el / step)
        edge = (np.abs(np.diff(b, axis=0, prepend=b[:1])) + np.abs(np.diff(b, axis=1, prepend=b[:, :1]))) > 0
        return edge[..., None] * strength
    rgb = rgb * (1 - contour(100, 0.10) - contour(500, 0.12))
    img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8))
    out = os.path.join(ROOT, 'app', 'data', f'{aid}-relief.jpg')
    img.save(out, quality=72, optimize=True, progressive=True)
    labels = json.load(open(os.path.join(ROOT, 'data', 'labels.json')))
    net['labels'] = [l for l in labels if s <= l['lat'] <= n and w <= l['lon'] <= e]
    specials = json.load(open(os.path.join(ROOT, 'data', 'specials.json')))   # funparks e.d. (make_specials.py)
    net['specials'] = [x for x in specials if s <= x['lat'] <= n and w <= x['lon'] <= e]
    net['relief'] = dict(img=f'{aid}-relief.jpg', n=round(n, 6), s=round(s, 6), w=round(w, 6), e=round(e, 6))
    json.dump(net, open(path, 'w'), ensure_ascii=False, separators=(',', ':'))
    print(aid, f'{W}x{H}px', round(os.path.getsize(out) / 1024), 'KB', f'{el.min():.0f}–{el.max():.0f} m')

if __name__ == '__main__':
    for a in AREAS:
        build(a)
