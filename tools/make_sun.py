"""Zon en schaduw op de pistes: per segment van het netwerk, elk half uur van 08:30 tot 16:30.

Werkwijze: de stand van de zon (NOAA-formules) voor half januari, plus het hoogtemodel (AWS Terrain Tiles, z13, ±13 m).
Een punt ligt in de zon als (1) de helling naar de zon gericht is en (2) geen berg tussen het punt en de zon staat
(lijn naar de zon tot 15 km ver over het hoogtemodel). Bewolking zit er niet in: die komt in de app uit het weerbericht.

Gebruik: python3 tools/fetch_dem.py  (met de ruimere rand hieronder)  &&  python3 tools/make_sun.py
Uitvoer: app/data/sun.json  { date, t0, step, n, areas: { main: [masker per segment], zauchensee: […], obertauern: […] } }
Bit i van een masker = zon om t0 + i·step minuten.
"""
import json, math, os, urllib.request
import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), '..')
D = os.path.join(ROOT, 'data', 'dem')
Z = 13
DATE = (2027, 1, 26)          # midden van de reisweek; de zonnestand verschuift die week maar weinig
TZ = 1                        # CET
T0, STEP, N = 8 * 60 + 30, 30, 17
AREAS = {'main': 'net.json', 'zauchensee': 'zauchensee.json', 'obertauern': 'obertauern.json'}
BOX = (47.10, 13.00, 47.47, 13.78)   # met rand: ook verre toppen werpen schaduw


def tile(lat, lon):
    n = 2 ** Z
    return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)


def mosaic():
    s, w, n, e = BOX
    x0, y0 = tile(n, w); x1, y1 = tile(s, e)
    H = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.float32)
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            p = os.path.join(D, f'{Z}_{x}_{y}.png')
            if not os.path.exists(p):
                urllib.request.urlretrieve(f'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{Z}/{x}/{y}.png', p)
            a = np.asarray(Image.open(p).convert('RGB'), np.float32)
            H[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    return H, x0, y0


def to_px(lat, lon, x0, y0):
    n = 2 ** Z
    px = ((np.asarray(lon) + 180) / 360 * n - x0) * 256
    py = ((1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n - y0) * 256
    return px, py


def bilinear(H, px, py):
    px = np.clip(px, 0, H.shape[1] - 2); py = np.clip(py, 0, H.shape[0] - 2)
    i, j = np.floor(py).astype(int), np.floor(px).astype(int)
    fy, fx = py - i, px - j
    return (H[i, j] * (1 - fx) * (1 - fy) + H[i, j + 1] * fx * (1 - fy) + H[i + 1, j] * (1 - fx) * fy + H[i + 1, j + 1] * fx * fy)


def sun_pos(lat, lon, minutes_local):
    """Azimut (graden vanaf noord, met de klok mee) en hoogte (graden) van de zon. NOAA-benadering."""
    y, m, d = DATE
    doy = (np.datetime64(f'{y:04d}-{m:02d}-{d:02d}') - np.datetime64(f'{y:04d}-01-01')).astype(int) + 1
    hour = minutes_local / 60 - TZ
    g = 2 * math.pi / 365 * (doy - 1 + (hour - 12) / 24)
    eqt = 229.18 * (0.000075 + 0.001868 * math.cos(g) - 0.032077 * math.sin(g) - 0.014615 * math.cos(2 * g) - 0.040849 * math.sin(2 * g))
    decl = 0.006918 - 0.399912 * math.cos(g) + 0.070257 * math.sin(g) - 0.006758 * math.cos(2 * g) + 0.000907 * math.sin(2 * g) - 0.002697 * math.cos(3 * g) + 0.00148 * math.sin(3 * g)
    tst = hour * 60 + eqt + 4 * lon
    ha = math.radians(tst / 4 - 180)
    la = math.radians(lat)
    cz = math.sin(la) * math.sin(decl) + math.cos(la) * math.cos(decl) * math.cos(ha)
    zen = math.acos(max(-1, min(1, cz)))
    az = math.degrees(math.atan2(math.sin(ha), math.cos(ha) * math.sin(la) - math.tan(decl) * math.cos(la))) + 180
    return az % 360, 90 - math.degrees(zen)


def main():
    H, x0, y0 = mosaic()
    out = {'date': '%04d-%02d-%02d' % DATE, 't0': '%02d:%02d' % divmod(T0, 60), 'step': STEP, 'n': N, 'areas': {}}
    for area, fn in AREAS.items():
        net = json.load(open(os.path.join(ROOT, 'app', 'data', fn)))
        nodes = net['nodes']
        # 3 meetpunten per segment: begin, midden, einde
        pts = []
        for s in net['segs']:
            ns = s[5] if len(s) > 5 and s[5] else [s[0], s[1]]
            pts += [nodes[ns[0]], nodes[ns[len(ns) // 2]], nodes[ns[-1]]]
        lat = np.array([p[0] for p in pts]); lon = np.array([p[1] for p in pts])
        px, py = to_px(lat, lon, x0, y0)
        mpp = 40075016.686 * np.cos(np.radians(lat)) / 2 ** (Z + 8)
        h0 = bilinear(H, px, py)
        # helling: centrale verschillen over ±2 pixels (x = oost, y = noord)
        dzdx = (bilinear(H, px + 2, py) - bilinear(H, px - 2, py)) / (4 * mpp)
        dzdy = (bilinear(H, px, py - 2) - bilinear(H, px, py + 2)) / (4 * mpp)
        nrm = np.stack([-dzdx, -dzdy, np.ones_like(dzdx)]); nrm /= np.linalg.norm(nrm, axis=0)
        clat, clon = float(lat.mean()), float(lon.mean())
        sunny = np.zeros((N, len(pts)), bool)
        for k in range(N):
            az, el = sun_pos(clat, clon, T0 + k * STEP)
            if el <= 0.5:
                continue
            a, e = math.radians(az), math.radians(el)
            sv = np.array([math.sin(a) * math.cos(e), math.cos(a) * math.cos(e), math.sin(e)])
            lit = (nrm * sv[:, None]).sum(0) > 0.04            # helling naar de zon
            free = np.ones(len(pts), bool)
            tan_e, dist = math.tan(e), 30.0
            while dist < 15000:                                   # lijn naar de zon over het hoogtemodel
                dpx = math.sin(a) * dist / mpp; dpy = -math.cos(a) * dist / mpp
                h = bilinear(H, px + dpx, py + dpy)
                free &= (h - h0 - 3) / dist < tan_e
                dist = dist * 1.05 + 15
            sunny[k] = lit & free
            print(f"{area} {(T0 + k * STEP) // 60:02d}:{(T0 + k * STEP) % 60:02d}  zon {az:5.1f}° hoog {el:4.1f}°  in de zon {sunny[k].mean() * 100:4.0f}%")
        # per segment: zon als minstens 2 van de 3 punten in de zon liggen
        per = sunny.reshape(N, -1, 3).sum(2) >= 2
        masks = [int(sum(1 << k for k in range(N) if per[k, i])) for i in range(per.shape[1])]
        out['areas'][area] = masks
    json.dump(out, open(os.path.join(ROOT, 'app', 'data', 'sun.json'), 'w'), separators=(',', ':'))
    print('geschreven: app/data/sun.json')


if __name__ == '__main__':
    main()
