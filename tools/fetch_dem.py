"""Downloadt de hoogtetegels (AWS Terrain Tiles, terrarium z13) naar data/dem/. Nodig vóór build_network.py."""
import math, os, urllib.request
Z = 13
BOXES = [(47.21, 13.15, 47.42, 13.52),   # Snow Space Salzburg + Zauchensee (met rand voor de kaart)
         (47.18, 13.49, 47.33, 13.63)]    # Obertauern
D = os.path.join(os.path.dirname(__file__), '..', 'data', 'dem')
os.makedirs(D, exist_ok=True)
def tile(lat, lon):
    n = 2 ** Z
    return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
for s, w, n, e in BOXES:
    x0, y0 = tile(n, w); x1, y1 = tile(s, e)
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            p = os.path.join(D, f'{Z}_{x}_{y}.png')
            if not os.path.exists(p):
                urllib.request.urlretrieve(f'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{Z}/{x}/{y}.png', p)
print('klaar:', len(os.listdir(D)), 'tegels')
